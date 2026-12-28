/** Shared helpers of the UI test: static server, broker, phones, touches, autopilot. */
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { build } from 'esbuild';
import { PeerServer } from 'peer';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(`${execSync('npm root -g').toString().trim()}/playwright`); }

export const ROOT = new URL('../..', import.meta.url).pathname;
export const WWW = process.env.UI_WWW ?? join(tmpdir(), 'teerduell-ui', 'www');
export const SHOTS = process.env.UI_SHOTS ?? join(tmpdir(), 'teerduell-ui', 'shots');
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
export const PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

export async function setup() {
  mkdirSync(SHOTS, { recursive: true });
  const closing = [];
  const web = createServer((q, r) => {
    let f = join(WWW, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)));
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { r.writeHead(404).end(); return; }
    r.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    createReadStream(f).pipe(r);
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  closing.push(() => web.close());
  const broker = await new Promise((r) => { PeerServer({ port: 0, host: '127.0.0.1', path: '/teer' }, r); });
  closing.push(() => broker.close());
  const pilot = (await build({
    stdin: { contents: PILOT, resolveDir: join(ROOT, 'src'), loader: 'ts' }, bundle: true, write: false, format: 'iife', logLevel: 'error',
  })).outputFiles[0].text;
  const browser = await playwright.chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  closing.push(() => browser.close());
  const origin = `http://127.0.0.1:${web.address().port}`, base = `${origin}/teerduell/spiel/`;
  const query = `broker=http://127.0.0.1:${broker.address().port}/teer&ice=none`;
  const problems = [];

  /** Opens the game on a fresh device. */
  const device = async (label, { w = 844, h = 390, touch = true, ua = IPHONE, extra = '', q = query, settings = {}, dpr = 1, go = true } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr, ...(touch ? { userAgent: ua } : {}), locale: 'de-DE' });
    await ctx.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']); // tilt steering
    await ctx.addInitScript((s) => { if (!localStorage.getItem('teerduell.settings')) localStorage.setItem('teerduell.settings', JSON.stringify(s)); }, { quality: 'niedrig', name: label, steering: 'tasten', rev: 2, ...settings });
    // Software WebGL is slow. Tests may skip the drawing (not the game) and switch it on for screenshots.
    await ctx.addInitScript(() => {
      for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const f = WebGL2RenderingContext.prototype[k];
        WebGL2RenderingContext.prototype[k] = function (...a) { if (!window.__nodraw) f.apply(this, a); };
      }
      window.__frames = 0; const count = () => { window.__frames++; requestAnimationFrame(count); }; requestAnimationFrame(count);
    });
    const p = await ctx.newPage();
    p.label = label; p.ctx = ctx;
    p.on('pageerror', (e) => problems.push(`${label} pageerror ${e.stack ?? e}`));
    p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver Message|GPU stall/.test(m.text())) problems.push(`${label} ${m.type()} ${m.text()}`); });
    p.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText)) problems.push(`${label} failed ${r.url()} ${r.failure()?.errorText}`); });
    p.on('response', (r) => { if (r.status() >= 400) problems.push(`${label} ${r.status()} ${r.url()}`); });
    p.on('request', (r) => { const u = r.url(); if (!u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:') && !u.includes(`:${broker.address().port}/teer`)) problems.push(`${label} foreign request ${u}`); });
    p.link = `${base}?${[q, extra].filter(Boolean).join('&')}`;
    if (go) { await p.goto(p.link); await p.waitForFunction(() => window.__teerduell?.screen(), null, { timeout: 30_000 }); }
    return p;
  };
  const close = async () => { for (const f of closing.reverse()) await Promise.race([Promise.resolve(f()).catch(() => {}), sleep(3000)]); };
  return { device, close, problems, base, query, browser, pilot };
}

export const screenOf = (p) => p.evaluate(() => window.__teerduell.screen());
export const online = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.__teerduell.online())));
export const until = (p, f, arg, timeout = 20_000) => p.waitForFunction(f, arg, { timeout, polling: 100 });
export const toScreen = async (p, name, timeout = 20_000) => {
  try { await until(p, (n) => window.__teerduell.screen() === n, name, timeout); } catch { throw new Error(`${p.label}: erwartet ${name}, ist ${await screenOf(p)}: ${(await p.innerText('.layer')).slice(0, 300)}`); }
};
/** Taps a visible button by its text, the way a finger would. */
export const tap = async (p, text, exact = false) => {
  const l = p.locator('button:visible', { hasText: exact ? new RegExp(`^\\s*${text}\\s*$`) : text }).first();
  await l.tap({ timeout: 10_000 });
};
export const state = (p) => p.evaluate(() => { const s = window.__teerduell.state(); return s && { time: s.time, phase: s.phase, laps: s.laps, cars: s.cars.map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y, vx: c.vx, vy: c.vy, heading: c.heading, progress: c.progress, lap: c.lap, place: c.place, finishTime: c.finishTime, isBot: c.isBot, nitro: c.nitro, nitroOn: c.nitroOn, damage: c.damage, destroyedUntil: c.destroyedUntil, ammo: { ...c.ammo }, item: c.item, steer: c.steer, hits: c.hits, wrecks: c.wrecks })) }; });
export const draw = (p, on) => p.evaluate((v) => { window.__nodraw = !v; }, on);
export const shot = async (p, name) => {
  const was = await p.evaluate(() => { const w = !!window.__nodraw; window.__nodraw = false; return w; });
  if (was) await sleep(350);
  await p.screenshot({ path: join(SHOTS, `${name}.png`) });
  await draw(p, !was);
};

