/** Crates, things on the road and all effects of gear. Everything is instanced or pooled; nothing is created while driving. */
import * as THREE from 'three';
import { boxPositions } from '../../shared/sim/items';
import type { TrackGeometry } from '../../shared/sim/track';
import { MAX_CARS, type CarState, type ItemEntity, type ItemEvent, type RaceState } from '../../shared/types';
import { clamp, type Pose } from '../logic';
import type { GeoBuilder } from './builder';
import type { Particles } from './effects';
import { bolt, chest, coil, cone, plate, rope, tar, tyre } from './gear';
import { softDot } from './textures';

const ENTITIES = 40, RINGS = 8, BALLS = 24, SCRAPS = 56;
const C = (hex: number) => new THREE.Color(hex);
const SPARK = C(0xffc34a), HOT = C(0xff7a1a), YOLK = C(0xffe27a), SOOT = C(0x35343c), SMOKE = C(0xd9dbe0), PITCH = C(0x1d1a26), MINT = C(0x7dffc0), VIOLET = C(0xc79bff), FLASH = C(0xffffff), DUST = C(0xd8cdb8);
const UP = new THREE.Vector3(0, 1, 0), HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

interface Ring { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; t: number; span: number; from: number; to: number; alpha: number }
interface Ball { x: number; y: number; z: number; t: number; span: number; size: number; delay: number; color: THREE.Color }
interface Scrap { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; ax: THREE.Vector3; angle: number; floor: number; life: number; size: THREE.Vector3 }

export class ItemsLayer {
  readonly group = new THREE.Group();
  private readonly mats: THREE.Material[] = []; private readonly geos: THREE.BufferGeometry[] = [];
  private readonly crates: THREE.InstancedMesh; private readonly halos: THREE.InstancedMesh;
  private readonly spots: { x: number; y: number; h: number; rot: THREE.Quaternion; pop: number; turn: number }[];
  private readonly kinds: Record<ItemEntity['kind'], THREE.InstancedMesh>;
  private readonly seen = new Map<number, { x: number; y: number; h: number; rot: THREE.Quaternion; age: number; tick: number }>();
  private readonly ropes: THREE.InstancedMesh; private readonly shields: THREE.InstancedMesh; private readonly coils: THREE.InstancedMesh;
  private readonly balls: THREE.InstancedMesh; private readonly scraps: THREE.InstancedMesh;
  private readonly rings: Ring[] = []; private readonly fire: Ball[] = []; private readonly debris: Scrap[] = [];
  private readonly jumps = new Map<number, number>();
  private nextRing = 0; private nextBall = 0; private nextScrap = 0; private clock = 0; private frame = 0;
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly q2 = new THREE.Quaternion();
  private readonly v = new THREE.Vector3(); private readonly s = new THREE.Vector3(); private readonly e = new THREE.Euler(0, 0, 0, 'YZX');

