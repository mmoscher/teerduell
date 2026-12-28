/** Garage: turntable, parts, gear and paint. */
import { CARS, getCar } from '../shared/content';
import { COOLDOWNS, GEAR, PARTS } from '../shared/content/garage';
import { GEAR_SLOTS, ITEM_KINDS, MAX_GEAR_LEVEL, MAX_PART_LEVEL, PART_IDS, type GearSlot, type ItemKind, type PartId } from '../shared/types';
import type { App } from './app';
import { audio } from './audio';
import { buyGear, buyPart, garage, gearPrice, loadoutOf, money, mountGear, offer, partPrice, saveGarage, statsOf, type CarStats } from './garage';
import { chosenCar, frame, swatches, type Screen } from './screens';
import { saveSettings } from './store';
import { button, h } from './ui/dom';
import { SLOT_NAMES } from './ui/gear';
import { icon } from './ui/icons';
import { vibrate } from './ui/touch';

type Tab = 'parts' | GearSlot | 'paint';
const TABS: readonly [Tab, string][] = [['parts', 'Teile'], ['front', SLOT_NAMES.front], ['rear', SLOT_NAMES.rear], ['special', SLOT_NAMES.special], ['paint', 'Lack']];
const BARS: readonly [keyof CarStats, string, lo: number, hi: number][] = [['top', 'Tempo', 38, 72], ['accel', 'Antritt', 6, 19], ['grip', 'Haftung', 0.45, 1.25], ['handling', 'Lenkung', 0.9, 3.7], ['armour', 'Panzerung', -0.03, 0.5], ['nitro', 'Nitro', 0.6, 1.5]];

export function purse(): HTMLElement { return h('div', { class: 'purse', 'aria-label': `${money(garage.money)} Kronkorken` }, icon('cap'), h('b', {}, money(garage.money))); }
/** "+340 Kronkorken" for the results; the money is already in the purse. */
export function rewardLine(n: number): HTMLElement {
  return h('p', { class: 'reward' }, icon('cap'), h('strong', {}, `+${money(n)}`), ' Kronkorken', h('small', {}, `Guthaben ${money(garage.money)}`));
}
const pips = (n: number, of: number) => h('span', { class: 'pips', 'aria-label': `Stufe ${n} von ${of}` }, ...Array.from({ length: of }, (_, i) => h('i', { class: i < n ? 'on' : '' })));

