/** Ground heights around a track. Guarantees that the terrain never pokes through a road. */
import type { TrackGeometry, TrackSample } from '../../shared/sim/track';
import { clamp, hashString, lerp } from '../logic';
import type { ThemeLook } from './themes';

const CELL = 24;
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Field {
  private readonly grid = new Map<number, number[]>();
  private readonly coarse: TrackSample[];
  private readonly phase: number;
  private readonly slopes: Float32Array;
  readonly cx: number; readonly cy: number;
  readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number;
  /** Direction of open water, unit vector in world x/y. */
  readonly sea: [number, number] | null;

  constructor(readonly geom: TrackGeometry, readonly look: ThemeLook) {
    const S = geom.samples, n = S.length;
    S.forEach((s, i) => {
      const k = this.key(Math.floor(s.x / CELL), Math.floor(s.y / CELL));
      const l = this.grid.get(k); if (l) l.push(i); else this.grid.set(k, [i]);
    });
    this.slopes = Float32Array.from(S, (_, i) => (S[(i + 1) % n]!.h - S[(i + n - 1) % n]!.h) / (2 * geom.length / n));
    this.coarse = S.filter((_, i) => i % 8 === 0);
    this.phase = (hashString(geom.def.id) % 1000) / 10;
    this.minX = Math.min(...S.map((s) => s.x)); this.maxX = Math.max(...S.map((s) => s.x));
    this.minY = Math.min(...S.map((s) => s.y)); this.maxY = Math.max(...S.map((s) => s.y));
    this.cx = (this.minX + this.maxX) / 2; this.cy = (this.minY + this.maxY) / 2;
    // The sea lies "behind" the track as seen by the fixed camera, where it is never hidden.
    this.sea = look.water ? [-Math.SQRT1_2, Math.SQRT1_2] : null;
  }
  private key(i: number, j: number): number { return (i + 500) * 1000 + j + 500; }

  near(x: number, y: number, radius: number, cb: (s: TrackSample, i: number, d: number) => void): void {
    const r = Math.ceil(radius / CELL), ci = Math.floor(x / CELL), cj = Math.floor(y / CELL);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const l = this.grid.get(this.key(i, j)); if (!l) continue;
      for (const k of l) { const s = this.geom.samples[k]!; const d = Math.hypot(x - s.x, y - s.y); if (d <= radius) cb(s, k, d); }
    }
  }
  private side(s: TrackSample, x: number, y: number): number {
    return (y - s.y) * Math.cos(s.heading) - (x - s.x) * Math.sin(s.heading) > 0 ? s.barrierL : s.barrierR;
  }
  /** Metres to the nearest barrier; negative inside the driving corridor, capped at `radius`. */
  clearance(x: number, y: number, radius = 48): number {
    let best = radius;
    this.near(x, y, radius + 20, (s, _i, d) => { best = Math.min(best, d - this.side(s, x, y)); });
    return best;
  }
  noise(x: number, y: number): number {
    const p = this.phase;
    return 0.5 + 0.28 * Math.sin(x * 0.021 + p) * Math.cos(y * 0.019 - p) + 0.16 * Math.sin(x * 0.047 - y * 0.039 + p * 2) + 0.1 * Math.sin(x * 0.11 + p) * Math.sin(y * 0.093);
  }
  /** Distance into open water; > 0 is sea. */
  seaDepth(x: number, y: number): number {
    if (!this.sea) return -1000;
    const [sx, sy] = this.sea;
    let edge = -Infinity;
    // Shoreline = furthest track point in sea direction among those abreast of this point.
    const u = x * sx + y * sy, v = -x * sy + y * sx;
    for (const s of this.coarse) {
      const g = Math.abs(-s.x * sy + s.y * sx - v);
      edge = Math.max(edge, s.x * sx + s.y * sy - Math.max(0, g - 25) * 0.9);
    }
    return u - edge - 34 - 5 * Math.sin(v * 0.045 + this.phase);
  }

  height(x: number, y: number): number {
    let wsum = 0, hsum = 0;
    for (const s of this.coarse) { const w = 1 / ((s.x - x) ** 2 + (s.y - y) ** 2 + 60) ** 1.5; wsum += w; hsum += w * s.h; }
    let far = hsum / wsum;
    let dMin = 60, near = far, cap = Infinity;
    this.near(x, y, 60, (s, i, d) => {
      const along = (x - s.x) * Math.cos(s.heading) + (y - s.y) * Math.sin(s.heading);
      const hp = s.h + this.slopes[i]! * clamp(along, -3, 3);
      const c = d - this.side(s, x, y);
      if (c < dMin) { dMin = c; near = hp; }
      cap = Math.min(cap, hp - 0.45 + Math.max(0, c - 5) * 1.1);
    });
    const L = this.look;
    if (L.hills) far += smooth(4, 60, dMin) * L.hills * (this.noise(x, y) * 1.5 - 0.25);
    const water = this.seaDepth(x, y);
    if (water > -14) far = lerp(far, L.water!.level - 2.5, L.hills ? smooth(-14, 6, water) : water > 0 ? 1 : 0);
    return Math.min(lerp(near - 0.45, far - 0.1, smooth(1, 22, dMin)), cap);
  }
}
