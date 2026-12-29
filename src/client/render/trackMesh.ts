import * as THREE from 'three';
import { rampRise, type TrackGeometry, type TrackSample } from '../../shared/sim/track';
import { clamp, hashString, rng } from '../logic';
import { cells, finish, GeoBuilder, type V3 } from './builder';
import type { Field } from './field';
import { solidMaterial } from './materials';
import { asphaltTexture, bannerTexture, chevronTexture, DECALS, decalTexture, fringeTexture, gravelTexture, groundTexture, iceTexture, waveTexture } from './textures';
import type { ThemeLook } from './themes';

/** World point at a lateral offset (left positive) and lift, in three.js coordinates. */
export const at = (s: TrackSample, off: number, lift = 0): V3 => [s.x - Math.sin(s.heading) * off, s.h + lift, -(s.y + Math.cos(s.heading) * off)];
/** Size of the map squares into which long meshes are cut. */
const CELL = 110;
type RGBA = [number, number, number, number];

/**
 * Strip following the centre line with several columns across. `cols` gives lateral offset and lift per column from left to right
 * or null where the strip pauses; `tint` the colour (alpha = finish) per column. Neighbouring rows share vertices, so light runs smoothly along it.
 */
function strip(geom: TrackGeometry, cols: (s: TrackSample, i: number) => [off: number, lift: number][] | null, uvScale: number, tint?: (s: TrackSample, i: number, off: number, c: number) => RGBA, uv?: (s: TrackSample, off: number, c: number) => [number, number]): THREE.BufferGeometry | null {
  const S = geom.samples, n = S.length, pos: number[] = [], tex: number[] = [], col: number[] = [], idx: number[] = [], rowOf: (number | null)[] = [];
  let w = 0;
  const row = (i: number, dist: number, k = i): boolean => {
    const s = S[k]!, c = cols(s, k); if (!c) { rowOf.push(null); return false; }
    w = c.length; rowOf.push(pos.length / 3);
    c.forEach(([off, lift], j) => { pos.push(...at(s, off, lift)); tex.push(...(uv ? uv({ ...s, dist }, off, j) : [off / uvScale, dist / uvScale])); if (tint) col.push(...tint(s, k, off, j)); });
    return true;
  };
  for (let i = 0; i < n; i++) row(i, S[i]!.dist);
  row(n, geom.length, 0);
  for (let i = 0; i < n; i++) {
    const a = rowOf[i], b = rowOf[i + 1]; if (a == null || b == null) continue;
    for (let j = 0; j + 1 < w; j++) { const l = a + j, r = l + 1, L = b + j, R = L + 1; idx.push(r, R, L, r, L, l); }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  if (tint) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

type Add = (g: THREE.BufferGeometry | null, m: THREE.Material, layer?: number, cast?: boolean) => void;

export function buildTrack(geom: TrackGeometry, look: ThemeLook, field: Field, rich: boolean): THREE.Group {
  const group = new THREE.Group(), S = geom.samples, n = S.length;
  const add: Add = (g, m, layer = 0, cast = false) => {
    if (!g) { m.dispose(); return; }
    // Stacked flat layers are separated by polygon offset as well as by a small lift.
    m.polygonOffset = layer !== 0; m.polygonOffsetFactor = -layer; m.polygonOffsetUnits = -layer * 2;
    group.add(...cells(g, m, CELL, (k) => { k.receiveShadow = true; k.castShadow = cast; k.renderOrder = layer; }));
  };
  // Tyre wear: the line most cars take, from the bends within the next metres.
  const line = S.map((s, i) => { let c = 0; for (let j = -14; j <= 14; j++) c += S[(i + j + n) % n]!.curvature; return clamp(c / 29 * 95, -1, 1) * (s.width / 2 - 2.6); });
  const wet = look.wet ?? 0, noise = field.noise.bind(field);
  const shares = [1, 0.8, 0.62, 0.46, 0.3, 0.15, 0, -0.15, -0.3, -0.46, -0.62, -0.8, -1];
  const road = (color: number, rough: number, wear: number) => {
    const c = new THREE.Color(color);
    return (s: TrackSample, i: number, off: number): RGBA => {
      const [x, , z] = at(s, off), q = noise(x * 5 + 40, z * 5), big = noise(x * 1.7, z * 1.7 + 90), edge = clamp((s.width / 2 - Math.abs(off)) / 1.6, 0, 1);
      const track = Math.exp(-(((Math.abs(off - line[i]!) - 0.85) / 0.75) ** 2)) + 0.45 * Math.exp(-(((off - line[i]!) / 2.6) ** 2));
      const puddle = wet ? clamp((q * 0.6 + big * 0.7 - 0.94 + wet * 0.5) * 5, 0, 1) * (0.4 + 0.6 * edge) : 0;
      const k = (0.9 + (q - 0.5) * 0.24 + (big - 0.5) * 0.2) * (0.84 + 0.16 * edge) * (1 - track * wear) * (1 - puddle * 0.42);
      return [c.r * k, c.g * k, c.b * k, finish(rough - track * wear * 0.6 - puddle * (rough - 0.09))];
    };
  };
  const surface = (kind: string, scale: number, m: THREE.Material, tint: (s: TrackSample, i: number, off: number) => RGBA) => add(strip(geom, (s) => (s.surface === kind ? shares.map((k): [number, number] => [k * s.width / 2, 0]) : null), scale, tint), m);
  surface('asphalt', 5, solidMaterial(rich, { map: asphaltTexture() }), road(new THREE.Color(look.road).multiplyScalar(look.night ? 1.15 : 1.35).getHex(), 0.9, 0.24));
  surface('gravel', 5, solidMaterial(rich, { map: gravelTexture() }), road(look.barrier === 'fence' ? 0xc89560 : 0xb09a7c, 1, 0.16));
  surface('ice', 14, solidMaterial(rich, { map: iceTexture() }), road(0xb4dcf2, 0.16, 0.08));
  // Verges: a shallow bank with grass or slabs, darker where it meets the barrier
  const vc = new THREE.Color(look.verge);
  const verge = (side: 1 | -1) => add(strip(geom, (s) => {
    const a = s.width / 2 - 0.05, b = (side > 0 ? s.barrierL : s.barrierR) + 0.4, c: [number, number][] = [[a, -0.03], [a + (b - a) * 0.3, -0.015], [Math.max(a + 0.02, b - 1.5), -0.02], [Math.max(a + 0.04, b - 0.6), -0.02], [b, -0.03]];
    return side > 0 ? c.reverse() : c.map(([o, l]): [number, number] => [-o, l]);
  }, 12, (s, _i, off) => {
    const [x, , z] = at(s, off), wall = (side > 0 ? s.barrierL : s.barrierR) - Math.abs(off), k = (0.86 + (noise(x * 4, z * 4) - 0.5) * 0.36) * (0.62 + 0.38 * clamp(wall / 1.3, 0, 1));
    return [vc.r * k, vc.g * k, vc.b * k, finish(0.95)];
  }), solidMaterial(rich, { map: groundTexture(look.floor), mottle: 12 }));
  verge(1); verge(-1);

  const paved = (s: TrackSample) => s.surface !== 'gravel';
  buildMarkings(geom, look, field, rich, add);
  // Sand, snow or moss creeping onto the road
  const fc = new THREE.Color(look.verge).multiplyScalar(0.9), spill = look.spill ?? 0.8;
  for (const side of [1, -1] as const) add(strip(geom, (s) => { const e = side * (s.width / 2 + 0.1), i = side * (s.width / 2 - spill); return side > 0 ? [[e, 0.008], [i, 0.008]] : [[i, 0.008], [e, 0.008]]; }, 1, () => [fc.r, fc.g, fc.b, 1], (s, _o, c) => [s.dist / 6, (c === 0) === (side > 0) ? 0 : 1]),
    solidMaterial(rich, { map: fringeTexture(), transparent: true, depthWrite: false, roughness: 1 }), 1);

  const solid = new GeoBuilder().bevel(0.05);
  buildKerbs(geom, look, paved, solid);
  buildBarriers(geom, look, field, solid);
  buildDecks(geom, look, field, solid);
  buildStart(geom, look, group, solid, rich, add);
  buildHazards(geom, look, group, solid, add, rich);
  add(solid.build(), solidMaterial(rich), 0, true);
  return group;
}

/** Lines, grid boxes and traces of use. */
function buildMarkings(geom: TrackGeometry, look: ThemeLook, field: Field, rich: boolean, add: Add): void {
  const S = geom.samples, n = S.length, pos: number[] = [], col: number[] = [], c = new THREE.Color(look.line);
  const quad = (a: V3, b: V3, d: V3, e: V3, k: number) => { for (const p of [a, b, d, a, d, e]) { pos.push(...p); col.push(c.r * k, c.g * k, c.b * k, finish(0.55)); } };
  const bar = (i: number, l: number, r: number) => { const a = S[i]!, b = S[(i + 1) % n]!, q = field.noise(a.x * 9, a.y * 9); quad(at(a, r, 0.012), at(b, r, 0.012), at(b, l, 0.012), at(a, l, 0.012), 0.72 + q * 0.28); };
  for (let i = 0; i < n; i++) {
    const s = S[i]!; if (s.surface === 'gravel') continue;
    bar(i, s.width / 2 - 0.35, s.width / 2 - 0.6); bar(i, -s.width / 2 + 0.6, -s.width / 2 + 0.35);
    if (s.surface === 'asphalt' && i % 6 < 2 && i > 6 && i < n - 30) bar(i, 0.13, -0.13);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  add(g, solidMaterial(rich, { emissive: look.night ? look.line : 0, emissiveIntensity: look.night ? 0.35 : 0 }), 2);

  const r = rng(hashString(geom.def.id) + 5), P: number[] = [], U: number[] = [];
  const mark = (kind: number, dist: number, off: number, length: number, width: number, turn: number) => {
    const N = length > 4 ? 3 : 1, u0 = (kind % 4) / 4, v0 = 1 - (Math.floor(kind / 4) + 1) / 2, ca = Math.cos(turn), sa = Math.sin(turn);
    const Q = (u: number, v: number): V3 => { const f = (u - 0.5) * length, l = (v - 0.5) * width; return at(geom.at((dist + f * ca - l * sa) / geom.length), off + f * sa + l * ca, 0.01); };
    for (let k = 0; k < N; k++) { const a = k / N, b = (k + 1) / N; for (const [u, v] of [[a, 0], [b, 0], [b, 1], [a, 0], [b, 1], [a, 1]] as const) { P.push(...Q(u, v)); U.push(u0 + (0.01 + u * 0.98) / 4, v0 + (0.01 + v * 0.98) / 2); } }
  };
  const town = look.floor === 'slab';
  for (let d = 9; d < geom.length - 6; d += 5 + r() * 9) {
    const s = geom.at(d / geom.length); if (s.surface !== 'asphalt') continue;
    const half = s.width / 2 - 1.6, off = (r() - 0.5) * 2 * half, v = r();
    if (Math.abs(s.curvature) > 0.012 && v < 0.5) mark(DECALS.skid, d, off * 0.6, 8, 3, (r() - 0.5) * 0.3 * Math.sign(s.curvature));
    else if (v < 0.22) mark(DECALS.crackA, d, off, 5 + r() * 3, 2.6, r() * 3);
    else if (v < 0.4) mark(DECALS.crackB, d, off, 4 + r() * 3, 4, r() * 3);
    else if (v < 0.6) mark(DECALS.patch, d, off, 3 + r() * 5, 1.8 + r() * 1.6, 0);
    else if (v < 0.76) mark(DECALS.drips, d, off, 4, 3, r() * 6);
    else if (v < 0.86) mark(DECALS.stain, d, off, 3 + r() * 4, 2 + r() * 2, r() * 3);
    else if (town) mark(v < 0.93 ? DECALS.manhole : DECALS.drain, d, v < 0.93 ? off : Math.sign(off) * (half + 0.55), v < 0.93 ? 1.3 : 1.2, v < 0.93 ? 1.3 : 0.9, 0);
  }
  if (!P.length) return;
  const t = new THREE.BufferGeometry();
  t.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); t.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); t.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  t.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 4).fill(1), 4));
  add(t, solidMaterial(rich, { map: decalTexture(), transparent: true, depthWrite: false, roughness: 0.8 }), 1);
}

