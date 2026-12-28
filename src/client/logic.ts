/** Pure helpers without DOM or WebGL, so they can be unit-tested. */
import type { CarSpec, CarState, RaceState } from '../shared/types';

export const CUP_POINTS = [10, 8, 6, 5, 4, 3, 2, 1];

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  return (a < 0 ? a + 2 * Math.PI : a) - Math.PI;
}
export const lerpAngle = (a: number, b: number, t: number) => a + wrapAngle(b - a) * t;

/** 83.456 -> "1:23,45" (hundredths, truncated) */
export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '–:––,––';
  const cs = Math.max(0, Math.floor(seconds * 100 + 1e-6));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(cs / 6000)}:${pad(Math.floor(cs / 100) % 60)},${pad(cs % 100)}`;
}

/** Small seeded generator for purely visual randomness. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface Pose { x: number; y: number; h: number; heading: number }
export const poseOf = (c: Pose): Pose => ({ x: c.x, y: c.y, h: c.h, heading: c.heading });

/** Interpolated pose. Large jumps (respawns) are not smeared. */
export function lerpPose(a: Pose | undefined, b: Pose, t: number): Pose {
  if (!a || Math.hypot(b.x - a.x, b.y - a.y) > 8) return poseOf(b);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), h: lerp(a.h, b.h, t), heading: lerpAngle(a.heading, b.heading, t) };
}

export const ranking = (state: RaceState): CarState[] => [...state.cars].sort((a, b) => a.place - b.place);

export interface CupEntry { id: number; name: string; specId: string; color: number; points: number; last: number; wins: number }

/** Adds one race to the cup table and returns the table sorted. Cars that did not finish score nothing. */
export function addCupRace(table: readonly CupEntry[], state: RaceState): CupEntry[] {
  const next = ranking(state).map((c, i): CupEntry => {
    const old = table.find((e) => e.id === c.id);
    const gain = c.finishTime === null ? 0 : CUP_POINTS[i] ?? 0;
    return {
      id: c.id, name: c.name, specId: c.specId, color: c.color,
      points: (old?.points ?? 0) + gain, last: gain, wins: (old?.wins ?? 0) + (i === 0 && gain > 0 ? 1 : 0),
    };
  });
  return next.sort((a, b) => b.points - a.points || b.wins - a.wins || b.last - a.last || a.id - b.id);
}

/** True once the car has driven against the track direction for a moment. */
export class WrongWayDetector {
  private since = 0;
  update(car: Pick<CarState, 'vx' | 'vy'>, trackHeading: number, dt: number): boolean {
    const along = car.vx * Math.cos(trackHeading) + car.vy * Math.sin(trackHeading);
    this.since = along < -3 ? this.since + dt : 0;
    return this.since > 0.8;
  }
}

/** Virtual gearbox: speed -> gear and normalised rpm (0..1), for sound and display. */
export function engineState(speed: number, topSpeed: number): { gear: number; rpm: number } {
  const gears = [0.16, 0.32, 0.5, 0.72, 1.05];
  const s = speed / Math.max(1, topSpeed);
  let g = gears.findIndex((v) => s < v);
  if (g < 0) g = gears.length - 1;
  const lo = g === 0 ? 0 : gears[g - 1]! * 0.62;
  return { gear: g + 1, rpm: clamp((s - lo) / (gears[g]! - lo), 0, 1.1) };
}

/** Link that opens the join screen. Keeps other parameters such as ?broker=. */
export function roomLink(href: string, code: string): string {
  const u = new URL(href);
  u.searchParams.set('raum', code); u.hash = '';
  return u.toString();
}

/** Ghost = best lap, sampled at a fixed rate; flat array x,y,h,heading. */
export const GHOST_RATE = 15;
export interface GhostLap { time: number; specId: string; frames: number[] }
export function ghostPose(g: GhostLap, t: number): Pose | null {
  const n = Math.floor(g.frames.length / 4);
  const f = t * GHOST_RATE;
  if (n < 2 || f < 0 || f >= n - 1) return null;
  const i = Math.floor(f);
  const p = (k: number): Pose => ({ x: g.frames[k * 4]!, y: g.frames[k * 4 + 1]!, h: g.frames[k * 4 + 2]!, heading: g.frames[k * 4 + 3]! });
  return lerpPose(p(i), p(i + 1), f - i);
}

/** Button whose short taps are never lost: a press lasts until it has been read and for a moment longer. */
export class Press {
  private held = false; private seen = true; private until = 0;
  down(): void { if (!this.held) { this.held = true; this.seen = false; } }
  up(): void { this.held = false; }
  clear(): void { this.held = false; this.seen = true; this.until = 0; }
  read(now: number): boolean {
    if (!this.seen) { this.seen = true; this.until = now + 60; return true; }
    return this.held || now < this.until;
  }
}
/** Fine around the middle, full at the end. */
export const steerCurve = (v: number, dead: number): number => { const k = clamp((Math.abs(v) - dead) / (1 - dead), 0, 1); return Math.sign(v) * (0.6 * k + 0.4 * k ** 3); };
/** How far the held phone is turned like a steering wheel, degrees; right is positive. Uses gravity only, so it works lying flat as well as upright. */
export function wheelAngle(beta: number, gamma: number, screenAngle: number): number {
  const b = beta * Math.PI / 180, c = gamma * Math.PI / 180, a = screenAngle * Math.PI / 180;
  return Math.asin(clamp(Math.cos(b) * Math.sin(c) * Math.cos(a) + Math.sin(b) * Math.sin(a), -1, 1)) * 180 / Math.PI;
}
/** At speed the tyres allow only part of the steering rate. Full deflection of a thumb or phone means that part, so none of the way is dead. */
export const steerShare = (spec: CarSpec, speed: number, drift: boolean): number => clamp((drift ? 1.9 : 1.12) * 1.2 * (16 + 16 * spec.grip) / Math.max(1, speed) / (spec.handling * (drift ? 1.25 : 1)), 0.2, 1);

/** Remembers how long a cooldown was when it began, so its ring can run from full to empty. */
export class CooldownRing {
  private until = 0; private span = 1;
  /** 0 = ready, 1 = just used. */
  update(until: number, tick: number): number {
    if (until !== this.until) { if (until > tick) this.span = Math.max(1, until - tick); this.until = until; }
    return clamp((until - tick) / this.span, 0, 1);
  }
}
