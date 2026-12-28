import * as THREE from 'three';
import type { Loadout } from '../../shared/types';
import { GeoBuilder } from './builder';
import { gearGeometry, mountsOf, type Mounts } from './gear';
import { nameTexture } from './textures';

type P2 = [number, number];
type Sec = { x: number; p: P2[] };
interface Body { paint: THREE.BufferGeometry; trim: THREE.BufferGeometry; lamps: THREE.BufferGeometry; brakes: THREE.BufferGeometry; wheels: Wheel[]; exhausts: [number, number, number][]; glow?: number; mounts: Mounts; dented: [THREE.BufferGeometry, THREE.BufferGeometry][] }
interface Wheel { x: number; z: number; r: number; w: number; front: boolean }
interface Parts { p: GeoBuilder; t: GeoBuilder; l: GeoBuilder; b: GeoBuilder }

const GLASS = 0x1d2a38, BLACK = 0x1b1d22, STEEL = 0xb9c0c8;
/** Section of a car body: sill, waist, shoulder, deck. */
const sec = (x: number, w: number, y0: number, y1: number, tuck = 0.9, crown = 0.8): Sec => ({ x, p: [[w * 0.94, y0], [w, y0 + (y1 - y0) * 0.45], [w * tuck + w * 0.06, y1 - 0.06], [w * crown, y1]] });
function cabin(o: Parts, base: number, top: number, x: [number, number, number, number], w: number, wt: number, roof = 0.09): void {
  const [r0, r1, f1, f0] = x; // rear base, rear roof, front roof, front base
  o.t.color(GLASS).loft([{ x: r0, p: [[w, base], [w * 0.98, base + 0.02]] }, { x: r1, p: [[w, base], [wt, top]] }, { x: f1, p: [[w, base], [wt, top]] }, { x: f0, p: [[w * 0.94, base], [w * 0.92, base + 0.02]] }]);
  o.p.loft([{ x: r1 - 0.06, p: [[wt + 0.02, top - 0.02], [wt - 0.05, top + roof]] }, { x: f1 + 0.05, p: [[wt + 0.02, top - 0.02], [wt - 0.05, top + roof]] }]);
  // Window pillars
  const mid = (r1 + f1) / 2 - 0.1;
  for (const s of [1, -1]) o.p.quad([mid - 0.07, base, s * (w + 0.012)], [mid + 0.07, base, s * (w + 0.012)], [mid + 0.07, top, s * (wt + 0.012)], [mid - 0.07, top, s * (wt + 0.012)]).quad([mid + 0.07, base, s * (w + 0.012)], [mid - 0.07, base, s * (w + 0.012)], [mid - 0.07, top, s * (wt + 0.012)], [mid + 0.07, top, s * (wt + 0.012)]);
}
const lamps = (o: Parts, x: number, y: number, z: number, h: number, w: number) => { for (const s of [1, -1]) o.l.color(0xfff2c0).box(x, y, s * z, 0.12, h, w); };
const tail = (o: Parts, x: number, y: number, z: number, h: number, w: number) => { for (const s of [1, -1]) o.b.color(0xffffff).box(x, y, s * z, 0.1, h, w); };
const plate = (o: Parts, x: number, y: number, w = 0.7) => o.t.color(0xf3efe2).box(x, y, 0, 0.06, 0.18, w);
const wheels = (fx: number, rx: number, z: number, r: number, w = 0.34, rr = r, rw = w): Wheel[] => [
  { x: fx, z: -z, r, w, front: true }, { x: fx, z, r, w, front: true }, { x: rx, z: -z, r: rr, w: rw, front: false }, { x: rx, z, r: rr, w: rw, front: false }];
/** Dark wheel arches, drawn slightly outside the body. */
const arches = (o: Parts, ws: Wheel[], half: number) => { for (const w of ws) o.t.color(BLACK).tube(w.x, w.r, Math.sign(w.z) * (half - 0.1), w.r + 0.1, 0.24, 'z', 12); };

