import { quantiseInput } from '../../shared/room/codec';
import { controlsFor, createRace, stepCar, stepClock, type SimCar, type SimEntity, type SimState } from '../../shared/sim/race';
import { wrap01, wrapAngle, wrapDelta } from '../../shared/sim/track';
import { DT, TICK_RATE, type CarInput, type ItemEvent, type RaceSetup, type RaceState } from '../../shared/types';
import type { NetClient } from './client';

/** Seconds the other cars are shown in the past. */
export const INTERPOLATION_DELAY = 0.1;
const MAX_EXTRAPOLATION = 0.1;
const SNAP_DISTANCE = 8; // metres; larger corrections are not smoothed
const MAX_PENDING = 180; // 3 s of inputs
const EVENT_LIFE = TICK_RATE / 2;
/** Metres around the own car in which things on the road are shown in its own time. */
const NEAR = 30;

interface Pose { x: number; y: number; h: number; heading: number }
const poseOf = (c: Pose): Pose => ({ x: c.x, y: c.y, h: c.h, heading: c.heading });

/** Online race: own car predicted and reconciled, all others interpolated. */
export class NetRace {
  /** Always the same object; its contents change with update(). */
  readonly view: RaceState;
  /** true after the host has declared the race over */
  ended = false;
  /** size of the last prediction correction in metres, for diagnostics */
  lastCorrection = 0;

  private readonly client: NetClient;
  private readonly ownId: number;
  private pred: SimState;
  private prevPose: Pose | null = null;
  private error: Pose = { x: 0, y: 0, h: 0, heading: 0 };
  private pending: { seq: number; input: CarInput }[] = [];
  private seq = 0;
  private acc = 0;
  private now = 0; // local seconds, advanced by update()
  private offset = 0; // race clock of the host minus local clock
  private snaps: SimState[] = [];
  private table: SimState | null = null; // the finished race
  private events: { event: ItemEvent; shown: number }[] = []; // local seconds, Infinity = not yet
  private lastEvent = 0;
  private readonly off: (() => void)[];

  constructor(client: NetClient, setup: RaceSetup) {
    this.client = client;
    this.ownId = client.id;
    this.pred = createRace(setup);
    this.view = createRace(setup);
    const own = this.ownCar(this.pred);
    if (own) this.prevPose = poseOf(own);
    this.off = [
      client.on('snap', (m) => this.receive(m.state as SimState)),
      client.on('raceEnd', (m) => {
        this.ended = true;
        this.table = m.state as SimState;
        this.receive(this.table);
        this.applyTable();
      }),
    ];
  }

  /** Stop listening. Call when leaving the race. */
  dispose(): void { for (const f of this.off) f(); }

  private ownCar(s: SimState): SimCar | undefined { return s.cars.find((c) => c.id === this.ownId); }

  /** Places, times and hits of the finished race; nothing may differ between the devices. */
  private applyTable(): void {
    const t = this.table;
    if (!t) return;
    this.view.phase = 'finished';
    for (const c of this.view.cars) {
      const f = t.cars.find((o) => o.id === c.id);
      if (f) for (const k of ['place', 'lap', 'finishTime', 'hits', 'wrecks'] as const) (c as Record<typeof k, number | null>)[k] = f[k];
      if (f) c.lapTimes = f.lapTimes;
    }
  }

