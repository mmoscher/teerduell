import * as THREE from 'three';
import type { Theme } from '../../shared/types';
import { hashString, rng } from '../logic';
import { coarseShadow } from './builder';
import { HaloField } from './effects';
import type { Field } from './field';
import { solidMaterial } from './materials';
import { getProp } from './props';
import type { Ground } from './terrain';
import { slogan, SLOGAN_COUNT, softBox, softDot } from './textures';
import { at } from './trackMesh';

interface Item { prop: string; x: number; y: number; h: number; yaw: number; scale: number; tint: number }
interface Plan {
  /** scatter: prop -> weight; `grid` = spacing in metres, `fill` = share of cells used */
  scatter: Record<string, number>; grid: number; fill: number; aligned?: boolean;
  /** low pieces for the gaps between large ones */ infill?: Record<string, number>;
  /** small pieces close to the barrier */
  verge: Record<string, number>; lamps?: boolean; sea?: Record<string, number>;
  /** tiny things on the ground: prop -> weight, colours per piece, pieces per 10 m of road side */
  floor: Record<string, number>; tints: Record<string, number[]>; dense: number;
}
const FLOWERS = [0xffd84a, 0xf4f4f4, 0xe86aa0, 0x9a7be0], CARS = [0xc23a2c, 0x2f6da8, 0xe8e6e0, 0x2b2e35, 0xd9a02a, 0x4f7f5a, 0x8d949c];
const PLANS: Record<Theme, Plan> = {
  city: { scatter: { towerA: 3, towerB: 3, towerC: 2, shop: 3, park: 2.5 }, grid: 17, fill: 0.9, aligned: true, infill: { tree: 6, hedge: 3, parked: 3, bush: 2 }, verge: { tree: 4, hedge: 3, parked: 5, bush: 1, tyres: 1 }, lamps: true, floor: { tuft: 2, pebbles: 1, bollard: 0.6 }, tints: { tuft: [0x6f9a46, 0x86a84e], pebbles: [0x9b968c], bollard: [0xffffff] }, dense: 1.6 },
  forest: { scatter: { pine: 5, tree: 4.5, birch: 2.5, autumn: 0.8, bush: 3, rock: 0.8 }, grid: 5.6, fill: 0.9, verge: { bush: 4, birch: 2, bales: 0.8, tyres: 0.8, logs: 1, stump: 1.2, rock: 1 }, floor: { tuft: 10, flowers: 3.4, pebbles: 1, mushrooms: 0.5 }, tints: { tuft: [0x5d9a35, 0x79b344, 0x4c8630], flowers: FLOWERS, pebbles: [0x8a8874], mushrooms: [0xffffff] }, dense: 9 },
  desert: { scatter: { cactus: 5, rock: 5, mesa: 1.4, arch: 0.35, dryBush: 3 }, grid: 9.5, fill: 0.75, verge: { cactus: 3, rock: 4, tyres: 0.8, dryBush: 3 }, floor: { dryBush: 2.5, pebbles: 5, barrel: 0.9 }, tints: { dryBush: [0xffffff, 0xe0c890], pebbles: [0xb98058, 0xcf9f70], barrel: [0xffffff] }, dense: 4.5 },
  snow: { scatter: { pineSnow: 9, rockSnow: 1.2, hut: 0.4, snowman: 0.2 }, grid: 8.5, fill: 0.8, verge: { pineSnow: 3, snowman: 0.8, logs: 0.8, rockSnow: 1.5 }, floor: { drift: 3, tuft: 1.6, pebbles: 1 }, tints: { drift: [0xf1f6fb], tuft: [0xb9a878], pebbles: [0x7b8795] }, dense: 3 },
  harbour: { scatter: { boxes1: 4, boxes2: 3, boxes3: 1.5, boxes4: 3, hall: 1, tank: 0.8 }, grid: 13.5, fill: 0.82, aligned: true, infill: { boxes3: 3, crates: 2, pallets: 2, drums: 2, parked: 1.4, boxes2: 1.5 }, verge: { tyres: 1.4, boxes3: 1, crates: 2.5, pallets: 2, drums: 2, parked: 1.5 }, lamps: true, sea: { ship: 1, boat: 3 }, floor: { bollard: 1, pebbles: 1.4, tuft: 1.2, pallets: 0.5 }, tints: { bollard: [0xffffff], pebbles: [0x7f8583], tuft: [0x8f9a5c], pallets: [0xffffff] }, dense: 1.8 },
  mountain: { scatter: { pine: 6, pineSlim: 4, rock: 5, bush: 2, cabin: 0.35 }, grid: 7, fill: 0.8, verge: { rock: 4, bush: 3, pineSlim: 1.5, cairn: 0.6, logs: 0.5 }, floor: { tuft: 7, pebbles: 4, flowers: 2 }, tints: { tuft: [0x8fa84c, 0x7b9a40], pebbles: [0x9a9284, 0x8d8478], flowers: FLOWERS }, dense: 7 },
  night: { scatter: { neonA: 3, neonB: 3, neonC: 2 }, grid: 17, fill: 0.85, aligned: true, infill: { parked: 4, hedge: 2, tree: 3, shop: 1 }, verge: { tyres: 1, hedge: 1.5, parked: 5 }, lamps: true, floor: { bollard: 1, tuft: 1 }, tints: { bollard: [0xffffff], tuft: [0x4a6a58] }, dense: 1.2 },
  industrial: { scatter: { hall: 3, tank: 3, chimney: 1.3, pipes: 2.4, boxes1: 1.2, silo: 1.6 }, grid: 17, fill: 0.85, aligned: true, infill: { drums: 2, pallets: 2, crates: 1, pipes: 2, boxes3: 2, dryBush: 3, parked: 1 }, verge: { tyres: 1.6, pipes: 1, boxes3: 0.8, drums: 3, pallets: 2, crates: 1.4, parked: 1.4 }, lamps: true, floor: { pebbles: 3, dryBush: 1.6, tuft: 1.4 }, tints: { pebbles: [0x7f756a], dryBush: [0xffffff], tuft: [0x9a8f56] }, dense: 3.2 },
  coast: { scatter: { palm: 6, bush: 3, beachHouse: 0.8, rock: 0.8 }, grid: 8, fill: 0.78, verge: { palm: 4, chair: 2, parasol: 2, bush: 1, boards: 1 }, sea: { boat: 1 }, floor: { tuft: 5, pebbles: 2, flowers: 0.8 }, tints: { tuft: [0xb5b45c, 0x94a84e, 0xc7ba70], pebbles: [0xe8dcc0, 0xc9ad86], flowers: FLOWERS }, dense: 5 },
};
/** cot of the flattest view from above: how far a unit of height hides the ground behind it. */
const SHADOW = 0.95;

