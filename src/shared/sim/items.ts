/** Crates, gear, things on the road, damage and wrecks. Runs only on the host (or offline), never in the prediction. */
import { armour, COOLDOWNS, GEAR, getCar } from '../content';
import {
  DT, GEAR_SLOTS, ITEM_KINDS, TICK_RATE, type CarInput, type GearSlot, type ItemEntity, type ItemEvent, type ItemKind, type RaceState,
} from '../types';
import { hash01 } from './hash';
import { CAR_HALF, CAR_RADIUS, clearEffects, overlap, raceDistance, SPIN_TICKS, type SimCar } from './physics';
import { getGeometry, wrap01, wrapAngle, wrapDelta, type TrackGeometry, type TrackSample } from './track';

const sec = (s: number): number => Math.round(s * TICK_RATE);

/** Everything worth tuning. Arrays are per gear level; crate items count as level 1. */
export const TUNING = {
  /** damage of a direct hit; everything that is missing deals none */
  damage: { bolts: 0.06, cone: 0.26, plate: 0.28, tyre: 0.45 } as Partial<Record<ItemKind, number>>,
  level: [1, 1.2, 1.4],
  /** worst quality of a hit; a direct one counts 1 */
  graze: 0.4,
  /** exponent of 1200 kg / mass */
  mass: 0.4,
  slowTar: [0.5, 0.45, 0.4], slowRadar: [0.85, 0.82, 0.79], // factor on the top speed
  hornRange: [12, 13.5, 15], hornPush: [9, 11, 13], // m, m/s
  springUp: [10, 10.8, 11.6], // m/s
  repair: [0.5, 0.7, 1],
  jamRange: [25, 29, 33],
  ropeRange: 60, boltRange: 45,
} as const;
/** Nobody can fire earlier, race seconds. */
export const ITEM_START = 3;
export const BOX_RESPAWN = sec(5);
export const MAX_ENTITIES = 40;
export const WRECK_TICKS = sec(2), PROTECT_TICKS = sec(2.5), CREDIT_TICKS = sec(5);
const SLOW_TAR = sec(1.5), SLOW_RADAR = sec(2), JAM = sec(3), ROPE = sec(2.5), SHIELD = sec(4), SPIN_SAFE = sec(2);
const PLATE_LIFE = sec(25), PLATE_ARM = sec(0.5), TAR_LIFE = sec(20), EVENT_LIFE = sec(0.5);
/** Contact radius of the things on the road, metres. */
export const ENTITY_RADIUS: Record<ItemEntity['kind'], number> = { tar: 2, cone: 0.5, tyre: 0.7, bolt: 0.2, plate: 1.1 };
const BOX_RADIUS = 1.1;
const BOLT_SPEED = 90, CONE_SPEED = 32, TYRE_GAIN = 16;

/** What the simulation needs beyond the contract; `t` is a hint for locating it on the road. */
export interface SimEntity extends ItemEntity { t: number; level: number; bounced: boolean }
interface ItemState extends RaceState { seed: number; nextId: number; cars: SimCar[]; entities: SimEntity[] }

const clamp = (v: number, lo: number, hi: number): number => v < lo ? lo : v > hi ? hi : v;

// ---- crates ----

export interface BoxPosition { x: number; y: number; h: number }
const boxCache = new WeakMap<TrackGeometry, BoxPosition[]>();

