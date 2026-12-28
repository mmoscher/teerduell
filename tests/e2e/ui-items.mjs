/** Garage, gear and crate buttons, damage, wreck and respawn on one phone. Run like ui.mjs. */
import { draw, PIXEL, setup, shot, sleep, state, tap, toScreen, until } from './ui-lib.mjs';

const env = await setup(); let failed = false;
const check = (t, ok, more = '') => { console.log(`${ok ? 'ok ' : 'FEHLER'} ${t} ${more}`); if (!ok) failed = true; };
const guard = async (name, f) => { try { await f(); } catch (e) { failed = true; console.error(`FEHLER ${name}`, e); } };
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('teerduell.garage')));
const me = async (p) => (await state(p)).cars.find((c) => !c.isBot);
const row = (p, name) => p.locator('.g-row', { hasText: name });

const shop = async () => {
  const p = await env.device('Kauf', { w: 667, h: 375, settings: { specId: 'feldhase' } }); await draw(p, false);
  await tap(p, 'Garage'); await toScreen(p, 'garage'); check('Startguthaben', await p.locator('.purse').innerText() === '600', await p.locator('.purse').innerText());
  await row(p, 'Motor').locator('.g-pick').tap(); check('Vorschau zeigt den Gewinn', /\+\d/.test(await p.locator('.g-bars').innerText()));
  await row(p, 'Fahrwerk').locator('.g-buy').tap(); let g = await stored(p); check('Teil gekauft', g.cars.feldhase.parts.chassis === 1 && g.money < 600, `${g.money}`);
  await tap(p, 'Front', true); await row(p, 'Reserverad').locator('.g-buy').tap({ force: true }); check('zu teuer kauft nichts', (await stored(p)).money === g.money, await p.locator('.g-status').innerText()); await shot(p, 'garage-zu-teuer');
  await p.evaluate(() => { const g = JSON.parse(localStorage.getItem('teerduell.garage')); g.money = 5000; localStorage.setItem('teerduell.garage', JSON.stringify(g)); }); await p.reload(); await until(p, () => window.__teerduell?.screen()); await draw(p, false);
  await tap(p, 'Garage'); await tap(p, 'Front', true); await row(p, 'Reserverad').locator('.g-buy').tap(); check('neues Gerät ist gleich montiert', await row(p, 'Reserverad').locator('.g-mount.on').count() === 1);
  await row(p, 'Reserverad').locator('.g-buy').tap(); await row(p, 'Schraubenschleuder').locator('.g-mount').tap(); check('umgesteckt', await row(p, 'Reserverad').locator('.g-mount.on').count() === 0); await row(p, 'Reserverad').locator('.g-mount').tap();
  await tap(p, 'Lack', true); await p.locator('.swatch').nth(3).tap(); const before = await stored(p);
  await p.reload(); await until(p, () => window.__teerduell?.screen()); await draw(p, false); g = await stored(p);
  check('nach dem Neuladen alles da', JSON.stringify(g) === JSON.stringify(before) && g.gear.tyre === 2 && g.cars.feldhase.gear.front === 'tyre' && g.cars.feldhase.color >= 0);
  await tap(p, 'Garage'); await tap(p, 'Front', true); check('Montiert steht noch da', await row(p, 'Reserverad').locator('.g-mount.on').count() === 1);
  await p.locator('.back').tap(); await tap(p, 'Einzelrennen'); await tap(p, 'Weiter zum Auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
  const c = await me(p); check('Gekauftes ist im Rennen', c.ammo.front === 2, JSON.stringify(c.ammo));
};

const apart = async (p, name, own) => {
  // Every pair of buttons and panels in the race must stay apart, on the smallest phone too.
  for (const [w, h] of [[667, 375], [844, 390], [568, 320]]) {
    await p.setViewportSize({ width: w, height: h }); await sleep(250);
    const bad = await p.evaluate((own) => {
      const sel = [...own, '.t-brake', '.t-drift', '.t-nitro', '.t-front', '.t-rear', '.t-special', '.t-item', '.hud-btn.pause', '.hud-btn:not(.pause)', '.hud-dash'], out = [];
      const all = sel.map((s) => [s, document.querySelector(s)?.getBoundingClientRect(), s.startsWith('.t-') && s !== '.t-steer.tilt']);
      for (const [s, r] of all) if (!r?.width) out.push(`fehlt ${s}`); else if (r.right > innerWidth || r.bottom > innerHeight || r.top < 0) out.push(`draußen ${s}`);
      for (const [i, [a, r, ra]] of all.entries()) for (const [b, q, rb] of all.slice(i + 1)) {
        if (!r?.width || !q?.width) continue;
        const near = ra && rb ? Math.hypot(r.x + r.width / 2 - q.x - q.width / 2, r.y + r.height / 2 - q.y - q.height / 2) < (r.width + q.width) / 2 : r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom;
        if (near) out.push(`${a} auf ${b}`);
      }
      return out;
    }, own);
    check(`Tasten frei bei ${w}x${h}, ${name}`, bad.length === 0, bad.join(', ')); await shot(p, `items-${name}-${w}`);
  }
};

const tilted = async () => {
  for (const autoThrottle of [true, false]) {
    const p = await env.device('Neigen', { w: 667, h: 375, settings: { steering: 'neigen', autoThrottle } }); await draw(p, false);
    // Something has to come from the sensor, or the thumb takes over.
    await p.evaluate(() => setInterval(() => dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 0, gamma: 0 })), 100));
    await tap(p, 'Einzelrennen'); await tap(p, 'Weiter zum Auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
    await apart(p, autoThrottle ? 'neigen' : 'neigen-gas', ['.t-steer.tilt', ...(autoThrottle ? [] : ['.t-gas'])]); await p.close();
  }
};

