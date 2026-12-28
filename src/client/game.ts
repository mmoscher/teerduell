/** Runs one race: simulation source, view, HUD, sound and controls. */
import { getCar } from '../shared/content';
import { GEAR, tunedSpec } from '../shared/content/garage';
import { createRace, stepRace, type SimCar } from '../shared/sim/race';
import { getGeometry } from '../shared/sim/track';
import { DT, GEAR_SLOTS, NO_INPUT, type CarInput, type CarState, type RaceSetup, type RaceState } from '../shared/types';
import { audio } from './audio';
import type { InputManager } from './input';
import { clamp, engineState, steerShare, GHOST_RATE, ghostPose, hashString, lerpPose, poseOf, WrongWayDetector, type GhostLap, type Pose } from './logic';
import type { NetClient, NetRace } from './net/client';
import { RaceView } from './render/raceView';
import type { Stage } from './render/stage';
import { loadGhost, saveSettings, settings } from './store';
import { h } from './ui/dom';
import { GearPanel } from './ui/gear';
import { Hud } from './ui/hud';
import { TouchControls, vibrate } from './ui/touch';

export interface RaceSource { readonly view: RaceState; readonly meId: number; update(dt: number, input: CarInput): void; pose(id: number): Pose | undefined; dispose(): void }

/** Fixed 60 Hz steps with interpolated drawing. */
export class LocalRace implements RaceSource {
  readonly view: RaceState;
  private acc = 0;
  private readonly prev = new Map<number, Pose>();
  constructor(setup: RaceSetup, readonly meId: number) { this.view = createRace(setup); this.keep(); }
  private keep(): void { for (const c of this.view.cars) this.prev.set(c.id, poseOf(c)); }
  update(dt: number, input: CarInput): void {
    // Very slow devices drop time instead of falling into a spiral.
    this.acc = Math.min(this.acc + dt, 10 * DT);
    const inputs = new Map([[this.meId, input]]);
    for (; this.acc >= DT; this.acc -= DT) { this.keep(); stepRace(this.view, inputs); }
  }
  pose(id: number): Pose | undefined {
    const c = this.view.cars.find((k) => k.id === id);
    return c && lerpPose(this.prev.get(id), c, this.acc / DT);
  }
  dispose(): void { /* nothing to release */ }
}
export class OnlineRace implements RaceSource {
  constructor(private readonly race: NetRace, readonly meId: number) {}
  get view(): RaceState { return this.race.view; }
  update(dt: number, input: CarInput): void { this.race.update(dt, input); }
  pose(id: number): Pose | undefined { return this.race.view.cars.find((c) => c.id === id); }
  dispose(): void { this.race.dispose(); }
}

/** Computes the times of cars still on the track once all players are through. */
export class Settler {
  readonly state: RaceState;
  private readonly limit: number;
  constructor(from: RaceState) {
    this.state = structuredClone(from);
    this.limit = Math.min(...from.cars.map((c) => c.finishTime ?? Infinity), from.time) + 45;
  }
  /** Works for a few milliseconds; true when every time is known or the limit is reached. */
  run(budgetMs: number): boolean {
    const s = this.state, end = performance.now() + budgetMs;
    // People who did not finish stay without a time.
    const waiting = () => s.time < this.limit && s.cars.some((c) => c.isBot && c.finishTime === null);
    while (waiting()) {
      for (let i = 0; i < 6; i++) { s.phase = 'racing'; stepRace(s, new Map()); } // laps count only while racing
      if (performance.now() > end) return !waiting();
    }
    return true;
  }
}

export interface GameOptions {
  trackId: string; source: RaceSource; solo: boolean; net?: NetClient;
  onPause(): void; onEnd(state: RaceState, ghost: GhostLap | null): void;
}
const smallScreen = () => Math.min(innerWidth, innerHeight) < 560;

export class Game {
  readonly el: HTMLElement;
  readonly hud: Hud;
  view!: RaceView;
  paused = false;
  get source(): RaceSource { return this.o.source; }
  touch: TouchControls | null = null;
  private readonly topSpeed: number;
  private readonly wrong = new WrongWayDetector();
  private prev: Pick<SimCar, 'boost' | 'wet' | 'airborne'> & { laps: number } | null = null;
  private readonly prevSpeeds = new Map<number, [number, number]>();
  private lastCount = 99; private over = -1; private settler: Settler | null = null; private ended = false; private lastHit = 0;
  private readonly ghost: GhostLap | null;
  /** Only in races with items. */
  private readonly gear: GearPanel | null;
  private readonly seen = new Set<number>(); private lastPressed = 0; private held: CarState['item'] = null;
  private frames: number[] = []; private recordLap = 0; private bestRun: GhostLap | null = null;

