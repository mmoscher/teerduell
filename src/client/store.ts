/** Everything that survives a restart, kept in localStorage. */
import type { GhostLap } from './logic';

export type Quality = 'auto' | 'niedrig' | 'mittel' | 'hoch';
/** How touch devices steer: two buttons, a sliding thumb, or tilting the phone. */
export type Steering = 'tasten' | 'wischen' | 'neigen';
export interface Settings {
  music: number; sfx: number; quality: Quality; bright: number;
  name: string; specId: string; color: number; chase: boolean;
  steering: Steering; steerSense: number; autoThrottle: boolean; haptics: boolean;
  /** Race options of single races and cups. */
  items: boolean; tuning: boolean;
  /** Which defaults were in force when this was stored. */
  rev: number;
}
const DEFAULTS: Settings = {
  music: 0.6, sfx: 0.8, quality: 'auto', bright: 1, name: '', specId: '', color: -1, chase: false,
  steering: 'wischen', steerSense: 1, autoThrottle: true, haptics: true, items: true, tuning: true, rev: 2,
};

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`teerduell.${key}`);
    return raw ? (JSON.parse(raw) as T) ?? fallback : fallback;
  } catch { return fallback; }
}
export function save(key: string, value: unknown): boolean {
  try { localStorage.setItem(`teerduell.${key}`, JSON.stringify(value)); return true; } catch { return false; }
}

export const settings: Settings = { ...DEFAULTS, ...stored(load<Partial<Settings>>('settings', {})) };
/** The two buttons were the default at first and are stored although nobody chose them. */
function stored(s: Partial<Settings>): Partial<Settings> {
  if (s.rev === undefined && s.steering === 'tasten') delete s.steering;
  return { ...s, rev: 2 };
}
export function saveSettings(patch: Partial<Settings>): void {
  Object.assign(settings, patch);
  save('settings', settings);
}

export interface BestTime { lap: number | null; race: number | null; laps: number; specId: string }
export const bestTimes = (): Record<string, BestTime> => load('best', {});
/** Returns which records were broken. */
export function recordTimes(trackId: string, specId: string, lap: number | null, race: number | null, laps: number): { lap: boolean; race: boolean } {
  const all = bestTimes();
  const old = all[trackId];
  const newLap = lap != null && (old?.lap == null || lap < old.lap);
  const newRace = race != null && (old?.race == null || old.laps !== laps || race < old.race);
  if (newLap || newRace) {
    all[trackId] = {
      lap: newLap ? lap : old?.lap ?? null,
      race: newRace ? race : old?.race ?? null,
      laps: newRace ? laps : old?.laps ?? laps, specId,
    };
    save('best', all);
  }
  return { lap: newLap, race: newRace };
}
export const loadGhost = (trackId: string): GhostLap | null => load<GhostLap | null>(`ghost.${trackId}`, null);
export const saveGhost = (trackId: string, g: GhostLap): boolean => save(`ghost.${trackId}`, g);

export const cupTrophies = (): Record<string, number> => load('trophies', {});
export function recordTrophy(cupId: string, place: number): void {
  const all = cupTrophies();
  if (all[cupId] == null || place < all[cupId]!) { all[cupId] = place; save('trophies', all); }
}