const fight = async () => {
  const p = await env.device('Kampf', { w: 667, h: 375, ua: PIXEL, settings: { specId: 'morgenrot' } }); await draw(p, false);
  await tap(p, 'Einzelrennen'); await tap(p, 'Weiter zum Auto'); await tap(p, 'Rennen starten'); await toScreen(p, 'race');
  const cdp = await p.ctx.newCDPSession(p), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([id, x, y]) => ({ id, x, y })) });
  const box = (s) => p.locator(s).boundingBox(), mid = async (s) => { const b = await box(s); return [b.x + b.width / 2, b.y + b.height / 2]; };
  await apart(p, 'tasten', ['.t-left', '.t-right']);
  await p.setViewportSize({ width: 667, height: 375 }); await sleep(250);
  const names = await p.locator('.t-fire .g-name').allInnerTexts(); check('Tasten nennen die Waffen', names.join() === 'Schrauben,Teer,Hupe,Item', names.join());
  check('Übersicht vor dem Start', /Schraubenschleuder[\s\S]*Teerklecks[\s\S]*Presslufthupe/.test(await p.locator('.hud-outfit').innerText()));
  const L = await mid('.t-left'), F = await mid('.t-front'), K = await mid('.t-rear'), S = await mid('.t-special'), I = await mid('.t-item');
  await until(p, () => window.__teerduell.state().time > 3.3, null, 40_000);
  // Keep the opponents out of it all the time (they refill at crates, and a jammer blocks our gear), so that only our own actions count.
  await p.evaluate(() => { const calm = () => { for (const c of window.__teerduell.state()?.cars ?? []) if (c.isBot) { c.ammo.front = c.ammo.rear = c.ammo.special = 0; c.item = null; } else c.jammedUntil = 0; }; calm(); setInterval(calm, 8); });
  const a = await me(p); await touch('touchStart', [[1, ...L]]); await sleep(150); await touch('touchStart', [[1, ...L], [2, ...F]]); await until(p, (n) => window.__teerduell.state().cars.find((k) => !k.isBot).ammo.front <= n - 5, a.ammo.front, 6000); const b = await me(p);
  check('Dauerfeuer beim Lenken', b.ammo.front <= a.ammo.front - 3 && b.heading !== a.heading, `${a.ammo.front} -> ${b.ammo.front}`);
  await touch('touchEnd', [[2, ...F]]); await sleep(200); const c = await me(p); await sleep(400); check('Loslassen beendet das Feuer', (await me(p)).ammo.front === c.ammo.front && await p.locator('.t-steer.l').count() === 1);
  await touch('touchStart', [[1, ...L], [3, ...K]]); await touch('touchEnd', [[3, ...K]]); await until(p, (n) => window.__teerduell.state().cars.find((k) => !k.isBot).ammo.rear < n, c.ammo.rear, 3000); check('Heck mit kurzem Tipp', true); check('Abklingring läuft', (await p.locator('.t-rear.cool').count()) === 1);
  await touch('touchStart', [[1, ...L], [4, ...S]]); await touch('touchEnd', []); await until(p, (n) => window.__teerduell.state().cars.find((k) => !k.isBot).ammo.special < n, c.ammo.special, 3000); check('Spezial', true);
  await p.evaluate(() => { window.__teerduell.state().cars.find((k) => !k.isBot).item = 'service'; }); await until(p, () => !document.querySelector('.t-item').matches('.none'), null, 3000); await until(p, () => /Pannendienst/.test(document.querySelector('.hud-find.show')?.textContent ?? ''), null, 3000); check('Karte zeigt den Fund', true); await sleep(200); await shot(p, 'items-kiste');
  await touch('touchStart', [[5, ...I]]); await touch('touchEnd', []); await until(p, () => window.__teerduell.state().cars.find((k) => !k.isBot).item === null, null, 3000); check('Item aus der Kiste', true);
  // Wreck: somebody else had the last hit.
  const was = await p.evaluate(() => { const s = window.__teerduell.state(), c = s.cars.find((k) => !k.isBot), o = s.cars.find((k) => k.isBot); c.shieldUntil = 0; c.lastHitBy = o.id; c.lastHitAt = s.tick; c.damage = 1; return { x: c.x, y: c.y, name: o.name }; });
  await p.locator('.hud-wreck').waitFor({ state: 'visible', timeout: 5000 }); await sleep(400); const text = (await p.locator('.hud-wreck').innerText()).replace(/\s+/g, ' ');
  check('Zerstört von wem', text.includes(was.name), text); await shot(p, 'items-wrack');
  await until(p, () => window.__teerduell.state().cars.find((k) => !k.isBot).destroyedUntil === 0, null, 15_000); const n = await me(p);
  check('zurück an derselben Stelle, repariert', Math.hypot(n.x - was.x, n.y - was.y) < 25 && n.damage < 0.05, `${Math.hypot(n.x - was.x, n.y - was.y).toFixed(1)} m`);
  await sleep(200); check('Meldung ist weg', !(await p.locator('.hud-wreck').isVisible())); await shot(p, 'items-zurueck');
  await sleep(1200); const v = await me(p); check('fährt wieder', Math.hypot(v.vx, v.vy) > 5);
};