/** 3 to 5 rows of 3 to 4 crates per lap on fairly straight road, clear of the grid, ramps and hazards. */
export function boxPositions(g: TrackGeometry): BoxPosition[] {
  const known = boxCache.get(g);
  if (known) return known;
  const S = g.samples, n = S.length, step = g.length / n;
  const cost = S.map((s, i) => {
    let bend = 0;
    for (let k = -8; k <= 4; k++) bend = Math.max(bend, Math.abs(S[(i + k + n) % n]!.curvature));
    if (s.dist < 70 || s.dist > g.length - 60) return Infinity;
    for (const z of g.def.hazards) {
      const d = wrapDelta(i / n - z.t) * g.length; // positive: behind the hazard
      if (d > -z.radius - 12 && d < z.radius + (z.kind === 'ramp' ? 75 : 12)) return Infinity;
    }
    return bend * 4;
  });
  const rows = clamp(Math.round(g.length / 380), 3, 5), taken: number[] = [];
  for (let r = 0; r < rows; r++) {
    let best = -1, bestCost = Infinity;
    for (let i = 0; i < n; i++) {
      if (taken.some((k) => Math.abs(wrapDelta((i - k) / n)) * g.length < Math.min(110, g.length / rows * 0.6))) continue;
      const c = cost[i]! + Math.abs(wrapDelta(i / n - (r + 0.5) / rows)) * rows * 0.05;
      if (c < bestCost) { bestCost = c; best = i; }
    }
    if (best >= 0) taken.push(best);
  }
  const out: BoxPosition[] = [];
  for (const i of taken.sort((a, b) => a - b)) {
    const s = S[i]!, count = s.width >= 15 ? 4 : 3, reach = s.width / 2 - 2.2;
    for (let k = 0; k < count; k++) {
      const o = reach - 2 * reach * k / (count - 1);
      out.push({ x: s.x - Math.sin(s.heading) * o, y: s.y + Math.cos(s.heading) * o, h: g.groundHeight(i * step / g.length, o) });
    }
  }
  boxCache.set(g, out);
  return out;
}

/** Chance of each crate item in front (first number) and at the back. */
const DRAW: Record<ItemKind, readonly [number, number]> = {
  tar: [4, 1], horn: [4, 1], service: [4, 1.5], plate: [4, 1.5], spring: [2, 2], jammer: [1.5, 1.5], cone: [2, 3.5], bolts: [1, 2],
  tyre: [0.3, 4.5], rope: [0, 3.5], radar: [0, 3],
};
/** `skip` lists what the car carries anyway, so a crate always brings something else. */
export function drawItem(place: number, cars: number, roll: number, skip: readonly (ItemKind | undefined)[] = []): ItemKind {
  const back = cars > 1 ? (place - 1) / (cars - 1) : 0;
  const weight = (k: ItemKind): number => skip.includes(k) ? 0 : DRAW[k][0] * (1 - back) + DRAW[k][1] * back;
  let left = roll * ITEM_KINDS.reduce((sum, k) => sum + weight(k), 0);
  for (const k of ITEM_KINDS) { left -= weight(k); if (left < 0) return k; }
  return 'tar';
}

export const maxAmmo = (kind: ItemKind, level: number): number => GEAR[kind].ammo[clamp(level, 1, 3) - 1]!;

function openBoxes(s: ItemState, g: TrackGeometry): void {
  boxPositions(g).forEach((p, i) => {
    const box = s.boxes[i];
    if (!box || box.readyAt > s.tick) return;
    for (const c of s.cars) {
      if (!active(c) || Math.abs(c.h - p.h) > 1.6 || !touches(c, p.x, p.y, BOX_RADIUS)) continue;
      box.readyAt = s.tick + BOX_RESPAWN;
      let got: ItemKind | null = null, low = 1, slot: GearSlot | null = null;
      for (const k of GEAR_SLOTS) {
        const gear = c.loadout.gear[k];
        const share = gear ? c.ammo[k] / maxAmmo(gear.kind, gear.level) : 1;
        if (share < low) { low = share; slot = k; }
      }
      if (slot) {
        const gear = c.loadout.gear[slot]!, full = maxAmmo(gear.kind, gear.level);
        c.ammo[slot] = Math.min(full, c.ammo[slot] + Math.ceil(full * 0.3));
        got = gear.kind;
      }
      if (c.item === null) got = c.item = drawItem(c.place, s.cars.length, hash01(s.seed, s.tick, c.id), GEAR_SLOTS.map((k) => c.loadout.gear[k]?.kind));
      emit(s, 'pickup', got ?? c.item, c.id, null, 0, p.x, p.y, p.h);
      return;
    }
  });
}

// ---- helpers ----

/** Takes part in the fighting, as user and as target. */
const active = (c: SimCar): boolean => c.destroyedUntil === 0 && c.finishTime === null;

