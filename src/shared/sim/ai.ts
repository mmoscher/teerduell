import type { CarInput, CarSpec, CarState, RaceState } from '../types';
import { getCar } from '../content';
import { brakePower, lateralGrip, raceDistance, surfaceTop, type SimCar } from './physics';
import { getGeometry, wrap01, wrapAngle, wrapDelta, type TrackGeometry } from './track';

const clamp = (v: number, lo: number, hi: number): number => v < lo ? lo : v > hi ? hi : v;

/** Deterministic noise 0..1 from integers. */
export function hash01(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b) ^ Math.imul((c | 0) + 0x165667b1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

interface Line { offset: Float64Array; curvature: Float64Array; speeds: Map<string, Float64Array> }
const lines = new WeakMap<TrackGeometry, Line>();

/** Racing line: slide knots sideways until the path is as straight as the road allows. */
function lineOf(g: TrackGeometry): Line {
  const known = lines.get(g);
  if (known) return known;
  const n = Math.max(12, Math.round(g.length / 8));
  const knots = Array.from({ length: n }, (_, i) => {
    const s = g.at(i / n);
    let hi = Math.max(0.3, s.width / 2 - 2), lo = -hi;
    for (const z of g.def.hazards) {
      if (z.kind !== 'oil' && z.kind !== 'puddle') continue;
      if (Math.abs(wrapDelta(i / n - z.t)) * g.length > z.radius + 10) continue;
      const above = hi - (z.offset + z.radius + 1.3), below = z.offset - z.radius - 1.3 - lo;
      if (Math.max(above, below) < 0.3) continue; // no room to pass
      if (above > below) lo = Math.max(lo, z.offset + z.radius + 1.3); else hi = Math.min(hi, z.offset - z.radius - 1.3);
    }
    return { x: s.x, y: s.y, nx: -Math.sin(s.heading), ny: Math.cos(s.heading), lo, hi, o: clamp(0, lo, hi) };
  });
  for (let pass = 0; pass < 500; pass++) {
    for (let i = 0; i < n; i++) {
      const a = knots[(i + n - 1) % n]!, k = knots[i]!, b = knots[(i + 1) % n]!;
      const mx = (a.x + a.nx * a.o + b.x + b.nx * b.o) / 2, my = (a.y + a.ny * a.o + b.y + b.ny * b.o) / 2;
      const want = (mx - k.x) * k.nx + (my - k.y) * k.ny;
      k.o = clamp(k.o + (want - k.o) * 0.9, k.lo, k.hi);
    }
  }
  const count = g.samples.length;
  const offset = new Float64Array(count), curvature = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const f = i / count * n, k = Math.floor(f), u = f - k, s = u * u * (3 - 2 * u);
    offset[i] = knots[k % n]!.o * (1 - s) + knots[(k + 1) % n]!.o * s;
  }
  const px = (i: number) => { const s = g.samples[i]!; return s.x - Math.sin(s.heading) * offset[i]!; };
  const py = (i: number) => { const s = g.samples[i]!; return s.y + Math.cos(s.heading) * offset[i]!; };
  const w = 4;
  for (let i = 0; i < count; i++) {
    const a = (i + count - w) % count, b = (i + w) % count;
    const x0 = px(a), y0 = py(a), x1 = px(i), y1 = py(i), x2 = px(b), y2 = py(b);
    const h1 = Math.atan2(y1 - y0, x1 - x0), h2 = Math.atan2(y2 - y1, x2 - x1);
    curvature[i] = Math.abs(wrapAngle(h2 - h1)) / Math.max(1, (Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1)) / 2);
  }
  const line = { offset, curvature, speeds: new Map() };
  lines.set(g, line);
  return line;
}

/** Highest speed at every sample that still allows braking for what follows. */
function speedsOf(g: TrackGeometry, line: Line, spec: CarSpec): Float64Array {
  const known = line.speeds.get(spec.id);
  if (known) return known;
  const n = g.samples.length, v = new Float64Array(n), ds = g.length / n;
  for (let i = 0; i < n; i++) {
    const s = g.samples[i]!;
    const corner = Math.sqrt(0.8 * lateralGrip(spec.grip, s.surface) / Math.max(1e-4, line.curvature[i]!));
    v[i] = Math.min(spec.topSpeed * 1.3 * surfaceTop(s.surface), Math.max(7, corner));
  }
  for (let i = 2 * n - 1; i >= 0; i--) {
    const k = i % n, next = v[(k + 1) % n]!;
    v[k] = Math.min(v[k]!, Math.sqrt(next * next + 2 * 0.65 * brakePower(g.samples[k]!.surface) * ds));
  }
  line.speeds.set(spec.id, v);
  return v;
}

