import { CARS, CUPS, getTrack, TRACKS } from '../shared/content';
import { NO_INPUT, type RaceSetup, type RaceState } from '../shared/types';
import { audio } from './audio';
import { keepAwake, lockLandscape } from './device';
import { Game, LocalRace, type RaceSource } from './game';
import { earn, loadoutOf, rewardFor, TIME_TRIAL_REWARD } from './garage';
import { garageScreen, rewardLine } from './garageScreen';
import { helpScreen } from './help';
import { InputManager } from './input';
import { addCupRace, formatTime, type CupEntry, type GhostLap } from './logic';
import type { NetClient } from './net/client';
import { OnlineFlow } from './online';
import { CarPreview } from './render/preview';
import { RaceView } from './render/raceView';
import { currentTier, isTouchDevice, Stage } from './render/stage';
import { carScreen, chosenCar, cupTable, frame, resultTable, settingsScreen, steerStepper, titleScreen, trackScreen, type Screen } from './screens';
import { recordTimes, recordTrophy, saveGhost, saveSettings, settings } from './store';
import { button, h } from './ui/dom';
import { focusFirst, navigate } from './ui/nav';
import { requestTilt } from './ui/touch';

const RIVALS = ['Kurbel-Kalle', 'Rita Reifen', 'Benzin-Bodo', 'Schotter-Silke', 'Tempo-Timo', 'Kuppel-Karla', 'Vollgas-Volker', 'Auspuff-Anni'];
const ME = 100;
const randomSeed = () => 1 + Math.floor(Math.random() * 2 ** 30);

export class App {
  readonly stage: Stage;
  readonly preview = new CarPreview();
  readonly input = new InputManager();
  private readonly layer = h('div', { class: 'layer' });
  private readonly rotate: HTMLElement;
  private screen: Screen | null = null;
  private game: Game | null = null;
  private menu: { view: RaceView; race: LocalRace } | null = null;
  private menuTimer = 0; private menuDt = 0;
  private touch = isTouchDevice();
  private last = performance.now();
  private rebuild = false;
  private readonly flow: OnlineFlow;

