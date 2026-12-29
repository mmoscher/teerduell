/** The one WebGL canvas: renderer, size, resolution scaling, reflections and context loss. */
import * as THREE from 'three';
import { load, save, settings } from '../store';
import { reflectionScene } from './materials';
import type { ThemeLook } from './themes';

/** `rich` = physically based light with reflections for the whole world, not only for cars. */
export interface Tier { ratio: number; shadow: number; detail: number; particles: number; antialias: boolean; rich: boolean }
const TIERS: Record<'niedrig' | 'mittel' | 'hoch', Tier> = {
  niedrig: { ratio: 1.25, shadow: 0, detail: 0.45, particles: 240, antialias: false, rich: false },
  mittel: { ratio: 1.75, shadow: 1024, detail: 0.7, particles: 420, antialias: true, rich: true },
  hoch: { ratio: 2, shadow: 2048, detail: 1, particles: 700, antialias: true, rich: true },
};
export const isTouchDevice = (): boolean => matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);

/** How often this device was too slow for the automatic choice; each step is a simpler picture. Kept, so the next visit starts right. */
let weak = Math.min(2, Math.max(0, Number(load<number>('weak', 0)) || 0));
const setWeak = (n: number): void => { weak = n; save('weak', n); };
/** A new choice in the settings gives the automatic one a fresh try. */
export const forgetWeak = (): void => setWeak(0);

export function currentTier(): Tier {
  if (settings.quality !== 'auto') return TIERS[settings.quality];
  const cores = navigator.hardwareConcurrency || 4, memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  if (weak > 1) return { ...TIERS.niedrig, ratio: 1, detail: 0.3 };
  if (isTouchDevice()) return weak || cores <= 4 || memory <= 2 ? { ...TIERS.niedrig, antialias: true, ratio: 1.4, shadow: 512, detail: 0.5 } : { ...TIERS.mittel, ratio: 1.5, detail: 0.6 };
  return weak || cores <= 2 || memory <= 2 ? TIERS.mittel : TIERS.hoch;
}

export class Stage {
  renderer!: THREE.WebGLRenderer;
  tier: Tier = currentTier();
  lost = false;
  onLost: () => void = () => {};
  onRestored: () => void = () => {};
  /** The resolution is as low as it goes and that was not enough: time for a simpler tier. */
  onTooSlow: () => void = () => {};
  private scale = 1; private slow = 0; private fast = 0; private avg = 1 / 60;
  /** Reflections per surroundings. They belong to one renderer and one context, so both changes empty the list. */
  private readonly rooms = new Map<ThemeLook, THREE.WebGLRenderTarget>();
  width = 1; height = 1;

  constructor(private readonly host: HTMLElement) {
    this.create();
    new ResizeObserver(() => this.resize()).observe(host);
  }
  private create(): void {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: this.tier.antialias, powerPreference: 'high-performance' });
    r.shadowMap.enabled = this.tier.shadow > 0; r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.32 * settings.bright;
    const cv = r.domElement;
    cv.className = 'stage';
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (r !== this.renderer) return; this.lost = true; this.rooms.clear(); this.onLost(); });
    cv.addEventListener('webglcontextrestored', () => { if (r !== this.renderer) return; this.lost = false; this.onRestored(); });
    this.host.prepend(cv);
    this.resize();
  }
  applyBrightness(): void { this.renderer.toneMappingExposure = 1.32 * settings.bright; }
  /** Rebuilds the renderer after the quality setting changed. */
  applyQuality(): void {
    this.tier = currentTier(); this.scale = 1; this.lost = false;
    for (const t of this.rooms.values()) t.dispose();
    this.rooms.clear();
    const old = this.renderer;
    old.domElement.remove(); old.dispose(); old.forceContextLoss();
    this.create();
  }
  /** Filtered reflection map of these surroundings, made once per renderer. */
  reflections(look: ThemeLook): THREE.Texture | null {
    if (this.lost) return null;
    let t = this.rooms.get(look);
    if (!t) {
      const room = reflectionScene(look), g = new THREE.PMREMGenerator(this.renderer);
      this.rooms.set(look, t = g.fromScene(room.scene, 0, 0.1, 100, { size: 128 })); g.dispose(); room.dispose();
    }
    return t.texture;
  }
  resize(): void {
    this.width = Math.max(1, this.host.clientWidth); this.height = Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(Math.max(0.7, Math.min(devicePixelRatio || 1, this.tier.ratio) * this.scale));
    this.renderer.setSize(this.width, this.height, false);
  }
  /** Lowers the resolution when frames stay slow, raises it again when there is headroom. */
  tune(dt: number): void {
    if (dt > 0.25) return; // tab switch
    this.avg += (dt - this.avg) * 0.05;
    this.slow = this.avg > 1 / 45 ? this.slow + dt : 0;
    this.fast = this.avg < 1 / 57 ? this.fast + dt : 0;
    // 30 frames may be the phone saving power; only below that is it worth giving up more.
    const crawl = this.avg > 1 / 27, floor = crawl ? 0.55 : 0.75;
    if (crawl && this.slow > 2 && this.scale <= 0.55 && settings.quality === 'auto' && weak < 2) { this.slow = 0; setWeak(weak + 1); this.onTooSlow(); }
    else if (this.slow > (crawl ? 0.7 : 1.2) && this.scale > floor) { this.scale = Math.max(floor, this.scale * (crawl ? 0.7 : 0.82)); this.slow = 0; this.resize(); }
    else if (this.fast > 9 && this.scale < 1) { this.scale = Math.min(1, this.scale * 1.12); this.fast = 0; this.resize(); }
  }
}

/** Frees everything below a node except geometry shared between races. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !m.userData.sharedGeometry && !(o as THREE.Sprite).isSprite) m.geometry.dispose();
    if (m.material) for (const k of Array.isArray(m.material) ? m.material : [m.material]) k.dispose();
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
  for (const t of (root.userData.scroll ?? []) as THREE.Texture[]) t.dispose();
}