/** All copies of one piece. Only those in view are handed to the graphics card, near ones in full detail. */
class Layer {
  readonly near: THREE.InstancedMesh; readonly far: THREE.InstancedMesh | null; readonly glow: THREE.InstancedMesh | null;
  private readonly m: Float32Array; private readonly c: Float32Array; private readonly s: Float32Array;
  constructor(private readonly n: number, near: THREE.BufferGeometry, far: THREE.BufferGeometry | null, glow: THREE.BufferGeometry | null | undefined, mat: THREE.Material, glowMat: THREE.Material | null, private readonly reach: number, tinted = true) {
    this.m = new Float32Array(n * 16); this.c = new Float32Array(n * 3); this.s = new Float32Array(n * 4);
    const make = (g: THREE.BufferGeometry, m: THREE.Material, color: boolean) => {
      const k = new THREE.InstancedMesh(g, m, n); k.frustumCulled = false; k.count = 0; k.userData.sharedGeometry = true;
      k.instanceMatrix.setUsage(THREE.DynamicDrawUsage); if (color) { k.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); k.instanceColor.setUsage(THREE.DynamicDrawUsage); } return k;
    };
    this.near = make(near, mat, tinted); coarseShadow(this.near); this.far = far ? make(far, mat, tinted) : null; this.glow = glow && glowMat ? make(glow, glowMat, false) : null;
  }
  get meshes(): THREE.InstancedMesh[] { return [this.near, this.far, this.glow].filter((k) => k !== null); }
  set(i: number, m: THREE.Matrix4, color: THREE.Color, x: number, y: number, z: number, r: number): void { m.toArray(this.m, i * 16); color.toArray(this.c, i * 3); this.s.set([x, y, z, r], i * 4); }
  /** `planes` = view volume; pieces further away than `split` metres use the simple model. Infinity = seen from above, no limits. */
  cull(planes: readonly THREE.Plane[], eye: THREE.Vector3, split: number): void {
    let a = 0, b = 0, g = 0;
    for (let i = 0; i < this.n; i++) {
      const k = i * 4, x = this.s[k]!, y = this.s[k + 1]!, z = this.s[k + 2]!, r = this.s[k + 3]!;
      let out = false; for (let p = 0; p < 4 && !out; p++) { const q = planes[p]!, n = q.normal; out = n.x * x + n.y * y + n.z * z + q.constant < -r; }
      if (out) continue;
      const d = Math.hypot(x - eye.x, y - eye.y, z - eye.z); if (split < 1e6 && d > this.reach + r) continue;
      const far = this.far && d > split;
      this.copy(far ? this.far! : this.near, far ? b++ : a++, i); if (this.glow) this.copy(this.glow, g++, i);
    }
    for (const [mesh, n] of [[this.near, a], [this.far, b], [this.glow, g]] as const) {
      if (!mesh) continue;
      mesh.count = n; mesh.visible = n > 0; if (!n) continue;
      mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true;
      const c = mesh.instanceColor; if (c) { c.clearUpdateRanges(); c.addUpdateRange(0, n * 3); c.needsUpdate = true; }
    }
  }
  private copy(to: THREE.InstancedMesh, k: number, i: number): void {
    const M = to.instanceMatrix.array, C = to.instanceColor?.array;
    for (let j = 0; j < 16; j++) M[k * 16 + j] = this.m[i * 16 + j]!;
    if (C) for (let j = 0; j < 3; j++) C[k * 3 + j] = this.c[i * 3 + j]!;
  }
}

