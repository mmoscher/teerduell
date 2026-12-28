/** Models of everything that is mounted, dropped or thrown. Origin = the spot it stands on, x forward, y up. */
import * as THREE from 'three';
import { GEAR_SLOTS, type GearSlot, type ItemKind, type Loadout } from '../../shared/types';
import { GeoBuilder } from './builder';

const ORANGE = 0xf26a1b, WHITE = 0xf7f3e8, IRON = 0x33363d, STEEL = 0xb9c0c8, YELLOW = 0xffc52e, BLACK = 0x1b1d22;
const turn = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s));

/** Upright road cone, 1.1 m high. */
export function cone(b = new GeoBuilder()): GeoBuilder {
  b.color(BLACK).box(0, 0.05, 0, 0.84, 0.1, 0.84);
  const r = (y: number) => 0.33 - (y - 0.1) * 0.27;
  [[0.1, 0.4, ORANGE], [0.4, 0.62, WHITE], [0.62, 0.82, ORANGE], [0.82, 0.96, WHITE], [0.96, 1.12, ORANGE]].forEach(([a, c, k]) => b.color(k!).cyl(0, a!, 0, r(a!), r(c!), c! - a!, 10));
  return b;
}
/** Wheel standing on its tread, rolling along x. */
export function tyre(r = 0.62, w = 0.42): GeoBuilder {
  const b = new GeoBuilder().color(0x26282f).tube(0, 0, 0, r, w, 'z', 14).color(WHITE).tube(0, 0, 0, r * 0.72, w + 0.03, 'z', 14).color(0x26282f).tube(0, 0, 0, r * 0.6, w + 0.05, 'z', 12).color(ORANGE).gloss(0.4).tube(0, 0, 0, r * 0.34, w + 0.08, 'z', 6);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.283; b.color(0x3b3e47).add(new GeoBuilder().color(0x3b3e47).box(0, 0, 0, 0.16, 0.07, w * 1.02), turn(Math.cos(a) * r, Math.sin(a) * r, 0, 0, 0, a + Math.PI / 2)); }
  return b;
}
/** Shaking road plate with a striped rim. */
export function plate(): GeoBuilder {
  const b = new GeoBuilder().bevel(0.03).color(0x8d959e).gloss(0.35, true).box(0, 0.09, 0, 1.9, 0.12, 2.5, 0.94);
  for (let i = 0; i < 6; i++) for (const s of [1, -1]) b.color(i % 2 ? BLACK : YELLOW).box(s * 0.88, 0.13, -1.05 + i * 0.42, 0.26, 0.14, 0.42);
  for (let i = -2; i <= 2; i++) b.color(0xc9d0d6).box(0, 0.17, i * 0.36, 1.1, 0.05, 0.1);
  return b.color(IRON).gloss(0.5).box(0, 0.26, 0, 0.6, 0.24, 0.5, 0.9).color(0xff4a2a).cyl(0, 0.38, 0, 0.17, 0.12, 0.2, 8);
}
export const bolt = (): GeoBuilder => new GeoBuilder().color(0xfff3c4).tube(0.24, 0, 0, 0.17, 0.2, 'x', 6).color(0xffc34a).tube(-0.14, 0, 0, 0.09, 0.6, 'x', 6).color(0xff8a1f).tube(-0.85, 0, 0, 0.045, 0.9, 'x', 4);
/** Pool of tar: light rim, dark core, a few bubbles. Radius 1. */
export function tar(): GeoBuilder {
  const b = new GeoBuilder(), n = 18, r = (i: number) => 0.84 + 0.13 * Math.sin(i * 2.1) + 0.08 * Math.cos(i * 3.7);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283, c = ((i + 1) / n) * 6.283, ra = r(i), rc = r((i + 1) % n);
    const P = (k: number, t: number, y: number): [number, number, number] => [Math.cos(t) * k, y, Math.sin(t) * k];
    b.color(0x4a4266).gloss(0.2).quad(P(ra, a, 0.01), P(ra * 0.9, a, 0.05), P(rc * 0.9, c, 0.05), P(rc, c, 0.01)).color(0x08070c).gloss(0.08).tri([0, 0.07, 0], P(rc * 0.9, c, 0.05), P(ra * 0.9, a, 0.05));
  }
  for (const [x, z, s] of [[0.3, 0.2, 0.15], [-0.35, 0.32, 0.11], [0.05, -0.42, 0.13], [-0.4, -0.25, 0.08]] as const) b.color(0x0d0b12).gloss(0.06).blob(x, 0.06, z, s, 0.5, 1);
  for (const [x, z] of [[0.36, 0.13], [-0.3, 0.27], [0.1, -0.48]] as const) b.color(0xd9d3ef).blob(x, 0.12, z, 0.035, 0.5, 0);
  return b;
}
/** Crate: a tool chest that floats above the road. */
export function chest(): GeoBuilder {
  const b = new GeoBuilder().bevel(0.06).color(0xd9432f).gloss(0.35).box(0, 0.42, 0, 1.7, 0.72, 1).color(0xb8321f).box(0, 0.04, 0, 1.76, 0.1, 1.06);
  b.color(0xff7a3a).gloss(0.35).loft([{ x: -0.88, p: [[0.52, 0.8], [0.52, 0.94], [0.3, 1.12]] }, { x: 0.88, p: [[0.52, 0.8], [0.52, 0.94], [0.3, 1.12]] }]);
  for (const s of [1, -1]) {
    for (let i = 0; i < 6; i++) b.color(i % 2 ? BLACK : YELLOW).box(-0.72 + i * 0.288, 0.3, s * 0.505, 0.288, 0.2, 0.03);
    b.color(STEEL).gloss(0.28, true).box(s * 0.45, 0.76, 0.53, 0.18, 0.26, 0.06).box(s * 0.45, 0.76, -0.53, 0.18, 0.26, 0.06).box(s * 0.42, 1.24, 0, 0.09, 0.28, 0.12);
  }
  return b.color(IRON).gloss(0.5).box(0, 1.4, 0, 0.94, 0.12, 0.16);
}
/** Vertical coil of height 1. */
export function coil(r = 0.5, turns = 4): GeoBuilder {
  const b = new GeoBuilder(), n = turns * 9, at = (i: number, dr: number, dy: number): [number, number, number] => { const a = (i / 9) * 6.283; return [Math.cos(a) * (r + dr), (i / n) * 0.92 + 0.04 + dy, Math.sin(a) * (r + dr)]; };
  for (let i = 0; i < n; i++) { b.color(i % 9 < 5 ? 0xe8413c : 0xc22f2b); const A = [at(i, 0.09, 0), at(i, 0, 0.05), at(i, -0.09, 0), at(i, 0, -0.05)], C = [at(i + 1, 0.09, 0), at(i + 1, 0, 0.05), at(i + 1, -0.09, 0), at(i + 1, 0, -0.05)]; for (let k = 0; k < 4; k++) { const m = (k + 1) % 4; b.quad(A[k]!, A[m]!, C[m]!, C[k]!); } }
  return b.color(STEEL).gloss(0.28, true).cyl(0, 0, 0, r + 0.14, r + 0.14, 0.05, 12).cyl(0, 0.95, 0, r + 0.14, r + 0.14, 0.05, 12);
}
/** Striped towing rope of length 1 along x. */
export function rope(): GeoBuilder {
  const b = new GeoBuilder(); for (let i = 0; i < 12; i++) b.color(i % 2 ? WHITE : ORANGE).tube((i + 0.5) / 12, 0, 0, 0.1, 1 / 12, 'x', 5);
  return b;
}