function emit(s: ItemState, kind: ItemEvent['kind'], item: ItemKind, car: number, target: number | null, damage: number, x: number, y: number, h: number): void {
  s.events.push({ id: s.nextId++, tick: s.tick, kind, item, car, target, damage, x, y, h });
}

/** Does a circle touch the body? */
function touches(c: SimCar, x: number, y: number, r: number): boolean {
  const dx = x - c.x, dy = y - c.y, reach = CAR_RADIUS + r;
  if (Math.abs(dx) > reach + CAR_HALF || Math.abs(dy) > reach + CAR_HALF) return false;
  const cos = Math.cos(c.heading), sin = Math.sin(c.heading), along = clamp(dx * cos + dy * sin, -CAR_HALF, CAR_HALF);
  return Math.hypot(dx - cos * along, dy - sin * along) < reach;
}

/** 1 for a hit in the middle, down to `graze` at the edge; measured across the closing speed. */
export function hitQuality(c: SimCar, e: { x: number; y: number; vx: number; vy: number }, radius: number): number {
  const rx = e.vx - c.vx, ry = e.vy - c.vy, v = Math.hypot(rx, ry), dx = e.x - c.x, dy = e.y - c.y;
  const miss = v > 1 ? Math.abs(dx * ry - dy * rx) / v : Math.hypot(dx, dy);
  return clamp(1.15 - 0.75 * miss / (CAR_RADIUS + radius), TUNING.graze, 1);
}

/** Damage of a hit on this car, 0..1. */
export function hitDamage(kind: ItemKind, level: number, quality: number, target: SimCar): number {
  return (TUNING.damage[kind] ?? 0) * TUNING.level[clamp(level, 1, 3) - 1]! * clamp(quality, TUNING.graze, 1)
    * armour(target.loadout.parts.body) * (1200 / getCar(target.specId).mass) ** TUNING.mass;
}

/** Returns false when a shield or the protection after a wreck took it. */
function hit(s: ItemState, owner: SimCar | undefined, c: SimCar, kind: ItemKind, level: number, quality: number, x: number, y: number, counts = true): boolean {
  const by = owner?.id ?? c.id;
  if (c.protectedUntil > 0 || c.shieldUntil > 0) {
    // A single bolt only wears the shield down.
    if (c.protectedUntil === 0) c.shieldUntil = kind === 'bolts' && c.shieldUntil - sec(0.8) > s.tick ? c.shieldUntil - sec(0.8) : 0;
    emit(s, 'blocked', kind, by, c.id, 0, x, y, c.h + 0.6);
    return false;
  }
  const damage = hitDamage(kind, level, quality, c);
  c.damage = Math.min(1, c.damage + damage);
  c.lastHitBy = by; c.lastHitAt = s.tick; c.lastHitItem = kind;
  if (owner && counts) {
    if (kind !== 'bolts') owner.hits++;
    else if (++owner.boltHits === 5) { owner.boltHits = 0; owner.hits++; }
  }
  emit(s, 'hit', kind, by, c.id, damage, x, y, c.h + 0.6);
  return true;
}

function spin(s: ItemState, c: SimCar): void {
  if (s.tick < c.spinSafe) return;
  c.spinUntil = s.tick + SPIN_TICKS;
  c.spinSafe = c.spinUntil + SPIN_SAFE;
  c.slowUntil = c.ropeUntil = 0; c.ropeTarget = null;
}
/** Only a stronger slowdown replaces a running one. */
const canSlow = (s: ItemState, c: SimCar, factor: number): boolean => s.tick >= c.spinSafe && (c.slowUntil <= s.tick || factor < c.slowFactor);
function slow(s: ItemState, c: SimCar, factor: number, ticks: number): void {
  if (!canSlow(s, c, factor)) return;
  c.slowFactor = factor; c.slowUntil = s.tick + ticks;
}

