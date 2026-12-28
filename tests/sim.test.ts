import { describe, expect, it } from 'vitest';
import { CARS, TRACKS } from '../src/shared/content';
import { createRace, FINISH_TIMEOUT, raceDistance, settleBots, stepRace, type SimState } from '../src/shared/sim/race';
import { getGeometry, registerTrack } from '../src/shared/sim/track';
import { NO_INPUT, type CarInput, type RaceSetup, type TrackPoint } from '../src/shared/types';

const ring = (r: number, extra: Partial<TrackPoint> = {}): TrackPoint[] =>
  Array.from({ length: 24 }, (_, i) => ({ x: r * Math.cos(i / 12 * Math.PI), y: r * Math.sin(i / 12 * Math.PI), ...extra }));
const base = { name: 'Test', theme: 'city', cup: 'test', difficulty: 1, laps: 2, width: 16, hazards: [] } as const;
registerTrack({ ...base, id: 'ring', points: ring(90), hazards: [] });
registerTrack({ ...base, id: 'ice', points: ring(90, { surface: 'ice' }), hazards: [] });
registerTrack({ ...base, id: 'ramp', points: ring(200), hazards: [{ kind: 'ramp', t: 0.05, offset: 0, radius: 7 }] });
registerTrack({ ...base, id: 'boost', points: ring(200), hazards: [{ kind: 'boost', t: 0.05, offset: 0, radius: 6 }] });

const setup = (trackId: string, n: number, bots: boolean, laps = 2, seed = 7): RaceSetup => ({
  trackId, laps, seed,
  drivers: Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `F${i}`, specId: CARS[i % CARS.length]!.id, color: 0, isBot: bots })),
});
const run = (s: SimState, ticks: number, inputs = new Map<number, CarInput>()): void => { for (let i = 0; i < ticks; i++) stepRace(s, inputs); };
const go = (o: Partial<CarInput>): Map<number, CarInput> => new Map([[1, { ...NO_INPUT, ...o }]]);

describe('track geometry', () => {
  it.each(TRACKS.map((t) => t.id))('%s: samples, locate and grid agree', (id) => {
    const g = getGeometry(id);
    for (const s of g.samples) {
      const l = g.locate(s.x - Math.sin(s.heading) * 2, s.y + Math.cos(s.heading) * 2, s.h);
      const d = Math.abs(l.t * g.length - s.dist);
      expect(Math.min(d, g.length - d)).toBeLessThan(1);
      expect(l.offset).toBeCloseTo(2, 1);
      expect(l.onRoad).toBe(true);
    }
    for (let i = 0; i < 8; i++) {
      const p = g.startPose(i), l = g.locate(p.x, p.y, p.h);
      expect(l.onRoad).toBe(true);
      expect(l.t).toBeGreaterThan(0.9);
    }
  });
});

