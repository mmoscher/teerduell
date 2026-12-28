/** Parts, gear, prices and rewards. Money is called "Kronkorken". */
import type { GearSlot, ItemKind, Loadout, PartId } from '../types';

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
  slot: GearSlot;
  price: number;                               // level 1; 0 = every player owns it
  upgrades: readonly [number, number];         // level 2 and 3
  ammo: readonly [number, number, number];     // per race and level
}
export const GEAR: Record<ItemKind, GearInfo> = {
  bolts: { name: 'Schraubenschleuder', blurb: 'Dauerfeuer nach vorn. Viele kleine Treffer.', slot: 'front', price: 0, upgrades: [500, 1100], ammo: [40, 60, 90] },
  cone: { name: 'Leitkegel', blurb: 'Fliegt geradeaus und bringt den Getroffenen ins Schleudern.', slot: 'front', price: 600, upgrades: [600, 1200], ammo: [3, 4, 6] },
  tyre: { name: 'Reserverad', blurb: 'Rollt die Strecke entlang zum nächsten Auto vor dir.', slot: 'front', price: 1200, upgrades: [900, 1700], ammo: [2, 3, 4] },
  tar: { name: 'Teerklecks', blurb: 'Klebrige Pfütze hinter dir.', slot: 'rear', price: 0, upgrades: [450, 950], ammo: [3, 4, 6] },
  plate: { name: 'Rüttelplatte', blurb: 'Bleibt liegen und wirft das nächste Auto in die Luft.', slot: 'rear', price: 900, upgrades: [750, 1400], ammo: [2, 3, 4] },
  horn: { name: 'Presslufthupe', blurb: 'Druckwelle, die Autos um dich herum wegschiebt.', slot: 'special', price: 500, upgrades: [500, 1000], ammo: [2, 3, 4] },
  spring: { name: 'Sprungfeder', blurb: 'Satz über Hindernisse und Gegner.', slot: 'special', price: 0, upgrades: [450, 950], ammo: [2, 3, 5] },
  rope: { name: 'Abschleppseil', blurb: 'Zieht dich an das Auto vor dir heran.', slot: 'special', price: 700, upgrades: [650, 1250], ammo: [2, 3, 4] },
  radar: { name: 'Blitzer', blurb: 'Bremst kurz alle, die vor dir fahren.', slot: 'special', price: 1000, upgrades: [800, 1500], ammo: [1, 2, 3] },
  service: { name: 'Pannendienst', blurb: 'Repariert dein Auto und schützt es kurz.', slot: 'special', price: 800, upgrades: [700, 1300], ammo: [1, 2, 3] },
  jammer: { name: 'Störsender', blurb: 'Legt die Ausrüstung der Autos in deiner Nähe kurz lahm.', slot: 'special', price: 900, upgrades: [750, 1400], ammo: [1, 2, 3] },
};

export const defaultLoadout = (): Loadout => ({
  parts: { engine: 0, tyres: 0, chassis: 0, body: 0, nitro: 0 },
  gear: { front: { kind: 'bolts', level: 1 }, rear: { kind: 'tar', level: 1 }, special: { kind: 'spring', level: 1 } },
});

/** Kronkorken for one finished race. */
export function raceReward(place: number, cars: number, difficulty: number, laps: number, hits: number, wrecks: number): number {
  const beaten = Math.max(0, cars - place);
  const distance = Math.min(2, laps / 3);
  const win = place === 1 && cars > 1 ? 100 : 0;
  return Math.round((100 + 50 * beaten + win) * (0.8 + 0.2 * difficulty) * distance) + 5 * Math.min(40, hits) + 60 * Math.min(10, wrecks);
}