/** Controls of a computer driver. Also sets the car's pace (skill plus mild rubber-banding). */
export function botInput(state: RaceState, bot: CarState): CarInput {
  const car = bot as SimCar;
  const seed = (state as RaceState & { seed?: number }).seed ?? 0;
  const g = getGeometry(state.trackId), line = lineOf(g), spec = getCar(car.specId);
  const speeds = speedsOf(g, line, spec), n = g.samples.length;
  const skill = hash01(seed, car.id, 1);
  const speed = Math.hypot(car.vx, car.vy);
  const done = car.finishTime !== null;

  let band = 0;
  if (!done) {
    let best = -Infinity;
    for (const o of state.cars) if (!o.isBot && o.finishTime === null) best = Math.max(best, raceDistance(o));
    if (best > -Infinity) band = clamp((best - raceDistance(car)) * g.length / 150, -1, 1) * 0.04;
  }
  car.pace = car.isBot ? 0.92 + 0.08 * skill + band : 1;

  const here = Math.floor(car.progress * n);
  let target = speeds[(here + Math.round(speed * 0.08 / (g.length / n))) % n]! * (0.92 + 0.07 * skill + band);
  if (done) target = Math.min(target, spec.topSpeed * 0.5);

  // Aim point on the racing line with a personal, slowly changing deviation
  const look = 7 + 0.32 * speed;
  const at = wrap01(car.progress + look / g.length), s = g.at(at), room = Math.max(0.3, s.width / 2 - 1.8);
  const wobble = hash01(seed, car.id, Math.floor(state.time / 4) + 10) - 0.5;
  let offset = clamp(line.offset[Math.floor(at * n) % n]! + wobble * 1.4, -room, room);

  // Overtake: choose the side with more room
  const me = g.locate(car.x, car.y, car.h, car.progress);
  for (const o of state.cars) {
    if (o.id === car.id || (o as SimCar).ghost > 0 || Math.abs(o.h - car.h) > 2.5) continue;
    const gap = wrapDelta(o.progress - car.progress) * g.length;
    if (gap < -2 || gap > 5 + speed * 0.7) continue;
    const other = g.locate(o.x, o.y, o.h, o.progress).offset;
    const closing = speed - Math.hypot(o.vx, o.vy);
    if (gap < 4.5) { // side by side: keep some air
      const d = me.offset - other;
      if (Math.abs(d) < 3) offset = clamp(me.offset + (d >= 0 ? 1 : -1) * 1.5, -room, room);
      if (gap > 3 && Math.abs(d) < 1.8) target = Math.min(target, Math.max(6, speed - closing - 1));
    } else if (closing > 0.5 && Math.abs(offset - other) < 2.6) {
      const left = other + 2.9, right = other - 2.9;
      const leftOk = left <= room, rightOk = right >= -room;
      if (leftOk && (!rightOk || Math.abs(left - me.offset) < Math.abs(right - me.offset))) offset = left;
      else if (rightOk) offset = right;
      else if (gap < 5 + closing * 0.8) target = Math.min(target, speed - closing);
    }
  }

  const dx = s.x - Math.sin(s.heading) * offset - car.x, dy = s.y + Math.cos(s.heading) * offset - car.y;
  const err = wrapAngle(Math.atan2(dy, dx) - car.heading);
  const yaw = Math.max(speed, 5) * 2 * Math.sin(clamp(err, -1.5, 1.5)) / Math.max(4, Math.hypot(dx, dy));
  const steer = clamp(1.15 * yaw / (spec.handling * clamp(speed / 7, 0.3, 1)), -1, 1);
  if (Math.abs(err) > 1.2) target = Math.min(target, 9);

  const over = speed - target;
  let flat = !done && speed > 15 && Math.abs(steer) < 0.25 && car.surface !== 'offroad';
  for (let k = 0; flat && k < 6; k++) flat = speeds[(here + k * 6) % n]! > spec.topSpeed * 1.1;
  return {
    throttle: over < 0 ? 1 : over < 1 ? 0.4 : 0,
    brake: over > 1.5 ? clamp((over - 1) / 4, 0.2, 1) : 0,
    steer, handbrake: false,
    nitro: flat && car.nitro > (car.nitroOn ? 0.05 : 0.5 + 0.4 * skill),
  };
}
