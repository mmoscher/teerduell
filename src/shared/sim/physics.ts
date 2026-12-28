import { DT, type CarInput, type CarState, type RaceState, type Surface } from '../types';
import { getCar } from '../content';
import { getGeometry, wrapAngle, wrapDelta } from './track';

export const COUNTDOWN = 3;
/** Virtual gates per lap; they must be passed in order. */
export const CHECKPOINTS = 16;
export const CAR_RADIUS = 1;
/** Distance of the front and rear collision circles from the car centre. */
export const CAR_HALF = 1.1;
const GRAVITY = 22;

/** Simulation-only fields. Plain numbers so that the state survives JSON. */
export interface SimCar extends CarState {
  steer: number;    // smoothed steering
  yaw: number;      // yaw rate, rad/s
  slick: number;    // seconds of oil left on the tyres
  boost: number;    // seconds of boost left
  wet: boolean;
  nitroOn: boolean;
  wrongWay: number; // seconds spent driving the wrong way
  stuck: number;    // seconds without getting anywhere
  ghost: number;    // seconds without car collisions after a reset
  pace: number;     // speed factor, only differs from 1 for bots
}

const SURFACE: Record<Surface, { grip: number; top: number; accel: number }> = {
  asphalt: { grip: 1, top: 1, accel: 1 },
  gravel: { grip: 0.68, top: 0.92, accel: 0.85 },
  ice: { grip: 0.38, top: 1, accel: 0.6 },
  offroad: { grip: 0.6, top: 0.5, accel: 0.7 },
};

const clamp = (v: number, lo: number, hi: number): number => v < lo ? lo : v > hi ? hi : v;
const approach = (v: number, to: number, by: number): number => v < to ? Math.min(to, v + by) : Math.max(to, v - by);

/** Lateral acceleration the tyres can provide, m/s^2 */
export const lateralGrip = (grip: number, surface: Surface): number => (16 + 16 * grip) * SURFACE[surface].grip;
export const brakePower = (surface: Surface): number => 24 * Math.sqrt(SURFACE[surface].grip);
export const surfaceTop = (surface: Surface): number => SURFACE[surface].top;

/** Laps driven as a real number; safe against reversing over the line. */
export function raceDistance(car: CarState): number {
  return car.lap + car.checkpoint / CHECKPOINTS + wrapDelta(car.progress - car.checkpoint / CHECKPOINTS);
}

/** Put a car back on the centre line, facing forwards. */
export function resetCar(c: SimCar, state: RaceState): void {
  const s = getGeometry(state.trackId).at(c.progress);
  c.x = s.x; c.y = s.y; c.h = s.h; c.heading = s.heading;
  c.vx = c.vy = c.vh = c.yaw = c.steer = 0;
  c.stuck = c.wrongWay = c.slick = c.boost = 0;
  c.ghost = 2; c.drifting = c.airborne = false;
}

