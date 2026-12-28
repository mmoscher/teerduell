/** Minimal page for tests/e2e/net.mjs: the real network code without the user interface. */
import { NetClient, NetError, NetRace } from '../../src/client/net/client';
import { CARS, defaultLoadout } from '../../src/shared/content';
import { botInput } from '../../src/shared/sim/race';
import { NO_INPUT } from '../../src/shared/types';

let client: NetClient | null = null;
let race: NetRace | null = null;
const log: string[] = [];

async function enter(code: string | null, name: string): Promise<string> {
  const profile = { name, specId: CARS[1]!.id, color: 0xff8800, loadout: { ...defaultLoadout(), parts: { engine: 4, tyres: 3, chassis: 2, body: 1, nitro: 0 } } };
  try { client = code ? await NetClient.join(code, profile) : await NetClient.host(profile); } catch (e) {
    return `error:${e instanceof NetError ? e.kind : String(e)}`;
  }
  client.on('raceStart', (m) => { race?.dispose(); race = new NetRace(client!, m.setup); log.push('raceStart'); });
  client.on('raceEnd', () => log.push('raceEnd'));
  client.on('pause', (m) => log.push(m.paused ? 'pause' : 'resume'));
  client.on('close', (m) => log.push(`close:${m.reason}`));
  return client.code;
}
let last = performance.now();
setInterval(() => {
  const now = performance.now(), dt = (now - last) / 1000;
  last = now;
  if (!race || !client) return;
  const own = race.view.cars.find((c) => c.id === client!.id);
  race.update(dt, own && race.view.time > 0 ? botInput(race.view, own) : NO_INPUT);
}, 16);

const api = {
  enter, log,
  start: (settings: object) => { client!.send({ t: 'settings', ...settings }); client!.send({ t: 'start' }); },
  leave: () => client!.disconnect(),
  status: () => ({ id: client?.id, rtt: client?.rtt, room: client?.room, connected: client?.connected, correction: race?.lastCorrection, view: race?.view }),
  hide: (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  },
};
export type HarnessApi = typeof api;
Object.assign(window, { net: api });
