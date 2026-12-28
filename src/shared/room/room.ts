/**
 * Authoritative room. Runs in the host's browser and knows nothing about the transport:
 * members are connections, time is whatever `now` says, and somebody calls update() often.
 */
import { CARS, defaultLoadout, TRACKS } from '../content';
import { hash01 } from '../sim/hash';
import { createRace, settleBots, stepRace, type SimCar, type SimState } from '../sim/race';
import {
  MAX_CARS, NO_INPUT, PROTOCOL_VERSION, TICK_RATE,
  type ByeReason, type CarInput, type ClientMsg, type LobbyPlayer, type Loadout, type RaceSetup, type RoomInfo, type ServerMsg,
} from '../types';
import { packState, unpackInputs, type Bytes } from './codec';
import { parseClientMsg } from './protocol';

export interface RoomConnection {
  /** Text and events must arrive in order; `lossy` frames may be dropped or overtake each other. */
  send(data: string | Bytes, lossy: boolean): void;
  close(): void;
}
export interface RoomOptions {
  code: string;
  /** milliseconds, any origin */
  now: () => number;
  /** 0..1, for race seeds */
  random: () => number;
  trackId?: string; laps?: number; bots?: number; items?: boolean; tuning?: boolean;
  log?: (line: string) => void;
}

/** Bot ids start here; member ids count up from 1. */
export const BOT_ID_BASE = 1_000_000_000;
const SNAP_EVERY = 3; // ticks, 20 Hz
const LINGER = 5 * TICK_RATE; // keep streaming the run-out after the finish
const MAX_QUEUE = 12;
const MAX_CATCH_UP = 20; // ticks per update after a hiccup; the rest is dropped
const COAST_AFTER = TICK_RATE / 2; // ticks without input until the controls are released
const BOT_AFTER = 3 * TICK_RATE; // ticks without input until a bot takes the wheel
const SILENCE_MS = 30_000; // no message at all: the connection is gone
const HELLO_MS = 10_000;
const MAX_CONNECTIONS = 24;
const MESSAGE_RATE = 120, CALM_BURST = 15, CALM_RATE = 4;
const MAX_BAD = 25, MAX_FLOOD = 1000;
const BOT_NAMES = ['Kurbel-Kalle', 'Rita Reifen', 'Benzin-Bodo', 'Schotter-Silke', 'Tempo-Timo', 'Kuppel-Karla', 'Vollgas-Volker', 'Auspuff-Anni'];

interface Driver { queue: { seq: number; input: CarInput }[]; last: CarInput; seq: number; lean: number; idle: number; token: string | undefined }

/** Skip one input, but never a button press. */
function dropOldest(queue: Driver['queue']): void {
  const old = queue.shift()?.input, next = queue[0];
  if (!old || !next) return;
  const i = next.input;
  next.input = { ...i, item: i.item || old.item, front: i.front || old.front, rear: i.rear || old.rear, special: i.special || old.special };
}

/** One connection. Hand its data to Room.receive and its end to Room.drop. */
export class Member {
  id = 0; name = ''; specId = ''; color = 0; ready = false;
  loadout: Loadout = defaultLoadout();
  token: string | undefined;
  open = true;
  bad = 0; flooded = 0;
  tokens = MESSAGE_RATE * 2;
  /** slower bucket for everything except inputs and pings */
  calm = CALM_BURST;
  warned = -Infinity;
  constructor(readonly conn: RoomConnection, readonly host: boolean, readonly since: number, public heard = since, public refilled = since) {}
}

export class Room {
  readonly code: string;
  private trackId: string; private laps: number; private bots: number;
  private items: boolean; private tuning: boolean;
  private readonly members: Member[] = [];
  private readonly waiting = new Set<Member>(); // connected, but no valid hello yet
  private readonly drivers = new Map<number, Driver>();
  private state: SimState | null = null;
  private setup: RaceSetup | null = null;
  private race = 0;
  private endedAt = 0;
  private nextId = 1;
  private last: number;
  private due = 0;
  private closed = false;
  private isPaused = false;

  constructor(private readonly o: RoomOptions) {
    this.code = o.code;
    this.trackId = o.trackId ?? TRACKS[0]!.id;
    this.laps = o.laps ?? 3;
    this.bots = o.bots ?? 3;
    this.items = o.items ?? true;
    this.tuning = o.tuning ?? true;
    this.last = o.now();
  }

