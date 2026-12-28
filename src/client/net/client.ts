import { INPUT_REPEAT, packInputs, unpackState } from '../../shared/room/codec';
import { cleanCode, parseServerMsg } from '../../shared/room/protocol';
import { PROTOCOL_VERSION, type ByeReason, type CarInput, type ClientMsg, type Loadout, type RaceSetup, type RoomInfo, type ServerMsg } from '../../shared/types';
import { netConfigFromUrl, type NetConfig } from './config';
import { NetError, type Link } from './link';

export { NetRace } from './race';
export { NetError, type NetErrorKind } from './link';
export { netConfigFromUrl, type NetConfig } from './config';

export interface Profile { name: string; specId: string; color: number; loadout?: Loadout }
export interface CloseEvent { reason: ByeReason; message: string }
type EventMap = { [K in ServerMsg['t']]: Extract<ServerMsg, { t: K }> } & { close: CloseEvent };
type Handler = (msg: never) => void;
export interface AttachOptions { code: string; isHost: boolean; token?: string; timeoutMs?: number }

const CLOSE_TEXT: Record<ByeReason, string> = {
  'host-left': 'Der Gastgeber hat den Raum geschlossen.',
  'connection-lost': 'Die Verbindung zum Gastgeber ist abgerissen.',
  kicked: 'Der Gastgeber hat die Verbindung beendet.',
  replaced: 'Du spielst jetzt in einem anderen Fenster weiter.',
};
const WATCH_MS = 500;
const STALL_MS = 3000; // silence that is shown as a pause
const LOST_MS = 12_000; // silence that ends the connection
const LOST_PAUSED_MS = 180_000; // the same while the host has announced a pause

export class NetClient {
  private ownId = 0;
  private ownRtt = 0;
  private info: RoomInfo | null = null;
  private link: Link | null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly handlers = new Map<string, Set<Handler>>();
  /** a raceStart that came before anybody listened */
  private missed: Extract<ServerMsg, { t: 'raceStart' }> | null = null;
  private race = -1;
  private setup: RaceSetup | null = null;
  private lastTick = -1;
  private recent: CarInput[] = [];
  private hostPaused = false;
  private stalled = false;
  private heard = performance.now();
  private watched = performance.now();

  private constructor(link: Link, readonly code: string, readonly isHost: boolean) { this.link = link; }

  get id(): number { return this.ownId; }
  /** smoothed round trip to the host in milliseconds */
  get rtt(): number { return this.ownRtt; }
  get room(): RoomInfo | null { return this.info; }
  get connected(): boolean { return this.link !== null; }
  /** the race stands still because the host's page is hidden or silent */
  get paused(): boolean { return this.hostPaused || this.stalled; }

  /** Open a room on this device. */
  static async host(profile: Profile, cfg: NetConfig = netConfigFromUrl()): Promise<NetClient> {
    const { openHost } = await import('./peer');
    const { link, code } = await openHost(cfg);
    return NetClient.attach(link, profile, { code, isHost: true });
  }

  static async join(code: string, profile: Profile, cfg: NetConfig = netConfigFromUrl()): Promise<NetClient> {
    const clean = cleanCode(code);
    if (!clean) throw new NetError('no-room');
    const { openGuest } = await import('./peer');
    try {
      const link = await openGuest(clean, cfg);
      const client = await NetClient.attach(link, profile, { code: clean, isHost: false, token: sessionToken() });
      rememberRoom(clean);
      return client;
    } catch (e) {
      // We were in this room, so the code is right: the host has disappeared.
      if (!(e instanceof NetError) || e.kind !== 'no-room' || lastRoom() !== clean) throw e;
      rememberRoom(null);
      throw new NetError('host-gone');
    }
  }