/** Raised kerbs on both sides of bends. */
function buildKerbs(geom: TrackGeometry, look: ThemeLook, paved: (s: TrackSample) => boolean, b: GeoBuilder): void {
  const S = geom.samples, n = S.length;
  const bend = S.map((_, i) => { let k = 0; for (let j = -5; j <= 5; j++) k = Math.max(k, Math.abs(S[(i + j + n) % n]!.curvature)); return k > 0.017; });
  const shape: [number, number][] = [[-0.34, 0.005], [-0.2, 0.055], [0.1, 0.075], [0.55, 0.085], [0.72, 0.06], [0.82, -0.12]];
  for (const side of [1, -1] as const) for (let i = 0; i < n; i++) {
    const s = S[i]!, t = S[(i + 1) % n]!; if (!bend[i] || !bend[(i + 1) % n] || !paved(s) || !paved(t)) continue;
    const m = { ...s, x: (s.x + t.x) / 2, y: (s.y + t.y) / 2, h: (s.h + t.h) / 2 };
    // Two short stones per metre pair keep the pattern lively and the joints visible.
    for (const [k, a, c] of [[0, s, m], [1, m, t]] as const) {
      b.color(look.kerb[(i + (k ? 1 : 0)) % 2]!, 0.94).gloss(0.5);
      const P = (q: TrackSample, j: number): V3 => at(q, side * (q.width / 2 + shape[j]![0]), shape[j]![1]);
      for (let j = 0; j + 1 < shape.length; j++) if (side > 0) b.quad(P(a, j), P(c, j), P(c, j + 1), P(a, j + 1)); else b.quad(P(c, j), P(a, j), P(a, j + 1), P(c, j + 1));
    }
  }
}

