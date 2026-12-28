import { CARS, cleanLoadout } from '../content';
import { findTrack } from '../sim/track';
import { MAX_CARS, type ByeReason, type ClientMsg, type LobbyPlayer, type RaceSetup, type RoomInfo, type ServerMsg } from '../types';

export const NAME_MAX = 16;
export const CHAT_MAX = 200;
export const LAPS_MAX = 10;
export const BOTS_MAX = MAX_CARS - 1;
/** Longest text frame a guest may send. */
export const TEXT_MAX = 2048;
/** No I, L, O, 0 or 1. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

/** random() must return 0..1; pass a cryptographic source in production. */
export function makeCode(random: () => number): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}
/** Upper case without spaces and dashes, or null when it cannot be a code. */
export function cleanCode(raw: string): string | null {
  const code = raw.slice(0, 40).toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

/** Remove control, bidi and other invisible characters, collapse spaces, limit the length by code points. */
export function cleanText(raw: string, max: number): string {
  const text = raw.slice(0, max * 8).replace(/[\p{Zl}\p{Zp}\p{Cc}]/gu, ' ').replace(/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, '')
    .replace(/\p{M}{3,}/gu, '').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, max).join('').trim();
}
export const cleanName = (raw: string): string => cleanText(raw, NAME_MAX) || 'Fahrer';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const isCar = (v: unknown): v is string => typeof v === 'string' && CARS.some((c) => c.id === v);
const color = (v: unknown): number => isNum(v) ? clamp(Math.floor(v), 0, 0xffffff) : 0xffffff;
export function knowsTrack(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  try { findTrack(id); return true; } catch { return false; }
}
function parseObj(raw: string): Obj | null {
  try { const m: unknown = JSON.parse(raw); return isObj(m) ? m : null; } catch { return null; }
}

/** Parse and clamp one text frame from a member. null for anything that is not a well-formed message. */
export function parseClientMsg(raw: string): ClientMsg | null {
  const m = raw.length <= TEXT_MAX ? parseObj(raw) : null;
  if (!m) return null;
  switch (m.t) {
    case 'hello': {
      const { v, name, specId, token } = m;
      if (!isNum(v) || typeof name !== 'string') return null;
      return {
        t: 'hello', v, name: cleanName(name), specId: isCar(specId) ? specId : CARS[0]!.id, color: color(m.color),
        ...(typeof token === 'string' && /^[\w-]{16,64}$/.test(token) ? { token } : {}),
      };
    }
    case 'leave': return { t: 'leave' };
    case 'start': return { t: 'start' };
    case 'profile': {
      const out: Extract<ClientMsg, { t: 'profile' }> = { t: 'profile' };
      if (m.name !== undefined) { if (typeof m.name !== 'string') return null; out.name = cleanName(m.name); }
      if (m.specId !== undefined) { if (!isCar(m.specId)) return null; out.specId = m.specId; }
      if (m.color !== undefined) { if (!isNum(m.color)) return null; out.color = color(m.color); }
      if (m.loadout !== undefined) { if (!isObj(m.loadout)) return null; out.loadout = cleanLoadout(m.loadout); }
      return out;
    }
    case 'settings': {
      const out: Extract<ClientMsg, { t: 'settings' }> = { t: 'settings' };
      if (m.trackId !== undefined) { if (!knowsTrack(m.trackId)) return null; out.trackId = m.trackId; }
      if (m.laps !== undefined) { if (!isNum(m.laps)) return null; out.laps = clamp(Math.floor(m.laps), 1, LAPS_MAX); }
      if (m.bots !== undefined) { if (!isNum(m.bots)) return null; out.bots = clamp(Math.floor(m.bots), 0, BOTS_MAX); }
      for (const k of ['items', 'tuning'] as const) {
        const v = m[k];
        if (v !== undefined) { if (typeof v !== 'boolean') return null; out[k] = v; }
      }
      return out;
    }
    case 'ready': return typeof m.ready === 'boolean' ? { t: 'ready', ready: m.ready } : null;
    case 'chat': {
      if (typeof m.text !== 'string') return null;
      const text = cleanText(m.text, CHAT_MAX);
      return text ? { t: 'chat', text } : null;
    }
    case 'ping': return isNum(m.c) ? { t: 'ping', c: m.c } : null;
    default: return null; // inputs come packed
  }
}

