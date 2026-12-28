import { describe, expect, it } from 'vitest';
import { CARS, CUPS, TRACKS, getCar, getTrack } from '../src/shared/content/index';
import type { TrackDef } from '../src/shared/types';

const THEMES = ['city', 'forest', 'desert', 'snow', 'harbour', 'mountain', 'night', 'industrial', 'coast'];
const STEPS = 10;

interface Sample { x: number; y: number; h: number; width: number; dist: number; radius: number }

const spline = (a: number, b: number, c: number, d: number, u: number) =>
  0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);

/** Closed uniform Catmull-Rom, the same curve the simulation uses. */
function sampleTrack(def: TrackDef): { samples: Sample[]; length: number } {
  const p = def.points.map((q) => [q.x, q.y, q.h ?? 0, q.width ?? def.width]);
  const n = p.length;
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < STEPS; k++) {
      const [x, y, h, width] = [0, 1, 2, 3].map((c) =>
        spline(p[(i + n - 1) % n][c], p[i][c], p[(i + 1) % n][c], p[(i + 2) % n][c], k / STEPS));
      samples.push({ x, y, h, width, dist: 0, radius: Infinity });
    }
  }
  const m = samples.length;
  let length = 0;
  samples.forEach((s, i) => {
    s.dist = length;
    const next = samples[(i + 1) % m], a = samples[(i + m - 2) % m], b = samples[(i + 2) % m];
    length += Math.hypot(next.x - s.x, next.y - s.y);
    const cross = (s.x - a.x) * (b.y - a.y) - (s.y - a.y) * (b.x - a.x);
    const sides = Math.hypot(s.x - a.x, s.y - a.y) * Math.hypot(b.x - s.x, b.y - s.y) * Math.hypot(b.x - a.x, b.y - a.y);
    s.radius = sides / Math.max(1e-9, 2 * Math.abs(cross));
  });
  return { samples, length };
}

/** Plan-view crossings of the centre line, as pairs of sample indices. */
function crossings(samples: Sample[], length: number): [number, number][] {
  const m = samples.length;
  const side = (a: Sample, b: Sample, c: Sample) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const found: [number, number][] = [];
  for (let i = 0; i < m; i++) {
    for (let j = i + 2; j < m; j++) {
      // Neighbouring pieces of a straight are collinear and would give false hits.
      const along = samples[j].dist - samples[i].dist;
      if (Math.min(along, length - along) < 30) continue;
      const a = samples[i], b = samples[i + 1], c = samples[j], d = samples[(j + 1) % m];
      if (side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0) found.push([i, j]);
    }
  }
  return found;
}

describe('catalogue', () => {
  it('has 18 tracks in 6 cups of 3 with unique ids and names', () => {
    expect(TRACKS).toHaveLength(18);
    expect(new Set(TRACKS.map((t) => t.id)).size).toBe(18);
    expect(new Set(TRACKS.map((t) => t.name)).size).toBe(18);
    expect(CUPS).toHaveLength(6);
    for (const cup of CUPS) {
      expect(cup.trackIds).toHaveLength(3);
      for (const id of cup.trackIds) expect(getTrack(id).cup).toBe(cup.id);
    }
    expect(CUPS.flatMap((c) => c.trackIds)).toEqual(TRACKS.map((t) => t.id));
  });

  it('uses every theme and gets harder from cup to cup', () => {
    expect(new Set(TRACKS.map((t) => t.theme))).toEqual(new Set(THEMES));
    const difficulty = TRACKS.map((t) => t.difficulty);
    expect(difficulty).toEqual([...difficulty].sort((a, b) => a - b));
    expect(TRACKS.filter((t) => t.bridge).length).toBeGreaterThanOrEqual(3);
    for (const surface of ['gravel', 'ice']) {
      expect(TRACKS.some((t) => t.points.some((p) => p.surface === surface))).toBe(true);
    }
  });

  it('has 8 cars within the balance window, none dominating another', () => {
    expect(CARS).toHaveLength(8);
    expect(new Set(CARS.map((c) => c.id)).size).toBe(8);
    expect(new Set(CARS.map((c) => c.color)).size).toBe(8);
    for (const c of CARS) {
      expect(c.topSpeed).toBeGreaterThanOrEqual(48);
      expect(c.topSpeed).toBeLessThanOrEqual(62);
      expect(c.handling).toBeGreaterThanOrEqual(1.8);
      expect(c.handling).toBeLessThanOrEqual(3);
      expect(c.grip).toBeGreaterThan(0.6);
      expect(c.grip).toBeLessThanOrEqual(1);
      for (const o of CARS) {
        if (o === c) continue;
        const dominated = o.topSpeed >= c.topSpeed && o.acceleration >= c.acceleration && o.grip >= c.grip && o.handling >= c.handling;
        expect(dominated, `${o.id} dominates ${c.id}`).toBe(false);
      }
    }
  });

  it('throws on unknown ids', () => {
    expect(getCar(CARS[0].id)).toBe(CARS[0]);
    expect(() => getTrack('?')).toThrow();
    expect(() => getCar('?')).toThrow();
  });
});

