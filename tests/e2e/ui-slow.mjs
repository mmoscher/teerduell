/** A device that is far too slow for the picture: the game must simplify it by itself and keep racing. Run like ui.mjs. */
import { draw, setup, shot, sleep, state, tap, toScreen, until } from './ui-lib.mjs';

const env = await setup(); let failed = false;
const check = (t, ok, more = '') => { console.log(`${ok ? 'ok ' : 'FEHLER'} ${t} ${more}`); if (!ok) failed = true; };
try {
  const p = await env.device('Alt', { w: 667, h: 375, settings: { quality: 'auto' } }); await draw(p, false);
  // Every frame costs 60 ms.
  await p.evaluate(() => { const slow = () => { if (window.__drag) { const t = performance.now(); while (performance.now() - t < 60); } requestAnimationFrame(slow); }; slow(); });
  await tap(p, 'Einzelrennen'); await tap(p, 'Weiter zum Auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
  await p.evaluate(() => { window.__drag = true; }); const weak = (n) => until(p, (k) => Number(localStorage.getItem('teerduell.weak')) >= k, n, 25_000);
  await weak(1); check('schaltet eine Stufe zurück', true); await weak(2); check('und noch eine', true);
  await p.evaluate(() => { window.__drag = false; }); const t = (await state(p)).time; await sleep(1500); check('Rennen läuft weiter', (await state(p)).time > t); await shot(p, 'langsam');
  await p.reload(); await until(p, () => window.__teerduell?.screen()); check('gemerkt nach dem Neuladen', await p.evaluate(() => localStorage.getItem('teerduell.weak')) === '2');
} catch (e) { failed = true; console.error(e); }
if (env.problems.length) { failed = true; console.log('PROBLEME', [...new Set(env.problems)].join('\n')); }
await env.close(); process.exit(failed ? 1 : 0);
