/** Menu screens that need no network. Each function returns a finished screen. */
import { CARS, CUPS, getCar, getTrack, TRACKS } from '../shared/content';
import { getGeometry } from '../shared/sim/track';
import type { RaceState, Theme } from '../shared/types';
import type { App } from './app';
import { audio } from './audio';
import { canFullscreen, toggleFullscreen } from './device';
import { garage, loadoutOf, paint } from './garage';
import { garageScreen, purse } from './garageScreen';
import { helpScreen } from './help';
import { clamp, CUP_POINTS, formatTime, ranking, type CupEntry } from './logic';
import { forgetWeak } from './render/stage';
import { bestTimes, cupTrophies, saveSettings, settings, type Quality, type Steering } from './store';
import { button, h, hex, stepper } from './ui/dom';
import { lettering } from './ui/glyphs';
import { Minimap } from './ui/minimap';
import { requestTilt, vibrate } from './ui/touch';

export interface Screen { name: string; el: HTMLElement; back?: () => void; frame?: (dt: number) => void; dispose?: () => void }

export const THEME_NAMES: Record<Theme, string> = { city: 'Stadt', forest: 'Wald', desert: 'Wüste', snow: 'Schnee', harbour: 'Hafen', mountain: 'Gebirge', night: 'Nacht', industrial: 'Industrie', coast: 'Küste' };
export const COLORS = [0xe8413c, 0xff8a1f, 0xffd056, 0x6cc04a, 0x1fa58c, 0x2f7fd0, 0x7a4fd0, 0xe0699f, 0xf0efe8, 0x3a3d48];

/** Common frame: heading with back button, scrolling body, action bar. */
export function frame(name: string, title: string, back: (() => void) | undefined, body: (Node | null)[], actions: (Node | null)[] = [], cls = ''): Screen {
  const el = h('section', { class: `screen ${cls}` },
    h('header', { class: 'bar-top' }, back ? button('◀', back, { class: 'back', label: 'Zurück' }) : null, h('h1', {}, lettering(title))),
    h('div', { class: 'body' }, ...body),
    actions.some(Boolean) ? h('footer', { class: 'actions' }, ...actions) : null);
  return { name, el, ...(back ? { back } : {}) };
}
const mapOf = (id: string, w: number, hh: number) => new Minimap(id, w, hh, { edge: 'rgba(0,0,0,.35)' }).canvas;
const level = (n: number) => h('span', { class: 'level', 'aria-label': `Schwierigkeit ${n} von 5` }, ...[1, 2, 3, 4, 5].map((i) => h('i', { class: i <= n ? 'on' : '' })));

export function titleScreen(app: App): Screen {
  const el = h('section', { class: 'screen title' },
    h('div', { class: 'logo' }, lettering('Teer', { fill: '#f4f1e4', edge: '#1b1a26' }), lettering('duell', { fill: '#ffd056', edge: '#1b1a26' }), h('div', { class: 'kerb' })),
    h('nav', { class: 'menu' },
      button('Einzelrennen', () => app.go(trackScreen(app, 'single')), { first: true, class: 'big' }),
      button('Mit Freunden online', () => app.online(), { class: 'big accent' }),
      button('Cup', () => app.go(cupScreen(app)), { class: 'big' }),
      button('Zeitfahren', () => app.go(trackScreen(app, 'time')), { class: 'big' }),
      button('Garage', () => app.go(garageScreen(app, () => app.title())), { class: 'big' }),
      button('Hilfe', () => app.go(helpScreen(() => app.title())), { class: 'big' }),
      button('Einstellungen', () => app.go(settingsScreen(app, () => app.title())), { class: 'big' }),
      canFullscreen() ? button('Vollbild', () => void toggleFullscreen(), { class: 'big only-touch' }) : null,
      h('div', { class: 'only-touch steer-pick' }, steerStepper())), purse());
  return { name: 'title', el };
}

