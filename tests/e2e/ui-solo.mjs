/** Single race, time trial, cup, settings, portrait menus and desktop keyboard, all offline. Run like ui.mjs. */
import { autopilot, draw, PIXEL, screenOf, setup, shot, sleep, state, tap, toScreen, until } from './ui-lib.mjs';
const env = await setup(); let failed = false;
const check = (t, ok, more = '') => { console.log(`${ok ? 'ok ' : 'FEHLER'} ${t} ${more}`); if (!ok) failed = true; };
const guard = async (name, f) => { try { await f(); } catch (e) { failed = true; console.error(`FEHLER ${name}`, e); } };
/** Text wider than its box, controls outside the window or too small to hit. */
const layout = async (p, name) => {
  const bad = await p.evaluate(() => {
    const out = [], root = document.querySelector('.layer');
    for (const e of root.querySelectorAll('button, .step-value, h2, td, p, small, .label')) {
      const r = e.getBoundingClientRect(); if (!r.width || !e.textContent && e.tagName !== 'BUTTON') continue;
      const t = `${e.tagName}.${e.className} "${e.textContent.slice(0, 30)}"`;
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`seitlich raus: ${t}`);
      if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline') out.push(`abgeschnitten: ${t}`);
      if (e.tagName === 'BUTTON') {
        if (Math.min(r.width, r.height) < 36) out.push(`klein ${r.width | 0}x${r.height | 0}: ${t}`);
        const s = e.closest('.body, .list, .detail'); let y = r.bottom;
        if (y > innerHeight + 1) { e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); if (q.bottom > innerHeight + 1 || q.top < -1) out.push(`nicht erreichbar: ${t}`); }
      }
    }
    root.querySelectorAll('.body, .list, .detail').forEach((e) => { e.scrollTop = 0; });
    return [...new Set(out)];
  });
  await shot(p, name); if (bad.length) console.log(`    Layout ${name}: ${bad.slice(0, 8).join('; ')}`);
};
const phone = async () => {
  const p = await env.device('Solo', { w: 667, h: 375, settings: { specId: 'feldhase' } }); await draw(p, false);
  await layout(p, 'titel'); await tap(p, 'Einzelrennen'); await toScreen(p, 'track'); await layout(p, 'strecke');
  for (let i = 0; i < 5; i++) await p.locator('[aria-label="Runden: weniger"]').tap();
  await tap(p, 'Weiter zum Auto'); await toScreen(p, 'car'); await sleep(300); await layout(p, 'auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
  await autopilot(env, p, 100); await toScreen(p, 'results', 90_000); await layout(p, 'ergebnis-einzel'); check('Einzelrennen', true, (await p.locator('tr.me').innerText()).replace(/\s+/g, ' '));
  await tap(p, 'Noch einmal'); await toScreen(p, 'race'); check('Neustart', (await state(p)).time < 1); await p.locator('.hud-btn.pause').tap(); await tap(p, 'Rennen verlassen'); await toScreen(p, 'title');
  await tap(p, 'Zeitfahren'); await tap(p, 'Weiter zum Auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race'); await autopilot(env, p, 100); await toScreen(p, 'results', 130_000); await layout(p, 'ergebnis-zeit');
  check('Zeitfahren', true, (await p.locator('.times').innerText()).replace(/\s+/g, ' '));
  await tap(p, 'Noch einmal'); await toScreen(p, 'race'); await until(p, () => window.__teerduell.state().time > 3); await shot(p, 'geist');
};
const cup = async () => {
  const p = await env.device('Pokal', { ua: PIXEL }); await draw(p, false);
  await tap(p, 'Cup', true); await toScreen(p, 'cup'); await layout(p, 'cup'); await tap(p, 'Kieselstein-Cup'); await tap(p, 'Cup starten');
  for (let i = 0; i < 3; i++) { await toScreen(p, 'race'); await autopilot(env, p, 100); await toScreen(p, 'results', 170_000); await layout(p, `cup-rennen${i + 1}`); await tap(p, 'Zum Punktestand'); await toScreen(p, 'cup-table'); await layout(p, `cup-stand${i + 1}`); console.log(`    Cup ${i + 1}: ${(await p.locator('tr.me').innerText()).replace(/\s+/g, ' ')}`); if (i < 2) await tap(p, 'Weiter:'); }
  await tap(p, 'Hauptmenü'); await toScreen(p, 'title'); await tap(p, 'Cup', true); check('Cup, Platz gemerkt', await p.locator('.medal').count() === 1);
};
const portrait = async () => {
  const p = await env.device('Hoch', { w: 390, h: 844 }); await draw(p, false); await layout(p, 'hoch-titel');
  check('kein Drehhinweis im Menü', await p.locator('.rotate.show').count() === 0);
  await tap(p, 'Einstellungen'); await layout(p, 'hoch-einstellungen'); await p.locator('.back').tap(); await tap(p, 'Mit Freunden online'); await layout(p, 'hoch-online'); await tap(p, 'Raum erstellen'); await toScreen(p, 'lobby'); await layout(p, 'hoch-lobby');
  await p.locator('.back').tap(); await toScreen(p, 'title'); await tap(p, 'Einzelrennen'); await layout(p, 'hoch-strecke'); await tap(p, 'Weiter zum Auto'); await sleep(300); await layout(p, 'hoch-auto'); await p.setViewportSize({ width: 320, height: 568 }); await sleep(300); await layout(p, 'klein-auto');
  await p.locator('.back').tap(); await layout(p, 'klein-strecke'); await p.setViewportSize({ width: 568, height: 320 }); await layout(p, 'mini-strecke'); await p.locator('.back').tap(); await layout(p, 'mini-titel');
};
const desktop = async () => {
  const p = await env.device('Tasten', { w: 1280, h: 720, touch: false }); await draw(p, false); await layout(p, 'desk-titel');
  const key = async (k) => { await p.keyboard.press(k); await sleep(120); };
  await key('Enter'); await toScreen(p, 'track'); await layout(p, 'desk-strecke'); await key('ArrowRight'); await key('Enter'); await toScreen(p, 'car'); await sleep(300); await layout(p, 'desk-auto');
  await key('ArrowDown'); await key('Enter'); if (await screenOf(p) === 'car') await p.getByRole('button', { name: 'Rennen starten' }).click(); await toScreen(p, 'race');
  await until(p, () => window.__teerduell.state().time > 0.1); await p.keyboard.down('ArrowUp'); await sleep(1500); const a = (await state(p)).cars.find((c) => !c.isBot); await p.keyboard.down('ArrowLeft'); await sleep(250); await p.keyboard.up('ArrowLeft'); const b = (await state(p)).cars.find((c) => !c.isBot);
  check('Tastatur fährt und lenkt', Math.hypot(a.vx, a.vy) > 5 && a.heading !== b.heading); await shot(p, 'desk-rennen'); check('keine Touch-Tasten am Computer', await p.locator('.touch').count() === 0);
  await key('c'); await sleep(300); await shot(p, 'desk-kamera'); await key('Escape'); await toScreen(p, 'pause'); await layout(p, 'desk-pause'); await key('Escape'); await toScreen(p, 'race'); await key('Escape'); await tapClick(p, 'Einstellungen'); await toScreen(p, 'settings'); await layout(p, 'desk-einstellungen');
  await key('Escape'); await toScreen(p, 'pause'); check('Tastaturwege', true);
};
const tapClick = (p, t) => p.locator('button:visible', { hasText: t }).first().click();
// UI_ONLY=handy,cup,menues picks parts; the cup alone needs about four minutes.
const only = process.env.UI_ONLY?.split(','), part = (name, f) => (!only || only.includes(name) ? f() : null);
await Promise.all([part('handy', () => guard('Handy', phone)), part('cup', () => guard('Cup', cup)), part('menues', async () => { await guard('hochkant', portrait); await guard('Computer', desktop); })]);
if (env.problems.length) { failed = true; console.log('PROBLEME', [...new Set(env.problems)].join('\n')); }
await env.close(); process.exit(failed ? 1 : 0);