describe('simulation', () => {
  it('is deterministic and survives JSON at any point', () => {
    const a = createRace(setup('kreuzviertel', 8, true)), b = createRace(setup('kreuzviertel', 8, true));
    run(a, 1500);
    run(b, 700);
    const c = JSON.parse(JSON.stringify(b)) as SimState;
    run(c, 800);
    expect(c).toEqual(a);
    const other = createRace(setup('kreuzviertel', 8, true, 2, 8));
    run(other, 1500);
    expect(other.cars[0]!.x).not.toBe(a.cars[0]!.x);
  });

  it('holds the cars during the countdown', () => {
    const s = createRace(setup('ring', 1, false)), x = s.cars[0]!.x;
    run(s, 179, go({ throttle: 1 }));
    expect(s.phase).toBe('countdown');
    expect(s.cars[0]!.x).toBe(x);
    run(s, 30, go({ throttle: 1 }));
    expect(s.phase).toBe('racing');
    expect(s.cars[0]!.x).not.toBe(x);
  });

  it('counts laps, records times and finishes', () => {
    const s = createRace(setup('ring', 1, true));
    while (s.phase !== 'finished' && s.tick < 10_000) run(s, 1);
    const c = s.cars[0]!;
    expect(c.lap).toBe(2);
    expect(c.lapTimes).toHaveLength(2);
    expect(c.lapTimes[0]! + c.lapTimes[1]!).toBeCloseTo(c.finishTime!, 6);
  });

  it('does not count laps for reversing over the line and back', () => {
    const s = createRace(setup('ring', 1, false));
    run(s, 180);
    const c = s.cars[0]!, g = getGeometry('ring');
    const put = (t: number): void => {
      const p = g.at(t);
      Object.assign(c, { x: p.x, y: p.y, h: p.h, heading: p.heading, vx: 0, vy: 0, stuck: 0, wrongWay: 0 });
      run(s, 1);
    };
    for (let i = 0; i < 5; i++) for (const t of [0.99, 0.01, 0.99, 0.95, 0.9, 0.95]) put(t); // to and fro
    expect(c.lap).toBe(0);
    expect(raceDistance(c)).toBeLessThan(0.02);
    for (let t = 1; t > 0; t -= 0.01) put(t); // a whole lap backwards
    put(0.99); put(0.01);
    expect(c.lap).toBe(0);
    put(0.5); put(0.99); put(0.01); // a shortcut
    expect(c.lap).toBe(0);
    for (let t = 0.01; t < 1.02; t += 0.01) put(t % 1);
    expect(c.lap).toBe(1);
  });

  it('keeps cars inside the barriers whatever the driver does', () => {
    for (const id of ['kranballett', 'neonknoten', 'wolkentreppe']) {
      const s = createRace(setup(id, 4, false, 1, 3)), g = getGeometry(id);
      for (let i = 0; i < 4000; i++) {
        const inputs = new Map(s.cars.map((c) => [c.id, {
          ...NO_INPUT, throttle: 1, brake: 0, steer: Math.sin(i / (40 + 17 * c.id) + c.id), handbrake: i % 300 < 40 * c.id, nitro: true,
        }]));
        stepRace(s, inputs);
        for (const c of s.cars) {
          const l = g.locate(c.x, c.y, c.h, c.progress);
          if (Math.abs(l.offset) > Math.max(l.sample.barrierL, l.sample.barrierR) + 1) throw new Error(`${id}: outside at ${c.progress}`);
          if (!Number.isFinite(c.x + c.y + c.h + c.vx + c.heading)) throw new Error('not finite');
        }
      }
    }
  });

  it('collides with momentum: the heavy car wins', () => {
    const s = createRace({ ...setup('ring', 2, false), drivers: [
      { id: 1, name: 'a', specId: 'brummkreisel', color: 0, isBot: false }, { id: 2, name: 'b', specId: 'rammbart', color: 0, isBot: false }] });
    run(s, 181);
    const [a, b] = s.cars as [typeof s.cars[0], typeof s.cars[0]], p = getGeometry('ring').at(0.3);
    const cos = Math.cos(p.heading), sin = Math.sin(p.heading);
    Object.assign(a, { x: p.x, y: p.y, heading: p.heading, progress: 0.3, vx: 0, vy: 0 });
    Object.assign(b, { x: p.x - cos * 4.3, y: p.y - sin * 4.3, heading: p.heading, progress: 0.3, vx: cos * 25, vy: sin * 25 });
    run(s, 10);
    const va = a.vx * cos + a.vy * sin, vb = b.vx * cos + b.vy * sin;
    expect(va).toBeGreaterThan(20);
    expect(vb).toBeLessThan(18);
    expect(vb).toBeGreaterThan(5);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(4);
    expect(a.damage).toBeGreaterThan(b.damage);
    expect(b.damage).toBeGreaterThan(0);
  });

  it('surfaces, nitro, ramps and boosts do something', () => {
    const slide = (id: string): number => {
      const s = createRace(setup(id, 1, false));
      run(s, 181);
      const c = s.cars[0]!;
      c.vx = Math.cos(c.heading) * 30; c.vy = Math.sin(c.heading) * 30;
      run(s, 40, go({ throttle: 1, steer: 1 }));
      return Math.abs(Math.sin(Math.atan2(c.vy, c.vx) - c.heading));
    };
    expect(slide('ice')).toBeGreaterThan(slide('ring') * 1.5);

    const speed = (nitro: boolean): number => {
      const s = createRace(setup('boost', 1, false));
      run(s, 300, go({ throttle: 1, nitro }));
      expect(s.cars[0]!.nitro).toBeLessThan(nitro ? 0.1 : 1);
      return Math.hypot(s.cars[0]!.vx, s.cars[0]!.vy);
    };
    expect(speed(true)).toBeGreaterThan(speed(false) + 2);

    const s = createRace(setup('ramp', 1, true));
    let air = 0, top = 0;
    for (let i = 0; i < 900; i++) { run(s, 1); if (s.cars[0]!.airborne) air++; top = Math.max(top, s.cars[0]!.h); }
    expect(air).toBeGreaterThan(20);
    expect(top).toBeGreaterThan(1.5);

    const b = createRace(setup('boost', 1, true));
    let boosted = false;
    for (let i = 0; i < 900; i++) { run(b, 1); boosted ||= b.cars[0]!.boost > 0; }
    expect(boosted).toBe(true);
  });

  it('drives off again when stuck or facing the wrong way', () => {
    const s = createRace(setup('ring', 1, false));
    run(s, 181);
    const c = s.cars[0]!;
    c.heading += Math.PI;
    run(s, 420, go({ throttle: 1 }));
    expect(Math.cos(c.heading - getGeometry('ring').at(c.progress).heading)).toBeGreaterThan(0);
  });

  it('ends some time after the first finisher', () => {
    const s = createRace({ ...setup('ring', 2, true, 1), drivers: setup('ring', 2, true).drivers.map((d) => ({ ...d, isBot: d.id === 1 })) });
    while (s.phase !== 'finished' && s.tick < 20_000) run(s, 1);
    expect(s.time).toBeCloseTo(s.cars[0]!.finishTime! + FINISH_TIMEOUT, 0);
    expect(s.cars[1]!.finishTime).toBeNull();
    expect(s.cars.map((c) => c.place)).toEqual([1, 2]);
  });
});

