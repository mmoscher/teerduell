/** Packed frames for everything that is sent many times per second. */
import { COUNTDOWN, createRace, type SimState } from '../sim/race';
import { CHECKPOINTS } from '../sim/physics';
import {
  GEAR_SLOTS, ITEM_KINDS, TICK_RATE,
  type CarInput, type ItemEntity, type ItemEvent, type RacePhase, type RaceSetup, type Surface,
} from '../types';

export type Bytes = Uint8Array<ArrayBuffer>;
const KIND_INPUT = 1, KIND_SNAP = 2, KIND_END = 3;
const PHASES: readonly RacePhase[] = ['countdown', 'racing', 'finished'];
const SURFACES: readonly Surface[] = ['asphalt', 'gravel', 'ice', 'offroad'];
/** Inputs repeated in every frame, so that single lost frames do not matter. */
export const INPUT_REPEAT = 8;

const clamp = (v: number, lo: number, hi: number): number => v > lo ? Math.min(v, hi) : lo; // NaN -> lo
const int = (v: number, scale: number, lo: number, hi: number): number => clamp(Math.round(v * scale), lo, hi);
const i16 = (v: number, scale: number): number => int(v, scale, -32767, 32767);

/** What the host will see; the prediction must use the same values. */
export function quantiseInput(i: CarInput): CarInput {
  return {
    throttle: int(i.throttle, 255, 0, 255) / 255, brake: int(i.brake, 255, 0, 255) / 255,
    steer: (Number.isFinite(i.steer) ? int(i.steer, 127, -127, 127) : 0) / 127, handbrake: !!i.handbrake, nitro: !!i.nitro,
    item: !!i.item, front: !!i.front, rear: !!i.rear, special: !!i.special,
  };
}

/** `inputs` are consecutive, the last one has number `seq`. */
export function packInputs(race: number, seq: number, inputs: readonly CarInput[]): Bytes {
  const list = inputs.slice(-INPUT_REPEAT), v = new DataView(new ArrayBuffer(7 + 4 * list.length));
  v.setUint8(0, KIND_INPUT); v.setUint8(1, race); v.setUint32(2, seq); v.setUint8(6, list.length);
  list.forEach((i, k) => {
    const o = 7 + 4 * k;
    v.setUint8(o, Math.round(i.throttle * 255)); v.setUint8(o + 1, Math.round(i.brake * 255));
    v.setInt8(o + 2, Math.round(i.steer * 127)); v.setUint8(o + 3, (i.handbrake ? 1 : 0) | (i.nitro ? 2 : 0)
      | (i.item ? 4 : 0) | (i.front ? 8 : 0) | (i.rear ? 16 : 0) | (i.special ? 32 : 0));
  });
  return new Uint8Array(v.buffer);
}
export function unpackInputs(data: Bytes): { race: number; inputs: { seq: number; input: CarInput }[] } | null {
  if (data.length < 11 || data[0] !== KIND_INPUT) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const seq = v.getUint32(2), n = v.getUint8(6);
  if (n < 1 || n > INPUT_REPEAT || data.length !== 7 + 4 * n || seq < n) return null;
  return {
    race: v.getUint8(1),
    inputs: Array.from({ length: n }, (_, k) => {
      const o = 7 + 4 * k, flags = v.getUint8(o + 3);
      return {
        seq: seq - n + 1 + k,
        input: {
          throttle: v.getUint8(o) / 255, brake: v.getUint8(o + 1) / 255, steer: Math.max(-1, v.getInt8(o + 2) / 127),
          handbrake: (flags & 1) !== 0, nitro: (flags & 2) !== 0,
          item: (flags & 4) !== 0, front: (flags & 8) !== 0, rear: (flags & 16) !== 0, special: (flags & 32) !== 0,
        },
      };
    }),
  };
}

const TIME = 10_000;
const TURN = 32767 / Math.PI;
/** Larger frames are split on the way, which makes losses likelier: old effects are left out first. */
export const FRAME_LIMIT = 1400;
const EVENT_BYTES = 12, EVENTS_MIN = 4;
/** Events are repeated in this many ticks of snapshots. */
const EVENT_REPEAT = 21;
const ENTITIES: readonly ItemEntity['kind'][] = ['tar', 'plate', 'cone', 'tyre', 'bolt'];
const STILL = 2; // the first two never move
const EVENTS: readonly ItemEvent['kind'][] = ['pickup', 'use', 'hit', 'blocked', 'destroyed', 'respawn'];
const NOBODY = 15;

