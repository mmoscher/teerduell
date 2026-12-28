import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetClient, netConfigFromUrl, NetError, NetRace } from '../src/client/net/client';
import { localLink, type Link } from '../src/client/net/link';
import { CARS } from '../src/shared/content';
import { packInputs, packState, quantiseInput, unpackInputs, unpackState } from '../src/shared/room/codec';
import { cleanCode, cleanText, makeCode, parseClientMsg, parseServerMsg } from '../src/shared/room/protocol';
import { Room } from '../src/shared/room/room';
import { botInput, createRace, stepRace } from '../src/shared/sim/race';
import { registerTrack } from '../src/shared/sim/track';
import { MAX_CARS, NO_INPUT, type CarInput, type ItemKind, type Loadout, type RaceSetup, type RaceState, type ServerMsg } from '../src/shared/types';

registerTrack({
  id: 'short', name: 'Kurz', theme: 'city', cup: 'test', difficulty: 1, laps: 1, width: 16, hazards: [],
  points: Array.from({ length: 24 }, (_, i) => ({ x: 90 * Math.cos(i / 12 * Math.PI), y: 60 * Math.sin(i / 12 * Math.PI) })),
});

interface Conditions { latency: number; jitter: number; loss: number }
const GOOD: Conditions = { latency: 0, jitter: 0, loss: 0 };
const PHONE: Conditions = { latency: 60, jitter: 25, loss: 0.08 };

let seed = 1;
const random = (): number => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32; };

function newRoom(options: Partial<ConstructorParameters<typeof Room>[0]> = {}): Room {
  const room = new Room({ code: 'ABCDE', now: () => performance.now(), random, trackId: 'short', laps: 1, bots: 0, log: (l) => { throw new Error(l); }, ...options });
  timers.push(setInterval(() => room.update(), 8));
  return room;
}
/** In-memory connection with latency, jitter, loss and overtaking for lossy frames; ordered otherwise. */
function wire(room: Room, c: Conditions = GOOD): Link & { cut(): void; bytes: number } {
  let open = true;
  const order = [0, 0];
  const carry = (way: 0 | 1, lossy: boolean, f: () => void): void => {
    if (lossy && random() < c.loss) return;
    let at = performance.now() + c.latency + random() * c.jitter;
    if (!lossy) at = order[way] = Math.max(at, order[way]!);
    setTimeout(f, at - performance.now());
  };
  const link = {
    bytes: 0,
    send: (data: string | Uint8Array, lossy: boolean) => { if (open) carry(0, lossy, () => { if (open) room.receive(member, data); }); },
    close: () => { if (open) { carry(0, false, () => room.drop(member)); open = false; } },
    /** connection dies without a word */
    cut: () => { open = false; room.drop(member); link.onClose('connection-lost'); },
    onData: (_: unknown) => {}, onClose: (_: string) => {},
  };
  const member = room.connect({
    send: (data, lossy) => { link.bytes = Math.max(link.bytes, data.length); carry(1, lossy, () => { if (open) link.onData(data); }); },
    close: () => carry(1, false, () => { if (open) { open = false; link.onClose('host-left'); } }),
  });
  return link;
}
const kit: Loadout = {
  parts: { engine: 2, tyres: 1, chassis: 0, body: 3, nitro: 4 },
  gear: { front: { kind: 'tyre', level: 3 }, rear: { kind: 'plate', level: 2 }, special: { kind: 'rope', level: 1 } },
};
const profile = (name: string, loadout?: Loadout) => ({ name, specId: CARS[2]!.id, color: 0x123456, ...(loadout ? { loadout } : {}) });
const enter = (link: Link, name: string, token?: string, loadout?: Loadout) =>
  settle(NetClient.attach(link, profile(name, loadout), { code: 'ABCDE', isHost: false, ...(token ? { token } : {}) }));
const host = (room: Room) => settle(NetClient.attach(localLink(room), profile('Wirt'), { code: 'ABCDE', isHost: true }));
async function settle<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  await vi.advanceTimersByTimeAsync(400);
  return Promise.race([p, new Promise<T>((_, no) => { setTimeout(() => no(new Error('still pending')), 0); vi.advanceTimersByTime(1); })]);
}