function place(s: ItemState, g: TrackGeometry, owner: SimCar, kind: ItemEntity['kind'], level: number, along: number, dir: number, speed: number, ticks: number): void {
  const cos = Math.cos(dir), sin = Math.sin(dir);
  let x = owner.x + cos * along, y = owner.y + sin * along;
  const loc = g.locate(x, y, owner.h, owner.progress), m = loc.sample;
  const limit = (loc.offset > 0 ? m.barrierL : m.barrierR) - ENTITY_RADIUS[kind], offset = clamp(loc.offset, -limit, limit);
  if (offset !== loc.offset) { x = m.x - Math.sin(m.heading) * offset; y = m.y + Math.cos(m.heading) * offset; }
  if (s.entities.length >= MAX_ENTITIES) { // the one that would vanish first makes room
    let k = 0;
    s.entities.forEach((e, i) => { if (e.until < s.entities[k]!.until) k = i; });
    s.entities.splice(k, 1);
  }
  s.entities.push({
    id: s.nextId++, kind, owner: owner.id, x, y, h: g.groundHeight(loc.t, offset) + (kind === 'bolt' ? 0.6 : 0), heading: wrapAngle(dir),
    vx: speed ? owner.vx + cos * speed : 0, vy: speed ? owner.vy + sin * speed : 0, until: s.tick + ticks, t: loc.t, level, bounced: false,
  });
}

/** Metres along the road from a to b, positive when b is ahead. */
const gapTo = (g: TrackGeometry, a: { progress: number }, b: { progress: number }): number => wrapDelta(b.progress - a.progress) * g.length;

function carAhead(s: ItemState, g: TrackGeometry, c: SimCar, range: number): SimCar | null {
  let best: SimCar | null = null, near = range;
  for (const o of s.cars) {
    const gap = gapTo(g, c, o);
    if (o !== c && active(o) && gap > 0 && gap < near) { near = gap; best = o; }
  }
  return best;
}

/** Slight help for the bolt thrower: a few degrees towards a car that is nearly in line. */
function aim(s: ItemState, c: SimCar): number {
  let turn = 0, best = 0.14;
  for (const o of s.cars) {
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (o === c || !active(o) || d < 3 || d > TUNING.boltRange || Math.abs(o.h - c.h) > 3) continue;
    const time = d / BOLT_SPEED;
    const off = wrapAngle(Math.atan2(dy + (o.vy - c.vy) * time, dx + (o.vx - c.vx) * time) - c.heading);
    if (Math.abs(off) < best) { best = Math.abs(off); turn = off; }
  }
  return c.heading + clamp(turn, -0.045, 0.045);
}

// ---- using ----