/** The two race options, for single races and cups; the lobby has its own copy bound to the room. */
export const raceOptions = () => ([['Items und Ausrüstung', 'items'], ['Tuning', 'tuning']] as const).map(([label, key]) => stepper(label, () => (settings[key] ? 'An' : 'Aus'), () => saveSettings({ [key]: !settings[key] })).el);

let lastTrack = TRACKS[0]!.id, lastLaps = 0, lastBots = 5;
export function trackScreen(app: App, mode: 'single' | 'time' | 'lobby', done?: (trackId: string) => void, cancel?: () => void, current?: string): Screen {
  if (current) lastTrack = current;
  const best = bestTimes(), cards = new Map<string, HTMLElement>();
  const detail = h('aside', { class: 'detail panel' });
  const laps = stepper('Runden', () => String(lastLaps || getTrack(lastTrack).laps), (d) => { lastLaps = Math.min(10, Math.max(1, (lastLaps || getTrack(lastTrack).laps) + d)); });
  const bots = stepper('Gegner', () => String(lastBots), (d) => { lastBots = Math.min(7, Math.max(0, lastBots + d)); });
  const options = raceOptions();
  const select = (id: string) => {
    if (id !== lastTrack) lastLaps = 0;
    lastTrack = id; laps.refresh();
    const t = getTrack(id), b = best[id];
    for (const [k, c] of cards) c.classList.toggle('sel', k === id);
    const parts = [mapOf(id, 250, 170), h('h2', {}, t.name),
      h('p', { class: 'facts' }, `${THEME_NAMES[t.theme]}, ${Math.round(getGeometry(id).length / 10) * 10} m`), h('p', { class: 'facts' }, 'Schwierigkeit ', level(t.difficulty)),
      mode === 'lobby' ? null : h('p', { class: 'facts' }, `Beste Runde: ${b?.lap ? formatTime(b.lap) : 'noch keine'}`),
      mode === 'time' && b?.race ? h('p', { class: 'facts' }, `Bestes Rennen: ${formatTime(b.race)}`) : null,
      mode === 'single' ? laps.el : null, mode === 'single' ? bots.el : null, ...(mode === 'single' ? options : [])];
    detail.replaceChildren(...parts.filter((p) => p !== null));
  };
  const next = () => {
    if (mode === 'lobby') { done!(lastTrack); return; }
    const id = lastTrack;
    app.go(carScreen(app, () => app.go(trackScreen(app, mode)), 'Rennen starten', () => mode === 'time' ? app.startTimeTrial(id) : app.startSingle(id, lastLaps || getTrack(id).laps, lastBots)));
  };
  const lists = CUPS.map((cup) => h('section', { class: 'cup-row' }, h('h3', {}, cup.name), h('div', { class: 'cards' }, ...cup.trackIds.map((id) => {
    const t = getTrack(id);
    // Enter or a double click continues at once, a single press only selects.
    const c = button(h('span', { class: 'card-in' }, mapOf(id, 96, 64), h('span', { class: 'card-name' }, t.name), level(t.difficulty)), () => select(id), { class: `card theme-${t.theme}`, first: id === lastTrack });
    c.addEventListener('focus', () => select(id));
    c.addEventListener('click', (e) => { if (e.detail === 0) next(); });
    c.addEventListener('dblclick', () => next());
    cards.set(id, c); return c;
  }))));
  select(lastTrack);
  const s = frame('track', mode === 'time' ? 'Zeitfahren' : 'Strecke', cancel ?? (() => app.title()), [h('div', { class: 'list' }, ...lists), detail], [button(mode === 'lobby' ? 'Übernehmen' : 'Weiter zum Auto', next, { class: 'go' })], 'split');
  requestAnimationFrame(() => cards.get(lastTrack)?.scrollIntoView({ block: 'nearest' }));
  return s;
}

