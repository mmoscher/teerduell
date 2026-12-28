/** Low-poly scenery pieces, built once and cached. Origin = ground centre, y up. */
import type * as THREE from 'three';
import { rng } from '../logic';
import { GeoBuilder } from './builder';

export interface Prop { solid: THREE.BufferGeometry; glow?: THREE.BufferGeometry; radius: number; height: number }
type Draw = (b: GeoBuilder, g: GeoBuilder) => [radius: number, height: number];

function pine(b: GeoBuilder, dark: number, light: number, snow = false): [number, number] {
  b.color(0x6b4a2f).cyl(0, -0.6, 0, 0.32, 0.26, 2, 6);
  const tiers: [number, number, number][] = [[1.1, 2.1, 2.9], [2.7, 1.65, 2.6], [4.3, 1.15, 2.5]];
  tiers.forEach(([y, r, h], i) => {
    b.color(i % 2 ? light : dark).cyl(0, y, 0, r, 0, h, 7, false, i);
    if (snow) b.color(0xf4f8fc).cyl(0, y + h * 0.42, 0, r * 0.6, 0, h * 0.6, 7, false, i);
    b.color(dark).cyl(0, y - 0.05, 0, r, r * 0.9, 0.08, 7, false, i);
  });
  return [1.7, 6.8];
}
function tower(b: GeoBuilder, g: GeoBuilder, wall: number, glass: number, seed: number, night: boolean, w = 10, h = 16): [number, number] {
  const r = rng(seed);
  b.color(wall).box(0, h / 2 - 1, 0, w, h + 2, w);
  b.color(0x4a4d55).box(0, h + 0.25, 0, w + 0.5, 0.5, w + 0.5);
  b.color(0x8a8d92).box(w * 0.2, h + 1.1, -w * 0.15, 2.4, 1.4, 2).cyl(-w * 0.25, h + 0.4, w * 0.2, 0.9, 0.9, 1.7, 8);
  const floors = Math.floor(h / 3), cols = 4, e = w / 2 + 0.03;
  for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) for (let s = 0; s < 4; s++) {
    const u = -w / 2 + (c + 0.5) * (w / cols), y = 1.1 + f * 3, hw = w / cols * 0.32, t = f === 0 ? 1.9 : 1.6;
    const lit = night && r() < 0.45;
    const k = (lit ? g : b).color(lit ? [0xffd77a, 0x8fe8ff, 0xff9ad0][Math.floor(r() * 3)]! : glass);
    const P = (a: number, v: number): [number, number, number] => s === 0 ? [a, v, e] : s === 1 ? [-a, v, -e] : s === 2 ? [e, v, -a] : [-e, v, a];
    k.quad(P(u - hw, y), P(u + hw, y), P(u + hw, y + t), P(u - hw, y + t));
  }
  if (night) for (const e of [-1, 1]) g.color(seed % 2 ? 0xff3fa4 : 0x2fe0ff).box(e * (w / 2 + 0.28), h + 0.45, 0, 0.22, 0.3, w + 0.8).box(0, h + 0.45, e * (w / 2 + 0.28), w + 0.8, 0.3, 0.22);
  return [w * 0.72, h + 1.8];
}
function house(b: GeoBuilder, wall: number, roof: number, snow = false): [number, number] {
  b.color(wall).box(0, 1.4, 0, 7, 4.8, 6);
  const y = 3.8, t = 6.4, x = 4, z = 3.6;
  b.color(snow ? 0xf4f8fc : roof).quad([-x, y, z], [x, y, z], [x, t, 0], [-x, t, 0]).quad([x, y, -z], [-x, y, -z], [-x, t, 0], [x, t, 0]);
  b.color(wall).tri([3.5, y, 3], [3.5, y, -3], [3.5, t - 0.3, 0]).tri([-3.5, y, -3], [-3.5, y, 3], [-3.5, t - 0.3, 0]);
  b.color(roof).box(0, y - 0.05, z - 0.05, 8, 0.25, 0.2).box(0, y - 0.05, -z + 0.05, 8, 0.25, 0.2);
  b.color(0x8a5a44).box(2, 6, -1, 0.8, 1.8, 0.8);
  b.color(0x5a3a28).box(0, 1, 3.03, 1.2, 2.2, 0.1);
  b.color(0xbfe0ef).box(-2.2, 1.9, 3.03, 1.3, 1.2, 0.1).box(2.2, 1.9, 3.03, 1.3, 1.2, 0.1).box(3.53, 1.9, 0, 0.1, 1.2, 1.6).box(-3.53, 1.9, 0, 0.1, 1.2, 1.6);
  return [5, 6.6];
}
function container(b: GeoBuilder, x: number, y: number, z: number, c: number): void {
  b.color(c).box(x, y + 1.3, z, 7, 2.6, 2.6);
  for (let i = 0; i < 6; i++) b.box(x - 2.9 + i * 1.16, y + 1.3, z, 0.4, 2.35, 2.72);
  b.color(0x3a3d44).box(x + 3.52, y + 1.3, z, 0.06, 2.2, 0.1);
}