/** Appends numbers; the buffer is larger than any frame can get. */
class Writer {
  private readonly v = new DataView(new ArrayBuffer(8192));
  size = 0;
  u8(x: number): void { this.v.setUint8(this.size, x); this.size += 1; }
  s16(x: number): void { this.v.setInt16(this.size, x); this.size += 2; }
  u16(x: number): void { this.v.setUint16(this.size, x); this.size += 2; }
  s32(x: number): void { this.v.setInt32(this.size, x); this.size += 4; }
  u32(x: number): void { this.v.setUint32(this.size, x); this.size += 4; }
  done(): Bytes { return new Uint8Array(this.v.buffer.slice(0, this.size) as ArrayBuffer); }
}
/** Throws a RangeError at the end of the data. */
class Reader {
  private readonly v: DataView;
  at = 0;
  constructor(data: Bytes) { this.v = new DataView(data.buffer, data.byteOffset, data.byteLength); }
  u8(): number { return this.v.getUint8(this.at++); }
  s16(): number { this.at += 2; return this.v.getInt16(this.at - 2); }
  u16(): number { this.at += 2; return this.v.getUint16(this.at - 2); }
  s32(): number { this.at += 4; return this.v.getInt32(this.at - 4); }
  u32(): number { this.at += 4; return this.v.getUint32(this.at - 4); }
}

/** Which events to send: wrecks before hits before bolts, newer before older, as many as fit. */
function eventsFor(state: SimState, room: number): ItemEvent[] {
  const rank = (e: ItemEvent): number => (e.kind === 'destroyed' || e.kind === 'respawn' ? 2000 : e.item === 'bolts' ? 0 : 1000) + e.tick - state.tick;
  const max = Math.max(EVENTS_MIN, Math.floor(room / EVENT_BYTES));
  const list = state.events.filter((e) => state.tick - e.tick < EVENT_REPEAT && e.id >= state.nextId - 65535);
  return list.length <= max ? list : list.sort((a, b) => rank(b) - rank(a)).slice(0, max).sort((a, b) => a.id - b.id);
}

