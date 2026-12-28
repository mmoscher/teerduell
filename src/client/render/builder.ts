import * as THREE from 'three';
import { clamp } from '../logic';

export type V3 = [number, number, number];
/** Cross-section seen from the end: [halfWidth, height] from the lower edge to the middle of the top. */
export type Section = { x: number; p: [number, number][] };

/** Finish of a surface, packed into the alpha channel of the vertex colour: 0..0.5 metal, 0.5..1 anything else, each from smooth to rough. */
export const finish = (rough: number, metal = false): number => (metal ? clamp(rough, 0, 0.98) * 0.5 : 0.5 + clamp(rough, 0.02, 1) * 0.5);
/** Alpha values above 1 mark the parts of a car that the paint shader treats on its own. */
export const PAINT = 2, LAMP = 3, BRAKE = 4;

/** Collects vertex-coloured triangles into one geometry; edges are smoothed up to a crease angle. */
export class GeoBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  private a = 1; private edge = 0; private spread = 0; private round = false; private readonly flags: boolean[] = []; private dice = 1;
  /** `q` scales the number of segments; below 0.6 bevels are left out as well. */
  constructor(readonly q = GeoBuilder.quality) {}
  /** Default for `q`; lowered while a coarse model is built. */
  static quality = 1;
  /** Sets the colour and a matt finish. */
  color(hex: number, mul = 1): this { this.c.setHex(hex).multiplyScalar(mul); this.a = 1; return this; }
  gloss(rough: number, metal = false): this { this.a = finish(rough, metal); return this; }
  part(kind: number): this { this.a = kind; return this; }
  /** Chamfer of the following boxes in metres. */
  bevel(r: number): this { this.edge = this.q < 0.6 ? 0 : r; return this; }
  /** The following triangles are shaded as one round surface, however lumpy. */
  soft(on = true): this { this.round = on; return this; }
  /** Random brightness per triangle, for foliage and stone. */
  vary(k: number): this { this.spread = k; return this; }
  seg(n: number): number { return Math.max(4, Math.round(n * this.q)); }

  tri(a: V3, b: V3, c: V3): this {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    let k = 1;
    if (this.spread) { this.dice = (this.dice * 16807) % 2147483647; k = 1 + (this.dice / 2147483647 - 0.5) * 2 * this.spread; }
    this.flags.push(this.round);
    const r = this.c.r * k, g = this.c.g * k, l = this.c.b * k;
    for (let i = 0; i < 3; i++) this.col.push(r, g, l, this.a);
    return this;
  }
  quad(a: V3, b: V3, c: V3, d: V3): this { return this.tri(a, b, c).tri(a, c, d); }

  /** Box by centre and full size; optional taper of the top face. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, taper = 1, yaw = 0): this {
    const x = sx / 2, y = sy / 2, z = sz / 2, ca = Math.cos(yaw), sa = Math.sin(yaw);
    const p = (px: number, py: number, pz: number): V3 => {
      const k = 1 + (taper - 1) * (py + y) / sy;
      return [cx + (px * ca + pz * sa) * k, cy + py, cz + (-px * sa + pz * ca) * k];
    };
    const e = Math.min(this.edge, x * 0.7, y * 0.7, z * 0.7);
    if (e <= 0.004) {
      const A = p(-x, -y, -z), B = p(x, -y, -z), C = p(x, -y, z), D = p(-x, -y, z), E = p(-x, y, -z), F = p(x, y, -z), G = p(x, y, z), H = p(-x, y, z);
      return this.quad(E, H, G, F).quad(D, C, G, H).quad(B, A, E, F).quad(C, B, F, G).quad(A, D, H, E).quad(A, B, C, D);
    }
    // Chamfered: rings of eight points, wide in the middle, plus top and bottom.
    const ring = (h: number, i: number): V3[] => { const u = x - i, v = z - i, n = e - i * 0.4; return [p(u, h, v - n), p(u, h, -v + n), p(u - n, h, -v), p(-u + n, h, -v), p(-u, h, -v + n), p(-u, h, v - n), p(-u + n, h, v), p(u - n, h, v)]; };
    const R = [ring(-y, e), ring(-y + e, 0), ring(y - e, 0), ring(y, e)];
    for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; this.quad(R[r]![i]!, R[r]![j]!, R[r + 1]![j]!, R[r + 1]![i]!); }
    const T = R[3]!, U = R[0]!;
    for (let i = 1; i < 7; i++) { this.tri(T[0]!, T[i]!, T[i + 1]!); this.tri(U[0]!, U[i + 1]!, U[i]!); }
    return this;
  }
  /** Body of revolution: `profile` lists [radius, distance along the axis]; closed where the radius is 0. */
  lathe(cx: number, cy: number, cz: number, profile: readonly (readonly [number, number])[], axis: 'x' | 'y' | 'z', seg = 12, twist = 0): this {
    const n = this.seg(seg);
    const P = (r: number, d: number, i: number): V3 => {
      const a = ((i % n) / n) * Math.PI * 2 + twist, u = Math.cos(a) * r, v = Math.sin(a) * r;
      return axis === 'y' ? [cx + u, cy + d, cz + v] : axis === 'z' ? [cx + u, cy + v, cz + d] : [cx + d, cy + u, cz + v];
    };
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, d0] = profile[k]!, [r1, d1] = profile[k + 1]!;
      for (let i = 0; i < n; i++) {
        const A = P(r0, d0, i), B = P(r0, d0, i + 1), C = P(r1, d1, i + 1), D = P(r1, d1, i);
        if (axis === 'y') { if (r1 > 1e-4) this.tri(A, D, C); if (r0 > 1e-4) this.tri(A, C, B); } else { if (r1 > 1e-4) this.tri(A, C, D); if (r0 > 1e-4) this.tri(A, B, C); }
      }
    }
    return this;
  }
  /** Vertical (truncated) cone. */
  cyl(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, seg = 8, cap = true, twist = 0): this {
    return this.lathe(cx, y0, cz, cap && r1 > 0.001 ? [[r0, 0], [r1, h], [0, h]] : [[r0, 0], [r1, h]], 'y', seg, twist);
  }
  /** Horizontal cylinder along z (wheels, tanks) or x (exhausts, logs). */
  tube(cx: number, cy: number, cz: number, r: number, len: number, axis: 'x' | 'z', seg = 10): this {
    const h = len / 2, e = this.edge && r > 0.05 ? Math.min(this.edge, r * 0.4, h * 0.5) : 0;
    return this.lathe(cx, cy, cz, e ? [[0, -h], [r - e, -h], [r, -h + e], [r, h - e], [r - e, h], [0, h]] : [[0, -h], [r, -h], [r, h], [0, h]], axis, seg);
  }
  /** Lumpy ball. */
  blob(cx: number, cy: number, cz: number, r: number, squash = 1, detail = 1, jitter = 0, seed = 1): this {
    const g = new THREE.IcosahedronGeometry(1, this.q < 0.6 ? Math.max(0, detail - 1) : detail), p = g.getAttribute('position');
    const at = (i: number): V3 => {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + jitter * Math.sin(x * 5.3 + seed) * Math.cos(z * 4.7 + seed * 2) * 1.2 + jitter * Math.sin(y * 6.1 + seed * 3) * 0.6;
      return [cx + x * r * n, cy + y * r * squash * n, cz + z * r * n];
    };
    for (let i = 0; i < p.count; i += 3) this.tri(at(i), at(i + 1), at(i + 2));
    g.dispose();
    return this;
  }
  /** Surface through rows of points; `pick` chooses the builder of each patch or leaves it out. */
  grid(rows: readonly V3[][], pick: (row: number, col: number) => GeoBuilder | null = () => this): this {
    for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < rows[r]!.length; c++) pick(r, c)?.quad(rows[r]![c]!, rows[r]![c + 1]!, rows[r + 1]![c + 1]!, rows[r + 1]![c]!);
    return this;
  }
  /** Hull through cross-sections along x, mirrored at z = 0. `skip` leaves out strips (index of the lower point). */
  loft(sections: Section[], ends = true, skip?: (strip: number, seg: number) => boolean): this {
    const n = sections[0]!.p.length;
    const L = (s: number, i: number): V3 => [sections[s]!.x, sections[s]!.p[i]![1], -sections[s]!.p[i]![0]];
    const R = (s: number, i: number): V3 => [sections[s]!.x, sections[s]!.p[i]![1], sections[s]!.p[i]![0]];
    for (let s = 0; s + 1 < sections.length; s++) {
      for (let i = 0; i + 1 < n; i++) {
        if (skip?.(i, s)) continue;
        this.quad(R(s, i), R(s + 1, i), R(s + 1, i + 1), R(s, i + 1));
        this.quad(L(s + 1, i), L(s, i), L(s, i + 1), L(s + 1, i + 1));
      }
      if (!skip?.(n - 1, s) && sections[s]!.p[n - 1]![0] + sections[s + 1]!.p[n - 1]![0] > 0) this.quad(R(s, n - 1), R(s + 1, n - 1), L(s + 1, n - 1), L(s, n - 1));
    }
    if (ends) for (let i = 0; i + 1 < n; i++) {
      const e = sections.length - 1;
      this.quad(L(0, i), R(0, i), R(0, i + 1), L(0, i + 1));
      this.quad(R(e, i), L(e, i), L(e, i + 1), R(e, i + 1));
    }
    return this;
  }
  /** Adds another builder's shape, moved and turned. */
  add(o: GeoBuilder, m: THREE.Matrix4): this {
    const v = new THREE.Vector3();
    for (let i = 0; i < o.pos.length; i += 3) { v.set(o.pos[i]!, o.pos[i + 1]!, o.pos[i + 2]!).applyMatrix4(m); this.pos.push(v.x, v.y, v.z); }
    for (const c of o.col) this.col.push(c);
    for (const f of o.flags) this.flags.push(f);
    return this;
  }
  /** Baked occlusion: darkens everything collected so far towards height `y0`; full brightness from `y1`. */
  ao(y0: number, y1: number, dark = 0.55): this {
    for (let i = 0; i < this.pos.length / 3; i++) {
      const k = dark + (1 - dark) * clamp((this.pos[i * 3 + 1]! - y0) / (y1 - y0), 0, 1);
      for (let c = 0; c < 3; c++) this.col[i * 4 + c]! *= k;
    }
    return this;
  }
  get empty(): boolean { return this.pos.length === 0; }

  /** Indexed geometry. Normals are averaged across edges flatter than the crease (cosine), weighted by area. */
  build(crease = 0.55): THREE.BufferGeometry {
    const pos = this.pos, col = this.col, soft = this.flags, n = pos.length / 3, face = new Float32Array(n), dir = new Float32Array(n);
    for (let i = 0; i < n; i += 3) {
      const a = i * 3, ux = pos[a + 3]! - pos[a]!, uy = pos[a + 4]! - pos[a + 1]!, uz = pos[a + 5]! - pos[a + 2]!, vx = pos[a + 6]! - pos[a]!, vy = pos[a + 7]! - pos[a + 1]!, vz = pos[a + 8]! - pos[a + 2]!;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
      face[i] = x; face[i + 1] = y; face[i + 2] = z; dir[i] = x / l; dir[i + 1] = y / l; dir[i + 2] = z / l;
    }
    // Corners in the same place form a chain; places are found through a hash table.
    let size = 1024; while (size < n * 1.5) size *= 2;
    const slots = new Int32Array(size).fill(-1), site = new Int32Array(n), head = new Int32Array(n).fill(-1), next = new Int32Array(n);
    const Q = (v: number) => Math.round(v * 1500);
    for (let i = 0; i < n; i++) {
      const x = Q(pos[i * 3]!), y = Q(pos[i * 3 + 1]!), z = Q(pos[i * 3 + 2]!);
      let k = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1), o = slots[k]!;
      while (o >= 0 && (Q(pos[o * 3]!) !== x || Q(pos[o * 3 + 1]!) !== y || Q(pos[o * 3 + 2]!) !== z)) { k = (k + 1) & (size - 1); o = slots[k]!; }
      if (o < 0) slots[k] = o = i;
      site[i] = o; next[i] = head[o]!; head[o] = i;
    }
    const nor = new Float32Array(n * 3), index = new Uint32Array(n), first = new Int32Array(n).fill(-1);
    let used = 0;
    for (let i = 0; i < n; i++) {
      const f = i - (i % 3); let x = 0, y = 0, z = 0;
      for (let j = head[site[i]!]!; j >= 0; j = next[j]!) {
        const g = j - (j % 3);
        if ((soft[f / 3] && soft[g / 3]) || dir[f]! * dir[g]! + dir[f + 1]! * dir[g + 1]! + dir[f + 2]! * dir[g + 2]! > crease) { x += face[g]!; y += face[g + 1]!; z += face[g + 2]!; }
      }
      const l = Math.hypot(x, y, z) || 1; nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
      // Weld corners that ended up equal.
      let same = -1;
      for (let j = head[site[i]!]!; j >= 0 && same < 0; j = next[j]!) {
        if (j >= i || first[j]! < 0 || nor[j * 3]! * nor[i * 3]! + nor[j * 3 + 1]! * nor[i * 3 + 1]! + nor[j * 3 + 2]! * nor[i * 3 + 2]! < 0.999) continue;
        if (Math.abs(col[j * 4]! - col[i * 4]!) + Math.abs(col[j * 4 + 1]! - col[i * 4 + 1]!) + Math.abs(col[j * 4 + 2]! - col[i * 4 + 2]!) + Math.abs(col[j * 4 + 3]! - col[i * 4 + 3]!) < 0.004) same = first[j]!;
      }
      if (same < 0) { same = used; first[i] = used++; } else first[i] = -1;
      index[i] = same;
    }
    const P = new Float32Array(used * 3), N = new Float32Array(used * 3), C = new Float32Array(used * 4);
    for (let i = 0; i < n; i++) {
      const k = first[i]!; if (k < 0) continue;
      for (let c = 0; c < 3; c++) { P[k * 3 + c] = pos[i * 3 + c]!; N[k * 3 + c] = nor[i * 3 + c]!; }
      for (let c = 0; c < 4; c++) C[k * 4 + c] = col[i * 4 + c]!;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 4));
    g.setIndex(new THREE.BufferAttribute(used < 65536 ? new Uint16Array(index) : index, 1));
    return g;
  }
}