const MOUNTED: Record<ItemKind, (b: GeoBuilder) => void> = {
  bolts(b) {
    b.color(IRON).gloss(0.5).cyl(0, 0, 0, 0.3, 0.24, 0.16, 8).color(ORANGE).gloss(0.4).box(0, 0.32, 0, 0.62, 0.3, 0.56, 0.92).color(YELLOW).gloss(0.4).box(-0.12, 0.6, 0, 0.32, 0.28, 0.4).color(IRON).gloss(0.5).box(-0.12, 0.75, 0, 0.26, 0.04, 0.32);
    for (const z of [0.14, -0.14]) b.color(STEEL).gloss(0.28, true).tube(0.6, 0.34, z, 0.08, 0.8, 'x', 7).color(IRON).gloss(0.5).tube(0.98, 0.34, z, 0.11, 0.12, 'x', 7);
  },
  cone(b) {
    b.color(IRON).gloss(0.5).box(0, 0.08, 0, 1.1, 0.1, 0.5).box(-0.42, 0.28, 0, 0.12, 0.5, 0.66).box(0.3, 0.2, 0, 0.08, 0.3, 0.44);
    b.add(cone(), turn(-0.38, 0.42, 0, 0, 0, -Math.PI / 2, 0.9)).add(cone(), turn(-0.62, 0.42, 0, 0, 0, -Math.PI / 2, 0.9));
  },
  tyre(b) { b.color(IRON).gloss(0.5).box(0, 0.08, 0, 1.2, 0.12, 0.6).color(ORANGE).gloss(0.4).box(-0.42, 0.34, 0.27, 0.12, 0.6, 0.08).box(-0.42, 0.34, -0.27, 0.12, 0.6, 0.08).color(STEEL).gloss(0.28, true).box(-0.42, 0.62, 0, 0.1, 0.1, 0.62); b.add(tyre(0.4, 0.34), turn(0.08, 0.52, 0)); },
  tar(b) {
    b.color(IRON).gloss(0.5).box(0, 0.06, 0, 0.6, 0.1, 0.9).color(0x23212c).tube(0, 0.42, 0, 0.34, 1, 'z', 10).color(YELLOW).gloss(0.4).tube(0, 0.42, 0.28, 0.355, 0.1, 'z', 10).tube(0, 0.42, -0.28, 0.355, 0.1, 'z', 10);
    b.color(STEEL).gloss(0.28, true).tube(-0.42, 0.3, 0, 0.09, 0.42, 'x', 7).color(0x17151f).blob(-0.64, 0.24, 0, 0.13, 1.2, 0);
  },
  plate(b) { b.color(IRON).gloss(0.5).box(0.1, 0.1, 0, 0.5, 0.12, 0.9).box(0.2, 0.4, 0.3, 0.08, 0.6, 0.08).box(0.2, 0.4, -0.3, 0.08, 0.6, 0.08); b.add(plate(), turn(-0.05, 0.62, 0, 0, 0, 1.25, 0.52)); },
  horn(b) {
    b.color(IRON).gloss(0.5).box(-0.1, 0.07, 0, 0.7, 0.1, 0.7).color(0x3f78b8).tube(-0.32, 0.3, 0, 0.18, 0.7, 'z', 8);
    for (const z of [0.2, -0.2]) b.add(new GeoBuilder().color(YELLOW).gloss(0.4).cyl(0, 0, 0, 0.07, 0.1, 0.42, 9, false).cyl(0, 0.42, 0, 0.1, 0.27, 0.3, 9, false).cyl(0, 0.42, 0, 0.27, 0.1, 0.3, 9, false).color(0xe09a10).cyl(0, 0.7, 0, 0.27, 0.29, 0.04, 9, false), turn(-0.2, 0.38, z, 0, 0, -Math.PI / 2 + 0.12));
  },
  spring(b) { b.add(coil(0.27, 3), new THREE.Matrix4().makeScale(1, 0.55, 1)).color(ORANGE).gloss(0.4).box(0, 0.6, 0, 0.8, 0.1, 0.8, 0.9); },
  rope(b) { b.color(IRON).gloss(0.5).box(0, 0.07, 0, 0.7, 0.1, 0.8).box(0, 0.28, 0.36, 0.34, 0.4, 0.07).box(0, 0.28, -0.36, 0.34, 0.4, 0.07); for (let i = 0; i < 5; i++) b.color(i % 2 ? WHITE : ORANGE).tube(0, 0.32, -0.24 + i * 0.12, 0.22, 0.12, 'z', 9); b.color(STEEL).gloss(0.28, true).tube(0.42, 0.24, 0, 0.05, 0.4, 'x', 6).box(0.66, 0.18, 0, 0.1, 0.24, 0.1).box(0.74, 0.08, 0, 0.2, 0.08, 0.1); },
  radar(b) { b.color(STEEL).gloss(0.28, true).cyl(0, 0, 0, 0.09, 0.08, 0.34, 7).color(0xe6e2d6).box(0, 0.62, 0, 0.52, 0.6, 0.62).color(ORANGE).gloss(0.4).box(0, 0.93, 0, 0.56, 0.06, 0.66).color(BLACK).tube(0.28, 0.7, 0, 0.18, 0.12, 'x', 10).color(0x8fe0ff).tube(0.35, 0.7, 0, 0.11, 0.04, 'x', 10).color(0xffe27a).box(0.27, 0.42, 0, 0.04, 0.14, 0.46); },
  service(b) { b.color(IRON).gloss(0.5).box(0, 0.06, 0, 0.6, 0.1, 1).color(0x2f8a6c).box(0, 0.26, -0.26, 0.5, 0.32, 0.42).color(WHITE).box(0, 0.44, -0.26, 0.3, 0.04, 0.09).box(0, 0.44, -0.26, 0.09, 0.05, 0.3).color(IRON).gloss(0.5).cyl(0, 0.1, 0.27, 0.22, 0.22, 0.1, 9).color(0xffa31a).cyl(0, 0.2, 0.27, 0.19, 0.14, 0.32, 9).color(0xfff0b0).cyl(0, 0.52, 0.27, 0.08, 0.06, 0.05, 8); },
  jammer(b) { b.color(IRON).gloss(0.5).box(0, 0.1, 0, 0.6, 0.2, 0.6).color(0x7a4fd0).cyl(0, 0.2, 0, 0.16, 0.12, 0.3, 8); b.add(new GeoBuilder().color(0xd8d2ec).cyl(0, 0, 0, 0.1, 0.42, 0.2, 10, false).color(0xa99fd0).cyl(0, 0.19, 0, 0.42, 0.1, 0.02, 10, false), turn(0.1, 0.52, 0, 0, 0, -0.9)); b.color(STEEL).gloss(0.28, true).cyl(-0.22, 0.2, 0.2, 0.03, 0.02, 0.9, 5).cyl(-0.22, 0.2, -0.2, 0.03, 0.02, 0.9, 5).color(0xff5ac8).blob(-0.22, 1.12, 0.2, 0.07, 1, 0).blob(-0.22, 1.12, -0.2, 0.07, 1, 0); },
};

