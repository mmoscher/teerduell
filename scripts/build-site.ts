/** Builds the static website into dist-site; the browser version of the game goes to dist-site/spiel. */
import fs from 'node:fs';
import { CARS, CUPS, getTrack } from '../src/shared/content/index';
import type { TrackDef } from '../src/shared/types';

const OUT = 'dist-site';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const THEME: Record<TrackDef['theme'], string> = {
  city: 'Stadt', forest: 'Wald', desert: 'Wüste', snow: 'Schnee', harbour: 'Hafen',
  mountain: 'Gebirge', night: 'Nacht', industrial: 'Industrie', coast: 'Küste',
};

/** Closed uniform Catmull-Rom sampled to an SVG path; y is flipped because SVG grows downwards. */
function trackMap(t: TrackDef): { svg: string; length: number } {
  const p = t.points, n = p.length, pts: [number, number][] = [];
  const cr = (a: number, b: number, c: number, d: number, u: number) =>
    0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [p[(i + n - 1) % n]!, p[i]!, p[(i + 1) % n]!, p[(i + 2) % n]!];
    for (let k = 0; k < 16; k++) pts.push([cr(a.x, b.x, c.x, d.x, k / 16), -cr(a.y, b.y, c.y, d.y, k / 16)]);
  }
  const length = pts.reduce((s, q, i) => {
    const r = pts[(i + 1) % pts.length]!;
    return s + Math.hypot(r[0] - q[0], r[1] - q[1]);
  }, 0);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const s = Math.min(200 / w, 110 / h), ox = 10 + (200 - w * s) / 2, oy = 10 + (110 - h * s) / 2;
  const f = (q: [number, number]) => `${((q[0] - x0) * s + ox).toFixed(1)} ${((q[1] - y0) * s + oy).toFixed(1)}`;
  const [sx, sy] = f(pts[0]!).split(' ');
  return {
    length,
    svg: `<svg viewBox="0 0 220 130" aria-hidden="true"><path d="M${pts.map(f).join('L')}Z"/><circle cx="${sx}" cy="${sy}" r="4.5"/></svg>`,
  };
}

const tracks = CUPS.map((cup) => `<section class="cup"><h3>${esc(cup.name)}</h3><ul>${cup.trackIds.map((id) => {
  const t = getTrack(id), m = trackMap(t);
  return `<li>${m.svg}<strong>${esc(t.name)}</strong><span>${THEME[t.theme]}, ${(Math.round(m.length / 10) * 10).toLocaleString('de-DE')} m</span></li>`;
}).join('')}</ul></section>`).join('');

const cars = CARS.map((c) => `<tr><th scope="row">${esc(c.name)}</th><td>${esc(c.blurb)}</td><td class="num">${Math.round(c.topSpeed * 3.6)} km/h</td></tr>`).join('');

const url = process.env.DOWNLOAD_URL;
const downloads = url
  ? `<p>Fertige Pakete für Windows 11, macOS und Linux.</p><p><a class="button alt" href="${esc(url)}">Zu den Downloads</a></p>
     <p class="note">Die Pakete sind nicht signiert. Windows und macOS zeigen deshalb beim ersten Start eine Warnung.</p>`
  : '<p>Desktop-Versionen für Windows 11, macOS und Linux sind in Vorbereitung. Bis dahin läuft das Spiel direkt im Browser.</p>';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync('site/index.html', 'utf8')
  .replace('<!--TRACKS-->', () => tracks).replace('<!--CARS-->', () => cars).replace('<!--DOWNLOADS-->', () => downloads);
fs.writeFileSync(`${OUT}/index.html`, html);
fs.copyFileSync('site/style.css', `${OUT}/style.css`);
fs.cpSync('site/img', `${OUT}/img`, { recursive: true });
fs.copyFileSync('build/icon.png', `${OUT}/icon.png`);
fs.cpSync('dist', `${OUT}/spiel`, { recursive: true });
fs.writeFileSync(`${OUT}/.nojekyll`, '');
console.log(`Website in ${OUT}`);