function buildBarriers(geom: TrackGeometry, look: ThemeLook, field: Field, b: GeoBuilder): void {
  const S = geom.samples, n = S.length, [c0, c1] = look.barrierColors, kind = look.barrier;
  for (const side of [1, -1] as const) {
    const inner = (s: TrackSample) => (side > 0 ? s.barrierL : s.barrierR);
    const P = (s: TrackSample, p: readonly [number, number]): V3 => at(s, side * (inner(s) + p[0]), p[1]);
    // Cross-section as [outward, up]; the inner face stands on the simulated barrier line.
    const run = (a: TrackSample, c: TrackSample, prof: readonly (readonly [number, number])[], caps = false) => {
      for (let k = 0; k + 1 < prof.length; k++) { const A = P(a, prof[k]!), B = P(c, prof[k]!), C = P(c, prof[k + 1]!), D = P(a, prof[k + 1]!); if (side > 0) b.quad(A, B, C, D); else b.quad(B, A, D, C); }
      if (caps) for (const [q, f] of [[a, side > 0], [c, side < 0]] as const) for (let k = 1; k + 1 < prof.length; k++) { const A = P(q, prof[0]!), B = P(q, prof[k]!), C = P(q, prof[k + 1]!); if (f) b.tri(A, B, C); else b.tri(A, C, B); }
    };
    const part = (s: TrackSample, t: TrackSample, u: number): TrackSample => ({ ...s, x: s.x + (t.x - s.x) * u, y: s.y + (t.y - s.y) * u, h: s.h + (t.h - s.h) * u, barrierL: s.barrierL + (t.barrierL - s.barrierL) * u, barrierR: s.barrierR + (t.barrierR - s.barrierR) * u });
    for (let i = 0; i < n; i++) {
      const s = S[i]!, t = S[(i + 1) % n]!;
      if (kind === 'block') {
        // Concrete elements of 4 m with a coloured rubber top and a gap between them
        const first = i % 2 === 0, last = i % 2 === 1 || i === n - 1, a = first ? part(s, t, 0.03) : s, c = last ? part(s, t, 0.97) : t, alt = Math.floor(i / 2) % 2;
        const cap = first || last, body: [number, number][] = [[0, -0.1], [0, 0.16], [0.14, 0.34], [0.2, 0.78], [0.55, 0.78], [0.61, 0.34], [0.75, 0.16], [0.75, -0.9]];
        b.color(look.concrete ?? 0xbdb8ae).gloss(0.9); run(a, c, body, cap);
        b.color(alt ? c0 : c1).gloss(0.5); run(a, c, [[0.17, 0.76], [0.17, 0.9], [0.23, 0.98], [0.52, 0.98], [0.58, 0.9], [0.58, 0.76]], cap);
      } else if (kind === 'rail') {
        const alt = Math.floor(i / 2) % 14 === 0; b.color(alt ? c1 : c0); if (alt) b.gloss(0.5); else b.gloss(0.38, true);
        run(s, t, [[0.09, 0.42], [0.0, 0.5], [0.0, 0.6], [0.1, 0.68], [0.1, 0.73], [0.0, 0.8], [0.0, 0.9], [0.09, 0.98], [0.13, 0.98], [0.13, 0.42]]);
        if (i % 2 === 0) { const q = P(s, [0.27, 0]); b.color(0x7f868c).gloss(0.5, true).bevel(0).box(q[0], q[1] + 0.2, q[2], 0.12, 1.5, 0.2, 1, s.heading); const e = P(s, [0.17, 0]); b.box(e[0], e[1] + 0.71, e[2], 0.1, 0.24, 0.16, 1, s.heading); }
      } else if (kind === 'bank') {
        // Wind-packed snow of uneven height
        const h = (q: TrackSample) => 0.85 + field.noise(q.x * 6, q.y * 6) * 0.55, prof = (q: TrackSample): [number, number][] => { const k = h(q); return [[0, -0.1], [0.06, 0.32 * k], [0.28, 0.72 * k], [0.7, 0.98 * k], [1.25, 0.92 * k], [1.9, 0.5 * k], [2.7, -0.6]]; };
        b.color(c0, 0.97).gloss(0.8); const A = prof(s), C = prof(t);
        for (let k = 0; k + 1 < A.length; k++) { if (k === 4) b.color(c1).gloss(0.9); const a = P(s, A[k]!), d = P(s, A[k + 1]!), e = P(t, C[k]!), f = P(t, C[k + 1]!); if (side > 0) b.quad(a, e, f, d); else b.quad(e, a, d, f); }
        // Marker poles
        if (i % 6 === 0) { const q = P(s, [0.8, 0]); b.color(0xd8402f).cyl(q[0], q[1] + 0.6, q[2], 0.05, 0.05, 1.3, 6).color(0xf7f3e8).cyl(q[0], q[1] + 1.5, q[2], 0.055, 0.055, 0.2, 6); }
      } else {
        // Two wooden rails on posts
        for (const [y, c] of [[0.42, c0], [0.8, c1]] as const) { b.color(c).gloss(0.85); run(s, t, [[0, y - 0.09], [0, y + 0.09], [0.09, y + 0.09], [0.09, y - 0.09], [0, y - 0.09]]); }
        if (i % 2 === 0) { const q = P(s, [0.19, 0]); b.color(c0, 0.86).gloss(0.9).bevel(0.03).box(q[0], q[1] + 0.25, q[2], 0.2, 1.6, 0.2, 1, s.heading).color(c1).box(q[0], q[1] + 1.07, q[2], 0.24, 0.06, 0.24, 0.7, s.heading); }
      }
      // Skirt hiding the gap to the terrain
      const e0 = P(s, [0.4, -0.03]), e1 = P(t, [0.4, -0.03]), d0: V3 = [e0[0], e0[1] - 1.1, e0[2]], d1: V3 = [e1[0], e1[1] - 1.1, e1[2]];
      b.color(look.verge, 0.8); if (side > 0) b.quad(d1, d0, e0, e1); else b.quad(d0, d1, e1, e0);
    }
  }
  b.bevel(0.03);
  // Arrow boards on the outside of tight bends
  for (let i = 0; i < n; i += 5) {
    const s = S[i]!;
    if (Math.abs(s.curvature) < 0.03) continue;
    const side = s.curvature > 0 ? -1 : 1, [x, y, z] = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 1.1));
    if (field.clearance(x, -z, 10) < 0.2) continue;
    const c = Math.cos(s.heading), sn = Math.sin(s.heading);
    // u = driving direction, v = up, w = towards the road
    const Q = (u: number, v: number, w: number): V3 => [x + c * u + sn * side * w, y + v, z - sn * u + c * side * w];
    const face = (p: V3, q: V3, e: V3, f: V3) => { b.quad(p, q, e, f).quad(f, e, q, p); };
    b.color(0x3b3e45).gloss(0.5).box(x, y + 1.6, z, 2.35, 1.2, 0.1, 1, s.heading); for (const u of [-0.8, 0.8]) { const q = Q(u, 0, -0.08); b.box(q[0], q[1] + 0.55, q[2], 0.1, 1.5, 0.1, 1, s.heading); }
    for (const w of [-0.057, 0.057]) {
      b.color(0xd83a2a).gloss(0.35); face(Q(-1.1, 1.05, w), Q(1.1, 1.05, w), Q(1.1, 2.15, w), Q(-1.1, 2.15, w)); b.color(0xffffff).gloss(0.35);
      const v = w * 1.12; for (const u of [-0.75, 0.05]) { face(Q(u, 1.2, v), Q(u + 0.35, 1.2, v), Q(u + 0.7, 1.6, v), Q(u + 0.35, 1.6, v)); face(Q(u + 0.35, 1.6, v), Q(u + 0.7, 1.6, v), Q(u + 0.35, 2, v), Q(u, 2, v)); }
    }
  }
}