const DRAW: Record<string, Draw> = {
  pine: (b) => pine(b, 0x2f6b34, 0x3f8440),
  pineSnow: (b) => pine(b, 0x2f5f4a, 0x3c7358, true),
  tree: (b) => { b.color(0x74502f).cyl(0, -0.6, 0, 0.32, 0.24, 2.8, 6); b.color(0x5f9f38).blob(0, 3.7, 0, 1.9, 0.95, 1, 0.12, 2); b.color(0x74b545).blob(0.7, 4.7, 0.3, 1.25, 0.9, 1, 0.1, 5); return [1.7, 5.9]; },
  birch: (b) => { b.color(0xe9e6dc).cyl(0, -0.6, 0, 0.2, 0.14, 4.6, 6); b.color(0x34302c).box(0.1, 1.4, 0, 0.25, 0.12, 0.3).box(-0.08, 2.4, 0.05, 0.22, 0.1, 0.25); b.color(0x9cc24a).blob(0, 4.4, 0, 1.35, 1.35, 1, 0.12, 3); return [1.2, 6.3]; },
  bush: (b) => { b.color(0x548f35).blob(0, 0.4, 0, 0.95, 0.75, 1, 0.12, 4); b.color(0x6aa83f).blob(0.7, 0.3, 0.3, 0.6, 0.8, 1, 0.1, 7); return [1.1, 1.1]; },
  rock: (b) => { b.color(0xffffff).blob(0, 0.35, 0, 1.3, 0.75, 1, 0.16, 6); return [1.3, 1.4]; },
  mesa: (b) => { b.color(0xa9552f).cyl(0, -1.5, 0, 5.4, 4.6, 4.2, 9); b.color(0xc56f3d).cyl(0, 2.6, 0, 4.5, 4.1, 2, 9); b.color(0xe09a5a).cyl(0, 4.6, 0, 4, 3.4, 1.2, 9); return [5.4, 5.8]; },
  cactus: (b) => { b.color(0x4f8c46).cyl(0, -0.5, 0, 0.42, 0.36, 4, 8); b.tube(0.75, 1.6, 0, 0.24, 1, 'x', 6).cyl(1.2, 1.4, 0, 0.26, 0.22, 1.5, 7).tube(-0.6, 1, 0, 0.22, 0.8, 'x', 6).cyl(-0.95, 0.85, 0, 0.24, 0.2, 1.2, 7); b.color(0xe8609a).blob(0, 3.5, 0, 0.2, 1, 0); return [1.2, 3.6]; },
  palm: (b) => {
    b.color(0x9a7448); for (let i = 0; i < 5; i++) b.cyl(i * i * 0.05, -0.5 + i * 1.15, 0, 0.27 - i * 0.02, 0.21 - i * 0.02, 1.25, 6);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.283, c = Math.cos(a), s = Math.sin(a), p = (r: number, y: number, w: number): [number, number, number] => [0.9 + c * r - s * w, y, s * r + c * w];
      b.color(i % 2 ? 0x4f9a3f : 0x67b34a);
      for (const f of [1, -1]) { b.tri(p(0, 5.2, 0), p(1.5, 5.6, 0.55 * f), p(1.5, 5.75, 0)).tri(p(1.5, 5.6, 0.55 * f), p(3, 4.4, 0), p(1.5, 5.75, 0)); b.tri(p(1.5, 5.6, 0.55 * f), p(0, 5.2, 0), p(1.5, 5.75, 0)).tri(p(3, 4.4, 0), p(1.5, 5.6, 0.55 * f), p(1.5, 5.75, 0)); }
    }
    return [1.6, 5.9];
  },
  towerA: (b, g) => tower(b, g, 0xc98a62, 0x9ccbe0, 1, false), towerB: (b, g) => tower(b, g, 0xe4dccb, 0x7fb4cf, 2, false, 11, 12), towerC: (b, g) => tower(b, g, 0x7f93ab, 0xc7e6f2, 3, false, 9, 21),
  neonA: (b, g) => tower(b, g, 0x3a3f6b, 0x20244a, 4, true, 10, 15), neonB: (b, g) => tower(b, g, 0x4a3a70, 0x261f48, 5, true, 11, 11), neonC: (b, g) => tower(b, g, 0x2f3a63, 0x1a2145, 6, true, 9, 22),
  shop: (b, g) => { b.color(0xf0e2c4).box(0, 1.4, 0, 9, 4.8, 7); b.color(0x565b66).box(0, 3.95, 0, 9.4, 0.35, 7.4); b.color(0x9fd0e2).box(0, 1.2, 3.53, 7.6, 1.8, 0.1).box(4.53, 1.2, 0, 0.1, 1.8, 5); for (let i = 0; i < 8; i++) b.color(i % 2 ? 0xf7f3e8 : 0xd9472f).box(-3.94 + i * 1.12, 2.75, 4.1, 1.12, 0.14, 1.4); void g; return [6, 4.3]; },
  house: (b) => house(b, 0xf1e4cc, 0xb4482f), hut: (b) => house(b, 0x9a6a42, 0x6b4630, true), beachHouse: (b) => house(b, 0xf7f5ec, 0x2f86b8),
  hall: (b, g) => {
    b.color(0xa7a29a).box(0, 2.4, 0, 18, 6.8, 11);
    for (let i = 0; i < 3; i++) { const x = -9 + i * 6; b.color(0x7d4a36).quad([x, 5.8, 5.5], [x + 6, 5.8, 5.5], [x + 6, 8, 5.5], [x, 5.8, 5.5]).quad([x + 6, 5.8, -5.5], [x, 5.8, -5.5], [x + 6, 8, -5.5], [x + 6, 5.8, -5.5]).quad([x, 5.8, 5.5], [x + 6, 8, 5.5], [x + 6, 8, -5.5], [x, 5.8, -5.5]); b.color(0xb9d4dc).quad([x + 6, 5.8, 5.5], [x + 6, 5.8, -5.5], [x + 6, 8, -5.5], [x + 6, 8, 5.5]); }
    b.color(0xd0642a).box(0, 1.6, 5.53, 5, 4, 0.1); b.color(0x5d6a73).box(-6, 3.4, 5.53, 4, 1.4, 0.1).box(6, 3.4, 5.53, 4, 1.4, 0.1); void g; return [10.5, 8];
  },
  chimney: (b) => { for (let i = 0; i < 6; i++) b.color(i % 2 || i < 3 ? 0xb06a4c : 0xf1ece2).cyl(0, -1 + i * 3, 0, 1.6 - i * 0.13, 1.47 - i * 0.13, 3, 10, i === 5); return [1.8, 17]; },
  tank: (b) => { b.color(0xd9d6cd).cyl(0, -1, 0, 3.4, 3.4, 5.6, 14); b.color(0xc2beb4).cyl(0, 4.6, 0, 3.4, 0.4, 1, 14); b.color(0xd0642a).cyl(0, 2.6, 0, 3.45, 3.45, 0.7, 14, false); return [3.7, 5.6]; },
  pipes: (b) => { for (let i = 0; i < 3; i++) b.color([0xb8a24a, 0x8f9aa0, 0xa85a3a][i]!).tube(0, 1.6 + i * 0.75, 0, 0.32, 12, 'x', 7); b.color(0x5c5a58); for (const x of [-5, 0, 5]) b.box(x, 1.2, 0.5, 0.3, 4.6, 0.3).box(x, 1.2, -0.5, 0.3, 4.6, 0.3); return [6.2, 3.6]; },
  boxes1: (b) => { container(b, 0, 0, 0, 0xc4452f); container(b, 0.4, 0, 2.9, 0x2f6da8); container(b, -0.3, 2.6, 1.2, 0xe2a32c); return [4.6, 5.3]; },
  boxes2: (b) => { container(b, 0, 0, 0, 0x2f8a6c); container(b, 0, 2.6, 0, 0xe8e2d4); return [3.8, 5.3]; },
  boxes3: (b) => { container(b, 0, 0, 0, 0xe07b2a); return [3.8, 2.6]; },
  crane: (b) => {
    b.color(0xe8a62a); for (const x of [-4, 4]) for (const z of [-3, 3]) b.box(x, 8, z, 0.8, 18, 0.8);
    b.box(0, 17, -3, 9, 1, 0.8).box(0, 17, 3, 9, 1, 0.8).box(-4, 8, 0, 0.6, 0.8, 6).box(4, 8, 0, 0.6, 0.8, 6);
    b.box(0, 18, 9, 1.4, 1.2, 38).box(0, 22, -2, 0.8, 8, 0.8); b.color(0x3f78b8).box(0, 16, 6, 2.4, 2.2, 2.4); b.color(0x3a3d44).box(0, 11, 16, 0.15, 13, 0.15).box(0, 4.6, 16, 2.6, 0.5, 6.4);
    return [6.5, 26];
  },
  ship: (b) => {
    b.color(0xb5382c).loft([{ x: -15, p: [[2.6, -1.4], [3.4, 0.4]] }, { x: 9, p: [[2.8, -1.4], [3.8, 0.4]] }, { x: 16, p: [[0.2, -1.4], [0.6, 0.4]] }]);
    b.color(0x2b3140).loft([{ x: -15, p: [[3.4, 0.4], [3.7, 2.8]] }, { x: 9, p: [[3.8, 0.4], [4, 2.8]] }, { x: 18, p: [[0.6, 0.4], [0.8, 3.4]] }]);
    b.color(0xf2efe6).box(-11.5, 5.2, 0, 4.5, 5, 6).box(-11.5, 8.2, 0, 3.4, 1.4, 7.4); b.color(0xe07b2a).cyl(-13, 7.6, 0, 0.8, 0.8, 3.4, 9);
    [0x2f8a6c, 0xe2a32c, 0x2f6da8].forEach((c, i) => { container(b, -4 + i * 0.2, 2.8, -1.6, c); container(b, 4, 2.8, 1.6 - i * 0.01, i ? 0xc4452f : c); container(b, -4, 2.8 + (i % 2) * 2.6, 1.6, c); });
    return [18, 10];
  },
  boat: (b) => { b.color(0xf7f5ec).loft([{ x: -3, p: [[0.7, -0.5], [1.1, 0.6]] }, { x: 1, p: [[0.8, -0.5], [1.25, 0.6]] }, { x: 3.6, p: [[0.05, -0.2], [0.1, 0.9]] }]); b.color(0x8a6238).cyl(0.4, 0.5, 0, 0.09, 0.06, 6.5, 5); b.color(0xe8503a).quad([0.3, 1.3, 0], [-2.6, 1.3, 0.3], [0.3, 6.6, 0], [0.3, 1.3, 0]).quad([-2.6, 1.3, 0.3], [0.3, 1.3, 0], [0.3, 6.6, 0], [-2.6, 1.3, 0.3]); b.color(0xffe9b0).tri([0.6, 1.2, 0], [3.2, 1.1, 0], [0.5, 5.8, 0]).tri([3.2, 1.1, 0], [0.6, 1.2, 0], [0.5, 5.8, 0]); return [3.6, 6.6]; },
  parasol: (b) => { b.color(0xf5f0e4).cyl(0, -0.3, 0, 0.06, 0.05, 2.6, 5); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283, c = ((i + 1) / 8) * 6.283; b.color(i % 2 ? 0xffffff : 0xe8503a).tri([0, 2.6, 0], [Math.cos(c) * 1.7, 1.95, Math.sin(c) * 1.7], [Math.cos(a) * 1.7, 1.95, Math.sin(a) * 1.7]); } b.color(0x2f86b8).box(1.2, 0.25, 0.9, 1.9, 0.12, 0.7).box(2.1, 0.55, 0.9, 0.12, 0.7, 0.7); return [2, 2.6]; },
  chair: (b) => { b.color(0xe6c98f).box(0, 0.7, 0, 1.3, 0.9, 1.6).box(-0.45, 1.6, 0, 0.5, 1.6, 1.6); for (let i = 0; i < 4; i++) b.color(i % 2 ? 0xffffff : 0x2f86b8).box(-0.05, 2.35, -0.6 + i * 0.4, 1.3, 0.12, 0.4); b.color(0x2f86b8).box(0.1, 1.2, 0, 0.9, 0.14, 1.35); return [1.2, 2.4]; },
  lighthouse: (b, g) => { for (let i = 0; i < 5; i++) b.color(i % 2 ? 0xf7f5ec : 0xd9432f).cyl(0, -1 + i * 2.8, 0, 2 - i * 0.18, 1.82 - i * 0.18, 2.8, 12, i === 4); b.color(0x2b2f3a).cyl(0, 13, 0, 1.6, 1.6, 0.35, 12); g.color(0xffe9a0).cyl(0, 13.3, 0, 0.8, 0.8, 1.4, 8); b.color(0xd9432f).cyl(0, 14.7, 0, 1.2, 0, 1.2, 10); return [2.4, 16]; },
  lamp: (b, g) => { b.color(0x4a4f5a).cyl(0, -0.5, 0, 0.16, 0.1, 7, 6).box(1.2, 6.45, 0, 2.6, 0.14, 0.14); b.color(0x2e323b).box(2.4, 6.35, 0, 1, 0.2, 0.42); g.color(0xfff0c0).box(2.4, 6.22, 0, 0.85, 0.1, 0.34); return [0.5, 6.6]; },
  tyres: (b) => { for (const [x, z] of [[0, 0], [1.05, 0.1], [0.5, 0.95]] as const) for (let i = 0; i < 3; i++) b.color(i === 1 ? 0xe9e6dc : 0x24262c).cyl(x - 0.5, -0.2 + i * 0.4, z - 0.4, 0.52, 0.52, 0.37, 9); return [1.1, 1.1]; },
  bales: (b) => { b.color(0xdcb455).tube(0, 0.6, 0, 0.75, 1.3, 'z', 9).tube(1.6, 0.6, 0.2, 0.75, 1.3, 'z', 9); return [1.7, 1.4]; },
  snowman: (b) => { b.color(0xf7fafd).blob(0, 0.6, 0, 0.9, 0.95, 1).blob(0, 1.85, 0, 0.62, 1, 1).blob(0, 2.75, 0, 0.42, 1, 1); b.color(0xe07b2a).box(0.5, 2.75, 0, 0.5, 0.12, 0.12); b.color(0x23262e).cyl(0, 3.05, 0, 0.5, 0.5, 0.08, 9).cyl(0, 3.1, 0, 0.32, 0.32, 0.5, 9); return [1, 3.6]; },
  stand: (b) => {
    const r = rng(9);
    for (let i = 0; i < 5; i++) b.color(i % 2 ? 0xc9ccd2 : 0xb3b8c0).box(0, 0.1 + i * 0.4, -i * 1.1, 16, 1.4 + i * 0.8, 1.1);
    for (let i = 0; i < 5; i++) for (let k = 0; k < 19; k++) if (r() < 0.8) {
      const x = -7.5 + k * 0.83 + r() * 0.2, y = 1.2 + i * 0.8, z = -i * 1.1;
      b.color([0xd9432f, 0x2f6da8, 0xffd23c, 0xf4f1e8, 0x2f8a6c, 0xe0699f, 0x3a3d44][Math.floor(r() * 7)]!).box(x, y - 0.05, z, 0.42, 0.7, 0.36, 0.85);
      b.color([0xf0c8a0, 0xc98d62, 0x8a5a3c, 0xf5d6b8][Math.floor(r() * 4)]!).box(x, y + 0.45, z, 0.27, 0.3, 0.27);
    }
    b.color(0x4a4f5a).box(-7.8, 4, -5, 0.25, 7, 0.25).box(7.8, 4, -5, 0.25, 7, 0.25); b.color(0xff7a1a).quad([-8.4, 6.7, 0.6], [8.4, 6.7, 0.6], [8.4, 7.5, -5.4], [-8.4, 7.5, -5.4]).quad([8.4, 6.6, 0.6], [-8.4, 6.6, 0.6], [-8.4, 7.4, -5.4], [8.4, 7.4, -5.4]);
    return [8.6, 7.5];
  },
  frame: (b) => { b.color(0x3a3f4a).box(-3, 1.4, -0.15, 0.3, 4.4, 0.3).box(3, 1.4, -0.15, 0.3, 4.4, 0.3).box(0, 3.4, -0.1, 7.4, 2.5, 0.14); return [4, 4.7]; },
};
const cache = new Map<string, Prop>();
export function getProp(name: string): Prop {
  let p = cache.get(name);
  if (!p) {
    const b = new GeoBuilder(), g = new GeoBuilder();
    const [radius, height] = DRAW[name]!(b, g);
    p = { solid: b.build(), radius, height, ...(g.empty ? {} : { glow: g.build() }) };
    cache.set(name, p);
  }
  return p;
}
