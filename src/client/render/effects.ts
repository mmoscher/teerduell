import * as THREE from 'three';
import type { ThemeLook } from './themes';

const VERT = `attribute float size; attribute vec4 tint; varying vec4 vTint; uniform float viewH;
void main(){ vTint=tint; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; gl_PointSize=max(1.,size*viewH*.5*projectionMatrix[1][1]/gl_Position.w); }`;
const FRAG = `varying vec4 vTint; void main(){ vec2 d=gl_PointCoord-.5; float a=1.-smoothstep(.55,1.,length(d)*2.); if(a*vTint.a<.01) discard; gl_FragColor=vec4(vTint.rgb,vTint.a*a);
#include <colorspace_fragment>
}`;
const pointMaterial = () => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { viewH: { value: 720 } }, transparent: true, depthWrite: false });

/** Ring buffer of soft round puffs: smoke, dust, sparks, spray. */
export class Particles {
  readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  readonly material = pointMaterial();
  private readonly pos: Float32Array; private readonly size: Float32Array; private readonly tint: Float32Array;
  private readonly vel: Float32Array; private readonly life: Float32Array; private readonly span: Float32Array; private readonly grow: Float32Array; private readonly alpha: Float32Array; private readonly fall: Float32Array;
  private next = 0;
  constructor(readonly n: number) {
    const f = (k: number) => new Float32Array(n * k);
    this.pos = f(3); this.size = f(1); this.tint = f(4); this.vel = f(3); this.life = f(1); this.span = f(1).fill(1); this.grow = f(1); this.alpha = f(1); this.fall = f(1);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4));
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false; this.points.renderOrder = 15;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, o: { size: number; grow: number; life: number; alpha: number; fall?: number }): void {
    const i = this.next; this.next = (i + 1) % this.n;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.size[i] = o.size; this.grow[i] = o.grow; this.life[i] = this.span[i] = o.life; this.alpha[i] = o.alpha; this.fall[i] = o.fall ?? 0;
    this.tint.set([c.r, c.g, c.b, o.alpha], i * 4);
  }
  update(dt: number, viewH: number): void {
    this.material.uniforms.viewH!.value = viewH;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i]! <= 0) { this.tint[i * 4 + 3] = 0; continue; }
      this.life[i]! -= dt;
      const k = i * 3, drag = 1 - Math.min(1, dt * 1.6);
      this.vel[k + 1]! -= this.fall[i]! * dt;
      for (let a = 0; a < 3; a++) { this.pos[k + a]! += this.vel[k + a]! * dt; this.vel[k + a]! *= drag; }
      this.size[i]! += this.grow[i]! * dt;
      this.tint[i * 4 + 3] = this.alpha[i]! * Math.max(0, this.life[i]! / this.span[i]!);
    }
    for (const a of ['position', 'size', 'tint']) this.geo.getAttribute(a).needsUpdate = true;
  }
  dispose(): void { this.geo.dispose(); this.material.dispose(); }
}

/** Tyre marks: a ring buffer of quads joined end to end per wheel. */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -12,
    vertexShader: 'attribute float a; varying float v; void main(){ v=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying float v; void main(){ gl_FragColor=vec4(.05,.05,.06,v); }',
  });
  private readonly pos: THREE.BufferAttribute; private readonly al: THREE.BufferAttribute;
  private next = 0;
  private readonly last = new Map<string, { x: number; y: number; z: number; nx: number; nz: number; a: number }>();
  constructor(private readonly n: number) {
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 18), 3); this.al = new THREE.BufferAttribute(new Float32Array(n * 6), 1);
    this.pos.setUsage(THREE.DynamicDrawUsage); this.al.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.pos); this.geo.setAttribute('a', this.al);
    this.mesh = new THREE.Mesh(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  lift(key: string): void { this.last.delete(key); }
  add(key: string, x: number, y: number, z: number, strength: number): void {
    const l = this.last.get(key);
    if (!l) { this.last.set(key, { x, y, z, nx: 0, nz: 0, a: 0 }); return; }
    const dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz);
    if (d < 0.35) return;
    const nx = -dz / d * 0.15, nz = dx / d * 0.15;
    if (d < 5) {
      if (l.a === 0) { l.nx = nx; l.nz = nz; }
      const i = this.next; this.next = (i + 1) % this.n;
      const A = [l.x - l.nx, l.y, l.z - l.nz], B = [l.x + l.nx, l.y, l.z + l.nz], C = [x + nx, y, z + nz], D = [x - nx, y, z - nz];
      this.pos.set([...A, ...B, ...C, ...A, ...C, ...D], i * 18); this.al.set([l.a, l.a, strength, l.a, strength, strength], i * 6);
      this.pos.addUpdateRange(i * 18, 18); this.al.addUpdateRange(i * 6, 6);
      this.pos.needsUpdate = true; this.al.needsUpdate = true;
    }
    this.last.set(key, { x, y, z, nx, nz, a: strength });
  }
  dispose(): void { this.geo.dispose(); this.mat.dispose(); }
}

/** Snow, leaves or dust drifting in a box around the camera target. */
export class Weather {
  readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  readonly material = pointMaterial();
  private readonly off: Float32Array; private readonly pos: Float32Array;
  private t = 0;
  constructor(private readonly kind: NonNullable<ThemeLook['weather']>, n: number) {
    this.off = new Float32Array(n * 3); this.pos = new Float32Array(n * 3);
    const size = new Float32Array(n), tint = new Float32Array(n * 4), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.off.set([Math.random() * 90, Math.random() * 34, Math.random() * 90], i * 3);
      size[i] = kind === 'snow' ? 0.16 + Math.random() * 0.2 : kind === 'leaves' ? 0.2 + Math.random() * 0.14 : 0.7 + Math.random() * 1.6;
      c.setHex(kind === 'snow' ? 0xffffff : kind === 'dust' ? 0xf0d09a : [0xe0a63a, 0xb8c24a, 0xd9792f][i % 3]!);
      tint.set([c.r, c.g, c.b, kind === 'dust' ? 0.1 : 0.85], i * 4);
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('size', new THREE.BufferAttribute(size, 1)); this.geo.setAttribute('tint', new THREE.BufferAttribute(tint, 4));
    this.points = new THREE.Points(this.geo, this.material); this.points.frustumCulled = false; this.points.renderOrder = 16;
  }
  update(dt: number, centre: THREE.Vector3, viewH: number): void {
    this.t += dt; this.material.uniforms.viewH!.value = viewH;
    const [wx, wy, wz] = this.kind === 'snow' ? [2.5, -5.5, 1.5] : this.kind === 'leaves' ? [2, -1.8, 1] : [9, 0.3, 3];
    const m = (v: number, c: number, s: number) => ((((v - c + s / 2) % s) + s) % s) + c - s / 2;
    for (let k = 0; k < this.pos.length; k += 3) {
      const w = Math.sin(this.t * 1.7 + k) * 0.7;
      this.pos[k] = m(this.off[k]! + wx! * this.t + w, centre.x, 90);
      this.pos[k + 1] = m(this.off[k + 1]! + wy! * this.t, centre.y + 14, 34);
      this.pos[k + 2] = m(this.off[k + 2]! + wz! * this.t - w, centre.z, 90);
    }
    this.geo.getAttribute('position').needsUpdate = true;
  }
  dispose(): void { this.geo.dispose(); this.material.dispose(); }
}