function buildDecks(geom: TrackGeometry, look: ThemeLook, field: Field, b: GeoBuilder): void {
  const S = geom.samples, n = S.length;
  const gap = S.map((s) => Math.max(...[s.barrierL + 0.4, 0, -s.barrierR - 0.4].map((o) => { const p = at(s, o); return s.h - field.height(p[0], -p[2]); })));
  const concrete = look.night ? 0x59608a : 0xb4aea3, dark = look.night ? 0x3c4168 : 0x7d776e;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, s = S[i]!, t = S[j]!;
    if (Math.max(gap[i]!, gap[j]!) < 0.9) continue;
    const high = Math.min(gap[i]!, gap[j]!) > 3;
    const da = high ? 1.3 : gap[i]! + 0.4, db = high ? 1.3 : gap[j]! + 0.4;
    const la = at(s, s.barrierL + 0.8), lb = at(t, t.barrierL + 0.8), ra = at(s, -s.barrierR - 0.8), rb = at(t, -t.barrierR - 0.8), li = at(s, s.barrierL + 0.4), lj = at(t, t.barrierL + 0.4), ri = at(s, -s.barrierR - 0.4), rj = at(t, -t.barrierR - 0.4);
    const dn = (p: V3, d: number): V3 => [p[0], p[1] - d, p[2]];
    b.color(concrete).quad(dn(lb, db), dn(la, da), la, lb).quad(dn(ra, da), dn(rb, db), rb, ra).quad(li, lj, lb, la).quad(rj, ri, ra, rb);
    if (!high) continue;
    // Edge beam along the deck
    const lo = at(s, s.barrierL + 0.95), lp = at(t, t.barrierL + 0.95), ro = at(s, -s.barrierR - 0.95), rp = at(t, -t.barrierR - 0.95);
    b.color(concrete, 0.86).quad(dn(lp, 0.5), dn(lo, 0.5), lo, lp).quad(dn(ro, 0.5), dn(rp, 0.5), rp, ro).quad(la, lb, lp, lo).quad(rb, ra, ro, rp);
    b.color(dark).quad(dn(la, da), dn(lb, db), dn(rb, db), dn(ra, da));
    if (i % 6 === 0) for (const o of [s.barrierL - 0.8, -s.barrierR + 0.8]) {
      const p = at(s, o), ground = field.height(p[0], -p[2]);
      if (s.h - ground < 3) continue;
      // Pillars must not stand on the road below.
      let blocked = false;
      field.near(p[0], -p[2], 14, (q, _k, d) => { if (q.h < s.h - 3 && d < Math.max(q.barrierL, q.barrierR) + 0.8) blocked = true; });
      if (!blocked) b.color(concrete).cyl(p[0], ground - 1, p[2], 0.75, 0.75, s.h - ground - 1, 12, false).cyl(p[0], s.h - 2, p[2], 0.75, 1.25, 0.8, 12, false).box(p[0], ground, p[2], 2.2, 0.6, 2.2, 0.9, s.heading);
    }
  }
}