/** false when it would be wasted, for instance a rope without anybody ahead: then nothing is used up. */
function use(s: ItemState, g: TrackGeometry, c: SimCar, kind: ItemKind, level: number, crate: boolean): boolean {
  const L = clamp(level, 1, 3) - 1;
  let target: number | null = null, silent = false;
  switch (kind) {
    case 'tar': place(s, g, c, 'tar', level, -4.5, c.heading, 0, TAR_LIFE); break;
    case 'plate': place(s, g, c, 'plate', level, -3.6, c.heading, 0, PLATE_LIFE); break;
    case 'cone': place(s, g, c, 'cone', level, 3, c.heading, CONE_SPEED, sec(2.5)); break;
    case 'tyre': place(s, g, c, 'tyre', level, 3, c.heading, TYRE_GAIN, sec(8)); break;
    case 'bolts': {
      const dir = aim(s, c), life = Math.round((TUNING.boltRange - 4) / BOLT_SPEED * TICK_RATE);
      // From a crate: one handful. Otherwise the event marks the start of a burst, the rest is visible as things in the air.
      if (crate) for (let k = -2; k <= 2; k++) place(s, g, c, 'bolt', level, 2.4, dir + k * 0.025, BOLT_SPEED, life);
      else { place(s, g, c, 'bolt', level, 2.4, dir, BOLT_SPEED, life); silent = s.tick - c.cooldownUntil.front < 12 && c.cooldownUntil.front > 0; }
      break;
    }
    case 'horn': {
      const range = TUNING.hornRange[L]!;
      s.entities = s.entities.filter((e) => (e.kind !== 'cone' && e.kind !== 'tyre') || e.owner === c.id
        || Math.hypot(e.x - c.x, e.y - c.y) > range || Math.abs(e.h - c.h) > 3);
      for (const o of s.cars) {
        const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1;
        if (o === c || !active(o) || d > range || Math.abs(o.h - c.h) > 3 || !hit(s, c, o, kind, level, 1, o.x, o.y)) continue;
        const v = TUNING.hornPush[L]! * (1 - 0.6 * d / range) * (1200 / getCar(o.specId).mass) ** TUNING.mass;
        o.vx += dx / d * v; o.vy += dy / d * v;
      }
      break;
    }
    case 'spring':
      if (c.airborne || c.spinUntil > 0) return false;
      c.vh = Math.max(0, c.vh) + TUNING.springUp[L]!; c.airborne = c.hop = true;
      break;
    case 'rope': {
      const o = carAhead(s, g, c, TUNING.ropeRange);
      if (!o) return false;
      c.ropeTarget = target = o.id; c.ropeUntil = s.tick + ROPE;
      break;
    }
    case 'radar': {
      const ahead = s.cars.filter((o) => o !== c && active(o) && raceDistance(o) > raceDistance(c));
      if (!ahead.length) return false;
      const f = TUNING.slowRadar[L]!;
      let any = false;
      for (const o of ahead) if (canSlow(s, o, f) && hit(s, c, o, kind, level, 1, o.x, o.y, !any)) { any = true; slow(s, o, f, SLOW_RADAR); }
      break;
    }
    case 'jammer': {
      let any = false;
      for (const o of s.cars) {
        if (o === c || !active(o) || Math.hypot(o.x - c.x, o.y - c.y) > TUNING.jamRange[L]! || !hit(s, c, o, kind, level, 1, o.x, o.y, !any)) continue;
        any = true;
        o.jammedUntil = s.tick + JAM;
      }
      break;
    }
    case 'service':
      c.damage = Math.max(0, c.damage - TUNING.repair[L]!);
      c.shieldUntil = s.tick + SHIELD;
      break;
  }
  c.protectedUntil = 0; // whoever attacks can be attacked
  if (!silent) emit(s, 'use', kind, c.id, target, 0, c.x, c.y, c.h);
  return true;
}

const BIT = { item: 1, front: 2, rear: 4, special: 8 } as const;
function fire(s: ItemState, g: TrackGeometry, c: SimCar, input: CarInput): void {
  const now = (input.item ? BIT.item : 0) | (input.front ? BIT.front : 0) | (input.rear ? BIT.rear : 0) | (input.special ? BIT.special : 0);
  const pressed = now & ~c.held;
  c.held = now;
  if (!active(c) || s.time < ITEM_START || !now) return;
  if (pressed & BIT.item && c.item && use(s, g, c, c.item, 1, true)) c.item = null;
  for (const slot of GEAR_SLOTS) {
    const gear = c.loadout.gear[slot];
    if (!gear || !((gear.kind === 'bolts' ? now : pressed) & BIT[slot])) continue;
    if (c.ammo[slot] <= 0 || c.jammedUntil > 0 || s.tick < c.cooldownUntil[slot] || !use(s, g, c, gear.kind, gear.level, false)) continue;
    c.ammo[slot]--;
    c.cooldownUntil[slot] = s.tick + sec(COOLDOWNS[gear.kind]);
  }
}

// ---- things on the road ----

const ITEM_OF: Record<ItemEntity['kind'], ItemKind> = { tar: 'tar', cone: 'cone', tyre: 'tyre', bolt: 'bolts', plate: 'plate' };

