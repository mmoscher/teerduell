import * as THREE from 'three';
import type { Loadout } from '../../shared/types';
import { clamp, lerp } from '../logic';
import { coarseShadow, BRAKE, GeoBuilder, LAMP, mergeGeos, PAINT, type V3, withShadow } from './builder';
import { gearGeometry, mountsOf, type Mounts } from './gear';
import { carMaterial, solidMaterial, type PaintUniforms } from './materials';
import { nameTexture, softBox, softDot } from './textures';

interface Body { parts: THREE.BufferGeometry; /** simple version for the shadow map */ coarse: THREE.BufferGeometry; shown: THREE.BufferGeometry[]; wheels: Wheel[]; rim: Rim; exhausts: V3[]; lamps: V3[]; tails: V3[]; glow?: number; mounts: Mounts; dented: THREE.BufferGeometry[] }
interface Wheel { x: number; z: number; r: number; w: number; front: boolean }
interface Rim { spokes: number; color: number; wide?: boolean }
interface Parts { p: GeoBuilder; t: GeoBuilder; l: GeoBuilder; b: GeoBuilder; lamps: V3[]; tails: V3[] }
type Info = { wheels: Wheel[]; exhausts: V3[]; rim: Rim; glow?: number };
/** Station of a hull: [x, half width, sill, shoulder, crown]. */
type Key = [x: number, w: number, sill: number, shoulder: number, crown: number];

const GLASS = 0x0c131c, BLACK = 0x15171b, STEEL = 0xc9ced4, IVORY = 0xf7f3e8;
const glass = (b: GeoBuilder) => b.color(GLASS).gloss(0.04), black = (b: GeoBuilder) => b.color(BLACK).gloss(0.45), chrome = (b: GeoBuilder) => b.color(STEEL).gloss(0.18, true);

/** Smooth curve through the stations without overshooting. */
function station(keys: readonly Key[], x: number): Key {
  let i = 0; while (i < keys.length - 2 && x > keys[i + 1]![0]) i++;
  const a = keys[i]!, b = keys[i + 1]!, h = b[0] - a[0], t = clamp((x - a[0]) / h, 0, 1), o = keys[i - 1], n = keys[i + 2];
  const at = (k: 1 | 2 | 3 | 4) => {
    const d = (b[k] - a[k]) / h, slope = (e: number) => (e * d <= 0 ? 0 : 2 * e * d / (e + d));
    const m0 = o ? slope((a[k] - o[k]) / (a[0] - o[0])) : d, m1 = n ? slope((n[k] - b[k]) / (n[0] - b[0])) : d, t2 = t * t, t3 = t2 * t;
    return a[k] * (2 * t3 - 3 * t2 + 1) + m0 * h * (t3 - 2 * t2 + t) + b[k] * (3 * t2 - 2 * t3) + m1 * h * (t3 - t2);
  };
  return [x, at(1), at(2), at(3), at(4)];
}
type Deck = (x: number, z: number) => number;
/** Bodywork as one curved skin with open wheel arches and flared wings. Returns the height of the upper side. */
function hull(b: GeoBuilder, keys: readonly Key[], ws: readonly Wheel[], flare = 0.05, gap = 0.075): Deck {
  const x0 = keys[0]![0], x1 = keys[keys.length - 1]![0], xs = [x0, x0 + 0.03, x0 + 0.1, x1 - 0.1, x1 - 0.03, x1];
  const arches = ws.filter((w) => w.z > 0).map((w) => ({ x: w.x, y: w.r, R: w.r + gap }));
  for (const a of arches) for (const k of [-1.001, -0.97, -0.8, -0.45, 0, 0.45, 0.8, 0.97, 1.001]) xs.push(a.x + a.R * k);
  for (let x = x0 + 0.28; x < x1 - 0.2; x += 0.28) if (arches.every((a) => Math.abs(x - a.x) > a.R + 0.08)) xs.push(x);
  xs.sort((a, c) => a - c);
  const crownAt = (s: Key, u: number) => s[3] + (s[4] - s[3]) * (1 - u ** 2.6); // u = share of the half width
  const rows = xs.filter((x, i) => x >= x0 && x <= x1 && (i === 0 || x - xs[i - 1]! > 0.002)).map((x): V3[] => {
    const s = station(keys, x), d = Math.min(x - x0, x1 - x), cut = d < 0.005 ? 0.075 : d < 0.05 ? 0.026 : 0;
    let sill = s[2], bump = 0;
    for (const a of arches) {
      const u = Math.abs(x - a.x) / a.R;
      if (u < 1) sill = Math.max(sill, a.y + Math.sqrt(1 - u * u) * a.R);
      bump = Math.max(bump, flare * clamp(1.75 - u, 0, 0.75) / 0.75);
    }
    const w = s[1] - cut, yb = Math.min(sill, s[3] - 0.07) + cut, ys = s[3] - cut * 0.6, h = ys - yb;
    const half: [number, number][] = [[w - 0.05 + bump, yb], [w + bump, yb + Math.min(0.05, h * 0.2)], [w + bump * 0.75, yb + h * 0.5], [w * 0.99 + bump * 0.3, ys - Math.min(0.09, h * 0.3)], [w * 0.955, ys], [w * 0.86, crownAt(s, 0.86) - cut], [w * 0.62, crownAt(s, 0.62) - cut], [w * 0.32, crownAt(s, 0.32) - cut], [0, s[4] - cut]];
    return [...half.map(([z, y]): V3 => [x, y, -z]), ...half.slice(0, -1).reverse().map(([z, y]): V3 => [x, y, z])];
  });
  b.grid(rows);
  // Closed ends
  for (const [row, front] of [[rows[0]!, false], [rows[rows.length - 1]!, true]] as const) for (let i = 0; i < 8; i++) {
    const a = row[i]!, c = row[i + 1]!, d = row[16 - i - 1]!, e = row[16 - i]!;
    if (front) { b.tri(a, c, d); b.tri(a, d, e); } else { b.tri(a, d, c); b.tri(a, e, d); }
  }
  return (x, z) => { const s = station(keys, clamp(x, x0, x1)), u = clamp(Math.abs(z) / s[1], 0, 0.95); return crownAt(s, u); };
}
/** Stripe, panel gap or grille that follows the bodywork. */
function decal(b: GeoBuilder, deck: Deck, x0: number, x1: number, z0: number, z1: number, lift = 0.008): void {
  const n = Math.max(1, Math.ceil((x1 - x0) / 0.22)), m = Math.max(1, Math.ceil((z1 - z0) / 0.25)), P = (i: number, k: number): V3 => { const x = lerp(x0, x1, i / n), z = lerp(z0, z1, k / m); return [x, deck(x, z) + lift, z]; };
  for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) b.quad(P(i, k), P(i, k + 1), P(i + 1, k + 1), P(i + 1, k));
}
/** Cabin with a painted roof and pillars around dark glass. x: rear base, rear roof, front roof, front base. */
function cabin(o: Parts, base: number, top: number, x: [number, number, number, number], wb: number, wt: number, opt: { roof?: GeoBuilder; pillars?: boolean; round?: number } = {}): void {
  const [r0, r1, f1, f0] = x, roof = opt.roof ?? o.p, round = opt.round ?? 0.045, mid = (r1 + f1) / 2 - 0.06, g = glass(new GeoBuilder());
  type S = [x: number, k: number, kind: 'R' | 'P' | 'W' | 'F'];
  const st: S[] = [[r0, 0, 'R'], [lerp(r0, r1, 0.3), 0.38, 'R'], [lerp(r0, r1, 0.65), 0.75, 'R'], [r1, 1, 'P'], [r1 + 0.1, 1, 'W'], [mid - 0.05, 1, 'P'], [mid + 0.05, 1, 'W'], [f1 - 0.06, 1, 'P'], [f1, 1, 'F'], [lerp(f1, f0, 0.35), 0.72, 'F'], [lerp(f1, f0, 0.7), 0.36, 'F'], [f0, 0, 'F']];
  const rows = st.map(([px, k]): V3[] => {
    const nose = clamp((px - f1) / (f0 - f1), 0, 1), wide = wb * (1 - nose * 0.07), e = lerp(wide, wt, k), y = lerp(base, top, k), c = round * k;
    const half: [number, number][] = [[wide, base], [lerp(wide, e, 0.5), lerp(base, y, 0.5)], [e, y - 0.05 * k], [e * 0.9, y], [e * 0.5, y + c * 0.8], [0, y + c]];
    return [...half.map(([z, h]): V3 => [px, h, -z]), ...half.slice(0, -1).reverse().map(([z, h]): V3 => [px, h, z])];
  });
  g.grid(rows, (r, c) => {
    const kind = st[r]![2], side = Math.min(c, 9 - c);
    if (kind === 'F') return side === 2 && opt.pillars !== false ? o.p : g;
    if (kind === 'R') return side === 2 || side < 2 ? (opt.pillars === false ? g : o.p) : g;
    if (side < 2) return kind === 'P' && opt.pillars !== false ? o.p : g;
    return roof;
  });
  o.t.add(g, new THREE.Matrix4());
}
const lamps = (o: Parts, x: number, y: number, z: number, h: number, w: number, c = 0xfff4d8) => { o.lamps.push([x, y, z]); for (const s of [1, -1]) { black(o.t).bevel(0.02).box(x - 0.03, y, s * z, 0.12, h + 0.07, w + 0.07); o.l.color(c).part(LAMP).bevel(0.03).box(x, y, s * z, 0.12, h, w); } o.t.bevel(0); o.l.bevel(0); };
const round = (o: Parts, x: number, y: number, z: number, r: number) => { o.lamps.push([x, y, z]); for (const s of [1, -1]) { chrome(o.t).lathe(x, y, s * z, [[r * 1.12, -0.14], [r * 1.22, -0.02], [r * 1.14, 0.03], [r * 0.95, 0.02]], 'x', 14); o.l.color(0xfff4d8).part(LAMP).lathe(x, y, s * z, [[r * 0.98, 0], [r * 0.7, 0.05], [0, 0.07]], 'x', 14); } };
const tail = (o: Parts, x: number, y: number, z: number, h: number, w: number) => { o.tails.push([x, y, z]); for (const s of [1, -1]) o.b.color(0xffffff).part(BRAKE).bevel(0.025).box(x, y, s * z, 0.1, h, w); };
const plate = (o: Parts, x: number, y: number, w = 0.6) => o.t.color(0xf3efe2).gloss(0.4).box(x, y, 0, 0.05, 0.15, w);
const mirrors = (o: Parts, x: number, y: number, z: number) => { for (const s of [1, -1]) { black(o.t).box(x, y - 0.03, s * (z - 0.02), 0.06, 0.05, 0.16); o.p.color(0xffffff).part(PAINT).bevel(0.035).box(x - 0.02, y + 0.03, s * (z + 0.1), 0.13, 0.13, 0.2); } };
const pipe = (o: Parts, x: number, y: number, z: number, r = 0.065) => { chrome(o.t).lathe(x, y, z, [[r * 0.8, 0.02], [r, -0.02], [r, 0.3]], 'x', 10); o.t.color(0x08080a).lathe(x, y, z, [[0, 0.03], [r * 0.85, 0.031]], 'x', 8); };
const wheels = (fx: number, rx: number, z: number, r: number, w = 0.34, rr = r, rw = w): Wheel[] => [
  { x: fx, z: -z, r, w, front: true }, { x: fx, z, r, w, front: true }, { x: rx, z: -z, r: rr, w: rw, front: false }, { x: rx, z, r: rr, w: rw, front: false }];