function buildStart(geom: TrackGeometry, look: ThemeLook, group: THREE.Group, g: GeoBuilder, rich: boolean, add: Add): void {
  const s = geom.at(0), b = new GeoBuilder();
  const slopeAt = (dist: number) => (geom.at((dist + 2) / geom.length).h - geom.at((dist - 2) / geom.length).h) / 4;
  /** Local frame: forward, left, up */
  const frame = (p: { x: number; y: number; h: number; heading: number }, slope: number) => {
    const c = Math.cos(p.heading), sn = Math.sin(p.heading);
    return (f: number, l: number, u: number): V3 => [p.x + c * f - sn * l, p.h + u + slope * f, -(p.y + sn * f + c * l)];
  };
  const P = frame(s, slopeAt(0));
  const cols = Math.round(s.width), w = s.width / cols;
  for (let r = 0; r < 3; r++) for (let i = 0; i < cols; i++) {
    const l = -s.width / 2 + i * w, f = -1.5 + r;
    b.color((r + i) % 2 ? 0xe9e4d8 : 0x1a1c22).gloss(0.5).quad(P(f, l, 0.025), P(f + 1, l, 0.025), P(f + 1, l + w, 0.025), P(f, l + w, 0.025));
  }
  for (let slot = 0; slot < 8; slot++) {
    const p = geom.startPose(slot), Q = frame(p, slopeAt(geom.locate(p.x, p.y, p.h).t * geom.length));
    b.color(look.line, 0.9).gloss(0.5).quad(Q(2.5, -1.35, 0.025), Q(2.75, -1.35, 0.025), Q(2.75, 1.35, 0.025), Q(2.5, 1.35, 0.025));
    for (const l of [-1.35, 1.2]) b.quad(Q(1.2, l, 0.025), Q(2.5, l, 0.025), Q(2.5, l + 0.15, 0.025), Q(1.2, l + 0.15, 0.025));
  }
  add(b.build(), solidMaterial(rich), 4);

  // Gantry: two lattice towers and a truss with lamps
  const L = s.barrierL + 1.3, R = -s.barrierR - 1.3, H = 6.4, yaw = s.heading;
  const bar = (p: V3, q: V3, r: number, c: number) => { const v = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]), len = v.length(); g.add(new GeoBuilder().color(c).gloss(0.35, true).cyl(0, 0, 0, r, r, len, 6, false), new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.divideScalar(len)), new THREE.Vector3(1, 1, 1))); };
  for (const l of [L, R]) {
    for (const f of [-0.4, 0.4]) for (const o of [-0.4, 0.4]) bar(P(f, l + o, -0.5), P(f, l + o, H + 1), 0.07, 0x8d949c);
    for (let k = 0; k < 6; k++) for (const o of [-0.4, 0.4]) { bar(P(k % 2 ? -0.4 : 0.4, l + o, 0.9 + k), P(k % 2 ? 0.4 : -0.4, l + o, 1.9 + k), 0.04, 0x8d949c); bar(P(o, l + (k % 2 ? -0.4 : 0.4), 0.9 + k), P(o, l + (k % 2 ? 0.4 : -0.4), 1.9 + k), 0.04, 0x8d949c); }
    const p = P(0, l, 0); g.bevel(0.12).color(0xff7a1a).gloss(0.45).box(p[0], p[1] + 0.4, p[2], 1.5, 1.3, 1.5, 0.86, yaw).bevel(0.05).color(0xf7f3e8).box(p[0], p[1] + 0.55, p[2], 1.47, 0.22, 1.47, 0.97, yaw);
  }
  for (const f of [-0.4, 0.4]) for (const u of [H - 1.05, H + 1.05]) bar(P(f, L, u), P(f, R, u), 0.08, 0x8d949c);
  const steps = Math.round((L - R) / 1.6); for (let k = 0; k < steps; k++) { const a = L + (R - L) * k / steps, c = L + (R - L) * (k + 1) / steps; bar(P(k % 2 ? 0.4 : -0.4, a, H + 1.05), P(k % 2 ? -0.4 : 0.4, c, H + 1.05), 0.04, 0x8d949c); }
  const m = P(0, (L + R) / 2, H); g.bevel(0.06).color(0x20232b).gloss(0.5).box(m[0], m[1], m[2], 0.5, 1.95, L - R - 0.9, 1, yaw);
  for (let k = 0; k < 4; k++) { const p = P(-0.5, (k - 1.5) * 2.6, H - 1.25); g.color(0x20232b).gloss(0.5).box(p[0], p[1], p[2], 0.4, 0.34, 0.7, 1, yaw).color(0xfff2cc).box(p[0], p[1] - 0.17, p[2], 0.3, 0.06, 0.55, 1, yaw); }
  const map = bannerTexture('START · ZIEL', '#ff7a1a', '#15171d');
  const geo = new THREE.PlaneGeometry(L - R - 1, 1.75), mat = new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: look.night ? 0.9 : 0.12 });
  for (const side of [-1, 1]) {
    const q = new THREE.Mesh(geo, mat);
    q.position.set(...P(side * 0.27, (L + R) / 2, H)); q.rotation.y = yaw + side * Math.PI / 2;
    group.add(q);
  }
}

