import type { CarInput } from '../../shared/types';
import { clamp } from '../logic';
import { settings } from '../store';
import { h } from './dom';

type Role = 'steer' | 'gas' | 'brake' | 'drift' | 'nitro';
const ICONS: Record<string, string> = {
  left: 'M15 4 6 12l9 8z', right: 'M9 4l9 8-9 8z', gas: 'M12 3l8 9h-5v9H9v-9H4z', brake: 'M5 5h14v14H5z',
  drift: 'M4 18c7 0 6-12 16-12M4 13c4 0 4-7 10-9M12 20c4-1 5-6 9-7', nitro: 'M13 2 5 14h6l-1 8 9-13h-6z',
};
function icon(name: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `ico ico-${name}`); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]!); s.append(p);
  return s;
}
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
  private steer = 0;
  private tilt: number | null = null;

  constructor() {
    this.steerPad = settings.steering === 'wischen'
      ? h('div', { class: 't-steer slide' }, h('div', { class: 'groove' }, icon('left'), icon('right')), this.knob)
      : h('div', { class: 't-steer keys' }, h('div', { class: 't-btn t-left' }, icon('left')), h('div', { class: 't-btn t-right' }, icon('right')));
    if (settings.steering === 'neigen') { this.steerPad.hidden = true; window.addEventListener('deviceorientation', this.onTilt); }
    const b = (role: Role, label: string) => { const e = h('div', { class: `t-btn t-${role}` }, icon(role), h('span', {}, label)); this.buttons.set(role, e); return e; };
    const pedals = h('div', { class: `t-pedals ${settings.autoThrottle ? 'auto' : ''}` },
      b('nitro', 'Nitro'), b('drift', 'Drift'), b('brake', 'Bremse'), settings.autoThrottle ? null : b('gas', 'Gas'));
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
  release(): void { this.fingers.clear(); this.show(); }

  private readonly onTilt = (e: DeviceOrientationEvent) => {
    const a = (((screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) % 360) + 360) % 360;
    const v = a === 90 ? e.beta : a === 270 ? -(e.beta ?? 0) : e.gamma;
    if (v != null) this.tilt = v;
  };
  private hit(x: number, y: number): Role | null {
    let best: Role | null = null, d = 26; // px of tolerance around each target
    for (const [role, e] of this.buttons) {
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
    this.show();
  };
  private readonly move = (e: PointerEvent) => {
    const f = this.fingers.get(e.pointerId); if (!f) return;
    f.x = e.clientX;
    if (f.role !== 'steer') { const was = f.role; f.role = this.hit(e.clientX, e.clientY); if (f.role && f.role !== was) vibrate(8); }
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
    for (const [role, e] of this.buttons) e.classList.toggle('on', this.on(role));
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
    return {
      steer: Math.abs(input.steer) > 0.05 ? input.steer : this.steer,
      throttle: Math.max(input.throttle, throttle), brake,
      handbrake: input.handbrake || this.on('drift'), nitro: input.nitro || this.on('nitro'),
    };
  }
}