  constructor(private readonly geom: TrackGeometry, private readonly fx: Particles, shadows: boolean, private readonly onBolt: (owner: number) => void) {
    const solid = this.mat(new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 60, specular: 0x555b66, emissive: 0x221c18 }));
    const many = (b: GeoBuilder, m: THREE.Material, n: number, order = 9) => {
      const g = b.build(); this.geos.push(g);
      const k = new THREE.InstancedMesh(g, m, n); k.frustumCulled = false; k.renderOrder = order; k.count = 0; k.castShadow = shadows && m === solid;
      k.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(k); return k;
    };
    this.spots = boxPositions(geom).map((p, i) => ({ ...p, rot: this.lie(p.x, p.y, p.h, 0), pop: 1, turn: i * 1.7 }));
    this.crates = many(chest(), solid, Math.max(1, this.spots.length));
    const dot = new THREE.PlaneGeometry(4.6, 4.6).rotateX(-Math.PI / 2); this.geos.push(dot);
    this.halos = new THREE.InstancedMesh(dot, this.mat(new THREE.MeshBasicMaterial({ map: softDot(), color: 0xffd23c, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -20 })), Math.max(1, this.spots.length));
    this.halos.frustumCulled = false; this.halos.renderOrder = 6; this.halos.count = 0; this.group.add(this.halos);

    const wet = this.mat(new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 140, specular: 0x9a94b8, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -20 }));
    const bright = this.mat(new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.kinds = { tar: many(tar(), wet, ENTITIES, 7), cone: many(cone(), solid, ENTITIES), tyre: many(tyre(), solid, ENTITIES), bolt: many(bolt(), bright, ENTITIES), plate: many(plate(), solid, ENTITIES) };
    this.ropes = many(rope(), bright, MAX_CARS); this.coils = many(coil(), solid, MAX_CARS);

    const ball = new THREE.IcosahedronGeometry(1, 1); this.geos.push(ball);
    const plain = (m: THREE.Material, n: number, order: number) => { const k = new THREE.InstancedMesh(ball, m, n); k.frustumCulled = false; k.renderOrder = order; k.count = 0; this.group.add(k); return k; };
    this.shields = plain(this.mat(new THREE.MeshPhongMaterial({ color: 0x5ee08a, emissive: 0x1f8a5a, transparent: true, opacity: 0.3, flatShading: true, shininess: 100, specular: 0xffffff, depthWrite: false })), MAX_CARS, 13);
    this.balls = plain(this.mat(new THREE.MeshBasicMaterial({ color: 0xffffff })), BALLS, 14);
    for (let i = 0; i < BALLS; i++) { this.fire.push({ x: 0, y: 0, z: 0, t: 9, span: 1, size: 0, delay: 0, color: YOLK }); this.balls.setColorAt(i, YOLK); }
    const box = new THREE.BoxGeometry(1, 1, 1); this.geos.push(box);
    this.scraps = new THREE.InstancedMesh(box, this.mat(new THREE.MeshPhongMaterial({ flatShading: true, shininess: 30 })), SCRAPS);
    this.scraps.frustumCulled = false; this.scraps.count = 0; this.scraps.castShadow = shadows; this.group.add(this.scraps);
    for (let i = 0; i < SCRAPS; i++) { this.debris.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, ax: new THREE.Vector3(1, 0, 0), angle: 0, floor: 0, life: 0, size: new THREE.Vector3(1, 1, 1) }); this.scraps.setColorAt(i, SOOT); }
    const hoop = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2); this.geos.push(hoop);
    for (let i = 0; i < RINGS; i++) {
      const mesh = new THREE.Mesh(hoop as THREE.BufferGeometry, this.mat(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })));
      mesh.visible = false; mesh.renderOrder = 14; mesh.frustumCulled = false; this.group.add(mesh); this.rings.push({ mesh, t: 1, span: 1, from: 0, to: 1, alpha: 0 });
    }
  }
  private mat<T extends THREE.Material>(m: T): T { this.mats.push(m); return m; }
  /** Rotation that lays something flat on the road at this place. */
  private lie(x: number, y: number, h: number, heading: number): THREE.Quaternion {
    const l = this.geom.locate(x, y, h), d = 1.5 / this.geom.length, rel = heading - l.sample.heading;
    const grade = Math.atan((this.geom.groundHeight(l.t + d, l.offset) - this.geom.groundHeight(l.t - d, l.offset)) / 3) * Math.cos(rel);
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(0, heading, grade, 'YZX'));
  }

  update(dt: number, state: RaceState, poses: ReadonlyMap<number, Pose>): void {
    this.clock += dt; this.frame++;
    this.updateCrates(dt, state); this.updateEntities(dt, state); this.updateCars(dt, state, poses);
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt / r.span; const k = clamp(r.t, 0, 1);
      r.mesh.scale.setScalar(r.from + (r.to - r.from) * (1 - (1 - k) ** 2)); r.mesh.material.opacity = r.alpha * (1 - k); if (k >= 1) r.mesh.visible = false;
    }
    let n = 0;
    this.fire.forEach((b) => {
      if (b.t >= 1) return;
      if (b.delay > 0) { b.delay -= dt; return; }
      b.t += dt / b.span; const k = Math.min(1, b.t), size = b.size * (k < 0.35 ? k / 0.35 : 1 - ((k - 0.35) / 0.65) ** 2);
      if (size <= 0.01) return;
      b.y += dt * 2.2; this.balls.setMatrixAt(n, this.m.compose(this.v.set(b.x, b.y, b.z), this.q.setFromAxisAngle(UP, b.t * 2 + b.size), this.s.setScalar(size))); this.balls.setColorAt(n++, b.color);
    });
    this.commit(this.balls, n); if (n) this.balls.instanceColor!.needsUpdate = true;
    n = 0; let last = 0;
    this.debris.forEach((d, i) => {
      if (d.life <= 0) { this.scraps.setMatrixAt(i, HIDDEN); return; }
      d.life -= dt; d.vy -= 20 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.angle += d.spin * dt;
      if (d.y < d.floor + 0.1) { d.y = d.floor + 0.1; d.vy = Math.abs(d.vy) * 0.36; d.vx *= 0.55; d.vz *= 0.55; d.spin *= 0.5; }
      const k = Math.min(1, d.life * 3); last = i + 1; n++;
      this.scraps.setMatrixAt(i, this.m.compose(this.v.set(d.x, d.y, d.z), this.q.setFromAxisAngle(d.ax, d.angle), this.s.copy(d.size).multiplyScalar(k)));
    });
    this.commit(this.scraps, n ? last : 0);
  }
  private commit(mesh: THREE.InstancedMesh, n: number): void { mesh.visible = n > 0; if (n || mesh.count) { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; } }

  private updateCrates(dt: number, state: RaceState): void {
    let n = 0;
    this.spots.forEach((p, i) => {
      const box = state.boxes[i], there = !!box && state.items && box.readyAt <= state.tick;
      p.pop = there ? Math.min(1, p.pop + dt * 3.5) : 0;
      if (p.pop <= 0) return;
      const k = p.pop < 1 ? p.pop * (1.7 - 0.7 * p.pop) : 1, bob = Math.sin(this.clock * 2.6 + p.turn) * 0.12;
      this.q.copy(p.rot).multiply(this.q2.setFromAxisAngle(UP, this.clock * 1.3 + p.turn));
      this.crates.setMatrixAt(n, this.m.compose(this.v.set(p.x, p.h + 0.55 + bob, -p.y), this.q, this.s.setScalar(k * 0.95)));
      this.halos.setMatrixAt(n++, this.m.compose(this.v.set(p.x, p.h + 0.05, -p.y), p.rot, this.s.setScalar(k)));
    });
    this.commit(this.crates, n); this.commit(this.halos, n);
  }

  private updateEntities(dt: number, state: RaceState): void {
    const count = { tar: 0, cone: 0, tyre: 0, bolt: 0, plate: 0 };
    for (const e of state.entities) {
      let p = this.seen.get(e.id);
      if (!p) {
        this.seen.set(e.id, p = { x: e.x, y: e.y, h: e.h, rot: this.lie(e.x, e.y, e.h, e.heading), age: 0, tick: 0 });
        if (e.kind === 'bolt') { this.fx.emit(e.x, e.h + 0.5, -e.y, e.vx * 0.3, 0, -e.vy * 0.3, SPARK, { size: 0.8, grow: -3, life: 0.12, alpha: 1 }); this.onBolt(e.owner); }
      }
      p.age += dt; p.tick = this.frame;
      // Online the positions come at a lower rate: move on by speed and close the gap softly.
      p.x += e.vx * dt; p.y += e.vy * dt;
      const dx = e.x - p.x, dy = e.y - p.y, k = Math.hypot(dx, dy) > 6 ? 1 : 1 - Math.exp(-dt * 16);
      p.x += dx * k; p.y += dy * k; p.h += (e.h - p.h) * k;
      const mesh = this.kinds[e.kind], i = count[e.kind]; if (!mesh || i >= ENTITIES) continue;
      count[e.kind]++;
      const left = (e.until - state.tick) / 60, leaving = clamp(left * 2.5, 0, 1), speed = Math.hypot(e.vx, e.vy);
      let y = p.h, size = 1;
      if (e.kind === 'tar') { size = 2.2 * Math.min(1, 0.25 + p.age * 4) * (0.3 + 0.7 * leaving); y += 0.03; this.q.copy(p.rot); }
      else if (e.kind === 'plate') { size = 0.95 * leaving; y += 0.02 + (Math.sin(this.clock * 70) + 1) * 0.02; this.q.copy(p.rot).multiply(this.q2.setFromAxisAngle(UP, Math.sin(this.clock * 53) * 0.03)); }
      else if (e.kind === 'cone') { size = 1.15; y += 0.75; this.q.setFromEuler(this.e.set(0, e.heading, -Math.PI / 2)).multiply(this.q2.setFromAxisAngle(UP, p.age * 14)); }
      else if (e.kind === 'tyre') { y += 0.62; this.q.setFromEuler(this.e.set(0, Math.atan2(e.vy, e.vx || 1e-6), -p.age * speed / 0.62)); }
      else { y += 0.45; this.q.setFromEuler(this.e.set(0, e.heading, 0)); }
      mesh.setMatrixAt(i, this.m.compose(this.v.set(p.x, y, -p.y), this.q, this.s.setScalar(size)));
      if (dt > 0 && e.kind === 'tyre' && Math.random() < dt * 22) this.fx.emit(p.x, p.h + 0.15, -p.y, Math.random() - 0.5, 0.8, Math.random() - 0.5, DUST, { size: 0.5, grow: 2, life: 0.5, alpha: 0.4 });
      if (dt > 0 && e.kind === 'cone' && Math.random() < dt * 25) this.fx.emit(p.x, y, -p.y, 0, 0, 0, HOT, { size: 0.6, grow: -0.9, life: 0.35, alpha: 0.5 });
    }
    for (const [id, p] of this.seen) if (p.tick !== this.frame) this.seen.delete(id);
    for (const k of Object.keys(count) as ItemEntity['kind'][]) this.commit(this.kinds[k], count[k]);
  }

  private updateCars(dt: number, state: RaceState, poses: ReadonlyMap<number, Pose>): void {
    let r = 0, b = 0, c = 0;
    const at = (car: CarState) => poses.get(car.id) ?? car;
    for (const car of state.cars) {
      if (car.destroyedUntil > state.tick) continue;
      const p = at(car);
      if (car.ropeUntil > state.tick && car.ropeTarget !== null && r < MAX_CARS) {
        const o = state.cars.find((k) => k.id === car.ropeTarget);
        if (o && o.destroyedUntil <= state.tick) {
          const t = at(o), a = new THREE.Vector3(p.x + Math.cos(p.heading) * 1.9, p.h + 0.7, -(p.y + Math.sin(p.heading) * 1.9)), z = this.v.set(t.x - Math.cos(t.heading) * 1.9, t.h + 0.7, -(t.y - Math.sin(t.heading) * 1.9)).sub(a);
          const len = z.length(); this.q.setFromUnitVectors(new THREE.Vector3(1, 0, 0), z.divideScalar(len || 1));
          this.ropes.setMatrixAt(r++, this.m.compose(a, this.q, this.s.set(len, 1, 1)));
        }
      }
      if (car.shieldUntil > state.tick && b < MAX_CARS) {
        const left = (car.shieldUntil - state.tick) / 60, k = Math.min(1, left * 4) * (1 + Math.sin(this.clock * 9) * 0.02);
        if (left > 0.8 || this.clock % 0.2 < 0.13) this.shields.setMatrixAt(b++, this.m.compose(this.v.set(p.x, p.h + 0.7, -p.y), this.q.setFromEuler(this.e.set(0, p.heading + this.clock, 0)), this.s.set(2.7 * k, 1.75 * k, 2.7 * k)));
      }
      const jump = this.jumps.get(car.id);
      if (jump !== undefined && c < MAX_CARS) {
        const t = jump + dt; if (t > 0.45) this.jumps.delete(car.id); else this.jumps.set(car.id, t);
        const ground = this.geom.locate(p.x, p.y, p.h, car.progress).sample.h;
        this.coils.setMatrixAt(c++, this.m.compose(this.v.set(p.x, ground, -p.y), this.q.identity(), this.s.set(1.5, Math.max(0.2, Math.min(2.4, p.h - ground + 0.3)) * (t > 0.3 ? 1 - (t - 0.3) / 0.15 : 1), 1.5)));
      }
      if (dt <= 0) continue;
      const near = (n: number) => (Math.random() - 0.5) * n;
      if (car.jammedUntil > state.tick && Math.random() < dt * 14) this.fx.emit(p.x + near(2), p.h + 1.3 + near(1), -p.y + near(2), near(5), near(5), near(5), VIOLET, { size: 0.32, grow: -0.3, life: 0.35, alpha: 1 });
      if (car.slowUntil > state.tick && !car.airborne && Math.random() < dt * 16) this.fx.emit(p.x + near(2), p.h + 0.3, -p.y + near(2), near(3), 2.5, near(3), PITCH, { size: 0.38, grow: 0, life: 0.45, alpha: 0.9, fall: 12 });
    }
    this.commit(this.ropes, r); this.commit(this.shields, b); this.commit(this.coils, c);
  }

  // ---- one-shot effects ----
  ring(x: number, y: number, h: number, color: number, from: number, to: number, span: number, alpha = 0.85): void {
    const r = this.rings[this.nextRing++ % RINGS]!;
    r.mesh.position.set(x, h + 0.35, -y); r.mesh.material.color.setHex(color); r.mesh.visible = true; Object.assign(r, { t: 0, span, from, to, alpha }); r.mesh.scale.setScalar(from); r.mesh.material.opacity = alpha;
  }
  private ball(x: number, y: number, z: number, size: number, span: number, delay: number, color: THREE.Color): void { Object.assign(this.fire[this.nextBall++ % BALLS]!, { x, y, z, t: 0, span, size, delay, color }); }
  /** Soft white camera flash. */
  private glare(x: number, y: number, h: number, size: number): void { for (const [k, life] of [[1, 0.28], [0.5, 0.42]] as const) this.fx.emit(x, h, -y, 0, 0, 0, FLASH, { size: size * k, grow: 2, life, alpha: 1 }); }
  /** Cloud of `n` particles flying apart. */
  burst(x: number, y: number, h: number, n: number, color: THREE.Color, speed: number, o: { size: number; grow: number; life: number; alpha: number; fall?: number }): void {
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, v = speed * (0.4 + Math.random() * 0.6); this.fx.emit(x, h + 0.6, -y, Math.cos(a) * v, Math.random() * speed * 0.6, Math.sin(a) * v, color, o); }
  }
  explode(x: number, y: number, h: number, paint: number): void {
    const r = () => Math.random() - 0.5;
    this.ball(x, h + 0.9, -y, 3, 0.4, 0, FLASH);
    for (let i = 0; i < 8; i++) this.ball(x + r() * 3.6, h + 0.8 + Math.random() * 1.6, -y + r() * 3.6, 1 + Math.random() * 1.1, 0.5 + Math.random() * 0.35, 0.05 + i * 0.03, i % 3 === 0 ? HOT : i % 3 === 1 ? YOLK : SPARK);
    this.ring(x, y, h, 0xfff0c0, 1, 9, 0.5);
    this.burst(x, y, h, 16, SOOT, 5, { size: 1.6, grow: 2.6, life: 1.5, alpha: 0.6 }); this.burst(x, y, h, 14, SPARK, 14, { size: 0.3, grow: -0.2, life: 0.7, alpha: 1, fall: 16 });
    const own = new THREE.Color(paint);
    for (let i = 0; i < 14; i++) {
      const k = this.nextScrap++ % SCRAPS, d = this.debris[k]!, a = Math.random() * 6.283, v = 4 + Math.random() * 8;
      Object.assign(d, { x: x + r(), y: h + 1, z: -y + r(), vx: Math.cos(a) * v, vy: 5 + Math.random() * 8, vz: Math.sin(a) * v, spin: 6 + Math.random() * 12, angle: 0, floor: h, life: 1.6 + Math.random() * 0.5 });
      d.ax.set(r(), r(), r()).normalize(); d.size.set(0.25 + Math.random() * 0.75, 0.1, 0.2 + Math.random() * 0.5); this.scraps.setColorAt(k, i % 3 ? own : SOOT);
    }
    this.scraps.instanceColor!.needsUpdate = true;
  }
  respawn(x: number, y: number, h: number): void {
    this.ring(x, y, h, 0x9ff4ff, 5.5, 1.6, 0.45); this.ring(x, y, h + 0.8, 0xffffff, 4.5, 1.2, 0.6, 0.6);
    this.burst(x, y, h, 14, C(0x9ff4ff), 3, { size: 0.4, grow: -0.3, life: 0.8, alpha: 0.9 });
  }
  /** What one event looks like; hits on cars are sparks, wrecks explode. */
  event(e: ItemEvent, car: CarState | undefined, target: CarState | undefined): void {
    const { x, y, h } = e;
    if (e.kind === 'pickup') { this.ring(x, y, h, 0xffd23c, 0.6, 3, 0.35); this.burst(x, y, h, 9, YOLK, 7, { size: 0.36, grow: -0.3, life: 0.5, alpha: 1, fall: 9 }); return; }
    if (e.kind === 'blocked') { const p = target ?? e; this.ring(p.x, p.y, p.h, 0x5ee08a, 1.5, 4, 0.35); this.burst(p.x, p.y, p.h, 10, MINT, 8, { size: 0.32, grow: -0.2, life: 0.5, alpha: 1 }); return; }
    if (e.kind === 'hit') {
      const k = clamp(e.damage / 0.35, 0.05, 1), p = target ?? e;
      if (e.item === 'radar') { this.glare(p.x, p.y, p.h + 1.6, 4); this.ring(p.x, p.y, p.h, 0xffffff, 1, 4, 0.3); return; }
      if (e.item === 'jammer') { this.ring(p.x, p.y, p.h, 0xc79bff, 3, 1, 0.4); return; }
      if (e.item === 'tar') { this.burst(p.x, p.y, p.h, 12, PITCH, 6, { size: 0.5, grow: 0.3, life: 0.6, alpha: 0.95, fall: 12 }); return; }
      if (e.damage <= 0) return;
      this.burst(p.x, p.y, p.h, Math.round(4 + k * 16), SPARK, 6 + k * 9, { size: 0.26 + k * 0.14, grow: -0.2, life: 0.5, alpha: 1, fall: 15 });
      if (k > 0.3) { this.ball(p.x, p.h + 0.9, -p.y, 0.9 + k * 1.1, 0.3, 0, YOLK); this.burst(p.x, p.y, p.h, Math.round(k * 7), SMOKE, 3, { size: 1, grow: 2.4, life: 0.7, alpha: 0.5 }); }
      return;
    }
    if (e.kind !== 'use') return;
    const p = car ?? e, ch = Math.cos(car?.heading ?? 0), sh = Math.sin(car?.heading ?? 0);
    switch (e.item) {
      case 'cone': case 'tyre': this.burst(p.x + ch * 2, p.y + sh * 2, p.h, 5, SMOKE, 3, { size: 0.7, grow: 2, life: 0.4, alpha: 0.5 }); break;
      case 'tar': case 'plate': this.burst(p.x - ch * 2.4, p.y - sh * 2.4, p.h, 5, e.item === 'tar' ? PITCH : DUST, 3, { size: 0.5, grow: 1, life: 0.4, alpha: 0.8 }); break;
      case 'horn': for (const [a, b, s] of [[1, 12, 0.5], [0.5, 9, 0.6], [0.2, 6, 0.7]] as const) this.ring(p.x, p.y, p.h + b * 0.03, 0xffe27a, a, b, s); this.burst(p.x, p.y, p.h, 14, DUST, 15, { size: 0.9, grow: 2.5, life: 0.5, alpha: 0.45 }); break;
      case 'spring': this.jumps.set(e.car, 0); this.ring(p.x, p.y, p.h, 0xe8413c, 0.8, 3.2, 0.3); break;
      case 'rope': this.burst(p.x + ch * 2, p.y + sh * 2, p.h, 5, YOLK, 4, { size: 0.3, grow: 0, life: 0.3, alpha: 0.9 }); break;
      case 'radar': this.glare(p.x, p.y, p.h + 2, 6); this.ring(p.x, p.y, p.h + 1, 0xffffff, 1, 15, 0.45, 0.7); break;
      case 'service': this.ring(p.x, p.y, p.h, 0x5ee08a, 3.4, 1, 0.5); this.burst(p.x, p.y, p.h, 14, MINT, 3, { size: 0.45, grow: -0.3, life: 0.9, alpha: 1 }); break;
      case 'jammer': this.ring(p.x, p.y, p.h, 0xb07cff, 1, 25, 0.7, 0.8); this.ring(p.x, p.y, p.h + 0.6, 0xff5ac8, 1, 17, 0.6, 0.6); break;
    }
  }
  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
    for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose();
  }
}
