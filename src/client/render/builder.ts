import * as THREE from 'three';

export type V3 = [number, number, number];

/** Collects flat-shaded, vertex-coloured triangles into one geometry. */
export class GeoBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  color(hex: number): this { this.c.setHex(hex); return this; }

  tri(a: V3, b: V3, c: V3): this {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.col.push(this.c.r, this.c.g, this.c.b);
    return this;
  }
  quad(a: V3, b: V3, c: V3, d: V3): this { return this.tri(a, b, c).tri(a, c, d); }

  /** Box by centre and full size; optional taper of the top face. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, taper = 1, yaw = 0): this {
    const x = sx / 2, y = sy / 2, z = sz / 2, ca = Math.cos(yaw), sa = Math.sin(yaw);
    const p = (px: number, py: number, pz: number): V3 => {
      const k = py > 0 ? taper : 1;
      return [cx + (px * ca + pz * sa) * k, cy + py, cz + (-px * sa + pz * ca) * k];
    };
    const A = p(-x, -y, -z), B = p(x, -y, -z), C = p(x, -y, z), D = p(-x, -y, z), E = p(-x, y, -z), F = p(x, y, -z), G = p(x, y, z), H = p(-x, y, z);
    return this.quad(E, H, G, F).quad(D, C, G, H).quad(B, A, E, F).quad(C, B, F, G).quad(A, D, H, E).quad(A, B, C, D);
  }
  /** Vertical (truncated) cone. */
  cyl(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, seg = 8, cap = true, twist = 0): this {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2 + twist, b = ((i + 1) / seg) * Math.PI * 2 + twist;
      const P = (r: number, t: number, y: number): V3 => [cx + Math.cos(t) * r, y, cz + Math.sin(t) * r];
      const A = P(r0, a, y0), B = P(r0, b, y0), C = P(r1, b, y0 + h), D = P(r1, a, y0 + h);
      if (r1 > 0.001) this.quad(A, D, C, B); else this.tri(A, D, B);
      if (cap && r1 > 0.001) this.tri([cx, y0 + h, cz], C, D);
    }
    return this;
  }
  /** Horizontal cylinder along z (wheels, tanks) or x (exhausts, logs). */
  tube(cx: number, cy: number, cz: number, r: number, len: number, axis: 'x' | 'z', seg = 10): this {
    const P = (a: number, e: number): V3 => axis === 'z' ? [cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz + e] : [cx + e, cy + Math.cos(a) * r, cz + Math.sin(a) * r];
    const h = len / 2;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
      this.quad(P(a, h), P(a, -h), P(b, -h), P(b, h));
      const m: V3 = axis === 'z' ? [cx, cy, cz + h] : [cx + h, cy, cz], n: V3 = axis === 'z' ? [cx, cy, cz - h] : [cx - h, cy, cz];
      this.tri(m, P(a, h), P(b, h)).tri(n, P(b, -h), P(a, -h));
    }
    return this;
  }
  /** Lumpy ball. */
  blob(cx: number, cy: number, cz: number, r: number, squash = 1, detail = 1, jitter = 0, seed = 1): this {
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position');
    const at = (i: number): V3 => {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + jitter * Math.sin(x * 5.3 + seed) * Math.cos(z * 4.7 + seed * 2) * 1.2 + jitter * Math.sin(y * 6.1 + seed * 3) * 0.6;
      return [cx + x * r * n, cy + y * r * squash * n, cz + z * r * n];
    };
    for (let i = 0; i < p.count; i += 3) this.tri(at(i), at(i + 1), at(i + 2));
    g.dispose();
    return this;
  }
  /**
   * Hull through cross-sections along x. Each section lists [halfWidth, height] from bottom to top;
   * it is mirrored at z = 0. `skip` leaves out strips (index of the lower point).
   */
  loft(sections: { x: number; p: [number, number][] }[], ends = true, skip?: (strip: number, seg: number) => boolean): this {
    const n = sections[0]!.p.length;
    const L = (s: number, i: number): V3 => [sections[s]!.x, sections[s]!.p[i]![1], -sections[s]!.p[i]![0]];
    const R = (s: number, i: number): V3 => [sections[s]!.x, sections[s]!.p[i]![1], sections[s]!.p[i]![0]];
    for (let s = 0; s + 1 < sections.length; s++) {
      for (let i = 0; i + 1 < n; i++) {
        if (skip?.(i, s)) continue;
        this.quad(R(s, i), R(s + 1, i), R(s + 1, i + 1), R(s, i + 1));
        this.quad(L(s + 1, i), L(s, i), L(s, i + 1), L(s + 1, i + 1));
      }
      if (!skip?.(n - 1, s)) this.quad(R(s, n - 1), R(s + 1, n - 1), L(s + 1, n - 1), L(s, n - 1));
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
    return this;
  }
  get empty(): boolean { return this.pos.length === 0; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}
