/** Real multi-touch through the browser's input pipeline, one phone, offline race. Run like ui.mjs. */
import assert from 'node:assert/strict';
import { draw, PIXEL, setup, shot, sleep, state, tap, toScreen, until } from './ui-lib.mjs';

const env = await setup();
let failed = false;
const check = (t, ok, more = '') => { console.log(`${ok ? 'ok ' : 'FEHLER'} ${t} ${more}`); if (!ok) failed = true; };
try {
  const p = await env.device('Tim', { ua: PIXEL }); await draw(p, false);
  await tap(p, 'Einzelrennen'); await toScreen(p, 'track'); await tap(p, 'Weiter zum Auto'); await toScreen(p, 'car'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
  const cdp = await p.ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([id, x, y]) => ({ id, x, y })) });
  // For touchEnd the listed points are the ones that are lifted; an empty list lifts all.
  const mid = async (s) => { const b = await p.locator(s).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const L = await mid('.t-left'), R = await mid('.t-right'), B = await mid('.t-brake'), N = await mid('.t-nitro'), D = await mid('.t-drift');
  const lit = () => p.evaluate(() => [document.querySelector('.t-steer').matches('.l') ? 'L' : '', document.querySelector('.t-steer').matches('.r') ? 'R' : '', ...['brake', 'nitro', 'drift'].map((k) => (document.querySelector(`.t-${k}`).matches('.on') ? k : ''))].filter(Boolean).join('+'));
  await until(p, () => window.__teerduell.state().time > 1.5);
  const me = async () => (await state(p)).cars.find((c) => !c.isBot), v = (c) => Math.hypot(c.vx, c.vy);
  const c0 = await me(); check('Auto-Gas fährt an', v(c0) > 3, v(c0).toFixed(1));

  await touch('touchStart', [[1, ...L]]); check('links gedrückt', await lit() === 'L', await lit());
  await sleep(250); const c1 = await me(); check('Auto lenkt nach links', c1.heading !== c0.heading, `${c0.heading.toFixed(2)} -> ${c1.heading.toFixed(2)}`);
  await touch('touchStart', [[1, ...L], [2, ...N]]); check('links + Nitro', await lit() === 'L+nitro', await lit());
  await sleep(250); check('Nitro zündet', (await me()).nitroOn === true);
  await shot(p, 'touch-zwei');
  await touch('touchEnd', [[2, ...N]]); check('Nitro los, links bleibt', await lit() === 'L', await lit());
  await touch('touchStart', [[1, ...L], [3, ...B]]); check('links + Bremse', await lit() === 'L+brake', await lit());
  const b0 = v(await me()); await sleep(500); const b1 = v(await me()); check('Bremse wirkt', b1 < b0, `${b0.toFixed(1)} -> ${b1.toFixed(1)}`);
  await touch('touchEnd', [[1, ...L]]); check('Lenkung los, Bremse bleibt', await lit() === 'brake', await lit());
  await touch('touchMove', [[3, ...D]]); check('Daumen rutscht zu Drift', await lit() === 'drift', await lit());
  await touch('touchStart', [[3, ...D], [4, ...R]]); check('Drift + rechts', await lit() === 'R+drift', await lit());
  await touch('touchMove', [[3, ...D], [4, ...L]]); check('Daumen rutscht nach links', await lit() === 'L+drift', await lit());
  await touch('touchCancel', []); check('Abbruch durch das System lässt alles los', await lit() === '', await lit());
  await touch('touchStart', [[5, ...R], [6, ...B]]); await touch('touchEnd', []); check('beide los', await lit() === '', await lit());

  // A finger held while the pause menu opens must not keep steering afterwards.
  await touch('touchStart', [[7, ...L]]); const P = await mid('.hud-btn.pause');
  await touch('touchStart', [[7, ...L], [8, ...P]]); await touch('touchEnd', [[8, ...P]]);
  await sleep(300); const paused = await p.evaluate(() => window.__teerduell.screen());
  check('Pause mit zweitem Finger', paused === 'pause', paused);
  await touch('touchEnd', []);
  if (paused !== 'pause') { await p.locator('.hud-btn.pause').tap(); await toScreen(p, 'pause'); }
  const t1 = (await state(p)).time; await sleep(400); check('Rennen steht in der Pause', (await state(p)).time === t1);
  await shot(p, 'pause'); await tap(p, 'Weiterfahren'); await toScreen(p, 'race'); check('nichts klemmt nach der Pause', await lit() === '', await lit());
  await sleep(1000); const h0 = (await me()); check('fährt weiter', (await state(p)).time > t1, String(v(h0).toFixed(1)));

  // Switching the steering type inside the pause menu
  await p.locator('.hud-btn.pause').tap(); await tap(p, 'Einstellungen'); await toScreen(p, 'settings');
  await p.locator('[aria-label="Lenkung: mehr"]').tap(); await p.locator('[aria-label="Gas: mehr"]').tap(); await shot(p, 'settings-touch');
  await p.locator('.back').tap(); await toScreen(p, 'pause'); await tap(p, 'Weiterfahren'); await toScreen(p, 'race');
  const g = await mid('.t-gas'); await touch('touchStart', [[1, 150, 300]]); await touch('touchMove', [[1, 190, 300]]); await touch('touchStart', [[1, 190, 300], [2, ...g]]);
  check('Daumen schieben + eigene Gastaste', await lit() === 'R' && await p.locator('.t-gas.on').count() === 1, await lit()); await sleep(300); await shot(p, 'touch-wischen');
  await touch('touchEnd', []); check('alles los', await lit() === '' && await p.locator('.t-gas.on').count() === 0);
  await p.setViewportSize({ width: 390, height: 844 }); await sleep(500); await shot(p, 'hochkant-rennen');
  check('Drehhinweis im Rennen', await p.locator('.rotate.show').count() === 1); const th = (await state(p)).time; await sleep(400); check('Rennen wartet hochkant', (await state(p)).time === th);
  await p.setViewportSize({ width: 844, height: 390 }); await sleep(500); check('Hinweis weg im Querformat', await p.locator('.rotate.show').count() === 0);
} catch (e) { failed = true; console.error(e); }
if (env.problems.length) { failed = true; console.log('PROBLEME', [...new Set(env.problems)].join('\n')); }
await env.close();
process.exit(failed ? 1 : 0);