/** Drives the player's car through the on-screen controls; armed also uses gear and crate items. */
export const autopilot = async (env, p, id, armed = false) => { await p.evaluate(env.pilot); await p.evaluate(([i, a]) => window.__pilot(i, a), [id, armed]); };
export const stopPilot = (p) => p.evaluate(() => window.__pilotStop?.());

const PILOT = `
import { getGeometry } from './shared/sim/track';
let timer: any, last = 0, lastAt = 0, spin = 0;
const fingers = new Map<string, number>();
const fire = (type: string, id: number, x: number, y: number) => (type === 'pointerdown' ? document.querySelector('.touch') : window)?.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
const hold = (sel: string, id: number, on: boolean) => {
  if (on === fingers.has(sel)) return;
  const r = document.querySelector(sel)?.getBoundingClientRect(); if (!r) return;
  if (on) fingers.set(sel, id); else fingers.delete(sel);
  fire(on ? 'pointerdown' : 'pointerup', id, r.left + r.width / 2, r.top + r.height / 2);
};
(window as any).__pilotStop = () => { clearInterval(timer); for (const [s, i] of [...fingers]) hold(s, i, false); };
(window as any).__pilot = (id: number, armed = false) => {
  clearInterval(timer); fingers.clear();
  timer = setInterval(() => {
    const s = (window as any).__teerduell.state(), c = s?.cars.find((k: any) => k.id === id);
    if (!c || c.finishTime !== null) { (window as any).__pilotStop(); return; }
    const g = getGeometry(s.trackId), v = Math.hypot(c.vx, c.vy), look = 10 + v * 0.55;
    const t = g.locate(c.x, c.y, c.h, c.progress).t, a = g.at(t + look / g.length);
    const now = performance.now(), rate = Math.atan2(Math.sin(c.heading - last), Math.cos(c.heading - last)) / Math.max(0.01, (now - lastAt) / 1000);
    if (c.heading !== last) { spin = rate; last = c.heading; lastAt = now; }
    let d = Math.atan2(a.y - c.y, a.x - c.x) - (c.heading + 0); d = Math.atan2(Math.sin(d), Math.cos(d)) - spin * 0.12;
    const far = g.at(t + (v * 1.3) / g.length); let bend = far.heading - g.at(t).heading; bend = Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend)));
    hold('.t-right', 901, d < -0.06); hold('.t-left', 902, d > 0.06);
    if (armed) { const n = Math.floor(now / 100) % 30; hold('.t-front', 904, n < 6); hold('.t-rear', 905, n === 10); hold('.t-special', 906, n === 16); hold('.t-item', 907, n === 22); }
    hold('.t-brake', 903, (bend > 0.9 && v > 30) || (Math.abs(d) > 0.8 && v > 12));
  }, 16);
};
`;
