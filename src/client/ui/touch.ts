import type { CarInput } from '../../shared/types';
import { FIRE_ROLES, type FireRole } from '../input';
import { clamp, Press } from '../logic';
import { settings } from '../store';
import { h } from './dom';
import type { GearPanel } from './gear';
import { icon } from './icons';

type Role = 'steer' | 'gas' | 'brake' | 'drift' | 'nitro' | FireRole;
const isFire = (r: Role | null): r is FireRole => FIRE_ROLES.includes(r as FireRole);
export const vibrate = (ms: number | number[]): void => { if (settings.haptics) try { navigator.vibrate?.(ms); } catch { /* not allowed */ } };

type TiltEvent = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };
/** iOS asks for permission, and only while handling a tap. */
export async function requestTilt(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  const ask = (DeviceOrientationEvent as TiltEvent).requestPermission;
  if (!ask) return true;
  try { return (await ask.call(DeviceOrientationEvent)) === 'granted'; } catch { return false; }
}

const SLIDE = 58; // px of thumb travel for full lock

/** On-screen controls. All fingers are tracked together, so thumbs may slide between buttons. */
export class TouchControls {
  readonly el: HTMLElement;
  private readonly steerPad: HTMLElement;
  private readonly knob = h('div', { class: 'knob' });
  private readonly buttons = new Map<Role, HTMLElement>();
  private readonly fingers = new Map<number, { role: Role | null; x0: number; x: number }>();
  private readonly fire: Record<FireRole, Press> = { front: new Press(), rear: new Press(), special: new Press(), item: new Press() };
  private steer = 0;
  private tilt: number | null = null;

  /** `gear` shows the state of gear and crate item; without it the race has none. */
  constructor(gear: GearPanel | null = null) {
    this.steerPad = settings.steering === 'wischen'
      ? h('div', { class: 't-steer slide' }, h('div', { class: 'groove' }, icon('left'), icon('right')), this.knob)
      : h('div', { class: 't-steer keys' }, h('div', { class: 't-btn t-left' }, icon('left')), h('div', { class: 't-btn t-right' }, icon('right')));
    if (settings.steering === 'neigen') { this.steerPad.hidden = true; window.addEventListener('deviceorientation', this.onTilt); }
    const b = (role: Role, label: string) => { const e = h('div', { class: `t-btn t-${role}` }, icon(role === 'nitro' ? 'nitroflash' : role as 'gas'), h('span', {}, label)); this.buttons.set(role, e); return e; };
    const pedals = h('div', { class: `t-pedals ${settings.autoThrottle ? 'auto' : ''} ${gear ? 'armed' : ''}` },
      b('nitro', 'Nitro'), b('drift', 'Drift'), b('brake', 'Bremse'), settings.autoThrottle ? null : b('gas', 'Gas'),
      ...(gear ? FIRE_ROLES.map((r) => { const e = gear.dress(r, `t-btn t-fire t-${r}`); this.buttons.set(r, e); return e; }) : []));
    this.el = h('div', { class: 'touch' }, this.steerPad, pedals);
    this.el.addEventListener('pointerdown', this.down);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS starts text selection and callouts unless touchstart is cancelled.
    this.el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    window.addEventListener('pointermove', this.move); window.addEventListener('pointerup', this.up); window.addEventListener('pointercancel', this.up);
  }
  dispose(): void {
    window.removeEventListener('pointermove', this.move); window.removeEventListener('pointerup', this.up); window.removeEventListener('pointercancel', this.up);
    window.removeEventListener('deviceorientation', this.onTilt);
    this.el.remove();
  }
  release(): void { this.fingers.clear(); for (const r of FIRE_ROLES) this.fire[r].clear(); this.show(); }

  private readonly onTilt = (e: DeviceOrientationEvent) => {
    const a = (((screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) % 360) + 360) % 360;
    const v = a === 90 ? e.beta : a === 270 ? -(e.beta ?? 0) : e.gamma;
    if (v != null) this.tilt = v;
  };
  private hit(x: number, y: number): Role | null {
    let best: Role | null = null, d = 26; // px of tolerance around each target
    for (const [role, e] of this.buttons) {
      if (e.hidden) continue;
      const r = e.getBoundingClientRect(), q = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2) - r.width / 2;
      if (q < d) { d = q; best = role; }
    }
    return best;
  }
  private readonly down = (e: PointerEvent) => {
    e.preventDefault();
    const role = !this.steerPad.hidden && e.clientX < innerWidth * 0.46 ? 'steer' : this.hit(e.clientX, e.clientY);
    this.fingers.set(e.pointerId, { role, x0: e.clientX, x: e.clientX });
    if (role) vibrate(8);
    // Known at once, so a tap between two frames still counts.
    if (isFire(role)) this.fire[role].down();
    this.show();
  };
  private readonly move = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId); if (!f) return;
    f.x = e.clientX;
    if (f.role !== 'steer') { const was = f.role; f.role = this.hit(e.clientX, e.clientY); if (f.role && f.role !== was) { vibrate(8); if (isFire(f.role)) this.fire[f.role].down(); } }
    this.show();
  };
  private readonly up = (e: PointerEvent) => { if (this.fingers.delete(e.pointerId)) this.show(); };
  private on(role: Role): boolean { return [...this.fingers.values()].some((f) => f.role === role); }

  private target(): number {
    if (settings.steering === 'neigen') { const t = this.tilt ?? 0; return -clamp((Math.abs(t) - 2) / 20, 0, 1) * Math.sign(t); }
    const f = [...this.fingers.values()].find((v) => v.role === 'steer');
    if (!f) return 0;
    if (settings.steering === 'wischen') { const d = f.x - f.x0; return -Math.sign(d) * clamp((Math.abs(d) - 3) / SLIDE, 0, 1); }
    const r = this.steerPad.getBoundingClientRect();
    return f.x < (r.left + r.right) / 2 ? 1 : -1;
  }
  private show(): void {
    for (const [role, e] of this.buttons) { const on = this.on(role); e.classList.toggle('on', on); if (!on && isFire(role)) this.fire[role].up(); }
    const t = this.target();
    this.steerPad.classList.toggle('l', t > 0.05); this.steerPad.classList.toggle('r', t < -0.05);
    this.knob.style.transform = `translateX(${-t * SLIDE}px)`;
  }

  /** Merges the fingers into keyboard or gamepad input. */
  apply(input: CarInput, dt: number): CarInput {
    const t = this.target();
    const rate = settings.steering === 'tasten' ? (t === 0 || t * this.steer < 0 ? 11 : 6) : 24;
    this.steer += clamp(t - this.steer, -rate * dt, rate * dt);
    const brake = Math.max(input.brake, this.on('brake') ? 1 : 0);
    const throttle = settings.autoThrottle ? (brake > 0 ? 0 : 1) : this.on('gas') ? 1 : 0;
    const now = performance.now(), shot = (r: FireRole) => this.fire[r].read(now) || input[r];
    return {
      steer: Math.abs(input.steer) > 0.05 ? input.steer : this.steer,
      throttle: Math.max(input.throttle, throttle), brake,
      handbrake: input.handbrake || this.on('drift'), nitro: input.nitro || this.on('nitro'),
      front: shot('front'), rear: shot('rear'), special: shot('special'), item: shot('item'),
    };
  }
}