function parseSetup(s: unknown): RaceSetup | null {
  if (!isObj(s) || !knowsTrack(s.trackId) || !Number.isSafeInteger(s.seed) || !Array.isArray(s.drivers)) return null;
  if (!isNum(s.laps) || s.drivers.length < 1 || s.drivers.length > MAX_CARS) return null;
  const drivers: RaceSetup['drivers'] = [];
  for (const d of s.drivers as unknown[]) {
    if (!isObj(d) || !isId(d.id) || typeof d.name !== 'string' || !isCar(d.specId)) return null;
    if (drivers.some((o) => o.id === d.id)) return null;
    drivers.push({ id: d.id, name: cleanName(d.name), specId: d.specId, color: color(d.color), isBot: d.isBot === true,
      ...(d.loadout === undefined ? {} : { loadout: cleanLoadout(d.loadout) }) });
  }
  return { trackId: s.trackId, laps: clamp(Math.floor(s.laps), 1, LAPS_MAX), seed: s.seed as number, items: s.items !== false, tuning: s.tuning !== false, drivers };
}

function parseRoom(r: unknown): RoomInfo | null {
  if (!isObj(r) || typeof r.code !== 'string' || !knowsTrack(r.trackId) || !isNum(r.laps) || !isNum(r.bots)) return null;
  if (!Array.isArray(r.players) || r.players.length > MAX_CARS) return null;
  const players: LobbyPlayer[] = [];
  for (const p of r.players as unknown[]) {
    if (!isObj(p) || !isId(p.id) || typeof p.name !== 'string' || !isCar(p.specId)) return null;
    players.push({ id: p.id, name: cleanName(p.name), specId: p.specId, color: color(p.color), ready: p.ready === true, host: p.host === true });
  }
  return {
    code: cleanCode(r.code) ?? '', trackId: r.trackId, laps: clamp(Math.floor(r.laps), 1, LAPS_MAX),
    bots: clamp(Math.floor(r.bots), 0, BOTS_MAX), items: r.items === true, tuning: r.tuning === true, players, racing: r.racing === true,
  };
}

const ERRORS = ['version', 'full', 'racing', 'not-host', 'bad-message'] as const;
const BYES: readonly ByeReason[] = ['host-left', 'connection-lost', 'kicked', 'replaced'];

/** Guests do not trust the host either. */
export function parseServerMsg(raw: string): ServerMsg | null {
  const m = raw.length <= 16_384 ? parseObj(raw) : null;
  if (!m) return null;
  switch (m.t) {
    case 'welcome': return isId(m.id) && isNum(m.v) ? { t: 'welcome', id: m.id, v: m.v } : null;
    case 'room': { const room = parseRoom(m.room); return room && { t: 'room', room }; }
    case 'raceStart': {
      const setup = parseSetup(m.setup);
      return setup && Number.isInteger(m.race) ? { t: 'raceStart', setup, race: (m.race as number) & 255 } : null;
    }
    case 'pause': return { t: 'pause', paused: m.paused === true };
    case 'chat': return typeof m.from === 'string' && typeof m.text === 'string'
      ? { t: 'chat', from: cleanName(m.from), text: cleanText(m.text, CHAT_MAX) } : null;
    case 'error': {
      const code = ERRORS.find((c) => c === m.code);
      return code && typeof m.message === 'string' ? { t: 'error', code, message: cleanText(m.message, CHAT_MAX) } : null;
    }
    case 'bye': return { t: 'bye', reason: BYES.find((r) => r === m.reason) ?? 'connection-lost' };
    case 'pong': return isNum(m.c) ? { t: 'pong', c: m.c } : null;
    default: return null; // race states come packed
  }
}