  constructor(private readonly stage: Stage, private readonly input: InputManager, private readonly o: GameOptions, touch: boolean) {
    const me = o.source.view.cars.find((c) => c.id === o.source.meId);
    this.topSpeed = me ? getCar(me.specId).topSpeed : 55;
    this.ghost = o.solo ? loadGhost(o.trackId) : null;
    this.gear = o.source.view.items && me ? new GearPanel() : null;
    this.hud = new Hud(o.trackId, o.solo, smallScreen(), this.gear);
    // Browsers send a click only for the first finger, so touches act on pointerup instead.
    const btn = (label: string, cls: string, act: () => void) => {
      let touched = -1000;
      return h('button', {
        type: 'button', class: `hud-btn ${cls}`, 'aria-label': label, tabindex: '-1',
        onpointerup: (e: PointerEvent) => { if (e.pointerType === 'touch') { touched = e.timeStamp; act(); } },
        onclick: (e: MouseEvent) => { if (e.timeStamp - touched > 700) act(); },
      });
    };
    this.hud.corner.append(btn('Kamera wechseln', 'cam', () => this.camera()), btn('Pause', 'pause', () => o.onPause()));
    this.el = h('div', { class: 'game' }, this.hud.el);
    this.buildView();
    if (touch) this.showTouch();
    audio.startRace(); audio.playMusic('race', 1 + hashString(o.trackId) % 9);
  }
  /** Also used after the WebGL context was lost or the quality changed. */
  buildView(): void {
    this.view?.dispose();
    this.view = new RaceView(this.stage, this.o.trackId, this.o.source.view.cars, this.o.source.meId, settings.chase ? 'chase' : 'iso', this.o.source.view.items);
    this.view.compact = smallScreen();
    this.view.onBolt = (id) => { audio.use('bolts', id === this.o.source.meId ? 0.8 : this.near(id) * 0.5); };
  }
  showTouch(): void { if (this.touch) return; this.touch = new TouchControls(this.gear); this.el.append(this.touch.el); this.el.classList.add('has-touch'); }
  hideTouch(): void { if (!this.touch) return; this.touch.dispose(); this.touch = null; this.gear?.dock(); this.el.classList.remove('has-touch'); }
  /** After touch options changed in the pause menu. */
  refreshTouch(): void { if (this.touch) { this.hideTouch(); this.showTouch(); } }
  camera(): void { saveSettings({ chase: this.view.toggleCamera() === 'chase' }); }

  frame(dt: number): void {
    const { source, net, solo, trackId } = this.o;
    const running = !this.ended && (net ? !net.paused : !this.paused);
    let input = this.paused ? NO_INPUT : this.input.drive(dt);
    if (this.touch && !this.paused) {
      const c = this.o.source.view.cars.find((k) => k.id === this.o.source.meId), v = c ? Math.hypot(c.vx, c.vy) : 0;
      if (this.o.source.view.phase === 'countdown') this.touch.centre(dt);
      input = this.touch.apply(input, dt, (drift) => (c ? steerShare(tunedSpec(getCar(c.specId), c.loadout.parts), v, drift) : 1));
      if (this.touch.sensorMissing) { this.refreshTouch(); this.hud.message('Kein Lagesensor: Lenke mit dem linken Daumen', 4); }
    }
    if (this.over >= 0) input = NO_INPUT;
    if (running) { source.update(dt, input); this.dryFire(input); }
    const s = source.view, me = s.cars.find((c) => c.id === source.meId) as SimCar | undefined;
    const poses = new Map<number, Pose>();
    for (const c of s.cars) { const p = source.pose(c.id); if (p) poses.set(c.id, p); }
    const ghost = this.updateGhost(s, me);
    if (running) this.events(dt, s, me, poses);
    this.view.update(running ? dt : 0, s, poses, input);

    const rpm = me ? engineState(Math.hypot(me.vx, me.vy), this.topSpeed).rpm : 0;
    const wrongWay = running && !!me && s.phase === 'racing' && me.finishTime === null && this.wrong.update(me, getGeometry(trackId).at(me.progress).heading, dt);
    const laps = [...me?.lapTimes ?? [], ...(solo && this.ghost ? [this.ghost.time] : [])];
    this.hud.update(dt, s, me, { best: laps.length ? Math.min(...laps) : null, rpm, wrongWay, nitroOn: !!me?.nitroOn, ghost });
    if (me) {
      const side = Math.abs(me.vy * Math.cos(me.heading) - me.vx * Math.sin(me.heading));
      audio.updateRace(me, s.cars.filter((c) => c !== me), input.throttle, clamp((side - 2.5) / 9, 0, 1), !!me.nitroOn, this.topSpeed, !running || this.paused);
    }
    if (!this.ended) this.finish(dt, s, me);
  }

