import * as THREE from 'three';
import { rng } from '../logic';
import { drawLetters } from '../ui/glyphs';

/** Textures are drawn on canvases at runtime and shared for the lifetime of the app. */
const cache = new Map<string, THREE.Texture>();
function make(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = true): THREE.Texture {
  let t = cache.get(key);
  if (t) return t;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  cache.set(key, t);
  return t;
}
function speckle(c: CanvasRenderingContext2D, size: number, n: number, seed: number, dark: number, light: number, r0: number, r1: number): void {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const v = r() < 0.5 ? `rgba(0,0,0,${r() * dark})` : `rgba(255,255,255,${r() * light})`;
    c.fillStyle = v;
    const x = r() * size, y = r() * size, q = r0 + r() * (r1 - r0);
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -q || x + ox > size + q || y + oy < -q || y + oy > size + q) continue;
      c.beginPath(); c.ellipse(x + ox, y + oy, q, q * (0.6 + 0.4 * ((i * 7) % 5) / 5), i, 0, 7); c.fill();
    }
  }
}
/** Tileable value noise with five octaves, 0..1; made once and reused at other scales by all pictures. */
const N = 256;
let fields: Float32Array[] | null = null;
function noise(): Float32Array[] {
  return fields ??= [3, 71, 9].map((seed, k) => {
    const out = new Float32Array(N * N); let sum = 0;
    for (let o = 0, cells = k === 2 ? 64 : 4, amp = 1; o < 5 && cells <= 128; o++, cells *= 2, amp *= 0.55) {
      const r = rng(seed + o * 13), g = Float32Array.from({ length: cells * cells }, () => r()), step = cells / N; sum += amp;
      for (let y = 0; y < N; y++) {
        const fy = y * step, j = Math.floor(fy), v = fy - j, sv = v * v * (3 - 2 * v), a = j * cells, b = ((j + 1) % cells) * cells;
        for (let x = 0; x < N; x++) {
          const fx = x * step, i = Math.floor(fx), u = fx - i, su = u * u * (3 - 2 * u), q = (i + 1) % cells;
          const top = g[a + i]! + (g[a + q]! - g[a + i]!) * su, low = g[b + i]! + (g[b + q]! - g[b + i]!) * su;
          out[y * N + x]! += (top + (low - top) * sv) * amp;
        }
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.min(1, Math.max(0, (out[i]! / sum - 0.5) * 1.7 + 0.5));
    return out;
  });
}
/** Raw noise for shaders: three independent fields in red, green and blue. */
export function noiseTexture(): THREE.Texture {
  let t = cache.get('noise');
  if (!t) {
    const f = noise(), d = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) d.set([f[0]![i]! * 255, f[1]![i]! * 255, f[2]![i]! * 255, 255], i * 4);
    t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    cache.set('noise', t);
  }
  return t;
}
/** Picture computed per pixel from a brightness function; relief is lit from one side. */
function relief(c: CanvasRenderingContext2D, tint: [number, number, number], height: (x: number, y: number, at: (f: number, x: number, y: number) => number) => number, depth: number, tone: (h: number, x: number, y: number, at: (f: number, x: number, y: number) => number) => number): void {
  const f = noise(), at = (k: number, x: number, y: number) => f[k]![((y % N) + N) % N * N + ((x % N) + N) % N]!;
  const h = new Float32Array(N * N), img = c.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) h[y * N + x] = height(x, y, at);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = h[y * N + x]!, slope = (h[y * N + (x + 1) % N]! - v) - (h[((y + 1) % N) * N + x]! - v), l = (tone(v, x, y, at) + slope * depth) * 255, i = (y * N + x) * 4;
    img.data[i] = l * tint[0]; img.data[i + 1] = l * tint[1]; img.data[i + 2] = l * tint[2]; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}
