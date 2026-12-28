/** Shared contracts. World: x/y ground plane in metres, h = height. Heading 0 = +x, counter-clockwise, radians. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 20;
export const MAX_CARS = 8;
export const PROTOCOL_VERSION = 2;

export type Theme = 'city' | 'forest' | 'desert' | 'snow' | 'harbour' | 'mountain' | 'night' | 'industrial' | 'coast';
export type Surface = 'asphalt' | 'gravel' | 'ice' | 'offroad';

/** Control point of a closed Catmull-Rom centre line. */
export interface TrackPoint {
  x: number; y: number;
  h?: number;          // height, default 0
  width?: number;      // full road width, default track.width
  surface?: Exclude<Surface, 'offroad'>; // from this point on, default asphalt
}
export type HazardKind = 'oil' | 'puddle' | 'boost' | 'ramp';
/** t = lap fraction 0..1, offset = lateral metres from centre (left positive). */
export interface Hazard { kind: HazardKind; t: number; offset: number; radius: number }
export interface TrackDef {
  id: string; name: string; theme: Theme; cup: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  laps: number; width: number;
  points: TrackPoint[];
  hazards: Hazard[];
  /** true when the road crosses itself on a bridge (heights must separate the levels) */
  bridge?: boolean;
}

export interface CarSpec {
  id: string; name: string; blurb: string; color: number;
  topSpeed: number;      // m/s
  acceleration: number;  // m/s^2
  grip: number;          // 0..1
  handling: number;      // steering rate, rad/s
  mass: number;          // kg
}

export interface CarInput { throttle: number; brake: number; steer: number; handbrake: boolean; nitro: boolean; /** use the held item; acts on the press, not while held */ item: boolean;
  /** mounted gear; front is held for rapid fire, the others act on the press */ front: boolean; rear: boolean; special: boolean }
export const NO_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false, item: false, front: false, rear: false, special: false };

// ---- items ----
/** tar: sticky puddle behind; cone: flies straight; tyre: rolls along the road to the next car ahead; horn: shock wave;
 *  spring: jump; rope: pulls towards the car ahead; radar: slows everyone ahead; service: repair and shield;
 *  bolts: rapid-fire bolt thrower; plate: vibrating road plate that tosses a car up; jammer: blocks the gear of nearby cars. */
export type ItemKind = 'tar' | 'cone' | 'tyre' | 'horn' | 'spring' | 'rope' | 'radar' | 'service' | 'bolts' | 'plate' | 'jammer';
export const ITEM_KINDS: readonly ItemKind[] = ['tar', 'cone', 'tyre', 'horn', 'spring', 'rope', 'radar', 'service', 'bolts', 'plate', 'jammer'];
// ---- garage ----
export type PartId = 'engine' | 'tyres' | 'chassis' | 'body' | 'nitro';
export const PART_IDS: readonly PartId[] = ['engine', 'tyres', 'chassis', 'body', 'nitro'];
export const MAX_PART_LEVEL = 4; // 0 = stock
export type GearSlot = 'front' | 'rear' | 'special';
export const GEAR_SLOTS: readonly GearSlot[] = ['front', 'rear', 'special'];
export const MAX_GEAR_LEVEL = 3; // 1..3
export interface MountedGear { kind: ItemKind; level: number }
export interface Loadout { parts: Record<PartId, number>; gear: Record<GearSlot, MountedGear | null> }

/** Crate on the road; positions follow from the track, so only the respawn tick is state. */
export interface ItemBox { readyAt: number }
/** Thing on the track that was released by a car. */
export interface ItemEntity { id: number; kind: 'tar' | 'cone' | 'tyre' | 'bolt' | 'plate'; owner: number; x: number; y: number; h: number; heading: number; vx: number; vy: number; until: number }
/** One-shot happening for effects and sound; kept in the state for about 0.5 s. */
export interface ItemEvent { id: number; tick: number; kind: 'pickup' | 'use' | 'hit' | 'blocked' | 'destroyed' | 'respawn'; item: ItemKind; car: number; target: number | null;
  /** damage dealt 0..1, after armour and hit quality; 0 when not a hit */ damage: number; x: number; y: number; h: number }