/** Dark floor and wheel housings, so that nothing shines through the arches. */
const chassis = (o: Parts, ws: Wheel[], x0: number, x1: number, half: number) => {
  o.t.color(0x0b0c0e).box((x0 + x1) / 2, 0.27, 0, x1 - x0, 0.12, half * 1.8);
  for (const w of ws) if (w.z > 0) o.t.color(0x0b0c0e).tube(w.x, w.r, 0, w.r + 0.06, (w.z - w.w / 2) * 2 + 0.04, 'z', 14);
};
/** Dark sill, door gaps and handles along the flanks. */
const flanks = (o: Parts, w: number, x0: number, x1: number, y0: number, y1: number, door: number) => {
  for (const s of [1, -1]) { black(o.t).bevel(0.03).box((x0 + x1) / 2, y0, s * (w - 0.02), x1 - x0, 0.12, 0.12); o.t.bevel(0); o.t.color(0x0b0c0e).box(door, (y0 + y1) / 2 + 0.03, s * (w - 0.004), 0.016, y1 - y0 - 0.1, 0.02); chrome(o.t).box(door + 0.16, y1 - 0.12, s * (w + 0.01), 0.16, 0.03, 0.03); }
};

const BODIES: Record<string, (o: Parts) => Info> = {
  // Round bubble car with a spinning-top band
  brummkreisel(o) {
    const ws = wheels(1.02, -1.02, 0.8, 0.34, 0.27);
    hull(o.p, [[-1.62, 0.52, 0.36, 0.7, 0.8], [-1.4, 0.8, 0.27, 0.86, 1], [-0.7, 0.95, 0.22, 0.94, 1.1], [0.5, 0.95, 0.22, 0.92, 1.08], [1.15, 0.86, 0.25, 0.84, 0.98], [1.45, 0.72, 0.29, 0.74, 0.84], [1.64, 0.5, 0.36, 0.64, 0.7]], ws, 0.07);
    cabin(o, 0.98, 1.56, [-1.28, -0.75, 0.3, 0.92], 0.78, 0.58, { round: 0.13 });
    for (const s of [1, -1]) o.t.color(IVORY).gloss(0.2).bevel(0.03).box(0, 0.7, s * 0.935, 1.1, 0.13, 0.07);
    o.t.bevel(0); chrome(o.t).lathe(-0.2, 1.68, 0, [[0.17, 0], [0.16, 0.05], [0.06, 0.09], [0.045, 0.24], [0.09, 0.28], [0.06, 0.34], [0, 0.36]], 'y', 14);
    round(o, 1.42, 0.76, 0.47, 0.2); tail(o, -1.52, 0.66, 0.4, 0.17, 0.17);
    chrome(o.t).bevel(0.05).box(1.6, 0.4, 0, 0.14, 0.13, 1.2).box(-1.6, 0.4, 0, 0.14, 0.13, 1.2).bevel(0); plate(o, -1.66, 0.55, 0.45); mirrors(o, 0.62, 1.06, 0.82);
    chassis(o, ws, -1.45, 1.45, 0.88); flanks(o, 0.95, -0.6, 0.6, 0.27, 0.98, 0.42); pipe(o, -1.72, 0.3, 0.3);
    return { wheels: ws, exhausts: [[-1.72, 0.3, 0.3]], rim: { spokes: 0, color: 0xf2efe6 } };
  },
  // Tall rally hatchback with lamp bar and roof box
  feldhase(o) {
    const ws = wheels(1.3, -1.25, 0.9, 0.45, 0.34);
    const deck = hull(o.p, [[-1.98, 0.88, 0.52, 1.02, 1.1], [-1.7, 0.97, 0.44, 1.1, 1.18], [0.6, 0.99, 0.42, 1.06, 1.2], [1.5, 0.96, 0.44, 0.94, 1.08], [1.98, 0.86, 0.5, 0.82, 0.92]], ws, 0.09);
    cabin(o, 1.12, 1.74, [-1.86, -1.58, 0.3, 0.92], 0.88, 0.75, { round: 0.03 });
    // Plastic wings, bumpers and roof load
    o.t.color(0x26282d).gloss(0.75).bevel(0.05).box(1.96, 0.55, 0, 0.26, 0.28, 1.72).box(-1.97, 0.56, 0, 0.24, 0.26, 1.72);
    chrome(o.t).bevel(0.03).box(2.08, 0.62, 0, 0.06, 0.1, 1.1).bevel(0.05); o.t.color(0xe08a26).gloss(0.4).box(-0.85, 1.98, 0, 0.95, 0.24, 1.02); o.t.color(0x26282d).gloss(0.6).bevel(0).box(-0.65, 1.8, 0.52, 1.7, 0.06, 0.06).box(-0.65, 1.8, -0.52, 1.7, 0.06, 0.06).box(0.25, 1.83, 0, 0.07, 0.07, 1.3).box(0.02, 1.85, 0, 0.05, 0.05, 1.1).box(-1.4, 1.85, 0, 0.05, 0.05, 1.1);
    for (const z of [-0.51, -0.17, 0.17, 0.51]) { black(o.t).lathe(0.3, 1.96, z, [[0, -0.1], [0.1, -0.09], [0.145, 0.02], [0.14, 0.05]], 'x', 12); o.l.color(0xfff4d8).part(LAMP).lathe(0.3, 1.96, z, [[0.135, 0.045], [0.09, 0.07], [0, 0.08]], 'x', 12); }
    black(o.t).lathe(-2.02, 1.02, 0.12, [[0, -0.22], [0.2, -0.22], [0.3, -0.24], [0.37, -0.17], [0.37, -0.06], [0.3, 0.02]], 'x', 18); chrome(o.t).lathe(-2.02, 1.02, 0.12, [[0, -0.26], [0.17, -0.25], [0.19, -0.2]], 'x', 12);
    for (const s of [1, -1]) { o.t.color(0xd83a2a).gloss(0.6).box(-1.78, 0.32, s * 0.92, 0.05, 0.36, 0.34); black(o.t); decal(o.t, deck, 1.05, 1.5, s > 0 ? 0.3 : -0.52, s > 0 ? 0.52 : -0.3); }
    o.t.color(IVORY).gloss(0.3); decal(o.t, deck, 0.98, 1.92, -0.13, 0.13); lamps(o, 1.96, 0.8, 0.64, 0.17, 0.3); tail(o, -1.97, 0.96, 0.8, 0.34, 0.13); mirrors(o, 0.66, 1.24, 0.9);
    chassis(o, ws, -1.85, 1.85, 0.94); flanks(o, 0.99, -0.72, 0.76, 0.46, 1.1, 0.46); pipe(o, -2.12, 0.38, -0.55);
    return { wheels: ws, exhausts: [[-2.1, 0.36, -0.55]], rim: { spokes: 6, color: 0xd8a63c, wide: true } };
  },
  // Classic fastback coupé with twin stripes
  morgenrot(o) {
    const ws = wheels(1.3, -1.25, 0.87, 0.38, 0.33);
    const deck = hull(o.p, [[-2.08, 0.8, 0.38, 0.8, 0.88], [-1.75, 0.94, 0.28, 0.9, 0.98], [-1.2, 0.98, 0.24, 0.9, 0.99], [-0.3, 0.94, 0.22, 0.84, 0.94], [0.9, 0.96, 0.22, 0.8, 0.93], [1.7, 0.92, 0.25, 0.72, 0.83], [2.14, 0.76, 0.33, 0.6, 0.66]], ws, 0.07);
    cabin(o, 0.9, 1.31, [-1.86, -0.5, 0.22, 0.98], 0.8, 0.62, { round: 0.06 });
    o.t.color(IVORY).gloss(0.2);
    for (const z of [-0.29, 0.11]) { decal(o.t, deck, 1, 2.1, z, z + 0.18); o.t.quad([-0.48, 1.365, z], [-0.48, 1.365, z + 0.18], [0.18, 1.365, z + 0.18], [0.18, 1.365, z]); decal(o.t, deck, -2.04, -1.84, z, z + 0.18); }
    o.p.color(0xffffff).part(PAINT).bevel(0.05).box(1.42, 0.87, 0, 0.55, 0.12, 0.5).bevel(0.04).box(-1.98, 1.02, 0, 0.26, 0.1, 1.62); black(o.t).box(1.7, 0.87, 0, 0.03, 0.07, 0.4);
    o.t.color(0x0b0c0e).gloss(0.4).bevel(0.04).box(2.1, 0.5, 0, 0.1, 0.2, 1.05); chrome(o.t).bevel(0.05).box(2.13, 0.37, 0, 0.14, 0.09, 1.44).box(-2.08, 0.43, 0, 0.14, 0.1, 1.6).bevel(0.02).box(2.15, 0.5, 0, 0.03, 0.03, 1).bevel(0);
    round(o, 2.0, 0.58, 0.62, 0.135); tail(o, -2.07, 0.72, 0.56, 0.13, 0.4); plate(o, -2.13, 0.57); mirrors(o, 0.62, 0.98, 0.84);
    for (const s of [1, -1]) for (let i = 0; i < 3; i++) o.t.color(0x0b0c0e).box(-0.78 - i * 0.12, 0.84, s * 0.955, 0.05, 0.1, 0.03);
    chassis(o, ws, -1.95, 1.95, 0.9); flanks(o, 0.955, -0.78, 0.82, 0.26, 0.86, 0.58); for (const z of [0.45, -0.45]) pipe(o, -2.18, 0.32, z);
    return { wheels: ws, exhausts: [[-2.15, 0.3, 0.45], [-2.15, 0.3, -0.45]], rim: { spokes: 5, color: 0xd6dade } };
  },
  // Flat wedge with a butterfly-shaped rear wing
  querfalter(o) {
    const ws = wheels(1.35, -1.3, 0.92, 0.36, 0.34, 0.41, 0.42);
    const deck = hull(o.p, [[-2.04, 0.94, 0.42, 0.86, 0.92], [-1.4, 1.01, 0.26, 0.9, 0.96], [-0.5, 0.9, 0.19, 0.8, 0.88], [0.4, 0.92, 0.18, 0.72, 0.84], [1.2, 0.97, 0.19, 0.66, 0.72], [1.8, 0.94, 0.2, 0.48, 0.55], [2.24, 0.78, 0.2, 0.33, 0.37]], ws, 0.05);
    cabin(o, 0.8, 1.17, [-1.45, -0.55, 0.12, 1.12], 0.75, 0.56, { round: 0.05, roof: black(new GeoBuilder()) });
    // Butterfly wing in two blades with a slot, on swan-neck stays
    for (const s of [1, -1]) {
      const wing = (x0: number, x1: number, lift: number, tip: number): V3[][] => [0, 0.35, 0.75, 1].map((k): V3[] => { const z = s * k * 1.14, y = 1.44 + lift + k * k * 0.3, in0 = lerp(x0, x0 - tip, k), in1 = lerp(x1, x1 + tip * 0.3, k); return [[in0, y, z], [in0 + (in1 - in0) * 0.5, y + 0.05, z], [in1, y, z], [in0 + (in1 - in0) * 0.5, y - 0.02, z], [in0, y, z]]; });
      for (const [a, c, lift, tip] of [[-2.14, -1.72, 0, 0.18], [-2.42, -2.2, 0.09, 0.2]] as const) { const rows = wing(a, c, lift, tip); o.p.color(0xffffff).part(PAINT).grid(s > 0 ? rows : rows.reverse()); }
      o.t.color(IVORY).gloss(0.3).bevel(0.02).box(-2.05, 1.72, s * 1.15, 0.92, 0.34, 0.045); black(o.t).bevel(0.02).box(-1.86, 1.2, s * 0.45, 0.3, 0.56, 0.05);
      o.t.color(0x0b0c0e).bevel(0).box(-0.82, 0.62, s * 0.93, 0.5, 0.26, 0.1); o.p.color(0xffffff).part(PAINT).bevel(0.04).box(-0.8, 0.8, s * 0.95, 0.62, 0.08, 0.12);
    }
    black(o.t).bevel(0.02).box(2.14, 0.17, 0, 0.42, 0.05, 1.86).box(-2.02, 0.32, 0, 0.26, 0.18, 1.5); for (let i = -2; i <= 2; i++) o.t.box(-2.16, 0.27, i * 0.28, 0.2, 0.18, 0.03);
    o.t.bevel(0).color(IVORY).gloss(0.2); decal(o.t, deck, 1.14, 2.1, 0.12, 0.3); black(o.t); decal(o.t, deck, 1.2, 1.62, -0.62, -0.32); decal(o.t, deck, 1.2, 1.62, 0.36, 0.62); for (let i = 0; i < 4; i++) decal(o.t, deck, -1.98 + i * 0.12, -1.93 + i * 0.12, -0.5, 0.5, 0.012);
    lamps(o, 1.98, 0.45, 0.64, 0.07, 0.36); o.tails.push([-2.05, 0.76, 0.6]); o.b.color(0xffffff).part(BRAKE).bevel(0.02).box(-2.05, 0.74, 0, 0.08, 0.07, 1.6); mirrors(o, 0.7, 0.9, 0.78);
    chassis(o, ws, -1.9, 2, 0.92); flanks(o, 0.93, -0.75, 0.88, 0.21, 0.76, 0.5); for (const z of [0.17, -0.17]) pipe(o, -2.2, 0.4, z, 0.08);
    return { wheels: ws, exhausts: [[-2.15, 0.38, 0.2], [-2.15, 0.38, -0.2]], rim: { spokes: 7, color: 0xf4f1ea } };
  },
  // Streamlined boat-tail with a keel fin
  kielwasser(o) {
    const ws = wheels(1.35, -1.15, 0.88, 0.38, 0.32);
    const deck = hull(o.p, [[-2.4, 0.2, 0.48, 0.64, 0.7], [-2, 0.56, 0.38, 0.78, 0.88], [-1.4, 0.88, 0.26, 0.86, 0.98], [-0.5, 0.97, 0.22, 0.86, 0.96], [0.9, 0.96, 0.22, 0.8, 0.94], [1.7, 0.86, 0.24, 0.68, 0.82], [2.05, 0.66, 0.29, 0.56, 0.67], [2.26, 0.42, 0.36, 0.48, 0.53]], ws, 0.06);
    cabin(o, 0.88, 1.29, [-1.86, -0.5, 0.3, 1.06], 0.74, 0.54, { round: 0.08 });
    // Keel fin from the roof to the tail
    const fin: V3[][] = [[-0.55, 1.34, 1.36], [-1.2, 1.16, 1.42], [-1.8, 0.94, 1.5], [-2.3, 0.7, 1.52], [-2.52, 0.78, 1.46]].map(([x, a, c]): V3[] => [[x!, a!, -0.05], [x!, c!, -0.018], [x!, c!, 0.018], [x!, a!, 0.05]]);
    o.p.color(0xffffff).part(PAINT).grid(fin.reverse());
    o.t.color(IVORY).gloss(0.25); decal(o.t, deck, 1.08, 2.2, -0.16, 0.16);
    for (const s of [1, -1]) { o.t.color(IVORY).gloss(0.2).bevel(0.02).box(0.08, 0.56, s * 0.955, 1.5, 0.1, 0.05); chrome(o.t).bevel(0.03).box(2.08, 0.45, s * 0.3, 0.3, 0.04, 0.3); }
    o.t.bevel(0); round(o, 1.95, 0.64, 0.5, 0.11); tail(o, -2.02, 0.7, 0.42, 0.13, 0.13); mirrors(o, 0.7, 0.98, 0.78);
    chassis(o, ws, -1.8, 1.9, 0.9); flanks(o, 0.965, -0.66, 0.86, 0.25, 0.88, 0.6); pipe(o, -2.42, 0.5, 0, 0.09);
    return { wheels: ws, exhausts: [[-2.4, 0.5, 0]], rim: { spokes: 0, color: 0xdfe3e6 } };
  },
  // Heavy pick-up with a beard-like ram
  rammbart(o) {
    const ws = wheels(1.4, -1.35, 0.98, 0.5, 0.42);
    const deck = hull(o.p, [[-2.22, 1, 0.55, 1.12, 1.15], [-1.9, 1.04, 0.48, 1.18, 1.2], [-0.4, 1.04, 0.46, 1.18, 1.2], [0.9, 1.04, 0.46, 1.14, 1.25], [1.8, 1, 0.48, 1.06, 1.18], [2.1, 0.92, 0.55, 0.96, 1.04]], ws, 0.1);
    cabin(o, 1.18, 1.84, [-0.52, -0.36, 0.5, 0.9], 0.92, 0.8, { round: 0.03 });
    // Load bed with logs
    o.t.color(0x101113).box(-1.3, 1.215, 0, 1.55, 0.02, 1.6);
    o.p.color(0xffffff).part(PAINT).bevel(0.045).box(-1.32, 1.27, 0.95, 1.72, 0.2, 0.16).box(-1.32, 1.27, -0.95, 1.72, 0.2, 0.16).box(-2.14, 1.27, 0, 0.14, 0.2, 1.9);
    for (const [y, z] of [[1.42, 0.4], [1.42, -0.06], [1.42, -0.5], [1.78, 0.18], [1.78, -0.28]] as const) { o.t.color(0x6b4526).lathe(-1.32, y, z, [[0.21, -0.68], [0.22, 0.68]], 'x', 9); o.t.color(0xd9ac6c).lathe(-1.32, y, z, [[0, -0.69], [0.2, -0.68]], 'x', 9).lathe(-1.32, y, z, [[0.2, 0.68], [0, 0.69]], 'x', 9); }
    black(o.t).box(-1.75, 1.66, 0, 0.05, 0.04, 1.75).box(-0.9, 1.7, 0, 0.05, 0.04, 1.75);
    // Ram bars, longer towards the middle
    for (let i = -3; i <= 3; i++) { const h = 0.62 + (3 - Math.abs(i)) * 0.09; chrome(o.t).bevel(0.035).box(2.28, 0.92 - h / 2, i * 0.27, 0.15, h, 0.12); }
    chrome(o.t).bevel(0.05).box(2.24, 0.95, 0, 0.16, 0.13, 2).bevel(0); black(o.t).bevel(0.04).box(2.08, 0.78, 0, 0.1, 0.34, 1.1).box(-2.24, 0.62, 0, 0.2, 0.2, 1.9).bevel(0);
    decal(o.t, deck, 1.05, 1.7, -0.28, 0.28); o.p.color(0xffffff).part(PAINT).bevel(0.05).box(1.38, 1.27, 0, 0.62, 0.1, 0.44); o.p.bevel(0);
    for (const s of [1, -1]) { chrome(o.t).lathe(-0.5, 1.1, s * 0.86, [[0.075, 0], [0.075, 0.95], [0.1, 1], [0.1, 1.12], [0.07, 1.13]], 'y', 10); for (const z of [0.28, 0.56]) o.l.color(0xffa53a).part(LAMP).bevel(0.02).box(0.42, 1.92, s * z, 0.1, 0.06, 0.12); }
    lamps(o, 2.08, 0.84, 0.76, 0.2, 0.26); tail(o, -2.24, 0.92, 0.9, 0.32, 0.14); mirrors(o, 0.72, 1.4, 0.96);
    chassis(o, ws, -2.1, 2, 1); flanks(o, 1.04, -0.76, 0.8, 0.5, 1.18, -0.36);
    return { wheels: ws, exhausts: [[-0.5, 2.15, 0.86], [-0.5, 2.15, -0.86]], rim: { spokes: 6, color: 0x8b9097, wide: true } };
  },
  // Low four-door with light bars and underglow
  nachtschicht(o) {
    const ws = wheels(1.42, -1.32, 0.9, 0.39, 0.34);
    const deck = hull(o.p, [[-2.18, 0.86, 0.38, 0.88, 0.94], [-1.8, 0.96, 0.26, 0.94, 1.01], [-0.4, 0.97, 0.18, 0.86, 0.95], [1, 0.98, 0.18, 0.8, 0.92], [1.85, 0.94, 0.2, 0.68, 0.76], [2.22, 0.8, 0.27, 0.56, 0.61]], ws, 0.055);
    cabin(o, 0.9, 1.29, [-1.68, -0.85, 0.3, 1.12], 0.83, 0.65, { round: 0.05, roof: glass(new GeoBuilder()) });
    black(o.t).bevel(0.03).box(2.14, 0.33, 0, 0.26, 0.14, 1.72).bevel(0.02).box(2.24, 0.21, 0, 0.3, 0.04, 1.8).box(-2.12, 0.34, 0, 0.18, 0.2, 1.5); o.p.color(0xffffff).part(PAINT).bevel(0.02).box(-2.05, 1.07, 0, 0.3, 0.05, 1.72); for (const s of [1, -1]) black(o.t).box(-2, 1.02, s * 0.6, 0.12, 0.08, 0.04);
    o.t.color(0x2fd8ff).gloss(0.3); decal(o.t, deck, 1.12, 2.16, -0.47, -0.42); decal(o.t, deck, 1.12, 2.16, 0.42, 0.47);
    o.lamps.push([2.14, 0.52, 0.62]); o.l.color(0xd8f4ff).part(LAMP).bevel(0.015).box(2.2, 0.55, 0, 0.08, 0.035, 1.44); for (const s of [1, -1]) o.l.box(2.14, 0.47, s * 0.64, 0.12, 0.08, 0.28);
    o.tails.push([-2.2, 0.8, 0.6]); o.b.color(0xffffff).part(BRAKE).bevel(0.015).box(-2.2, 0.82, 0, 0.06, 0.06, 1.62); mirrors(o, 0.76, 0.98, 0.86);
    chassis(o, ws, -2, 2.05, 0.92); flanks(o, 0.975, -0.82, 0.92, 0.2, 0.88, 0.5); flanks(o, 0.975, -0.82, 0.92, 0.2, 0.88, -0.28); for (const z of [0.5, 0.66, -0.5, -0.66]) pipe(o, -2.28, 0.31, z, 0.06);
    return { wheels: ws, exhausts: [[-2.25, 0.3, 0.55], [-2.25, 0.3, -0.55]], glow: 0x7a5cff, rim: { spokes: 10, color: 0x23252b } };
  },
  // Long-nosed drag machine with an open V8
  donnerkeil(o) {
    const ws = wheels(1.75, -1.3, 0.8, 0.34, 0.2, 0.52, 0.5);
    const deck = hull(o.p, [[-2.14, 0.72, 0.46, 0.94, 1.02], [-1.7, 0.82, 0.34, 1.02, 1.1], [-0.6, 0.8, 0.26, 0.92, 1.02], [0.5, 0.7, 0.26, 0.8, 0.92], [1.6, 0.56, 0.27, 0.68, 0.78], [2.2, 0.44, 0.28, 0.54, 0.62], [2.56, 0.28, 0.3, 0.42, 0.47]], ws.slice(2), 0.12, 0.05);
    cabin(o, 0.98, 1.36, [-1.6, -1.08, -0.45, 0.12], 0.7, 0.54, { round: 0.05 });
    // Engine with blower and scoop
    black(o.t).bevel(0.03).box(0.82, 0.9, 0, 0.86, 0.26, 0.62); chrome(o.t).box(0.82, 1.08, 0.2, 0.74, 0.14, 0.18).box(0.82, 1.08, -0.2, 0.74, 0.14, 0.18).box(0.82, 1.16, 0, 0.56, 0.14, 0.3); o.t.color(0xd83a2a).gloss(0.25).bevel(0.05).box(0.84, 1.32, 0, 0.5, 0.18, 0.46); o.t.color(0x08080a).bevel(0).box(1.095, 1.33, 0, 0.02, 0.1, 0.36);
    for (const s of [1, -1]) { for (let i = 0; i < 4; i++) chrome(o.t).tube(0.52 + i * 0.2, 0.86, s * 0.52, 0.05, 0.34, 'z', 8); chrome(o.t).lathe(0, 0.44, s * 0.84, [[0.06, -1.12], [0.1, -1.1], [0.1, 0.9], [0.05, 0.95]], 'x', 10); o.t.color(0x202226).bevel(0).tube(1.75, 0.34, s * 0.5, 0.04, 0.4, 'z', 6); }
    o.t.color(0xd83a2a).gloss(0.2); decal(o.t, deck, 1.3, 2.5, -0.13, 0.13); decal(o.t, deck, -2.1, -1.65, -0.13, 0.13); o.t.quad([-1.05, 1.415, -0.13], [-1.05, 1.415, 0.13], [-0.48, 1.415, 0.13], [-0.48, 1.415, -0.13]);
    // High wing on stays, wheelie bar with small rollers
    o.p.color(0xffffff).part(PAINT).bevel(0.03).box(-2.18, 1.52, 0, 0.55, 0.06, 1.95).bevel(0); for (const s of [1, -1]) { o.t.color(0xd83a2a).gloss(0.3).bevel(0.02).box(-2.18, 1.52, s * 0.98, 0.66, 0.26, 0.04); black(o.t).bevel(0).box(-2.06, 1.26, s * 0.42, 0.24, 0.5, 0.04); chrome(o.t).box(-2.45, 0.3, s * 0.22, 0.8, 0.05, 0.05); o.t.color(BLACK).tube(-2.84, 0.16, s * 0.22, 0.13, 0.08, 'z', 10); }
    round(o, 2.3, 0.48, 0.3, 0.085); tail(o, -2.13, 0.8, 0.5, 0.15, 0.24);
    chassis(o, ws.slice(2), -2, 2.2, 0.5); for (const z of [0.9, -0.9]) pipe(o, -1.14, 0.44, z * 0.93, 0.1);
    return { wheels: ws, exhausts: [[-1.1, 0.42, 0.9], [-1.1, 0.42, -0.9]], rim: { spokes: 5, color: 0xe2e6ea } };
  },
};
const ORDER = Object.keys(BODIES);
const bodies = new Map<string, Body>();
function getBody(specId: string): Body {
  let b = bodies.get(specId);
  if (b) return b;
  const parts = (): Parts => ({ p: new GeoBuilder().color(0xffffff).part(PAINT), t: new GeoBuilder(), l: new GeoBuilder(), b: new GeoBuilder(), lamps: [], tails: [] }), o = parts();
  const make = BODIES[specId] ?? BODIES[ORDER[[...specId].reduce((a, c) => a + c.charCodeAt(0), 0) % ORDER.length]!]!;
  const info = make(o);
  const paint = o.p.build(0.45), trim = o.t.build(), rest = [o.l.build(), o.b.build()];
  GeoBuilder.quality = 0.4; const simple = parts(); make(simple); GeoBuilder.quality = 1;
  b = { parts: mergeGeos([paint, trim, ...rest]), coarse: mergeGeos([simple.p.build(), simple.t.build()]), shown: [], lamps: o.lamps, tails: o.tails, mounts: mountsOf([paint, trim], info.wheels[0]!.x, info.wheels[2]!.x), dented: [], ...info };
  bodies.set(specId, b);
  return b;
}
/** Copy of a body with dents and scratches. The shift depends only on the place, so neighbouring panels stay closed. */
function dent(from: THREE.BufferGeometry, depth: number): THREE.BufferGeometry {
  const g = from.clone(), p = g.getAttribute('position'), c = g.getAttribute('color'), n = from.getAttribute('normal').clone();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = Math.max(0, Math.sin(x * 2.9 + 0.7) * Math.cos(z * 2.3 + y * 1.7 + 0.4) + 0.45 * Math.sin(y * 5.1 + x * 4.3 + z * 1.9));
    p.setXYZ(i, x - Math.sign(x) * k * depth * Math.min(1, Math.abs(x) / 1.4), y - k * depth * Math.min(1, Math.max(0, y - 0.4)), z - Math.sign(z) * k * depth * 1.1 * Math.min(1, Math.abs(z)));
    const dark = 1 - Math.min(0.62, k * depth * 2.3); c.setXYZ(i, c.getX(i) * dark, c.getY(i) * dark, c.getZ(i) * dark);
  }
  // Creased sheet metal: half the old smooth normals, half the new surface.
  g.computeVertexNormals(); const m = g.getAttribute('normal');
  for (let i = 0; i < m.count; i++) { const x = m.getX(i) * 1.4 + n.getX(i) * 0.6, y = m.getY(i) * 1.4 + n.getY(i) * 0.6, z = m.getZ(i) * 1.4 + n.getZ(i) * 0.6, l = Math.hypot(x, y, z) || 1; m.setXYZ(i, x / l, y / l, z / l); }
  return g;
}
const DENTS = [0, 0.16, 0.27, 0.42];
/** Body for a damage stage: 0 whole, 1 dents, 2 heavy dents, 3 wreck. */
const dentedBody = (b: Body, stage: number): THREE.BufferGeometry => (stage === 0 ? b.parts : b.dented[stage] ??= dent(b.parts, DENTS[stage]!));