/** Everything beside the road. `update` picks what the camera can see. */
export class Scenery {
  private readonly planes = Array.from({ length: 6 }, () => new THREE.Plane()); private readonly frustum = new THREE.Frustum(...this.planes);
  private readonly pv = new THREE.Matrix4(); private readonly last = new THREE.Vector3(1e9, 0, 0); private readonly lastDir = new THREE.Vector3(); private readonly dir = new THREE.Vector3();
  private lastFov = 0;
  constructor(readonly group: THREE.Group, private readonly layers: readonly Layer[], readonly halos: HaloField | null) {}
  /** Hides parts of land and road that end in the fog, flat markings much earlier. */
  static trim(meshes: readonly THREE.Mesh[], eye: THREE.Vector3, fog: number): void {
    for (const m of meshes) { const b = m.geometry.boundingSphere; if (b) m.visible = fog > 1e5 || eye.distanceTo(b.center) - b.radius < (m.renderOrder > 0 ? Math.min(fog, 130) : m.castShadow ? fog * 0.62 : fog); }
  }
  update(cam: THREE.PerspectiveCamera, split: number): void {
    cam.getWorldDirection(this.dir);
    if (cam.position.distanceToSquared(this.last) < 9 && this.dir.dot(this.lastDir) > 0.9994 && Math.abs(cam.fov * cam.aspect - this.lastFov) < 2) return;
    this.last.copy(cam.position); this.lastDir.copy(this.dir); this.lastFov = cam.fov * cam.aspect;
    cam.updateMatrixWorld(); this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const l of this.layers) l.cull(this.frustum.planes, cam.position, split);
  }
}