export interface CarState {
  item: ItemKind | null;   // found in a crate, single use
  loadout: Loadout; ammo: Record<GearSlot, number>; cooldownUntil: Record<GearSlot, number>;
  jammedUntil: number;     // tick; 0 = off
  /** wreck until this tick, then the car returns at `respawn`; 0 = driving */ destroyedUntil: number;
  respawn: { x: number; y: number; h: number; heading: number } | null;
  lastHitBy: number | null; // gets the credit for a wreck
  hits: number; wrecks: number; // landed on others, for the reward
  spinUntil: number; slowUntil: number; shieldUntil: number; // ticks; 0 = off
  ropeTarget: number | null; ropeUntil: number;
  id: number; name: string; specId: string; color: number; isBot: boolean;
  x: number; y: number; h: number; heading: number;
  vx: number; vy: number; vh: number;
  nitro: number;       // 0..1
  damage: number;      // 0..1
  lap: number;         // completed laps; -1 before first crossing
  progress: number;    // lap fraction 0..1
  checkpoint: number;
  place: number;       // 1-based
  lapTimes: number[];  // seconds
  lapStart: number;    // race time at which the current lap began
  finishTime: number | null;
  drifting: boolean; airborne: boolean; surface: Surface;
  lastInputSeq: number;
}
export type RacePhase = 'countdown' | 'racing' | 'finished';
export interface RaceState {
  tick: number; phase: RacePhase;
  time: number;        // race seconds; negative during countdown
  trackId: string; laps: number;
  cars: CarState[];
  items: boolean;      // items enabled in this race
  boxes: ItemBox[]; entities: ItemEntity[]; events: ItemEvent[];
}
export interface RaceSetup {
  trackId: string; laps?: number; seed: number;
  items?: boolean;     // default true; time trial uses false
  tuning?: boolean;    // default true; false = stock parts and the standard gear for everyone
  drivers: { id: number; name: string; specId: string; color: number; isBot: boolean; loadout?: Loadout }[];
}

// ---- network: between a room in the host's browser and its members ----
export interface LobbyPlayer { id: number; name: string; specId: string; color: number; ready: boolean; host: boolean }
export interface RoomInfo { code: string; trackId: string; laps: number; bots: number; items: boolean; tuning: boolean; players: LobbyPlayer[]; racing: boolean }
export type ClientMsg =
  | { t: 'hello'; v: number; name: string; specId: string; color: number; token?: string } // sent by NetClient itself
  | { t: 'leave' }
  | { t: 'profile'; name?: string; specId?: string; color?: number; loadout?: Loadout }
  | { t: 'settings'; trackId?: string; laps?: number; bots?: number; items?: boolean; tuning?: boolean }
  | { t: 'ready'; ready: boolean } | { t: 'start' } | { t: 'chat'; text: string }
  | { t: 'input'; seq: number; input: CarInput } // packed, see shared/room/codec.ts
  | { t: 'ping'; c: number };
export type ByeReason = 'host-left' | 'connection-lost' | 'kicked' | 'replaced';
export type ServerMsg =
  | { t: 'welcome'; id: number; v: number }
  | { t: 'room'; room: RoomInfo }
  | { t: 'raceStart'; setup: RaceSetup; race: number } // race: number of the race within the room
  | { t: 'snap'; state: RaceState } // packed, see shared/room/codec.ts
  | { t: 'raceEnd'; state: RaceState } // packed
  | { t: 'pause'; paused: boolean }
  | { t: 'chat'; from: string; text: string }
  | { t: 'error'; code: 'version' | 'full' | 'racing' | 'not-host' | 'bad-message'; message: string }
  | { t: 'bye'; reason: ByeReason } // becomes the 'close' event
  | { t: 'pong'; c: number };
