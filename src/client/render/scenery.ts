import * as THREE from 'three';
import type { Theme } from '../../shared/types';
import { hashString, rng } from '../logic';
import type { Field } from './field';
import { getProp } from './props';
import { slogan, SLOGAN_COUNT, softDot } from './textures';
import { at } from './trackMesh';

interface Item { prop: string; x: number; y: number; h: number; yaw: number; scale: number; tint: number }
interface Plan {
  /** scatter: prop -> weight; `grid` = spacing in metres, `fill` = share of cells used */
  scatter: Record<string, number>; grid: number; fill: number; aligned?: boolean;
  /** small pieces close to the barrier */
  verge: Record<string, number>; lamps?: boolean; sea?: Record<string, number>;
}
const PLANS: Record<Theme, Plan> = {
  city: { scatter: { towerA: 3, towerB: 3, towerC: 2, shop: 3, tree: 2 }, grid: 17, fill: 0.85, aligned: true, verge: { tree: 3, bush: 2, tyres: 1 }, lamps: true },
  forest: { scatter: { pine: 6, tree: 3, birch: 3, bush: 2, rock: 1 }, grid: 8.5, fill: 0.8, verge: { bush: 4, birch: 2, bales: 1, tyres: 1 } },
  desert: { scatter: { cactus: 5, rock: 5, mesa: 1.6, bush: 1 }, grid: 17, fill: 0.62, verge: { cactus: 3, rock: 4, tyres: 1 } },
  snow: { scatter: { pineSnow: 9, rock: 1, hut: 0.35, snowman: 0.25 }, grid: 10, fill: 0.72, verge: { pineSnow: 3, snowman: 1, bales: 0.6 } },
  harbour: { scatter: { boxes1: 4, boxes2: 3, boxes3: 2, hall: 1.2, tank: 0.8 }, grid: 17, fill: 0.72, aligned: true, verge: { tyres: 2, boxes3: 1 }, lamps: true, sea: { ship: 1, boat: 3 } },
  mountain: { scatter: { pine: 6, rock: 5, bush: 2, hut: 0.2 }, grid: 11, fill: 0.62, verge: { rock: 4, bush: 3, pine: 1 } },
  night: { scatter: { neonA: 3, neonB: 3, neonC: 2 }, grid: 18, fill: 0.72, aligned: true, verge: { tyres: 1, bush: 1 }, lamps: true },
  industrial: { scatter: { hall: 3, tank: 3, chimney: 1.6, pipes: 2, boxes1: 1.2 }, grid: 20, fill: 0.78, aligned: true, verge: { tyres: 2, pipes: 1, boxes3: 1 }, lamps: true },
  coast: { scatter: { palm: 6, bush: 3, beachHouse: 0.8, rock: 0.8 }, grid: 13, fill: 0.62, verge: { palm: 4, chair: 2, parasol: 2, bush: 1 }, sea: { boat: 1 } },
};
const CHUNK = 130;
/** cot of the fixed camera's elevation: how far a unit of height hides the ground behind it. */
const SHADOW = 0.95;

export function buildScenery(field: Field, theme: Theme, detail: number): THREE.Group {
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
      if (field.clearance(x - k * Math.SQRT1_2, y + k * Math.SQRT1_2, 12) < Math.min(radius, 4) - 4.2) return false;
    }
    const ci = Math.floor(x / 20), cj = Math.floor(y / 20);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const o of taken.get(`${i},${j}`) ?? []) {
      if (Math.hypot(o.x - x, o.y - y) < (radius + getProp(o.prop).radius * o.scale) * 0.86) return false;
    }
    return true;
  };
  const put = (prop: string, x: number, y: number, yaw: number, scale: number, tint = 0xffffff, h?: number) => {
    const it: Item = { prop, x, y, yaw, scale, tint, h: h ?? field.height(x, y) };
    items.push(it);
    const k = slot(x, y), l = taken.get(k); if (l) l.push(it); else taken.set(k, [it]);
  };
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
    const p = at(s, side * (room + 0.7));
    if (field.clearance(p[0], -p[2], 4) < 0.3) continue;
    put('lamp', p[0], -p[2], s.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 1, 0xffffff, s.h);
    if (look.night) pools.push(new THREE.Vector3(...at(s, side * (room - 2.6), 0.06)));
  }
  // Verge pieces
  const S = geom.samples;
  for (let i = 0; i < S.length; i += Math.round(4 / detail)) for (const side of [1, -1]) {
    if (r() > 0.45) continue;
    const s = S[i]!, prop = pick(plan.verge), P = getProp(prop), scale = 0.8 + r() * 0.45;
    const p = at(s, side * ((side > 0 ? s.barrierL : s.barrierR) + 1.2 + P.radius * scale + r() * 4));
    if (fits(p[0], -p[2], P.radius * scale, P.height * scale)) put(prop, p[0], -p[2], plan.aligned ? s.heading : r() * 6.28, scale, prop === 'rock' ? look.rock : shade());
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
      put(prop, x, y, plan.aligned ? base + Math.floor(r() * 4) * Math.PI / 2 : r() * 6.28, scale, prop === 'rock' ? look.rock : shade());
      break;
    }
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

  // One instanced mesh per piece and map chunk, so that off-screen parts are culled.
  const buckets = new Map<string, Item[]>();
  for (const it of items) {
    const k = `${it.prop}|${Math.floor(it.x / CHUNK)}|${Math.floor(it.y / CHUNK)}`;
    const l = buckets.get(k); if (l) l.push(it); else buckets.set(k, [it]);
  }
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true }), glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  for (const list of buckets.values()) {
    const P = getProp(list[0]!.prop);
    for (const [geo, mat] of [[P.solid, solid], [P.glow, glow]] as const) {
      if (!geo) continue;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => {
        m.compose(p.set(it.x, it.h, -it.y), q.setFromAxisAngle(up, it.yaw), sc.setScalar(it.scale));
        mesh.setMatrixAt(i, m);
        if (mat === solid) mesh.setColorAt(i, col.setHex(it.tint));
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = mat === solid && P.height > 1.2; mesh.receiveShadow = mat === solid;
      mesh.userData.sharedGeometry = true;
      group.add(mesh);
    }
  }
  const plane = new THREE.PlaneGeometry(7, 2.2);
  for (const b of boards) {
    const map = slogan(b.k);
    const mesh = new THREE.Mesh(plane, new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: look.night ? 0.75 : 0.1 }));
    // Boards on the left face the road (towards the right of the driving direction).
    mesh.rotation.y = b.yaw; mesh.position.set(b.x + Math.sin(b.yaw) * 0.02, b.h + 3.4, -b.y + Math.cos(b.yaw) * 0.02);
    group.add(mesh);
  }
  if (pools.length) {
    const geo = new THREE.PlaneGeometry(17, 17).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: softDot(), color: 0xffc873, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -20 }), pools.length);
    pools.forEach((v, i) => mesh.setMatrixAt(i, m.makeTranslation(v)));
    mesh.computeBoundingSphere(); mesh.renderOrder = 6; group.add(mesh);
  }
  return group;
}
