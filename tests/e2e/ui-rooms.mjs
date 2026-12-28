/** Rooms when something goes wrong: wrong code, full room, reload, drop-out, host gone. Run like ui.mjs. */
import { autopilot, draw, online, PIXEL, screenOf, setup, shot, sleep, state, tap, toScreen, until } from './ui-lib.mjs';
const env = await setup(); let failed = false;
const check = (t, ok, more = '') => { console.log(`${ok ? 'ok ' : 'FEHLER'} ${t} ${more}`); if (!ok) failed = true; };
const status = async (p) => (await p.locator('.status').last().innerText()).trim();
const error = async (p) => { await p.locator('.status.error').waitFor({ timeout: 120_000 }); return status(p); };
try {
  const host = await env.device('Wirt'); await draw(host, false);
  await tap(host, 'Mit Freunden online'); await tap(host, 'Raum erstellen'); await toScreen(host, 'lobby'); const { code } = await online(host);
  const ada = await env.device('Ada', { extra: `raum=${code}` }), bob = await env.device('Bob', { ua: PIXEL }); await draw(ada, false); await draw(bob, false);
  await tap(ada, 'Beitreten'); await toScreen(ada, 'lobby');
  await tap(bob, 'Mit Freunden online'); await tap(bob, 'Beitreten'); check('leerer Code', /5 Zeichen/.test(await error(bob)), await status(bob));
  await bob.fill('#code', code === 'AAAAA' ? 'BBBBB' : 'AAAAA'); await tap(bob, 'Beitreten'); const e1 = await error(bob); check('falscher Code', e1.length > 10, e1); await shot(bob, 'falscher-code');
  await bob.fill('#code', code); await tap(bob, 'Beitreten'); await toScreen(bob, 'lobby'); check('danach klappt der richtige Code', true);

  // Fill the room with the plain network client of further tabs
  const extra = []; for (let i = 0; i < 5; i++) { const p = await env.device(`Gast${i}`, { w: 320, h: 200, extra: `raum=${code}` }); await draw(p, false); await tap(p, 'Beitreten'); await toScreen(p, 'lobby'); extra.push(p); }
  const late = await env.device('Neunter', { extra: `raum=${code}` }); await draw(late, false); await tap(late, 'Beitreten'); const e2 = await error(late); check('voller Raum', /voll/.test(e2), e2);
  check('Lobby mit 8', (await online(host)).room.players.length === 8); await shot(host, 'lobby-acht');
  for (const p of extra) { await p.locator('.back').tap(); await toScreen(p, 'title'); await p.ctx.close(); }
  await until(host, () => window.__teerduell.online().room.players.length === 3); check('Verlassen kommt an', true);

  await tap(host, 'Strecke wählen'); await tap(host, 'Hafenrund'); await tap(host, 'Übernehmen'); await toScreen(host, 'lobby');
  while ((await online(host)).room.laps > 2) { await host.locator('[aria-label="Runden: weniger"]').tap(); await sleep(150); }
  await tap(host, 'Rennen starten'); for (const p of [host, ada, bob]) await toScreen(p, 'race');
  for (const p of [host, ada]) await autopilot(env, p, (await online(p)).id);
  await until(host, () => window.__teerduell.state().time > 4);
  await tap(late, 'Beitreten'); const e3 = await error(late); check('laufendes Rennen', /Rennen/.test(e3), e3);
  const id = (await online(bob)).id; await bob.reload(); await until(bob, () => window.__teerduell?.screen()); await draw(bob, false);
  if (await screenOf(bob) === 'title') await tap(bob, 'Mit Freunden online');
  await shot(bob, 'nach-reload'); await tap(bob, `Zurück in Raum ${code}`); await toScreen(bob, 'race');
  check('nach dem Neuladen im selben Auto', (await online(bob)).id === id); await autopilot(env, bob, id);
  await sleep(2500); const me = (await state(host)).cars.find((c) => c.id === id); check('fährt wieder selbst', !me.isBot);
  // Guest leaves on purpose through the pause menu
  await ada.locator('.hud-btn.pause').tap(); await toScreen(ada, 'pause'); await shot(ada, 'pause-online'); await tap(ada, 'Raum verlassen'); await toScreen(ada, 'title'); check('Gast verlässt das Rennen', true);
  for (const p of [host, bob]) await toScreen(p, 'results', 100_000);
  const t = await Promise.all([host, bob].map((p) => p.locator('table.results tbody').innerText())); check('Rennen endet trotzdem gleich', t[0] === t[1], t.map((x) => x.replace(/\s+/g, ' ')).join('\n    Gast: ')); await shot(host, 'results-weg');
  await tap(host, 'Zurück zur Lobby'); await tap(bob, 'Zurück zur Lobby');
  await tap(host, 'Rennen starten'); await toScreen(bob, 'race'); await until(bob, () => window.__teerduell.state().time > 1);
  const t0 = Date.now(); await host.ctx.close();
  await until(bob, () => window.__teerduell.screen() !== 'race', null, 40_000); await sleep(200);
  console.log(`    Gastgeber weg: nach ${((Date.now() - t0) / 1000).toFixed(1)} s ${await screenOf(bob)}: ${(await bob.innerText('.layer')).replace(/\s+/g, ' ').slice(0, 200)}`); await shot(bob, 'host-weg');
  const e4 = await Promise.race([error(bob), sleep(120_000).then(() => 'nichts')]); check('klare Meldung nach dem Ende', /Der Gastgeber ist nicht mehr da/.test(e4), `${((Date.now() - t0) / 1000).toFixed(0)} s: ${await screenOf(bob)}: ${e4}`); await shot(bob, 'host-weg-ende');
  await bob.locator('.back').tap(); await toScreen(bob, 'title'); check('zurück zum Hauptmenü', true);

  // Host closes the room properly
  await tap(bob, 'Mit Freunden online'); await tap(bob, 'Raum erstellen'); await toScreen(bob, 'lobby'); const c2 = (await online(bob)).code;
  await late.fill('#code', c2); await tap(late, 'Beitreten'); await toScreen(late, 'lobby');
  await bob.locator('.back').tap(); await toScreen(bob, 'confirm'); await shot(bob, 'schliessen'); await tap(bob, 'Raum schließen'); await toScreen(bob, 'title');
  await toScreen(late, 'online'); check('Raum geschlossen', true, await error(late)); await shot(late, 'geschlossen');
} catch (e) { failed = true; console.error(e); }
const seen = [...new Set(env.problems)]; if (seen.length) console.log('PROBLEME', seen.join('\n'));
await env.close(); process.exit(failed ? 1 : 0);