/** Move one thing by a tick; false when it is gone. */
function moveEntity(s: ItemState, g: TrackGeometry, e: SimEntity): boolean {
  if (e.kind === 'tar' || e.kind === 'plate') return true;
  if (e.kind === 'tyre') { rollTyre(s, g, e); return true; }
  e.x += e.vx * DT; e.y += e.vy * DT;
  const loc = g.locate(e.x, e.y, e.h, e.t), m = loc.sample;
  const limit = (loc.offset > 0 ? m.barrierL : m.barrierR) - 0.4;
  let offset = loc.offset;
  if (Math.abs(offset) > limit) {
    if (e.kind === 'bolt' || e.bounced) return false;
    e.bounced = true;
    const nx = -Math.sin(m.heading), ny = Math.cos(m.heading), vn = e.vx * nx + e.vy * ny;
    if (vn * offset > 0) { e.vx -= 2 * vn * nx; e.vy -= 2 * vn * ny; }
    offset = Math.sign(offset) * limit;
    e.x = m.x + nx * offset; e.y = m.y + ny * offset;
    e.heading = Math.atan2(e.vy, e.vx);
  }
  e.t = loc.t;
  e.h = g.groundHeight(loc.t, offset) + (e.kind === 'bolt' ? 0.6 : 0);
  return true;
}

/** Along the road towards the next car. Close by, it cannot follow a car that throws itself into a drift. */
function rollTyre(s: ItemState, g: TrackGeometry, e: SimEntity): void {
  const here = g.locate(e.x, e.y, e.h, e.t), at = { progress: here.t };
  let target: SimCar | null = null, near = 130;
  for (const o of s.cars) {
    const gap = gapTo(g, at, o);
    if (o.id !== e.owner && active(o) && gap > 0 && gap < near) { near = gap; target = o; }
  }
  const v = Math.min(95, Math.max(Math.hypot(e.vx, e.vy) - 6 * DT, 42, target ? Math.hypot(target.vx, target.vy) + TYRE_GAIN : 0));
  const want = target ? g.locate(target.x, target.y, target.h, target.progress).offset : 0;
  const rate = (target?.drifting && near < 16 ? 0.8 : 6) * DT;
  const t = wrap01(here.t + v * DT / Math.max(0.3, 1 - here.sample.curvature * here.offset) / g.length), m: TrackSample = g.at(t);
  const offset = clamp(here.offset + clamp(want - here.offset, -rate, rate), 0.7 - m.barrierR, m.barrierL - 0.7);
  const x = m.x - Math.sin(m.heading) * offset, y = m.y + Math.cos(m.heading) * offset;
  e.vx = (x - e.x) / DT; e.vy = (y - e.y) / DT;
  e.x = x; e.y = y; e.t = t; e.h = g.groundHeight(t, offset); e.heading = Math.atan2(e.vy, e.vx);
}

/** Look for cars between the old and the new position; false when the thing is used up. */
function strike(s: ItemState, e: SimEntity, x0: number, y0: number): boolean {
  const r = ENTITY_RADIUS[e.kind], still = e.kind === 'tar' || e.kind === 'plate';
  if (e.kind === 'plate' && e.until - s.tick > PLATE_LIFE - PLATE_ARM) return true;
  const steps = still ? 1 : Math.max(1, Math.ceil(Math.hypot(e.x - x0, e.y - y0) / 0.8));
  for (let k = 1; k <= steps; k++) {
    const x = x0 + (e.x - x0) * k / steps, y = y0 + (e.y - y0) * k / steps;
    for (const c of s.cars) {
      if (c.id === e.owner || !active(c) || (still && c.protectedUntil > 0)) continue;
      if (still ? c.airborne || Math.abs(c.h - e.h) > 1.2 : Math.abs(c.h + 0.6 - e.h) > 1.1) continue;
      if (e.kind === 'tar' && !canSlow(s, c, TUNING.slowTar[e.level - 1]!)) continue;
      if (!touches(c, x, y, e.kind === 'tar' ? r - 0.6 : r)) continue;
      const owner = s.cars.find((o) => o.id === e.owner);
      if (!hit(s, owner, c, ITEM_OF[e.kind], e.level, hitQuality(c, { x, y, vx: e.vx, vy: e.vy }, r), x, y)) return false;
      if (e.kind === 'tar') { slow(s, c, TUNING.slowTar[e.level - 1]!, SLOW_TAR); continue; }
      if (e.kind === 'bolt') { c.vx *= 0.985; c.vy *= 0.985; return false; }
      if (e.kind === 'plate' && s.tick >= c.spinSafe) { c.vh = 7; c.airborne = true; }
      spin(s, c);
      return false;
    }
  }
  return true;
}

