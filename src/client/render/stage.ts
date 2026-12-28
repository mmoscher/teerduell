/** The one WebGL canvas: renderer, size, resolution scaling and context loss. */
import * as THREE from 'three';
import { settings } from '../store';

export interface Tier { ratio: number; shadow: number; detail: number; particles: number; antialias: boolean }
const TIERS: Record<'niedrig' | 'mittel' | 'hoch', Tier> = {
  niedrig: { ratio: 1, shadow: 0, detail: 0.45, particles: 240, antialias: false },
  mittel: { ratio: 1.5, shadow: 1024, detail: 0.7, particles: 420, antialias: true },
  hoch: { ratio: 2, shadow: 2048, detail: 1, particles: 700, antialias: true },
};
export const isTouchDevice = (): boolean => matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);

export function currentTier(): Tier {
  if (settings.quality !== 'auto') return TIERS[settings.quality];
  const cores = navigator.hardwareConcurrency || 4, memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  if (isTouchDevice()) return cores <= 4 || memory <= 2 ? { ...TIERS.niedrig, ratio: 1.25, shadow: 512, detail: 0.5 } : { ...TIERS.mittel, detail: 0.6 };
  return cores <= 2 || memory <= 2 ? TIERS.mittel : TIERS.hoch;
}

export class Stage {
  renderer!: THREE.WebGLRenderer;
  tier: Tier = currentTier();
  lost = false;
  onLost: () => void = () => {};
  onRestored: () => void = () => {};
  private scale = 1; private slow = 0; private fast = 0; private avg = 1 / 60;
  width = 1; height = 1;

  constructor(private readonly host: HTMLElement) {
    this.create();
    new ResizeObserver(() => this.resize()).observe(host);
  }
  private create(): void {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: this.tier.antialias, powerPreference: 'high-performance' });
    r.shadowMap.enabled = this.tier.shadow > 0; r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    const cv = r.domElement;
    cv.className = 'stage';
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; this.onLost(); });
    cv.addEventListener('webglcontextrestored', () => { this.lost = false; this.onRestored(); });
    this.host.prepend(cv);
    this.resize();
  }
  /** Rebuilds the renderer after the quality setting changed. */
  applyQuality(): void {
    this.tier = currentTier(); this.scale = 1;
    const old = this.renderer;
    old.domElement.remove(); old.dispose(); old.forceContextLoss();
    this.create();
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
    if (this.slow > 1.2 && this.scale > 0.5) { this.scale = Math.max(0.5, this.scale * 0.82); this.slow = 0; this.resize(); }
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