let tab: Tab = 'parts';
export function garageScreen(app: App, back: () => void): Screen {
  let car = chosenCar().specId, part: PartId = 'engine', kind: ItemKind = 'bolts';
  const canvas = h('canvas', { class: 'car-preview' }), name = h('h2'), bars = h('div', { class: 'g-bars' }), list = h('div', { class: 'g-list' });
  const status = h('p', { class: 'g-status', role: 'status' });
  const tabs = TABS.map(([t, label]) => button(label, () => { tab = t; if (t !== 'parts' && t !== 'paint') kind = garage.cars[car]!.gear[t] ?? ITEM_KINDS.find((k) => GEAR[k].slot === t)!; status.textContent = ''; list.scrollTop = 0; refresh(); }, { class: 'g-tab', first: t === tab }));
  const step = (d: number) => { const i = CARS.findIndex((c) => c.id === car); car = CARS[(i + d + CARS.length) % CARS.length]!.id; saveSettings({ specId: car }); status.textContent = ''; refresh(); };

  /** Runs a purchase; a refusal says what is missing. */
  const buy = (price: number | null, act: () => boolean, done: string) => {
    if (act()) { saveGarage(); audio.coins(); vibrate(30); status.className = 'g-status good'; status.textContent = done; }
    else { audio.uiError(); status.className = 'g-status bad'; status.textContent = price === null ? '' : `Dir fehlen ${money(price - garage.money)} Kronkorken.`; }
    refresh();
  };
  const priceButton = (label: string, price: number | null, act: () => boolean, done: string) => {
    const state = offer(garage, price);
    if (state === 'max') return h('span', { class: 'g-badge max' }, 'Voll ausgebaut');
    const b = button(h('span', { class: 'g-price' }, h('small', {}, label), h('span', {}, icon('cap'), money(price!))), () => buy(price, act, done), { class: `g-buy ${state}` });
    if (state === 'expensive') b.setAttribute('aria-disabled', 'true');
    return b;
  };
  const row = (key: string, on: boolean, glyph: Node, title: string, extra: Node, info: string, choose: () => void, acts: Node[]) => {
    const pick = button(h('span', { class: 'g-in' }, glyph, h('span', { class: 'g-text' }, h('strong', {}, title), extra, h('small', {}, info))), choose, { class: 'g-pick' });
    pick.dataset.key = key;
    return h('div', { class: `g-row ${on ? 'sel' : ''}` }, pick, h('div', { class: 'g-acts' }, ...acts));
  };
  const partRows = () => PART_IDS.map((p) => {
    const l = garage.cars[car]!.parts[p], price = partPrice(garage, car, p);
    return row(p, p === part, icon(p), PARTS[p].name, pips(l, MAX_PART_LEVEL), PARTS[p].blurb, () => { part = p; refresh(); },
      [priceButton(l === 0 ? 'Einbauen' : `Stufe ${l + 1}`, price, () => { part = p; return buyPart(garage, car, p); }, `${PARTS[p].name}: Stufe ${l + 1} eingebaut.`)]);
  });
  const gearRows = (slot: GearSlot) => ITEM_KINDS.filter((k) => GEAR[k].slot === slot).map((k) => {
    const g = GEAR[k], l = garage.gear[k] ?? 0, mounted = garage.cars[car]!.gear[slot] === k, price = gearPrice(garage, k);
    const act = () => { kind = k; return buyGear(garage, car, k); };
    return row(k, k === kind, icon(k), g.name, pips(l, MAX_GEAR_LEVEL), g.blurb, () => { kind = k; refresh(); }, l === 0
      ? [priceButton('Kaufen', price, act, `${g.name} gekauft und montiert.`)]
      : [button(mounted ? 'Montiert' : 'Montieren', () => { kind = k; mountGear(garage, car, k); saveGarage(); status.className = 'g-status'; status.textContent = mounted ? `${g.name} abgebaut.` : `${g.name} montiert.`; refresh(); }, { class: `g-mount ${mounted ? 'on' : ''}` }),
        priceButton(`Stufe ${l + 1}`, price, act, `${g.name}: Stufe ${l + 1}.`)]);
  });
  const bar = (label: string, now: number, then: number, text: string) => {
    const c = (v: number) => Math.min(1, Math.max(0.04, v)).toFixed(3);
    return h('div', { class: 'stat' }, h('span', {}, label), h('div', { class: 'track' }, then > now ? h('i', { class: 'next', style: `transform:scaleX(${c(then)})` }) : null, h('i', { style: `transform:scaleX(${c(now)})` })), h('em', {}, text));
  };
  const drawBars = () => {
    const parts = garage.cars[car]!.parts, spec = getCar(car);
    if (tab === 'parts' || tab === 'paint') {
      const now = statsOf(spec, parts), next = tab === 'parts' && parts[part] < MAX_PART_LEVEL ? statsOf(spec, { ...parts, [part]: parts[part] + 1 }) : now;
      bars.replaceChildren(...BARS.map(([k, label, lo, hi]) => {
        const f = (v: number) => (v - lo) / (hi - lo), gain = k === 'armour' ? next[k] - now[k] : next[k] / now[k] - 1;
        return bar(label, f(now[k]), f(next[k]), gain > 1e-6 ? `+${(gain * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '');
      }));
      return;
    }
    const g = GEAR[kind], l = garage.gear[kind] ?? 0, now = l ? g.ammo[l - 1]! : 0, next = g.ammo[l] ?? now, top = g.ammo[2];
    bars.replaceChildren(h('p', { class: 'g-about' }, h('strong', {}, g.name), ` ${g.blurb}`), bar('Munition', now / top, next / top, next > now ? `${now} → ${next}` : String(now)),
      h('p', { class: 'g-about' }, kind === 'bolts' ? 'Taste halten für Dauerfeuer.' : COOLDOWNS[kind] === 1 ? 'Jede Sekunde einsetzbar.' : `Alle ${COOLDOWNS[kind].toLocaleString('de-DE')} Sekunden einsetzbar.`, ' Höhere Stufen wirken stärker.'));
  };
  const refresh = () => {
    const old = document.activeElement as HTMLElement | null, key = old?.dataset.key, inRow = old?.closest('.g-row'), at = inRow ? [...list.querySelectorAll('.g-row')].indexOf(inRow) : -1;
    name.textContent = getCar(car).name;
    tabs.forEach((b, i) => { b.classList.toggle('sel', TABS[i]![0] === tab); b.setAttribute('aria-pressed', String(TABS[i]![0] === tab)); });
    list.replaceChildren(...(tab === 'parts' ? partRows() : tab === 'paint' ? [h('p', { class: 'hint' }, 'Lack kostet nichts und gilt nur für dieses Auto.'), swatches(car)] : gearRows(tab)));
    drawBars();
    const p = s.el.querySelector('.purse')!; p.replaceWith(purse());
    if (at >= 0) (key ? list.querySelector<HTMLElement>(`[data-key="${key}"]`) : list.querySelectorAll('.g-row')[at]?.querySelector<HTMLElement>('.g-acts .btn'))?.focus({ preventScroll: true });
  };
  const s = frame('garage', 'Garage', back, [
    h('div', { class: 'panel g-car' }, h('div', { class: 'g-stage' }, canvas, h('div', { class: 'g-title' }, button('◀', () => step(-1), { class: 'g-arrow', label: 'Vorheriges Auto' }), name, button('▶', () => step(1), { class: 'g-arrow', label: 'Nächstes Auto' }))), bars),
    h('div', { class: 'g-side' }, h('div', { class: 'g-tabs' }, ...tabs), status, list),
  ], [], 'garage');
  s.el.querySelector('.bar-top')!.append(purse());
  if (tab !== 'parts' && tab !== 'paint') kind = garage.cars[car]!.gear[tab] ?? kind;
  if (GEAR_SLOTS.includes(tab as GearSlot) && GEAR[kind].slot !== tab) kind = ITEM_KINDS.find((k) => GEAR[k].slot === tab)!;
  refresh();
  return { ...s, frame: (dt) => { const c = chosenCar(); app.preview.draw(app.stage, dt, canvas, c.specId, c.color, loadoutOf(c.specId).gear); } };
}