/** Joins indexed geometries with position, normal and RGBA colour. */
export function mergeGeos(list: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), count = list.reduce((a, b) => a + b.getAttribute('position').count, 0);
  for (const [name, k] of [['position', 3], ['normal', 3], ['color', 4]] as const) {
    const out = new Float32Array(count * k); let o = 0;
    for (const l of list) { const a = l.getAttribute(name).array as Float32Array; out.set(a, o); o += a.length; }
    g.setAttribute(name, new THREE.BufferAttribute(out, k));
  }
  const idx = new (count < 65536 ? Uint16Array : Uint32Array)(list.reduce((a, b) => a + b.index!.count, 0));
  let o = 0, base = 0;
  for (const l of list) { const a = l.index!.array; for (let i = 0; i < a.length; i++) idx[o++] = a[i]! + base; base += l.getAttribute('position').count; }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** One geometry holding a fine model for the picture and a coarse one for the shadow map. */
export function withShadow(fine: THREE.BufferGeometry, coarse: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = mergeGeos([fine, coarse]), n = fine.index!.count; g.setDrawRange(0, n); g.userData.shadow = [n, coarse.index!.count]; return g;
}
/** Lets a mesh with such a geometry draw the coarse half into the shadow map. */
export function coarseShadow(m: THREE.Mesh, far = 0): void {
  const part = m.geometry.userData.shadow as [number, number] | undefined; if (!part) return;
  m.onBeforeShadow = () => m.geometry.setDrawRange(part[0], part[1]); m.onAfterShadow = () => m.geometry.setDrawRange(0, part[0]);
  // With a wide-angle camera the coarse half also stands in for the fine one from `far` metres on.
  if (far) {
    m.onBeforeRender = (_r, _s, cam) => { const e = m.matrixWorld.elements, c = cam.matrixWorld.elements; if ((cam as THREE.PerspectiveCamera).fov > 45 && Math.hypot(e[12]! - c[12]!, e[13]! - c[13]!, e[14]! - c[14]!) > far) m.geometry.setDrawRange(part[0], part[1]); };
    m.onAfterRender = () => m.geometry.setDrawRange(0, part[0]);
  }
}

