import type { Hazard, Surface, Theme, TrackDef, TrackPoint } from '../types';

/**
 * Tracks are authored as polygons with rounded corners and expanded into evenly
 * spaced Catmull-Rom control points, so every bend keeps the radius given here.
 * The start line lies at (0, 0) on the edge last corner -> first corner, heading +x before `rot` is applied.
 */
type Corner = [x: number, y: number, radius: number];
type Span<T> = [from: number, to: number, value: T];

interface Layout {
  id: string; name: string; theme: Theme; cup: string;
  difficulty: TrackDef['difficulty']; laps: number; width: number;
  /** Rotation of the whole layout in degrees. */
  rot?: number;
  corners: Corner[];
  /** [lap fraction, height] knots, eased in between; wraps around the lap. */
  heights?: [t: number, h: number][];
  widths?: Span<number>[];
  surfaces?: Span<Exclude<Surface, 'offroad'>>[];
  hazards: Hazard[];
  bridge?: boolean;
}

const SPACING = 20;
const round = (v: number) => Math.round(v * 100) / 100 + 0;

/** Straight and arc pieces of the rounded polygon, sampled at `n` equal arc lengths. */
function centreLine(id: string, corners: Corner[]): { x: number; y: number }[] {
  const pieces: { length: number; at: (s: number) => { x: number; y: number } }[] = [];
  const line = (ax: number, ay: number, bx: number, by: number) => {
    const length = Math.hypot(bx - ax, by - ay);
    if (length > 1e-6) pieces.push({ length, at: (s) => ({ x: ax + ((bx - ax) * s) / length, y: ay + ((by - ay) * s) / length }) });
  };
  let px = 0, py = 0;
  corners.forEach(([cx, cy, r], i) => {
    const [ax, ay] = corners[i - 1] ?? [0, 0];
    const [bx, by] = corners[i + 1] ?? [0, 0];
    const din = Math.atan2(cy - ay, cx - ax);
    const dout = Math.atan2(by - cy, bx - cx);
    const turn = Math.atan2(Math.sin(dout - din), Math.cos(dout - din));
    const cut = r * Math.tan(Math.abs(turn) / 2);
    const sx = cx - Math.cos(din) * cut, sy = cy - Math.sin(din) * cut;
    if ((sx - px) * Math.cos(din) + (sy - py) * Math.sin(din) < -0.01) throw new Error(`${id}: corner ${i} does not fit`);
    line(px, py, sx, sy);
    const side = Math.sign(turn);
    const mx = sx - Math.sin(din) * r * side, my = sy + Math.cos(din) * r * side;
    pieces.push({
      length: Math.abs(turn) * r,
      at: (s) => {
        const a = din + (side * s) / r;
        return { x: mx + Math.sin(a) * r * side, y: my - Math.cos(a) * r * side };
      },
    });
    px = cx + Math.cos(dout) * cut;
    py = cy + Math.sin(dout) * cut;
  });
  if (px > 0) throw new Error(`${id}: last corner does not fit`);
  line(px, py, 0, 0);

  const total = pieces.reduce((sum, p) => sum + p.length, 0);
  const n = Math.round(total / SPACING);
  return Array.from({ length: n }, (_, i) => {
    let s = (total * i) / n;
    let k = 0;
    while (k < pieces.length - 1 && s > pieces[k].length) s -= pieces[k++].length;
    return pieces[k].at(s);
  });
}

function heightAt(knots: [number, number][], t: number): number {
  const next = knots.findIndex(([kt]) => kt > t);
  const [bt, bh] = next < 0 ? [knots[0][0] + 1, knots[0][1]] : knots[next];
  const last = knots[knots.length - 1];
  const [at, ah] = next === 0 ? [last[0] - 1, last[1]] : next < 0 ? last : knots[next - 1];
  const u = (t - at) / (bt - at);
  return ah + (bh - ah) * u * u * (3 - 2 * u);
}

const spanAt = <T>(spans: Span<T>[] | undefined, t: number) => spans?.find(([a, b]) => t >= a && t < b)?.[2];

function build({ rot = 0, corners, heights, widths, surfaces, ...def }: Layout): TrackDef {
  const a = (rot * Math.PI) / 180;
  const line = centreLine(def.id, corners);
  const points = line.map(({ x, y }, i): TrackPoint => {
    const t = i / line.length;
    const p: TrackPoint = { x: round(x * Math.cos(a) - y * Math.sin(a)), y: round(x * Math.sin(a) + y * Math.cos(a)) };
    if (heights) p.h = round(heightAt(heights, t));
    const width = spanAt(widths, t);
    if (width) p.width = width;
    if (surfaces) p.surface = spanAt(surfaces, t) ?? 'asphalt';
    return p;
  });
  return { ...def, points };
}

