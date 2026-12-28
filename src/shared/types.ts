/** Shared contracts. World: x/y ground plane in metres, h = height. Heading 0 = +x, counter-clockwise, radians. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 20;
export const MAX_CARS = 8;
export const PROTOCOL_VERSION = 1;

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

export interface CarInput { throttle: number; brake: number; steer: number; handbrake: boolean; nitro: boolean }
export const NO_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };

export interface CarState {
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
}
export interface RaceSetup {
  trackId: string; laps?: number; seed: number;
  drivers: { id: number; name: string; specId: string; color: number; isBot: boolean }[];
}

// ---- network: between a room in the host's browser and its members ----
export interface LobbyPlayer { id: number; name: string; specId: string; color: number; ready: boolean; host: boolean }
export interface RoomInfo { code: string; trackId: string; laps: number; bots: number; players: LobbyPlayer[]; racing: boolean }
export type ClientMsg =
  | { t: 'hello'; v: number; name: string; specId: string; color: number; token?: string } // sent by NetClient itself
  | { t: 'leave' }
  | { t: 'profile'; name?: string; specId?: string; color?: number }
  | { t: 'settings'; trackId?: string; laps?: number; bots?: number }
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
