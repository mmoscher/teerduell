import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetClient, netConfigFromUrl, NetError, NetRace } from '../src/client/net/client';
import { localLink, type Link } from '../src/client/net/link';
import { CARS } from '../src/shared/content';
import { packInputs, packState, quantiseInput, unpackInputs, unpackState } from '../src/shared/room/codec';
import { cleanCode, cleanText, makeCode, parseClientMsg, parseServerMsg } from '../src/shared/room/protocol';
import { Room } from '../src/shared/room/room';
import { botInput, createRace, stepRace } from '../src/shared/sim/race';
import { registerTrack } from '../src/shared/sim/track';
import { MAX_CARS, NO_INPUT, type CarInput, type RaceSetup, type ServerMsg } from '../src/shared/types';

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
const profile = (name: string) => ({ name, specId: CARS[2]!.id, color: 0x123456 });
const enter = (link: Link, name: string, token?: string) =>
  settle(NetClient.attach(link, profile(name), { code: 'ABCDE', isHost: false, ...(token ? { token } : {}) }));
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
    const input = quantiseInput({ throttle: 0.7, brake: 0.2, steer: -0.33, handbrake: true, nitro: false });
    expect(quantiseInput(input)).toEqual(input);
    expect(unpackInputs(packInputs(3, 9, [NO_INPUT, input]))).toEqual({ race: 3, inputs: [{ seq: 8, input: NO_INPUT }, { seq: 9, input }] });

    const setup: RaceSetup = { trackId: 'short', laps: 3, seed: 5, drivers: CARS.map((c, i) => ({ id: i + 1, name: 'x', specId: c.id, color: 0, isBot: true })) };
    const s = createRace(setup);
    for (let i = 0; i < 2500; i++) stepRace(s, new Map());
    const data = packState(200, s);
    expect(data.length).toBeLessThan(700);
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
    for (const w of wires) expect(w.bytes).toBeLessThan(1500);
    expect(a.rtt).toBeGreaterThan(100);
    expect(a.room!.racing).toBe(false);

    h.send({ t: 'start' });
    await frames(pilots, 8);
    expect(pilots[1]!.race!.view.time).toBeGreaterThan(3);
    expect(Math.hypot(pilots[1]!.own.vx, pilots[1]!.own.vy)).toBeGreaterThan(10);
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
    room.receive(m, '{"t":"hello","v":1,"name":"Wirt"}');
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
    const keys = ['v', 'name', 'specId', 'color', 'token', 'trackId', 'laps', 'bots', 'ready', 'text', 'seq', 'input', 'c', '__proto__', 'constructor'];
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
      if (i % 2) w.send(`{"t":"hello","v":1,"name":"F${i}"}`, false);
      for (let k = 0; k < 60; k++) w.send(garbage() as string, false);
      await frames([ok], 0.1);
      w.cut();
    }
    expect(room.current!.tick).toBeGreaterThan(200);
    expect(room.current!.cars.every((c) => Number.isFinite(c.x))).toBe(true);
    expect(h.room!.players.some((p) => p.id === ok.client.id)).toBe(true);

    const evil: Link = { send() {}, close() {}, onData() {}, onClose() {} };
    const joined = NetClient.attach(evil, profile('x'), { code: 'ABCDE', isHost: false });
    evil.onData('{"t":"welcome","id":4,"v":1}');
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