describe.each(TRACKS.map((t) => [t.id, t] as const))('track %s', (_id, def) => {
  const { samples, length } = sampleTrack(def);
  const m = samples.length;

  it('has sane length, width, laps and evenly spaced points', () => {
    expect(length).toBeGreaterThan(700);
    expect(length).toBeLessThan(2200);
    expect(def.laps).toBeGreaterThanOrEqual(2);
    expect(def.laps).toBeLessThanOrEqual(5);
    for (const s of samples) {
      expect(s.width).toBeGreaterThanOrEqual(11);
      expect(s.width).toBeLessThanOrEqual(18.5);
      expect(s.h).toBeGreaterThanOrEqual(-0.5);
    }
    const n = def.points.length;
    const gaps = def.points.map((p, i) => Math.hypot(def.points[(i + 1) % n].x - p.x, def.points[(i + 1) % n].y - p.y));
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.3);
  });

  it('never bends tighter than the road allows', () => {
    for (const s of samples) expect(s.radius, `at t=${(s.dist / length).toFixed(3)}`).toBeGreaterThan(s.width / 2 + 3);
  });

  it('keeps separate stretches apart unless a bridge divides them', () => {
    let worst = '';
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = samples[i], b = samples[j];
        const gap = Math.max(a.width, b.width) + 6;
        const along = Math.min(b.dist - a.dist, length - (b.dist - a.dist));
        // A minimum-radius U-turn covers pi/2 * gap of road before its legs are `gap` apart.
        if (along < gap * 1.7 || Math.abs(a.h - b.h) >= 6) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < gap) worst = `${(a.dist / length).toFixed(3)} / ${(b.dist / length).toFixed(3)}`;
      }
    }
    expect(worst).toBe('');
  });

  it('crosses itself exactly when flagged as a bridge track', () => {
    const found = crossings(samples, length);
    expect(found.length > 0).toBe(def.bridge === true);
    for (const [i, j] of found) expect(Math.abs(samples[i].h - samples[j].h)).toBeGreaterThanOrEqual(6);
  });

  it('stays under 14 percent gradient', () => {
    samples.forEach((s, i) => {
      const next = samples[(i + 1) % m];
      expect(Math.abs(next.h - s.h) / Math.hypot(next.x - s.x, next.y - s.y)).toBeLessThan(0.14);
    });
  });

  it('starts on a level straight of normal asphalt', () => {
    const [a, b] = samples;
    const hx = (b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y), hy = (b.y - a.y) / Math.hypot(b.x - a.x, b.y - a.y);
    for (const s of samples) {
      if (s.dist > 40 && s.dist < length - 60) continue;
      expect(Math.abs((s.x - a.x) * hy - (s.y - a.y) * hx)).toBeLessThan(1);
      expect(Math.abs(s.h - a.h)).toBeLessThan(2.5);
    }
    expect(def.points[0].surface ?? 'asphalt').toBe('asphalt');
  });

  it('places hazards on the road, clear of the grid, with room to land after ramps', () => {
    expect(def.hazards.length).toBeGreaterThan(0);
    for (const z of def.hazards) {
      const at = z.t * length;
      const here = samples.find((s) => s.dist >= at)!;
      expect(Math.abs(z.offset) + z.radius, `${z.kind} ${z.t}`).toBeLessThanOrEqual(here.width / 2);
      expect(at).toBeGreaterThan(60);
      expect(at).toBeLessThan(length - 70);
      const clear = z.kind === 'ramp' ? 70 : z.kind === 'boost' ? 25 : 0;
      for (const s of samples) {
        if (s.dist > at && s.dist < at + clear) expect(s.radius, `${z.kind} ${z.t}`).toBeGreaterThan(120);
      }
    }
  });
});