  get racing(): boolean { return this.state !== null && this.state.phase !== 'finished'; }
  get paused(): boolean { return this.isPaused; }
  /** the running race, for tests and diagnostics */
  get current(): Readonly<SimState> | null { return this.state; }

  // ---- connections ----

  /** `host` is for the one local connection of the page that runs the room. */
  connect(conn: RoomConnection, host = false): Member {
    const m = new Member(conn, host, this.o.now());
    if (this.closed || (!host && this.waiting.size + this.members.length >= MAX_CONNECTIONS)) {
      m.open = false;
      conn.close();
    } else this.waiting.add(m);
    return m;
  }

  /** Never throws, whatever `data` is. */
  receive(m: Member, data: unknown): void {
    if (!m.open || this.closed) return;
    try { this.accept(m, data); } catch (e) {
      this.o.log?.(`room: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    }
  }

  /** The connection has ended. During a race a bot keeps the seat warm. */
  drop(m: Member): void {
    if (!m.open) return;
    m.open = false;
    this.waiting.delete(m);
    const i = this.members.indexOf(m);
    if (i < 0) return;
    if (m.host) { this.close('host-left'); return; }
    this.members.splice(i, 1);
    this.handOver(m.id, true);
    this.sendInfo();
  }

  /** End the room for everybody. */
  close(reason: ByeReason = 'host-left'): void {
    if (this.closed) return;
    this.closed = true;
    for (const m of [...this.members, ...this.waiting]) this.expel(m, reason);
    this.members.length = 0;
    this.waiting.clear();
    this.state = null;
  }

  /** The race stands still while the host's page is hidden. */
  pause(paused: boolean): void {
    if (paused === this.isPaused || this.closed) return;
    this.isPaused = paused;
    this.forgive();
    this.broadcast({ t: 'pause', paused });
  }

  private expel(m: Member, reason: ByeReason): void {
    this.send(m, { t: 'bye', reason });
    m.open = false;
    m.conn.close();
  }
  private kick(m: Member, reason: ByeReason): void { this.expel(m, reason); m.open = true; this.drop(m); }

  private send(m: Member, msg: ServerMsg): void { if (m.open) m.conn.send(JSON.stringify(msg), false); }
  private broadcast(msg: ServerMsg): void { for (const m of this.members) this.send(m, msg); }
  private info(): RoomInfo {
    return {
      code: this.code, trackId: this.trackId, laps: this.laps, bots: this.bots, items: this.items, tuning: this.tuning, racing: this.racing,
      players: this.members.map(({ id, name, specId, color, ready, host }): LobbyPlayer => ({ id, name, specId, color, ready, host })),
    };
  }
  private sendInfo(): void { this.broadcast({ t: 'room', room: this.info() }); }

  /** At most one answer per second, so garbage is not amplified. */
  private complain(m: Member, message: string): void {
    const now = this.o.now();
    if (now - m.warned < 1000) return;
    m.warned = now;
    this.send(m, { t: 'error', code: 'bad-message', message });
  }

  private accept(m: Member, data: unknown): void {
    const now = this.o.now(), dt = Math.max(0, now - m.refilled) / 1000;
    m.refilled = now;
    m.heard = now;
    m.tokens = Math.min(MESSAGE_RATE * 2, m.tokens + dt * MESSAGE_RATE);
    m.calm = Math.min(CALM_BURST, m.calm + dt * CALM_RATE);
    if (m.tokens < 1) { if (++m.flooded > MAX_FLOOD) this.kick(m, 'kicked'); return; }
    m.tokens--;

    if (data instanceof Uint8Array) {
      const frame = unpackInputs(data as Bytes);
      if (!frame) this.strike(m);
      else if (frame.race === this.race) for (const i of frame.inputs) this.queueInput(m, i.seq, i.input);
      return;
    }
    const msg = typeof data === 'string' ? parseClientMsg(data) : null;
    if (!msg) { this.strike(m); return; }
    if (m.id === 0 && msg.t !== 'hello') { this.strike(m); return; }
    if (msg.t !== 'ping') {
      if (m.calm < 1) { this.complain(m, 'Bitte etwas langsamer.'); return; }
      m.calm--;
    }
    this.handle(m, msg);
  }
  private strike(m: Member): void {
    this.complain(m, 'Nachricht nicht verstanden.');
    if (++m.bad > MAX_BAD) this.kick(m, 'kicked');
  }

  private handle(m: Member, msg: ClientMsg): void {
    switch (msg.t) {
      case 'hello': if (m.id === 0) this.welcome(m, msg); return;
      case 'ping': this.send(m, { t: 'pong', c: msg.c }); return;
      case 'leave':
        if (m.host) this.close('host-left');
        else {
          this.members.splice(this.members.indexOf(m), 1);
          m.open = false;
          this.handOver(m.id, false); // left on purpose: the seat is not kept
          m.conn.close();
          this.sendInfo();
        }
        return;
      case 'profile':
        m.name = msg.name ?? m.name; m.specId = msg.specId ?? m.specId; m.color = msg.color ?? m.color;
        m.loadout = msg.loadout ?? m.loadout;
        this.sendInfo();
        return;
      case 'ready': if (!this.racing) { m.ready = msg.ready; this.sendInfo(); } return;
      case 'chat': this.broadcast({ t: 'chat', from: m.name, text: msg.text }); return;
      case 'settings':
      case 'start':
        if (!m.host) { this.send(m, { t: 'error', code: 'not-host', message: 'Das darf nur der Gastgeber.' }); return; }
        if (this.racing) { this.send(m, { t: 'error', code: 'racing', message: 'Das Rennen läuft schon.' }); return; }
        if (msg.t === 'start') { this.start(); return; }
        this.trackId = msg.trackId ?? this.trackId;
        this.laps = msg.laps ?? this.laps;
        this.bots = msg.bots ?? this.bots;
        this.items = msg.items ?? this.items;
        this.tuning = msg.tuning ?? this.tuning;
        this.sendInfo();
        return;
    }
  }

  private welcome(m: Member, hello: Extract<ClientMsg, { t: 'hello' }>): void {
    const refuse = (code: 'version' | 'full' | 'racing', message: string): void => {
      this.send(m, { t: 'error', code, message });
      this.waiting.delete(m);
      m.open = false;
      m.conn.close();
    };
    if (hello.v !== PROTOCOL_VERSION) { refuse('version', 'Die Spielversionen passen nicht zusammen. Bitte die Seite neu laden.'); return; }
    m.token = hello.token;
    m.name = hello.name; m.specId = hello.specId; m.color = hello.color;

    // Somebody coming back: first replace a connection that has not noticed its own death.
    const twin = hello.token && !m.host ? this.members.find((o) => !o.host && o.token === hello.token) : undefined;
    if (twin) this.kick(twin, 'replaced');
    let seat = 0;
    if (hello.token && this.racing) for (const [id, d] of this.drivers) if (d.token === hello.token) seat = id;
    if (!m.host) {
      if (this.racing && !seat) { refuse('racing', 'In diesem Raum läuft gerade ein Rennen.'); return; }
      if (this.members.length >= MAX_CARS) { refuse('full', 'Der Raum ist voll.'); return; }
    }
    m.id = seat || twin?.id || this.nextId++;
    this.waiting.delete(m);
    this.members.push(m);
    this.send(m, { t: 'welcome', id: m.id, v: PROTOCOL_VERSION });
    this.sendInfo();
    if (this.isPaused) this.send(m, { t: 'pause', paused: true });
    if (seat && this.state && this.setup) {
      const car = this.car(seat);
      if (car) { m.name = car.name; m.specId = car.specId; m.color = car.color; car.lastInputSeq = 0; }
      this.drivers.set(seat, this.newDriver(m));
      this.drivers.get(seat)!.idle = BOT_AFTER; // the bot drives until the first input
      this.send(m, { t: 'raceStart', setup: this.setup, race: this.race });
      m.conn.send(packState(this.race, this.state), false);
    }
  }

  // ---- race ----

  private car(id: number): SimCar | undefined { return this.state?.cars.find((c) => c.id === id); }
  private newDriver(m: Member): Driver { return { queue: [], last: NO_INPUT, seq: 0, lean: 0, idle: 0, token: m.token }; }

  /** The driver is gone; `keepSeat` lets the same token come back. */
  private handOver(id: number, keepSeat: boolean): void {
    const car = this.car(id), d = this.drivers.get(id);
    if (car) car.isBot = true;
    if (!d) return;
    d.queue = []; d.idle = BOT_AFTER;
    if (!keepSeat || !d.token) this.drivers.delete(id);
  }

  private start(): void {
    // Computer drivers start in front, people chase them.
    const seed = 1 + Math.floor(this.o.random() * 2 ** 31) % (2 ** 31 - 1);
    const drivers: RaceSetup['drivers'] = [];
    const bots = Math.min(this.bots, MAX_CARS - this.members.length);
    const shift = Math.floor(hash01(seed, 77) * CARS.length);
    for (let i = 0; i < bots; i++) {
      const spec = CARS[(shift + i) % CARS.length]!;
      drivers.push({ id: BOT_ID_BASE + i, name: BOT_NAMES[(shift + i) % BOT_NAMES.length]!, specId: spec.id, color: spec.color, isBot: true });
    }
    for (const { id, name, specId, color, loadout } of this.members) {
      drivers.push({ id, name, specId, color, isBot: false, ...(this.tuning ? { loadout } : {}) });
    }
    this.setup = { trackId: this.trackId, laps: this.laps, seed, items: this.items, tuning: this.tuning, drivers };
    this.state = createRace(this.setup);
    this.race = (this.race + 1) & 255;
    this.due = 0;
    this.last = this.o.now();
    this.drivers.clear();
    for (const m of this.members) { m.ready = false; this.drivers.set(m.id, this.newDriver(m)); }
    this.broadcast({ t: 'raceStart', setup: this.setup, race: this.race });
    this.sendInfo();
  }

  private queueInput(m: Member, seq: number, input: CarInput): void {
    const d = this.drivers.get(m.id);
    if (!d || !this.state) return;
    const newest = d.queue.at(-1)?.seq ?? d.seq;
    if (seq <= newest || seq > newest + 100_000) return; // already known, or nonsense
    d.queue.push({ seq, input });
    if (d.queue.length > MAX_QUEUE) dropOldest(d.queue);
  }

  /** Call about every frame. Advances the race by the time that has passed. */
  update(): void {
    if (this.closed) return;
    const now = this.o.now(), passed = Math.max(0, now - this.last);
    this.last = now;
    if (passed > 2000) this.forgive(); // we were frozen ourselves, so nobody else is to blame
    for (const m of [...this.waiting]) if (now - m.since > HELLO_MS) { this.waiting.delete(m); m.open = false; m.conn.close(); }
    for (const m of [...this.members]) if (!m.host && now - m.heard > SILENCE_MS) this.kick(m, 'connection-lost');
    if (!this.state || this.isPaused) { this.due = 0; return; }
    this.due = Math.min(this.due + passed / 1000 * TICK_RATE, MAX_CATCH_UP);
    // The small tolerance keeps rounding errors of the clock from shifting ticks.
    for (; this.due >= 1 - 1e-6 && this.state; this.due--) this.tick(this.state);
  }

  private forgive(): void {
    const now = this.o.now();
    for (const m of this.members) m.heard = now;
  }

  private tick(s: SimState): void {
    const inputs = new Map<number, CarInput>();
    for (const [id, d] of this.drivers) {
      const car = this.car(id);
      if (!car) continue;
      // One input per tick. A queue that never runs empty only adds delay, so shorten it slowly.
      d.lean = d.queue.length > 4 ? d.lean + 1 : 0;
      if (d.lean > 30) { dropOldest(d.queue); d.lean = 0; }
      const next = d.queue.shift();
      if (next) { d.last = next.input; d.seq = next.seq; d.idle = 0; } else d.idle++;
      if (d.idle > COAST_AFTER) d.last = NO_INPUT;
      car.isBot = d.idle >= BOT_AFTER;
      car.lastInputSeq = d.seq;
      inputs.set(id, d.last);
    }
    const wasRacing = this.racing;
    stepRace(s, inputs);
    if (wasRacing && !this.racing) {
      this.endedAt = s.tick;
      settleBots(s);
      this.toDrivers(packState(this.race, s, true), false);
      this.sendInfo();
    } else if (s.tick % SNAP_EVERY === 0) this.toDrivers(packState(this.race, s), true);
    if (!this.racing && s.tick - this.endedAt > LINGER) { this.state = null; this.drivers.clear(); }
  }

  private toDrivers(data: Bytes, lossy: boolean): void {
    for (const m of this.members) if (this.drivers.has(m.id)) m.conn.send(data, lossy);
  }
}