/** About 85 bytes per car, 11 to 14 per thing on the road. Names, loadouts and the like are known from the race setup. */
export function packState(race: number, state: SimState, end = false): Bytes {
  const w = new Writer(), slot = (id: number | null): number => { const k = state.cars.findIndex((c) => c.id === id); return k < 0 ? NOBODY : k; };
  const ticks = (s: number): void => w.u8(int(s, TICK_RATE, 0, 255));
  const left = (until: number, step = 1): void => w.u8(until > state.tick ? clamp(Math.ceil((until - state.tick) / step), 1, 255) : 0);
  w.u8(end ? KIND_END : KIND_SNAP); w.u8(race); w.u32(state.tick); w.u8(PHASES.indexOf(state.phase)); w.u8(state.cars.length);
  for (const c of state.cars) {
    w.s32(int(c.x, 1000, -2e9, 2e9)); w.s32(int(c.y, 1000, -2e9, 2e9)); w.s16(i16(c.h, 200)); w.s16(i16(c.heading, TURN));
    w.s16(i16(c.vx, 200)); w.s16(i16(c.vy, 200)); w.s16(i16(c.vh, 200));
    w.u16(int(c.nitro, 65535, 0, 65535)); w.u16(int(c.damage, 65535, 0, 65535));
    w.u32(clamp(Math.floor(c.progress * 2 ** 32), 0, 2 ** 32 - 1));
    w.u8(c.lap + 1); w.u8(c.checkpoint); w.u8(c.place);
    w.u8((c.drifting ? 1 : 0) | (c.airborne ? 2 : 0) | (c.wet ? 4 : 0) | (c.nitroOn ? 8 : 0) | (c.isBot ? 16 : 0)
      | (c.finishTime !== null ? 32 : 0) | SURFACES.indexOf(c.surface) << 6);
    w.s16(i16(c.steer, 32767)); w.s16(i16(c.yaw, 2000));
    ticks(c.slick); ticks(c.boost); ticks(c.ghost); ticks(c.stuck); w.u16(int(c.wrongWay, TICK_RATE, 0, 65535));
    w.u32(c.lastInputSeq); w.s32(int(c.lapStart, TIME, 0, 2e9)); w.s32(int(c.finishTime ?? 0, TIME, 0, 2e9));
    w.u8(c.lapTimes.length);
    for (const t of c.lapTimes) { const n = int(t, TIME, 0, 2 ** 24 - 1); w.u8(n >> 16); w.u16(n & 65535); }

    w.u8((c.item ? ITEM_KINDS.indexOf(c.item) + 1 : 0) | (c.hop ? 16 : 0) | (c.respawn ? 32 : 0));
    for (const k of GEAR_SLOTS) { w.u8(clamp(c.ammo[k], 0, 255)); left(c.cooldownUntil[k], 2); }
    left(c.jammedUntil); left(c.spinUntil); left(c.slowUntil); left(c.shieldUntil); left(c.ropeUntil); left(c.destroyedUntil); left(c.protectedUntil);
    w.u8(int(c.slowFactor, 255, 0, 255));
    w.u8(slot(c.ropeTarget) << 4 | slot(c.lastHitBy));
    w.u8(clamp(c.hits, 0, 255)); w.u8(clamp(c.wrecks, 0, 255));
    if (c.respawn) {
      w.s32(int(c.respawn.x, 1000, -2e9, 2e9)); w.s32(int(c.respawn.y, 1000, -2e9, 2e9));
      w.s16(i16(c.respawn.h, 200)); w.s16(i16(c.respawn.heading, TURN));
    }
  }
  w.u8(state.boxes.length);
  for (const b of state.boxes) left(b.readyAt, 2);
  w.u32(state.nextId);
  const entities = state.entities.slice(0, 40);
  w.u8(entities.length);
  for (const e of entities) {
    const kind = ENTITIES.indexOf(e.kind);
    w.u8(kind << 4 | slot(e.owner)); w.u16((state.nextId - e.id) & 65535); left(e.until, 8);
    w.s16(i16(e.x, 20)); w.s16(i16(e.y, 20)); w.s16(i16(e.h, 200));
    if (kind < STILL) w.u8(int(e.heading / (2 * Math.PI) + 0.5, 255, 0, 255));
    else { w.s16(i16(e.vx, 200)); w.s16(i16(e.vy, 200)); }
  }
  const events = eventsFor(state, FRAME_LIMIT - w.size - 1);
  w.u8(events.length);
  for (const e of events) {
    w.u16(state.nextId - e.id); w.u8(state.tick - e.tick); w.u8(EVENTS.indexOf(e.kind) << 4 | ITEM_KINDS.indexOf(e.item));
    w.u8(slot(e.car) << 4 | slot(e.target)); w.u8(int(e.damage, 255, 0, 255));
    w.s16(i16(e.x, 20)); w.s16(i16(e.y, 20)); w.s16(i16(e.h, 200));
  }
  return w.done();
}

/** null when the frame is damaged or belongs to another race. */
export function unpackState(data: Bytes, race: number, setup: RaceSetup): { end: boolean; state: SimState } | null {
  if (data.length < 8 || (data[0] !== KIND_SNAP && data[0] !== KIND_END) || data[1] !== race) return null;
  try { return unpack(data, setup); } catch (e) { if (e instanceof RangeError) return null; throw e; }
}

