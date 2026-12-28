/** Parts, gear, prices and rewards. Money is called "Kronkorken". */
import { GEAR_SLOTS, MAX_GEAR_LEVEL, MAX_PART_LEVEL, PART_IDS, type CarSpec, type GearSlot, type ItemKind, type Loadout, type MountedGear, type PartId } from '../types';

export interface PartInfo { name: string; blurb: string; prices: readonly [number, number, number, number] }
export const PARTS: Record<PartId, PartInfo> = {
  engine: { name: 'Motor', blurb: 'Mehr Beschleunigung und Spitze.', prices: [400, 800, 1500, 2600] },
  tyres: { name: 'Reifen', blurb: 'Mehr Haftung auf jedem Belag.', prices: [350, 700, 1300, 2200] },
  chassis: { name: 'Fahrwerk', blurb: 'Lenkt schneller ein.', prices: [300, 600, 1100, 1900] },
  body: { name: 'Karosserie', blurb: 'Steckt mehr Treffer und Rempler weg.', prices: [300, 600, 1100, 1900] },
  nitro: { name: 'Nitrotank', blurb: 'Hält länger und füllt sich schneller.', prices: [350, 700, 1300, 2200] },
};

export interface GearInfo {
  name: string; blurb: string;
  short: string;                               // on the buttons, up to 9 letters
  slot: GearSlot;
  price: number;                               // level 1; 0 = every player owns it
  upgrades: readonly [number, number];         // level 2 and 3
  ammo: readonly [number, number, number];     // per race and level
}
export const GEAR: Record<ItemKind, GearInfo> = {
  bolts: { name: 'Schraubenschleuder', short: 'Schrauben', blurb: 'Kurzes Dauerfeuer nach vorn, trifft bis 45 Meter.', slot: 'front', price: 0, upgrades: [500, 1100], ammo: [20, 26, 32] },
  cone: { name: 'Leitkegel', short: 'Kegel', blurb: 'Fliegt geradeaus und bringt den Getroffenen ins Schleudern.', slot: 'front', price: 0, upgrades: [600, 1200], ammo: [3, 4, 5] },
  tyre: { name: 'Reserverad', short: 'Rad', blurb: 'Rollt die Strecke entlang zum nächsten Auto vor dir.', slot: 'front', price: 1200, upgrades: [900, 1700], ammo: [1, 2, 3] },
  tar: { name: 'Teerklecks', short: 'Teer', blurb: 'Klebrige Pfütze hinter dir.', slot: 'rear', price: 0, upgrades: [450, 950], ammo: [2, 3, 4] },
  plate: { name: 'Rüttelplatte', short: 'Platte', blurb: 'Bleibt liegen und wirft das nächste Auto in die Luft.', slot: 'rear', price: 0, upgrades: [750, 1400], ammo: [2, 3, 4] },
  horn: { name: 'Presslufthupe', short: 'Hupe', blurb: 'Druckwelle, die Autos um dich herum wegschiebt.', slot: 'special', price: 0, upgrades: [500, 1000], ammo: [2, 3, 4] },
  spring: { name: 'Sprungfeder', short: 'Sprung', blurb: 'Satz über Hindernisse und Gegner.', slot: 'special', price: 0, upgrades: [450, 950], ammo: [2, 3, 4] },
  rope: { name: 'Abschleppseil', short: 'Seil', blurb: 'Zieht dich an das Auto vor dir heran.', slot: 'special', price: 700, upgrades: [650, 1250], ammo: [2, 3, 4] },
  radar: { name: 'Blitzer', short: 'Blitzer', blurb: 'Bremst kurz alle, die vor dir fahren.', slot: 'special', price: 1000, upgrades: [800, 1500], ammo: [1, 2, 3] },
  service: { name: 'Pannendienst', short: 'Reparatur', blurb: 'Repariert dein Auto und schützt es kurz.', slot: 'special', price: 800, upgrades: [700, 1300], ammo: [1, 2, 3] },
  jammer: { name: 'Störsender', short: 'Störer', blurb: 'Legt die Ausrüstung der Autos in deiner Nähe kurz lahm.', slot: 'special', price: 900, upgrades: [750, 1400], ammo: [1, 2, 3] },
};

