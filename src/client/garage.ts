/** Money, parts and gear of this device. The rules are pure functions; only the last block touches localStorage. */
import { CARS } from '../shared/content';
import { armour, defaultLoadout, GEAR, nitroTank, PARTS, raceReward, tunedSpec } from '../shared/content/garage';
import { GEAR_SLOTS, ITEM_KINDS, MAX_GEAR_LEVEL, MAX_PART_LEVEL, PART_IDS, type CarSpec, type GearSlot, type ItemKind, type Loadout, type PartId, type RaceState } from '../shared/types';
import { load, save, settings } from './store';

export const START_MONEY = 600;
export const TIME_TRIAL_REWARD = 60;
const MAX_MONEY = 9_999_999;

/** One car: tuning, what is bolted on and the paint; colour -1 is the factory paint. */
export interface CarSetup { parts: Record<PartId, number>; gear: Record<GearSlot, ItemKind | null>; color: number }
export interface Garage { v: 2; money: number; gear: Partial<Record<ItemKind, number>>; cars: Record<string, CarSetup> }
export type Offer = 'affordable' | 'expensive' | 'max';

const whole = (v: unknown, lo: number, hi: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : fallback);
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});

function freshCar(id: string): CarSetup {
  const d = defaultLoadout(id);
  return { parts: d.parts, gear: { front: d.gear.front!.kind, rear: d.gear.rear!.kind, special: d.gear.special!.kind }, color: -1 };
}
/** Bought before these became standard equipment: the price comes back. */
const REFUND: Partial<Record<ItemKind, number>> = { cone: 600, plate: 900, horn: 500 };
/** Whatever was stored becomes a valid garage; damaged entries fall back one by one. */
export function parseGarage(raw: unknown): Garage {
  const r = record(raw), old = Object.keys(r).length > 0 && r.v !== 2, g: Garage = { v: 2, money: whole(r.money, 0, MAX_MONEY, START_MONEY), gear: {}, cars: {} };
  const owned = record(r.gear), cars = record(r.cars);
  for (const k of ITEM_KINDS) { const l = whole(owned[k], 0, MAX_GEAR_LEVEL, 0), min = GEAR[k].price === 0 ? 1 : 0; if (Math.max(l, min)) g.gear[k] = Math.max(l, min); }
  if (old) for (const k of ITEM_KINDS) if (whole(owned[k], 0, MAX_GEAR_LEVEL, 0)) g.money = Math.min(MAX_MONEY, g.money + (REFUND[k] ?? 0));
  for (const { id } of CARS) {
    const stored = record(cars[id]), car = freshCar(id), parts = record(stored.parts);
    let gear = record(stored.gear);
    // Every car used to come with the same three; whoever never changed them gets the new factory gear.
    if (old && gear.front === 'bolts' && gear.rear === 'tar' && gear.special === 'spring') gear = {};
    for (const p of PART_IDS) car.parts[p] = whole(parts[p], 0, MAX_PART_LEVEL, 0);
    for (const s of GEAR_SLOTS) {
      const k = gear[s];
      if (k === null) car.gear[s] = null;
      else if (typeof k === 'string' && (ITEM_KINDS as readonly string[]).includes(k) && GEAR[k as ItemKind].slot === s && g.gear[k as ItemKind]) car.gear[s] = k as ItemKind;
    }
    car.color = whole(stored.color, -1, 0xffffff, -1);
    g.cars[id] = car;
  }
  return g;
}

/** Price of the next level, null when there is none. */
export const partPrice = (g: Garage, car: string, p: PartId): number | null => PARTS[p].prices[g.cars[car]!.parts[p]] ?? null;
export function gearPrice(g: Garage, k: ItemKind): number | null {
  const l = g.gear[k] ?? 0;
  return l === 0 ? GEAR[k].price : GEAR[k].upgrades[l - 1] ?? null;
}
export const offer = (g: Garage, price: number | null): Offer => (price === null ? 'max' : price <= g.money ? 'affordable' : 'expensive');

function pay(g: Garage, price: number | null): boolean {
  if (price === null || price > g.money) return false;
  g.money -= price; return true;
}
export function buyPart(g: Garage, car: string, p: PartId): boolean {
  if (!pay(g, partPrice(g, car, p))) return false;
  g.cars[car]!.parts[p]++; return true;
}
/** Buys a gear or its next level. New gear goes straight onto the car. */
export function buyGear(g: Garage, car: string, k: ItemKind): boolean {
  if (!pay(g, gearPrice(g, k))) return false;
  const l = g.gear[k] ?? 0; g.gear[k] = l + 1;
  if (l === 0) g.cars[car]!.gear[GEAR[k].slot] = k;
  return true;
}
/** Mounts owned gear; a second time takes it off again. */
export function mountGear(g: Garage, car: string, k: ItemKind): boolean {
  if (!g.gear[k]) return false;
  const gear = g.cars[car]!.gear, slot = GEAR[k].slot;
  gear[slot] = gear[slot] === k ? null : k; return true;
}
export function toLoadout(g: Garage, car: string): Loadout {
  const c = g.cars[car] ?? freshCar(car), at = (s: GearSlot) => { const k = c.gear[s]; return k ? { kind: k, level: g.gear[k] ?? 1 } : null; };
  return { parts: { ...c.parts }, gear: { front: at('front'), rear: at('rear'), special: at('special') } };
}

/** Money for a finished race; without a finish only the last place counts. */
export function rewardFor(s: RaceState, meId: number, difficulty: number): number {
  const me = s.cars.find((c) => c.id === meId);
  if (!me) return 0;
  return raceReward(me.finishTime === null ? s.cars.length : me.place, s.cars.length, difficulty, s.laps, me.hits, me.wrecks);
}

export interface CarStats { top: number; accel: number; grip: number; handling: number; armour: number; nitro: number }
/** What the bars in the garage show; armour is the share of damage that is kept away. */
export function statsOf(c: CarSpec, parts: Record<PartId, number>): CarStats {
  const t = tunedSpec(c, parts);
  return { top: t.topSpeed, accel: t.acceleration, grip: t.grip, handling: t.handling, armour: 1 - armour(parts.body), nitro: nitroTank(parts.nitro) };
}
export const money = (n: number): string => n.toLocaleString('de-DE');

// ---- this device ----
export const garage: Garage = parseGarage(load('garage', null));
// The colour used to be shared by all cars.
if (load('garage', null) === null && settings.color >= 0 && garage.cars[settings.specId]) garage.cars[settings.specId]!.color = settings.color;
export const saveGarage = (): void => { save('garage', garage); };
export function earn(amount: number): void { garage.money = Math.min(MAX_MONEY, garage.money + amount); saveGarage(); }
export const loadoutOf = (car: string): Loadout => toLoadout(garage, car);
export function paint(car: string, color: number): void { garage.cars[car]!.color = color; saveGarage(); }
