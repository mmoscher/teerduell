import type { Surface, TrackDef, TrackPoint } from '../types';
import { getTrack } from '../content';

/** Free verge between road edge and barrier, in metres, where nothing else is in the way. */
export const BARRIER_MARGIN = 5;
const MIN_MARGIN = 0.6;
const SPACING = 2;
/** Slope of a ramp hazard; it rises along the driving direction from -radius to +radius and then drops. */
export const RAMP_SLOPE = 0.2;
export const RAMP_MAX_HEIGHT = 1.4;

export interface TrackSample {
  x: number; y: number; h: number; heading: number; width: number; surface: Surface;
  /** metres from the start line */
  dist: number;
  /** signed, left turns positive, 1/m */
  curvature: number;
  /** distance from the centre line to the barrier on each side, metres */
  barrierL: number; barrierR: number;
}
export interface Located { t: number; offset: number; onRoad: boolean; sample: TrackSample }

export const wrap01 = (t: number): number => { const r = t - Math.floor(t); return r >= 1 ? 0 : r; };
/** Signed shortest difference between lap fractions, -0.5..0.5 */
export const wrapDelta = (d: number): number => d - Math.round(d);
export const wrapAngle = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

const cr = (a: number, b: number, c: number, d: number, u: number): number =>
  0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);

export class TrackGeometry {
  readonly def: TrackDef;
  readonly length: number;
  readonly samples: TrackSample[];
  private readonly step: number;

  constructor(def: TrackDef) {
    if (def.points.length < 3) throw new Error(`track ${def.id}: needs at least 3 points`);
    this.def = def;
    const pts = def.points;
    const n = pts.length;
    const p = (i: number): TrackPoint => pts[((i % n) + n) % n]!;
    const evalAt = (seg: number, u: number) => {
      const a = p(seg - 1), b = p(seg), c = p(seg + 1), d = p(seg + 2);
      const s = u * u * (3 - 2 * u);
      return {
        x: cr(a.x, b.x, c.x, d.x, u), y: cr(a.y, b.y, c.y, d.y, u),
        h: cr(a.h ?? 0, b.h ?? 0, c.h ?? 0, d.h ?? 0, u),
        width: (b.width ?? def.width) * (1 - s) + (c.width ?? def.width) * s,
      };
    };
    // Arc-length table.
    const SUB = 64;
    const cum = [0];
    let last = evalAt(0, 0), total = 0;
    for (let i = 1; i <= n * SUB; i++) {
      const q = evalAt(Math.floor((i - 1) / SUB), ((i - 1) % SUB + 1) / SUB);
      total += Math.hypot(q.x - last.x, q.y - last.y);
      cum.push(total);
      last = q;
    }
    this.length = total;
    const count = Math.max(8, Math.round(total / SPACING));
    this.step = total / count;
    const samples: TrackSample[] = [];
    let k = 0;
    for (let i = 0; i < count; i++) {
      const dist = i * this.step;
      while (k < n * SUB - 1 && cum[k + 1]! <= dist) k++;
      const f = (dist - cum[k]!) / Math.max(1e-9, cum[k + 1]! - cum[k]!);
      const seg = Math.floor(k / SUB);
      const q = evalAt(seg, (k % SUB + f) / SUB);
      samples.push({
        ...q, heading: 0, surface: p(seg).surface ?? 'asphalt', dist, curvature: 0,
        barrierL: q.width / 2 + BARRIER_MARGIN, barrierR: q.width / 2 + BARRIER_MARGIN,
      });
    }
    this.samples = samples;
    const s = (i: number): TrackSample => samples[(i + count) % count]!;
    for (let i = 0; i < count; i++) {
      const a = s(i - 1), b = s(i + 1);
      samples[i]!.heading = Math.atan2(b.y - a.y, b.x - a.x);
    }
    for (let i = 0; i < count; i++) {
      samples[i]!.curvature = wrapAngle(s(i + 1).heading - s(i - 1).heading) / (2 * this.step);
    }
    this.fitBarriers();
  }

