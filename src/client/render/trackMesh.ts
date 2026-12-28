import * as THREE from 'three';
import { rampRise, type TrackGeometry, type TrackSample } from '../../shared/sim/track';
import { bannerTexture, asphaltTexture, chevronTexture, gravelTexture, groundTexture, iceTexture } from './textures';
import { GeoBuilder, type V3 } from './builder';
import type { Field } from './field';
import type { ThemeLook } from './themes';

type Offsets = (s: TrackSample, i: number) => [left: number, right: number] | null;

/** World point at a lateral offset (left positive) and lift, in three.js coordinates. */
export const at = (s: TrackSample, off: number, lift = 0): V3 => [s.x - Math.sin(s.heading) * off, s.h + lift, -(s.y + Math.cos(s.heading) * off)];

/** Strip following the centre line. `offsets` returns null where the strip pauses. */
function ribbon(geom: TrackGeometry, offsets: Offsets, lift: number, uvScale: number, color?: (i: number) => THREE.Color): THREE.BufferGeometry | null {
  const S = geom.samples, n = S.length, pos: number[] = [], uv: number[] = [], col: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = S[i]!, b = S[(i + 1) % n]!;
    const oa = offsets(a, i), ob = offsets(b, (i + 1) % n) ?? oa;
    if (!oa || !ob) continue;
    const al = at(a, oa[0], lift), ar = at(a, oa[1], lift), bl = at(b, ob[0], lift), br = at(b, ob[1], lift);
    pos.push(...ar, ...br, ...bl, ...ar, ...bl, ...al);
    const va = a.dist / uvScale, vb = (i + 1 === n ? geom.length : b.dist) / uvScale;
    const q = (o: number) => o / uvScale;
    uv.push(q(oa[1]), va, q(ob[1]), vb, q(ob[0]), vb, q(oa[1]), va, q(ob[0]), vb, q(oa[0]), va);
    if (color) { const c = color(i); for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b); }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

type Add = (g: THREE.BufferGeometry | null, m: THREE.Material, layer?: number, cast?: boolean) => void;

