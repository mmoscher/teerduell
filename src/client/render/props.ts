/** Scenery pieces, built once in two levels of detail and cached. Origin = ground centre, y up. */
import * as THREE from 'three';
import { rng } from '../logic';
import { GeoBuilder, withShadow, type V3 } from './builder';

/** Halo around a lamp: place, size in metres, colour. */
export type Halo = [x: number, y: number, z: number, size: number, color: number];
export interface Prop { near: THREE.BufferGeometry; far: THREE.BufferGeometry; glow?: THREE.BufferGeometry; radius: number; height: number; halos: Halo[]; square: boolean }
type Draw = (b: GeoBuilder, g: GeoBuilder, halos: Halo[]) => [radius: number, height: number, square?: boolean];

const IVORY = 0xf4efe2, IRON = 0x3a3e47, STEEL = 0xb4bac1;
const turned = (x: number, y: number, z: number, ry = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(s, s, s));

/** Conifer: tiers of drooping branches whose tips stand out like a star. */
function pine(b: GeoBuilder, dark: number, light: number, snow = false, slim = 1): [number, number] {
  b.color(0x5c4029).cyl(0, -0.6, 0, 0.3, 0.2, 2.4, 7, false);
  const T = b.q < 0.6 ? 3 : 6, n = b.q < 0.6 ? 7 : 16;
  b.vary(0.09);
  for (let t = 0; t < T; t++) {
    const k = t / T, y = 1 + k * 4.6, r = (2.15 - k * 1.65) * slim, h = 1.5 + (1 - k) * 0.7;
    for (let i = 0; i < n; i++) {
      const rad = (j: number) => r * (j % 2 ? 0.72 : 1) * (1 + 0.1 * Math.sin(j * 5.1 + t * 3)), a = (i / n) * 6.2832 + t * 1.3, c = ((i + 1) / n) * 6.2832 + t * 1.3, ra = rad(i % n), rc = rad((i + 1) % n);
      const P = (q: number, w: number, u: number): V3 => [Math.cos(w) * q, y + u, Math.sin(w) * q], drop = (j: number) => (j % 2 ? 0.16 : -0.12);
      const A = P(ra, a, drop(i)), C = P(rc, c, drop(i + 1)), a5 = P(ra * 0.5, a, h * 0.42), c5 = P(rc * 0.5, c, h * 0.42);
      b.color(t % 2 ? light : dark); b.quad(A, a5, c5, C);
      b.color(snow ? 0xf2f7fc : t % 2 ? light : dark, snow ? 1 : 1.12); b.tri(a5, [0, y + h, 0], c5);
      if (snow && i % 2 === 0) b.tri(P(ra * 0.86, a, drop(i) + 0.13), P(ra * 0.5, a - 0.12, h * 0.42 + 0.03), P(ra * 0.5, a + 0.12, h * 0.42 + 0.03));
      if (b.q >= 0.6) b.color(dark, 0.45).tri(C, [0, y + 0.35, 0], A);
    }
  }
  b.vary(0).ao(0, 3.2, 0.6);
  return [1.7 * slim, 7.4];
}
/** Broad-leaved crown made of several lumpy clusters. */
function crown(b: GeoBuilder, list: readonly (readonly [x: number, y: number, z: number, r: number])[], c0: number, c1: number, squash = 0.86): void {
  const low = Math.min(...list.map(([, y, , r]) => y - r)), high = Math.max(...list.map(([, y, , r]) => y + r)), c = new GeoBuilder(b.q).vary(0.1).soft();
  // Tufts of leaves in the lit upper half break up the round outline.
  list.forEach(([x, y, z, r], i) => {
    c.color(i % 2 ? c1 : c0).blob(x, y, z, r, squash, i ? 1 : 2, 0.15, i * 2 + 1); if (b.q < 0.6) return;
    for (let k = 0; k < (i ? 3 : 6); k++) { const a = k * 2.4 + i * 1.7, u = 0.25 + ((k * 7 + i * 3) % 6) / 9, w = Math.sqrt(1 - u * u), q = r * 0.36; c.color(k % 2 ? c1 : c0, 1.14).blob(x + Math.cos(a) * r * w * 0.92, y + u * r * squash * 0.95, z + Math.sin(a) * r * w * 0.92, q, 0.75, 0, 0.1, k + i); }
  });
  b.add(c.ao(low, low + (high - low) * 0.75, 0.5), new THREE.Matrix4());
}
function roof(b: GeoBuilder, g: GeoBuilder, w: number, d: number, y: number, seed: number, night: boolean): void {
  const r = rng(seed * 77 + 5), c = night ? 0x2c3052 : [0x77736c, 0x6b6f76, 0x857c70][seed % 3]!;
  b.bevel(0).color(c).gloss(0.95).box(0, y + 0.02, 0, w, 0.1, d);
  b.bevel(0.06).color(night ? 0x4a5080 : 0xcac4b8);
  for (const s of [1, -1]) b.box(0, y + 0.3, s * (d / 2 - 0.14), w + 0.24, 0.7, 0.34).box(s * (w / 2 - 0.14), y + 0.3, 0, 0.34, 0.7, d - 0.4);
  // Stair hut, cooling units, ducts, tank or solar panels
  b.color(night ? 0x555b8a : 0xb3aa9b).box(-w * 0.24, y + 1.15, -d * 0.24, 2.6, 2.3, 2.2).color(IRON).box(-w * 0.24, y + 2.34, -d * 0.24, 2.9, 0.14, 2.5).color(0x46505c).gloss(0.4).box(-w * 0.24 + 0.4, y + 0.95, -d * 0.24 + 1.11, 0.9, 1.7, 0.06);
  for (let i = 0; i < 2; i++) { const x = w * 0.22, z = -d * 0.26 + i * 2; b.color(0xc3c8cc).gloss(0.45).box(x, y + 0.6, z, 1.9, 1.05, 1.5); b.color(0x24272d).cyl(x, y + 1.13, z, 0.55, 0.55, 0.03, 12); b.color(0x8a9096).bevel(0).box(x, y + 1.17, z, 1.1, 0.02, 0.09).box(x, y + 1.17, z, 0.09, 0.02, 1.1).bevel(0.06); }
  if (seed % 3 === 0) { b.color(0x9aa1a8).gloss(0.4, true).box(0, y + 0.35, d * 0.05, w * 0.5, 0.4, 0.5); b.color(0x7b4b32).gloss(0.8).cyl(w * 0.25, y + 1, d * 0.28, 1.15, 1.15, 1.9, 14).color(0x5d3826).cyl(w * 0.25, y + 2.9, d * 0.28, 1.25, 0.1, 0.8, 14); for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]] as const) b.color(IRON).box(w * 0.25 + x, y + 0.5, d * 0.28 + z, 0.12, 1, 0.12); }
  else if (seed % 3 === 1) for (let i = 0; i < 3; i++) { const z = d * 0.06 + i * 1.35; b.color(0x101d3a).gloss(0.12).quad([-w * 0.38, y + 0.3, z + 0.5], [w * 0.36, y + 0.3, z + 0.5], [w * 0.36, y + 0.85, z - 0.5], [-w * 0.38, y + 0.85, z - 0.5]); b.color(0x8d949c).bevel(0); for (let k = 0; k < 6; k++) b.box(-w * 0.38 + (k / 5) * w * 0.74, y + 0.58, z, 0.05, 0.06, 1.05); b.bevel(0.06); }
  else { b.color(0x5d8f3c).vary(0.15).box(w * 0.08, y + 0.2, d * 0.22, w * 0.6, 0.3, d * 0.32).vary(0); for (let i = 0; i < 4; i++) b.color(i % 2 ? 0x4f8a38 : 0x6fa948).blob(-w * 0.12 + i * 1.35, y + 0.65, d * 0.22 + (r() - 0.5), 0.55 + r() * 0.3, 0.9, 1, 0.1, i); }
  b.color(IRON).bevel(0).cyl(-w * 0.38, y, d * 0.36, 0.07, 0.04, 3.2, 5);
  if (night) g.color(0xff3a4a).cyl(-w * 0.38, y + 3.2, d * 0.36, 0.13, 0.13, 0.22, 6);
}
function tower(b: GeoBuilder, g: GeoBuilder, halos: Halo[], wall: number, glass: number, seed: number, night: boolean, w = 10, h = 16): [number, number, boolean] {
  const r = rng(seed), floors = Math.floor(h / 3), cols = 4, e = w / 2, detail = b.q >= 0.6;
  // Pavement slab, plinth and shaft
  b.bevel(0.08).color(night ? 0x43486c : 0xb9b3a7).box(0, 0.02, 0, w + 3.4, 0.32, w + 3.4);
  b.color(wall, 0.72).box(0, 0.5, 0, w + 0.3, 1, w + 0.3).bevel(0).color(wall).box(0, h / 2, 0, w - 0.1, h, w - 0.1);
  for (let f = 0; f <= floors; f++) b.color(wall, f ? 0.9 : 0.8).box(0, Math.min(h - 0.1, f * 3 + 0.62), 0, w + (f ? 0.14 : 0.24), 0.3, w + (f ? 0.14 : 0.24));
  const side = (s: number, a: number, v: number, o: number): V3 => s === 0 ? [a, v, e + o] : s === 1 ? [-a, v, -e - o] : s === 2 ? [e + o, v, -a] : [-e - o, v, a];
  const face = (k: GeoBuilder, s: number, a0: number, a1: number, v0: number, v1: number, o: number) => k.quad(side(s, a0, v0, o), side(s, a1, v0, o), side(s, a1, v1, o), side(s, a0, v1, o));
  for (let s = 0; s < 4; s++) {
    for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
      const u = -e + (c + 0.5) * (w / cols), hw = w / cols * (f === 0 ? 0.42 : 0.34), y = f * 3 + (f ? 1.05 : 0.95), t = f ? 1.75 : 2;
      const lit = night && r() < 0.5, k = lit ? g : b;
      if (detail) { b.color(night ? 0x23274a : 0xf0ece2, f ? 1 : 0.8); face(b, s, u - hw - 0.12, u + hw + 0.12, y - 0.12, y + t + 0.12, -0.03); }
      k.color(lit ? [0xffc868, 0x7fdcff, 0xff86c8, 0xffe2a8][Math.floor(r() * 4)]! : glass, lit ? 0.5 + r() * 0.45 : 0.9 + r() * 0.2); if (!lit) b.gloss(0.07); face(k, s, u - hw, u + hw, y, y + t, 0.0);
      if (detail && f && f % 2 === 0 && c % 3 === 0 && !night) b.color(0xe8e2d4).box(...side(s, u, y - 0.2, 0.45), s < 2 ? 1.9 : 1, 0.12, s < 2 ? 1 : 1.9).color(IRON).box(...side(s, u, y + 0.3, 0.92), s < 2 ? 1.9 : 0.06, 0.06, s < 2 ? 0.06 : 1.9);
    }
    if (detail && !night) { b.color([0xc8452f, 0x2f6da8, 0x2f8a6c][seed % 3]!).gloss(0.7); const o = (a: number, v: number, q: number) => side(s, a, v, q); b.quad(o(-e * 0.92, 2.6, 1.5), o(e * 0.92, 2.6, 1.5), o(e * 0.92, 3.2, 0), o(-e * 0.92, 3.2, 0)).quad(o(-e * 0.92, 3.19, 0), o(e * 0.92, 3.19, 0), o(e * 0.92, 2.59, 1.5), o(-e * 0.92, 2.59, 1.5)); }
  }
  roof(b, g, w, w, h, seed, night);
  if (night) {
    const n = seed % 2 ? 0xff3fa4 : 0x2fe0ff, m = seed % 2 ? 0x2fe0ff : 0xffb23f;
    for (const s of [-1, 1]) g.color(n).box(s * (e + 0.16), h + 0.34, 0, 0.16, 0.22, w + 0.5).box(0, h + 0.34, s * (e + 0.16), w + 0.5, 0.22, 0.16);
    // Upright signs at two corners
    for (const s of [1, -1]) { b.color(0x15182e).box(s * (e + 0.75), h * 0.55, s * (e - 1.2), 1.1, h * 0.5, 0.5); g.color(m).box(s * (e + 0.75), h * 0.55, s * (e - 1.2) + 0.28, 0.8, h * 0.44, 0.06).box(s * (e + 0.75), h * 0.55, s * (e - 1.2) - 0.28, 0.8, h * 0.44, 0.06); halos.push([s * (e + 0.9), h * 0.55, s * (e - 1.2), 11, m]); }
    halos.push([e, h + 0.4, e, 9, n], [-e, h + 0.4, e, 9, n], [e, h + 0.4, -e, 9, n]);
  }
  return [w * 0.76, h + 2.4, true];
}
function house(b: GeoBuilder, wall: number, tiles: number, snow = false): [number, number, boolean] {
  b.bevel(0.06).color(0x8d877c).box(0, 0, 0, 7.4, 0.9, 6.4).color(wall).bevel(0.03).box(0, 1.9, 0, 7, 3.9, 6);
  const y = 3.7, t = 6.3, x = 4.1, z = 3.75, S = b.q < 0.6 ? 1 : 6;
  for (const s of [1, -1]) for (let i = 0; i < S; i++) {
    // Rows of tiles overlap a little.
    const a = i / S, c = (i + 1) / S, za = s * z * (1 - a), zc = s * z * (1 - c), ya = y + (t - y) * a + 0.09, yc = y + (t - y) * c; b.color(snow ? 0xf4f8fc : tiles, snow ? 1 : 0.94 + (i % 2) * 0.1).gloss(0.8);
    if (s > 0) b.quad([-x, ya, za], [x, ya, za], [x, yc, zc], [-x, yc, zc]).quad([-x, ya - 0.13, za], [x, ya - 0.13, za], [x, ya, za], [-x, ya, za]); else b.quad([x, ya, za], [-x, ya, za], [-x, yc, zc], [x, yc, zc]).quad([x, ya - 0.13, za], [-x, ya - 0.13, za], [-x, ya, za], [x, ya, za]);
  }
  for (const s of [1, -1]) { b.color(wall, 0.94); if (s > 0) b.tri([3.5, y, 3], [3.5, y, -3], [3.5, t - 0.3, 0]); else b.tri([-3.5, y, -3], [-3.5, y, 3], [-3.5, t - 0.3, 0]); }
  b.color(snow ? 0xffffff : tiles, 0.7).tube(0, t + 0.02, 0, 0.14, 8.3, 'x', 6);
  b.color(0x8a5a44).bevel(0.04).box(2, 5.9, -1.2, 0.8, 1.9, 0.8).color(snow ? 0xf4f8fc : 0x55504a).box(2, 6.9, -1.2, 1, 0.16, 1);
  b.color(0x5a3a28).box(0, 1.5, 3.03, 1.2, 2.2, 0.12).color(IVORY).box(-2.2, 2.2, 3.02, 1.5, 1.4, 0.1).box(2.2, 2.2, 3.02, 1.5, 1.4, 0.1).box(3.52, 2.2, 0, 0.1, 1.4, 1.8).box(-3.52, 2.2, 0, 0.1, 1.4, 1.8);
  b.color(0x27404f).gloss(0.08).bevel(0).box(-2.2, 2.2, 3.06, 1.2, 1.1, 0.06).box(2.2, 2.2, 3.06, 1.2, 1.1, 0.06).box(3.56, 2.2, 0, 0.06, 1.1, 1.5).box(-3.56, 2.2, 0, 0.06, 1.1, 1.5);
  b.color(0x9a8a6c).bevel(0.04).box(0, 0.35, 4, 2.4, 0.2, 1.8);
  return [5, 6.8, true];
}
function container(b: GeoBuilder, x: number, y: number, z: number, c: number, yaw = 0): void {
  const k = new GeoBuilder(b.q), hi = b.q >= 0.6;
  k.color(c).gloss(0.6).box(0, 1.3, 0, 6.9, 2.5, 2.5);
  // Corrugated walls and roof between a frame of beams
  if (hi) for (let i = 0; i < 11; i++) { const u = -3.05 + i * 0.61; k.color(c, 0.9).bevel(0).box(u, 1.3, 0, 0.28, 2.1, 2.58).box(u, 2.56, 0, 0.28, 0.06, 2.2); }
  k.color(c, 0.72).bevel(0); for (const s of [1, -1]) { k.box(0, 2.52, s * 1.25, 7, 0.17, 0.14).box(0, 0.1, s * 1.25, 7, 0.2, 0.14).box(s * 3.45, 1.3, 1.25, 0.16, 2.6, 0.16).box(s * 3.45, 1.3, -1.25, 0.16, 2.6, 0.16).box(s * 3.45, 2.52, 0, 0.14, 0.17, 2.5); }
  if (hi) { k.color(0xc9ced4).gloss(0.4, true); for (const q of [-0.8, -0.3, 0.3, 0.8]) k.box(3.5, 1.3, q, 0.05, 2.2, 0.05); k.color(IVORY).gloss(0.6).box(-1.6, 1.75, 1.3, 1.6, 0.5, 0.02).box(1.6, 1.75, -1.3, 1.6, 0.5, 0.02); }
  b.add(k, turned(x, y, z, yaw));
}
/** Boulder: a ball cut by a dozen planes, so it gets flat faces and firm edges. */
function rockAt(b: GeoBuilder, x: number, y: number, z: number, r: number, s: number, seed: number): void {
  const g = new THREE.IcosahedronGeometry(1, b.q < 0.6 ? 1 : 4), p = g.getAttribute('position'), rnd = rng(Math.floor(seed * 91) + 7);
  const cuts = Array.from({ length: 13 }, () => { const u = rnd() * 2 - 0.75, a = rnd() * 6.283, w = Math.sqrt(Math.max(0, 1 - u * u)); return [Math.cos(a) * w, u, Math.sin(a) * w, 0.6 + rnd() * 0.24] as const; });
  const at = (i: number): V3 => { const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i); let k = 1; for (const [a, c, d, h] of cuts) { const q = X * a + Y * c + Z * d; if (q > h) k = Math.min(k, h / q); } k *= r * 1.12; return [x + X * k, y + Y * k * s, z + Z * k]; };
  for (let i = 0; i < p.count; i += 3) b.tri(at(i), at(i + 1), at(i + 2)); g.dispose();
}
const wood = (b: GeoBuilder, k = 1) => b.color(0xa8794a, k).gloss(0.85);