const STATS: [string, (c: (typeof CARS)[number]) => number][] = [
  ['Tempo', (c) => (c.topSpeed - 42) / 22], ['Antritt', (c) => (c.acceleration - 8) / 7.5], ['Haftung', (c) => (c.grip - 0.6) / 0.37], ['Lenkung', (c) => (c.handling - 1.2) / 1.9], ['Gewicht', (c) => (c.mass - 500) / 1550],
];
export function chosenCar(): { specId: string; color: number } {
  let spec = CARS.find((c) => c.id === settings.specId);
  // New players start with a random car, so a group of friends is not all the same.
  if (!spec) { spec = CARS[Math.floor(Math.random() * CARS.length)]!; saveSettings({ specId: spec.id }); }
  return { specId: spec.id, color: garage.cars[spec.id]!.color >= 0 ? garage.cars[spec.id]!.color : spec.color };
}
/** Paint colours of one car; the first is the factory paint. */
export function swatches(specId: string): HTMLElement {
  const el = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Farbe' });
  const fill = () => {
    const cur = garage.cars[specId]!.color, own = getCar(specId).color;
    el.replaceChildren(...[-1, ...COLORS].map((c) => {
      const b = button('', () => { paint(specId, c); const i = [...el.children].indexOf(b); fill(); (el.children[i] as HTMLElement).focus(); }, { class: `swatch ${c === cur ? 'sel' : ''}`, label: c < 0 ? 'Werksfarbe' : `Farbe ${hex(c)}` });
      b.style.setProperty('--c', hex(c < 0 ? own : c)); if (c < 0) b.append('W'); return b;
    }));
  };
  fill(); return el;
}
export function carScreen(app: App, back: () => void, action: string, done: () => void): Screen {
  const canvas = h('canvas', { class: 'car-preview' }), name = h('h2'), blurb = h('p', { class: 'blurb' }), stats = h('div', { class: 'stats' });
  const colors = h('div');
  const buttons = CARS.map((c) => {
    const b = button(c.name, () => pick(c.id), { class: 'car', first: c.id === chosenCar().specId });
    b.addEventListener('focus', () => pick(c.id)); return b;
  });
  const pick = (id: string) => {
    if (id !== settings.specId) saveSettings({ specId: id });
    const c = getCar(id);
    name.textContent = c.name; blurb.textContent = c.blurb;
    stats.replaceChildren(...STATS.map(([label, f]) => h('div', { class: 'stat' }, h('span', {}, label), h('div', { class: 'track' }, h('i', { style: `transform:scaleX(${Math.min(1, Math.max(0.06, f(c))).toFixed(2)})` })))));
    buttons.forEach((b, i) => b.classList.toggle('sel', CARS[i]!.id === id));
    colors.replaceChildren(swatches(id));
  };
  pick(chosenCar().specId);
  const s = frame('car', 'Auto', back, [
    h('div', { class: 'list cars' }, ...buttons),
    h('div', { class: 'detail panel car-detail' }, canvas, h('div', { class: 'car-info' }, name, blurb, stats, colors)),
  ], [button(action, done, { class: 'go' }), button('Garage', () => app.go(garageScreen(app, () => app.go(carScreen(app, back, action, done)))))], 'split car-screen');
  return { ...s, frame: (dt) => { const c = chosenCar(); app.preview.draw(app.stage, dt, canvas, c.specId, c.color, loadoutOf(c.specId).gear); } };
}

export function cupScreen(app: App): Screen {
  const trophies = cupTrophies();
  const medal = (p?: number) => (p && p <= 3 ? h('span', { class: `medal m${p}` }, `${p}. Platz`) : p ? h('span', { class: 'medal' }, `${p}. Platz`) : null);
  return frame('cup', 'Cup', () => app.title(), [h('div', { class: 'options' }, ...raceOptions()), h('div', { class: 'cups' }, ...CUPS.map((cup, i) => button(h('span', { class: 'cup-in' },
    h('strong', {}, cup.name), medal(trophies[cup.id]),
    h('span', { class: 'cup-maps' }, ...cup.trackIds.map((id) => h('span', {}, mapOf(id, 92, 60), h('small', {}, getTrack(id).name))))),
  () => app.go(carScreen(app, () => app.go(cupScreen(app)), 'Cup starten', () => app.startCup(cup.id))), { class: 'cup-card', first: i === 0 }))),
  h('p', { class: 'hint' }, `Drei Rennen gegen sieben Gegner. Punkte für die Plätze: ${CUP_POINTS.join(', ')}.`)]);
}