const LAYOUTS: Layout[] = [
  // ---- Cup 1: Kieselstein-Cup ----
  {
    id: 'hafenrund', name: 'Hafenrund', theme: 'harbour', cup: 'kiesel', difficulty: 1, laps: 4, width: 18,
    corners: [[150, 0, 62], [150, 128, 62], [-150, 128, 62], [-150, 0, 62]],
    hazards: [
      { kind: 'boost', t: 0.5, offset: 3, radius: 3 },
      { kind: 'puddle', t: 0.57, offset: -5, radius: 4 },
    ],
  },
  {
    id: 'birkenbogen', name: 'Birkenbogen', theme: 'forest', cup: 'kiesel', difficulty: 1, laps: 3, width: 17, rot: 35,
    corners: [[170, 0, 45], [215, 135, 50], [70, 185, 55], [0, 95, 55], [-95, 185, 50], [-200, 110, 45], [-150, 0, 50]],
    heights: [[0, 0], [0.1, 0], [0.45, 7], [0.85, 0]],
    hazards: [
      { kind: 'boost', t: 0.345, offset: -4, radius: 3 },
      { kind: 'puddle', t: 0.37, offset: 4, radius: 4 },
      { kind: 'puddle', t: 0.62, offset: 3, radius: 4 },
    ],
  },
  {
    id: 'strandkorballee', name: 'Strandkorballee', theme: 'coast', cup: 'kiesel', difficulty: 1, laps: 3, width: 17, rot: -20,
    corners: [[260, 0, 70], [330, 130, 60], [200, 170, 90], [60, 90, 110], [-120, 150, 90], [-260, 100, 50], [-200, 0, 50]],
    hazards: [
      { kind: 'puddle', t: 0.45, offset: -4, radius: 4 },
      { kind: 'boost', t: 0.56, offset: 0, radius: 3 },
      { kind: 'puddle', t: 0.62, offset: 4, radius: 4 },
    ],
  },
  // ---- Cup 2: Funkenflug-Cup ----
  {
    id: 'laternenviertel', name: 'Laternenviertel', theme: 'city', cup: 'funken', difficulty: 2, laps: 3, width: 15,
    corners: [[150, 0, 28], [150, 90, 28], [235, 90, 28], [235, 200, 28], [40, 200, 28], [40, 110, 28], [-60, 110, 28], [-60, 230, 28], [-170, 230, 28], [-170, 0, 28]],
    hazards: [
      { kind: 'oil', t: 0.35, offset: -3, radius: 2.5 },
      { kind: 'boost', t: 0.76, offset: 3, radius: 3 },
      { kind: 'puddle', t: 0.8, offset: -3, radius: 4 },
    ],
  },
  {
    id: 'glutpfanne', name: 'Glutpfanne', theme: 'desert', cup: 'funken', difficulty: 2, laps: 3, width: 17, rot: 80,
    corners: [[320, 0, 38], [250, 190, 70], [90, 110, 60], [-60, 250, 70], [-220, 170, 60], [-150, 0, 50]],
    heights: [[0, 0], [0.2, 0], [0.42, 9], [0.6, 2], [0.75, 6], [0.93, 0]],
    surfaces: [[0.42, 0.62, 'gravel']],
    hazards: [
      { kind: 'ramp', t: 0.1, offset: 0, radius: 3.5 },
      { kind: 'boost', t: 0.53, offset: 3, radius: 3 },
      { kind: 'oil', t: 0.69, offset: -3, radius: 2.5 },
    ],
  },
  {
    id: 'schichtwechsel', name: 'Schichtwechsel', theme: 'industrial', cup: 'funken', difficulty: 2, laps: 3, width: 15, rot: -90,
    corners: [[230, 0, 32], [230, 70, 32], [70, 95, 30], [90, 180, 30], [270, 170, 35], [270, 280, 35], [-40, 280, 45], [-110, 160, 45], [-210, 130, 35], [-210, 0, 35]],
    hazards: [
      { kind: 'oil', t: 0.22, offset: 3, radius: 2.5 },
      { kind: 'boost', t: 0.51, offset: 0, radius: 3 },
      { kind: 'oil', t: 0.58, offset: 3, radius: 2.5 },
      { kind: 'puddle', t: 0.7, offset: -3, radius: 4 },
    ],
  },
  // ---- Cup 3: Raureif-Cup ----
  {
    id: 'raureifschleife', name: 'Raureifschleife', theme: 'snow', cup: 'raureif', difficulty: 2, laps: 3, width: 16, rot: 150,
    corners: [[200, 0, 50], [260, 120, 45], [150, 210, 45], [40, 130, 40], [-20, 250, 40], [-130, 290, 45], [-230, 180, 50], [-130, 90, 32], [-220, 0, 28]],
    heights: [[0, 0], [0.12, 0], [0.5, 12], [0.62, 12], [0.9, 0]],
    surfaces: [[0.26, 0.38, 'ice'], [0.62, 0.74, 'ice']],
    hazards: [
      { kind: 'boost', t: 0.075, offset: 0, radius: 3 },
      { kind: 'puddle', t: 0.48, offset: 3, radius: 4 },
      { kind: 'boost', t: 0.55, offset: -3, radius: 3 },
    ],
  },
  {
    id: 'geroellsattel', name: 'Geröllsattel', theme: 'mountain', cup: 'raureif', difficulty: 3, laps: 3, width: 14, rot: 60,
    corners: [[180, 0, 35], [230, 110, 30], [90, 100, 28], [60, 180, 30], [240, 230, 32], [190, 330, 40], [-40, 290, 60], [-110, 150, 50], [-230, 110, 40], [-180, 0, 40]],
    heights: [[0, 0], [0.08, 0], [0.55, 26], [0.62, 26], [0.95, 0]],
    surfaces: [[0.28, 0.44, 'gravel']],
    hazards: [
      { kind: 'oil', t: 0.37, offset: 2, radius: 2.5 },
      { kind: 'boost', t: 0.52, offset: 3, radius: 3 },
      { kind: 'ramp', t: 0.535, offset: -3, radius: 3.5 },
      { kind: 'puddle', t: 0.67, offset: -3, radius: 4 },
    ],
  },
  {
    id: 'kranballett', name: 'Kranballett', theme: 'harbour', cup: 'raureif', difficulty: 3, laps: 3, width: 14,
    corners: [[120, 0, 40], [170, 45, 40], [330, 45, 26], [330, 135, 26], [210, 135, 26], [180, 200, 26], [90, 200, 26], [60, 135, 26], [-30, 135, 26], [-60, 200, 26], [-230, 200, 26], [-230, 100, 26], [-150, 70, 22], [-170, 0, 22]],
    widths: [[0.38, 0.62, 12]],
    hazards: [
      { kind: 'oil', t: 0.17, offset: 3, radius: 2.5 },
      { kind: 'puddle', t: 0.33, offset: 0, radius: 4 },
      { kind: 'oil', t: 0.5, offset: 2, radius: 2.5 },
      { kind: 'boost', t: 0.66, offset: -3, radius: 3 },
      { kind: 'oil', t: 0.8, offset: -3, radius: 2.5 },
    ],
  },
  // ---- Cup 4: Neonnacht-Cup ----
  {
    id: 'neonknoten', name: 'Neonknoten', theme: 'night', cup: 'neon', difficulty: 3, laps: 3, width: 15, rot: 90,
    corners: [[170, 0, 45], [170, 95, 40], [-170, 225, 40], [-170, 320, 45], [170, 320, 45], [170, 225, 40], [-170, 95, 40], [-170, 0, 45]],
    heights: [[0, 0], [0.5, 0], [0.7, 8], [0.8, 8], [0.93, 0]],
    bridge: true,
    hazards: [
      { kind: 'boost', t: 0.18, offset: 0, radius: 3 },
      { kind: 'oil', t: 0.28, offset: 3, radius: 2.5 },
      { kind: 'ramp', t: 0.445, offset: 0, radius: 3.5 },
      { kind: 'boost', t: 0.68, offset: 3, radius: 3 },
    ],
  },
  {
    id: 'klippensprung', name: 'Klippensprung', theme: 'coast', cup: 'neon', difficulty: 3, laps: 3, width: 14, rot: 200,
    corners: [[340, 0, 60], [410, 110, 40], [300, 150, 30], [280, 90, 26], [190, 90, 30], [150, 190, 40], [40, 120, 40], [-60, 210, 45], [-160, 130, 40], [-270, 150, 35], [-250, 0, 45]],
    heights: [[0, 0], [0.15, 0], [0.4, 14], [0.55, 6], [0.72, 16], [0.94, 0]],
    hazards: [
      { kind: 'ramp', t: 0.09, offset: 0, radius: 3.5 },
      { kind: 'puddle', t: 0.3, offset: 3, radius: 4 },
      { kind: 'oil', t: 0.45, offset: -3, radius: 2.5 },
      { kind: 'boost', t: 0.67, offset: 0, radius: 3 },
      { kind: 'boost', t: 0.885, offset: 3, radius: 3 },
    ],
  },
  {
    id: 'moosgrund', name: 'Moosgrund', theme: 'forest', cup: 'neon', difficulty: 3, laps: 3, width: 14, rot: 120,
    corners: [[150, 0, 40], [250, 80, 40], [200, 180, 35], [280, 280, 40], [170, 360, 45], [60, 270, 40], [100, 150, 35], [0, 90, 35], [-60, 200, 40], [-20, 320, 40], [-150, 370, 45], [-220, 220, 60], [-150, 100, 40], [-210, 0, 30]],
    heights: [[0, 0], [0.06, 0], [0.3, 10], [0.45, 3], [0.7, 12], [0.95, 0]],
    surfaces: [[0.12, 0.34, 'gravel'], [0.52, 0.78, 'gravel']],
    hazards: [
      { kind: 'puddle', t: 0.105, offset: 3, radius: 4 },
      { kind: 'boost', t: 0.355, offset: 0, radius: 3 },
      { kind: 'puddle', t: 0.42, offset: -3, radius: 4 },
      { kind: 'oil', t: 0.55, offset: 2, radius: 2.5 },
      { kind: 'boost', t: 0.735, offset: 3, radius: 3 },
      { kind: 'puddle', t: 0.81, offset: -3, radius: 4 },
    ],
  },
  // ---- Cup 5: Hitzewelle-Cup ----
  {
    id: 'skorpionstachel', name: 'Skorpionstachel', theme: 'desert', cup: 'hitze', difficulty: 4, laps: 3, width: 14, rot: -45,
    corners: [[270, 0, 60], [310, 190, 60], [230, 335, 70], [0, 335, 60], [0, 140, 28], [62, 140, 28], [80, 270, 45], [190, 265, 45], [250, 170, 45], [210, 75, 40], [-120, 85, 34], [-200, 60, 28], [-200, 0, 28]],
    hazards: [
      { kind: 'boost', t: 0.25, offset: 3, radius: 3 },
      { kind: 'oil', t: 0.34, offset: -3, radius: 2.5 },
      { kind: 'oil', t: 0.43, offset: 3, radius: 2.5 },
      { kind: 'ramp', t: 0.72, offset: 0, radius: 3.5 },
      { kind: 'oil', t: 0.8, offset: -3, radius: 2.5 },
      { kind: 'boost', t: 0.925, offset: -3, radius: 3 },
    ],
  },
  {
    id: 'hochofen-neun', name: 'Hochofen Neun', theme: 'industrial', cup: 'hitze', difficulty: 4, laps: 3, width: 14,
    corners: [[270, 0, 45], [270, 200, 45], [55, 200, 32], [55, 75, 32], [170, 75, 32], [170, 320, 45], [-60, 320, 40], [-90, 210, 40], [-200, 180, 35], [-200, 0, 45]],
    heights: [[0, 0], [0.4, 0], [0.52, 8], [0.6, 8], [0.75, 0]],
    bridge: true,
    hazards: [
      { kind: 'boost', t: 0.07, offset: 0, radius: 3 },
      { kind: 'oil', t: 0.19, offset: -3, radius: 2.5 },
      { kind: 'oil', t: 0.29, offset: 3, radius: 2.5 },
      { kind: 'boost', t: 0.615, offset: 0, radius: 3 },
      { kind: 'puddle', t: 0.85, offset: 3, radius: 4 },
    ],
  },
  {
    id: 'kreuzviertel', name: 'Kreuzviertel', theme: 'city', cup: 'hitze', difficulty: 4, laps: 3, width: 13, rot: 180,
    corners: [[220, 0, 24], [220, 140, 24], [-120, 140, 24], [-120, 270, 24], [60, 270, 24], [60, 68, 24], [-230, 68, 24], [-230, 0, 24]],
    heights: [[0, 0], [0.1, 0], [0.22, 8], [0.36, 8], [0.52, 0]],
    bridge: true,
    hazards: [
      { kind: 'boost', t: 0.07, offset: 3, radius: 3 },
      { kind: 'oil', t: 0.5, offset: 3, radius: 2.5 },
      { kind: 'puddle', t: 0.6, offset: -2, radius: 4 },
      { kind: 'boost', t: 0.705, offset: 3, radius: 3 },
      { kind: 'ramp', t: 0.73, offset: -3, radius: 3.5 },
      { kind: 'oil', t: 0.79, offset: 3, radius: 2.5 },
    ],
  },
  // ---- Cup 6: Teerkronen-Cup ----
  {
    id: 'wolkentreppe', name: 'Wolkentreppe', theme: 'mountain', cup: 'krone', difficulty: 5, laps: 3, width: 13, rot: 25,
    corners: [[190, 0, 32], [215, 80, 32], [-50, 65, 28], [-60, 135, 28], [180, 155, 28], [170, 225, 28], [-40, 200, 28], [-50, 280, 28], [140, 300, 50], [150, 380, 35], [-130, 380, 60], [-190, 200, 60], [-130, 90, 40], [-190, 0, 28]],
    heights: [[0, 0], [0.05, 0], [0.62, 44], [0.7, 44], [0.97, 0]],
    widths: [[0.08, 0.6, 12], [0.63, 0.73, 16]],
    surfaces: [[0.7, 0.8, 'gravel']],
    hazards: [
      { kind: 'oil', t: 0.18, offset: -3, radius: 2.5 },
      { kind: 'boost', t: 0.29, offset: 3, radius: 3 },
      { kind: 'puddle', t: 0.42, offset: 2, radius: 4 },
      { kind: 'oil', t: 0.55, offset: -3, radius: 2.5 },
      { kind: 'ramp', t: 0.655, offset: 0, radius: 3.5 },
      { kind: 'oil', t: 0.79, offset: 3, radius: 2.5 },
      { kind: 'boost', t: 0.845, offset: 0, radius: 3 },
    ],
  },
  {
    id: 'polarlichtpass', name: 'Polarlichtpass', theme: 'snow', cup: 'krone', difficulty: 5, laps: 3, width: 13, rot: -70,
    corners: [[210, 0, 40], [300, 110, 40], [210, 200, 30], [120, 120, 26], [40, 200, 30], [130, 300, 35], [60, 390, 35], [-60, 330, 40], [-60, 210, 35], [-170, 190, 26], [-190, 270, 26], [-290, 240, 30], [-270, 100, 45], [-130, 90, 26], [-150, 0, 26]],
    heights: [[0, 0], [0.08, 0], [0.5, 28], [0.58, 28], [0.95, 0]],
    surfaces: [[0.2, 0.33, 'ice'], [0.45, 0.54, 'ice'], [0.76, 0.86, 'ice']],
    hazards: [
      { kind: 'boost', t: 0.07, offset: 0, radius: 3 },
      { kind: 'puddle', t: 0.14, offset: 2, radius: 4 },
      { kind: 'oil', t: 0.39, offset: -3, radius: 2.5 },
      { kind: 'boost', t: 0.565, offset: 2, radius: 3 },
      { kind: 'oil', t: 0.78, offset: 3, radius: 2.5 },
      { kind: 'boost', t: 0.845, offset: -3, radius: 3 },
    ],
  },
  {
    id: 'teerkrone', name: 'Teerkrone', theme: 'night', cup: 'krone', difficulty: 5, laps: 3, width: 13,
    corners: [[190, 0, 30], [190, 330, 32], [300, 330, 32], [300, 210, 32], [100, 210, 30], [60, 130, 30], [-60, 130, 30], [-100, 210, 30], [-300, 210, 32], [-300, 330, 32], [-190, 330, 32], [-190, 0, 30]],
    heights: [[0, 0], [0.22, 0], [0.36, 8], [0.62, 8], [0.76, 0]],
    bridge: true,
    hazards: [
      { kind: 'boost', t: 0.115, offset: 0, radius: 3 },
      { kind: 'oil', t: 0.19, offset: 3, radius: 2.5 },
      { kind: 'oil', t: 0.38, offset: -3, radius: 2.5 },
      { kind: 'oil', t: 0.5, offset: 3, radius: 2.5 },
      { kind: 'boost', t: 0.6, offset: 3, radius: 3 },
      { kind: 'ramp', t: 0.84, offset: 0, radius: 3.5 },
    ],
  },
];

export const TRACKS: TrackDef[] = LAYOUTS.map(build);