export function buildScenery(field: Field, theme: Theme, detail: number, ground: Ground, rich: boolean, shadows: boolean): Scenery {
  const group = new THREE.Group(), plan = PLANS[theme], look = field.look, geom = field.geom;
  const r = rng(hashString(geom.def.id));
  const items: Item[] = [], taken = new Map<string, Item[]>();
  const slot = (x: number, y: number) => `${Math.floor(x / 20)},${Math.floor(y / 20)}`;
  const pick = (w: Record<string, number>) => {
    let v = r() * Object.values(w).reduce((a, b) => a + b, 0);
    for (const [k, q] of Object.entries(w)) if ((v -= q) <= 0) return k;
    return Object.keys(w)[0]!;
  };
  /** Room for the piece, and it must not hide the road from the fixed camera. */
  const fits = (x: number, y: number, radius: number, height: number, room = 0.6): boolean => {
    if (field.clearance(x, y, radius + 3) < radius + room) return false;
    for (let k = 3; k < height * SHADOW + radius; k += 3) {
      if (field.clearance(x - k * Math.SQRT1_2, y + k * Math.SQRT1_2, 12) < Math.min(radius, 4) - 5.6) return false;
    }
    const ci = Math.floor(x / 20), cj = Math.floor(y / 20);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const o of taken.get(`${i},${j}`) ?? []) {
      if (Math.hypot(o.x - x, o.y - y) < (radius + getProp(o.prop).radius * o.scale) * 0.86) return false;
    }
    return true;
  };
  const put = (prop: string, x: number, y: number, yaw: number, scale: number, tint = 0xffffff, h?: number) => {
    const it: Item = { prop, x, y, yaw, scale, tint, h: h ?? ground.height(x, y) };
    items.push(it);
    const k = slot(x, y), l = taken.get(k); if (l) l.push(it); else taken.set(k, [it]);
  };
  const tintOf = (prop: string) => (prop === 'rock' ? look.rock : prop === 'parked' ? CARS[Math.floor(r() * CARS.length)]! : shade());
  const shade = () => { const v = 0.86 + r() * 0.2; return new THREE.Color(v, v * (0.97 + r() * 0.05), v * (0.95 + r() * 0.05)).getHex(); };
  const base = geom.samples[0]!.heading;

  // Grandstand by the start, on whichever side has room
  for (const [d, side] of [[24, 1], [24, -1], [46, 1], [46, -1], [-30, 1], [-30, -1]] as const) {
    const s = geom.at(d / geom.length), p = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 3.4));
    const y = -p[2], c = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 6));
    if (field.clearance(c[0], -c[2], 14) > 4.5 && fits(c[0], -c[2], 5, 5.5, -1)) { put('stand', p[0], y, s.heading + (side > 0 ? 0 : Math.PI), 1, 0xffffff, s.h - 0.3); if (items.length > 1) break; }
  }
  // Billboards
  const boards: { x: number; y: number; h: number; yaw: number; k: number }[] = [];
  for (let d = 70, k = hashString(theme) % SLOGAN_COUNT; d < geom.length - 40; d += 115, k++) {
    for (const side of [1, -1]) {
      const s = geom.at(d / geom.length), p = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 2.2));
      if (Math.abs(s.curvature) > 0.02 || !fits(p[0], -p[2], 2, 4, -0.5)) continue;
      const yaw = s.heading + (side > 0 ? 0 : Math.PI);
      put('frame', p[0], -p[2], yaw, 1, 0xffffff, s.h - 0.2);
      boards.push({ x: p[0], y: -p[2], h: s.h - 0.2, yaw, k });
      break;
    }
  }
  // Lamps
  const pools: THREE.Vector3[] = [];
  if (plan.lamps) for (let d = 12, k = 0; d < geom.length - 8; d += look.night ? 26 : 40, k++) {
    const s = geom.at(d / geom.length), side = k % 2 ? 1 : -1, room = side > 0 ? s.barrierL : s.barrierR;
    if (room < s.width / 2 + 2) continue;
    const p = at(s, side * (room + 1));
    if (field.clearance(p[0], -p[2], 4) < 0.5) continue;
    put('lamp', p[0], -p[2], s.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 1, 0xffffff, s.h);
    if (look.night) pools.push(new THREE.Vector3(...at(s, side * (room - 2.6), 0.06)));
  }
  // Verge pieces
  const S = geom.samples;
  for (let i = 0; i < S.length; i += Math.round(4 / detail)) for (const side of [1, -1]) {
    if (r() > 0.45) continue;
    const s = S[i]!, prop = pick(plan.verge), P = getProp(prop), scale = 0.8 + r() * 0.45;
    const p = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 1.2 + P.radius * scale + r() * 4));
    if (fits(p[0], -p[2], P.radius * scale, P.height * scale)) put(prop, p[0], -p[2], plan.aligned ? s.heading : r() * 6.28, scale, tintOf(prop));
  }
  // Scatter over the whole map
  const g = plan.grid / Math.sqrt(detail), M = 85, c = Math.cos(base), sn = Math.sin(base), R = Math.hypot(field.maxX - field.minX, field.maxY - field.minY) / 2 + M;
  for (let u = -R; u < R; u += g) for (let v = -R; v < R; v += g) {
    if (r() > plan.fill) continue;
    const j = plan.aligned ? 0.12 : 0.9, uu = u + (r() - 0.5) * g * j, vv = v + (r() - 0.5) * g * j;
    const x = field.cx + uu * c - vv * sn, y = field.cy + uu * sn + vv * c;
    if (x < field.minX - M || x > field.maxX + M || y < field.minY - M || y > field.maxY + M) continue;
    const clear = field.clearance(x, y, 90);
    if (clear < 1.5 || clear > 80 || (clear > 45 && r() < 0.4)) continue;
    const sea = field.seaDepth(x, y);
    if (sea > -9) {
      if (sea > 14 && plan.sea && r() < 0.08) { const prop = pick(plan.sea), P = getProp(prop); if (fits(x, y, P.radius * 1.1, 4)) put(prop, x, y, prop === 'ship' ? Math.PI / 4 : r() * 6.28, 1, 0xffffff, look.water!.level + 0.35); }
      continue;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const prop = pick(plan.scatter), P = getProp(prop);
      const scale = plan.aligned ? 0.92 + r() * 0.16 : prop === 'rock' ? 0.7 + r() * 1.6 : 0.8 + r() * 0.55;
      if (!fits(x, y, P.radius * scale, P.height * scale)) continue;
      put(prop, x, y, plan.aligned ? base + Math.floor(r() * 4) * Math.PI / 2 : r() * 6.28, scale, tintOf(prop));
      break;
    }
  }
  if (plan.infill) for (let u = -R; u < R; u += 6.5) for (let v = -R; v < R; v += 6.5) {
    const x = field.cx + u * c - v * sn + r() * 2, y = field.cy + u * sn + v * c + r() * 2, clear = field.clearance(x, y, 60);
    if (r() > 0.75 * detail || clear < 1.5 || clear > 42 || (field.sea && field.seaDepth(x, y) > -9)) continue;
    const prop = pick(plan.infill), P = getProp(prop), scale = 0.9 + r() * 0.25;
    if (fits(x, y, P.radius * scale, P.height * scale, 1)) put(prop, x, y, base + Math.floor(r() * 4) * Math.PI / 2 + (r() - 0.5) * 0.12, scale, tintOf(prop));
  }
  if (theme === 'harbour') for (let k = 0; k < 40 && items.filter((i) => i.prop === 'crane').length < 4; k++) {
    // Cranes stand on the quay, turned to the water.
    const v = (k / 40 - 0.5) * 420, [sx, sy] = field.sea!;
    for (let u = 0; u < 400; u += 4) {
      const x = field.cx + sx * u - sy * v, y = field.cy + sy * u + sx * v;
      if (field.seaDepth(x, y) < -8) continue;
      if (field.clearance(x, y) > 9 && fits(x, y, 6, 16)) put('crane', x, y, Math.PI / 4 + Math.PI, 1);
      break;
    }
  }
  if (theme === 'coast') for (let k = 0; k < 400; k++) {
    const x = field.minX - 40 + r() * (field.maxX - field.minX + 80), y = field.minY - 40 + r() * (field.maxY - field.minY + 80), d = field.seaDepth(x, y);
    if (d > -11 && d < -7 && fits(x, y, 3, 15)) { put('lighthouse', x, y, 0, 1); break; }
  }

  // Ground cover, thinner with distance from the road
  const small: Item[] = [], kinds = Object.keys(plan.floor), per = plan.dense * detail / 10;
  for (const s of S) for (const side of [1, -1]) {
    for (let want = per * (geom.length / S.length); want > 0; want--) {
      if (want < 1 && r() > want) break;
      const p = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 0.9 + r() ** 1.6 * 26)), x = p[0], y = -p[2], prop = kinds.length > 1 ? pick(plan.floor) : kinds[0]!;
      if (field.clearance(x, y, 4) < 0.7 || (field.sea && field.seaDepth(x, y) > -9)) continue;
      if ((taken.get(slot(x, y)) ?? []).some((o) => Math.hypot(o.x - x, o.y - y) < getProp(o.prop).radius * o.scale * 0.9)) continue;
      const t = plan.tints[prop]!; small.push({ prop, x, y, h: ground.height(x, y) - 0.03, yaw: r() * 6.28, scale: 0.75 + r() * 0.75, tint: t[Math.floor(r() * t.length)]! });
    }
  }

  const solid = solidMaterial(rich), glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color(), nor = new THREE.Vector3();
  const layers: Layer[] = [], lights: [number, number, number, number, number][] = [];
  const fill = (list: Item[], tiny: boolean) => {
    const by = new Map<string, Item[]>(); for (const it of list) { const l = by.get(it.prop); if (l) l.push(it); else by.set(it.prop, [it]); }
    for (const [name, l] of by) {
      const P = getProp(name), layer = new Layer(l.length, P.near, tiny ? null : P.far, P.glow, solid, glow, tiny ? 70 : Math.min(look.fog[1], 45 + 42 * Math.max(P.height, P.radius)));
      l.forEach((it, i) => {
        q.setFromAxisAngle(up, it.yaw); if (tiny) q.premultiply(turn.setFromUnitVectors(up, ground.normal(it.x, it.y, nor)));
        m.compose(p.set(it.x, it.h, -it.y), q, sc.setScalar(it.scale)); const hh = P.height * it.scale;
        layer.set(i, m, col.setHex(it.tint), it.x, it.h + hh / 2, -it.y, Math.hypot(P.radius * it.scale, hh / 2) + (tiny ? 3 : 4 + hh * 0.7));
        if (look.night || name === 'chimney') for (const [x, y, z, size, c] of P.halos) { p.set(x, y, z).applyMatrix4(m); lights.push([p.x, p.y, p.z, size, c]); }
      });
      layer.near.castShadow = shadows && P.height > (tiny ? 0.7 : 0.9); layer.near.receiveShadow = shadows;
      layers.push(layer);
    }
  };
  fill(items, false); fill(small, true);
  // Contact shadows that ground every larger piece
  for (const square of [true, false]) {
    const l = items.filter((it) => getProp(it.prop).square === square && it.prop !== 'ship' && it.prop !== 'boat' && it.prop !== 'lamp' && it.prop !== 'frame'); if (!l.length) continue;
    const dark = new THREE.MeshBasicMaterial({ map: square ? softBox() : softDot(), color: 0x000000, transparent: true, opacity: square ? 0.5 : 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
    const layer = new Layer(l.length, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), null, null, dark, null, 220, false);
    l.forEach((it, i) => {
      const P = getProp(it.prop), box = P.square ? boxOf(P.near) : null, w = (box ? box[0] * 1.34 : P.radius * 2.9) * it.scale, d = (box ? box[1] * 1.34 : P.radius * 2.9) * it.scale;
      q.setFromUnitVectors(up, ground.normal(it.x, it.y, nor)).multiply(turn.setFromAxisAngle(up, it.yaw));
      m.compose(p.set(box ? box[2] : 0, 0, box ? box[3] : 0).multiplyScalar(it.scale).applyAxisAngle(up, it.yaw).add(sc.set(it.x, it.h + 0.05, -it.y)), q, sc.set(w, 1, d)); layer.set(i, m, col.setHex(0), it.x, it.h, -it.y, Math.max(w, d));
    });
    layer.near.renderOrder = 1; layer.near.userData.sharedGeometry = false; layers.push(layer);
  }
  for (const l of layers) group.add(...l.meshes);
  const halos = lights.length ? new HaloField(lights.length) : null;
  if (halos) { lights.forEach(([x, y, z, size, c]) => halos.add(x, y, z, size, col.setHex(c), 0.5)); halos.flush(); group.add(halos.points); }
  const plane = new THREE.PlaneGeometry(7, 2.2);
  for (const b of boards) {
    const map = slogan(b.k);
    const mesh = new THREE.Mesh(plane, new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: look.night ? 0.8 : 0.12 }));
    // Boards on the left face the road (towards the right of the driving direction).
    mesh.rotation.y = b.yaw; mesh.position.set(b.x + Math.sin(b.yaw) * 0.02, b.h + 3.4, -b.y + Math.cos(b.yaw) * 0.02);
    group.add(mesh);
  }
  if (pools.length) {
    const geo = new THREE.PlaneGeometry(17, 17).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: softDot(), color: 0xffc873, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, toneMapped: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -20 }), pools.length);
    pools.forEach((v, i) => mesh.setMatrixAt(i, m.makeTranslation(v)));
    mesh.computeBoundingSphere(); mesh.renderOrder = 6; group.add(mesh);
  }
  return new Scenery(group, layers, halos);
}
/** Footprint of a piece: width, depth and centre. */
function boxOf(g: THREE.BufferGeometry): [number, number, number, number] {
  g.computeBoundingBox(); const b = g.boundingBox!; return [b.max.x - b.min.x, b.max.z - b.min.z, (b.max.x + b.min.x) / 2, (b.max.z + b.min.z) / 2];
}
