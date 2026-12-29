import * as THREE from 'three';
import type { CarInput, CarState, ItemEvent, RaceState } from '../../shared/types';
import { getGeometry, type TrackGeometry } from '../../shared/sim/track';
import type { SimCar } from '../../shared/sim/race';
import { clamp, lerp, lerpAngle, type Pose } from '../logic';
import { CarModel } from './cars';
import { HaloField, Particles, SkidMarks, Weather } from './effects';
import { Field } from './field';
import { ItemsLayer } from './items';
import { skyDome } from './materials';
import { buildScenery, Scenery } from './scenery';
import { disposeTree, type Stage } from './stage';
import { buildTerrain } from './terrain';
import { beamTexture } from './textures';
import { THEMES, type ThemeLook } from './themes';
import { buildTrack } from './trackMesh';

export type CameraMode = 'iso' | 'chase';
interface Actor { model: CarModel; slope: number; speed: number; beam?: THREE.Mesh }
/** View from above: elevation over the horizon, opening angle, fixed compass direction. */
const ISO_ELEV = 0.94, ISO_FOV = 32;
const ISO_DIR = new THREE.Vector3(Math.cos(ISO_ELEV) * Math.SQRT1_2, Math.sin(ISO_ELEV), Math.cos(ISO_ELEV) * Math.SQRT1_2);
/** The lower part of a perspective picture shows less ground than the upper one; the target moves by this share of the picture height. */
const ISO_SHIFT = 0.075;
const BRAKE = new THREE.Color(0xff2a14), BEAM = new THREE.Color(0xffe9bd), JET = new THREE.Color(0x4aa8ff), CORE = new THREE.Color(0xd8f0ff), EMBER = new THREE.Color(0xff7a24);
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
  private readonly above = new THREE.PerspectiveCamera(ISO_FOV, 1, 8, 520);
  private readonly persp = new THREE.PerspectiveCamera(58, 1, 0.5, 1400);
  private readonly world: THREE.Group;
  private readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly scenery: Scenery; private readonly halos = new HaloField(160); private readonly scroll: THREE.Texture[]; private readonly ground: THREE.Mesh[];
  /** Axes of the shadow map in the world. */
  private readonly sunR = new THREE.Vector3(); private readonly sunU = new THREE.Vector3(); private readonly sunD = new THREE.Vector3(); private readonly spot = new THREE.Vector3();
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
    const { group: land, ground } = buildTerrain(field, tier.detail < 0.7, tier.rich), track = buildTrack(this.geom, look, field, tier.rich);
    this.scenery = buildScenery(field, theme, tier.detail, ground, tier.rich, tier.shadow > 0);
    this.world.add(land, track, this.scenery.group);
    this.ground = [...land.children, ...track.children].filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && o.position.lengthSq() === 0);
    this.scroll = [land, track].flatMap((g) => (g.userData.scroll ?? []) as THREE.Texture[]);
    this.world.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
    scene.add(this.world);
    this.world.updateMatrixWorld(true);

    scene.background = new THREE.Color(look.sky[1]);
    scene.fog = this.fog = new THREE.Fog(look.sky[1], ...look.fog);
    scene.environment = stage.reflections(look); scene.environmentIntensity = look.night ? 0.75 : 0.42;
    scene.add(new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiPower * (tier.rich ? 0.8 : 1.1)));
    const sun = this.sun = new THREE.DirectionalLight(look.sun, look.sunPower);
    if (tier.shadow) {
      sun.castShadow = true; sun.shadow.mapSize.setScalar(tier.shadow);
      Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 10, far: 330 });
      sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.07; sun.shadow.radius = tier.shadow > 1024 ? 2.6 : 1.7; sun.shadow.intensity = look.night ? 0.6 : 0.88;
    }
    this.sunD.set(...look.sunDir).normalize(); this.sunR.set(0, 1, 0).cross(this.sunD).normalize(); this.sunU.copy(this.sunD).cross(this.sunR);
    scene.add(sun, sun.target);
    this.sky = skyDome(look); scene.add(this.sky);

    this.fx = new Particles(tier.particles); this.skids = new SkidMarks(tier.detail < 0.7 ? 700 : 1600);
    scene.add(this.fx.points, this.skids.mesh, this.halos.points);
    if (armed) { this.items = new ItemsLayer(this.geom, this.fx, tier.shadow > 0, tier.rich, this.halos, (id) => this.onBolt(id)); scene.add(this.items.group); }
    if (look.weather) { this.weather = new Weather(look.weather, look.weather === 'snow' ? Math.round(500 * tier.detail) : Math.round(90 * tier.detail)); scene.add(this.weather.points); }
    this.dust = new THREE.Color(look.ground[0]).lerp(new THREE.Color(0xffffff), 0.25);
    for (const c of cars) this.addCar(c);
  }

  private addCar(c: CarState): Actor {
    const mine = c.id === this.meId;
    const model = new CarModel(c.specId, c.color, { shade: true, rich: this.stage.tier.rich, shadow: this.stage.tier.shadow > 0, silhouette: mine, ...(this.armed ? { gear: c.loadout.gear } : {}), ...(mine || this.meId < 0 ? {} : { name: c.name }) });
    const a: Actor = { model, slope: 0, speed: 0 };
    if (this.look.night) {
      a.beam = new THREE.Mesh(new THREE.PlaneGeometry(17, 9).rotateX(-Math.PI / 2).translate(10.2, 0.1, 0), new THREE.MeshBasicMaterial({ map: beamTexture(), color: 0xfff0c4, toneMapped: false, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -9, polygonOffsetUnits: -24 }));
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
    if (!this.ghost) { this.ghost = new CarModel(specId, 0x9fe8ff, { ghost: true, rich: false }); this.scene.add(this.ghost.root); }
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
    for (const t of this.scroll) { const [u, v] = t.userData.speed as [number, number]; t.offset.x += u * dt; t.offset.y += v * dt; }
    const h = this.stage.renderer.domElement.height;
    this.halos.material.uniforms.viewH!.value = h; if (this.scenery.halos) this.scenery.halos.material.uniforms.viewH!.value = h; this.halos.flush();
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
    this.carLights(a, wreck, c.damage);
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
    if (nitro && chance(40)) { const e = a.model.exhausts[0]!; this.fx.emit(...P(e[0] - 0.8, -e[2], e[1]), c.vx * 0.5 + r(), 0.3, -c.vy * 0.5 + r(), JET, { heat: 1, size: 0.7, grow: 0.9, life: 0.3, alpha: 0.7 }); }
    this.burn(dt, c, P, false);
  }

  /** Halos at the lamps, brake lights and exhausts of one car. */
  private carLights(a: Actor, wreck: boolean, damage: number): void {
    const m = a.model, r = m.root, night = !!this.look.night, q = this.spot, H = this.halos;
    if (!m.body.visible) return;
    const put = (x: number, y: number, z: number, size: number, c: THREE.Color, alpha: number) => { q.set(x, y, z).applyEuler(r.rotation).add(r.position); H.add(q.x, q.y, q.z, size, c, alpha); };
    if (wreck || damage >= 0.85) { const f = 0.75 + Math.random() * 0.25; put(m.wheels[0]!.x * 0.6, 1.1, 0, 6.5, EMBER, 0.55 * f); if (wreck) return; }
    if (m.braking || night) for (const [x, y, z] of m.tails) for (const s of [1, -1]) put(x - 0.12, y, z * s, m.braking ? 2.3 : 1.3, BRAKE, m.braking ? 0.85 : 0.5);
    if (night && damage < 0.6) for (const [x, y, z] of m.lamps) for (const s of [1, -1]) put(x + 0.15, y, z * s, 2, BEAM, 0.7);
    if (m.nitro) for (const [x, y, z] of m.exhausts) { const f = 0.8 + Math.random() * 0.4; put(x - 0.5, y, z, 3.6 * f, JET, 0.75); put(x - 0.2, y, z, 1.5 * f, CORE, 0.9); }
  }

  /** Smoke from 60 % damage, flames from 85 %; a wreck burns out. */
  private burn(dt: number, c: SimCar, P: (fwd: number, left: number, up: number) => [number, number, number], wreck: boolean): void {
    const d = wreck ? 1 : c.damage; if (d < 0.6) return;
    const r = () => Math.random() - 0.5, times = (perSecond: number) => Math.min(4, Math.floor(perSecond * dt + Math.random())), hood = this.actors.get(c.id)!.model.wheels[0]!.x * 0.75;
    for (let i = times(wreck ? 26 : 11 + (d - 0.6) * 40); i > 0; i--) this.fx.emit(...P(hood + r() * 0.5, r() * 0.8, 1), c.vx * 0.45 + r(), 2.4, -c.vy * 0.45 + r(), SOOT, { size: 0.95, grow: 2.6, life: wreck ? 1.5 : 1.1, alpha: 0.5 + (d - 0.6) * 0.6 });
    if (d >= 0.85) for (let i = times(wreck ? 22 : 34); i > 0; i--) this.fx.emit(...P(hood + r() * 0.9, r() * 1.1, 0.95), c.vx * 0.7 + r(), 2.2, -c.vy * 0.7 + r(), FIRE[Math.floor(Math.random() * 3)]!, { heat: 1, size: 1.7, grow: -1.8, life: 0.5, alpha: 0.95 });
  }
  /** Effect of one item event at the cars involved. */
  itemEvent(e: ItemEvent, state: RaceState): void {
    const car = state.cars.find((c) => c.id === e.car), target = state.cars.find((c) => c.id === e.target);
    if (e.kind === 'destroyed') this.items?.explode(e.x, e.y, e.h, car?.color ?? 0x888888); else if (e.kind === 'respawn') this.items?.respawn(e.x, e.y, e.h); else this.items?.event(e, car, target);
  }

  /** Shower of sparks at a car. */
  sparks(p: Pose, strength: number): void {
    const n = Math.round(5 + strength * 14);
    for (let i = 0; i < n; i++) this.fx.emit(p.x + (Math.random() - 0.5) * 2, p.h + 0.6, -p.y + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 16, 2 + Math.random() * 6, (Math.random() - 0.5) * 16, SPARK, { heat: 1, size: 0.34, grow: -0.2, life: 0.45, alpha: 1, fall: 18 });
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

    this.zoom = lerp(this.zoom, (this.compact ? 37.5 : 44) + clamp(speed, 0, 60) * 0.2, this.first ? 1 : 1 - Math.exp(-dt * 1.4));
    if (this.mode === 'iso') {
      const h = Math.max(this.zoom, 46 * H / W), dist = h / 2 / Math.tan(ISO_FOV * Math.PI / 360), o = this.above, shift = h * ISO_SHIFT * Math.SQRT1_2;
      this.spot.set(this.focus.x + shift, this.focus.y, this.focus.z + shift);
      o.position.copy(this.spot).addScaledVector(ISO_DIR, dist); o.lookAt(this.spot); o.position.x += jx; o.position.y += jy;
      o.aspect = W / H; o.near = dist * 0.35; o.far = dist * 4; o.updateProjectionMatrix();
      // Only the far edge of the picture fades a little.
      this.fog.near = dist * 1.05; this.fog.far = dist * (this.look.night ? 3.4 : 5); this.sky.visible = false;
    } else {
      const want = speed > 4 && c.vx * Math.cos(p.heading) + c.vy * Math.sin(p.heading) > 0 ? lerpAngle(p.heading, Math.atan2(c.vy, c.vx), 0.35) : p.heading;
      this.camHeading = this.first ? want : lerpAngle(this.camHeading, want, 1 - Math.exp(-dt * 6));
      const cs = Math.cos(this.camHeading), sn = Math.sin(this.camHeading), q = this.persp, dist = 7.6 + speed * 0.035;
      const g = this.geom.at(c.progress - 6 / this.geom.length);
      const y = Math.max(p.h, Math.min(g.h, p.h + 4)) + 3.5;
      q.position.set(p.x - cs * dist + jx, this.first ? y : lerp(q.position.y, y, 1 - Math.exp(-dt * 7)) + jy, -(p.y - sn * dist));
      q.lookAt(p.x + cs * 7, p.h + 1.1, -(p.y + sn * 7));
      q.aspect = W / H; q.fov = 56 + clamp(speed / 60, 0, 1.2) * 14; q.updateProjectionMatrix();
      this.fog.near = this.look.fog[0]; this.fog.far = this.look.fog[1]; this.sky.visible = true; this.sky.position.copy(q.position);
    }
    this.scenery.update(this.mode === 'iso' ? this.above : this.persp, this.mode === 'iso' ? Infinity : 45);
    if (this.mode === 'iso') Scenery.trim(this.ground, this.above.position, 1e6); else Scenery.trim(this.ground, this.persp.position, this.look.fog[1]);
    // The shadow box travels with the view in whole texels of the shadow map, so edges do not shimmer.
    const f = this.spot; if (this.mode === 'iso') f.set(this.focus.x - 3, this.focus.y, this.focus.z - 3); else f.set(p.x + Math.cos(this.camHeading) * 32, p.h, -p.y - Math.sin(this.camHeading) * 32);
    const texel = 120 / (this.stage.tier.shadow || 1024), u = Math.round(f.dot(this.sunR) / texel) * texel, v = Math.round(f.dot(this.sunU) / texel) * texel, w = f.dot(this.sunD);
    this.sun.target.position.set(0, 0, 0).addScaledVector(this.sunR, u).addScaledVector(this.sunU, v).addScaledVector(this.sunD, w);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunD, 160);
    this.first = false;
  }

  render(): void { if (!this.stage.lost) this.stage.renderer.render(this.scene, this.mode === 'iso' ? this.above : this.persp); }

  dispose(): void {
    for (const a of this.actors.values()) { a.beam?.geometry.dispose(); (a.beam?.material as THREE.Material | undefined)?.dispose(); a.model.dispose(); }
    this.actors.clear(); this.ghost?.dispose(); this.halos.dispose(); this.scenery.halos?.dispose(); this.fx.dispose(); this.skids.dispose(); this.weather?.dispose(); this.items?.dispose();
    for (const g of this.world.children) disposeTree(g);
    disposeTree(this.sky); this.sun.dispose(); this.scene.environment = null; this.scene.clear();
  }
}