const BODIES: Record<string, (o: Parts) => { wheels: Wheel[]; exhausts: [number, number, number][]; glow?: number }> = {
  // Round bubble car with a spinning-top band
  brummkreisel(o) {
    const ws = wheels(1.05, -1.05, 0.82, 0.33, 0.26);
    o.p.loft([sec(-1.6, 0.5, 0.35, 0.75, 0.8, 0.6), sec(-1.35, 0.85, 0.25, 0.98), sec(-0.6, 0.96, 0.22, 1.05), sec(0.7, 0.96, 0.22, 1.02), sec(1.35, 0.82, 0.25, 0.88), sec(1.62, 0.5, 0.35, 0.68, 0.8, 0.6)]);
    o.t.color(GLASS).loft([{ x: -1.15, p: [[0.7, 1], [0.6, 1.04]] }, { x: -0.8, p: [[0.82, 1], [0.6, 1.5]] }, { x: 0.35, p: [[0.82, 1], [0.6, 1.55]] }, { x: 0.95, p: [[0.72, 0.98], [0.66, 1.02]] }]);
    o.p.loft([{ x: -0.85, p: [[0.63, 1.48], [0.42, 1.68]] }, { x: 0.4, p: [[0.63, 1.53], [0.42, 1.72]] }]);
    o.t.color(0xf7f3e8).box(0, 0.62, 0, 2.3, 0.14, 1.96).cyl(-0.2, 1.7, 0, 0.16, 0.05, 0.28, 8);
    for (const s of [1, -1]) { o.t.color(STEEL).tube(1.42, 0.78, s * 0.52, 0.24, 0.3, 'x', 10); o.l.color(0xfff2c0).tube(1.56, 0.78, s * 0.52, 0.18, 0.08, 'x', 10); }
    tail(o, -1.55, 0.68, 0.42, 0.2, 0.2); arches(o, ws, 0.96);
    o.t.color(0x55585f).box(1.62, 0.36, 0, 0.16, 0.16, 1.3).box(-1.6, 0.36, 0, 0.16, 0.16, 1.3); plate(o, -1.66, 0.52, 0.5);
    return { wheels: ws, exhausts: [[-1.7, 0.3, 0.3]] };
  },
  // Tall rally hatchback with lamp bar and roof box
  feldhase(o) {
    const ws = wheels(1.3, -1.25, 0.9, 0.44, 0.34);
    o.p.loft([sec(-1.95, 0.88, 0.5, 1.1), sec(-1.7, 0.98, 0.42, 1.18), sec(0.75, 1, 0.42, 1.15), sec(1.75, 0.94, 0.45, 0.98), sec(1.98, 0.84, 0.5, 0.86)]);
    cabin(o, 1.14, 1.68, [-1.85, -1.55, 0.35, 1], 0.9, 0.76);
    o.t.color(0x33363d).box(0, 0.48, 0, 3.9, 0.22, 2.06).box(1.98, 0.55, 0, 0.24, 0.32, 1.7).box(-1.98, 0.55, 0, 0.22, 0.28, 1.7);
    o.t.color(0x55585f).box(-0.65, 1.84, 0, 1.5, 0.06, 1.3).color(0xd98a2c).box(-0.7, 1.98, 0, 1.1, 0.22, 1);
    for (const z of [-0.54, -0.18, 0.18, 0.54]) { o.t.color(BLACK).tube(0.42, 1.92, z, 0.15, 0.14, 'x', 8); o.l.color(0xfff2c0).tube(0.51, 1.92, z, 0.11, 0.06, 'x', 8); }
    o.t.color(BLACK).tube(-2.08, 1, 0.15, 0.36, 0.22, 'x', 12); o.t.color(STEEL).tube(-2.2, 1, 0.15, 0.16, 0.05, 'x', 8);
    for (const z of [-0.9, 0.9]) o.t.color(0xd83a2a).box(-1.72, 0.3, z, 0.06, 0.36, 0.34);
    lamps(o, 1.96, 0.8, 0.62, 0.2, 0.34); tail(o, -1.95, 0.95, 0.78, 0.4, 0.16); arches(o, ws, 1);
    return { wheels: ws, exhausts: [[-2.1, 0.36, -0.55]] };
  },
  // Classic fastback coupé with twin stripes
  morgenrot(o) {
    const ws = wheels(1.3, -1.25, 0.87, 0.37, 0.32);
    o.p.loft([sec(-2.05, 0.8, 0.36, 0.84), sec(-1.75, 0.95, 0.26, 0.95), sec(-0.4, 0.96, 0.22, 0.9), sec(0.9, 0.96, 0.22, 0.86), sec(1.75, 0.92, 0.25, 0.74), sec(2.12, 0.72, 0.32, 0.6)]);
    cabin(o, 0.88, 1.32, [-1.85, -0.55, 0.3, 1.02], 0.82, 0.64);
    for (const z of [-0.2, 0.2]) o.t.color(0xf7f3e8).quad([0.95, 0.885, z + 0.09], [2.05, 0.645, z + 0.09], [2.05, 0.645, z - 0.09], [0.95, 0.885, z - 0.09]).box(-0.1, 1.425, z, 0.95, 0.02, 0.18);
    o.t.color(0x33363d).box(2.12, 0.38, 0, 0.12, 0.16, 1.4).box(-2.06, 0.42, 0, 0.14, 0.16, 1.6).box(0, 0.24, 0, 2, 0.1, 1.92);
    for (const s of [1, -1]) o.l.color(0xfff2c0).tube(2.02, 0.6, s * 0.58, 0.15, 0.2, 'x', 10);
    tail(o, -2.06, 0.72, 0.58, 0.16, 0.42); plate(o, -2.1, 0.58); arches(o, ws, 0.96);
    o.p.box(-1.98, 1, 0, 0.3, 0.08, 1.6);
    return { wheels: ws, exhausts: [[-2.15, 0.3, 0.45], [-2.15, 0.3, -0.45]] };
  },
  // Flat wedge with a butterfly-shaped rear wing
  querfalter(o) {
    const ws = wheels(1.35, -1.3, 0.92, 0.36, 0.34, 0.4, 0.42);
    o.p.loft([sec(-2, 0.94, 0.4, 0.92, 0.9, 0.86), sec(-1.2, 1, 0.24, 0.94), sec(-0.3, 0.9, 0.2, 0.84), sec(0.9, 0.96, 0.2, 0.72), sec(1.8, 0.94, 0.2, 0.52), sec(2.2, 0.8, 0.2, 0.34)]);
    cabin(o, 0.82, 1.18, [-1.5, -0.6, 0.15, 1.15], 0.76, 0.58, 0.06);
    for (const s of [1, -1]) {
      o.p.quad([-1.65, 1.5, 0], [-2.2, 1.44, 0], [-2.45, 1.72, s * 1.12], [-1.55, 1.72, s * 1.12]).quad([-2.2, 1.46, 0], [-1.65, 1.52, 0], [-1.55, 1.74, s * 1.12], [-2.45, 1.74, s * 1.12]);
      o.t.color(BLACK).box(-1.9, 1.2, s * 0.45, 0.35, 0.6, 0.06).color(0xf7f3e8).box(-2, 1.66, s * 1.13, 0.9, 0.34, 0.05);
      o.t.color(BLACK).box(-0.75, 0.55, s * 0.95, 0.7, 0.3, 0.12);
    }
    o.t.color(0x26282e).box(2.1, 0.17, 0, 0.5, 0.06, 1.9).box(-2, 0.32, 0, 0.3, 0.2, 1.5).color(0xf7f3e8).quad([0.95, 0.735, 0.7], [1.75, 0.56, 0.25], [1.75, 0.56, 0], [0.95, 0.735, 0.35]);
    lamps(o, 1.98, 0.45, 0.62, 0.09, 0.42); o.b.color(0xffffff).box(-2.02, 0.76, 0, 0.08, 0.09, 1.6); arches(o, ws, 0.98);
    return { wheels: ws, exhausts: [[-2.15, 0.38, 0.2], [-2.15, 0.38, -0.2]] };
  },
  // Streamlined boat-tail with a keel fin
  kielwasser(o) {
    const ws = wheels(1.35, -1.15, 0.88, 0.37, 0.32);
    o.p.loft([sec(-2.35, 0.28, 0.46, 0.7), sec(-1.6, 0.8, 0.28, 0.92), sec(-0.6, 0.97, 0.22, 0.92), sec(0.9, 0.97, 0.22, 0.86), sec(1.7, 0.88, 0.24, 0.72), sec(2.2, 0.5, 0.34, 0.54)]);
    cabin(o, 0.88, 1.28, [-1.9, -0.55, 0.35, 1.1], 0.74, 0.55);
    o.p.quad([-2.35, 0.7, 0.03], [-0.6, 1.36, 0.03], [-1.9, 1.5, 0.03], [-2.4, 1.42, 0.03]).quad([-0.6, 1.36, -0.03], [-2.35, 0.7, -0.03], [-2.4, 1.42, -0.03], [-1.9, 1.5, -0.03]);
    for (const s of [1, -1]) { o.t.color(0xf7f3e8).box(0.1, 0.5, s * 0.965, 2.2, 0.1, 0.05).color(STEEL).box(1.9, 0.44, s * 0.34, 0.5, 0.05, 0.05); }
    o.t.color(0x26282e).box(0, 0.22, 0, 2.6, 0.1, 1.94); lamps(o, 1.96, 0.62, 0.46, 0.12, 0.28); tail(o, -2, 0.72, 0.42, 0.14, 0.2); arches(o, ws, 0.97);
    return { wheels: ws, exhausts: [[-2.3, 0.42, 0]] };
  },
  // Heavy pick-up with a beard-like ram
  rammbart(o) {
    const ws = wheels(1.4, -1.35, 0.96, 0.48, 0.42);
    o.p.loft([sec(-2.2, 1, 0.5, 1.12, 0.94, 0.9), sec(-0.35, 1.04, 0.44, 1.16, 0.94, 0.9), sec(0.95, 1.04, 0.44, 1.2, 0.94, 0.88), sec(1.95, 1, 0.46, 1.1, 0.94, 0.88), sec(2.08, 0.92, 0.55, 1)]);
    cabin(o, 1.18, 1.78, [-0.5, -0.35, 0.55, 0.95], 0.92, 0.8);
    o.t.color(BLACK).box(-1.32, 1.14, 0, 1.55, 0.05, 1.6); o.p.box(-1.32, 1.24, 0.92, 1.7, 0.18, 0.14).box(-1.32, 1.24, -0.92, 1.7, 0.18, 0.14).box(-2.14, 1.24, 0, 0.12, 0.18, 1.8);
    o.t.color(0x6b4a2f).tube(-1.3, 1.36, 0.35, 0.22, 1.2, 'x', 8).tube(-1.3, 1.36, -0.3, 0.22, 1.2, 'x', 8);
    for (let i = -3; i <= 3; i++) o.t.color(STEEL).box(2.24, 0.62 - (3 - Math.abs(i)) * 0.07, i * 0.27, 0.16, 0.66 + (3 - Math.abs(i)) * 0.08, 0.13);
    o.t.box(2.2, 0.95, 0, 0.12, 0.12, 2).color(0x33363d).box(0, 0.46, 0, 4, 0.2, 2.1);
    for (const s of [1, -1]) o.t.color(STEEL).cyl(-0.48, 1, s * 0.86, 0.09, 0.09, 1.15, 8);
    lamps(o, 2.06, 0.86, 0.72, 0.22, 0.3); tail(o, -2.22, 0.9, 0.86, 0.36, 0.18); arches(o, ws, 1.04);
    return { wheels: ws, exhausts: [[-0.5, 2.15, 0.86], [-0.5, 2.15, -0.86]] };
  },
  // Low four-door with light bars and underglow
  nachtschicht(o) {
    const ws = wheels(1.42, -1.32, 0.9, 0.38, 0.34);
    o.p.loft([sec(-2.15, 0.86, 0.36, 0.94), sec(-1.8, 0.97, 0.24, 0.98), sec(-0.4, 0.98, 0.18, 0.92), sec(1, 0.98, 0.18, 0.86), sec(1.85, 0.95, 0.2, 0.72), sec(2.2, 0.82, 0.26, 0.6)]);
    cabin(o, 0.9, 1.3, [-1.7, -0.95, 0.35, 1.15], 0.84, 0.66, 0.07);
    o.t.color(0x15161b).box(2.12, 0.3, 0, 0.3, 0.14, 1.75).box(0, 0.18, 0, 2.2, 0.08, 1.98).box(-2.1, 0.32, 0, 0.2, 0.2, 1.5).box(-2.02, 1.04, 0, 0.34, 0.05, 1.7);
    o.l.color(0xd8f4ff).box(2.12, 0.58, 0, 0.12, 0.05, 1.5).box(2.05, 0.48, 0.68, 0.12, 0.1, 0.3).box(2.05, 0.48, -0.68, 0.12, 0.1, 0.3);
    o.b.color(0xffffff).box(-2.16, 0.8, 0, 0.06, 0.08, 1.66); arches(o, ws, 0.98);
    return { wheels: ws, exhausts: [[-2.25, 0.3, 0.55], [-2.25, 0.3, -0.55]], glow: 0x7a5cff };
  },
  // Long-nosed drag machine with an open V8
  donnerkeil(o) {
    const ws = wheels(1.7, -1.3, 0.84, 0.33, 0.24, 0.5, 0.52);
    o.p.loft([sec(-2.1, 0.8, 0.45, 0.98), sec(-1.6, 0.86, 0.32, 1.06), sec(-0.5, 0.84, 0.26, 0.98), sec(0.6, 0.78, 0.26, 0.84), sec(1.7, 0.66, 0.26, 0.7), sec(2.5, 0.36, 0.28, 0.46)]);
    cabin(o, 0.98, 1.36, [-1.6, -1.05, -0.35, 0.2], 0.72, 0.56);
    o.t.color(0x33363d).box(0.85, 0.94, 0, 0.9, 0.3, 0.7).color(STEEL).box(0.85, 1.14, 0, 0.6, 0.14, 0.4).box(0.85, 1.27, 0, 0.42, 0.16, 0.5).color(0xd83a2a).box(1.08, 1.27, 0, 0.05, 0.12, 0.42);
    for (const s of [1, -1]) { for (let i = 0; i < 4; i++) o.t.color(STEEL).tube(0.55 + i * 0.22, 0.86, s * 0.52, 0.06, 0.4, 'z', 6); o.t.color(STEEL).tube(-0.1, 0.42, s * 0.88, 0.09, 1.8, 'x', 7); }
    o.t.color(0xd83a2a).quad([1.3, 0.79, 0.12], [2.45, 0.49, 0.06], [2.45, 0.49, -0.06], [1.3, 0.79, -0.12]).box(-0.7, 1.46, 0, 0.72, 0.02, 0.24);
    o.p.box(-2.1, 1.36, 0, 0.5, 0.06, 1.9); o.t.color(BLACK).box(-2.05, 1.16, 0.5, 0.3, 0.4, 0.05).box(-2.05, 1.16, -0.5, 0.3, 0.4, 0.05);
    lamps(o, 2.36, 0.46, 0.24, 0.1, 0.14); tail(o, -2.12, 0.82, 0.55, 0.2, 0.3);
    return { wheels: ws, exhausts: [[-1.1, 0.42, 0.9], [-1.1, 0.42, -0.9]] };
  },
};
const ORDER = Object.keys(BODIES);
const bodies = new Map<string, Body>();
function getBody(specId: string): Body {
  let b = bodies.get(specId);
  if (b) return b;
  const o: Parts = { p: new GeoBuilder().color(0xffffff), t: new GeoBuilder(), l: new GeoBuilder(), b: new GeoBuilder() };
  const make = BODIES[specId] ?? BODIES[ORDER[[...specId].reduce((a, c) => a + c.charCodeAt(0), 0) % ORDER.length]!]!;
  const info = make(o);
  const paint = o.p.build(), trim = o.t.build();
  b = { paint, trim, lamps: o.l.build(), brakes: o.b.build(), mounts: mountsOf([paint, trim], info.wheels[0]!.x, info.wheels[2]!.x), dented: [], ...info };
  bodies.set(specId, b);
  return b;
}
/** Copy of a body part with dents and scratches. The shift depends only on the place, so neighbouring panels stay closed. */
function dent(from: THREE.BufferGeometry, depth: number): THREE.BufferGeometry {
  const g = from.clone(), p = g.getAttribute('position'), c = g.getAttribute('color');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = Math.max(0, Math.sin(x * 2.9 + 0.7) * Math.cos(z * 2.3 + y * 1.7 + 0.4) + 0.45 * Math.sin(y * 5.1 + x * 4.3 + z * 1.9));
    p.setXYZ(i, x - Math.sign(x) * k * depth * Math.min(1, Math.abs(x) / 1.4), y - k * depth * Math.min(1, Math.max(0, y - 0.4)), z - Math.sign(z) * k * depth * 1.1 * Math.min(1, Math.abs(z)));
    const dark = 1 - Math.min(0.62, k * depth * 2.3); c.setXYZ(i, c.getX(i) * dark, c.getY(i) * dark, c.getZ(i) * dark);
  }
  g.computeVertexNormals(); return g;
}
const DENTS = [0, 0.16, 0.27, 0.42];
/** Body for a damage stage: 0 whole, 1 dents, 2 heavy dents, 3 wreck. */
function dentedBody(b: Body, stage: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  return stage === 0 ? [b.paint, b.trim] : b.dented[stage] ??= [dent(b.paint, DENTS[stage]!), dent(b.trim, DENTS[stage]!)];
}
const wheelCache = new Map<string, THREE.BufferGeometry>();
function wheelGeo(r: number, w: number): THREE.BufferGeometry {
  const k = `${r}/${w}`; let g = wheelCache.get(k);
  if (!g) {
    const b = new GeoBuilder().color(0x202227).tube(0, 0, 0, r, w, 'z', 14).color(STEEL).tube(0, 0, 0, r * 0.62, w + 0.03, 'z', 10).color(0x3a3d44);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283; for (const s of [1, -1]) b.box(Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36, s * (w / 2 + 0.02), r * 0.17, r * 0.17, 0.02); }
    wheelCache.set(k, g = b.build());
  }
  return g;
}
const flameGeo = new GeoBuilder().color(0x4fc8ff).cyl(0, 0, 0, 0.17, 0, 1.5, 8, false).color(0xfff6d0).cyl(0, 0, 0, 0.1, 0, 0.8, 8, false).build().rotateZ(Math.PI / 2);
/** Flames that lick out of the bonnet. */
const blazeGeo = new GeoBuilder().color(0xff5a1a).cyl(0, 0, 0, 0.34, 0, 1.15, 6, false).color(0xe8413c).cyl(-0.4, 0, 0.3, 0.24, 0, 0.8, 5, false).cyl(-0.35, 0, -0.3, 0.26, 0, 0.9, 5, false).color(0xffd34a).cyl(0.24, 0, 0.05, 0.22, 0, 0.75, 5, false).cyl(-0.1, 0, 0.36, 0.17, 0, 0.6, 5, false).build();
const blobGeo = new THREE.PlaneGeometry(5.4, 3).rotateX(-Math.PI / 2);

