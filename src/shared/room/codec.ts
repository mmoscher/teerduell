/** Packed frames for everything that is sent many times per second. */
import { COUNTDOWN, createRace, type SimState } from '../sim/race';
import { CHECKPOINTS } from '../sim/physics';
import { TICK_RATE, type CarInput, type RacePhase, type RaceSetup, type Surface } from '../types';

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
  };
}

/** `inputs` are consecutive, the last one has number `seq`. */
export function packInputs(race: number, seq: number, inputs: readonly CarInput[]): Bytes {
  const list = inputs.slice(-INPUT_REPEAT), v = new DataView(new ArrayBuffer(7 + 4 * list.length));
  v.setUint8(0, KIND_INPUT); v.setUint8(1, race); v.setUint32(2, seq); v.setUint8(6, list.length);
  list.forEach((i, k) => {
    const o = 7 + 4 * k;
    v.setUint8(o, Math.round(i.throttle * 255)); v.setUint8(o + 1, Math.round(i.brake * 255));
    v.setInt8(o + 2, Math.round(i.steer * 127)); v.setUint8(o + 3, (i.handbrake ? 1 : 0) | (i.nitro ? 2 : 0));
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
        },
      };
    }),
  };
}

const CAR_BYTES = 54;
const TIME = 10_000;
const TURN = 32767 / Math.PI;

/** About 70 bytes per car. Names, colours and the like are known from the race setup. */
export function packState(race: number, state: SimState, end = false): Bytes {
  const size = 8 + state.cars.reduce((n, c) => n + CAR_BYTES + 4 * c.lapTimes.length, 0);
  const v = new DataView(new ArrayBuffer(size));
  let o = 0;
  const u8 = (x: number) => { v.setUint8(o, x); o += 1; };
  const s16 = (x: number) => { v.setInt16(o, x); o += 2; };
  const u16 = (x: number) => { v.setUint16(o, x); o += 2; };
  const s32 = (x: number) => { v.setInt32(o, x); o += 4; };
  const u32 = (x: number) => { v.setUint32(o, x); o += 4; };
  const ticks = (s: number) => u8(int(s, TICK_RATE, 0, 255));
  u8(end ? KIND_END : KIND_SNAP); u8(race); u32(state.tick); u8(PHASES.indexOf(state.phase)); u8(state.cars.length);
  for (const c of state.cars) {
    s32(int(c.x, 1000, -2e9, 2e9)); s32(int(c.y, 1000, -2e9, 2e9)); s16(i16(c.h, 200)); s16(i16(c.heading, TURN));
    s16(i16(c.vx, 200)); s16(i16(c.vy, 200)); s16(i16(c.vh, 200));
    u16(int(c.nitro, 65535, 0, 65535)); u16(int(c.damage, 65535, 0, 65535));
    u32(clamp(Math.floor(c.progress * 2 ** 32), 0, 2 ** 32 - 1));
    u8(c.lap + 1); u8(c.checkpoint); u8(c.place);
    u8((c.drifting ? 1 : 0) | (c.airborne ? 2 : 0) | (c.wet ? 4 : 0) | (c.nitroOn ? 8 : 0) | (c.isBot ? 16 : 0)
      | (c.finishTime !== null ? 32 : 0) | SURFACES.indexOf(c.surface) << 6);
    s16(i16(c.steer, 32767)); s16(i16(c.yaw, 2000));
    ticks(c.slick); ticks(c.boost); ticks(c.ghost); ticks(c.stuck); u16(int(c.wrongWay, TICK_RATE, 0, 65535));
    u32(c.lastInputSeq); s32(int(c.lapStart, TIME, 0, 2e9)); s32(int(c.finishTime ?? 0, TIME, 0, 2e9));
    u8(c.lapTimes.length);
    u8(0); // reserved
    for (const t of c.lapTimes) u32(int(t, TIME, 0, 4e9));
  }
  return new Uint8Array(v.buffer);
}

/** null when the frame is damaged or belongs to another race. */
export function unpackState(data: Bytes, race: number, setup: RaceSetup): { end: boolean; state: SimState } | null {
  if (data.length < 8 || (data[0] !== KIND_SNAP && data[0] !== KIND_END) || data[1] !== race) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const phase = PHASES[v.getUint8(6)], n = v.getUint8(7);
  if (!phase || n !== setup.drivers.length) return null;
  const state = createRace(setup);
  state.tick = v.getUint32(2);
  state.time = (state.tick - COUNTDOWN * TICK_RATE) / TICK_RATE;
  state.phase = phase;
  let o = 8;
  const u8 = () => v.getUint8(o++);
  const s16 = () => { o += 2; return v.getInt16(o - 2); };
  const u16 = () => { o += 2; return v.getUint16(o - 2); };
  const s32 = () => { o += 4; return v.getInt32(o - 4); };
  const u32 = () => { o += 4; return v.getUint32(o - 4); };
  for (const c of state.cars) {
    if (data.length < o + CAR_BYTES) return null;
    c.x = s32() / 1000; c.y = s32() / 1000; c.h = s16() / 200; c.heading = s16() / TURN;
    c.vx = s16() / 200; c.vy = s16() / 200; c.vh = s16() / 200;
    c.nitro = u16() / 65535; c.damage = u16() / 65535; c.progress = u32() / 2 ** 32;
    c.lap = u8() - 1; c.checkpoint = u8() % CHECKPOINTS; c.place = u8();
    const flags = u8();
    c.drifting = (flags & 1) !== 0; c.airborne = (flags & 2) !== 0; c.wet = (flags & 4) !== 0;
    c.nitroOn = (flags & 8) !== 0; c.isBot = (flags & 16) !== 0; c.surface = SURFACES[flags >> 6]!;
    c.steer = s16() / 32767; c.yaw = s16() / 2000;
    c.slick = u8() / TICK_RATE; c.boost = u8() / TICK_RATE; c.ghost = u8() / TICK_RATE; c.stuck = u8() / TICK_RATE;
    c.wrongWay = u16() / TICK_RATE;
    c.lastInputSeq = u32(); c.lapStart = s32() / TIME;
    const finish = s32() / TIME;
    c.finishTime = flags & 32 ? finish : null;
    const laps = u8();
    o++;
    if (data.length < o + 4 * laps) return null;
    c.lapTimes = Array.from({ length: laps }, () => u32() / TIME);
  }
  return o === data.length ? { end: data[0] === KIND_END, state } : null;
}
