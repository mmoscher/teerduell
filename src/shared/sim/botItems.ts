/** How computer drivers use crates and gear. Decisions fall in time windows, so they react late and not always. */
import { GEAR } from '../content';
import {
  GEAR_SLOTS, ITEM_KINDS, MAX_GEAR_LEVEL, MAX_PART_LEVEL, PART_IDS, TICK_RATE,
  type CarInput, type CarState, type GearSlot, type ItemKind, type Loadout, type RaceSetup, type RaceState,
} from '../types';
import { hash01 } from './hash';
import { boxPositions, TUNING } from './items';
import type { SimCar } from './physics';
import { wrapAngle, wrapDelta, type TrackGeometry } from './track';

type Buttons = Pick<CarInput, 'item' | 'front' | 'rear' | 'special'>;
/** Ticks a button is held; longer than one tick so that a phone sending a frame now and then does not miss it. */
const PRESS = 6;

/** Equipment for a computer driver: about as good as that of the people, a bit better on hard tracks. */
export function botLoadout(seed: number, id: number, difficulty: number, humanLevel: number): Loadout {
  const roll = (n: number): number => hash01(seed, id, 500 + n);
  const level = humanLevel + (difficulty - 2) * 0.35;
  const parts = Object.fromEntries(PART_IDS.map((p, i) =>
    [p, Math.max(0, Math.min(MAX_PART_LEVEL, Math.round(level + (roll(i) - 0.5) * 1.4)))])) as Loadout['parts'];
  const gear = Object.fromEntries(GEAR_SLOTS.map((slot, i) => {
    const kinds = ITEM_KINDS.filter((k) => GEAR[k].slot === slot);
    const free = kinds.filter((k) => GEAR[k].price === 0);
    // Beginners meet mostly the simple things.
    const kind = roll(20 + i) < 0.25 + 0.18 * Math.max(0, level) ? kinds[Math.floor(roll(30 + i) * kinds.length)]! : free[Math.floor(roll(50 + i) * free.length)]!;
    return [slot, { kind, level: Math.max(1, Math.min(MAX_GEAR_LEVEL, 1 + Math.round(level / 2 + (roll(40 + i) - 0.5) * 0.8))) }];
  })) as Loadout['gear'];
  return { parts, gear };
}

/** Average part level of the people in a race. */
export function humanLevel(setup: RaceSetup): number {
  let sum = 0, n = 0;
  for (const d of setup.drivers) if (!d.isBot) for (const p of PART_IDS) { sum += d.loadout?.parts[p] ?? 0; n++; }
  return n ? sum / n : 0;
}

interface Other { gap: number; turn: number; car: CarState }
/** `gap` along the road, `turn` seen from the driver's seat. */
function othersOf(state: RaceState, c: SimCar, g: TrackGeometry): Other[] {
  const out: Other[] = [];
  for (const o of state.cars) {
    if (o.id === c.id || o.destroyedUntil > 0 || o.finishTime !== null) continue;
    out.push({ car: o, gap: wrapDelta(o.progress - c.progress) * g.length, turn: wrapAngle(Math.atan2(o.y - c.y, o.x - c.x) - c.heading) });
  }
  return out;
}

export function botButtons(state: RaceState, car: SimCar, g: TrackGeometry, skill: number, seed: number): Buttons {
  const out: Buttons = { item: false, front: false, rear: false, special: false };
  if (!state.items || car.finishTime !== null || car.destroyedUntil > 0 || state.time < 3.5 || state.phase !== 'racing') return out;
  // Good drivers decide about twice a second, weak ones once.
  const window = Math.round(TICK_RATE * (1.1 - 0.6 * skill)), shifted = state.tick + car.id * 17 % 97;
  const round = Math.floor(shifted / window), inside = shifted % window;
  const chance = (n: number): number => hash01(seed, car.id * 8 + n, round);
  let others: Other[] | null = null;
  const wants = (kind: ItemKind): boolean => sensible(state, car, g, kind, others ??= othersOf(state, car, g));
  GEAR_SLOTS.forEach((slot: GearSlot, n) => {
    const gear = car.loadout.gear[slot];
    if (!gear || car.ammo[slot] <= 0 || car.jammedUntil > 0 || car.cooldownUntil[slot] > state.tick) return;
    if (gear.kind === 'bolts') out[slot] = chance(n) < 0.35 + 0.4 * skill && wants('bolts');
    else out[slot] = inside < PRESS && chance(n) < 0.2 + 0.35 * skill && wants(gear.kind);
  });
  if (car.item) out.item = inside < PRESS && chance(5) < 0.3 + 0.4 * skill && wants(car.item);
  return out;
}