export function buildTrack(geom: TrackGeometry, look: ThemeLook, field: Field): THREE.Group {
  const group = new THREE.Group();
  const S = geom.samples, n = S.length;
  const add: Add = (g, m, layer = 0, cast = false) => {
    if (!g) { m.dispose(); return; }
    // Stacked flat layers are separated by polygon offset as well as by a small lift.
    m.polygonOffset = layer !== 0; m.polygonOffsetFactor = -layer; m.polygonOffsetUnits = -layer * 2;
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true; mesh.castShadow = cast; mesh.renderOrder = layer;
    group.add(mesh);
  };
  const lam = (p: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial(p);

  const surface = (kind: string, scale: number, m: THREE.Material) =>
    add(ribbon(geom, (s) => (s.surface === kind ? [s.width / 2, -s.width / 2] : null), 0, scale), m);
  surface('asphalt', 9, lam({ map: asphaltTexture(), color: look.road }));
  surface('gravel', 7, lam({ map: gravelTexture(), color: look.barrier === 'fence' ? 0xb98650 : 0xa08a6c }));
  surface('ice', 14, new THREE.MeshPhongMaterial({ map: iceTexture(), color: 0xa9d6ee, shininess: 90, specular: 0x8899aa }));
  const verge = { map: groundTexture(), color: look.verge };
  add(ribbon(geom, (s) => [s.barrierL + 0.4, s.width / 2 - 0.05], -0.03, 11), lam(verge));
  add(ribbon(geom, (s) => [-s.width / 2 + 0.05, -s.barrierR - 0.4], -0.03, 11), lam(verge));

  const line = () => lam({ color: look.line, emissive: look.night ? look.line : 0, emissiveIntensity: 0.35 });
  const paved = (s: TrackSample) => s.surface !== 'gravel';
  add(ribbon(geom, (s) => (paved(s) ? [s.width / 2 - 0.35, s.width / 2 - 0.6] : null), 0.012, 4), line(), 2);
  add(ribbon(geom, (s) => (paved(s) ? [-s.width / 2 + 0.6, -s.width / 2 + 0.35] : null), 0.012, 4), line(), 2);
  add(ribbon(geom, (s, i) => (s.surface === 'asphalt' && i % 6 < 2 && i > 6 && i < n - 30 ? [0.13, -0.13] : null), 0.012, 4), line(), 2);

  // Kerbs on bends, both sides
  const bend = S.map((_, i) => { let k = 0; for (let j = -5; j <= 5; j++) k = Math.max(k, Math.abs(S[(i + j + n) % n]!.curvature)); return k > 0.017; });
  const kc = look.kerb.map((h) => new THREE.Color(h));
  for (const side of [1, -1]) {
    add(ribbon(geom, (s, i) => {
      if (!bend[i] || !paved(s)) return null;
      const o = side * s.width / 2;
      return side > 0 ? [o + 0.75, o - 0.3] : [o + 0.3, o - 0.75];
    }, 0.03, 4, (i) => kc[i % 2]!), lam({ vertexColors: true, emissive: look.night ? 0x331a33 : 0 }), 3);
  }

  buildBarriers(geom, look, field, add);
  buildDecks(geom, look, field, add);
  buildStart(geom, look, group, add);
  buildHazards(geom, look, group, add);
  return group;
}

function buildBarriers(geom: TrackGeometry, look: ThemeLook, field: Field, add: Add): void {
  const S = geom.samples, n = S.length, b = new GeoBuilder();
  // Cross-section as [outward, up]; the inner face stands on the simulated barrier line.
  const profile: [number, number][] = look.barrier === 'bank' ? [[0, -0.1], [0.15, 0.55], [0.6, 0.95], [1.2, 0.85], [2, -0.6]]
    : look.barrier === 'block' ? [[0, -0.1], [0.12, 0.35], [0.22, 0.95], [0.5, 0.95], [0.7, -0.9]]
      : look.barrier === 'rail' ? [[0.1, 0.42], [0, 0.58], [0.1, 0.72], [0, 0.88], [0.12, 0.98], [0.2, 0.42]]
        : [[0, 0.62], [0, 0.86], [0.12, 0.86], [0.12, 0.62]];
  const every = look.barrier === 'block' ? 2 : 3;
  for (const side of [1, -1]) {
    const inner = (s: TrackSample) => (side > 0 ? s.barrierL : s.barrierR);
    const P = (i: number, p: [number, number]): V3 => at(S[i % n]!, side * (inner(S[i % n]!) + p[0]), p[1]);
    for (let i = 0; i < n; i++) {
      const alt = look.barrier === 'rail' ? Math.floor(i / 2) % 14 !== 0 : Math.floor(i / every) % 2 === 0;
      b.color(look.barrierColors[alt ? 0 : 1]);
      for (let k = 0; k + 1 < profile.length; k++) {
        const A = P(i, profile[k]!), B = P(i + 1, profile[k]!), C = P(i + 1, profile[k + 1]!), D = P(i, profile[k + 1]!);
        if (side > 0) b.quad(A, B, C, D); else b.quad(B, A, D, C);
      }
      const s = S[i]!, t = S[(i + 1) % n]!;
      if ((look.barrier === 'rail' || look.barrier === 'fence') && i % 2 === 0) {
        const q = at(s, side * (inner(s) + 0.25));
        b.color(look.barrier === 'rail' ? 0x8d9297 : look.barrierColors[0]).box(q[0], q[1] + 0.2, q[2], 0.16, 1.5, 0.16, 1, s.heading);
      }
      // Skirt hiding the gap to the terrain
      const e0 = at(s, side * (inner(s) + 0.4), -0.03), e1 = at(t, side * (inner(t) + 0.4), -0.03);
      const d0: V3 = [e0[0], e0[1] - 1.1, e0[2]], d1: V3 = [e1[0], e1[1] - 1.1, e1[2]];
      b.color(look.verge);
      if (side > 0) b.quad(d1, d0, e0, e1); else b.quad(d0, d1, e1, e0);
    }
  }
  add(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 0, true);

  // Arrow boards on the outside of tight bends
  const arrows = new GeoBuilder();
  for (let i = 0; i < n; i += 5) {
    const s = S[i]!;
    if (Math.abs(s.curvature) < 0.03) continue;
    const side = s.curvature > 0 ? -1 : 1;
    const [x, y, z] = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 1));
    if (field.clearance(x, -z, 10) < 0.2) continue;
    const c = Math.cos(s.heading), sn = Math.sin(s.heading);
    // u = driving direction, v = up, w = towards the road
    const Q = (u: number, v: number, w: number): V3 => [x + c * u + sn * side * w, y + v, z - sn * u + c * side * w];
    arrows.color(0xd83a2a).quad(Q(-1.1, 1.05, 0), Q(1.1, 1.05, 0), Q(1.1, 2.15, 0), Q(-1.1, 2.15, 0));
    arrows.color(0xffffff);
    for (const w of [-0.03, 0.03]) for (const u of [-0.75, 0.05]) {
      arrows.quad(Q(u, 1.2, w), Q(u + 0.35, 1.2, w), Q(u + 0.7, 1.6, w), Q(u + 0.35, 1.6, w));
      arrows.quad(Q(u + 0.35, 1.6, w), Q(u + 0.7, 1.6, w), Q(u + 0.35, 2, w), Q(u, 2, w));
    }
    arrows.color(0x55595f).box(x, y + 0.4, z, 0.14, 1.5, 0.14);
  }
  if (!arrows.empty) add(arrows.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: look.night ? 0x553333 : 0 }), 0, true);
}

