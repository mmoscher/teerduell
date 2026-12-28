/** Rooms: create, join, lobby, race, results, reconnect. */
import { getCar, getTrack } from '../shared/content';
import type { RaceSetup, RaceState, RoomInfo } from '../shared/types';
import { BOTS_MAX, CODE_LENGTH, LAPS_MAX, NAME_MAX, CHAT_MAX, cleanCode, cleanName } from '../shared/room/protocol';
import type { App } from './app';
import { audio } from './audio';
import { hasWakeLock, keepAwake, share } from './device';
import { OnlineRace } from './game';
import { earn, loadoutOf, rewardFor } from './garage';
import { garageScreen, rewardLine } from './garageScreen';
import { roomLink } from './logic';
import { NetClient, NetError, NetRace, type NetErrorKind, type Profile } from './net/client';
import { chosenCar, COLORS, frame, resultTable, trackScreen, type Screen } from './screens';
import { saveSettings, settings } from './store';
import { button, h, hex, stepper } from './ui/dom';
import { Minimap } from './ui/minimap';
import { qrSvg } from './ui/qr';

/** Retrying cannot help with these. */
const FINAL: readonly NetErrorKind[] = ['full', 'racing', 'version', 'host-gone'];
const HOST_GONE = 'Der Gastgeber ist nicht mehr da.';
const RETRIES = 6;
const LAST_ROOM = 'teerduell.raum';
const remember = (code: string | null) => { try { if (code) sessionStorage.setItem(LAST_ROOM, code); else sessionStorage.removeItem(LAST_ROOM); } catch { /* private mode */ } };
const remembered = () => { try { return sessionStorage.getItem(LAST_ROOM); } catch { return null; } };
const explain = (e: unknown) => (e instanceof NetError ? e.message : 'Die Verbindung hat nicht geklappt. Bitte versuche es noch einmal.');

export class OnlineFlow {
  private client: NetClient | null = null;
  private inRace = false;
  private chat: { from: string; text: string }[] = [];
  private refresh: (() => void) | null = null;
  /** Raised by every new attempt, so late answers of old ones are ignored. */
  private attempt = 0;

  constructor(private readonly app: App) {}
  get racing(): boolean { return this.inRace; }
  get connected(): boolean { return this.client !== null; }
  get isHost(): boolean { return this.client?.isHost ?? false; }
  debug(): object | null { const c = this.client; return c && { code: c.code, id: c.id, host: c.isHost, room: c.room, rtt: c.rtt, paused: c.paused }; }

  private profile(): Profile { const car = chosenCar(); return { name: cleanName(settings.name), ...car, loadout: loadoutOf(car.specId) }; }