  private receive(state: SimState): void {
    for (const event of state.events) if (event.id > this.lastEvent) this.events.push({ event, shown: Infinity });
    this.lastEvent = Math.max(this.lastEvent, ...state.events.map((e) => e.id));
    const last = this.snaps.at(-1);
    if (last && state.tick <= last.tick) return;
    this.snaps.push(state);
    if (this.snaps.length > 40) this.snaps.shift();
    // Late packets pull the estimate only a little, early ones quickly.
    const sample = state.tick * DT - this.now, diff = sample - this.offset;
    if (!last || Math.abs(diff) > 0.5) this.offset = sample;
    else this.offset += diff * (diff > 0 ? 0.3 : 0.04);

    const before = this.ownCar(this.pred), auth = this.ownCar(state);
    if (!before || !auth) return;
    this.pending = this.pending.filter((p) => p.seq > auth.lastInputSeq);
    this.pred = structuredClone(state);
    const own = this.ownCar(this.pred)!;
    for (const p of this.pending) this.predict(p.input, own);

    const dx = before.x - own.x, dy = before.y - own.y, dh = before.h - own.h;
    const turn = wrapAngle(before.heading - own.heading), e = this.error;
    this.lastCorrection = Math.hypot(dx, dy);
    // Wrecked or back again: be exactly there, without gliding.
    const wreck = before.destroyedUntil !== own.destroyedUntil && (before.destroyedUntil === 0 || own.destroyedUntil === 0);
    if (wreck || Math.hypot(e.x + dx, e.y + dy) > SNAP_DISTANCE) {
      this.error = { x: 0, y: 0, h: 0, heading: 0 };
      this.prevPose = poseOf(own);
      return;
    }
    // Keep the picture where it was; update() lets the difference fade.
    this.error = { x: e.x + dx, y: e.y + dy, h: e.h + dh, heading: wrapAngle(e.heading + turn) };
    const p = this.prevPose;
    if (p) this.prevPose = { x: p.x - dx, y: p.y - dy, h: p.h - dh, heading: p.heading - turn };
  }

  private predict(input: CarInput, own: SimCar): void {
    stepClock(this.pred);
    stepCar(own, controlsFor(this.pred, own, input), this.pred);
  }

  update(dtSeconds: number, input: CarInput): void {
    if (this.client.paused) return; // everybody stands still
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    this.now += dt;
    // After a long pause the snapshots bring us back, so do not catch up on everything.
    this.acc = Math.min(this.acc + dt, 0.25);
    const own = this.ownCar(this.pred), exact = quantiseInput(input);
    for (; this.acc >= DT; this.acc -= DT) {
      if (!own) continue;
      this.prevPose = poseOf(own);
      // After the end nobody answers inputs any more: just roll out.
      if (this.ended) { this.predict(exact, own); continue; }
      if (this.pending.length >= MAX_PENDING) continue; // connection stalled: hold still
      const p = { seq: ++this.seq, input: exact };
      this.pending.push(p);
      this.client.send({ t: 'input', seq: p.seq, input: p.input });
      this.predict(p.input, own);
    }
    const k = Math.exp(-10 * dt), e = this.error;
    e.x *= k; e.y *= k; e.h *= k; e.heading *= k;
    this.render(own);
  }

  private render(own: SimCar | undefined): void {
    const view = this.view, latest = this.snaps.at(-1);
    if (latest) this.renderOthers(latest, own !== undefined);
    if (latest) this.renderThings(latest, own);
    view.tick = own ? this.pred.tick : latest?.tick ?? 0;
    view.time = own ? this.pred.time + this.acc : latest?.time ?? view.time;
    view.phase = this.ended || latest?.phase === 'finished' ? 'finished' : view.time > 0 ? 'racing' : 'countdown';

    const target = own && view.cars.find((c) => c.id === this.ownId);
    if (!own || !target) { this.applyTable(); return; }
    Object.assign(target, own);
    target.place = latest?.cars.find((c) => c.id === this.ownId)?.place ?? own.place;
    const p = this.prevPose, u = this.acc / DT, e = this.error;
    if (p && Math.hypot(own.x - p.x, own.y - p.y) < SNAP_DISTANCE) {
      target.x = p.x + (own.x - p.x) * u;
      target.y = p.y + (own.y - p.y) * u;
      target.h = p.h + (own.h - p.h) * u;
      target.heading = p.heading + wrapAngle(own.heading - p.heading) * u;
    }
    target.x += e.x; target.y += e.y; target.h += e.h;
    target.heading = wrapAngle(target.heading + e.heading);
    this.applyTable();
  }