const pickNext = <T>(list: readonly T[], cur: T, d: number): T => list[(list.indexOf(cur) + d + list.length) % list.length]!;
const STEER: Record<Steering, string> = { neigen: 'Handy neigen', wischen: 'Daumen schieben', tasten: 'Zwei Tasten' };
/** How a phone steers; tilting asks for the sensor right in the tap, as iOS demands. */
export function steerStepper(note: (text: string) => void = () => {}): HTMLElement {
  const s = stepper('Lenkung', () => STEER[settings.steering], (d) => {
    const next = pickNext(['neigen', 'wischen', 'tasten'] as const, settings.steering, d);
    saveSettings({ steering: next }); note(next === 'neigen' ? 'Halte das Handy quer wie ein Lenkrad. Die Mitte wird beim Countdown eingestellt.' : '');
    if (next === 'neigen') void requestTilt().then((ok) => { if (!ok) { saveSettings({ steering: 'wischen' }); s.refresh(); note('Der Lagesensor ist nicht freigegeben. Erlaube „Bewegung und Ausrichtung“ in den Browser-Einstellungen.'); } });
  });
  return s.el;
}
export function settingsScreen(app: App, back: () => void): Screen {
  const percent = (v: number) => (v === 0 ? 'Aus' : `${Math.round(v * 100)} %`);
  const volume = (label: string, key: 'music' | 'sfx') => stepper(label, () => percent(settings[key]), (d) => {
    saveSettings({ [key]: Math.min(1, Math.max(0, Math.round((settings[key] + d * 0.1) * 10) / 10)) }); audio.applyVolumes(); if (key === 'sfx') audio.uiOk();
  }).el;
  const Q: Record<Quality, string> = { auto: 'Automatisch', niedrig: 'Niedrig', mittel: 'Mittel', hoch: 'Hoch' };
  const note = h('p', { class: 'hint', role: 'status' });
  const BRIGHT = [0.85, 1, 1.18, 1.38], brightAt = () => Math.max(0, BRIGHT.findIndex((v) => v >= settings.bright));
  const bright = stepper('Helligkeit', () => ['Dunkler', 'Normal', 'Heller', 'Sehr hell'][brightAt()]!, (d) => { saveSettings({ bright: BRIGHT[clamp(brightAt() + d, 0, 3)]! }); app.stage.applyBrightness(); }).el;
  const SENSE = [0.7, 0.85, 1, 1.2, 1.45], senseAt = () => Math.max(0, SENSE.findIndex((v) => v >= settings.steerSense));
  const sense = stepper('Empfindlichkeit', () => ['Sehr ruhig', 'Ruhig', 'Normal', 'Direkt', 'Sehr direkt'][senseAt()]!, (d) => saveSettings({ steerSense: SENSE[clamp(senseAt() + d, 0, 4)]! })).el;
  const toggle = (label: string, key: 'autoThrottle' | 'haptics', text: [string, string]) => stepper(label, () => (settings[key] ? text[0] : text[1]), () => { saveSettings({ [key]: !settings[key] }); if (key === 'haptics') vibrate(40); }).el;
  const keys: [string, string, string][] = [
    ['Gas', '↑ oder W', 'RT'], ['Bremse, rückwärts', '↓ oder S', 'LT'], ['Lenken', '← → oder A D', 'Linker Stick'], ['Handbremse, Drift', 'Leertaste', 'A'],
    ['Nitro', 'Umschalt', 'X'], ['Ausrüstung vorn (halten)', 'J', 'RB'], ['Ausrüstung hinten', 'K', 'LB'], ['Spezial', 'L', 'B'], ['Item aus der Kiste', 'E', 'Y'], ['Kamera wechseln', 'C', 'Select'], ['Pause', 'Esc oder P', 'Start'],
  ];
  return frame('settings', 'Einstellungen', () => { app.applySettings(); back(); }, [
    h('div', { class: 'panel set' }, h('h2', {}, 'Ton und Bild'), volume('Musik', 'music'), volume('Effekte', 'sfx'),
      stepper('Grafik', () => Q[settings.quality], (d) => { forgetWeak(); saveSettings({ quality: pickNext(['auto', 'niedrig', 'mittel', 'hoch'] as const, settings.quality, d) }); }).el,
      bright, stepper('Kamera', () => (settings.chase ? 'Hinter dem Auto' : 'Schräg von oben'), () => saveSettings({ chase: !settings.chase })).el,
      canFullscreen() ? button('Vollbild umschalten', () => void toggleFullscreen()) : null),
    h('div', { class: 'panel set' }, h('h2', {}, 'Touch-Steuerung'), steerStepper((t) => { note.textContent = t; }), sense, toggle('Gas', 'autoThrottle', ['Automatisch', 'Eigene Taste']), toggle('Vibration', 'haptics', ['An', 'Aus']), note,
      h('p', { class: 'hint' }, 'Beim Neigen lenkt das Handy selbst, Bremse und Drift liegen dann links. Beide Daumen dürfen gleichzeitig drücken.')),
    h('div', { class: 'panel set keys-panel' }, h('h2', {}, 'Tasten und Gamepad'), h('table', { class: 'keys' }, h('thead', {}, h('tr', {}, h('th', {}, 'Aktion'), h('th', {}, 'Tastatur'), h('th', {}, 'Gamepad'))),
      h('tbody', {}, ...keys.map(([a, k, g]) => h('tr', {}, h('td', {}, a), h('td', {}, k), h('td', {}, g)))))),
    h('p', { class: 'hint wide' }, h('a', { href: './lizenzen.txt', target: '_blank', rel: 'noopener', 'data-f': 'x' }, 'Lizenzen')),
  ], [], 'settings');
}