const wheelCache = new Map<string, THREE.BufferGeometry>();
function wheelGeo(r: number, w: number, rim: Rim): THREE.BufferGeometry {
  const k = `${r}/${w}/${rim.spokes}/${rim.color}`; let g = wheelCache.get(k);
  if (!g) {
    const h = w / 2, q = rim.wide ? 0.6 : 0.68, b = new GeoBuilder().color(0x17181b).gloss(0.85);
    b.lathe(0, 0, 0, [[r * q, -h + 0.015], [r * 0.88, -h], [r * 0.975, -h + 0.035], [r, -h + 0.08], [r, h - 0.08], [r * 0.975, h - 0.035], [r * 0.88, h], [r * q, h - 0.015]], 'z', 20);
    for (const s of [1, -1]) {
      const side = (p: [number, number][]) => b.lathe(0, 0, 0, s > 0 ? p : p.map(([a, d]): [number, number] => [a, -d]).reverse(), 'z', 18);
      b.color(rim.color).gloss(0.25, true); side([[r * q, h - 0.015], [r * (q - 0.07), h - 0.02], [r * (q - 0.1), h - 0.07]]);
      if (!rim.spokes) { b.color(rim.color).gloss(0.22, true); side([[r * (q - 0.09), h - 0.06], [r * 0.4, h - 0.02], [r * 0.2, h + 0.005], [0, h + 0.015]]); continue; }
      b.color(0x0c0d0f).gloss(0.6); side([[r * (q - 0.09), h - 0.075], [0, h - 0.075]]);
      b.color(rim.color).gloss(0.25, true); side([[r * 0.17, h - 0.07], [r * 0.15, h - 0.01], [0, h]]);
      for (let i = 0; i < rim.spokes; i++) { const a = (i / rim.spokes) * 6.2832, m = r * (q + 0.02) / 2, bar = new GeoBuilder().color(rim.color).gloss(0.25, true).box(m, 0, 0, r * (q - 0.06), r * (rim.wide ? 0.17 : rim.spokes > 6 ? 0.07 : 0.13), 0.035); b.add(bar, new THREE.Matrix4().makeRotationZ(a).setPosition(0, 0, s * (h - 0.045))); }
    }
    wheelCache.set(k, g = withShadow(b.build(), new GeoBuilder().tube(0, 0, 0, r, w, 'z', 10).build()));
  }
  return g;
}
const flameGeo = (() => { const b = new GeoBuilder(); for (const [r, l, c] of [[0.2, 2, 0x1f6fff], [0.14, 1.5, 0x5fd0ff], [0.075, 0.9, 0xffffff]] as const) b.color(c).lathe(0, 0, 0, [[0, -l], [r * 0.45, -l * 0.62], [r, -l * 0.2], [r * 0.75, 0]], 'x', 10); return b.build(); })();
/** Flames that lick out of the bonnet. */
const blazeGeo = (() => { const b = new GeoBuilder(); for (const [x, z, r, h, c] of [[0, 0, 0.34, 1.2, 0xff5a1a], [-0.4, 0.3, 0.24, 0.85, 0xe8413c], [-0.35, -0.3, 0.26, 0.95, 0xe8413c], [0.24, 0.05, 0.22, 0.8, 0xffb52e], [-0.1, 0.36, 0.17, 0.65, 0xffd34a]] as const) b.color(c).lathe(x, 0, z, [[r * 0.6, 0], [r, h * 0.22], [r * 0.55, h * 0.62], [0, h]], 'y', 9); return b.build(); })();
const shadeGeo = new THREE.PlaneGeometry(5.5, 3).rotateX(-Math.PI / 2), glowGeo = new THREE.PlaneGeometry(6.8, 4.4).rotateX(-Math.PI / 2);
const M = new THREE.Matrix4(), E = new THREE.Euler(0, 0, 0, 'XYZ'), Q = new THREE.Quaternion(), V = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);