  /** Click when gear is pressed that has nothing left. */
  private dryFire(i: CarInput): void {
    const s = this.o.source.view, me = this.gear && s.cars.find((c) => c.id === this.o.source.meId); if (!me) return;
    const now = (i.front ? 1 : 0) | (i.rear ? 2 : 0) | (i.special ? 4 : 0), fresh = now & ~this.lastPressed; this.lastPressed = now;
    if (GEAR_SLOTS.some((k, n) => fresh & (1 << n) && me.loadout.gear[k] && me.ammo[k] <= 0)) audio.empty();
  }

  private updateGhost(s: RaceState, me: SimCar | undefined): Pose | null {
    if (!this.o.solo || !me) return null;
    if (me.lapTimes.length !== this.recordLap) {
      const t = me.lapTimes.at(-1)!;
      if (t < (this.bestRun?.time ?? this.ghost?.time ?? Infinity)) this.bestRun = { time: t, specId: me.specId, frames: this.frames };
      this.frames = []; this.recordLap = me.lapTimes.length;
    }
    const t = s.time - me.lapStart, racing = s.phase === 'racing' && me.finishTime === null;
    if (racing && t >= 0 && this.frames.length / 4 <= t * GHOST_RATE) for (const v of [me.x, me.y, me.h, me.heading]) this.frames.push(Math.round(v * 100) / 100);
    const g = this.bestRun ?? this.ghost, p = g && me.finishTime === null ? ghostPose(g, Math.max(0, t)) : null;
    this.view.setGhost(g?.specId ?? null, p);
    return p;
  }

  private events(dt: number, s: RaceState, me: SimCar | undefined, poses: ReadonlyMap<number, Pose>): void {
    const count = s.phase === 'countdown' ? Math.ceil(-s.time) : 0;
    if (count !== this.lastCount) {
      if (count > 0) audio.countdown(false); else if (this.lastCount <= 3) { audio.countdown(true); vibrate(60); }
      this.lastCount = count;
    }
    // Hits show up as sudden changes of velocity.
    const now = performance.now();
    for (const c of s.cars) {
      const old = this.prevSpeeds.get(c.id); this.prevSpeeds.set(c.id, [c.vx, c.vy]);
      // Wrecks and cars that come back jump; that is no hit.
      if (!old || c.airborne || c.destroyedUntil > s.tick || (c as SimCar).protectedUntil > s.tick) continue;
      const dv = Math.hypot(c.vx - old[0], c.vy - old[1]) - 45 * dt - 1.6;
      if (dv < 1.2 || Math.hypot(c.vx, c.vy) < 0.01) continue;
      const k = clamp(dv / 14, 0.1, 1), p = poses.get(c.id) ?? c;
      if (c === me) {
        if (now - this.lastHit < 140) continue;
        this.lastHit = now; audio.collision(k); this.view.bump(k); this.view.sparks(p, k); vibrate(Math.round(20 + k * 60));
      } else if (me && Math.hypot(c.x - me.x, c.y - me.y) < 40) { this.view.sparks(p, k * 0.6); audio.collision(k, 0.3); }
    }
    this.itemEvents(s, me);
    if (!me) return;
    const p = this.prev;
    if (p) {
      if (me.lapTimes.length > p.laps && me.finishTime === null) {
        audio.lap();
        const t = me.lapTimes.at(-1)!, best = Math.min(...me.lapTimes.slice(0, -1), this.ghost?.time ?? Infinity);
        const diff = Number.isFinite(best) ? ` (${t < best ? '−' : '+'}${Math.abs(t - best).toFixed(2).replace('.', ',')})` : '';
        this.hud.message(me.lap === s.laps - 1 ? `Letzte Runde!${diff}` : t < best ? `Beste Runde!${diff}` : `Runde ${me.lap} geschafft${diff}`);
      }
      if (me.boost > p.boost + 0.3) { audio.boost(); vibrate(35); }
      if (me.wet && !p.wet) audio.splash();
      if (p.airborne && !me.airborne) { audio.land(); this.view.bump(0.35); }
    }
    this.prev = { laps: me.lapTimes.length, boost: me.boost, wet: me.wet, airborne: me.airborne };
  }

