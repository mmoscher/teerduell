import { GEAR } from '../../shared/content/garage';
import { GEAR_SLOTS, TICK_RATE, type CarState, type ItemKind, type RaceState } from '../../shared/types';
import { formatTime, ranking, type Pose } from '../logic';
import { hex, h } from './dom';
import { SLOT_NAMES, type GearPanel } from './gear';
import { lettering } from './glyphs';
import { icon } from './icons';
import { Minimap } from './minimap';

export interface HudInfo { best: number | null; rpm: number; wrongWay: boolean; nitroOn: boolean; ghost: Pose | null }

/** Everything drawn over the race. Nodes are only touched when their value changes. */
export class Hud {
  readonly el: HTMLElement;
  readonly corner = h('div', { class: 'hud-corner' });
  private readonly place = h('div', { class: 'hud-place' });
  private readonly lap = h('span', { class: 'hud-lap' });
  private readonly time = h('span', { class: 'hud-time' });
  private readonly sub = h('span', { class: 'hud-sub' });
  private readonly speed = h('div', { class: 'hud-speed' });
  private readonly nitro = h('i'); private readonly damage = h('i'); private readonly rpm = h('i');
  private readonly nitroBar = h('div', { class: 'bar nitro' }, h('b', {}, 'Nitro'), h('div', { class: 'track' }, this.nitro));
  private readonly damageBar = h('div', { class: 'bar damage' }, h('b', {}, 'Schaden'), h('div', { class: 'track' }, this.damage));
  private readonly order = h('ol', { class: 'hud-order' });
  private readonly centre = h('div', { class: 'hud-centre' });
  private readonly toast = h('div', { class: 'hud-toast' });
  private readonly banner = h('div', { class: 'hud-banner', hidden: true });
  /** Wreck screen: who did it and when it goes on. */
  private readonly wreck = h('div', { class: 'hud-wreck', hidden: true });
  private readonly wreckBy = h('p'); private readonly wreckLeft = h('div', { class: 'hud-wreck-left' });
  private readonly flash = h('div', { class: 'hud-flash' });
  private readonly effects = h('div', { class: 'hud-effects' });
  private readonly outfit = h('div', { class: 'hud-outfit', hidden: true });
  private readonly find = h('div', { class: 'hud-find' });
  private readonly map: Minimap;
  private readonly seen = new Map<string, string>();
  private toastUntil = 0; private findUntil = 0; private clock = 0; private frame = 0;

  constructor(trackId: string, private readonly solo: boolean, small: boolean, private readonly gear: GearPanel | null = null) {
    this.wreck.append(lettering('Zerstört', { edge: '#12141a', fill: '#ff8a1f' }), h('div', { class: 'hud-wreck-row' }, this.wreckBy, this.wreckLeft));
    this.map = new Minimap(trackId, small ? 96 : 176, small ? 82 : 150);
    this.el = h('div', { class: `hud ${solo ? 'solo' : ''}` },
      h('div', { class: 'hud-tl' }, solo ? null : this.place, h('div', { class: 'hud-laps' }, h('small', {}, 'Runde'), this.lap)),
      h('div', { class: 'hud-tc' }, this.time, this.sub),
      h('div', { class: 'hud-tr' }, this.corner, this.map.canvas),
      solo ? null : this.order,
      h('div', { class: 'hud-dash' }, this.nitroBar, h('div', { class: 'hud-gauge' }, this.speed, h('small', {}, 'km/h'), h('div', { class: 'rpm' }, this.rpm)), this.damageBar),
      this.flash, gear?.bar, this.effects, this.centre, this.outfit, this.find, this.wreck, this.toast, this.banner);
  }

  private once(key: string, value: string | number | boolean, apply: () => void): void {
    const v = String(value); if (this.seen.get(key) !== v) { this.seen.set(key, v); apply(); }
  }
  private text(key: string, node: HTMLElement, v: string): void { this.once(key, v, () => { node.textContent = v; }); }