/** Finishing order; `points` adds the cup columns. */
export function resultTable(s: RaceState, meId: number): HTMLElement {
  const list = ranking(s), first = list[0]?.finishTime ?? null;
  return h('table', { class: 'results race' }, h('thead', {}, h('tr', {}, ...['', 'Name', 'Zeit', 'Beste Runde', ...(s.items ? ['Treffer', 'Wracks'] : [])].map((t) => h('th', {}, t)))), h('tbody', {}, ...list.map((c, i) => h('tr', { class: c.id === meId ? 'me' : '' },
    h('td', { class: 'pos' }, String(i + 1)), h('td', { class: 'who' }, h('em', { style: `background:${hex(c.color)}` }), c.name, h('small', {}, getCar(c.specId).name)),
    h('td', { class: 'num' }, c.finishTime === null ? 'nicht im Ziel' : i === 0 || first === null ? formatTime(c.finishTime) : `+${(c.finishTime - first).toFixed(2).replace('.', ',')}`),
    h('td', { class: 'num' }, c.lapTimes.length ? formatTime(Math.min(...c.lapTimes)) : '–'), s.items ? h('td', { class: 'num' }, String(c.hits)) : null, s.items ? h('td', { class: 'num' }, String(c.wrecks)) : null))));
}
export function cupTable(table: readonly CupEntry[], meId: number): HTMLElement {
  return h('table', { class: 'results' }, h('thead', {}, h('tr', {}, ...['', 'Name', 'Rennen', 'Punkte'].map((t) => h('th', {}, t)))), h('tbody', {}, ...table.map((c, i) => h('tr', { class: c.id === meId ? 'me' : '' },
    h('td', { class: 'pos' }, String(i + 1)), h('td', { class: 'who' }, h('em', { style: `background:${hex(c.color)}` }), c.name, h('small', {}, getCar(c.specId).name)),
    h('td', { class: 'num' }, `+${c.last}`), h('td', { class: 'num strong' }, String(c.points))))));
}