const off = async () => {
  const p = await env.device('Ohne', { w: 1280, h: 720, touch: false, settings: { items: false, specId: 'morgenrot' } }); await draw(p, false); const click = (t) => p.locator('button:visible', { hasText: t }).first().click();
  await click('Einzelrennen'); await click('Weiter zum Auto'); await click('Rennen starten'); await toScreen(p, 'race');
  check('ohne Items keine Geräte im Bild', await p.locator('.g-tile:visible').count() === 0); await p.keyboard.press('Escape'); await toScreen(p, 'pause'); await click('Rennen verlassen'); await toScreen(p, 'title');
  await click('Einzelrennen'); await p.locator('[aria-label="Items und Ausrüstung: mehr"]').click(); await click('Weiter zum Auto'); await click('Rennen starten'); await toScreen(p, 'race');
  check('mit Items vier Felder', await p.locator('.g-tile:visible').count() === 4); await until(p, () => window.__teerduell.state().time > 3.2, null, 40_000);
  const a = await me(p); await p.keyboard.down('ArrowUp'); await p.keyboard.down('j'); await sleep(500); await p.keyboard.up('j'); await p.keyboard.press('k'); await p.keyboard.press('l'); await sleep(400); const b = await me(p);
  check('Tasten J K L', b.ammo.front < a.ammo.front && b.ammo.rear < a.ammo.rear && b.ammo.special < a.ammo.special, `${JSON.stringify(a.ammo)} ${JSON.stringify(b.ammo)}`); await shot(p, 'items-desktop');
};
await Promise.all([guard('Garage', shop), guard('Rennen', fight), guard('Neigen', tilted), guard('Computer', off)]);
if (env.problems.length) { failed = true; console.log('PROBLEME', [...new Set(env.problems)].join('\n')); }
await env.close(); process.exit(failed ? 1 : 0);