// ---- wrecks ----

function wreck(s: ItemState, g: TrackGeometry, c: SimCar): void {
  const by = s.cars.find((o) => o.id === c.lastHitBy);
  if (by && by !== c) by.wrecks++;
  const loc = g.locate(c.x, c.y, c.h, c.progress), m = loc.sample;
  // Exactly here, or the nearest point where a car fits on the road.
  const room = Math.max(0, m.width / 2 - 1.2), offset = clamp(loc.offset, -room, room);
  const inside = offset === loc.offset;
  c.x = inside ? c.x : m.x - Math.sin(m.heading) * offset;
  c.y = inside ? c.y : m.y + Math.cos(m.heading) * offset;
  c.h = g.groundHeight(loc.t, offset);
  c.vx = c.vy = c.vh = c.yaw = c.steer = 0;
  c.airborne = c.drifting = c.nitroOn = c.wet = false;
  c.slick = c.boost = c.stuck = c.wrongWay = 0;
  clearEffects(c);
  c.damage = 1;
  c.destroyedUntil = s.tick + WRECK_TICKS;
  c.respawn = { x: c.x, y: c.y, h: c.h, heading: m.heading };
  emit(s, 'destroyed', c.lastHitItem, c.id, by?.id ?? null, 1, c.x, c.y, c.h);
}

function comeBack(s: ItemState, g: TrackGeometry, c: SimCar): void {
  Object.assign(c, c.respawn);
  // Somebody may be standing there: take the nearest free place.
  const loc = g.locate(c.x, c.y, c.h, c.progress);
  const free = (): boolean => s.cars.every((o) => o === c || o.destroyedUntil > 0 || !overlap(c, o, 0.3));
  search: for (let ring = 0; ring <= 40 && !free(); ring++) {
    for (const [along, side] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const t = wrap01(loc.t + along * ring * 1.2 / g.length), m = g.at(t), room = Math.max(0, m.width / 2 - 1.2);
      const offset = clamp(loc.offset + side * ring * 0.8, -room, room);
      c.x = m.x - Math.sin(m.heading) * offset; c.y = m.y + Math.cos(m.heading) * offset;
      c.h = g.groundHeight(t, offset); c.heading = m.heading;
      if (free()) break search;
    }
  }
  c.destroyedUntil = 0; c.respawn = null; c.damage = 0; c.lastHitBy = null;
  c.protectedUntil = s.tick + PROTECT_TICKS;
  c.ghost = PROTECT_TICKS / TICK_RATE;
  c.spinSafe = 0; c.held = 15; // a button held down all the time is not a press
  emit(s, 'respawn', c.lastHitItem, c.id, null, 0, c.x, c.y, c.h);
}

/** Before the cars move: end of wrecks, old events and old hits. */
export function stepWrecks(state: RaceState): void {
  const s = state as ItemState;
  if (s.events.length) s.events = s.events.filter((e) => s.tick - e.tick <= EVENT_LIFE);
  for (const c of s.cars) {
    if (c.destroyedUntil > 0) { if (s.tick >= c.destroyedUntil) comeBack(s, getGeometry(s.trackId), c); }
    else if (c.lastHitBy !== null && s.tick - c.lastHitAt > CREDIT_TICKS) c.lastHitBy = null;
  }
}

/** After the cars have moved: buttons, things on the road, crates, damage. */
export function stepItems(state: RaceState, controls: readonly CarInput[]): void {
  const s = state as ItemState, g = getGeometry(s.trackId);
  s.cars.forEach((c, i) => fire(s, g, c, controls[i]!));
  s.entities = s.entities.filter((e) => {
    if (e.until <= s.tick) return false;
    const { x, y } = e;
    return moveEntity(s, g, e) && strike(s, e, x, y);
  });
  openBoxes(s, g);
  for (const c of s.cars) if (c.damage >= 1 && active(c)) wreck(s, g, c);
}