/** What a car carries from the factory; only gear with price 0. Neighbours in the field should differ. */
const FACTORY: Record<string, readonly [ItemKind, ItemKind, ItemKind]> = {
  brummkreisel: ['cone', 'tar', 'spring'], feldhase: ['cone', 'plate', 'spring'], morgenrot: ['bolts', 'tar', 'horn'], querfalter: ['bolts', 'plate', 'spring'],
  kielwasser: ['cone', 'tar', 'horn'], rammbart: ['cone', 'plate', 'horn'], nachtschicht: ['bolts', 'tar', 'spring'], donnerkeil: ['bolts', 'plate', 'horn'],
};
export function defaultLoadout(specId = ''): Loadout {
  const [front, rear, special] = FACTORY[specId] ?? ['bolts', 'tar', 'spring'];
  return {
    parts: { engine: 0, tyres: 0, chassis: 0, body: 0, nitro: 0 },
    gear: { front: { kind: front, level: 1 }, rear: { kind: rear, level: 1 }, special: { kind: special, level: 1 } },
  };
}

/** Kronkorken for one finished race. */
export function raceReward(place: number, cars: number, difficulty: number, laps: number, hits: number, wrecks: number): number {
  const beaten = Math.max(0, cars - place);
  const distance = Math.min(2, laps / 3);
  const win = place === 1 && cars > 1 ? 100 : 0;
  return Math.round((100 + 50 * beaten + win) * (0.8 + 0.2 * difficulty) * distance) + 5 * Math.min(40, hits) + 60 * Math.min(10, wrecks);
}

/** Seconds between two uses of mounted gear. */
export const COOLDOWNS: Record<ItemKind, number> = {
  bolts: 8 / 60, cone: 1, tyre: 3, tar: 1.5, plate: 3, horn: 5, spring: 2.5, rope: 5, radar: 8, service: 8, jammer: 8,
};

/** Damage taken with a body part of this level, as a factor. */
export const armour = (level: number): number => 1 - 0.12 * level;
/** Size of the nitro tank, as a factor. The bar refills equally fast, so a bigger tank also gains more per second. */
export const nitroTank = (level: number): number => 1 + 0.12 * level;

/** Driving values with parts. `grip` may exceed 1: a level adds 3 % to the cornering force (1 + grip), not to the number. */
export function tunedSpec(spec: CarSpec, parts: Record<PartId, number>): CarSpec {
  return {
    ...spec,
    topSpeed: spec.topSpeed * (1 + 0.025 * parts.engine), acceleration: spec.acceleration * (1 + 0.04 * parts.engine),
    grip: (1 + spec.grip) * (1 + 0.03 * parts.tyres) - 1, handling: spec.handling * (1 + 0.04 * parts.chassis),
  };
}

/** Any value to a valid loadout: levels clamped, gear only in its own slot. Missing parts are stock, a missing loadout is that of the factory. */
export function cleanLoadout(raw: unknown, specId?: string): Loadout {
  const obj = (v: unknown): Record<string, unknown> | null => typeof v === 'object' && v !== null ? v as Record<string, unknown> : null;
  const level = (v: unknown, lo: number, hi: number): number => typeof v === 'number' && v > lo ? Math.min(hi, Math.floor(v)) : lo;
  const out = defaultLoadout(specId), o = obj(raw);
  if (!o) return out;
  const parts = obj(o.parts), gear = obj(o.gear);
  for (const id of PART_IDS) out.parts[id] = level(parts?.[id], 0, MAX_PART_LEVEL);
  if (gear) for (const slot of GEAR_SLOTS) {
    const g = obj(gear[slot]), kind = g?.kind;
    const known = typeof kind === 'string' && Object.hasOwn(GEAR, kind) && GEAR[kind as ItemKind].slot === slot;
    out.gear[slot] = known ? { kind: kind as ItemKind, level: level(g!.level, 1, MAX_GEAR_LEVEL) } satisfies MountedGear : null;
  }
  return out;
}