export interface CarLook { steer: number; braking: boolean; nitro: boolean; speed: number; lateral: number; accel: number; damage: number; lightsOn: boolean; wreck?: boolean; protect?: boolean }
export interface CarOptions { name?: string; ghost?: boolean; shade?: boolean; silhouette?: boolean; gear?: Loadout['gear']; /** clear coat and richer light */ rich?: boolean; shadow?: boolean }

/** One car: body with gear in one mesh, four wheels in another, plus flames, contact shadow and optional name tag. */
export class CarModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly wheels: Wheel[];
  readonly exhausts: V3[];
  /** Places of headlights and brake lights on the left side, for glows. */
  readonly lamps: V3[]; readonly tails: V3[];
  braking = false; nitro = false;
  private readonly mats: THREE.Material[] = [];
  private readonly rims: THREE.InstancedMesh;
  private readonly flames: THREE.Mesh[] = [];
  private readonly paint: PaintUniforms;
  private readonly tag: THREE.Sprite | null = null;
  private readonly shapes: THREE.Mesh[] = [];
  private readonly data: Body;
  private readonly gear: THREE.BufferGeometry | null;
  private readonly own: (THREE.BufferGeometry | undefined)[] = [];
  private readonly blaze: THREE.Mesh;
  private stage = 0; private clock = 0; private turn = 0; private readonly angle = [0, 0, 0, 0];
  private roll = 0; private pitch = 0;

  constructor(specId: string, readonly color: number, o: CarOptions = {}) {
    const b = this.data = getBody(specId), rich = o.rich !== false, cast = !o.ghost && o.shadow !== false;
    this.wheels = b.wheels; this.exhausts = b.exhausts; this.lamps = b.lamps; this.tails = b.tails;
    const fade = o.ghost ? { transparent: true, opacity: 0.38, depthWrite: false } : {};
    const keep = <T extends THREE.Material>(m: T): T => { this.mats.push(m); return m; };
    const { mat, u } = carMaterial(color, rich, fade); keep(mat); this.paint = u;
    this.gear = o.gear ? gearGeometry(o.gear, b.mounts) : null;
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, order = 9) => {
      const k = new THREE.Mesh(g, m); k.renderOrder = order; k.userData.sharedGeometry = true; parent.add(k); return k;
    };
    const main = mesh(this.shape(0), mat, this.body); main.castShadow = cast; main.receiveShadow = cast; coarseShadow(main, 75); this.shapes.push(main);
    if (o.silhouette) {
      // Shows the own car as a flat shape while a bridge or building hides it.
      this.shapes.push(mesh(this.shape(0), keep(new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false, depthFunc: THREE.GreaterDepth, depthWrite: false })), this.body, 8));
    }
    this.root.add(this.body);
    const rubber = keep(solidMaterial(true, { ...fade })), front = b.wheels[0]!, rear = b.wheels[2]!, geo = wheelGeo(rear.r, rear.w, b.rim);
    // Front wheels of another size are the same wheel, scaled.
    this.scales = b.wheels.map((w) => new THREE.Vector3(w.r / rear.r, w.r / rear.r, w.w / rear.w)); void front;
    this.rims = new THREE.InstancedMesh(geo, rubber, 4); this.rims.castShadow = cast; coarseShadow(this.rims, 45); this.rims.renderOrder = 9; this.rims.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 3); this.root.add(this.rims);
    const flame = keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    for (const e of b.exhausts) { const f = mesh(flameGeo, flame, this.body, 12); f.position.set(...e); f.visible = false; this.flames.push(f); }
    this.blaze = mesh(blazeGeo, keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })), this.body, 12); this.blaze.position.set(b.mounts.front[0] + 0.15, b.mounts.front[1] - 0.1, 0); this.blaze.visible = false;
    if (o.shade && !o.ghost) {
      const flat = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -14 };
      mesh(shadeGeo, keep(new THREE.MeshBasicMaterial({ map: softBox(), color: 0x000000, opacity: 0.68, ...flat })), this.root, 7).position.y = 0.05;
      if (b.glow) mesh(glowGeo, keep(new THREE.MeshBasicMaterial({ map: softDot(), color: b.glow, opacity: 0.85, blending: THREE.AdditiveBlending, toneMapped: false, ...flat })), this.root, 7).position.y = 0.06;
    }
    if (o.name) {
      const m = keep(new THREE.SpriteMaterial({ map: nameTexture(o.name, color), depthTest: false, transparent: true, fog: false, toneMapped: false }));
      const s = this.tag = new THREE.Sprite(m); s.scale.set(6.4, 1.4, 1); s.position.y = 3.6; s.renderOrder = 30; this.root.add(s);
    }
    this.placeWheels();
  }
  private readonly scales: THREE.Vector3[];
  /** Body of a damage stage with the gear of this car. */
  private shape(stage: number): THREE.BufferGeometry {
    const g = dentedBody(this.data, stage);
    return this.gear ? this.own[stage] ??= withShadow(mergeGeos([g, this.gear]), this.data.coarse) : this.data.shown[stage] ??= withShadow(g, this.data.coarse);
  }
  setTagScale(k: number): void { if (this.tag) { this.tag.visible = k > 0; this.tag.scale.set(6.4 * k, 1.4 * k, 1); } }

  /** `slope` = nose-up angle of the ground. */
  place(x: number, y: number, h: number, heading: number, slope: number): void {
    this.root.position.set(x, h, -y);
    this.root.rotation.set(0, heading, slope, 'YZX');
  }
  private placeWheels(): void {
    const dead = this.stage === 3;
    this.wheels.forEach((w, i) => {
      const s = Math.sign(w.z);
      Q.setFromEuler(E.set(dead ? s * (0.5 + i * 0.12) : 0, w.front ? this.turn : 0, this.angle[i]!, 'XYZ'));
      this.rims.setMatrixAt(i, M.compose(V.set(w.x, dead ? w.r * 0.8 : w.r, w.z + (dead ? s * 0.18 : 0)), Q, this.scales?.[i] ?? ONE));
    });
    this.rims.instanceMatrix.needsUpdate = true;
  }
  /** 0 whole, 1 dents, 2 heavy dents, 3 wreck. */
  private setStage(stage: number): void {
    if (stage === this.stage) return;
    this.stage = stage; const g = this.shape(stage);
    for (const m of this.shapes) m.geometry = g;
  }
  update(dt: number, l: CarLook): void {
    this.setStage(l.wreck ? 3 : l.damage >= 0.6 ? 2 : l.damage >= 0.3 ? 1 : 0);
    this.clock += dt; this.braking = l.braking && !l.wreck; this.nitro = l.nitro && !l.wreck;
    this.blaze.visible = !!l.wreck || l.damage >= 0.85;
    if (this.blaze.visible) { this.blaze.scale.set(1.35, 1.15 + 0.3 * Math.sin(this.clock * 31) + 0.2 * Math.sin(this.clock * 47), 1.2); this.blaze.rotation.y = this.clock * 5; }
    // Freshly returned cars blink.
    this.body.visible = this.rims.visible = !l.protect || this.clock % 0.24 < 0.16;
    const u = this.paint;
    if (l.wreck) {
      this.body.rotation.set(0.12, 0, -0.07); this.body.position.y = -0.14; for (const f of this.flames) f.visible = false;
      u.uBrake.value.setHex(0x050101); u.uPaint.value.setHex(this.color).multiplyScalar(0.12); u.uWear.value = 1; u.uLamp.value = 0.02; this.placeWheels(); return;
    }
    const k = Math.min(1, dt * 9);
    this.roll += (Math.max(-0.13, Math.min(0.13, l.lateral * 0.011)) - this.roll) * k;
    this.pitch += (Math.max(-0.07, Math.min(0.07, l.accel * 0.004)) - this.pitch) * k;
    this.body.rotation.set(this.roll, 0, this.pitch);
    this.body.position.y = Math.abs(this.roll) * 0.25 + (l.speed > 1 ? Math.random() * 0.012 : 0);
    for (let i = 0; i < 4; i++) this.angle[i]! = (this.angle[i]! - (l.speed / this.wheels[i]!.r) * dt) % 6.283185;
    this.turn += (l.steer * 0.5 - this.turn) * Math.min(1, dt * 14);
    this.placeWheels();
    u.uBrake.value.setHex(l.braking ? 0xff2a18 : l.lightsOn ? 0x8a0c08 : 0x2a0402).multiplyScalar(l.braking ? 1.8 : 1); u.uLamp.value = this.stage >= 2 ? 0.05 : l.lightsOn ? 1.6 : 0.85;
    for (const f of this.flames) { f.visible = l.nitro; if (l.nitro) f.scale.set(0.75 + Math.random() * 0.5, 0.9 + Math.random() * 0.4, 0.9 + Math.random() * 0.4); }
    // Damage dulls and darkens the paint.
    u.uPaint.value.setHex(this.color).multiplyScalar(1 - l.damage * 0.45); u.uWear.value = l.damage * 0.85;
  }
  dispose(): void {
    this.root.removeFromParent();
    (this.tag?.material.map as THREE.Texture | undefined)?.dispose();
    for (const m of this.mats) m.dispose();
    this.rims.dispose(); this.gear?.dispose(); for (const g of this.own) g?.dispose();
  }
}