  /** Crates, things on the road and events. */
  private renderThings(latest: SimState, own: SimCar | undefined): void {
    const view = this.view, at = (this.offset + this.now - INTERPOLATION_DELAY) / DT;
    view.boxes = latest.boxes;
    const a = this.snaps[0]!, b = this.snaps[1] ?? a, u = Math.max(0, Math.min(1.5, (at - a.tick) / Math.max(1, b.tick - a.tick)));
    // What comes close must fit the predicted car, what is far away the delayed picture of the others.
    const lead = own ? Math.max(0, Math.min(0.4, (this.pred.tick - latest.tick) * DT)) : 0;
    const ids = new Set([...b.entities, ...latest.entities].map((e) => e.id));
    const out: SimEntity[] = [];
    for (const id of ids) {
      const same = (e: SimEntity): boolean => e.id === id;
      const p = a.entities.find(same), q = b.entities.find(same), l = latest.entities.find(same);
      const now = l && { ...l, x: l.x + l.vx * lead, y: l.y + l.vy * lead };
      const then = q && { ...q, x: q.x + (p ? (q.x - p.x) * (u - 1) : 0), y: q.y + (p ? (q.y - p.y) * (u - 1) : 0) };
      const w = own ? Math.max(0, Math.min(1, 2 - Math.hypot((now ?? then)!.x - own.x, (now ?? then)!.y - own.y) / NEAR)) : 0;
      if (now && then) out.push({ ...now, x: then.x + (now.x - then.x) * w, y: then.y + (now.y - then.y) * w, h: then.h + (now.h - then.h) * w });
      else if (now ? w > 0.5 || (now.vx === 0 && now.vy === 0) : w < 0.5) out.push((now ?? then)!);
    }
    view.entities = out;

    for (const e of this.events) {
      if (e.shown === Infinity && (e.event.car === this.ownId || e.event.target === this.ownId || e.event.tick <= at)) e.shown = this.now;
    }
    this.events = this.events.filter((e) => e.shown === Infinity || this.now - e.shown < EVENT_LIFE * DT);
    view.events = this.events.filter((e) => e.shown !== Infinity).map((e) => e.event);
  }

  private renderOthers(latest: SimState, skipOwn: boolean): void {
    const at = (this.offset + this.now - INTERPOLATION_DELAY) / DT; // in ticks of the host
    while (this.snaps.length > 2 && this.snaps[1]!.tick <= at) this.snaps.shift();
    const a = this.snaps[0]!, b = this.snaps[1] ?? a;
    const span = Math.max(1, b.tick - a.tick);
    const u = a === b ? 0 : Math.max(0, Math.min(1 + MAX_EXTRAPOLATION / DT / span, (at - a.tick) / span));
    for (const target of this.view.cars) {
      if (skipOwn && target.id === this.ownId) continue;
      const same = (c: SimCar): boolean => c.id === target.id;
      const p = a.cars.find(same), q = b.cars.find(same), l = latest.cars.find(same);
      if (!p || !q || !l) continue;
      const { place, lap, lapTimes, lapStart, finishTime, isBot } = l;
      Object.assign(target, u < 0.5 ? p : q, { place, lap, lapTimes, lapStart, finishTime, isBot });
      // A reset is a jump, not a trip.
      const jump = (q.ghost > p.ghost || (q.destroyedUntil > 0) !== (p.destroyedUntil > 0)) && Math.hypot(q.x - p.x, q.y - p.y) > 1;
      const f = jump ? (u < 1 ? 0 : 1) : u;
      target.x = p.x + (q.x - p.x) * f;
      target.y = p.y + (q.y - p.y) * f;
      target.h = p.h + (q.h - p.h) * f;
      target.vx = p.vx + (q.vx - p.vx) * f;
      target.vy = p.vy + (q.vy - p.vy) * f;
      target.heading = wrapAngle(p.heading + wrapAngle(q.heading - p.heading) * f);
      target.progress = wrap01(p.progress + wrapDelta(q.progress - p.progress) * f);
    }
  }
}
