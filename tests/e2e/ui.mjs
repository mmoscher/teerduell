/**
 * The real interface on three simulated phones, served like GitHub Pages under /teerduell/spiel/.
 * Run: npx vite build --outDir <dir>/teerduell/spiel && UI_WWW=<dir> node tests/e2e/ui.mjs
 */
import assert from 'node:assert/strict';
import { autopilot, draw, online, PIXEL, screenOf, setup, shot, sleep, state, stopPilot, tap, toScreen, until } from './ui-lib.mjs';

const env = await setup();
let failed = false;
const step = (t) => console.log(`ok  ${t}`), t0 = Date.now(), at = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
try {
  const host = await env.device('Wirt');
  await tap(host, 'Mit Freunden online'); await toScreen(host, 'online'); await shot(host, 'online');
  await tap(host, 'Raum erstellen'); await toScreen(host, 'lobby');
  const { code } = await online(host);
  const ada = await env.device('Ada', { w: 667, h: 375 });
  await tap(ada, 'Mit Freunden online');
  await ada.locator('#code').tap(); await ada.keyboard.type(code.toLowerCase(), { delay: 20 });
  await tap(ada, 'Beitreten'); await toScreen(ada, 'lobby');
  const bob = await env.device('Bob', { ua: PIXEL, extra: `raum=${code}` });
  assert.equal(await screenOf(bob), 'online'); assert.equal(await bob.inputValue('#code'), code);
  await shot(bob, 'link'); await tap(bob, 'Beitreten'); await toScreen(bob, 'lobby');
  const all = [host, ada, bob];
  for (const p of all) await draw(p, false);
  for (const p of all) await until(p, () => window.__teerduell.online().room.players.length === 3);
  step(`${at()} drei Handys im Raum ${code}`);

  await tap(host, 'Strecke wählen'); await toScreen(host, 'track'); await tap(host, 'Hafenrund'); await shot(host, 'lobby-track'); await tap(host, 'Übernehmen'); await toScreen(host, 'lobby');
  for (let i = 0; i < 12 && (await online(host)).room.laps > 1; i++) { await host.locator('[aria-label="Runden: weniger"]').tap(); await sleep(150); }
  for (let i = 0; i < 12 && (await online(host)).room.bots > 1; i++) { await host.locator('[aria-label="Computergegner: weniger"]').tap(); await sleep(150); }
  for (const p of [ada, bob]) { await until(p, () => { const r = window.__teerduell.online().room; return r.laps === 1 && r.bots === 1 && r.trackId === 'hafenrund'; }); await tap(p, 'Bereit', true); }
  await until(host, () => window.__teerduell.online().room.players.every((p) => p.host || p.ready));
  for (const p of all) { const r = (await online(p)).room; assert.ok(r.items && r.tuning, `${p.label}: Items oder Tuning aus`); }
  await sleep(200); await Promise.all(all.map((p) => shot(p, `lobby-${p.label}`)));
  step(`${at()} Einstellungen und Bereit kommen überall an`);

  for (const round of [1, 2]) {
    if (round === 2) { for (const p of [ada, bob]) if (!(await online(p)).room.players.find((q) => q.name === p.label).ready) await tap(p, 'Bereit', true); }
    await tap(host, 'Rennen starten');
    for (const p of all) await toScreen(p, 'race');
    const ids = new Map(); for (const p of all) ids.set(p, (await online(p)).id);
    for (const p of all) await autopilot(env, p, ids.get(p), true);
    for (const p of all) await until(p, () => window.__teerduell.state().time > 5, null, 30_000);
    const s = await Promise.all(all.map(state));
    await Promise.all(all.map((p) => shot(p, `race${round}-${p.label}`)));
    all.forEach((p, i) => {
      const own = s[i].cars.find((c) => c.id === ids.get(p)), atHost = s[0].cars.find((c) => c.id === own.id);
      assert.equal(own.isBot, false); assert.ok(Math.hypot(own.vx, own.vy) > 5, `${p.label} fährt nicht`);
      const gap = Math.hypot(own.x - atHost.x, own.y - atHost.y) - Math.abs(s[i].time - s[0].time) * 60;
      console.log(`    ${p.label} t=${s[i].time.toFixed(2)} v=${Math.hypot(own.vx, own.vy).toFixed(0)} Abweichung zum Gastgeber ${Math.hypot(own.x - atHost.x, own.y - atHost.y).toFixed(1)} m`);
      assert.ok(gap < 25, `${p.label} weicht ${gap} m ab`);
    });
    step(`${at()} Rennen ${round}: alle fahren, Positionen passen`);
    const f = await Promise.all(all.map((p) => p.evaluate(() => window.__frames))); await sleep(4000);
    console.log('    Bilder/s', (await Promise.all(all.map((p) => p.evaluate(() => window.__frames)))).map((n, i) => Math.round((n - f[i]) / 4)).join(' '));
    await Promise.all(all.map((p) => shot(p, `race${round}b-${p.label}`)));
    for (const p of all) { const c = (await state(host)).cars.find((k) => k.id === ids.get(p)); if (c.finishTime === null) assert.ok(c.ammo.front < 60 || c.ammo.rear < 3 || c.ammo.special < 2, `${p.label}: Ausrüstung kommt nicht an ${JSON.stringify(c.ammo)}`); }
    for (const p of all) await toScreen(p, 'results', 100_000);
    await sleep(300);
    const tables = await Promise.all(all.map((p) => p.locator('table.results tbody').innerText()));
    await Promise.all(all.map((p) => shot(p, `results${round}-${p.label}`)));
    assert.equal(tables[1], tables[0]); assert.equal(tables[2], tables[0]);
    assert.ok(!/nicht im Ziel/.test(tables[0]), tables[0]);
    assert.match(await host.locator('table.results thead').innerText(), /Treffer[\s\S]*Wracks/i); for (const p of all) assert.match(await p.locator('.reward').innerText(), /\+[\d.]+/);
    step(`${at()} Rennen ${round}: gleiches Ergebnis überall\n${tables[0].replace(/\s*\n\s*|\t/g, ' ')}`);
    for (const p of all) { await stopPilot(p); await tap(p, 'Zurück zur Lobby'); await toScreen(p, 'lobby'); }
  }
  await shot(ada, 'lobby-nachher');
} catch (e) { failed = true; console.error(e); }
if (env.problems.length) { failed = true; console.log('PROBLEME', [...new Set(env.problems)].join('\n')); } else step('keine Fehler, keine fremden Anfragen');
await env.close();
process.exit(failed ? 1 : 0);