  constructor(private readonly root: HTMLElement) {
    if (!settings.name) saveSettings({ name: `Fahrer ${10 + Math.floor(Math.random() * 90)}` });
    this.stage = new Stage(root);
    this.rotate = h('div', { class: 'rotate' }, h('div', { class: 'phone' }), h('p', {}, 'Bitte Gerät drehen'), h('small', {}, 'Rennen fährst du im Querformat.'));
    root.append(this.layer, this.rotate);
    this.flow = new OnlineFlow(this);
    document.body.classList.toggle('touch-device', this.touch);
    this.stage.onRestored = () => { this.rebuild = true; };
    this.stage.onTooSlow = () => this.applyTier();

    this.input.onNav = (a) => {
      audio.unlock(); document.body.classList.add('kbd');
      const s = this.screen; if (!s) return;
      if (a === 'back') { if (s.back) { audio.uiBack(); s.back(); } return; }
      const before = document.activeElement;
      navigate(s.el, a);
      if (a !== 'ok' && document.activeElement !== before) audio.uiMove();
    };
    this.input.onPause = () => this.pause();
    this.input.onCamera = () => this.game?.camera();
    this.input.onFocusLost = () => { this.game?.touch?.release(); if (this.game && !this.flow.racing) this.pause(); };
    document.addEventListener('visibilitychange', () => audio.setSuspended(document.hidden));
    // iOS forgets the permission for the sensor with every reload and grants it only inside a tap.
    let asked = false;
    window.addEventListener('click', () => { if (!asked && this.touch && settings.steering === 'neigen') { asked = true; void requestTilt(); } });
    // iOS unlocks sound only inside a finished touch or click.
    for (const t of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click']) window.addEventListener(t, () => audio.unlock(), { passive: true });
    window.addEventListener('pointerdown', (e) => {
      document.body.classList.remove('kbd');
      if (e.pointerType === 'touch' && !this.touch) { this.touch = true; document.body.classList.add('touch-device'); }
      if (e.pointerType === 'touch' && this.game && !this.screen) this.game.showTouch();
    }, { passive: true });
    window.addEventListener('keydown', () => { if (this.input.racing) this.game?.hideTouch(); });
    root.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest?.('.btn, .step-arrow')) audio.uiOk(); });
    // No pinch zoom and no long-press menu in the game.
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('contextmenu', (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });

    Object.assign(window, { __teerduell: {
      state: (): RaceState | null => this.game?.source.view ?? null,
      screen: (): string => this.screen?.name ?? (this.game ? 'race' : ''),
      online: () => this.flow.debug(),
    } });
    this.title();
    const code = new URLSearchParams(location.search).get('raum');
    if (code) this.flow.open(code);
    requestAnimationFrame(this.loop);
  }

  // ---- screens ----
  go(s: Screen | null): void {
    this.screen?.dispose?.();
    this.screen = s;
    this.layer.replaceChildren(...(s ? [s.el] : []));
    this.layer.className = `layer ${this.game ? 'over-race' : ''} ${s ? `is-${s.name}` : 'empty'}`;
    this.game?.el.classList.toggle('covered', !!s);
    this.input.setRacing(!s && !!this.game);
    if (s) focusFirst(s.el); else (document.activeElement as HTMLElement | null)?.blur();
  }
  title(): void { this.endRace(); keepAwake(false); this.go(titleScreen(this)); }
  online(): void { this.endRace(); this.flow.open(); }
  get hasGame(): boolean { return this.game !== null; }

  // ---- races ----
  /** Starts a race from any source and shows it. */
  run(trackId: string, source: RaceSource, o: { solo?: boolean; net?: NetClient; onEnd(s: RaceState, g: GhostLap | null): void }): void {
    this.endRace(); this.stopMenu();
    keepAwake(true); lockLandscape(true);
    const net = o.net;
    this.game = new Game(this.stage, this.input, {
      trackId, source, solo: !!o.solo, ...(net ? { net } : {}), onPause: () => this.pause(),
      onEnd: (s, g) => { if (this.game) this.game.paused = true; o.onEnd(s, g); },
    }, this.touch);
    this.root.insertBefore(this.game.el, this.layer);
    this.go(null);
  }
  endRace(): void {
    if (!this.game) return;
    this.game.dispose(); this.game = null; lockLandscape(false); keepAwake(this.flow.connected);
    audio.playMusic('menu', 3);
  }
  get current(): Game | null { return this.game; }

  private pause(): void {
    const g = this.game; if (!g || this.screen) return;
    g.paused = true; g.touch?.release();
    this.go(this.pauseScreen());
  }
  private pauseScreen(): Screen {
    const online = this.flow.racing;
    const resume = () => { if (!this.game) return; this.game.paused = false; this.game.refreshTouch(); this.go(null); };
    return { ...frame('pause', 'Pause', resume, [
      h('div', { class: 'menu' }, online ? h('p', { class: 'hint' }, 'Das Rennen läuft für alle weiter.') : null,
        button('Weiterfahren', resume, { class: 'big accent', first: true }),
        online ? null : button('Neu starten', () => this.restart(), { class: 'big' }),
        this.touch ? steerStepper() : null,
        button('Einstellungen', () => this.go(settingsScreen(this, () => this.go(this.pauseScreen()))), { class: 'big' }),
        button('Hilfe', () => this.go(helpScreen(() => this.go(this.pauseScreen()))), { class: 'big' }),
        online ? button(this.flow.isHost ? 'Raum für alle schließen' : 'Raum verlassen', () => this.flow.leave(), { class: 'big' }) : button('Rennen verlassen', () => this.title(), { class: 'big' })),
    ], [], 'dialog') };
  }
  private restart: () => void = () => {};

  private setup(trackId: string, bots: number, laps: number | undefined, seed: number, names: readonly number[] = [], solo = false): RaceSetup {
    const shift = names[0] ?? seed % 8, car = chosenCar();
    // Rivals drive the other models, so the own car is easy to spot.
    const others = CARS.filter((c) => c.id !== car.specId);
    const drivers: RaceSetup['drivers'] = Array.from({ length: bots }, (_, i) => {
      const spec = others[(shift + i) % others.length]!;
      return { id: i + 1, name: RIVALS[(shift + i) % RIVALS.length]!, specId: spec.id, color: spec.color, isBot: true };
    });
    drivers.push({ id: ME, name: settings.name, ...car, isBot: false, loadout: loadoutOf(car.specId) });
    return { trackId, seed, drivers, items: !solo && settings.items, tuning: !solo && settings.tuning, ...(laps ? { laps } : {}) };
  }

  /** Pays the reward once and returns the line for the results. */
  private pay(s: RaceState, trackId: string): HTMLElement { const n = rewardFor(s, ME, getTrack(trackId).difficulty); earn(n); return rewardLine(n); }
  /** Opens the garage on top of a results screen; the race behind it ends. */
  private garageFrom(back: () => void): void { this.endRace(); this.go(garageScreen(this, back)); }

  startSingle(trackId: string, laps: number, bots: number): void {
    this.restart = () => this.startSingle(trackId, laps, bots);
    this.run(trackId, new LocalRace(this.setup(trackId, bots, laps, randomSeed()), ME), {
      onEnd: (s) => {
        const me = s.cars.find((c) => c.id === ME)!, lap = me.lapTimes.length ? Math.min(...me.lapTimes) : null;
        const rec = recordTimes(trackId, me.specId, lap, null, laps), paid = this.pay(s, trackId);
        const show = () => this.go(frame('results', me.finishTime !== null ? `Platz ${me.place}` : 'Nicht im Ziel', () => this.title(), [
          h('div', { class: 'panel' }, resultTable(s, ME)), h('div', { class: 'after' }, paid, rec.lap ? h('p', { class: 'record' }, `Neue beste Runde: ${formatTime(lap)}`) : null),
        ], [button('Noch einmal', () => this.restart(), { class: 'go', first: true }), button('Garage', () => this.garageFrom(show)), button('Andere Strecke', () => { this.endRace(); this.go(trackScreen(this, 'single')); }), button('Hauptmenü', () => this.title())], 'dialog wide'));
        show();
      },
    });
  }

  startTimeTrial(trackId: string): void {
    this.restart = () => this.startTimeTrial(trackId);
    this.run(trackId, new LocalRace(this.setup(trackId, 0, undefined, 1, [], true), ME), {
      solo: true, onEnd: (s, ghost) => {
        const me = s.cars.find((c) => c.id === ME)!, lap = me.lapTimes.length ? Math.min(...me.lapTimes) : null;
        const rec = recordTimes(trackId, me.specId, lap, me.finishTime, s.laps);
        if (ghost) saveGhost(trackId, ghost);
        if (me.finishTime !== null) earn(TIME_TRIAL_REWARD);
        this.go(frame('results', 'Im Ziel', () => this.title(), [
          h('div', { class: 'panel times' },
            h('p', { class: 'total' }, h('span', {}, 'Gesamtzeit'), h('strong', {}, formatTime(me.finishTime)), rec.race ? h('em', {}, 'Bestzeit') : null),
            ...me.lapTimes.map((t, i) => h('p', {}, h('span', {}, `Runde ${i + 1}`), h('strong', {}, formatTime(t)), t === lap ? h('em', {}, rec.lap ? 'Neuer Rekord' : 'Beste') : null))),
          h('div', { class: 'after' }, me.finishTime !== null ? rewardLine(TIME_TRIAL_REWARD) : null, ghost ? h('p', { class: 'record' }, 'Dein Geisterauto fährt ab jetzt diese Runde.') : null),
        ], [button('Noch einmal', () => this.restart(), { class: 'go', first: true }), button('Andere Strecke', () => { this.endRace(); this.go(trackScreen(this, 'time')); }), button('Hauptmenü', () => this.title())], 'dialog wide'));
      },
    });
  }

  startCup(cupId: string): void { this.cupRace(cupId, 0, [], randomSeed()); }
  private cupRace(cupId: string, index: number, table: CupEntry[], seed: number): void {
    const cup = CUPS.find((c) => c.id === cupId)!, trackId = cup.trackIds[index]!;
    this.restart = () => this.cupRace(cupId, index, table, seed);
    this.run(trackId, new LocalRace(this.setup(trackId, 7, undefined, seed + index, [seed % 8]), ME), {
      onEnd: (s) => {
        const next = addCupRace(table, s), last = index === cup.trackIds.length - 1, place = next.findIndex((e) => e.id === ME) + 1, paid = this.pay(s, trackId);
        if (last) recordTrophy(cupId, place);
        const standings = (): void => this.go(frame('cup-table', last ? `Gesamtplatz ${place}` : cup.name, undefined, [
          h('div', { class: 'panel' }, cupTable(next, ME)),
          last ? h('p', { class: 'record' }, place <= 3 ? `${['Gold', 'Silber', 'Bronze'][place - 1]} im ${cup.name}!` : `${cup.name} beendet. Für einen Pokal brauchst du Platz 3.`) : h('p', { class: 'hint' }, `${index + 1} von ${cup.trackIds.length} Rennen gefahren.`),
        ], last ? [button('Hauptmenü', () => this.title(), { class: 'go', first: true }), button('Garage', () => this.garageFrom(standings)), button('Cup wiederholen', () => this.startCup(cupId))]
          : [button(`Weiter: ${TRACKS.find((t) => t.id === cup.trackIds[index + 1])!.name}`, () => this.cupRace(cupId, index + 1, next, seed), { class: 'go', first: true }), button('Garage', () => this.garageFrom(standings)), button('Cup abbrechen', () => this.title())], 'dialog wide'));
        const me = s.cars.find((c) => c.id === ME)!;
        this.go(frame('results', me.finishTime !== null ? `Platz ${me.place}` : 'Nicht im Ziel', undefined, [h('div', { class: 'panel' }, resultTable(s, ME)), h('div', { class: 'after' }, paid)], [button('Zum Punktestand', standings, { class: 'go', first: true })], 'dialog wide'));
      },
    });
  }
  chooseCar(back: () => void, action: string): void { this.go(carScreen(this, back, action, back)); }

  // ---- settings and background ----
  private applyTier(): void { if (JSON.stringify(currentTier()) !== JSON.stringify(this.stage.tier)) { this.stage.applyQuality(); this.rebuild = true; } }
  applySettings(): void {
    this.stage.applyBrightness();
    this.applyTier();
    if (this.game) { this.game.refreshTouch(); if (this.game.view.mode !== (settings.chase ? 'chase' : 'iso')) this.game.view.toggleCamera(); }
  }
  /** A race of the computer drivers behind the menus. */
  private startMenu(): void {
    const seed = randomSeed(), track = TRACKS[seed % TRACKS.length]!;
    const drivers = CARS.slice(0, 6).map((c, i) => ({ id: i + 1, name: RIVALS[i]!, specId: c.id, color: c.color, isBot: true }));
    const race = new LocalRace({ trackId: track.id, laps: 99, seed, items: false, drivers }, -1);
    for (let i = 0; i < 40; i++) race.update(1 / 6, NO_INPUT);
    this.menu = { race, view: new RaceView(this.stage, track.id, race.view.cars, -1, 'iso') };
    this.menuTimer = 45;
  }
  private stopMenu(): void { this.menu?.view.dispose(); this.menu = null; }

  private readonly loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.rebuild && !this.stage.lost) { this.rebuild = false; this.stopMenu(); this.game?.buildView(); }
    this.input.poll(dt);
    const g = this.game;
    const upright = !!g && !this.screen && this.touch && innerHeight > innerWidth && Math.min(innerWidth, innerHeight) < 700;
    this.rotate.classList.toggle('show', upright);
    if (g) {
      // Offline the race waits until the phone has been turned.
      const hold = upright && !this.flow.racing;
      if (!hold) { g.frame(dt); this.stage.tune(dt); }
      g.render();
      return;
    }
    this.menuDt += dt;
    if (this.touch && this.menuDt < 1 / 32) return; // half the frame rate saves battery
    const step = this.menuDt; this.menuDt = 0;
    // Previews use the same canvas and are painted over by the background below.
    this.screen?.frame?.(step);
    if (!this.menu || (this.menuTimer -= step) < 0) { this.stopMenu(); this.startMenu(); }
    const m = this.menu!, idle = NO_INPUT;
    m.race.update(step, idle);
    const poses = new Map(m.race.view.cars.map((c) => [c.id, m.race.pose(c.id) ?? c]));
    m.view.update(step, m.race.view, poses, idle, [...m.race.view.cars].sort((a, b) => a.place - b.place)[2]!.id);
    m.view.render();
  };
}