describe('bots', () => {
  it.each(TRACKS.map((t) => t.id))('all 8 finish %s cleanly', (id) => {
    const s = createRace(setup(id, 8, true, 1, 11));
    let resets = 0, longest = 0;
    const from = new Map<number, number>(), g = getGeometry(id);
    while (s.phase !== 'finished' && s.time < 240) {
      const ghosts = s.cars.map((c) => c.ghost), wrecks = s.cars.map((c) => c.destroyedUntil);
      run(s, 1);
      s.cars.forEach((c, i) => {
        if (c.ghost > ghosts[i]! && !wrecks[i] && c.ghost > 1) resets++; // coming back after a wreck is fine
        if (!c.airborne) from.set(c.id, c.progress);
        else longest = Math.max(longest, ((c.progress - (from.get(c.id) ?? c.progress) + 1.5) % 1 - 0.5) * g.length);
      });
    }
    expect(s.cars.every((c) => c.finishTime !== null)).toBe(true);
    expect(resets).toBeLessThanOrEqual(1);
    expect(longest).toBeLessThan(70); // straight road after every ramp
    expect(new Set(s.cars.map((c) => c.place)).size).toBe(8);
  });
});

describe('settling', () => {
  it('gives late computer drivers their time without moving anybody', () => {
    const s = createRace({ trackId: TRACKS[0]!.id, seed: 3, laps: 1, drivers: CARS.slice(0, 4).map((c, i) => ({ id: i + 1, name: '', specId: c.id, color: 0, isBot: i > 0 })) });
    while (s.time < 12) stepRace(s, new Map());
    s.cars[0]!.finishTime = 12; s.phase = 'finished';
    const at = s.cars.map((c) => [c.x, c.y]), tick = s.tick;
    settleBots(s);
    for (const c of s.cars.slice(1)) { expect(c.finishTime).toBeGreaterThan(12); expect(c.lapTimes).toHaveLength(1); }
    expect(s.cars.map((c) => [c.x, c.y])).toEqual(at); expect(s.tick).toBe(tick); expect(s.cars[0]!.place).toBe(1);
    expect(new Set(s.cars.map((c) => c.place)).size).toBe(4);
  });
});