  update(dt: number, s: RaceState, me: CarState | undefined, o: HudInfo): void {
    this.clock += dt;
    if (me) {
      if (!this.solo) this.once('place', `${me.place}/${s.cars.length}`, () => this.place.replaceChildren(lettering(String(me.place), { edge: '#12141a' }), h('span', {}, `/${s.cars.length}`)));
      this.text('lap', this.lap, `${Math.min(s.laps, Math.max(1, me.lap + 1))}/${s.laps}`);
      const v = String(Math.round(Math.hypot(me.vx, me.vy) * 3.6));
      this.once('speed', v, () => this.speed.replaceChildren(lettering(v)));
      this.once('nitro', Math.round(me.nitro * 100), () => { this.nitro.style.transform = `scaleX(${me.nitro})`; });
      this.once('nitroOn', o.nitroOn, () => this.nitroBar.classList.toggle('active', o.nitroOn));
      this.once('damage', Math.round(me.damage * 100), () => { this.damage.style.transform = `scaleX(${me.damage})`; this.damageBar.classList.toggle('hot', me.damage > 0.6); });
      this.once('rpm', Math.round(o.rpm * 40), () => { this.rpm.style.transform = `scaleX(${Math.min(1, o.rpm)})`; });
      this.text('time', this.time, formatTime(me.finishTime ?? Math.max(0, s.time)));
      const last = me.lapTimes.at(-1);
      this.text('sub', this.sub, [last == null ? '' : `Letzte ${formatTime(last)}`, o.best == null ? '' : `Beste ${formatTime(o.best)}`].filter(Boolean).join('  ·  '));
    }
    if (me && this.gear) {
      this.gear.update(me, s.tick);
      const intro = s.time < 1.5;
      this.once('outfit', intro, () => {
        this.outfit.hidden = !intro;
        if (intro) this.outfit.replaceChildren(...GEAR_SLOTS.flatMap((k) => { const g = me.loadout.gear[k]; return g ? [h('div', {}, h('small', {}, SLOT_NAMES[k]), icon(g.kind), h('b', {}, GEAR[g.kind].name), h('span', {}, `${me.ammo[k]} ×`))] : []; }));
      });
      const wrecked = me.destroyedUntil > s.tick;
      this.once('wreck', wrecked ? `${me.destroyedUntil}/${me.lastHitBy}` : '', () => {
        this.wreck.hidden = !wrecked; this.toast.classList.toggle('mute', wrecked);
        const by = s.cars.find((c) => c.id === me.lastHitBy);
        this.wreckBy.textContent = by && by !== me ? `von ${by.name}` : '';
      });
      if (wrecked) this.once('wreckLeft', Math.ceil((me.destroyedUntil - s.tick) / TICK_RATE), () => this.wreckLeft.replaceChildren(lettering(String(Math.ceil((me.destroyedUntil - s.tick) / TICK_RATE)), { edge: '#12141a', fill: '#ffd23c' })));
      const on = wrecked ? [] : [me.shieldUntil > s.tick && 'Schild', me.slowUntil > s.tick && 'Gebremst', me.jammedUntil > s.tick && 'Ausrüstung gestört', me.ropeUntil > s.tick && 'Seil zieht'].filter((t): t is string => !!t);
      this.once('effects', on.join(), () => this.effects.replaceChildren(...on.map((t) => h('span', { class: t === 'Schild' || t === 'Seil zieht' ? 'good' : '' }, t))));
    }
    if (!this.solo) {
      const list = ranking(s);
      this.once('order', list.map((c) => c.id).join(), () => this.order.replaceChildren(...list.map((c, i) =>
        h('li', { class: c.id === me?.id ? 'me' : '' }, h('em', { style: `background:${hex(c.color)}` }), h('span', { class: 'n' }, String(i + 1)), h('span', { class: 'who' }, c.name)))));
    }
    const n = s.phase === 'countdown' ? String(Math.max(1, Math.min(3, Math.ceil(-s.time)))) : s.time < 0.9 ? 'LOS!' : o.wrongWay ? 'Falsche Richtung' : '';
    this.once('centre', n, () => {
      this.centre.replaceChildren(...(n ? [lettering(n, { edge: '#12141a', fill: n === 'LOS!' ? '#5ee08a' : n.length > 1 ? '#ff5a3c' : '#ffd23c' })] : []));
      this.centre.className = `hud-centre ${n.length > 4 ? 'wrong' : 'count'}`;
    });
    if (this.toastUntil && this.clock > this.toastUntil) { this.toastUntil = 0; this.toast.classList.remove('show'); }
    if (this.findUntil && this.clock > this.findUntil) { this.findUntil = 0; this.find.classList.remove('show'); }
    if (this.frame++ % 3 === 0) this.map.draw(s.cars, me?.id ?? -1, o.ghost);
  }
  message(text: string, seconds = 2.4): void { this.toast.textContent = text; this.toast.classList.add('show'); this.toastUntil = this.clock + seconds; }
  /** Big card for what a crate has brought. */
  found(kind: ItemKind): void {
    this.find.replaceChildren(icon(kind), h('div', {}, h('small', {}, 'Neu aus der Kiste'), h('b', {}, GEAR[kind].name)));
    this.find.classList.remove('show'); void this.find.offsetWidth; this.find.classList.add('show'); this.findUntil = this.clock + 2;
  }
  /** Red edge of the screen when the own car is hit. */
  hurt(strength: number): void {
    this.flash.style.setProperty('--hurt', String(Math.min(1, 0.25 + strength * 1.6)));
    this.flash.classList.remove('go'); void this.flash.offsetWidth; this.flash.classList.add('go');
  }
  /** Permanent notice, e.g. while the host is away. */
  notice(text: string | null): void { this.banner.hidden = !text; this.banner.textContent = text ?? ''; }
}
