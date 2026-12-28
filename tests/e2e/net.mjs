/**
 * Real WebRTC between three Chromium contexts, introduced by a local PeerJS broker.
 * Run: node tests/e2e/net.mjs   (needs Playwright, locally or globally installed)
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PeerServer } from 'peer';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(`${execSync('npm root -g').toString().trim()}/playwright`); }

const root = new URL('../..', import.meta.url).pathname;
const closing = [];
let failed = false;
try {
  const broker = await new Promise((resolve) => {
    const app = PeerServer({ port: 0, host: '127.0.0.1', path: '/teer' }, (server) => resolve(server));
    void app;
  });
  closing.push(() => broker.close());
  const vite = await createServer({ root, server: { port: 0, host: '127.0.0.1' }, logLevel: 'error', optimizeDeps: { include: ['peerjs'] } });
  await vite.listen();
  closing.push(() => vite.close());
  const browser = await playwright.chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  closing.push(() => browser.close());

  const page = async (query = `broker=http://127.0.0.1:${broker.address().port}/teer&ice=none`) => {
    const p = await (await browser.newContext()).newPage();
    p.on('pageerror', (e) => { console.error('pageerror', e); failed = true; });
    await p.goto(`http://127.0.0.1:${vite.httpServer.address().port}/tests/e2e/net-harness.html?${query}`);
    await p.waitForFunction(() => 'net' in window);
    return p;
  };
  const enter = (p, code, name) => p.evaluate(([c, n]) => window.net.enter(c, n), [code, name]);
  const status = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.net.status())));
  const logs = (p) => p.evaluate(() => [...window.net.log]);
  const until = (p, f, arg, timeout = 15_000) => p.waitForFunction(f, arg, { timeout, polling: 50 });
  const step = (text) => console.log(`ok  ${text}`);

  const [host, ada, bob] = await Promise.all([page(), page(), page()]);
  const code = await enter(host, null, 'Wirt');
  assert.match(code, /^[A-HJKMNP-Z2-9]{5}$/);
  assert.equal(await enter(ada, code.toLowerCase(), 'Ada'), code);
  assert.equal(await enter(bob, code, 'Bob'), code);
  await until(host, () => window.net.status().room.players.length === 3);
  step('drei Geräte in einem Raum');

  assert.equal(await enter(await page(), code === 'AAAAA' ? 'BBBBB' : 'AAAAA', 'X'), 'error:no-room');
  assert.equal(await enter(await page('broker=http://127.0.0.1:9/teer&ice=none'), code, 'X'), 'error:broker-unreachable');
  step('falscher Code und fehlende Vermittlung werden erkannt');

  await host.evaluate(() => window.net.start({ trackId: 'hafenrund', laps: 1, bots: 2 }));
  for (const p of [host, ada, bob]) await until(p, () => window.net.status().view?.time > 4);
  const [h, a] = await Promise.all([status(host), status(ada)]);
  const inHost = h.view.cars.find((c) => c.id === a.id), own = a.view.cars.find((c) => c.id === a.id);
  assert.ok(!inHost.isBot, 'Ada fährt selbst');
  assert.ok(Math.hypot(inHost.x - own.x, inHost.y - own.y) < 25);
  assert.ok(Math.hypot(own.vx, own.vy) > 8);
  assert.ok(a.correction < 2, `Korrektur ${a.correction} m`);
  assert.equal(await enter(await page(), code, 'Spät'), 'error:racing');
  step(`Rennen läuft auf allen Geräten, Korrektur ${a.correction.toFixed(3)} m, RTT ${a.rtt.toFixed(1)} ms`);

  await host.evaluate(() => window.net.hide(true));
  await until(ada, () => window.net.log.includes('pause'));
  await host.evaluate(() => window.net.hide(false));
  await until(ada, () => window.net.log.includes('resume'));
  step('Pause bei verdecktem Gastgeber');

  await bob.reload();
  await bob.waitForFunction(() => 'net' in window);
  const before = h.room.players.find((p) => p.name === 'Bob').id;
  assert.equal(await enter(bob, code, 'Bob'), code);
  await until(bob, () => window.net.status().view?.time > 0);
  assert.equal((await status(bob)).id, before);
  step('Wiedereinstieg nach dem Neuladen');

  for (const p of [host, ada, bob]) await until(p, () => window.net.log.includes('raceEnd'), null, 90_000);
  const places = await Promise.all([host, ada, bob].map(async (p) => JSON.stringify((await status(p)).view.cars.map((c) => [c.id, c.place, c.finishTime, c.lapTimes, c.hits, c.wrecks, c.loadout]))));
  assert.equal(new Set(places).size, 1);
  assert.ok(places[0].includes('"engine":4'), 'Ausrüstung ist angekommen');
  step('Rennen beendet, gleiche Platzierung überall');

  await bob.evaluate(() => window.net.leave());
  await until(host, () => window.net.status().room.players.length === 2);
  await host.close({ runBeforeUnload: false });
  await until(ada, () => window.net.log.some((l) => l.startsWith('close:')), null, 40_000);
  step(`Gastgeber weg: ${(await logs(ada)).at(-1)}`);
  await until(ada, () => new Promise((r) => { setTimeout(() => r(true), 1000); }));
  assert.equal(await enter(ada, code, 'Ada'), 'error:host-gone');
  step('Wiedereinstieg ohne Gastgeber wird als solcher gemeldet');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  for (const f of closing.reverse()) await Promise.race([Promise.resolve(f()).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
}
process.exit(failed ? 1 : 0);