function buildDecks(geom: TrackGeometry, look: ThemeLook, field: Field, add: Add): void {
  const S = geom.samples, n = S.length, b = new GeoBuilder();
  const gap = S.map((s) => Math.max(...[s.barrierL + 0.4, 0, -s.barrierR - 0.4].map((o) => { const p = at(s, o); return s.h - field.height(p[0], -p[2]); })));
  const concrete = look.night ? 0x59608a : 0xa9a49a, dark = look.night ? 0x3c4168 : 0x857f76;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, s = S[i]!, t = S[j]!;
    if (Math.max(gap[i]!, gap[j]!) < 0.9) continue;
    const high = Math.min(gap[i]!, gap[j]!) > 3;
    const da = high ? 1.3 : gap[i]! + 0.4, db = high ? 1.3 : gap[j]! + 0.4;
    const la = at(s, s.barrierL + 0.45), lb = at(t, t.barrierL + 0.45), ra = at(s, -s.barrierR - 0.45), rb = at(t, -t.barrierR - 0.45);
    const dn = (p: V3, d: number): V3 => [p[0], p[1] - d, p[2]];
    b.color(concrete).quad(dn(lb, db), dn(la, da), la, lb).quad(dn(ra, da), dn(rb, db), rb, ra);
    if (!high) continue;
    b.color(dark).quad(dn(la, da), dn(lb, db), dn(rb, db), dn(ra, da));
    if (i % 6 === 0) for (const o of [s.barrierL - 0.8, -s.barrierR + 0.8]) {
      const p = at(s, o), ground = field.height(p[0], -p[2]);
      if (s.h - ground < 3) continue;
      // Pillars must not stand on the road below.
      let blocked = false;
      field.near(p[0], -p[2], 14, (q, _k, d) => { if (q.h < s.h - 3 && d < Math.max(q.barrierL, q.barrierR) + 0.8) blocked = true; });
      if (!blocked) b.color(concrete).box(p[0], (ground + s.h) / 2 - 0.9, p[2], 1.3, s.h - ground - 0.6, 1.3, 1, s.heading);
    }
  }
  if (!b.empty) add(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 0, true);
}