function sensible(state: RaceState, c: SimCar, g: TrackGeometry, kind: ItemKind, others: Other[]): boolean {
  const ahead = (from: number, to: number, angle: number): boolean =>
    others.some((o) => o.gap > from && o.gap < to && Math.abs(o.turn) < angle && Math.abs(o.car.h - c.h) < 3);
  switch (kind) {
    case 'bolts': return ahead(4, TUNING.boltRange - 5, 0.13);
    case 'cone': return ahead(5, 38, 0.09);
    case 'tyre': return ahead(6, 90, 3);
    case 'tar': case 'plate': return others.some((o) => o.gap < -4 && o.gap > -35);
    case 'horn': return others.some((o) => Math.hypot(o.car.x - c.x, o.car.y - c.y) < 8);
    case 'jammer': return others.filter((o) => Math.hypot(o.car.x - c.x, o.car.y - c.y) < TUNING.jamRange[0]).length > (state.cars.length > 3 ? 1 : 0);
    case 'rope': return ahead(14, 52, 0.5);
    case 'radar': return c.place > 1;
    case 'service': return c.damage > 0.45;
    case 'spring': {
      const speed = Math.hypot(c.vx, c.vy);
      if (speed < 18 || c.airborne) return false;
      for (let d = 0; d < speed; d += 8) if (Math.abs(g.at(c.progress + d / g.length).curvature) > 0.012) return false;
      return state.entities.some((e) => {
        if (e.owner === c.id || e.kind === 'bolt') return false;
        const dx = e.x - c.x, dy = e.y - c.y, turn = Math.abs(wrapAngle(Math.atan2(dy, dx) - c.heading)), d = Math.hypot(dx, dy);
        return e.kind === 'tyre' ? d < 10 && turn > 2.5 : d > 5 && d < 26 && turn < 0.12;
      }) || ahead(4, 12, 0.15);
    }
  }
}

/** Lateral aim including crates worth taking and things better avoided. Weak drivers overlook some. */
export function botDetour(state: RaceState, c: SimCar, g: TrackGeometry, offset: number, skill: number): number {
  if (!state.items || c.finishTime !== null) return offset;
  for (const e of state.entities) {
    if ((e.kind !== 'tar' && e.kind !== 'plate') || e.owner === c.id || hash01(e.id, c.id, 9) > 0.5 + 0.45 * skill) continue;
    const dx = e.x - c.x, dy = e.y - c.y, d = Math.hypot(dx, dy);
    if (d > 45 || Math.abs(e.h - c.h) > 3 || Math.cos(Math.atan2(dy, dx) - c.heading) < 0.7) continue;
    const at = g.locate(e.x, e.y, e.h, c.progress).offset;
    if (Math.abs(offset - at) < 3.4) return at > 0 ? at - 3.4 : at + 3.4;
  }
  if (c.item && GEAR_SLOTS.every((s) => !c.loadout.gear[s] || c.ammo[s] > 0)) return offset;
  let best = 5, to = offset;
  boxPositions(g).forEach((p, i) => {
    if ((state.boxes[i]?.readyAt ?? Infinity) > state.tick) return;
    const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy);
    if (d > 45 || d < 3 || Math.abs(p.h - c.h) > 3 || Math.cos(Math.atan2(dy, dx) - c.heading) < 0.8) return;
    const at = g.locate(p.x, p.y, p.h, c.progress).offset;
    if (Math.abs(at - offset) < best) { best = Math.abs(at - offset); to = at; }
  });
  return to;
}