/** Cuts a large geometry into meshes per map cell, so that parts out of view are not drawn. All cells share the vertex buffers. */
export function cells(g: THREE.BufferGeometry, mat: THREE.Material, size: number, setup: (m: THREE.Mesh) => void = () => {}): THREE.Mesh[] {
  const p = g.getAttribute('position').array, src = g.index?.array, n = src ? src.length : p.length / 3, lists = new Map<number, number[]>();
  for (let i = 0; i < n; i += 3) {
    const a = src ? src[i]! : i, b = src ? src[i + 1]! : i + 1, c = src ? src[i + 2]! : i + 2;
    const k = (Math.floor((p[a * 3]! + p[b * 3]! + p[c * 3]!) / 3 / size) + 500) * 1000 + Math.floor((p[a * 3 + 2]! + p[b * 3 + 2]! + p[c * 3 + 2]!) / 3 / size) + 500;
    const l = lists.get(k); if (l) l.push(a, b, c); else lists.set(k, [a, b, c]);
  }
  const box = new THREE.Box3(), v = new THREE.Vector3(), big = p.length / 3 >= 65536;
  return [...lists.values()].map((l) => {
    const part = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) part.setAttribute(name, a);
    part.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(l) : new Uint16Array(l), 1));
    box.makeEmpty(); for (const i of l) box.expandByPoint(v.set(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!));
    part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(part, mat); setup(m); return m;
  });
}