  /** How loud something at this car is for the player, 0..1. */
  private near(id: number | null): number {
    const cars = this.o.source.view.cars, me = cars.find((c) => c.id === this.o.source.meId), c = cars.find((k) => k.id === id);
    return me && c ? 1 / (1 + (Math.hypot(c.x - me.x, c.y - me.y) / 22) ** 2) : 0;
  }
  /** Sound, vibration, texts and effects for everything gear and crates cause. Each event counts once. */
  private itemEvents(s: RaceState, me: CarState | undefined): void {
    if (!s.items) return;
    if (me && me.item !== this.held) { this.held = me.item; if (me.item) this.hud.found(me.item); }
    const name = (id: number | null) => s.cars.find((c) => c.id === id)?.name ?? 'Gegner';
    for (const e of s.events) {
      if (this.seen.has(e.id)) continue;
      this.seen.add(e.id);
      this.view.itemEvent(e, s);
      const mine = !!me && e.car === me.id, atMe = !!me && e.target === me.id, loud = mine || atMe ? 1 : this.near(e.target ?? e.car);
      switch (e.kind) {
        case 'pickup': if (mine) { audio.pickup(); vibrate(20); if (me!.item !== e.item) this.hud.message(`${GEAR[e.item].name} nachgeladen`, 1.4); } break;
        case 'use': if (e.item !== 'bolts') audio.use(e.item, loud); if (mine) vibrate(e.item === 'horn' || e.item === 'spring' ? 45 : 25); break;
        case 'blocked': audio.blocked(loud); if (atMe) this.hud.message('Abgewehrt', 1.2); break;
        case 'hit':
          if (e.damage > 0) audio.hit(e.damage, loud * (mine && !atMe ? 0.8 : 1));
          if (atMe) {
            const k = clamp(e.damage / 0.35, 0, 1);
            this.view.bump(e.damage > 0 ? 0.25 + k * 0.75 : 0.2); vibrate(e.damage > 0 ? Math.round(15 + k * 110) : 30);
            if (e.damage > 0) this.hud.hurt(e.damage);
            // Tar, horn and bolts speak for themselves.
            if ((e.damage > 0 && e.item !== 'bolts') || e.item === 'radar' || e.item === 'jammer') this.hud.message(`${GEAR[e.item].name} von ${name(e.car)}`, 1.6);
          } else if (mine && e.item !== 'bolts' && e.damage > 0) this.hud.message(`${name(e.target)} getroffen`, 1.4);
          break;
        case 'destroyed':
          audio.explosion(mine ? 1 : Math.max(0.25, this.near(e.car)));
          if (mine) { this.view.bump(1); vibrate([140, 60, 220]); this.hud.hurt(0.5); } else {
            this.view.bump(this.near(e.car) * 0.5);
            if (atMe) { this.hud.message(`${name(e.car)} zerstört!`, 2.6); vibrate([40, 40, 80]); }
          }
          break;
        case 'respawn': audio.respawn(loud); if (mine) vibrate(40); break;
      }
    }
    if (this.seen.size > 500) for (const id of [...this.seen].slice(0, 250)) this.seen.delete(id);
  }

  private finish(dt: number, s: RaceState, me: SimCar | undefined): void {
    const through = me ? me.finishTime !== null : false;
    if (s.phase !== 'finished' && !through) return;
    if (this.over < 0) {
      this.over = 0;
      if (through) { audio.finish(me!.place === 1); this.hud.message(this.o.solo ? 'Im Ziel!' : `Im Ziel: Platz ${me!.place}`, 60); vibrate([60, 60, 120]); }
      else this.hud.message('Rennen beendet', 60);
    }
    this.over += dt;
    if (this.o.net && s.phase !== 'finished') { if (this.over > 3) this.hud.notice('Warte auf die anderen …'); return; }
    if (this.over < 1.2) return;
    // Online the host has settled the table already.
    if (this.o.net) { if (this.over > 2.6) { this.ended = true; this.o.onEnd(s, null); } return; }
    this.settler ??= new Settler(s);
    if (this.settler.run(5) && this.over > 2.6) { this.ended = true; this.o.onEnd(this.settler.state, this.bestRun); }
  }

  render(): void { this.view.render(); }
  dispose(): void { this.hideTouch(); this.view.dispose(); this.o.source.dispose(); audio.stopRace(); this.el.remove(); }
}