function unpack(data: Bytes, setup: RaceSetup): { end: boolean; state: SimState } | null {
  const r = new Reader(data);
  r.at = 2;
  const tick = r.u32(), phase = PHASES[r.u8()];
  if (!phase || r.u8() !== setup.drivers.length) return null;
  const state = createRace(setup), ids = state.cars.map((c) => c.id);
  state.tick = tick;
  state.time = (tick - COUNTDOWN * TICK_RATE) / TICK_RATE;
  state.phase = phase;
  const until = (step = 1): number => { const n = r.u8(); return n ? tick + n * step : 0; };
  const ticks = (): number => r.u8() / TICK_RATE;
  for (const c of state.cars) {
    c.x = r.s32() / 1000; c.y = r.s32() / 1000; c.h = r.s16() / 200; c.heading = r.s16() / TURN;
    c.vx = r.s16() / 200; c.vy = r.s16() / 200; c.vh = r.s16() / 200;
    c.nitro = r.u16() / 65535; c.damage = r.u16() / 65535; c.progress = r.u32() / 2 ** 32;
    c.lap = r.u8() - 1; c.checkpoint = r.u8() % CHECKPOINTS; c.place = r.u8();
    const flags = r.u8();
    c.drifting = (flags & 1) !== 0; c.airborne = (flags & 2) !== 0; c.wet = (flags & 4) !== 0;
    c.nitroOn = (flags & 8) !== 0; c.isBot = (flags & 16) !== 0; c.surface = SURFACES[flags >> 6]!;
    c.steer = r.s16() / 32767; c.yaw = r.s16() / 2000;
    c.slick = ticks(); c.boost = ticks(); c.ghost = ticks(); c.stuck = ticks(); c.wrongWay = r.u16() / TICK_RATE;
    c.lastInputSeq = r.u32(); c.lapStart = r.s32() / TIME;
    const finish = r.s32() / TIME;
    c.finishTime = flags & 32 ? finish : null;
    c.lapTimes = Array.from({ length: r.u8() }, () => { const hi = r.u8(); return (hi * 65536 + r.u16()) / TIME; });

    const held = r.u8(), kind = held & 15;
    if (kind > ITEM_KINDS.length) return null;
    c.item = kind ? ITEM_KINDS[kind - 1]! : null; c.hop = (held & 16) !== 0;
    for (const k of GEAR_SLOTS) { c.ammo[k] = r.u8(); c.cooldownUntil[k] = until(2); }
    c.jammedUntil = until(); c.spinUntil = until(); c.slowUntil = until(); c.shieldUntil = until(); c.ropeUntil = until();
    c.destroyedUntil = until(); c.protectedUntil = until();
    c.slowFactor = r.u8() / 255;
    const who = r.u8();
    c.ropeTarget = ids[who >> 4] ?? null; c.lastHitBy = ids[who & 15] ?? null;
    c.hits = r.u8(); c.wrecks = r.u8();
    c.respawn = held & 32 ? { x: r.s32() / 1000, y: r.s32() / 1000, h: r.s16() / 200, heading: r.s16() / TURN } : null;
  }
  if (r.u8() !== state.boxes.length) return null;
  for (const b of state.boxes) b.readyAt = until(2);
  state.nextId = r.u32();
  for (let n = r.u8(); n > 0; n--) {
    const head = r.u8(), kind = ENTITIES[head >> 4], owner = ids[head & 15];
    if (!kind || owner === undefined) return null;
    const id = state.nextId - r.u16(), end = until(8), x = r.s16() / 20, y = r.s16() / 20, h = r.s16() / 200;
    const still = head >> 4 < STILL, turn = still ? (r.u8() / 255 - 0.5) * 2 * Math.PI : 0;
    const vx = still ? 0 : r.s16() / 200, vy = still ? 0 : r.s16() / 200;
    state.entities.push({ id, kind, owner, x, y, h, heading: still ? turn : Math.atan2(vy, vx), vx, vy, until: end, t: 0, level: 1, bounced: false });
  }
  for (let n = r.u8(); n > 0; n--) {
    const id = state.nextId - r.u16(), at = tick - r.u8(), what = r.u8(), who = r.u8(), damage = r.u8() / 255;
    const kind = EVENTS[what >> 4], item = ITEM_KINDS[what & 15], car = ids[who >> 4];
    if (!kind || !item || car === undefined) return null;
    const x = r.s16() / 20, y = r.s16() / 20, h = r.s16() / 200;
    state.events.push({ id, tick: at, kind, item, car, target: ids[who & 15] ?? null, damage, x, y, h });
  }
  return r.at === data.length ? { end: data[0] === KIND_END, state } : null;
}