  /** Introduce ourselves over an open link. Used by host() and join(), and directly by tests. */
  static attach(link: Link, profile: Profile, o: AttachOptions): Promise<NetClient> {
    return new Promise((resolve, reject) => {
      const client = new NetClient(link, o.code, o.isHost);
      let settled = false;
      const fail = (error: NetError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(limit);
        client.shut();
        reject(error);
      };
      const limit = setTimeout(() => fail(new NetError('timeout')), o.timeoutMs ?? 10_000);
      link.onClose = (reason) => {
        if (!settled) fail(new NetError('peer-unreachable')); else client.closed(reason);
      };
      link.onData = (data) => {
        const msg = client.receive(data);
        if (settled || !msg) return;
        if (msg.t === 'error' && (msg.code === 'version' || msg.code === 'full' || msg.code === 'racing')) fail(new NetError(msg.code));
        else if (msg.t === 'bye') fail(new NetError('peer-unreachable'));
        else if (msg.t === 'room' && client.id) {
          settled = true;
          clearTimeout(limit);
          client.watch();
          resolve(client);
        }
      };
      const { name, specId, color, loadout } = profile;
      link.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, specId, color, ...(o.token ? { token: o.token } : {}) } satisfies ClientMsg), false);
      if (loadout) link.send(JSON.stringify({ t: 'profile', loadout } satisfies ClientMsg), false);
    });
  }

  send(msg: ClientMsg): void {
    if (msg.t === 'input') this.sendInput(msg.seq, msg.input);
    else this.link?.send(JSON.stringify(msg), false);
  }

  private sendInput(seq: number, input: CarInput): void {
    if (seq === 1) this.recent = [];
    this.recent.push(input);
    if (this.recent.length > INPUT_REPEAT) this.recent.shift();
    // Guests send 30 frames per second, each repeats what may have been lost before.
    if (this.race >= 0 && (this.isHost || seq % 2 === 0)) this.link?.send(packInputs(this.race, seq, this.recent), true);
  }

  /** Returns the function that removes the handler. */
  on<K extends keyof EventMap>(type: K, cb: (msg: EventMap[K]) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, set = new Set());
    set.add(cb as Handler);
    const missed = this.missed;
    if (type === 'raceStart' && missed) {
      this.missed = null;
      queueMicrotask(() => (cb as (m: unknown) => void)(missed));
    }
    return () => { set.delete(cb as Handler); };
  }

  /** Leave on purpose; does not raise 'close'. The host ends the room for everybody. */
  disconnect(): void {
    if (this.link && !this.isHost) { this.send({ t: 'leave' }); rememberRoom(null); }
    this.shut();
  }

  private shut(): void {
    clearInterval(this.timer);
    const link = this.link;
    this.link = null;
    if (!link) return;
    link.onData = () => {};
    link.onClose = () => {};
    link.close();
  }
  private closed(reason: ByeReason): void {
    if (!this.link) return;
    this.shut();
    this.emit('close', { reason, message: CLOSE_TEXT[reason] });
  }
  private emit(type: string, msg: unknown): void {
    for (const cb of [...this.handlers.get(type) ?? []]) (cb as (m: unknown) => void)(msg);
  }

  /** Returns the message for the handshake; events have been raised already. */
  private receive(data: unknown): ServerMsg | null {
    this.heard = performance.now();
    this.setPause(this.hostPaused, false);
    if (data instanceof Uint8Array) {
      if (!this.setup) return null;
      const frame = unpackState(data as Uint8Array<ArrayBuffer>, this.race, this.setup);
      if (!frame || (!frame.end && frame.state.tick <= this.lastTick)) return null; // damaged or overtaken
      this.lastTick = frame.state.tick;
      this.emit(frame.end ? 'raceEnd' : 'snap', { t: frame.end ? 'raceEnd' : 'snap', state: frame.state });
      return null;
    }
    const msg = typeof data === 'string' ? parseServerMsg(data) : null;
    if (!msg) return null;
    switch (msg.t) {
      case 'welcome': this.ownId = msg.id; break;
      case 'room': this.info = msg.room; break;
      case 'raceStart':
        this.setup = msg.setup;
        this.race = msg.race;
        this.lastTick = -1;
        this.recent = [];
        if (!this.handlers.get('raceStart')?.size) { this.missed = msg; return msg; }
        break;
      case 'pause': this.setPause(msg.paused, false); return msg;
      case 'pong': {
        const sample = Math.max(0, performance.now() - msg.c);
        this.ownRtt = this.ownRtt === 0 ? sample : this.ownRtt * 0.8 + sample * 0.2;
        break;
      }
      case 'bye': if (this.timer !== undefined) this.closed(msg.reason); return msg;
    }
    this.emit(msg.t, msg);
    return msg;
  }

  private setPause(host: boolean, stalled: boolean): void {
    const before = this.paused;
    this.hostPaused = host;
    this.stalled = stalled;
    if (this.paused !== before) this.emit('pause', { t: 'pause', paused: this.paused });
  }

  private watch(): void {
    let round = 0;
    this.watched = this.heard = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      if (now - this.watched > 2000) this.heard = now; // we were asleep ourselves
      this.watched = now;
      if (round++ % 2 === 0) this.send({ t: 'ping', c: now });
      if (this.isHost) return;
      const silent = now - this.heard;
      if (silent > (this.hostPaused ? LOST_PAUSED_MS : LOST_MS)) this.closed('connection-lost');
      else if (silent > STALL_MS) this.setPause(this.hostPaused, true);
    }, WATCH_MS);
  }
}

/** The room this tab is in or was thrown out of; survives reloading. */
const ROOM_KEY = 'teerduell-room';
let room: string | null = null; // for blocked storage
function rememberRoom(code: string | null): void {
  room = code;
  try { if (code) sessionStorage.setItem(ROOM_KEY, code); else sessionStorage.removeItem(ROOM_KEY); } catch { /* storage blocked */ }
}
function lastRoom(): string | null {
  try { return sessionStorage.getItem(ROOM_KEY) ?? room; } catch { return room; }
}

/** Identifies this tab, so that it gets its car back after a dropped connection. */
function sessionToken(): string {
  const KEY = 'teerduell-token';
  let token: string | null = null;
  try { token = sessionStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (!token || token.length < 16) {
    token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem(KEY, token); } catch { /* then without rejoining */ }
  }
  return token;
}