const DRAW: Record<string, Draw> = {
  pine: (b) => pine(b, 0x25582f, 0x3b7c3c),
  pineSlim: (b) => pine(b, 0x2c5f3e, 0x3f7a4a, false, 0.7),
  pineSnow: (b) => pine(b, 0x23503f, 0x31654c, true),
  tree: (b) => {
    b.color(0x6a4a2e).lathe(0, 0, 0, [[0.55, -0.4], [0.32, 0.3], [0.25, 1.6], [0.2, 2.9]], 'y', 8);
    crown(b, [[0, 3.9, 0, 1.75], [1.05, 3.6, 0.5, 1.1], [-0.95, 3.7, -0.6, 1.2], [0.2, 3.5, -1.15, 1.05], [-0.5, 3.6, 1.05, 1.1], [0.35, 5, 0.1, 1.15]], 0x4d8a2e, 0x6cab3d); return [1.9, 6];
  },
  autumn: (b) => { b.color(0x5a4030).lathe(0, 0, 0, [[0.45, -0.4], [0.26, 0.3], [0.2, 2.8]], 'y', 8); crown(b, [[0, 3.8, 0, 1.55], [0.95, 3.5, 0.5, 1], [-0.85, 3.6, -0.5, 1.05], [0.1, 4.8, 0.1, 1]], 0xc77a26, 0xdfa23a); return [1.7, 5.7]; },
  birch: (b) => { b.color(0xe6e2d8).lathe(0, 0, 0, [[0.24, -0.4], [0.17, 0.4], [0.12, 4.4]], 'y', 7); b.color(0x2c2926); for (const [y, a] of [[0.9, 0], [1.6, 2], [2.3, 4], [2.9, 1]] as const) b.box(Math.cos(a) * 0.08, y, Math.sin(a) * 0.08, 0.2, 0.09, 0.2); crown(b, [[0, 4.4, 0, 1.2], [0.45, 3.5, 0.3, 0.9], [-0.45, 3.7, -0.35, 0.85], [0.05, 5.4, 0, 0.8]], 0x86b23c, 0xa6cb52, 1.1); return [1.3, 6.4]; },
  bush: (b) => { crown(b, [[0, 0.4, 0, 0.85], [0.7, 0.3, 0.35, 0.62], [-0.55, 0.3, 0.4, 0.55], [0.1, 0.35, -0.6, 0.6]], 0x4b8230, 0x669f3d, 0.8); return [1.2, 1.2]; },
  hedge: (b) => { b.color(0x3f7431).vary(0.16).bevel(0.18).box(0, 0.6, 0, 4.4, 1.2, 1).bevel(0).vary(0).ao(0, 1.1, 0.5); return [2.2, 1.2, true]; },
  dryBush: (b) => { b.color(0xb08a4a); for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 0.5 + (i % 4) * 0.16, h = 0.7 - (i % 3) * 0.18; b.tri([Math.cos(a + 1.6) * 0.07, 0, Math.sin(a + 1.6) * 0.07], [Math.cos(a) * r, h, Math.sin(a) * r], [-Math.cos(a + 1.6) * 0.07, 0, -Math.sin(a + 1.6) * 0.07]).tri([-Math.cos(a + 1.6) * 0.07, 0, -Math.sin(a + 1.6) * 0.07], [Math.cos(a) * r, h, Math.sin(a) * r], [Math.cos(a + 1.6) * 0.07, 0, Math.sin(a + 1.6) * 0.07]); } return [0.8, 0.8]; },
  rock: (b) => { b.color(0xffffff).vary(0.03); rockAt(b, 0, 0.35, 0, 1.25, 0.78, 6); rockAt(b, 1.15, 0.12, 0.5, 0.6, 0.75, 3); rockAt(b, -0.7, 0.05, 0.95, 0.42, 0.8, 9); b.vary(0).ao(-0.2, 0.9, 0.5); return [1.5, 1.4]; },
  rockSnow: (b) => { b.color(0x7b8795).vary(0.05); rockAt(b, 0, 0.3, 0, 1.25, 0.78, 6); rockAt(b, 1.1, 0.1, 0.5, 0.6, 0.75, 3); b.vary(0).ao(-0.2, 0.9, 0.55).color(0xf4f8fc); rockAt(b, -0.05, 0.62, 0, 1.12, 0.6, 6); rockAt(b, 1.1, 0.26, 0.5, 0.52, 0.65, 3); return [1.5, 1.4]; },
  mesa: (b) => {
    // Layered table mountain with rubble at its foot
    const n = 18, R = [6.2, 5.5, 5.1, 5.2, 4.7, 4.8, 4.3, 4.35, 3.9], Y = [-1.5, 0.6, 1.9, 2.1, 3.3, 3.5, 4.6, 4.8, 5.8], C = [0xb9683a, 0x9d4c2a, 0xc9773f, 0x9d4c2a, 0xcf8147, 0xa9552f, 0xdc9857, 0xc56f3d];
    const P = (k: number, i: number): V3 => { const a = (i / n) * 6.2832, q = R[k]! * (1 + 0.09 * Math.sin(a * 3 + 1) + 0.06 * Math.sin(a * 7 + k * 0.4)); return [Math.cos(a) * q, Y[k]!, Math.sin(a) * q]; };
    for (let k = 0; k < 8; k++) for (let i = 0; i < n; i++) b.color(C[k]!, 0.95 + ((i * 7) % 5) * 0.02).quad(P(k, i), P(k + 1, i), P(k + 1, i + 1), P(k, i + 1));
    for (let i = 0; i < n; i++) b.color(0xe2a866).tri(P(8, i), [0, 5.95, 0], P(8, i + 1));
    b.ao(-0.5, 3, 0.7).color(0xb4683c); for (let i = 0; i < 7; i++) rockAt(b, Math.cos(i * 0.95) * 5.9, 0.1, Math.sin(i * 0.95) * 5.9, 0.5 + (i % 3) * 0.3, 0.8, i); return [6, 6.2];
  },
  arch: (b) => { const N = b.q < 0.6 ? 7 : 16, K = b.q < 0.6 ? 6 : 14, P = (i: number, k: number): V3 => { const a = (i / N) * Math.PI, w = (k / K) * 6.2832, r = (1.5 - 0.6 * Math.sin(a)) * (1 + 0.12 * Math.sin(i * 1.9 + k * 1.3) + 0.07 * Math.sin(k * 2.7)), q = 4.2 + Math.cos(w) * r; return [Math.cos(a) * q, Math.sin(a) * q * 1.1 - 0.5, Math.sin(w) * r * 1.15]; };
    b.vary(0.04); for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { b.color([0xc9773f, 0xa9552f, 0xdc9857][Math.floor(Math.sin((i / N) * Math.PI) * 9) % 3]!); b.quad(P(i, k), P(i, k + 1), P(i + 1, k + 1), P(i + 1, k)); } b.vary(0).ao(-0.5, 2.5, 0.6); return [5.4, 5.6]; },
  cactus: (b) => {
    const rib = (x: number, y: number, z: number, r: number, h: number) => { const n = b.q < 0.6 ? 6 : 14, P = (i: number, u: number, k: number): V3 => { const q = r * k * (i % 2 ? 0.8 : 1), a = (i / n) * 6.2832; return [x + Math.cos(a) * q, y + u, z + Math.sin(a) * q]; }; for (const [u, k, v, m] of [[0, 0.85, h * 0.2, 1], [h * 0.2, 1, h * 0.88, 0.95], [h * 0.88, 0.95, h * 0.98, 0.55], [h * 0.98, 0.55, h, 0.01]] as const) for (let i = 0; i < n; i++) b.color(i % 2 ? 0x3d7a3c : 0x5b9b4d).quad(P(i, u, k), P(i, v, m), P(i + 1, v, m), P(i + 1, u, k)); };
    rib(0, -0.3, 0, 0.42, 4.1); b.color(0x4f8c46).tube(0.65, 1.5, 0, 0.2, 0.9, 'x', 8).tube(-0.55, 1, 0, 0.18, 0.7, 'x', 8); rib(1.15, 1.3, 0, 0.27, 1.7); rib(-0.92, 0.82, 0, 0.24, 1.35);
    b.color(0xef5f9c).blob(0, 3.85, 0, 0.2, 0.7, 1).blob(1.15, 3, 0, 0.13, 0.7, 1); b.ao(0, 1.2, 0.7); return [1.25, 4];
  },
  barrel: (b) => { for (const [x, z, r] of [[0, 0, 0.36], [0.5, 0.25, 0.24]] as const) { b.color(0x5b9b4d).vary(0.12).blob(x, r * 0.7, z, r, 0.95, 1).vary(0).color(0xffd24a).blob(x, r * 1.55, z, r * 0.3, 0.6, 0); } return [0.7, 0.7]; },
  palm: (b) => {
    const T = 7; b.color(0x95704a); for (let i = 0; i < T; i++) { const u = i / T, v = (i + 1) / T; b.color(i % 2 ? 0x8a6642 : 0x9f7a50).add(new GeoBuilder(b.q).color(i % 2 ? 0x8a6642 : 0x9f7a50).cyl(0, 0, 0, 0.25 - u * 0.09, 0.2 - v * 0.07, 0.9, 8, false), turned(u * u * 1.1, -0.4 + u * 5.7, 0)); }
    const F = b.q < 0.6 ? 6 : 11; b.vary(0.08);
    for (let i = 0; i < F; i++) {
      // Fronds bend down in four steps; both halves fold along the rib.
      const a = (i / F) * 6.2832 + (i % 2) * 0.2, c = Math.cos(a), s = Math.sin(a), L = 3.1 - (i % 3) * 0.35, up = i % 2 ? 0.75 : 0.35, N = 4, col = i % 2 ? 0x4c9440 : 0x68b04a;
      const P = (k: number, w: number): V3 => { const u = k / N, r = u * L, half = Math.sin(Math.min(1, u * 1.15 + 0.12) * Math.PI) * 0.55 * w; return [1.1 + c * r - s * half, 5.35 + up * Math.sin(u * 2.2) - u * u * 1.9 - Math.abs(w) * 0.22, s * r + c * half]; };
      for (let k = 0; k < N; k++) for (const w of [1, -1]) { const A = P(k, 0), B = P(k + 1, 0), C = P(k + 1, w), D = P(k, w); b.color(col, w > 0 ? 1.05 : 0.86); if (w > 0) b.quad(A, D, C, B); else b.quad(A, B, C, D); b.color(col, 0.5); if (w > 0) b.quad(A, B, C, D); else b.quad(A, D, C, B); }
    }
    b.vary(0).color(0x7a4a26); for (let i = 0; i < 4; i++) b.blob(1.1 + Math.cos(i * 1.6) * 0.28, 5.1, Math.sin(i * 1.6) * 0.28, 0.17, 1, 1); return [1.7, 6.2];
  },
  towerA: (b, g, h) => tower(b, g, h, 0xc07a52, 0x4f86a2, 1, false), towerB: (b, g, h) => tower(b, g, h, 0xe2d8c4, 0x3f7596, 2, false, 11, 12), towerC: (b, g, h) => tower(b, g, h, 0x7389a5, 0x86b9d0, 3, false, 9, 21),
  neonA: (b, g, h) => tower(b, g, h, 0x3a3f6b, 0x171b3c, 4, true, 10, 15), neonB: (b, g, h) => tower(b, g, h, 0x4a3a70, 0x1b1738, 5, true, 11, 11), neonC: (b, g, h) => tower(b, g, h, 0x2f3a63, 0x111735, 6, true, 9, 22),
  shop: (b) => {
    b.bevel(0.08).color(0xb9b3a7).box(0, 0.02, 0, 12, 0.32, 10).color(0xefdfbd).box(0, 2, 0, 9, 4, 7);
    b.color(0x27404f).gloss(0.07).bevel(0).box(0, 1.5, 3.51, 7.8, 2.1, 0.08).box(4.51, 1.5, 0, 0.08, 2.1, 5.2); b.color(IVORY).bevel(0.02); for (let i = -2; i <= 2; i++) b.box(i * 1.95, 1.5, 3.56, 0.1, 2.2, 0.08);
    for (let i = 0; i < 8; i++) { const x = -3.94 + i * 1.12; b.color(i % 2 ? IVORY : 0xd9472f).gloss(0.8).bevel(0).quad([x - 0.56, 2.65, 5.1], [x + 0.56, 2.65, 5.1], [x + 0.56, 3.35, 3.5], [x - 0.56, 3.35, 3.5]).quad([x - 0.56, 2.4, 5.1], [x + 0.56, 2.4, 5.1], [x + 0.56, 2.65, 5.1], [x - 0.56, 2.65, 5.1]); }
    roof(b, b, 9, 7, 4, 2, false); return [6.2, 5.2, true];
  },
  parked: (b) => { // white body, coloured per copy
    b.bevel(0.16).color(0xffffff).gloss(0.2).box(0, 0.68, 0, 4.2, 0.62, 1.8).bevel(0.12).color(0x0c131c).gloss(0.05).box(-0.2, 1.18, 0, 2.3, 0.55, 1.55, 0.82).color(0xffffff).gloss(0.2).bevel(0.05).box(-0.25, 1.47, 0, 1.55, 0.09, 1.28);
    b.color(0x0e0f11).bevel(0); for (const x of [1.3, -1.3]) b.tube(x, 0.34, 0, 0.34, 1.86, 'z', 12); b.color(0xc9ced4).gloss(0.3, true); for (const x of [1.3, -1.3]) b.tube(x, 0.34, 0, 0.2, 1.88, 'z', 10); b.color(0xfff4d8).gloss(0.1); for (const z of [0.65, -0.65]) b.box(2.08, 0.75, z, 0.08, 0.16, 0.32); b.color(0x8a1512).gloss(0.2); for (const z of [0.65, -0.65]) b.box(-2.08, 0.78, z, 0.08, 0.16, 0.32); return [2.2, 1.5, true];
  },
  park: (b) => {
    b.bevel(0.06).color(0xbdb6a8).box(0, 0.05, 0, 11, 0.4, 9).color(0x6b9c45).vary(0.05).box(0, 0.22, 0, 10.4, 0.2, 8.4).vary(0); b.color(0xc9b48a).bevel(0).box(0, 0.33, 0, 10.4, 0.02, 1.5).box(0, 0.34, 0, 1.5, 0.02, 8.4);
    b.color(0x9b968c).cyl(0, 0.3, 0, 1.7, 1.7, 0.5, 18).color(0x3f9cc0).gloss(0.05).cyl(0, 0.55, 0, 1.45, 1.45, 0.27, 18).color(0xc9c4b8).cyl(0, 0.6, 0, 0.35, 0.2, 1.1, 10);
    for (const [x, z] of [[-3.4, -2.6], [3.4, 2.6], [3.6, -2.5]] as const) { b.color(0x6a4a2e).cyl(x, 0.2, z, 0.2, 0.14, 2.2, 7, false); crown(b, [[x, 3.1, z, 1.25], [x + 0.6, 2.8, z + 0.4, 0.8], [x - 0.6, 2.9, z - 0.3, 0.8]], 0x4d8a2e, 0x6cab3d); }
    for (const [x, z, c] of [[-3.2, 2.4, 0xe8503a], [-2.4, 2.9, 0xffd23c], [-3.9, 2.9, 0xf4f1e8]] as const) b.color(c).vary(0.2).blob(x, 0.45, z, 0.5, 0.5, 1, 0.2).vary(0); wood(b).bevel(0.02).box(2, 0.65, 1.1, 1.7, 0.1, 0.5).box(2, 1, 1.34, 1.7, 0.4, 0.08); return [6.6, 4.4, true];
  },
  hut: (b) => house(b, 0x9a6a42, 0x6b4630, true), cabin: (b) => house(b, 0xa07048, 0x7d3f2c), beachHouse: (b) => house(b, 0xf7f5ec, 0x2f86b8),
  hall: (b) => {
    b.bevel(0.06).color(0x9c958a).box(0, 0.1, 0, 19, 0.7, 12).color(0xaca69c).bevel(0).box(0, 3, 0, 18, 5.8, 11);
    if (b.q >= 0.6) for (let i = 0; i < 24; i++) b.color(0x9a948a).box(-8.62 + i * 0.75, 3.2, 0, 0.16, 5, 11.14);
    // Saw-tooth roof with glazing towards the light
    for (let i = 0; i < 3; i++) { const x = -9 + i * 6; b.color(0x7a4532).gloss(0.7).quad([x, 5.9, 5.6], [x + 6, 8.1, 5.6], [x + 6, 8.1, -5.6], [x, 5.9, -5.6]).color(0x8d877d).tri([x, 5.9, 5.5], [x + 6, 5.9, 5.5], [x + 6, 8.1, 5.5]).tri([x + 6, 5.9, -5.5], [x, 5.9, -5.5], [x + 6, 8.1, -5.5]); b.color(0x5f8496).gloss(0.08).quad([x + 6, 5.9, 5.4], [x + 6, 5.9, -5.4], [x + 6, 8, -5.4], [x + 6, 8, 5.4]); if (b.q >= 0.6) for (let k = 0; k <= 8; k++) { b.color(0x4b4f55).box(x + 6.02, 6.95, -5.4 + k * 1.35, 0.08, 2.1, 0.1); } b.color(0x9aa1a8).gloss(0.4, true).cyl(x + 2, 6.4, 2.4, 0.5, 0.5, 1.2, 12).cyl(x + 2, 7.6, 2.4, 0.8, 0.05, 0.4, 12); }
    b.color(0xd0642a).gloss(0.6).bevel(0.03).box(0, 2.3, 5.56, 5, 4, 0.12); for (let i = 0; i < 5; i++) b.color(0xb4531f).bevel(0).box(0, 0.7 + i * 0.8, 5.63, 4.9, 0.06, 0.03); b.color(0x2f3f49).gloss(0.1).box(-6, 3.6, 5.58, 4, 1.3, 0.06).box(6, 3.6, 5.58, 4, 1.3, 0.06); return [10.6, 8.3, true];
  },
  chimney: (b, g, h) => { b.color(0x7d776e).bevel(0.1).box(0, 0.6, 0, 4.4, 1.8, 4.4); for (let i = 0; i < 6; i++) b.color(i % 2 || i < 3 ? 0xa85f42 : 0xf1ece2).cyl(0, -1 + i * 3, 0, 1.6 - i * 0.13, 1.47 - i * 0.13, 3, 16, false); b.color(0x2a2624).lathe(0, 17, 0, [[0.82, 0], [1, 0.1], [1, 0.4], [0.7, 0.4], [0.6, 0.05], [0, 0.05]], 'y', 16); b.color(STEEL).gloss(0.4, true).lathe(0, 11, 0, [[1.1, 0], [1.7, 0], [1.7, 0.15], [1.1, 0.15]], 'y', 14); for (const a of [0, 2, 4]) { g.color(0xff4a3a).box(Math.cos(a) * 1.7, 11.4, Math.sin(a) * 1.7, 0.16, 0.2, 0.16); } h.push([0, 17.8, 0, 5, 0xff6a3a]); return [2.3, 17.4]; },
  tank: (b) => {
    b.color(0x8f897e).cyl(0, -0.4, 0, 3.8, 3.8, 0.7, 22).color(0xe0ddd4).gloss(0.45).lathe(0, 0, 0, [[3.4, 0.2], [3.4, 4.4], [3.25, 4.65], [2.2, 5.1], [0.5, 5.4], [0, 5.42]], 'y', 26); b.color(0xd0642a).gloss(0.45).lathe(0, 2.7, 0, [[3.42, 0], [3.43, 0.02], [3.43, 0.7], [3.42, 0.72]], 'y', 26);
    b.color(STEEL).gloss(0.4, true); for (const y of [1.5, 4.2]) b.lathe(0, y, 0, [[3.4, 0], [3.48, 0.04], [3.4, 0.1]], 'y', 26); for (let i = 0; i < 9; i++) b.box(3.55, 0.5 + i * 0.5, 0, 0.05, 0.05, 0.5); b.box(3.55, 2.6, 0.27, 0.06, 5.2, 0.06).box(3.55, 2.6, -0.27, 0.06, 5.2, 0.06).cyl(0, 5.35, 0, 0.5, 0.5, 0.35, 10).tube(-1.6, 5.3, 0, 0.16, 2.6, 'x', 8); return [3.9, 5.8];
  },
  silo: (b) => { b.color(0x8f897e).bevel(0.08).box(0, 0.1, 0, 7.4, 0.6, 4.2); for (const x of [-1.8, 1.8]) { b.color(0xc9cdd0).gloss(0.35, true); for (let i = 0; i < 7; i++) b.lathe(x, 0.4 + i * 1.1, 0, [[1.62, 0], [1.68, 0.1], [1.62, 0.2], [1.62, 1.1]], 'y', 18); b.lathe(x, 8.1, 0, [[1.7, 0], [0.4, 1], [0.35, 1.3], [0, 1.3]], 'y', 18); } b.color(0xf0b323).gloss(0.5).box(0, 9.5, 0, 5, 0.12, 0.8).box(0, 9.9, 0.4, 5, 0.07, 0.07).box(0, 9.9, -0.4, 5, 0.07, 0.07); return [4, 10, true]; },
  pipes: (b) => { for (let i = 0; i < 3; i++) { b.color([0xc7a63a, 0x9fb0ba, 0xb5562f][i]!).gloss(0.35); const y = 1.5 + i * 0.8; b.tube(0, y, 0, 0.3, 12.4, 'x', 12); b.color(STEEL).gloss(0.35, true); for (const x of [-4, 0.8, 4.6]) b.tube(x, y, 0, 0.39, 0.16, 'x', 12); } b.color(0x5c5a58).bevel(0.03); for (const x of [-5, 0, 5]) b.box(x, 1.8, 0.5, 0.22, 4.4, 0.22).box(x, 1.8, -0.5, 0.22, 4.4, 0.22).box(x, 3.7, 0, 0.26, 0.22, 1.4); return [6.4, 4, true]; },
  boxes1: (b) => { container(b, 0, 0, 0, 0xb93f2a); container(b, 0.4, 0, 2.9, 0x2a639c); container(b, -0.3, 2.6, 1.2, 0xdc9a26, 0.05); return [4.7, 5.3, true]; },
  boxes2: (b) => { container(b, 0, 0, 0, 0x2b8064); container(b, 0.1, 2.6, 0, 0xdfd8c8, 0.03); return [3.9, 5.3, true]; },
  boxes3: (b) => { container(b, 0, 0, 0, 0xd9742a); return [3.9, 2.6, true]; },
  boxes4: (b) => { container(b, 0, 0, 0, 0x5a4a86); container(b, 0, 0, 2.7, 0xc23a48); container(b, 0, 2.6, 0, 0x2a8a96); container(b, 0.2, 2.6, 2.7, 0xe2a32c); container(b, 0, 5.2, 1.3, 0xd6d1c4); return [4.9, 7.8, true]; },
  crane: (b, g, h) => {
    b.bevel(0.1).color(0xe8a62a).gloss(0.5); for (const x of [-4, 4]) for (const z of [-3, 3]) b.box(x, 8, z, 0.8, 18, 0.8);
    b.box(0, 17, -3, 9, 1, 0.8).box(0, 17, 3, 9, 1, 0.8).box(-4, 8, 0, 0.6, 0.8, 6).box(4, 8, 0, 0.6, 0.8, 6);
    for (const x of [-0.6, 0.6]) b.box(x, 18, 9, 0.35, 1.2, 38); for (let i = 0; i < 19; i++) b.color(0xcf8f1c).box(0, 18, -9 + i * 2, 1.2, 0.18, 0.18); b.color(0xe8a62a).gloss(0.5).box(0, 22, -2, 0.8, 8, 0.8); b.color(0x3f78b8).gloss(0.3).box(0, 16, 6, 2.4, 2.2, 2.4).color(0x14202c).gloss(0.06).box(0, 16.2, 7.22, 2, 1.2, 0.1); b.color(IRON).bevel(0); for (const s of [1, -1]) b.box(s * 0.7, 11, 16, 0.08, 13, 0.08); b.box(0, 4.6, 16, 2.6, 0.5, 6.4); container(b, 0, 1.9, 16, 0xb93f2a, Math.PI / 2);
    for (const z of [28, -9]) { g.color(0xff4a3a).box(0, 18.8, z, 0.3, 0.3, 0.3); h.push([0, 18.9, z, 4, 0xff4a3a]); } return [6.5, 26, true];
  },
  crates: (b) => { b.bevel(0.03); for (const [x, y, z, s] of [[0, 0.5, 0, 1], [1.1, 0.45, 0.2, 0.9], [0.4, 1.35, 0.1, 0.75]] as const) { wood(b, 0.95).box(x, y, z, s, s, s); wood(b, 0.7); for (const q of [1, -1]) b.box(x, y + q * s * 0.42, z, s + 0.05, 0.1, s + 0.05); } return [1.4, 1.8, true]; },
  pallets: (b) => { b.bevel(0); for (let i = 0; i < 5; i++) { wood(b, 0.85 + (i % 2) * 0.12); for (let k = 0; k < 4; k++) b.box(-0.5 + k * 0.33, 0.1 + i * 0.2, 0, 0.24, 0.05, 1.2); wood(b, 0.6).box(0, 0.03 + i * 0.2, 0, 1.2, 0.09, 1); } return [0.9, 1.1, true]; },
  drums: (b) => { for (const [x, z, c] of [[0, 0, 0x2f6da8], [0.75, 0.15, 0xc4452f], [0.3, 0.7, 0xe2a32c]] as const) { b.color(c).gloss(0.4).lathe(x, 0, z, [[0.32, 0], [0.32, 0.3], [0.35, 0.33], [0.32, 0.36], [0.32, 0.62], [0.35, 0.65], [0.32, 0.68], [0.32, 0.98], [0.28, 0.98], [0.27, 0.93], [0, 0.93]], 'y', 14); } return [0.9, 1]; },
  bollard: (b) => { b.color(0x26282d).gloss(0.4).lathe(0, 0, 0, [[0.34, 0], [0.24, 0.12], [0.22, 0.5], [0.36, 0.62], [0.34, 0.74], [0, 0.78]], 'y', 12); return [0.4, 0.8]; },
  ship: (b) => {
    const L = (x: number, w0: number, y0: number, w1: number, y1: number) => ({ x, p: [[w0, y0], [(w0 + w1) / 2 + 0.15, (y0 + y1) / 2], [w1, y1]] as [number, number][] });
    b.color(0xa83026).gloss(0.5).loft([L(-15, 2.2, -1.4, 3.3, 0.4), L(-12, 2.8, -1.4, 3.8, 0.4), L(8, 2.8, -1.4, 3.8, 0.4), L(13, 1.5, -1.4, 2.4, 0.4), L(16.6, 0.1, -1.2, 0.4, 0.4)]);
    b.color(0x232a3a).gloss(0.4).loft([L(-15.2, 3.3, 0.4, 3.6, 2.8), L(-12, 3.8, 0.4, 4.05, 2.8), L(8, 3.8, 0.4, 4.05, 2.8), L(13, 2.4, 0.4, 3, 3.1), L(18, 0.4, 0.4, 0.7, 3.7)]); b.color(0x8d4a38).box(-1, 2.85, 0, 25, 0.1, 7.4);
    b.bevel(0.15).color(0xf2efe6).box(-11.5, 5.2, 0, 4.5, 5, 6).box(-11.5, 8.4, 0, 3.4, 1.6, 7.6).color(0x14202c).gloss(0.06).bevel(0).box(-9.78, 8.5, 0, 0.1, 0.8, 7).box(-9.24, 6, 0, 0.1, 0.6, 5); b.color(0xe07b2a).cyl(-13, 7.6, 0, 0.8, 0.75, 3.4, 12).color(IVORY).cyl(-13, 9.4, 0, 0.82, 0.8, 0.7, 12, false);
    [0x2b8064, 0xdc9a26, 0x2a639c].forEach((c, i) => { container(b, -4.6, 2.9 + (i > 1 ? 2.6 : 0), i === 1 ? 2.65 : 0, c); container(b, 2.8, 2.9 + (i > 1 ? 2.6 : 0), i === 1 ? 2.65 : -0.05, [0xb93f2a, 0xdfd8c8, 0x5a4a86][i]!); }); container(b, -4.6, 2.9, -2.65, 0xb93f2a); container(b, 2.8, 2.9, -2.65, 0x2a8a96);
    return [18, 10];
  },
  boat: (b) => { const L = (x: number, a: number, c: number, y: number) => ({ x, p: [[a, -0.5], [(a + c) / 2 + 0.08, 0.1], [c, y]] as [number, number][] }); b.color(0xf7f5ec).gloss(0.25).loft([L(-3, 0.6, 1, 0.6), L(-1, 0.85, 1.25, 0.6), L(1, 0.75, 1.15, 0.65), L(2.6, 0.35, 0.6, 0.8), L(3.7, 0.03, 0.08, 0.95)]); b.color(0xb98a52).gloss(0.6).box(-0.9, 0.62, 0, 3.4, 0.05, 1.8).color(0x14202c).gloss(0.06).bevel(0.08).box(0.6, 0.85, 0, 1.3, 0.45, 1).bevel(0); b.color(0x8a6238).cyl(0.4, 0.5, 0, 0.09, 0.06, 6.5, 6); const sail = (p: V3, q: V3, r: V3, c: number) => b.color(c).tri(p, q, r).tri(q, p, r); sail([0.3, 1.3, 0], [-2.6, 1.3, 0.3], [0.3, 6.6, 0], 0xe8503a); sail([0.6, 1.2, 0], [3.2, 1.1, 0], [0.5, 5.8, 0], 0xffe9b0); return [3.6, 6.6]; },
  parasol: (b) => { b.color(IVORY).cyl(0, -0.3, 0, 0.06, 0.05, 2.7, 6); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832, c = ((i + 1) / 8) * 6.2832, P = (r: number, w: number, y: number): V3 => [Math.cos(w) * r, y, Math.sin(w) * r]; b.color(i % 2 ? 0xffffff : 0xe8503a).tri([0, 2.7, 0], P(1, c, 2.45), P(1, a, 2.45)).quad(P(1, a, 2.45), P(1, c, 2.45), P(1.8, c, 1.95), P(1.8, a, 1.95)); b.color(i % 2 ? 0xffffff : 0xe8503a, 0.7).quad(P(1.8, a, 1.95), P(1.8, c, 1.95), P(1.8, c, 1.78), P(1.8, a, 1.78)); } b.color(0x2f86b8).bevel(0.03).box(1.3, 0.3, 0.9, 1.9, 0.1, 0.7).box(2.2, 0.55, 0.9, 0.1, 0.62, 0.7).color(IVORY).box(1.2, 0.36, 0.9, 1.4, 0.04, 0.5).color(0xffd23c).bevel(0).blob(-0.9, 0.24, -0.6, 0.24, 1, 1); return [2, 2.7]; },
  chair: (b) => { b.bevel(0.04); wood(b, 1.25).box(0, 0.7, 0, 1.3, 0.9, 1.6).box(-0.5, 1.5, 0, 0.4, 1.5, 1.6); for (const z of [0.78, -0.78]) wood(b, 1.1).box(0, 1.15, z, 1.35, 1, 0.1); b.bevel(0); for (let i = 0; i < 5; i++) b.color(i % 2 ? 0xffffff : 0x2f86b8).quad([-0.75, 2.35, 0.8 - i * 0.32], [0.75, 2, 0.8 - i * 0.32], [0.75, 2, 0.48 - i * 0.32], [-0.75, 2.35, 0.48 - i * 0.32]).quad([0.75, 1.75, 0.8 - i * 0.32], [0.75, 1.75, 0.48 - i * 0.32], [0.75, 2, 0.48 - i * 0.32], [0.75, 2, 0.8 - i * 0.32]); b.color(0x2f86b8).bevel(0.05).box(0.1, 1.2, 0, 0.9, 0.16, 1.35); return [1.2, 2.4, true]; },
  boards: (b) => { [0xe8503a, 0xffd23c, 0x2fa8a0].forEach((c, i) => { const s = new GeoBuilder(b.q).color(c).gloss(0.2).lathe(0, 0, 0, [[0, 0], [0.22, 0.25], [0.31, 0.9], [0.28, 1.6], [0, 2.3]], 'y', 10); b.add(s, turned(i * 0.7, -0.15, 0).multiply(new THREE.Matrix4().makeScale(1, 1, 0.22))); }); return [1.1, 2.2]; },
  lighthouse: (b, g, h) => { b.color(0x8d877c).cyl(0, -1.4, 0, 3.4, 2.8, 1.9, 16); for (let i = 0; i < 5; i++) b.color(i % 2 ? 0xf7f5ec : 0xd9432f).gloss(0.5).cyl(0, 0.4 + i * 2.5, 0, 2 - i * 0.18, 1.82 - i * 0.18, 2.5, 20, false); b.color(0x2b2f3a).gloss(0.4).lathe(0, 12.9, 0, [[1.1, 0], [1.8, 0.1], [1.8, 0.35], [0, 0.35]], 'y', 18); for (let i = 0; i < 10; i++) b.box(Math.cos(i * 0.628) * 1.7, 13.7, Math.sin(i * 0.628) * 1.7, 0.05, 0.9, 0.05); b.lathe(0, 14.1, 0, [[1.67, 0], [1.74, 0], [1.74, 0.07], [1.67, 0.07]], 'y', 18); g.color(0xffe9a0).cyl(0, 13.3, 0, 0.8, 0.8, 1.5, 12); b.color(0xd9432f).gloss(0.4).lathe(0, 14.8, 0, [[1.25, 0], [1, 0.4], [0.2, 1.1], [0.12, 1.5], [0, 1.5]], 'y', 18); h.push([0, 14.1, 0, 9, 0xffe0a0]); return [2.6, 16.2]; },
  lamp: (b, g, h) => { b.color(0x4a4f5a).gloss(0.4, true).lathe(0, 0, 0, [[0.24, -0.4], [0.2, 0.5], [0.1, 0.62], [0.075, 6.4]], 'y', 8); b.bevel(0.03).box(0.5, 6.48, 0, 1.1, 0.1, 0.1).box(1.6, 6.56, 0, 1.3, 0.1, 0.1).box(2.5, 6.52, 0, 1.1, 0.16, 0.42); g.color(0xfff0c0).box(2.5, 6.42, 0, 0.9, 0.05, 0.32); h.push([2.5, 6.4, 0, 4.2, 0xffd890]); return [0.5, 6.6]; },
  tyres: (b) => { for (const [x, z] of [[0, 0], [1.05, 0.1], [0.5, 0.95]] as const) for (let i = 0; i < 3; i++) b.color(i === 1 ? 0xe4e0d6 : 0x1b1d21).gloss(0.8).lathe(x - 0.5, -0.2 + i * 0.4, z - 0.4, [[0.28, 0], [0.46, 0], [0.53, 0.09], [0.53, 0.29], [0.46, 0.38], [0.28, 0.38], [0.26, 0.2]], 'y', 14); b.ao(0, 0.8, 0.7); return [1.1, 1.1]; },
  bales: (b) => { for (const [x, z] of [[0, 0], [1.6, 0.2]] as const) { b.color(0xd2a648).vary(0.07).lathe(x, 0.7, z, [[0, -0.65], [0.72, -0.65], [0.78, -0.58], [0.78, 0.58], [0.72, 0.65], [0, 0.65]], 'z', 16).vary(0); b.color(0xa87c2c); for (const q of [0.4, 0.2]) b.lathe(x, 0.7, z, [[q, 0.655], [q + 0.05, 0.665], [q + 0.1, 0.655]], 'z', 14); } b.ao(0, 0.9, 0.65); return [1.7, 1.5]; },
  stump: (b) => { b.color(0x5c4029).lathe(0, 0, 0, [[0.62, -0.1], [0.42, 0.2], [0.4, 0.55]], 'y', 10); b.color(0xcf9f62).lathe(0, 0.55, 0, [[0.4, 0], [0, 0.02]], 'y', 10).color(0xa8783f).lathe(0, 0.565, 0, [[0.25, 0], [0.2, 0.006], [0.15, 0]], 'y', 10); return [0.6, 0.6]; },
  logs: (b) => { for (const [y, z] of [[0.3, 0], [0.3, 0.62], [0.3, -0.62], [0.82, 0.31], [0.82, -0.31], [1.34, 0]] as const) { b.color(0x5c4029).tube(0, y, z, 0.3, 3.4, 'x', 9); for (const s of [1, -1]) b.color(0xcf9f62).tube(s * 1.7, y, z, 0.26, 0.03, 'x', 9); } return [1.8, 1.7, true]; },
  snowman: (b) => { b.color(0xf7fafd).blob(0, 0.65, 0, 0.9, 0.95, 2).blob(0, 1.85, 0, 0.62, 1, 2).blob(0, 2.75, 0, 0.42, 1, 2); b.color(0xe07b2a).lathe(0.38, 2.75, 0, [[0.09, 0], [0, 0.5]], 'x', 7); b.color(0x17191e).cyl(0, 3.05, 0, 0.5, 0.5, 0.06, 14).cyl(0, 3.1, 0, 0.32, 0.34, 0.5, 14); for (const [x, y, z] of [[0.38, 2.88, 0.14], [0.38, 2.88, -0.14], [0.6, 2, 0], [0.62, 1.75, 0]] as const) b.blob(x, y, z, 0.055, 1, 0); b.color(0xd9432f).gloss(0.9).lathe(0, 2.28, 0, [[0.38, 0], [0.5, 0.05], [0.5, 0.17], [0.38, 0.24]], 'y', 14).box(0.45, 2.05, 0.18, 0.09, 0.55, 0.2); b.color(0x5a3a28).box(0.1, 2, 0.85, 0.06, 0.06, 0.9).box(0.1, 2, -0.85, 0.06, 0.06, 0.9); return [1, 3.6]; },
  cairn: (b) => { b.color(0x9a9284); [[0.62, 0.2], [0.5, 0.55], [0.4, 0.85], [0.28, 1.1], [0.17, 1.3]].forEach(([r, y], i) => b.color(i % 2 ? 0x8b8478 : 0xa49b8c).blob(Math.sin(i * 2) * 0.06, y!, Math.cos(i * 3) * 0.06, r!, 0.45, 1, 0.08, i)); return [0.7, 1.5]; },
  stand: (b) => {
    const r = rng(9); b.bevel(0.04);
    for (let i = 0; i < 6; i++) b.color(i % 2 ? 0xc3c7ce : 0xaab0b9).box(0, 0.1 + i * 0.4, -i * 1.05, 17, 1.4 + i * 0.8, 1.05);
    b.bevel(0); const small = b.q < 0.6;
    for (let i = 0; i < 6; i++) for (let k = 0; k < 21; k++) if (r() < 0.82) {
      const x = -8 + k * 0.79 + r() * 0.2, y = 1.15 + i * 0.8, z = -i * 1.05, coat = [0xd9432f, 0x2f6da8, 0xffc52e, 0xf4f1e8, 0x2f8a6c, 0xe0699f, 0x3a3d44, 0xf07a26][Math.floor(r() * 8)]!, skin = [0xf0c8a0, 0xc98d62, 0x8a5a3c, 0xf5d6b8][Math.floor(r() * 4)]!;
      if (small) { b.color(coat).box(x, y, z, 0.42, 0.7, 0.36); continue; }
      b.color(coat).gloss(0.9).cyl(x, y - 0.42, z, 0.25, 0.17, 0.72, 6, false).color(skin).blob(x, y + 0.45, z, 0.16, 1.1, 0); if (r() < 0.3) b.color(coat).box(x - 0.22, y + 0.6, z, 0.08, 0.5, 0.08).box(x + 0.22, y + 0.6, z, 0.08, 0.5, 0.08);
    }
    b.color(0x4a4f5a).gloss(0.4, true); for (const x of [-8.1, 0, 8.1]) b.cyl(x, 0, -6.2, 0.14, 0.14, 8.4, 8, false).box(x, 7.6, -2.6, 0.16, 0.22, 7.6);
    for (let i = 0; i < 9; i++) { const x = -8.9 + i * 1.978, c = i % 2 ? IVORY : 0xff7a1a; b.color(c).gloss(0.7).quad([x, 7.35, 1.2], [x + 1.978, 7.35, 1.2], [x + 1.978, 8.45, -6.6], [x, 8.45, -6.6]).color(c, 0.6).quad([x + 1.978, 7.3, 1.2], [x, 7.3, 1.2], [x, 8.4, -6.6], [x + 1.978, 8.4, -6.6]); }
    for (const x of [-8.6, -4.3, 0, 4.3, 8.6]) { b.color(0xd6dade).cyl(x, 8.4, -6.3, 0.05, 0.04, 2.4, 6).color(x ? 0xd9432f : 0xffc52e).quad([x, 9.8, -6.3], [x + 1.4, 9.9, -6.1], [x + 1.4, 10.7, -6.1], [x, 10.7, -6.3]).quad([x + 1.4, 9.9, -6.1], [x, 9.8, -6.3], [x, 10.7, -6.3], [x + 1.4, 10.7, -6.1]); }
    return [9, 8.4, true];
  },
  frame: (b, g, h) => { b.bevel(0.04).color(IRON).gloss(0.4, true); for (const x of [-3, 3]) b.box(x, 1.4, -0.25, 0.22, 4.4, 0.22).box(x, 1, -0.9, 0.12, 2.6, 0.12); b.color(0x23262d).gloss(0.5).box(0, 3.4, -0.12, 7.4, 2.6, 0.2); for (const x of [-2, 2]) { b.color(IRON).box(x, 4.85, 0.4, 0.07, 0.07, 1).box(x, 4.8, 0.9, 0.7, 0.12, 0.24); g.color(0xfff0c0).box(x, 4.73, 0.88, 0.6, 0.04, 0.16); } void h; return [4, 5, true]; },
  // Small things that fill the ground close to the road
  tuft: (b) => { for (let i = 0; i < 9; i++) { const a = i * 2.4, r = 0.12 + (i % 3) * 0.1, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.34 + (i % 4) * 0.1, w = 0.05, u = Math.cos(a + 1.6) * w, v = Math.sin(a + 1.6) * w, tip: V3 = [x * 2.1, h, z * 2.1]; b.color(i % 2 ? 0xffffff : 0xd8d8d8).tri([x - u, 0, z - v], tip, [x + u, 0, z + v]).tri([x + u, 0, z + v], tip, [x - u, 0, z - v]); } b.ao(0, 0.35, 0.55); return [0.5, 0.6]; },
  flowers: (b) => { for (let i = 0; i < 6; i++) { const a = i * 2.4, r = 0.2 + (i % 3) * 0.22, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.3 + (i % 3) * 0.08; b.color(0x4f8f38).tri([x - 0.04, 0, z], [x, h, z], [x + 0.04, 0, z]).tri([x + 0.04, 0, z], [x, h, z], [x - 0.04, 0, z]).color(0xffffff).blob(x, h, z, 0.1, 0.6, 0); } return [0.6, 0.5]; },
  pebbles: (b) => { for (const [x, z, r] of [[0, 0, 0.26], [0.45, 0.2, 0.15], [-0.3, 0.35, 0.18], [0.1, -0.42, 0.12]] as const) b.color(0xffffff).blob(x, r * 0.3, z, r, 0.6, 1, 0.12, x * 9 + 2); b.ao(-0.05, 0.2, 0.6); return [0.6, 0.3]; },
  drift: (b) => { b.color(0xffffff).blob(0, -0.12, 0, 1.6, 0.26, 2, 0.08, 3).blob(1.3, -0.12, 0.5, 0.9, 0.3, 2, 0.08, 5); return [1.8, 0.3]; },
  mushrooms: (b) => { for (const [x, z, s] of [[0, 0, 1], [0.3, 0.15, 0.7], [-0.15, 0.28, 0.6]] as const) b.color(IVORY).cyl(x, -0.05, z, 0.06 * s, 0.05 * s, 0.25 * s, 6, false).color(0xd13a28).gloss(0.5).lathe(x, 0.17 * s, z, [[0.17 * s, 0], [0.13 * s, 0.09 * s], [0, 0.14 * s]], 'y', 9); return [0.4, 0.3]; },
};
const cache = new Map<string, Prop>();
export function getProp(name: string): Prop {
  let p = cache.get(name);
  if (!p) {
    const make = (q: number) => { const b = new GeoBuilder(q), g = new GeoBuilder(q), halos: Halo[] = [], [radius, height, square] = DRAW[name]!(b, g, halos); return { b, g, halos, radius, height, square: !!square }; };
    const a = make(1), f = make(0.45);
    const far = f.b.build(); p = { near: withShadow(a.b.build(), far), far, radius: a.radius, height: a.height, halos: a.halos, square: a.square, ...(a.g.empty ? {} : { glow: a.g.build() }) };
    p.near.name = name; p.far.name = name + '/far'; cache.set(name, p);
  }
  return p;
}