  /** Pull barriers in where another part of the road is near, above or below. */
  private fitBarriers(): void {
    const S = this.samples, n = S.length;
    const minSep = Math.ceil(30 / this.step);
    const marginL = new Float64Array(n).fill(BARRIER_MARGIN), marginR = new Float64Array(n).fill(BARRIER_MARGIN);
    for (let i = 0; i < n; i++) {
      const a = S[i]!;
      const nx = -Math.sin(a.heading), ny = Math.cos(a.heading);
      for (let j = 0; j < n; j++) {
        const sep = Math.abs(i - j);
        if (Math.min(sep, n - sep) < minSep) continue;
        const b = S[j]!, dx = b.x - a.x, dy = b.y - a.y;
        const reach = (a.width + b.width) / 2;
        const d = Math.hypot(dx, dy);
        if (d > reach + 2 * BARRIER_MARGIN) continue;
        const crossing = Math.abs(a.h - b.h) > 2;
        const m = crossing ? MIN_MARGIN : Math.max(MIN_MARGIN, (d - reach) / 2);
        const side = dx * nx + dy * ny;
        if (crossing || side >= 0) marginL[i] = Math.min(marginL[i]!, m);
        if (crossing || side <= 0) marginR[i] = Math.min(marginR[i]!, m);
      }
    }
    // Limit how fast a barrier may move sideways so that it stays a drivable wall.
    for (const m of [marginL, marginR]) {
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < n; i++) m[i] = Math.min(m[i]!, m[(i + n - 1) % n]! + 0.3 * this.step);
        for (let i = n - 1; i >= 0; i--) m[i] = Math.min(m[i]!, m[(i + 1) % n]! + 0.3 * this.step);
      }
    }
    for (let i = 0; i < n; i++) {
      S[i]!.barrierL = S[i]!.width / 2 + marginL[i]!;
      S[i]!.barrierR = S[i]!.width / 2 + marginR[i]!;
    }
  }

  at(t: number): TrackSample {
    const n = this.samples.length;
    const f = wrap01(t) * n;
    const i = Math.min(n - 1, Math.floor(f)), u = f - i;
    const a = this.samples[i]!, b = this.samples[(i + 1) % n]!;
    const mix = (p: number, q: number) => p + (q - p) * u;
    return {
      x: mix(a.x, b.x), y: mix(a.y, b.y), h: mix(a.h, b.h),
      heading: wrapAngle(a.heading + wrapAngle(b.heading - a.heading) * u),
      width: mix(a.width, b.width), surface: a.surface, dist: wrap01(t) * this.length,
      curvature: mix(a.curvature, b.curvature),
      barrierL: mix(a.barrierL, b.barrierL), barrierR: mix(a.barrierR, b.barrierR),
    };
  }

  locate(x: number, y: number, h?: number, hintT?: number): Located {
    const n = this.samples.length;
    let bestI = -1, bestU = 0, bestCost = Infinity;
    const scan = (from: number, to: number, useH: boolean): void => {
      for (let j = from; j < to; j++) {
        const i = ((j % n) + n) % n;
        const a = this.samples[i]!, b = this.samples[i + 1 === n ? 0 : i + 1]!;
        const ex = b.x - a.x, ey = b.y - a.y;
        const u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1)));
        const dx = x - a.x - ex * u, dy = y - a.y - ey * u;
        let cost = dx * dx + dy * dy;
        if (useH && h !== undefined) { const dh = 4 * (h - a.h - (b.h - a.h) * u); cost += dh * dh; }
        if (cost < bestCost) { bestCost = cost; bestI = i; bestU = u; }
      }
    };
    if (hintT !== undefined && Number.isFinite(hintT)) {
      const c = Math.floor(wrap01(hintT) * n), w = Math.min(n >> 1, Math.ceil(20 / this.step));
      scan(c - w, c + w + 1, false);
      const s = this.samples[bestI === -1 ? 0 : bestI]!;
      const reach = Math.max(s.barrierL, s.barrierR) + 6;
      if (bestCost > reach * reach) { bestCost = Infinity; scan(0, n, true); }
    } else scan(0, n, true);
    if (bestI < 0) { bestI = 0; bestU = 0; } // non-finite coordinates
    const t = wrap01((bestI + bestU) / n);
    const sample = this.at(t);
    const dx = x - sample.x, dy = y - sample.y;
    const side = dy * Math.cos(sample.heading) - dx * Math.sin(sample.heading);
    const offset = (side < 0 ? -1 : 1) * Math.hypot(dx, dy);
    return { t, offset, onRoad: Math.abs(offset) <= sample.width / 2, sample };
  }

  /** Road height including ramp hazards. */
  groundHeight(t: number, offset: number): number {
    const n = this.samples.length, f = wrap01(t) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const a = this.samples[i]!.h, b = this.samples[(i + 1) % n]!.h;
    let ramp = 0;
    for (const z of this.def.hazards) {
      if (z.kind !== 'ramp' || Math.abs(offset - z.offset) > z.radius) continue;
      const along = wrapDelta(t - z.t) * this.length + z.radius;
      if (along >= 0 && along <= 2 * z.radius) ramp = Math.max(ramp, rampRise(z.radius, along));
    }
    return a + (b - a) * (f - i) + ramp;
  }

  /** Two-wide grid behind the start line. */
  startPose(slot: number): { x: number; y: number; h: number; heading: number } {
    const row = Math.floor(slot / 2), right = slot % 2;
    const s = this.at(1 - (5 + row * 8 + right * 3) / this.length);
    const o = (right ? -1 : 1) * Math.min(3, s.width / 4);
    return { x: s.x - Math.sin(s.heading) * o, y: s.y + Math.cos(s.heading) * o, h: s.h, heading: s.heading };
  }
}

/** Height of a ramp surface `along` metres (0..2*radius) after its leading edge. */
export function rampRise(radius: number, along: number): number {
  return along * Math.min(RAMP_SLOPE, RAMP_MAX_HEIGHT / (2 * radius));
}

const extra = new Map<string, TrackDef>();
const cache = new Map<string, TrackGeometry>();

/** Make a track that is not part of the content available to the simulation (tests, tools). */
export function registerTrack(def: TrackDef): void { extra.set(def.id, def); cache.delete(def.id); }
export function findTrack(id: string): TrackDef { return extra.get(id) ?? getTrack(id); }
export function getGeometry(trackId: string): TrackGeometry {
  let g = cache.get(trackId);
  if (!g) cache.set(trackId, g = new TrackGeometry(findTrack(trackId)));
  return g;
}