function buildHazards(geom: TrackGeometry, look: ThemeLook, group: THREE.Group, ramps: GeoBuilder, add: Add, rich: boolean): void {
  const len = geom.length;
  geom.def.hazards.forEach((z, k) => {
    if (z.kind === 'ramp') {
      const r = z.radius, N = 6;
      const P = (along: number, l: number, u: number) => at(geom.at(z.t + (along - r) / len), z.offset + l, u);
      for (let i = 0; i < N; i++) {
        const a = (i / N) * 2 * r, b = ((i + 1) / N) * 2 * r, ha = rampRise(r, a) + 0.03, hb = rampRise(r, b) + 0.03;
        for (let q = 0; q < 6; q++) {
          const l0 = -r + (q / 3) * r, l1 = l0 + r / 3;
          ramps.color((q + i) % 2 ? 0xf5b81f : 0x2a2c33).gloss(0.4).quad(P(a, l0, ha), P(b, l0, hb), P(b, l1, hb), P(a, l1, ha));
        }
        ramps.color(0x8f3a20).gloss(0.5).quad(P(b, r, -0.2), P(a, r, -0.2), P(a, r, ha), P(b, r, hb)).quad(P(a, -r, -0.2), P(b, -r, -0.2), P(b, -r, hb), P(a, -r, ha));
      }
      const top = rampRise(r, 2 * r) + 0.03;
      ramps.color(0x6e2c18).quad(P(2 * r, -r, -0.2), P(2 * r, r, -0.2), P(2 * r, r, top), P(2 * r, -r, top));
      return;
    }
    // Flat patches follow the road surface as a small fan.
    const rings = 3, seg = 28, pos: number[] = [], uv: number[] = [];
    const pt = (ring: number, i: number): { p: V3; u: number; v: number } => {
      const a = (i / seg) * Math.PI * 2;
      const m = Math.min(1.18, 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))) * 0.95;
      const r = (ring / rings) * z.radius * (z.kind === 'boost' ? m : 1 + 0.1 * Math.sin(a * 3 + k) + 0.07 * Math.sin(a * 5 + k * 2));
      const f = Math.cos(a) * r, l = Math.sin(a) * r;
      return { p: at(geom.at(z.t + f / len), z.offset + l, 0.03), u: f / 3.2, v: l / (2 * z.radius) + 0.5 };
    };
    for (let q = 0; q < rings; q++) for (let i = 0; i < seg; i++) {
      const c = [pt(q, i), pt(q + 1, i), pt(q + 1, i + 1), pt(q, i + 1)] as const;
      for (const v of [c[0], c[1], c[2], c[0], c[2], c[3]]) { pos.push(...v.p); uv.push(v.u, v.v); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    if (z.kind === 'boost') {
      const map = chevronTexture().clone(); map.userData.speed = [-1.6, 0];
      add(g, new THREE.MeshBasicMaterial({ map, color: 0xf0f0f0 }), 5);
      ((group.userData.scroll ??= []) as THREE.Texture[]).push(map);
    } else {
      const oil = z.kind === 'oil', normalMap = waveTexture();
      add(g, new THREE.MeshPhysicalMaterial(oil ? { color: 0x0b0910, roughness: 0.12, normalMap, normalScale: new THREE.Vector2(0.12, 0.12), iridescence: rich ? 1 : 0, iridescenceIOR: 1.7, transparent: true, opacity: 0.93, depthWrite: false }
        : { color: look.night ? 0x2c4f8f : 0x4f8fb8, roughness: 0.04, normalMap, normalScale: new THREE.Vector2(0.18, 0.18), transparent: true, opacity: 0.72, depthWrite: false }), 5);
    }
  });
}