  /** Entry screen; a code from the link is filled in. */
  open(code = '', problem = ''): void {
    if (this.client) { this.lobby(); return; }
    const status = h('p', { class: `status ${problem ? 'error' : ''}`, role: 'alert' }, problem);
    const name = h('input', { type: 'text', id: 'name', maxlength: String(NAME_MAX), autocomplete: 'nickname', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done', 'data-f': 'x' });
    name.value = settings.name;
    name.addEventListener('change', () => { saveSettings({ name: cleanName(name.value) }); name.value = settings.name; });
    const codeIn = h('input', { type: 'text', id: 'code', class: 'code-in', maxlength: '12', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', inputmode: 'text', enterkeyhint: 'go', placeholder: 'ABCDE', 'data-f': code ? 'first' : 'x' });
    codeIn.value = code.slice(0, 12).toUpperCase();
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH); });
    const car = button('', () => this.app.chooseCar(() => this.open(codeIn.value), 'Fertig'), { class: 'car-pick' });
    const c = chosenCar(); car.append(h('em', { style: `background:${hex(c.color)}` }), getCar(c.specId).name, h('small', {}, 'ändern'));
    const busy = (on: boolean, text = '') => { el.classList.toggle('busy', on); for (const b of el.querySelectorAll<HTMLButtonElement>('.net-act')) b.disabled = on; status.className = 'status'; status.textContent = text; };
    const go = async (text: string, connect: () => Promise<NetClient>) => {
      saveSettings({ name: cleanName(name.value) });
      const mine = ++this.attempt; busy(true, text);
      try {
        const client = await connect();
        if (mine !== this.attempt) { client.disconnect(); return; }
        this.attach(client); this.lobby();
      } catch (e) {
        if (mine !== this.attempt) return;
        busy(false); status.className = 'status error'; status.textContent = explain(e); audio.uiError();
      }
    };
    const join = (value: string) => {
      const clean = cleanCode(value);
      if (!clean) { status.className = 'status error'; status.textContent = `Ein Raumcode hat ${CODE_LENGTH} Zeichen, zum Beispiel K7PXM.`; audio.uiError(); codeIn.focus(); return; }
      codeIn.blur(); void go(`Raum ${clean} wird gesucht …`, () => NetClient.join(clean, this.profile()));
    };
    const old = remembered();
    const screen = frame('online', 'Online', () => { this.attempt++; this.clearLink(); this.app.title(); }, [
      h('div', { class: 'panel form' }, h('label', { for: 'name' }, 'Dein Name'), name, h('span', { class: 'label' }, 'Dein Auto'), car),
      h('form', { class: 'panel form', novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); join(codeIn.value); } }, h('label', { for: 'code' }, 'Raumcode'), codeIn,
        h('button', { type: 'submit', class: 'btn go net-act', 'data-f': 'x' }, 'Beitreten'),
        old && old !== codeIn.value ? button(`Zurück in Raum ${old}`, () => join(old), { class: 'net-act' }) : null),
      h('div', { class: 'panel form' }, h('span', { class: 'label' }, 'Eigener Raum'), h('p', { class: 'hint' }, 'Du bekommst einen Code, mit dem bis zu sieben andere beitreten.'),
        button('Raum erstellen', () => void go('Raum wird geöffnet …', () => NetClient.host(this.profile())), { class: 'go net-act', first: !code })),
      status,
    ], [], 'online');
    const el = screen.el;
    this.app.go(screen);
  }
  /** The code leaves the address bar once it has been used. */
  private clearLink(): void {
    const u = new URL(location.href);
    if (u.searchParams.has('raum')) { u.searchParams.delete('raum'); history.replaceState(null, '', u); }
  }

  private attach(client: NetClient): void {
    this.client = client; this.chat = []; this.inRace = false;
    const mine = <T>(f: (m: T) => void) => (m: T) => { if (this.client === client) f(m); };
    // raceStart first: somebody who rejoins gets it right away.
    client.on('raceStart', mine((m) => this.race(m.setup)));
    client.on('room', mine(() => this.refresh?.()));
    client.on('chat', mine((m) => { this.chat = [...this.chat, m].slice(-40); this.refresh?.(); if (this.inRace) this.app.current?.hud.message(`${m.from}: ${m.text}`, 4); }));
    client.on('error', mine((m) => { this.app.current?.hud.message(m.message); }));
    client.on('pause', mine((m) => this.app.current?.hud.notice(m.paused ? 'Pause: Das Gerät des Gastgebers ist gerade nicht aktiv.' : null)));
    client.on('close', mine((m) => {
      const { code } = client; this.drop();
      if (m.reason === 'connection-lost' && !client.isHost) this.reconnect(code, m.message); else { remember(null); this.app.endRace(); this.open('', m.message); }
    }));
    this.distinctColor(client);
    remember(client.isHost ? null : client.code);
    this.clearLink(); keepAwake(true);
  }
  /** Two cars of the same colour are hard to tell apart; the later arrival gets a free one. */
  private distinctColor(client: NetClient): void {
    const r = client.room, me = r?.players.find((p) => p.id === client.id);
    if (!r || !me || r.racing) return;
    const near = (a: number, b: number) => [16, 8, 0].reduce((s, k) => s + Math.abs(((a >> k) & 255) - ((b >> k) & 255)), 0) < 90;
    const taken = r.players.filter((p) => p !== me).map((p) => p.color);
    if (!taken.some((c) => near(c, me.color))) return;
    const color = COLORS.find((c) => !taken.some((t) => near(t, c)));
    if (color !== undefined) client.send({ t: 'profile', color });
  }
  private drop(): void { this.client = null; this.inRace = false; this.refresh = null; keepAwake(false); }
  leave(): void { this.client?.disconnect(); this.drop(); remember(null); this.app.title(); }

  /** Tries a few times on its own; the seat in the race is kept meanwhile. */
  private reconnect(code: string, why: string): void {
    this.app.endRace();
    const mine = ++this.attempt, status = h('p', { class: 'status', role: 'status' });
    const again = button('Wieder verbinden', () => this.reconnect(code, why), { class: 'go', first: true });
    const quit = () => { this.attempt++; remember(null); this.app.title(); };
    again.hidden = true;
    const head = h('div', {}, h('p', {}, why), h('p', { class: 'hint' }, 'Dein Auto fährt solange von selbst weiter.')), quitButton = button('Aufgeben', quit);
    this.app.go(frame('reconnect', 'Unterbrochen', quit, [h('div', { class: 'panel' }, head, status)], [again, quitButton], 'dialog'));
    const attempt = async (n: number): Promise<void> => {
      if (mine !== this.attempt) return;
      status.className = 'status'; status.textContent = `Neuer Versuch ${n} von ${RETRIES} …`;
      try {
        const client = await NetClient.join(code, this.profile());
        if (mine !== this.attempt) { client.disconnect(); return; }
        this.attach(client);
        // Leave time for the raceStart that follows when the race still runs.
        setTimeout(() => { if (this.client === client && !this.inRace) this.lobby(); }, 300);
      } catch (e) {
        if (mine !== this.attempt) return;
        if (e instanceof NetError && e.kind === 'host-gone') { remember(null); status.className = 'status error'; status.textContent = HOST_GONE; head.hidden = true; quitButton.textContent = 'Hauptmenü'; quitButton.classList.add('go'); quitButton.focus(); return; }
        if (n >= RETRIES || (e instanceof NetError && FINAL.includes(e.kind))) { status.className = 'status error'; status.textContent = explain(e); again.hidden = false; again.focus(); return; }
        setTimeout(() => void attempt(n + 1), 1200 + n * 800);
      }
    };
    void attempt(1);
  }

  private race(setup: RaceSetup): void {
    const client = this.client!;
    this.refresh = null; this.inRace = true;
    // Everybody shows exactly the table the host sent, not the own picture of the race.
    let table: RaceState | null = null; const off = client.on('raceEnd', (m) => { table = m.state; off(); });
    this.app.run(setup.trackId, new OnlineRace(new NetRace(client, setup), client.id), { net: client, onEnd: (s) => this.results(table ?? s) });
    if (client.paused) this.app.current?.hud.notice('Pause: Das Gerät des Gastgebers ist gerade nicht aktiv.');
  }
  private results(s: RaceState): void {
    this.inRace = false;
    const id = this.client?.id ?? -1, me = s.cars.find((c) => c.id === id), paid = me ? rewardFor(s, id, getTrack(s.trackId).difficulty) : 0;
    if (paid) earn(paid);
    const back = () => { this.app.endRace(); if (this.client) this.lobby(); };
    this.app.go(frame('results', me?.finishTime != null ? `Platz ${me.place}` : 'Rennen beendet', undefined, [h('div', { class: 'panel' }, resultTable(s, id)), h('div', { class: 'after' }, paid ? rewardLine(paid) : null)], [button('Zurück zur Lobby', back, { class: 'go', first: true }), button('Garage', () => { this.app.endRace(); if (this.client) this.garage(); else this.app.title(); })], 'dialog wide'));
  }

  /** Tells the room what the car looks like now. */
  private sendCar(): void { const { specId, color } = chosenCar(); this.client?.send({ t: 'profile', specId, color, loadout: loadoutOf(specId) }); }
  private garage(): void { this.refresh = null; this.app.go(garageScreen(this.app, () => { this.sendCar(); this.lobby(); })); }

  lobby(): void {
    const client = this.client; if (!client) { this.open(); return; }
    const link = roomLink(location.href, client.code), host = client.isHost;
    const room = (): RoomInfo => client.room!;
    const players = h('ul', { class: 'players' }), log = h('div', { class: 'chat-log', role: 'log' }), track = h('div', { class: 'lobby-track' });
    const shared = h('span', { class: 'shared', role: 'status' });
    const qr = qrSvg(link);
    const set = (m: { laps?: number; bots?: number; trackId?: string; items?: boolean; tuning?: boolean }) => client.send({ t: 'settings', ...m });
    const limit = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // Shown at once; the host's answer follows and corrects it if necessary.
    let { laps, bots, items, tuning } = room();
    const steps = [stepper('Runden', () => String(laps), (d) => { laps = limit(laps + d, 1, LAPS_MAX); set({ laps }); }), stepper('Computergegner', () => String(bots), (d) => { bots = limit(bots + d, 0, BOTS_MAX); set({ bots }); }),
      stepper('Items und Ausrüstung', () => (items ? 'An' : 'Aus'), () => { items = !items; set({ items }); }), stepper('Tuning', () => (tuning ? 'An' : 'Aus'), () => { tuning = !tuning; set({ tuning }); })];
    const choose = button('Strecke wählen', () => { this.refresh = null; this.app.go(trackScreen(this.app, 'lobby', (trackId) => { set({ trackId, laps: getTrack(trackId).laps }); this.lobby(); }, () => this.lobby(), room().trackId)); });
    const start = button('Rennen starten', () => client.send({ t: 'start' }), { class: 'go', first: true });
    const ready = button('Bereit', () => { const me = room().players.find((p) => p.id === client.id); client.send({ t: 'ready', ready: !me?.ready }); }, { class: 'go', first: true });
    const text = h('input', { type: 'text', maxlength: String(CHAT_MAX), placeholder: 'Nachricht', 'aria-label': 'Nachricht', enterkeyhint: 'send', autocomplete: 'off', 'data-f': 'x' });
    const say = (e: Event) => { e.preventDefault(); const t = text.value.trim(); if (t) client.send({ t: 'chat', text: t }); text.value = ''; };
    const screen: Screen = frame('lobby', 'Raum', () => this.confirmLeave(), [
      h('div', { class: 'panel code-panel' }, h('div', { class: 'code-row' }, h('div', {}, h('span', { class: 'label' }, 'Raumcode'), h('output', { class: 'code' }, client.code)), qr),
        button('Link teilen', () => void share(`Fahr mit! Raumcode ${client.code}`, link).then((r) => { shared.textContent = r === 'copied' ? 'Link kopiert' : r === 'failed' ? link : ''; }), { class: 'share' }), shared,
        h('p', { class: 'hint' }, host ? `Das Rennen läuft auf deinem Gerät. Lass diese Seite offen${hasWakeLock() ? '' : ' und den Bildschirm an'}, sonst pausiert es für alle.` : 'QR-Code scannen oder Code eintippen, um dazuzukommen.')),
      h('div', { class: 'panel players-panel' }, h('h2', {}, 'Fahrerfeld'), players, button('Mein Auto ändern', () => { this.refresh = null; this.app.chooseCar(() => { this.sendCar(); this.lobby(); }, 'Fertig'); }), button('Garage', () => this.garage())),
      h('div', { class: 'panel' }, track, host ? choose : null, ...(host ? steps.map((s) => s.el) : [])),
      h('div', { class: 'panel chat' }, h('h2', {}, 'Chat'), log, h('form', { onsubmit: say }, text, h('button', { type: 'submit', class: 'btn', 'data-f': 'x' }, 'Senden'))),
    ], [host ? start : ready], 'lobby');
    let shownTrack = '', shownChat = -1;
    this.refresh = () => {
      const r = room(), others = r.players.filter((p) => !p.host), waiting = others.filter((p) => !p.ready).length;
      players.replaceChildren(...r.players.map((p) => h('li', { class: p.id === client.id ? 'me' : '' }, h('em', { style: `background:${hex(p.color)}` }), h('span', { class: 'who' }, p.name), h('small', {}, getCar(p.specId).name), h('b', { class: p.host || p.ready ? 'ok' : '' }, p.host ? 'Gastgeber' : p.ready ? 'Bereit' : 'Wartet'))));
      if (host) { ({ laps, bots, items, tuning } = r); steps.forEach((s) => s.refresh()); }
      const key = `${r.trackId}/${r.laps}/${r.bots}/${r.items}/${r.tuning}`;
      if (key !== shownTrack) {
        shownTrack = key; const t = getTrack(r.trackId);
        track.replaceChildren(new Minimap(r.trackId, 150, 100, { edge: 'rgba(0,0,0,.35)' }).canvas, h('div', {}, h('h2', {}, t.name), host ? null : h('p', {}, `${r.laps} ${r.laps === 1 ? 'Runde' : 'Runden'}`), host ? null : h('p', {}, `${r.bots} Computergegner`), host ? null : h('p', {}, `Items und Ausrüstung: ${r.items ? 'an' : 'aus'}`), host ? null : h('p', {}, `Tuning: ${r.tuning ? 'an' : 'aus'}`)));
      }
      if (this.chat.length !== shownChat) { shownChat = this.chat.length; log.replaceChildren(...this.chat.map((m) => h('p', {}, h('b', {}, m.from), ` ${m.text}`))); log.scrollTop = log.scrollHeight; }
      const me = r.players.find((p) => p.id === client.id);
      ready.textContent = me?.ready ? 'Doch nicht bereit' : 'Bereit'; ready.classList.toggle('done', !!me?.ready);
      start.textContent = waiting ? `Rennen starten (${waiting} noch nicht bereit)` : 'Rennen starten';
      start.classList.toggle('soft', waiting > 0);
    };
    this.refresh();
    this.app.go(screen);
  }
  private confirmLeave(): void {
    if (!this.isHost || (this.client?.room?.players.length ?? 1) < 2) { this.leave(); return; }
    this.refresh = null;
    this.app.go(frame('confirm', 'Raum schließen', () => this.lobby(), [h('div', { class: 'panel' }, h('p', {}, 'Du bist Gastgeber. Wenn du gehst, endet der Raum für alle.'))], [button('Im Raum bleiben', () => this.lobby(), { class: 'go', first: true }), button('Raum schließen', () => this.leave())], 'dialog'));
  }
}