function buildStart(geom: TrackGeometry, look: ThemeLook, group: THREE.Group, add: Add): void {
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
    b.color((r + i) % 2 ? 0xf7f3e8 : 0x1a1c22).quad(P(f, l, 0.025), P(f + 1, l, 0.025), P(f + 1, l + w, 0.025), P(f, l + w, 0.025));
  }
  for (let slot = 0; slot < 8; slot++) {
    const p = geom.startPose(slot), Q = frame(p, slopeAt(geom.locate(p.x, p.y, p.h).t * geom.length));
    b.color(look.line).quad(Q(2.5, -1.35, 0.025), Q(2.75, -1.35, 0.025), Q(2.75, 1.35, 0.025), Q(2.5, 1.35, 0.025));
    for (const l of [-1.35, 1.2]) b.quad(Q(1.2, l, 0.025), Q(2.5, l, 0.025), Q(2.5, l + 0.15, 0.025), Q(1.2, l + 0.15, 0.025));
  }
  add(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), 4);

  const g = new GeoBuilder(), L = s.barrierL + 1.1, R = -s.barrierR - 1.1, H = 6.2, yaw = s.heading;
  for (const l of [L, R]) {
    const p = P(0, l, 0);
    g.color(0x2b2f3a).box(p[0], p[1] + H / 2 - 0.5, p[2], 0.7, H + 1, 0.7, 1, yaw);
    g.color(0xff7a1a).box(p[0], p[1] + 0.6, p[2], 1.3, 1.6, 1.3, 0.8, yaw);
  }
  const m = P(0, (L + R) / 2, H);
  g.color(0x2b2f3a).box(m[0], m[1] + 0.95, m[2], 0.5, 0.3, L - R + 0.7, 1, yaw).box(m[0], m[1] - 0.95, m[2], 0.5, 0.3, L - R + 0.7, 1, yaw);
  add(g.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), 0, true);
  const map = bannerTexture('START · ZIEL', '#ff7a1a', '#15171d');
  const geo = new THREE.PlaneGeometry(L - R, 1.8), mat = new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: look.night ? 0.8 : 0.15 });
  for (const side of [-1, 1]) {
    const q = new THREE.Mesh(geo, mat);
    q.position.set(...P(side * 0.27, (L + R) / 2, H)); q.rotation.y = yaw + side * Math.PI / 2;
    group.add(q);
  }
}

function buildHazards(geom: TrackGeometry, look: ThemeLook, group: THREE.Group, add: Add): void {
  const ramps = new GeoBuilder(), len = geom.length;
  geom.def.hazards.forEach((z, k) => {
    if (z.kind === 'ramp') {
      const r = z.radius, N = 6;
      const P = (along: number, l: number, u: number) => at(geom.at(z.t + (along - r) / len), z.offset + l, u);
      for (let i = 0; i < N; i++) {
        const a = (i / N) * 2 * r, b = ((i + 1) / N) * 2 * r, ha = rampRise(r, a) + 0.03, hb = rampRise(r, b) + 0.03;
        for (let q = 0; q < 6; q++) {
          const l0 = -r + (q / 3) * r, l1 = l0 + r / 3;
          ramps.color((q + i) % 2 ? 0xf5b81f : 0x2a2c33).quad(P(a, l0, ha), P(b, l0, hb), P(b, l1, hb), P(a, l1, ha));
        }
        ramps.color(0x8f3a20).quad(P(b, r, -0.2), P(a, r, -0.2), P(a, r, ha), P(b, r, hb)).quad(P(a, -r, -0.2), P(b, -r, -0.2), P(b, -r, hb), P(a, -r, ha));
      }
      const top = rampRise(r, 2 * r) + 0.03;
      ramps.color(0x6e2c18).quad(P(2 * r, -r, -0.2), P(2 * r, r, -0.2), P(2 * r, r, top), P(2 * r, -r, top));
      return;
    }
    // Flat patches follow the road surface as a small fan.
    const rings = 3, seg = 22, pos: number[] = [], uv: number[] = [];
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
      const map = chevronTexture().clone();
      add(g, new THREE.MeshBasicMaterial({ map }), 5);
      ((group.userData.scroll ??= []) as THREE.Texture[]).push(map);
    } else if (z.kind === 'oil') add(g, new THREE.MeshPhongMaterial({ color: 0x15121c, specular: 0x9a7fd0, shininess: 60, transparent: true, opacity: 0.9, depthWrite: false }), 5);
    else add(g, new THREE.MeshPhongMaterial({ color: look.night ? 0x4a78c8 : 0x6fb4dc, specular: 0xffffff, shininess: 120, transparent: true, opacity: 0.62, depthWrite: false }), 5);
  });
  if (!ramps.empty) add(ramps.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), 0, true);
}