/** Advance one car by one tick: driving, barriers, hazards, laps. */
export function stepCar(car: CarState, input: CarInput, state: RaceState): void {
  if (state.time <= 0) return;
  const c = car as SimCar;
  const spec = getCar(c.specId), geom = getGeometry(state.trackId), surf = SURFACE[c.surface];
  const throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1);
  const wanted = clamp(input.steer, -1, 1);

  c.slick = Math.max(0, c.slick - DT);
  c.boost = Math.max(0, c.boost - DT);
  c.ghost = Math.max(0, c.ghost - DT);
  c.steer = approach(c.steer, wanted, (Math.abs(wanted) < Math.abs(c.steer) || wanted * c.steer < 0 ? 12 : 7) * DT);

  let cos = Math.cos(c.heading), sin = Math.sin(c.heading);
  let vF = c.vx * cos + c.vy * sin, vL = c.vy * cos - c.vx * sin;
  const speed = Math.hypot(vF, vL);

  c.nitroOn = input.nitro && c.nitro > 0 && throttle > 0 && vF > 3;
  if (c.nitroOn) c.nitro = Math.max(0, c.nitro - DT / 3);
  else if (!input.nitro) c.nitro = Math.min(1, c.nitro + (c.drifting ? 0.2 : 0.04) * DT);

  const handbrake = input.handbrake && !c.airborne;
  const dry = 16 + 16 * spec.grip;
  if (c.airborne) {
    c.yaw = approach(c.yaw, 0, 2 * DT);
  } else {
    // Steering. The cap lets normal driving scratch the grip limit; the handbrake goes far beyond it.
    const slip = Math.atan2(vL, Math.abs(vF) + 0.5);
    const cap = (handbrake ? 1.9 : 1.12) * dry * Math.max(surf.grip, 0.7) / Math.max(speed, 1);
    let target = clamp(c.steer * spec.handling * (handbrake ? 1.25 : 1) * Math.min(1, Math.abs(vF) / 7), -cap, cap);
    if (vF < 0) target = -target;
    if (target * slip < 0) target *= clamp(1 - (Math.abs(slip) - (handbrake ? 0.45 : 0.4)) / 0.45, 0, 1);
    // Self-aligning; weaker while the driver holds a slide
    if (!handbrake && speed > 4 && vF > 0) target += slip * (c.drifting && c.steer * slip < -0.1 ? 0.5 : 1.6);
    if (c.slick > 0) target += Math.sin(state.tick * 0.22 + c.id) * 1.1 * Math.min(1, speed / 15);
    c.yaw += (target - c.yaw) * 12 * DT;

    // Tyres sideways
    let grip = dry * surf.grip * (c.slick > 0 ? 0.3 : 1) * (c.wet ? 0.6 : 1);
    if (handbrake) grip *= 0.42; else if (c.drifting) grip *= 0.65;
    const dL = Math.min(Math.abs(vL) * 12, grip) * DT;
    vL -= Math.sign(vL) * dL;
    if (vF > 2) vF += dL * Math.abs(Math.sin(slip)) * 0.6;

    // Engine and brakes
    const pace = c.pace || 1;
    const top = spec.topSpeed * pace * (1 - 0.2 * c.damage) * (c.boost > 0 ? 1.3 : surf.top)
      * (c.nitroOn ? 1.2 : 1) * (c.wet ? 0.85 : 1);
    const accel = spec.acceleration * pace * surf.accel * (c.nitroOn ? 1.7 : 1);
    if (vF > top) vF -= (vF - top) * (c.surface === 'offroad' ? 2.2 : 1.2) * DT;
    else if (vF < -1 && throttle > 0) vF += 20 * throttle * DT;
    else vF += accel * throttle * (handbrake ? 0.6 : 1) * (1 - (Math.max(0, vF) / top) ** 3) * DT;
    if (c.boost > 0 && vF > 0) vF += 14 * DT;
    if (brake > 0) {
      if (vF > 0.5) vF = Math.max(0, vF - brakePower(c.surface) * brake * DT);
      else if (throttle === 0) vF = Math.max(-10, vF - 9 * brake * DT);
    }
    if (handbrake) vF = approach(vF, 0, 5 * DT);
    if (throttle === 0 && brake === 0) vF = approach(vF, 0, (1.5 + 0.004 * vF * vF) * DT);
    if (speed > 5) vF -= 5 * clamp(c.vh / speed, -0.5, 0.5) * DT; // hills
    c.drifting = Math.abs(vL) > 4 && speed > 9;
  }
  if (c.airborne) c.drifting = false;

  c.heading = wrapAngle(c.heading + c.yaw * DT);
  // Velocity is kept in world space: rotate from the heading used above.
  c.vx = vF * cos - vL * sin;
  c.vy = vF * sin + vL * cos;
  c.x += c.vx * DT;
  c.y += c.vy * DT;

  const loc = geom.locate(c.x, c.y, c.h, c.progress);
  let { t, offset } = loc;
  const s = loc.sample;

  // Barriers
  const limit = (offset > 0 ? s.barrierL : s.barrierR) - CAR_RADIUS;
  if (Math.abs(offset) > limit) {
    let nx = s.x - c.x, ny = s.y - c.y;
    const d = Math.hypot(nx, ny) || 1;
    nx /= d; ny /= d;
    c.x += nx * (d - limit); c.y += ny * (d - limit);
    offset = Math.sign(offset) * limit;
    const vn = c.vx * nx + c.vy * ny;
    if (vn < 0) {
      c.vx -= 1.3 * vn * nx; c.vy -= 1.3 * vn * ny;
      const scrub = 1 - Math.min(0.25, 0.012 * -vn);
      c.vx *= scrub; c.vy *= scrub;
      if (vn < -8) c.damage = Math.min(1, c.damage + (-vn - 8) * 0.01);
    }
    // Help the nose back along the wall instead of leaving the car glued to it.
    cos = Math.cos(c.heading); sin = Math.sin(c.heading);
    if (cos * nx + sin * ny < 0) {
      const dir = cos * Math.cos(s.heading) + sin * Math.sin(s.heading) >= 0 ? 0 : Math.PI;
      c.heading = wrapAngle(c.heading + wrapAngle(s.heading + dir - c.heading) * 4 * DT);
    }
  }

  // Height
  const ground = geom.groundHeight(t, offset);
  const rise = (ground - geom.groundHeight(c.progress, offset)) / DT;
  c.vh -= GRAVITY * DT;
  c.h += c.vh * DT;
  if (c.h <= ground || (!c.airborne && c.h < ground + 0.12 && c.vh - rise < 1)) {
    c.h = ground;
    c.vh = clamp(rise, -20, 9);
    c.airborne = false;
  } else c.airborne = c.h > ground + 0.12;

  c.surface = Math.abs(offset) <= s.width / 2 + 0.3 ? s.surface : 'offroad';
  c.wet = false;
  if (!c.airborne) {
    for (const z of geom.def.hazards) {
      if (z.kind === 'ramp') continue;
      const ds = wrapDelta(t - z.t) * geom.length, dn = offset - z.offset;
      if (ds * ds + dn * dn > z.radius * z.radius) continue;
      if (z.kind === 'oil') c.slick = 0.8;
      else if (z.kind === 'boost') c.boost = 0.9;
      else c.wet = true;
    }
  }

  advanceLap(c, t, state);

  // Wrong way and stuck
  const along = Math.cos(c.heading - s.heading);
  const now = Math.hypot(c.vx, c.vy);
  const forwards = c.vx * Math.cos(s.heading) + c.vy * Math.sin(s.heading);
  c.wrongWay = along < -0.3 && forwards < -2 ? c.wrongWay + DT : along < -0.3 ? c.wrongWay : 0;
  c.stuck = now < 2 && (throttle > 0.2 || brake > 0.2) && !c.airborne ? c.stuck + DT : Math.max(0, c.stuck - 2 * DT);
  if (c.stuck > 2.5 || c.wrongWay > 5) resetCar(c, state);
}