/** Top of a car body at one spot. */
function heightAt(geos: readonly THREE.BufferGeometry[], x: number, z: number): number {
  let top = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    const index = g.index!.array;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i]!, b = index[i + 1]!, c = index[i + 2]!, [ax, az, bx, bz, cx, cz] = [p.getX(a), p.getZ(a), p.getX(b), p.getZ(b), p.getX(c), p.getZ(c)];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-6) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u >= 0 && v >= 0 && u + v <= 1) top = Math.max(top, u * p.getY(a) + v * p.getY(b) + (1 - u - v) * p.getY(c));
    }
  }
  return top;
}
export type Mounts = Record<GearSlot, [x: number, y: number]>;
export function mountsOf(geos: readonly THREE.BufferGeometry[], frontAxle: number, rearAxle: number): Mounts {
  const at = (x: number): [number, number] => [x, Math.max(heightAt(geos, x, 0.02), heightAt(geos, x, 0.24), heightAt(geos, x + 0.2, 0.1), heightAt(geos, x - 0.2, 0.1)) - 0.03];
  return { front: at(frontAxle * 0.92), special: at(-0.2), rear: at(rearAxle - 0.42) };
}
/** All mounted gear of one car as a single mesh; the caller disposes the geometry. */
export function gearGeometry(gear: Loadout['gear'], m: Mounts): THREE.BufferGeometry | null {
  const b = new GeoBuilder();
  for (const s of GEAR_SLOTS) {
    const g = gear[s]; if (!g) continue;
    const one = new GeoBuilder().bevel(0.03); MOUNTED[g.kind](one);
    // Higher levels are a little bigger and stand on a gold base.
    if (g.level > 1) one.color(g.level > 2 ? 0xffd056 : 0xc9d0d8).box(0, 0.03, 0, 0.86, 0.07, 0.96);
    b.add(one, turn(m[s][0], m[s][1], 0, 0, 0, 0, 0.92 + g.level * 0.08));
  }
  return b.empty ? null : b.build();
}
