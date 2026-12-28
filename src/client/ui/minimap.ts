import type { CarState } from '../../shared/types';
import { getGeometry } from '../../shared/sim/track';
import type { Pose } from '../logic';
import { hex } from './dom';

/** Same orientation as the fixed race camera, so left on the map is left on the screen. */
const project = (x: number, y: number): [number, number] => [(x + y) * Math.SQRT1_2, (x - y) * Math.SQRT1_2];

export class Minimap {
  readonly canvas = document.createElement('canvas');
  private readonly path = new Path2D();
  private readonly base = document.createElement('canvas');
  private k = 1; private ox = 0; private oy = 0;
  private readonly dpr: number;

  constructor(trackId: string, w: number, hgt: number, o: { line?: string; edge?: string; dpr?: number } = {}) {
    const geom = getGeometry(trackId), pts = geom.samples.filter((_, i) => i % 3 === 0).map((s) => project(s.x, s.y));
    const dpr = this.dpr = o.dpr ?? Math.min(2, devicePixelRatio || 1), pad = Math.max(7, Math.min(w, hgt) * 0.09);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    this.k = Math.min((w - 2 * pad) / (x1 - x0), (hgt - 2 * pad) / (y1 - y0));
    this.ox = w / 2 - ((x0 + x1) / 2) * this.k; this.oy = hgt / 2 - ((y0 + y1) / 2) * this.k;
    pts.forEach(([x, y], i) => { const X = x * this.k + this.ox, Y = y * this.k + this.oy; if (i) this.path.lineTo(X, Y); else this.path.moveTo(X, Y); });
    this.path.closePath();
    for (const c of [this.canvas, this.base]) { c.width = w * dpr; c.height = hgt * dpr; }
    this.canvas.className = 'minimap';
    const c = this.base.getContext('2d')!, lw = Math.max(2.4, Math.min(w, hgt) * 0.036);
    c.scale(dpr, dpr); c.lineJoin = 'round';
    c.strokeStyle = o.edge ?? 'rgba(12,14,20,.85)'; c.lineWidth = lw * 2.1; c.stroke(this.path);
    c.strokeStyle = o.line ?? '#f4f1e6'; c.lineWidth = lw; c.stroke(this.path);
    const s = geom.at(0), [sx, sy] = this.map(s.x, s.y), [tx, ty] = this.map(s.x - Math.sin(s.heading) * 9, s.y + Math.cos(s.heading) * 9);
    const L = Math.hypot(tx - sx, ty - sy) || 1, q = lw * 1.6;
    c.strokeStyle = '#ff7a1a'; c.lineWidth = Math.max(2, lw * 0.9);
    c.beginPath(); c.moveTo(sx - ((tx - sx) / L) * q, sy - ((ty - sy) / L) * q); c.lineTo(sx + ((tx - sx) / L) * q, sy + ((ty - sy) / L) * q); c.stroke();
    this.canvas.getContext('2d')!.drawImage(this.base, 0, 0);
  }
  private map(x: number, y: number): [number, number] { const [a, b] = project(x, y); return [a * this.k + this.ox, b * this.k + this.oy]; }

  draw(cars: readonly CarState[], meId: number, ghost: Pose | null): void {
    const c = this.canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.canvas.width, this.canvas.height); c.drawImage(this.base, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const dot = (p: { x: number; y: number }, r: number, fill: string, ring: string) => {
      const [x, y] = this.map(p.x, p.y); c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); c.lineWidth = 1.6; c.strokeStyle = ring; c.stroke();
    };
    if (ghost) dot(ghost, 3.4, 'rgba(159,232,255,.6)', '#9fe8ff');
    for (const car of cars) if (car.id !== meId) dot(car, 3.4, hex(car.color), '#12141a');
    const me = cars.find((k) => k.id === meId); if (me) dot(me, 5, hex(me.color), '#fff');
  }
}
