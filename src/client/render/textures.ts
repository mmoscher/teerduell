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
/** Near-white detail maps, multiplied with material or vertex colours. */
export const asphaltTexture = () => make('asphalt', 256, 256, (c) => {
  c.fillStyle = '#e9e9e9'; c.fillRect(0, 0, 256, 256);
  speckle(c, 256, 2600, 3, 0.22, 0.4, 0.5, 1.5); speckle(c, 256, 10, 5, 0.05, 0.05, 18, 46);
});
export const gravelTexture = () => make('gravel', 256, 256, (c) => {
  c.fillStyle = '#e2ddd4'; c.fillRect(0, 0, 256, 256);
  speckle(c, 256, 1500, 11, 0.38, 0.5, 1, 4);
});
export const iceTexture = () => make('ice', 256, 256, (c) => {
  c.fillStyle = '#f2f8ff'; c.fillRect(0, 0, 256, 256);
  speckle(c, 256, 16, 21, 0.06, 0.6, 14, 44);
  const r = rng(4); c.lineWidth = 1.2;
  for (let i = 0; i < 22; i++) {
    let x = r() * 256, y = r() * 256; c.strokeStyle = i % 2 ? 'rgba(255,255,255,.95)' : 'rgba(70,130,190,.35)';
    c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 80; y += (r() - 0.5) * 80; c.lineTo(x, y); } c.stroke();
  }
});
export const groundTexture = () => make('ground', 256, 256, (c) => {
  c.fillStyle = '#eee'; c.fillRect(0, 0, 256, 256);
  speckle(c, 256, 40, 31, 0.07, 0.2, 12, 40); speckle(c, 256, 900, 32, 0.16, 0.3, 0.8, 2.6);
});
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