/** Drives like a bot, but through the network. */
class Pilot {
  race: NetRace | null = null;
  setup: RaceSetup | null = null;
  ends = 0;
  corrections: number[] = [];
  constructor(readonly client: NetClient) {
    client.on('raceStart', (m) => { this.race?.dispose(); this.setup = m.setup; this.race = new NetRace(client, m.setup); });
    client.on('raceEnd', () => { this.ends++; });
    client.on('snap', () => { if (this.race && this.race.view.time > 0.5) this.corrections.push(this.race.lastCorrection); });
  }
  get own() { return this.race!.view.cars.find((c) => c.id === this.client.id)!; }
  frame(dt: number): void {
    if (!this.race) return;
    const input: CarInput = this.race.view.time > 0 ? botInput(this.race.view, this.own) : NO_INPUT;
    this.race.update(dt, input);
  }
}
async function frames(pilots: Pilot[], seconds: number, until: () => boolean = () => false): Promise<void> {
  for (let i = 0; i < seconds * 50 && !until(); i++) {
    await vi.advanceTimersByTimeAsync(20);
    for (const p of pilots) p.frame(0.02);
  }
}

let timers: ReturnType<typeof setInterval>[] = [];
beforeEach(() => { vi.useFakeTimers(); seed = 1; timers = []; });
afterEach(() => { timers.forEach(clearInterval); vi.useRealTimers(); });

describe('protocol', () => {
  it('cleans names, texts and codes', () => {
    expect(cleanText('  a\u0000\u202Eb \n c​ ', 10)).toBe('a b c');
    expect(cleanText('😀'.repeat(50), 5)).toBe('😀'.repeat(5));
    expect(cleanCode(' ab-cde ')).toBe('ABCDE');
    expect(cleanCode('AB0DE')).toBeNull();
    expect(cleanCode(makeCode(random))).not.toBeNull();
    expect(parseClientMsg('{"t":"settings","laps":1e9,"bots":-4}')).toEqual({ t: 'settings', laps: 10, bots: 0 });
    expect(parseClientMsg('{"t":"settings","trackId":"../x"}')).toBeNull();
    expect(parseServerMsg('{"t":"raceStart","race":1,"setup":{"trackId":"nope","laps":1,"seed":1,"drivers":[]}}')).toBeNull();
  });

  it('packs inputs and states within the byte budget', () => {
    const input = quantiseInput({ throttle: 0.7, brake: 0.2, steer: -0.33, handbrake: true, nitro: false, item: true, front: false, rear: true, special: false });
    expect(quantiseInput(input)).toEqual(input);
    expect(unpackInputs(packInputs(3, 9, [NO_INPUT, input]))).toEqual({ race: 3, inputs: [{ seq: 8, input: NO_INPUT }, { seq: 9, input }] });

    const setup: RaceSetup = { trackId: 'short', laps: 3, seed: 5, drivers: CARS.map((c, i) => ({ id: i + 1, name: 'x', specId: c.id, color: 0, isBot: true })) };
    const s = createRace(setup);
    for (let i = 0; i < 2500; i++) stepRace(s, new Map());
    const data = packState(200, s);
    expect(data.length).toBeLessThan(1000);
    const back = unpackState(data, 200, setup)!.state;
    expect(back.tick).toBe(s.tick);
    s.cars.forEach((c, i) => {
      const d = back.cars[i]!;
      for (const k of ['x', 'y', 'h', 'heading', 'vx', 'vy', 'nitro', 'damage', 'progress', 'steer', 'yaw', 'lapStart'] as const) expect(d[k]).toBeCloseTo(c[k], 2);
      expect([d.lap, d.checkpoint, d.place, d.surface, d.drifting, d.lapTimes.length]).toEqual([c.lap, c.checkpoint, c.place, c.surface, c.drifting, c.lapTimes.length]);
      expect(d.finishTime === null).toBe(c.finishTime === null);
    });
    expect(unpackState(data, 201, setup)).toBeNull();
    for (let n = 0; n < data.length; n++) expect(unpackState(data.slice(0, n), 200, setup)).toBeNull();
  });

  it('reads broker settings from the address', () => {
    expect(netConfigFromUrl('?broker=http://127.0.0.1:9000/teer&ice=none')).toEqual({ host: '127.0.0.1', port: 9000, secure: false, path: '/teer', iceServers: [] });
    expect(netConfigFromUrl('?broker=javascript:alert(1)')).toEqual({});
  });
});