function advanceLap(c: SimCar, t: number, state: RaceState): void {
  const moved = wrapDelta(t - c.progress);
  c.progress = t;
  if (c.finishTime !== null) return;
  const next = (c.checkpoint + 1) % CHECKPOINTS;
  if (Math.floor(t * CHECKPOINTS) !== next) return;
  c.checkpoint = next;
  if (next !== 0) return;
  c.lap++;
  if (c.lap === 0) return; // the first lap is timed from the green light
  // Interpolate the crossing inside the tick for fair times.
  const at = state.time - (moved > 0 ? Math.min(1, t / moved) : 0) * DT;
  c.lapTimes.push(at - c.lapStart);
  c.lapStart = at;
  if (c.lap >= state.laps) c.finishTime = at;
}

/** Push overlapping cars apart and exchange momentum. */
export function collideCars(cars: SimCar[]): void {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i]!, b = cars[j]!;
      if (a.ghost > 0 || b.ghost > 0 || Math.abs(a.h - b.h) > 1.4) continue;
      if (Math.abs(a.x - b.x) > 5 || Math.abs(a.y - b.y) > 5) continue;
      const ac = Math.cos(a.heading), as = Math.sin(a.heading), bc = Math.cos(b.heading), bs = Math.sin(b.heading);
      let depth = 0, nx = 0, ny = 0, armA = 0, armB = 0;
      for (const p of [-CAR_HALF, CAR_HALF]) for (const q of [-CAR_HALF, CAR_HALF]) {
        const dx = b.x + bc * q - a.x - ac * p, dy = b.y + bs * q - a.y - as * p;
        const d = Math.hypot(dx, dy);
        if (2 * CAR_RADIUS - d > depth) {
          depth = 2 * CAR_RADIUS - d; armA = p; armB = q;
          if (d > 1e-6) { nx = dx / d; ny = dy / d; } else { nx = -as; ny = ac; }
        }
      }
      if (depth <= 0) continue;
      const ma = getCar(a.specId).mass, mb = getCar(b.specId).mass, shareA = mb / (ma + mb), shareB = 1 - shareA;
      a.x -= nx * depth * shareA; a.y -= ny * depth * shareA;
      b.x += nx * depth * shareB; b.y += ny * depth * shareB;
      const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vn >= 0) continue;
      const dv = -1.35 * vn; // total velocity change, restitution 0.35
      a.vx -= nx * dv * shareA; a.vy -= ny * dv * shareA;
      b.vx += nx * dv * shareB; b.vy += ny * dv * shareB;
      a.yaw = clamp(a.yaw - armA * (ac * ny - as * nx) * dv * shareA * 0.12, -4, 4);
      b.yaw = clamp(b.yaw + armB * (bc * ny - bs * nx) * dv * shareB * 0.12, -4, 4);
      if (vn < -8) {
        a.damage = Math.min(1, a.damage + (-vn - 8) * 0.02 * shareA);
        b.damage = Math.min(1, b.damage + (-vn - 8) * 0.02 * shareB);
      }
    }
  }
}