/** Near-white detail maps, multiplied with material or vertex colours. */
export const asphaltTexture = () => make('asphalt', N, N, (c) => {
  relief(c, [1, 1, 1], (x, y, at) => at(2, x, y), 0.55, (h, x, y, at) => 0.74 + (h - 0.5) * 0.2 + (at(0, x, y) - 0.5) * 0.14);
  speckle(c, N, 900, 3, 0.25, 0.5, 0.4, 1.1);
});
export const gravelTexture = () => make('gravel', N, N, (c) => {
  relief(c, [1, 0.97, 0.92], (x, y, at) => at(2, x * 2, y * 2) * 0.7 + at(1, x, y) * 0.5, 1.4, (h) => 0.66 + (h - 0.6) * 0.3);
  speckle(c, N, 1200, 11, 0.3, 0.5, 0.8, 3);
});
export const iceTexture = () => make('ice', N, N, (c) => {
  relief(c, [0.95, 0.98, 1], (x, y, at) => at(0, x, y), 1, (_h, x, y, at) => 0.82 + (at(1, x, y) - 0.5) * 0.28);
  const r = rng(4); c.lineWidth = 1.2;
  for (let i = 0; i < 22; i++) {
    let x = r() * 256, y = r() * 256; c.strokeStyle = i % 2 ? 'rgba(255,255,255,.95)' : 'rgba(70,130,190,.35)';
    c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 80; y += (r() - 0.5) * 80; c.lineTo(x, y); } c.stroke();
  }
});
export type Floor = 'grass' | 'sand' | 'snow' | 'slab' | 'dirt';
/** Ground next to the road; one tile is 12 m wide. */
export const groundTexture = (kind: Floor) => make(`ground-${kind}`, N, N, (c) => {
  if (kind === 'sand') relief(c, [1, 0.98, 0.94], (x, y, at) => Math.sin((x * 2 + y) / N * Math.PI * 2 * 9 + at(0, x, y) * 7) * 0.16 + at(2, x, y) * 0.22, 0.75, (h, x, y, at) => 0.76 + h * 0.12 + (at(1, x, y) - 0.5) * 0.16);
  else if (kind === 'snow') relief(c, [0.97, 0.985, 1], (x, y, at) => at(0, x, y) * 1.2 + at(2, x, y) * 0.06, 1.5, (h) => 0.84 + (h - 0.6) * 0.06);
  else if (kind === 'slab') {
    relief(c, [1, 0.99, 0.97], (x, y, at) => at(2, x, y) * 0.2 + at(0, x, y) * 0.3, 0.9, (_h, x, y, at) => 0.73 + (((x >> 6) * 7 + (y >> 6) * 13) % 5 - 2) * 0.018 + (at(1, x, y) - 0.5) * 0.24);
    // Joints between slabs of 3 m, with a bright edge on the lit side
    for (let i = 0; i < 4; i++) { c.fillStyle = 'rgba(0,0,0,.34)'; c.fillRect(i * 64, 0, 2, N); c.fillRect(0, i * 64, N, 2); c.fillStyle = 'rgba(255,255,255,.2)'; c.fillRect(i * 64 + 2, 0, 1, N); c.fillRect(0, i * 64 + 2, N, 1); }
  } else if (kind === 'dirt') { relief(c, [1, 0.97, 0.93], (x, y, at) => at(0, x, y) * 0.9 + at(2, x, y) * 0.35, 1.3, (h) => 0.7 + (h - 0.6) * 0.25); speckle(c, N, 260, 17, 0.3, 0.4, 0.8, 2.4); }
  else {
    relief(c, [0.98, 1, 0.9], (x, y, at) => at(1, x, y) * 0.6 + at(2, x, y * 0.5 | 0) * 0.55, 1.1, (h) => 0.66 + (h - 0.55) * 0.42);
    const r = rng(8);
    for (let i = 0; i < 2600; i++) { const x = r() * N, y = r() * N, k = 2 + r() * 4, a = -1.9 + r() * 0.8; c.strokeStyle = r() < 0.5 ? `rgba(20,40,0,${0.1 + r() * 0.2})` : `rgba(255,255,190,${0.1 + r() * 0.22})`; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k); c.stroke(); }
  }
});
/** Ragged edge: opaque at the bottom, dissolving into the road at the top. */
export const fringeTexture = () => make('fringe', N, 64, (c) => {
  const f = noise(), img = c.createImageData(N, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < N; x++) {
    const n = f[0]![(y * 2 % N) * N + x]! * 0.55 + f[2]![(y % N) * N + x]! * 0.45, a = Math.min(1, Math.max(0, (y / 63 * 1.25 - n) * 3.2));
    img.data.set([255, 255, 255, a * 255], (y * N + x) * 4);
  }
  c.putImageData(img, 0, 0);
});
export const DECALS = { crackA: 0, crackB: 1, patch: 2, manhole: 3, drips: 4, skid: 5, drain: 6, stain: 7 } as const;
/** Traces of use on the road, 4 x 2 pictures in one texture. */
export const decalTexture = () => make('decals', 1024, 512, (c) => {
  const r = rng(77), cell = (i: number, draw: () => void) => { c.save(); c.beginPath(); c.rect((i % 4) * 256, (i >> 2) * 256, 256, 256); c.clip(); c.translate((i % 4) * 256, (i >> 2) * 256); draw(); c.restore(); };
  const crack = (n: number) => { for (let k = 0; k < n; k++) { let x = 20 + r() * 40, y = 60 + r() * 140, a = (r() - 0.5) * 0.9; c.lineWidth = 2.4; c.strokeStyle = 'rgba(10,10,12,.75)'; c.beginPath(); c.moveTo(x, y); while (x < 235) { a += (r() - 0.5) * 1.1 - a * 0.15; x += Math.cos(a) * 11; y = Math.min(244, Math.max(12, y + Math.sin(a) * 11)); c.lineTo(x, y); if (r() < 0.16) { c.stroke(); c.lineWidth = 1.4; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 14 + r() * 14, y + (r() - 0.5) * 60); c.moveTo(x, y); } } c.stroke(); } };
  cell(DECALS.crackA, () => crack(1)); cell(DECALS.crackB, () => crack(3));
  cell(DECALS.patch, () => { c.fillStyle = 'rgba(14,14,17,.5)'; c.fillRect(16, 40, 224, 176); c.strokeStyle = 'rgba(8,8,10,.8)'; c.lineWidth = 7; c.strokeRect(16, 40, 224, 176); for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(255,255,255,${r() * 0.12})`; c.fillRect(20 + r() * 214, 44 + r() * 166, 2, 2); } });
  cell(DECALS.manhole, () => { c.fillStyle = 'rgba(20,20,22,.6)'; c.beginPath(); c.arc(128, 128, 112, 0, 7); c.fill(); c.fillStyle = '#4c4a49'; c.beginPath(); c.arc(128, 128, 96, 0, 7); c.fill(); c.strokeStyle = '#1f1e20'; c.lineWidth = 9; for (const q of [84, 58, 30]) { c.beginPath(); c.arc(128, 128, q, 0, 7); c.stroke(); } c.lineWidth = 7; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; c.beginPath(); c.moveTo(128, 128); c.lineTo(128 + Math.cos(a) * 88, 128 + Math.sin(a) * 88); c.stroke(); } });
  cell(DECALS.drips, () => { for (let i = 0; i < 34; i++) { const q = 2 + r() * r() * 26, x = 30 + r() * 196, y = 128 + (r() - 0.5) * 120, g = c.createRadialGradient(x, y, 0, x, y, q); g.addColorStop(0, 'rgba(8,8,10,.6)'); g.addColorStop(0.7, 'rgba(8,8,10,.4)'); g.addColorStop(1, 'rgba(8,8,10,0)'); c.fillStyle = g; c.fillRect(x - q, y - q, q * 2, q * 2); } });
  cell(DECALS.skid, () => { for (const o of [0, 70]) for (let k = 0; k < 5; k++) { c.strokeStyle = 'rgba(8,8,10,.17)'; c.lineWidth = 20 - k * 3; c.beginPath(); c.moveTo(-6, 60 + o); c.quadraticCurveTo(140, 62 + o, 262, 118 + o); c.stroke(); } });
  cell(DECALS.drain, () => { c.fillStyle = '#1c1c1f'; c.fillRect(28, 60, 200, 136); c.fillStyle = '#6a6866'; for (let i = 0; i < 9; i++) c.fillRect(38 + i * 21, 68, 11, 120); c.strokeStyle = '#58585a'; c.lineWidth = 8; c.strokeRect(28, 60, 200, 136); });
  cell(DECALS.stain, () => { const g = c.createRadialGradient(128, 128, 10, 128, 128, 122); g.addColorStop(0, 'rgba(10,10,12,.5)'); g.addColorStop(0.55, 'rgba(10,10,12,.28)'); g.addColorStop(1, 'rgba(10,10,12,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); });
}, false);
/** Two crossed layers of waves as a normal map. */
export function waveTexture(): THREE.Texture {
  let t = cache.get('waves');
  if (!t) {
    const n = 128, d = new Uint8Array(n * n * 4), W = [[1, 2, 1], [3, -1, 0.7], [-2, 4, 0.5], [5, 3, 0.35], [-4, -6, 0.28], [8, 1, 0.2], [2, 9, 0.17]];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let dx = 0, dy = 0; for (const [a, b, k] of W) { const p = Math.cos((x * a! + y * b!) / n * Math.PI * 2 + a! * 1.7) * k!; dx += p * a! * 0.12; dy += p * b! * 0.12; }
      const l = Math.hypot(dx, dy, 1); d.set([(-dx / l * 0.5 + 0.5) * 255, (-dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], (y * n + x) * 4);
    }
    t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; cache.set('waves', t);
  }
  return t;
}
/** Soft rounded rectangle for contact shadows under cars and buildings. */
export const softBox = () => make('box', 128, 128, (c) => {
  const img = c.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const u = Math.max(0, Math.abs(x / 63.5 - 1) - 0.52), v = Math.max(0, Math.abs(y / 63.5 - 1) - 0.52), k = Math.max(0, 1 - Math.hypot(u, v) / 0.46);
    img.data.set([255, 255, 255, k * k * (3 - 2 * k) * 255], (y * 128 + x) * 4);
  }
  c.putImageData(img, 0, 0);
}, false);
/** Thin glowing hoop for shock waves. */
export const hoopTexture = () => make('hoop', 128, 128, (c) => {
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [k, a] of [[0, 0], [0.55, 0.05], [0.8, 0.35], [0.9, 1], [0.95, 0.5], [1, 0]] as const) g.addColorStop(k, `rgba(255,255,255,${a})`);
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
}, false);
export const softDot = () => make('dot', 64, 64, (c) => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
}, false);
export const beamTexture = () => make('beam', 128, 64, (c) => {
  const img = c.createImageData(128, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
    const u = x / 127, spread = 0.12 + u * 0.85, v = Math.abs(y / 31.5 - 1) / spread;
    const a = Math.max(0, 1 - v * v) * (1 - u) ** 1.4 * Math.min(1, u * 9);
    img.data.set([255, 255, 255, a * 255], (y * 128 + x) * 4);
  }
  c.putImageData(img, 0, 0);
}, false);
export const chevronTexture = () => make('chevron', 128, 128, (c) => {
  c.fillStyle = '#10333a'; c.fillRect(0, 0, 128, 128);
  c.fillStyle = '#ffd23c';
  for (const o of [-64, 0, 64]) { c.beginPath(); c.moveTo(8 + o, 6); c.lineTo(40 + o, 6); c.lineTo(80 + o, 64); c.lineTo(40 + o, 122); c.lineTo(8 + o, 122); c.lineTo(48 + o, 64); c.fill(); }
});
export const bannerTexture = (text: string, bg: string, fg: string) => make(`b:${text}${bg}${fg}`, 1024, 128, (c) => {
  c.fillStyle = bg; c.fillRect(0, 0, 1024, 128);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) for (const s of [0, 832]) { c.fillStyle = (x + y) % 2 ? '#15171d' : '#f5f0e4'; c.fillRect(s + x * 32, y * 32, 32, 32); }
  drawLetters(c, text, 512, 32, 66, fg, 'center');
}, false);
const SLOGANS: [string, string, string][] = [
  ['TEERDUELL', '#15171d', '#ff8a1f'], ['VOLLGAS', '#d9432f', '#fff4dc'], ['QUERFUNK 107', '#23508f', '#ffd23c'], ['REIFENWOLF', '#ffd23c', '#15171d'], ['SCHRAUBER + SOHN', '#2f7d57', '#fff4dc'],
];
export const slogan = (i: number) => { const s = SLOGANS[i % SLOGANS.length]!; return make(`s${i % SLOGANS.length}`, 512, 160, (c) => {
  c.fillStyle = s[1]; c.fillRect(0, 0, 512, 160); c.fillStyle = 'rgba(255,255,255,.13)';
  for (let k = -2; k < 9; k++) { c.beginPath(); c.moveTo(k * 70, 160); c.lineTo(k * 70 + 28, 160); c.lineTo(k * 70 + 88, 0); c.lineTo(k * 70 + 60, 0); c.fill(); }
  c.strokeStyle = s[2]; c.lineWidth = 8; c.strokeRect(6, 6, 500, 148);
  drawLetters(c, s[0], 256, 52, s[0].length > 10 ? 38 : 56, s[2], 'center');
}, false); };
export const SLOGAN_COUNT = SLOGANS.length;

/** Name tag; the caller owns and disposes the texture. */
export function nameTexture(name: string, color: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 56;
  const c = cv.getContext('2d')!;
  c.font = '700 30px "Trebuchet MS", "Segoe UI", Verdana, sans-serif';
  const text = name.slice(0, 16), w = Math.min(236, c.measureText(text).width + 34), x = 128 - w / 2;
  c.fillStyle = 'rgba(16,18,24,.78)'; c.beginPath(); c.roundRect(x, 6, w, 42, 6); c.fill();
  c.fillStyle = `#${color.toString(16).padStart(6, '0')}`; c.fillRect(x, 6, 8, 42);
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 132, 28, 200);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
