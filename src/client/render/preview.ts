import * as THREE from 'three';
import type { Loadout } from '../../shared/types';
import { CarModel } from './cars';
import type { Stage } from './stage';
import { THEMES } from './themes';

/** Turntable for the car selection, drawn over the menu background scene. */
export class CarPreview {
  readonly scene = new THREE.Scene();
  private readonly cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  private model: CarModel | null = null;
  private key = ''; private angle = 0.6;
  constructor() {
    this.scene.background = new THREE.Color(0x2c2740);
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a4636, 0.9));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.4); sun.position.set(4, 7, 5); this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xff8a2f, 1.6); rim.position.set(-6, 3, -5); this.scene.add(rim);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.3, 0.16, 48), new THREE.MeshStandardMaterial({ color: 0x2f3440, roughness: 0.35, metalness: 0.2 })); disc.position.y = -0.09; this.scene.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.12, 0.05, 6, 64).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff7a1a })); this.scene.add(ring);
  }
  /** Renders with the shared WebGL canvas and copies the picture into a 2D canvas. */
  draw(stage: Stage, dt: number, target: HTMLCanvasElement, specId: string, color: number, gear?: Loadout['gear']): void {
    const cw = target.clientWidth, ch = target.clientHeight;
    if (cw < 4 || ch < 4 || stage.lost) return;
    const key = `${specId}/${color}/${gear ? JSON.stringify(gear) : ''}`;
    if (key !== this.key) { this.key = key; this.model?.dispose(); this.model = new CarModel(specId, color, { shade: true, shadow: false, ...(gear ? { gear } : {}) }); this.scene.add(this.model.root); }
    this.scene.environmentIntensity = 0.6; this.scene.environment = stage.reflections(THEMES.city);
    const m = this.model!, r = stage.renderer, pr = r.getPixelRatio(), w = Math.min(cw, stage.width), h = Math.min(ch, stage.height);
    this.angle += dt * 0.55;
    m.place(0, 0, 0, this.angle, 0);
    m.update(dt, { steer: Math.sin(this.angle * 1.3) * 0.7, braking: false, nitro: false, speed: 0, lateral: 0, accel: 0, damage: 0, lightsOn: false });
    this.cam.aspect = w / h;
    const d = Math.max(9.6, 13.2 / this.cam.aspect); this.cam.position.set(0, d * 0.36, d); this.cam.lookAt(0, 0.55, 0); this.cam.updateProjectionMatrix();
    r.setViewport(0, 0, w, h); r.setScissor(0, 0, w, h); r.setScissorTest(true);
    r.render(this.scene, this.cam);
    r.setScissorTest(false); r.setViewport(0, 0, stage.width, stage.height);
    const W = Math.round(w * pr), H = Math.round(h * pr), cv = r.domElement;
    if (target.width !== W || target.height !== H) { target.width = W; target.height = H; }
    target.getContext('2d')!.drawImage(cv, 0, cv.height - H, W, H, 0, 0, W, H);
  }
}
