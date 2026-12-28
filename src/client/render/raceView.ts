import * as THREE from 'three';
import type { CarInput, CarState, ItemEvent, RaceState } from '../../shared/types';
import { getGeometry, type TrackGeometry } from '../../shared/sim/track';
import type { SimCar } from '../../shared/sim/race';
import { clamp, lerp, lerpAngle, type Pose } from '../logic';
import { CarModel } from './cars';
import { Particles, SkidMarks, Weather } from './effects';
import { Field } from './field';
import { ItemsLayer } from './items';
import { buildScenery } from './scenery';
import { disposeTree, type Stage } from './stage';
import { buildTerrain } from './terrain';
import { beamTexture, softDot } from './textures';
import { THEMES, type ThemeLook } from './themes';
import { buildTrack } from './trackMesh';

export type CameraMode = 'iso' | 'chase';
interface Actor { model: CarModel; slope: number; speed: number; beam?: THREE.Mesh }
const ISO_ELEV = 0.81; // rad above the horizon
const ISO_DIR = new THREE.Vector3(Math.cos(ISO_ELEV) * Math.SQRT1_2, Math.sin(ISO_ELEV), Math.cos(ISO_ELEV) * Math.SQRT1_2);
const SMOKE = new THREE.Color(0xe6e8ec), SPARK = new THREE.Color(0xffc34a), WATER = new THREE.Color(0xbfe4f5), SOOT = new THREE.Color(0x3a3a40), FIRE = [new THREE.Color(0xffd34a), new THREE.Color(0xff7a1a), new THREE.Color(0xe8413c)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Everything visible of one race. */
export class RaceView {
  readonly scene = new THREE.Scene();
  readonly geom: TrackGeometry;
  readonly look: ThemeLook;
  mode: CameraMode;
  /** Called for every bolt that leaves a car; bursts raise only one event. */
  onBolt: (owner: number) => void = () => {};
  /** Pixels at the bottom covered by touch controls; shifts nothing but the zoom. */
  compact = false;
  private readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 460);
  private readonly persp = new THREE.PerspectiveCamera(58, 1, 0.5, 1400);
  private readonly world: THREE.Group;
  private readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly actors = new Map<number, Actor>();
  private readonly fx: Particles; private readonly skids: SkidMarks; private readonly weather: Weather | null = null;
  private readonly items: ItemsLayer | null = null;
  private ghost: CarModel | null = null;
  private readonly focus = new THREE.Vector3(); private readonly ahead = new THREE.Vector3();
  private camHeading = 0; private zoom = 50; private shake = 0; private first = true;
  private readonly dust: THREE.Color; private readonly fog: THREE.Fog;

  constructor(private readonly stage: Stage, trackId: string, cars: readonly CarState[], private readonly meId: number, mode: CameraMode, private readonly armed = false) {
    this.geom = getGeometry(trackId); this.mode = mode;
    const theme = this.geom.def.theme, look = this.look = THEMES[theme], tier = stage.tier, scene = this.scene;
    const field = new Field(this.geom, look);
    this.world = new THREE.Group();
    this.world.add(buildTerrain(field, tier.detail < 0.7), buildTrack(this.geom, look, field), buildScenery(field, theme, tier.detail));
    this.world.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
    scene.add(this.world);
    this.world.updateMatrixWorld(true);

    scene.background = new THREE.Color(look.sky[1]);
    this.fog = new THREE.Fog(look.sky[1], ...look.fog);
    scene.add(new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiPower));
    const sun = this.sun = new THREE.DirectionalLight(look.sun, look.sunPower);
    if (tier.shadow) {
      sun.castShadow = true; sun.shadow.mapSize.setScalar(tier.shadow);
      Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 10, far: 330 });
      sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.09; sun.shadow.intensity = look.night ? 0.55 : 0.8;
    }
    scene.add(sun, sun.target);
    this.sky = skyDome(look); scene.add(this.sky);

    this.fx = new Particles(tier.particles); this.skids = new SkidMarks(tier.detail < 0.7 ? 700 : 1600);
    scene.add(this.fx.points, this.skids.mesh);
    if (armed) { this.items = new ItemsLayer(this.geom, this.fx, tier.shadow > 0, (id) => this.onBolt(id)); scene.add(this.items.group); }
    if (look.weather) { this.weather = new Weather(look.weather, look.weather === 'snow' ? Math.round(500 * tier.detail) : Math.round(90 * tier.detail)); scene.add(this.weather.points); }
    this.dust = new THREE.Color(look.ground[0]).lerp(new THREE.Color(0xffffff), 0.25);
    for (const c of cars) this.addCar(c);
  }

  private addCar(c: CarState): Actor {
    const mine = c.id === this.meId;
    const model = new CarModel(c.specId, c.color, { dot: softDot(), silhouette: mine, ...(this.armed ? { gear: c.loadout.gear } : {}), ...(mine || this.meId < 0 ? {} : { name: c.name }) });
    const a: Actor = { model, slope: 0, speed: 0 };
    if (this.look.night) {
      a.beam = new THREE.Mesh(new THREE.PlaneGeometry(17, 9).rotateX(-Math.PI / 2).translate(10.2, 0.1, 0), new THREE.MeshBasicMaterial({ map: beamTexture(), color: 0xfff0c4, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -9, polygonOffsetUnits: -24 }));
      a.beam.renderOrder = 7; model.root.add(a.beam);
    }
    this.actors.set(c.id, a); this.scene.add(model.root);
    return a;
  }

  toggleCamera(): CameraMode { this.mode = this.mode === 'iso' ? 'chase' : 'iso'; this.first = true; return this.mode; }
  /** Camera shake; off for people who prefer less motion. */
  bump(strength: number): void { if (!calm.matches) this.shake = Math.max(this.shake, Math.min(1, strength)); }

  setGhost(specId: string | null, pose?: Pose | null): void {
    if (!specId || !pose) { if (this.ghost) this.ghost.root.visible = false; return; }
    if (!this.ghost) { this.ghost = new CarModel(specId, 0x9fe8ff, { ghost: true }); this.scene.add(this.ghost.root); }
    this.ghost.root.visible = true;
    this.ghost.place(pose.x, pose.y, pose.h, pose.heading, 0);
  }

  /** `poses` are interpolated positions; everything else comes from the state. */
  update(dt: number, state: RaceState, poses: ReadonlyMap<number, Pose>, input: CarInput, focusId = this.meId): void {
    const alive = new Set<number>();
    for (const c of state.cars) {
      alive.add(c.id);
      this.updateCar(dt, c as SimCar, poses.get(c.id) ?? c, c.id === this.meId ? input : null, state);
    }
    for (const [id, a] of this.actors) if (!alive.has(id)) { a.beam?.geometry.dispose(); a.model.dispose(); this.actors.delete(id); }
    this.items?.update(dt, state, poses);
    const me = state.cars.find((c) => c.id === focusId) ?? state.cars[0];
    if (me) this.follow(dt, me, poses.get(me.id) ?? me);
    for (const t of (this.world.children[1]!.userData.scroll ?? []) as THREE.Texture[]) t.offset.x -= dt * 1.6;
    const h = this.stage.renderer.domElement.height;
    this.fx.update(dt, h); this.weather?.update(dt, this.focus, h);
  }

  private updateCar(dt: number, c: SimCar, p: Pose, input: CarInput | null, state: RaceState): void {
    const a = this.actors.get(c.id) ?? this.addCar(c);
    const ch = Math.cos(p.heading), sh = Math.sin(p.heading);
    const vF = c.vx * ch + c.vy * sh, vL = c.vy * ch - c.vx * sh, len = this.geom.length;
    const s = this.geom.at(c.progress), rel = Math.cos(p.heading - s.heading);
    const off = (p.y - s.y) * Math.cos(s.heading) - (p.x - s.x) * Math.sin(s.heading);
    const grade = c.airborne ? clamp(c.vh / Math.max(8, Math.abs(vF)), -0.35, 0.35) : Math.atan((this.geom.groundHeight(c.progress + 1.2 / len, off) - this.geom.groundHeight(c.progress - 1.2 / len, off)) / 2.4) * rel;
    a.slope = lerp(a.slope, grade, Math.min(1, dt * (c.airborne ? 4 : 14)));
    a.model.place(p.x, p.y, p.h, p.heading, a.slope);
    const wreck = c.destroyedUntil > state.tick;
    const accel = dt > 0 ? clamp((vF - a.speed) / dt, -40, 40) : 0;
    const braking = input ? input.brake > 0.1 && vF > 0.5 : accel < -9;
    a.speed = vF;
    const nitro = !!c.nitroOn || (c.boost ?? 0) > 0;
    a.model.update(dt, { steer: input ? input.steer : c.steer ?? 0, braking, nitro, speed: vF, lateral: (c.yaw ?? 0) * vF, accel, damage: c.damage, lightsOn: !!this.look.night, wreck, protect: !wreck && c.protectedUntil > state.tick });
    const gap = this.persp.position.distanceTo(a.model.root.position);
    a.model.setTagScale(this.mode === 'iso' ? this.zoom / 50 : gap > 10 && gap < 80 ? gap * 0.018 : 0);
    if (dt <= 0 || state.phase === 'countdown') return;

    // Tyre marks and particles
    const speed = Math.hypot(vF, vL), P = (fwd: number, left: number, up: number): [number, number, number] => [p.x + ch * fwd - sh * left, p.h + up, -(p.y + sh * fwd + ch * left)];
    const slide = clamp((Math.abs(vL) - 2.5) / 8, 0, 1), locked = braking && speed > 12 && (input ? input.brake > 0.8 : false);
    const loose = c.surface === 'gravel' || c.surface === 'offroad';
    a.model.wheels.forEach((w, i) => {
      if (w.front) return;
      const key = `${c.id}/${i}`;
      if (c.airborne || (slide <= 0 && !locked) || c.surface === 'ice') { this.skids.lift(key); return; }
      const q = P(w.x, -w.z, 0.035); this.skids.add(key, ...q, loose ? 0.2 : 0.25 + slide * 0.4);
    });
    if (wreck) { this.burn(dt, c, P, true); return; }
    if (c.airborne) return;
    const chance = (perSecond: number) => Math.random() < perSecond * dt;
    const r = () => Math.random() - 0.5, back = a.model.wheels[2]!.x, drag = 0.25;
    if (slide > 0.05 && !loose && chance(26 * slide)) this.fx.emit(...P(back, r() * 1.8, 0.25), c.vx * drag + r() * 2, 0.9, -c.vy * drag + r() * 2, SMOKE, { size: 0.9, grow: 3.4, life: 0.8, alpha: 0.34 });
    if (loose && speed > 6 && chance(12 + speed * 0.4)) this.fx.emit(...P(back, r() * 1.9, 0.2), c.vx * drag + r() * 2, 1.3, -c.vy * drag + r() * 2, this.dust, { size: 0.8, grow: 3, life: 0.75, alpha: 0.42 });
    if (c.wet && speed > 6 && chance(40)) this.fx.emit(...P(back, r() * 2, 0.2), c.vx * 0.4 + r() * 4, 4, -c.vy * 0.4 + r() * 4, WATER, { size: 0.35, grow: 0.8, life: 0.5, alpha: 0.7, fall: 14 });
    if (nitro && chance(40)) { const e = a.model.exhausts[0]!; this.fx.emit(...P(e[0] - 0.8, -e[2], e[1]), c.vx * 0.5 + r(), 0.3, -c.vy * 0.5 + r(), SPARK, { size: 0.4, grow: 0.7, life: 0.3, alpha: 0.6 }); }
    this.burn(dt, c, P, false);
  }

  /** Smoke from 60 % damage, flames from 85 %; a wreck burns out. */
  private burn(dt: number, c: SimCar, P: (fwd: number, left: number, up: number) => [number, number, number], wreck: boolean): void {
    const d = wreck ? 1 : c.damage; if (d < 0.6) return;
    const r = () => Math.random() - 0.5, times = (perSecond: number) => Math.min(4, Math.floor(perSecond * dt + Math.random())), hood = this.actors.get(c.id)!.model.wheels[0]!.x * 0.75;
    for (let i = times(wreck ? 26 : 11 + (d - 0.6) * 40); i > 0; i--) this.fx.emit(...P(hood + r() * 0.5, r() * 0.8, 1), c.vx * 0.45 + r(), 2.4, -c.vy * 0.45 + r(), SOOT, { size: 0.95, grow: 2.6, life: wreck ? 1.5 : 1.1, alpha: 0.5 + (d - 0.6) * 0.6 });
    if (d >= 0.85) for (let i = times(wreck ? 22 : 34); i > 0; i--) this.fx.emit(...P(hood + r() * 0.9, r() * 1.1, 0.95), c.vx * 0.7 + r(), 2.2, -c.vy * 0.7 + r(), FIRE[Math.floor(Math.random() * 3)]!, { size: 1.05, grow: -1.1, life: 0.5, alpha: 0.95 });
  }
  /** Effect of one item event at the cars involved. */
  itemEvent(e: ItemEvent, state: RaceState): void {
    const car = state.cars.find((c) => c.id === e.car), target = state.cars.find((c) => c.id === e.target);
    if (e.kind === 'destroyed') this.items?.explode(e.x, e.y, e.h, car?.color ?? 0x888888); else if (e.kind === 'respawn') this.items?.respawn(e.x, e.y, e.h); else this.items?.event(e, car, target);
  }

  /** Shower of sparks at a car. */
  sparks(p: Pose, strength: number): void {
    const n = Math.round(5 + strength * 14);
    for (let i = 0; i < n; i++) this.fx.emit(p.x + (Math.random() - 0.5) * 2, p.h + 0.6, -p.y + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 16, 2 + Math.random() * 6, (Math.random() - 0.5) * 16, SPARK, { size: 0.24, grow: -0.2, life: 0.45, alpha: 1, fall: 18 });
  }

  private follow(dt: number, c: CarState, p: Pose): void {
    const speed = Math.hypot(c.vx, c.vy), W = this.stage.width, H = this.stage.height, k = this.first ? 1 : 1 - Math.exp(-dt * 5);
    // Look ahead along a blend of velocity and track direction.
    const s = this.geom.at(c.progress + (8 + speed * 0.32) / this.geom.length);
    const lead = clamp(speed * 0.3, 0, 15) / Math.max(1, Math.hypot(s.x - p.x, s.y - p.y));
    this.ahead.lerp(new THREE.Vector3((s.x - p.x) * lead * 0.65 + c.vx * 0.1, 0, -(s.y - p.y) * lead * 0.65 - c.vy * 0.1), this.first ? 1 : 1 - Math.exp(-dt * 2.6));
    this.focus.set(p.x + this.ahead.x, lerp(this.first ? p.h : this.focus.y, p.h, k), -p.y + this.ahead.z);
    this.shake = Math.max(0, this.shake - dt * 2.6);
    const j = this.shake ** 2 * 0.9, jx = (Math.random() - 0.5) * j, jy = (Math.random() - 0.5) * j;

    this.zoom = lerp(this.zoom, (this.compact ? 35 : 41) + clamp(speed, 0, 60) * 0.2, this.first ? 1 : 1 - Math.exp(-dt * 1.4));
    if (this.mode === 'iso') {
      const h = Math.max(this.zoom, 46 * H / W) / 2, w = h * W / H, o = this.ortho;
      Object.assign(o, { left: -w, right: w, top: h, bottom: -h }); o.updateProjectionMatrix();
      o.position.copy(this.focus).addScaledVector(ISO_DIR, 190); o.lookAt(this.focus);
      o.position.x += jx; o.position.y += jy;
      this.scene.fog = null; this.sky.visible = false;
    } else {
      const want = speed > 4 && c.vx * Math.cos(p.heading) + c.vy * Math.sin(p.heading) > 0 ? lerpAngle(p.heading, Math.atan2(c.vy, c.vx), 0.35) : p.heading;
      this.camHeading = this.first ? want : lerpAngle(this.camHeading, want, 1 - Math.exp(-dt * 6));
      const cs = Math.cos(this.camHeading), sn = Math.sin(this.camHeading), q = this.persp, dist = 7.6 + speed * 0.035;
      const g = this.geom.at(c.progress - 6 / this.geom.length);
      const y = Math.max(p.h, Math.min(g.h, p.h + 4)) + 3.5;
      q.position.set(p.x - cs * dist + jx, this.first ? y : lerp(q.position.y, y, 1 - Math.exp(-dt * 7)) + jy, -(p.y - sn * dist));
      q.lookAt(p.x + cs * 7, p.h + 1.1, -(p.y + sn * 7));
      q.aspect = W / H; q.fov = 56 + clamp(speed / 60, 0, 1.2) * 14; q.updateProjectionMatrix();
      this.scene.fog = this.fog; this.sky.visible = true; this.sky.position.copy(q.position);
    }
    // The shadow box travels with the view, snapped to texels to avoid shimmer.
    const f = this.mode === 'iso' ? this.focus : new THREE.Vector3(p.x + Math.cos(this.camHeading) * 32, p.h, -p.y - Math.sin(this.camHeading) * 32);
    const snap = 120 / (this.stage.tier.shadow || 1024) * 8, tx = Math.round(f.x / snap) * snap, tz = Math.round(f.z / snap) * snap;
    this.sun.target.position.set(tx, f.y, tz);
    this.sun.position.set(...this.look.sunDir).normalize().multiplyScalar(160).add(this.sun.target.position);
    this.first = false;
  }

  render(): void { if (!this.stage.lost) this.stage.renderer.render(this.scene, this.mode === 'iso' ? this.ortho : this.persp); }

  dispose(): void {
    for (const a of this.actors.values()) { a.beam?.geometry.dispose(); (a.beam?.material as THREE.Material | undefined)?.dispose(); a.model.dispose(); }
    this.actors.clear(); this.ghost?.dispose(); this.fx.dispose(); this.skids.dispose(); this.weather?.dispose(); this.items?.dispose();
    for (const g of this.world.children) disposeTree(g);
    disposeTree(this.sky); this.sun.dispose(); this.scene.clear();
  }
}

function skyDome(look: ThemeLook): THREE.Mesh {
  const g = new THREE.SphereGeometry(1000, 24, 12), p = g.getAttribute('position'), col: number[] = [];
  const top = new THREE.Color(look.sky[0]), low = new THREE.Color(look.sky[1]), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { c.copy(low).lerp(top, clamp((p.getY(i) / 1000 - 0.02) * 2.2, 0, 1) ** 0.7); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -10; m.frustumCulled = false;
  return m;
}