export interface CarLook { steer: number; braking: boolean; nitro: boolean; speed: number; lateral: number; accel: number; damage: number; lightsOn: boolean; wreck?: boolean; protect?: boolean }

/** One car: body, wheels, lamps, flames, optional name tag. */
export class CarModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly wheels: Wheel[];
  readonly exhausts: [number, number, number][];
  private readonly mats: THREE.Material[] = [];
  private readonly spin: THREE.Mesh[] = [];
  private readonly steerable: THREE.Object3D[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly brakeMat: THREE.MeshBasicMaterial;
  private readonly paintMat: THREE.MeshPhongMaterial;
  private readonly tag: THREE.Sprite | null = null;
  private readonly shape: { paint: THREE.Mesh[]; trim: THREE.Mesh; lamps: THREE.Mesh };
  private readonly data: Body;
  private readonly hubs: THREE.Group[] = [];
  private readonly gear: THREE.BufferGeometry | null = null;
  private readonly blaze: THREE.Mesh;
  private stage = 0; private clock = 0;
  private roll = 0; private pitch = 0;

  constructor(specId: string, readonly color: number, o: { name?: string; ghost?: boolean; dot?: THREE.Texture; silhouette?: boolean; gear?: Loadout['gear'] } = {}) {
    const b = this.data = getBody(specId);
    this.wheels = b.wheels; this.exhausts = b.exhausts;
    const fade = o.ghost ? { transparent: true, opacity: 0.38, depthWrite: false } : {};
    const mat = <T extends THREE.Material>(m: T): T => { this.mats.push(m); return m; };
    this.paintMat = mat(new THREE.MeshPhongMaterial({ color, vertexColors: true, shininess: 70, specular: 0x777777, flatShading: true, ...fade }));
    const trim = mat(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: 0x555b66, flatShading: true, ...fade }));
    const lamp = mat(new THREE.MeshBasicMaterial({ vertexColors: true, ...fade }));
    this.brakeMat = mat(new THREE.MeshBasicMaterial({ color: 0x8a1512, ...fade }));
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      const k = new THREE.Mesh(g, m); k.castShadow = !o.ghost; k.renderOrder = 9; k.userData.sharedGeometry = true; parent.add(k); return k;
    };
    this.shape = { paint: [mesh(b.paint, this.paintMat, this.body)], trim: mesh(b.trim, trim, this.body), lamps: mesh(b.lamps, lamp, this.body) }; mesh(b.brakes, this.brakeMat, this.body);
    if (o.gear && (this.gear = gearGeometry(o.gear, b.mounts))) mesh(this.gear, trim, this.body);
    if (o.silhouette) {
      // Shows the own car as a flat shape while a bridge or building hides it.
      const s = mat(new THREE.MeshBasicMaterial({ color: 0xffb347, depthFunc: THREE.GreaterDepth, depthWrite: false }));
      const k = mesh(b.paint, s, this.body); k.renderOrder = 8; k.castShadow = false; this.shape.paint.push(k);
    }
    this.root.add(this.body);
    for (const w of b.wheels) {
      const hub = new THREE.Group(); hub.position.set(w.x, w.r, w.z); this.root.add(hub); this.hubs.push(hub);
      this.spin.push(mesh(wheelGeo(w.r, w.w), trim, hub)); if (w.front) this.steerable.push(hub);
    }
    const flame = mat(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    for (const e of b.exhausts) { const f = mesh(flameGeo, flame, this.body); f.position.set(...e); f.castShadow = false; f.visible = false; f.renderOrder = 12; this.flames.push(f); }
    this.blaze = mesh(blazeGeo, lamp, this.body); this.blaze.position.set(b.mounts.front[0] + 0.15, b.mounts.front[1] - 0.1, 0); this.blaze.castShadow = false; this.blaze.visible = false;
    if (o.dot && !o.ghost) {
      const under = mat(new THREE.MeshBasicMaterial({ map: o.dot, color: b.glow ?? 0x000000, transparent: true, opacity: b.glow ? 0.75 : 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -14 }));
      const k = mesh(blobGeo, under, this.root); k.position.y = 0.05; k.castShadow = false; k.renderOrder = 7; if (b.glow) k.scale.set(1.12, 1, 1.35);
    }
    if (o.name) {
      const m = mat(new THREE.SpriteMaterial({ map: nameTexture(o.name, color), depthTest: false, transparent: true, fog: false }));
      const s = this.tag = new THREE.Sprite(m); s.scale.set(6.4, 1.4, 1); s.position.y = 3.6; s.renderOrder = 30; this.root.add(s);
    }
  }
  setTagScale(k: number): void { if (this.tag) { this.tag.visible = k > 0; this.tag.scale.set(6.4 * k, 1.4 * k, 1); } }

  /** `slope` = nose-up angle of the ground. */
  place(x: number, y: number, h: number, heading: number, slope: number): void {
    this.root.position.set(x, h, -y);
    this.root.rotation.set(0, heading, slope, 'YZX');
  }
  /** 0 whole, 1 dents, 2 heavy dents, 3 wreck. */
  private setStage(stage: number): void {
    if (stage === this.stage) return;
    this.stage = stage;
    const [paint, trim] = dentedBody(this.data, stage), dead = stage === 3;
    for (const m of this.shape.paint) m.geometry = paint;
    this.shape.trim.geometry = trim; this.shape.lamps.visible = stage < 2;
    this.hubs.forEach((k, i) => { const w = this.wheels[i]!; k.rotation.x = dead ? Math.sign(w.z) * (0.5 + i * 0.12) : 0; k.position.set(w.x, dead ? w.r * 0.8 : w.r, w.z + (dead ? Math.sign(w.z) * 0.18 : 0)); });
  }
  update(dt: number, l: CarLook): void {
    this.setStage(l.wreck ? 3 : l.damage >= 0.6 ? 2 : l.damage >= 0.3 ? 1 : 0);
    this.clock += dt;
    this.blaze.visible = !!l.wreck || l.damage >= 0.85;
    if (this.blaze.visible) { this.blaze.scale.set(1.35, 1.15 + 0.3 * Math.sin(this.clock * 31) + 0.2 * Math.sin(this.clock * 47), 1); this.blaze.rotation.y = this.clock * 5; }
    // Freshly returned cars blink.
    this.body.visible = !l.protect || this.clock % 0.24 < 0.16;
    for (const k of this.hubs) k.visible = this.body.visible;
    if (l.wreck) { this.body.rotation.set(0.12, 0, -0.07); this.body.position.y = -0.14; for (const f of this.flames) f.visible = false; this.brakeMat.color.setHex(0x240c0a); this.paintMat.color.setHex(this.color).multiplyScalar(0.24); this.paintMat.shininess = 2; return; }
    const k = Math.min(1, dt * 9);
    this.roll += (Math.max(-0.13, Math.min(0.13, l.lateral * 0.011)) - this.roll) * k;
    this.pitch += (Math.max(-0.07, Math.min(0.07, l.accel * 0.004)) - this.pitch) * k;
    this.body.rotation.set(this.roll, 0, this.pitch);
    this.body.position.y = Math.abs(this.roll) * 0.25 + (l.speed > 1 ? Math.random() * 0.012 : 0);
    this.spin.forEach((m, i) => { m.rotation.z -= (l.speed / this.wheels[i]!.r) * dt; });
    for (const s of this.steerable) s.rotation.y += (l.steer * 0.5 - s.rotation.y) * Math.min(1, dt * 14);
    this.brakeMat.color.setHex(l.braking ? 0xff4a38 : l.lightsOn ? 0xb01c18 : 0x8a1512);
    for (const f of this.flames) { f.visible = l.nitro; if (l.nitro) f.scale.set(0.75 + Math.random() * 0.6, 0.9 + Math.random() * 0.5, 0.9 + Math.random() * 0.5); }
    // Damage dulls and darkens the paint.
    this.paintMat.color.setHex(this.color).multiplyScalar(1 - l.damage * 0.45); this.paintMat.shininess = 70 * (1 - l.damage) + 4;
  }
  dispose(): void {
    this.root.removeFromParent();
    (this.tag?.material.map as THREE.Texture | undefined)?.dispose();
    for (const m of this.mats) m.dispose();
    this.gear?.dispose();
  }
}
