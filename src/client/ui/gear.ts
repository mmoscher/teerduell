/** The four action tiles: mounted gear and the crate item, with icon, ammunition and cooldown ring. */
import { GEAR } from '../../shared/content/garage';
import { GEAR_SLOTS, type CarState } from '../../shared/types';
import { FIRE_KEYS, FIRE_ROLES, type FireRole } from '../input';
import { CooldownRing } from '../logic';
import { h } from './dom';
import { icon } from './icons';

export const SLOT_NAMES: Record<FireRole, string> = { front: 'Front', rear: 'Heck', special: 'Spezial', item: 'Item' };

export class GearPanel {
  /** The tiles belong to the HUD on computers and to the touch controls on phones. */
  readonly tiles: Record<FireRole, HTMLElement>;
  readonly bar = h('div', { class: 'gear-bar' });
  private readonly parts = {} as Record<FireRole, { face: HTMLElement; ammo: HTMLElement; name: HTMLElement; ring: CooldownRing; key: string; angle: number }>;

  constructor() {
    const tile = (r: FireRole) => {
      const face = h('span', { class: 'g-face' }), ammo = h('b', { class: 'g-ammo' }), name = h('span', { class: 'g-name' }, SLOT_NAMES[r]);
      this.parts[r] = { face, ammo, name, ring: new CooldownRing(), key: '', angle: -1 };
      return h('div', { hidden: r !== 'item' }, h('i', { class: 'g-ring' }), face, ammo, h('kbd', {}, FIRE_KEYS[r]), name);
    };
    this.tiles = { front: tile('front'), rear: tile('rear'), special: tile('special'), item: tile('item') };
    this.dock();
  }
  /** Back into the HUD, when there are no touch controls. */
  dock(): void { for (const r of FIRE_ROLES) this.bar.append(this.dress(r, `g-tile g-${r}`)); }
  /** New classes for a tile; its state is drawn again with the next update. */
  dress(r: FireRole, cls: string): HTMLElement {
    this.tiles[r].className = cls; this.parts[r].key = ''; this.parts[r].angle = -1;
    return this.tiles[r];
  }

  update(me: CarState, tick: number): void {
    const jammed = me.jammedUntil > tick, wreck = me.destroyedUntil > tick;
    for (const s of GEAR_SLOTS) {
      const g = me.loadout.gear[s], left = me.ammo[s];
      this.set(s, g ? g.kind : null, g ? left : null, g ? this.parts[s].ring.update(me.cooldownUntil[s], tick) : 0, !!g && (left <= 0 || wreck), jammed);
    }
    this.set('item', me.item, null, 0, wreck, false);
  }
  private set(r: FireRole, kind: CarState['item'], ammo: number | null, cool: number, off: boolean, jam: boolean): void {
    const p = this.parts[r], e = this.tiles[r], key = `${kind}/${ammo}/${off}/${jam}`;
    if (key !== p.key) {
      if (!p.key.startsWith(`${kind}/`)) {
        p.face.replaceChildren(...(kind ? [icon(kind)] : r === 'item' ? [icon('crate')] : []));
        p.name.textContent = kind ? GEAR[kind].short : SLOT_NAMES[r];
        e.setAttribute('aria-label', kind ? `${SLOT_NAMES[r]}: ${GEAR[kind].name}` : SLOT_NAMES[r]);
        if (r === 'item' && kind) { e.classList.remove('fresh'); void e.offsetWidth; e.classList.add('fresh'); }
      }
      p.key = key;
      e.hidden = r !== 'item' && !kind;
      p.ammo.textContent = ammo === null ? '' : String(ammo);
      e.classList.toggle('none', !kind); e.classList.toggle('off', off); e.classList.toggle('jam', jam);
    }
    const angle = Math.round(cool * 72) * 5;
    if (angle !== p.angle) { p.angle = angle; e.style.setProperty('--cd', `${angle}deg`); e.classList.toggle('cool', angle > 0); }
  }
}