vi.mock('../src/client/net/peer', () => ({ openGuest: vi.fn() }));
describe('rejoining', () => {
  it('reports a vanished host as such, a wrong code as before', async () => {
    const { openGuest } = await import('../src/client/net/peer');
    const room = newRoom(), w = wire(room);
    await host(room);
    vi.mocked(openGuest).mockResolvedValueOnce(w).mockRejectedValue(new NetError('no-room'));
    const kind = (code: string) => NetClient.join(code, profile('Ada')).then(() => 'ok', (e: NetError) => e.kind);
    const joining = NetClient.join('ABCDE', profile('Ada'));
    await vi.advanceTimersByTimeAsync(400);
    const client = await joining;
    w.cut();
    expect(await kind('FGHJK')).toBe('no-room');
    expect(await kind('abcde')).toBe('host-gone');
    expect(client.connected).toBe(false);
    expect(await kind('ABCDE')).toBe('no-room');
  });
});

describe('room', () => {
  it('three players drive a whole race over bad connections, then a second one', async () => {
    const room = newRoom({ bots: 2 });
    const wires = [wire(room, PHONE), wire(room, PHONE)];
    const h = await host(room), a = await enter(wires[0]!, 'Ada'), b = await enter(wires[1]!, 'Bob');
    expect(new Set([h.id, a.id, b.id]).size).toBe(3);
    const pilots = [h, a, b].map((c) => new Pilot(c));
    h.send({ t: 'start' });
    await frames(pilots, 6);
    expect(h.room!.racing).toBe(true);
    // The predicted car is ahead of the host, but only by the travel time.
    for (const p of pilots.slice(1)) {
      const truth = room.current!.cars.find((c) => c.id === p.client.id)!;
      expect(Math.hypot(truth.x - p.own.x, truth.y - p.own.y)).toBeLessThan(Math.hypot(truth.vx, truth.vy) * 0.25 + 1);
    }
    await frames(pilots, 120, () => pilots.every((p) => p.ends === 1));
    expect(pilots.map((p) => p.ends)).toEqual([1, 1, 1]);
    for (const p of pilots) {
      expect(p.race!.view.phase).toBe('finished');
      expect(p.own.finishTime).not.toBeNull();
    }
    expect(pilots[1]!.race!.view.cars.map((c) => [c.id, c.place])).toEqual(pilots[2]!.race!.view.cars.map((c) => [c.id, c.place]));
    for (const w of wires) expect(w.bytes).toBeLessThan(1400);
    expect(a.rtt).toBeGreaterThan(100);
    expect(a.room!.racing).toBe(false);

    h.send({ t: 'start' });
    await frames(pilots, 8);
    expect(pilots[1]!.race!.view.time).toBeGreaterThan(3);
    expect(Math.hypot(pilots[1]!.own.vx, pilots[1]!.own.vy)).toBeGreaterThan(10);
  });

  it('items: same loadouts, wrecks and final table on three devices', async () => {
    const room = newRoom({ bots: 3, laps: 2 });
    const wires = [wire(room, PHONE), wire(room, PHONE)];
    const h = await host(room), a = await enter(wires[0]!, 'Ada', undefined, kit), b = await enter(wires[1]!, 'Bob');
    a.send({ t: 'profile', loadout: { ...kit, gear: { ...kit.gear, rear: { kind: 'bolts', level: 77 } } } }); // nonsense
    b.send({ t: 'profile', loadout: kit });
    h.send({ t: 'settings', items: true, tuning: true });
    const pilots = [h, a, b].map((c) => new Pilot(c));
    await frames(pilots, 1);
    expect(b.room).toMatchObject({ items: true, tuning: true });
    h.send({ t: 'start' });
    await frames(pilots, 7);
    const cars = (s: RaceState): unknown => s.cars.map((c) => [c.id, c.loadout]);
    for (const p of pilots) expect(cars(p.race!.view)).toEqual(cars(room.current!));
    const ada = room.current!.cars.find((c) => c.id === a.id)!;
    expect(ada.loadout).toEqual({ ...kit, gear: { ...kit.gear, rear: null } });

    // Ada is wrecked: she sees it, stands still, and drives on from there.
    Object.assign(ada, { damage: 1, lastHitBy: b.id, lastHitAt: room.current!.tick, protectedUntil: 0 });
    const kinds = pilots.map(() => new Set<string>()), held = pilots[1]!;
    let still = 0, place: { x: number; y: number } | null = null, jumps = 0, before = { x: held.own.x, y: held.own.y };
    for (let i = 0; i < 200; i++) {
      await frames(pilots, 0.02);
      pilots.forEach((p, k) => p.race!.view.events.forEach((e) => { if ((e.kind === 'destroyed' || e.kind === 'respawn') && e.car === a.id) kinds[k]!.add(`${e.kind}${e.target}`); }));
      const own = held.own;
      if (own.destroyedUntil) { place ??= { x: own.x, y: own.y }; still++; expect(Math.hypot(own.x - place.x, own.y - place.y)).toBeLessThan(0.1); }
      else if (place && still === 0) jumps++;
      if (own.destroyedUntil && Math.hypot(own.x - before.x, own.y - before.y) > 0.1 && still > 1) jumps++;
      before = { x: own.x, y: own.y };
    }
    for (const k of kinds) expect([...k].sort()).toEqual([`destroyed${b.id}`, 'respawnnull']);
    expect(still).toBeGreaterThan(80);
    expect(still).toBeLessThan(120);
    expect(jumps).toBe(0);
    expect(held.own.destroyedUntil).toBe(0);
    expect(Math.hypot(held.own.vx, held.own.vy)).toBeGreaterThan(5);

    let entities = 0;
    await frames(pilots, 150, () => { entities = Math.max(entities, held.race!.view.entities.length); return pilots.every((p) => p.ends === 1); });
    expect(entities).toBeGreaterThan(0);
    const table = (p: Pilot): unknown => p.race!.view.cars.map((c) => [c.id, c.place, c.lap, c.finishTime, c.lapTimes, c.hits, c.wrecks]);
    const final = table(pilots[0]!);
    expect(room.current!.cars.find((c) => c.id === b.id)!.wrecks).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) { for (const p of pilots) expect(table(p)).toEqual(final); await frames(pilots, 0.5); }
    for (const w of wires) expect(w.bytes).toBeLessThan(1400);
  });

  it('a button pressed for one frame reaches the host in spite of losses', async () => {
    const room = newRoom({ laps: 9 });
    const h = new Pilot(await host(room)), a = new Pilot(await enter(wire(room, { latency: 90, jitter: 40, loss: 0.15 }), 'Ada'));
    h.client.send({ t: 'start' });
    await frames([h, a], 8);
    const car = room.current!.cars.find((c) => c.id === a.client.id)!;
    let used = 0;
    for (let i = 0; i < 12; i++) {
      car.item = 'tar' satisfies ItemKind;
      const before = room.current!.entities.filter((e) => e.owner === car.id).length; // a new crate item would hide the use
      a.race!.update(0.02, { ...NO_INPUT, throttle: 0.5, item: true });
      for (let k = 0; k < 40; k++) { await vi.advanceTimersByTimeAsync(20); h.frame(0.02); a.race!.update(0.02, { ...NO_INPUT, throttle: 0.5 }); }
      if (room.current!.entities.filter((e) => e.owner === car.id).length > before) used++;
    }
    expect(used).toBe(12);
  });

  it('without items or tuning everybody drives the same', async () => {
    const room = newRoom();
    const h = await host(room), a = new Pilot(await enter(wire(room), 'Ada', undefined, kit));
    h.send({ t: 'settings', items: false, tuning: false });
    h.send({ t: 'start' });
    await frames([a], 5);
    expect(a.setup).toMatchObject({ items: false, tuning: false });
    expect(a.own.loadout).toEqual({ parts: { engine: 0, tyres: 0, chassis: 0, body: 0, nitro: 0 }, gear: { front: null, rear: null, special: null } });
    expect(a.race!.view.boxes).toHaveLength(0);
  });

  it('prediction converges under latency and loss', async () => {
    const room = newRoom();
    await host(room);
    const a = new Pilot(await enter(wire(room, { latency: 100, jitter: 30, loss: 0.1 }), 'Ada'));
    room.receive((room as unknown as { members: never[] }).members[0]!, '{"t":"start"}');
    await frames([a], 12);
    const sorted = [...a.corrections].sort((x, y) => x - y);
    expect(sorted.length).toBeGreaterThan(100);
    expect(sorted[Math.floor(sorted.length * 0.5)]).toBeLessThan(0.1);
    expect(sorted[Math.floor(sorted.length * 0.95)]).toBeLessThan(1);
  });

  it('checks version, capacity, running races and host rights', async () => {
    const room = newRoom();
    const h = await host(room);
    const kind = (p: Promise<unknown>) => p.then(() => 'ok', (e: NetError) => e.kind);
    const old = wire(room), answers: string[] = [];
    old.onData = (d) => answers.push(String(d));
    old.send('{"t":"hello","v":99,"name":"alt"}', false);
    await vi.advanceTimersByTimeAsync(50);
    expect(answers.join()).toContain('"version"');

    const guests: NetClient[] = [];
    for (let i = 1; i < MAX_CARS; i++) guests.push(await enter(wire(room), `G${i}`));
    expect(await kind(enter(wire(room), 'zu viel'))).toBe('full');
    const errors: ServerMsg[] = [];
    guests[0]!.on('error', (m) => errors.push(m));
    guests[0]!.send({ t: 'start' });
    await vi.advanceTimersByTimeAsync(50);
    expect(errors).toMatchObject([{ code: 'not-host' }]);

    guests[6]!.disconnect();
    await vi.advanceTimersByTimeAsync(50);
    expect(h.room!.players).toHaveLength(7);
    h.send({ t: 'start' });
    await vi.advanceTimersByTimeAsync(50);
    expect(await kind(enter(wire(room), 'zu spät'))).toBe('racing');
    expect(await kind(settle(NetClient.attach({ send() {}, close() {}, onData() {}, onClose() {} }, profile('x'), { code: 'ABCDE', isHost: false, timeoutMs: 100 })))).toBe('timeout');
  });

  it('gives a dropped car to a bot and back to the same token', async () => {
    const room = newRoom();
    const h = new Pilot(await host(room)), first = wire(room, PHONE), token = 'a'.repeat(32);
    const a = new Pilot(await enter(first, 'Ada', token));
    const closes: string[] = [];
    a.client.on('close', (e) => closes.push(e.reason));
    h.client.send({ t: 'start' });
    await frames([h, a], 6);
    first.cut();
    expect(closes).toEqual(['connection-lost']);
    const car = room.current!.cars.find((c) => c.id === a.client.id)!;
    const before = car.progress + car.lap;
    await frames([h], 3);
    expect(car.isBot).toBe(true);
    expect(car.progress + car.lap).toBeGreaterThan(before);

    await expect(enter(wire(room), 'Dieb', 'b'.repeat(32))).rejects.toMatchObject({ kind: 'racing' });
    const back = new Pilot(await enter(wire(room, PHONE), 'Ada', token));
    expect(back.client.id).toBe(a.client.id);
    await frames([h, back], 2);
    expect(back.race).not.toBeNull();
    expect(car.isBot).toBe(false);
    await frames([h, back], 90, () => back.ends > 0);
    expect(back.ends).toBe(1);
    expect(back.own.finishTime).not.toBeNull();
  });

  it('a silent phone is driven by a bot, then dropped', async () => {
    const room = newRoom({ laps: 10 });
    const h = new Pilot(await host(room)), w = wire(room), a = new Pilot(await enter(w, 'Ada'));
    h.client.send({ t: 'start' });
    await frames([h, a], 5);
    w.send = () => {}; // frozen page
    await frames([h], 4);
    expect(room.current!.cars.find((c) => c.id === a.client.id)!.isBot).toBe(true);
    await frames([h], 30);
    expect(h.client.room!.players).toHaveLength(1);
  });

  it('pauses for everybody while the host is hidden and ends when the host leaves', async () => {
    const room = newRoom();
    const h = new Pilot(await host(room)), a = new Pilot(await enter(wire(room, PHONE), 'Ada'));
    const seen: boolean[] = [], closes: string[] = [];
    a.client.on('pause', (m) => seen.push(m.paused));
    a.client.on('close', (e) => closes.push(e.reason));
    h.client.send({ t: 'start' });
    await frames([h, a], 5);
    room.pause(true);
    await frames([h, a], 0.5);
    const tick = room.current!.tick, time = a.race!.view.time;
    await frames([h, a], 20);
    expect(room.current!.tick).toBe(tick);
    expect(a.race!.view.time).toBe(time);
    room.pause(false);
    await frames([h, a], 2);
    expect(seen).toEqual([true, false]);
    expect(room.current!.tick).toBeGreaterThan(tick + 100);
    h.client.disconnect();
    await frames([a], 1);
    expect(closes).toEqual(['host-left']);
  });

  it('catches up only a little after a hiccup', async () => {
    let now = 0;
    const room = new Room({ code: 'ABCDE', now: () => now, random, trackId: 'short', bots: 1 });
    const m = room.connect({ send() {}, close() {} }, true);
    room.receive(m, '{"t":"hello","v":2,"name":"Wirt"}');
    room.receive(m, '{"t":"start"}');
    now += 60_000;
    room.update();
    expect(room.current!.tick).toBe(20);
  });

  it('survives garbage from guests and hosts', async () => {
    const room = newRoom();
    const h = await host(room), ok = new Pilot(await enter(wire(room), 'Ada'));
    const words = ['hello', 'leave', 'profile', 'settings', 'ready', 'start', 'chat', 'input', 'ping', 'join', '__proto__'];
    const values = [null, 0, -1, 1e308, 'x', '', [], {}, true, 'x'.repeat(3000), { throttle: 'a' }, '\u0000', 'kreuzviertel'];
    const keys = ['v', 'name', 'specId', 'color', 'token', 'trackId', 'laps', 'bots', 'items', 'tuning', 'loadout', 'ready', 'text', 'seq', 'input', 'c', '__proto__', 'constructor'];
    const pick = <T>(l: T[]): T => l[Math.floor(random() * l.length)]!;
    const garbage = (): unknown => {
      const r = random();
      if (r < 0.15) return pick(['', '{', 'null', '[]', '"x"', '1e999', '{"t":{}}', '['.repeat(2000)]);
      if (r < 0.4) return Uint8Array.from({ length: Math.floor(random() * 90) }, (_, i) => i === 0 ? Math.floor(random() * 4) : random() * 256);
      if (r < 0.45) return pick<unknown>([undefined, null, 7, new ArrayBuffer(4), {}, new Blob(['x'])]);
      return JSON.stringify({ t: pick(words), ...Object.fromEntries(Array.from({ length: 4 }, () => [pick(keys), pick(values)])) });
    };
    h.send({ t: 'start' });
    for (let i = 0; i < 60; i++) {
      const w = wire(room);
      if (i % 2) w.send(`{"t":"hello","v":2,"name":"F${i}"}`, false);
      for (let k = 0; k < 60; k++) w.send(garbage() as string, false);
      await frames([ok], 0.1);
      w.cut();
    }
    expect(room.current!.tick).toBeGreaterThan(200);
    expect(room.current!.cars.every((c) => Number.isFinite(c.x))).toBe(true);
    expect(h.room!.players.some((p) => p.id === ok.client.id)).toBe(true);

    const evil: Link = { send() {}, close() {}, onData() {}, onClose() {} };
    const joined = NetClient.attach(evil, profile('x'), { code: 'ABCDE', isHost: false });
    evil.onData('{"t":"welcome","id":4,"v":2}');
    evil.onData(JSON.stringify({ t: 'room', room: h.room }));
    const victim = await joined;
    for (let i = 0; i < 3000; i++) evil.onData(garbage());
    victim.disconnect();
  });

  it('throttles and finally removes flooding guests', async () => {
    const room = newRoom();
    const h = await host(room), w = wire(room), a = await enter(w, 'Ada');
    let chats = 0;
    h.on('chat', () => { chats++; });
    for (let i = 0; i < 200; i++) a.send({ t: 'chat', text: `Hallo ${i}` });
    await vi.advanceTimersByTimeAsync(100);
    expect(chats).toBeGreaterThan(5);
    expect(chats).toBeLessThan(20);
    for (let i = 0; i < 2000; i++) a.send({ t: 'ping', c: i });
    await vi.advanceTimersByTimeAsync(100);
    expect(h.room!.players).toHaveLength(1);
  });
});
