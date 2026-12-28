import type { CarInput } from '../shared/types';
import { clamp, Press } from './logic';

export type NavAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

export type FireRole = 'front' | 'rear' | 'special' | 'item';
export const FIRE_ROLES: readonly FireRole[] = ['front', 'rear', 'special', 'item'];
export const FIRE_KEYS: Record<FireRole, string> = { front: 'J', rear: 'K', special: 'L', item: 'E' };
const PAD: Record<FireRole, number> = { front: 5, rear: 4, special: 1, item: 3 };

/** Keyboard and gamepad. Driving is polled, menu actions are events. */
export class InputManager {
  private keys = new Set<string>();
  private readonly fire: Record<FireRole, Press> = { front: new Press(), rear: new Press(), special: new Press(), item: new Press() };
  private steer = 0;
  private padPrev: boolean[] = [];
  private padRepeat = 0;
  private padDir: NavAction | null = null;
  onNav: (a: NavAction) => void = () => {};
  onCamera: () => void = () => {};
  onPause: () => void = () => {};
  onFocusLost: () => void = () => {};
  /** Driving keys are read only while a race runs. */
  racing = false;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = e.target instanceof HTMLInputElement;
      if (this.racing) {
        this.keys.add(e.code);
        // Nothing the game uses may scroll the page or trigger browser shortcuts.
        if (/^(Arrow|Space|Tab|Page|Home|End|Quote|Slash|Backspace)/.test(e.code)) e.preventDefault();
        if (e.repeat) return;
        for (const r of FIRE_ROLES) if (e.code === `Key${FIRE_KEYS[r]}`) this.fire[r].down();
        if (e.code === 'KeyC') this.onCamera();
        if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); this.onPause(); }
        return;
      }
      if (e.code === 'Space' && !typing) { e.preventDefault(); if (!e.repeat) this.onNav('ok'); return; }
      const nav: Record<string, NavAction> = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', NumpadEnter: 'ok', Escape: 'back',
      };
      const a = nav[e.code];
      if (!a || (typing && (a === 'left' || a === 'right'))) return;
      e.preventDefault();
      if (a === 'ok' && e.repeat) return;
      this.onNav(a);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      for (const r of FIRE_ROLES) if (e.code === `Key${FIRE_KEYS[r]}`) this.fire[r].up();
      // A focused button would otherwise be clicked by the browser as well.
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) e.preventDefault();
    });
    const lost = () => { this.release(); this.onFocusLost(); };
    window.addEventListener('blur', lost);
    document.addEventListener('visibilitychange', () => { if (document.hidden) lost(); });
  }

  release(): void { this.keys.clear(); this.steer = 0; for (const r of FIRE_ROLES) this.fire[r].clear(); }
  setRacing(on: boolean): void { this.racing = on; this.release(); }

  private pad(): Gamepad | null {
    try { return navigator.getGamepads?.().find((p) => p?.connected) ?? null; } catch { return null; }
  }

  /** Call once per frame. */
  poll(dt: number): void {
    const p = this.pad();
    if (!p) { this.padPrev = []; this.padDir = null; return; }
    const now = p.buttons.map((b) => b.pressed);
    const hit = (i: number) => !!now[i] && !this.padPrev[i];
    if (this.racing) {
      if (hit(8)) this.onCamera();
      if (hit(9)) this.onPause();
    } else {
      if (hit(0)) this.onNav('ok');
      if (hit(1) || hit(9)) this.onNav('back');
      const ax = p.axes[0] ?? 0, ay = p.axes[1] ?? 0;
      const dir: NavAction | null = now[12] || ay < -0.6 ? 'up' : now[13] || ay > 0.6 ? 'down' : now[14] || ax < -0.6 ? 'left' : now[15] || ax > 0.6 ? 'right' : null;
      if (dir !== this.padDir) { this.padRepeat = 0.4; if (dir) this.onNav(dir); }
      else if (dir && (this.padRepeat -= dt) <= 0) { this.padRepeat = 0.13; this.onNav(dir); }
      this.padDir = dir;
    }
    this.padPrev = now;
  }

  /** Positive steer = left (counter-clockwise), like headings. */
  drive(dt: number): CarInput {
    const k = (...c: string[]) => c.some((x) => this.keys.has(x));
    let target = (k('ArrowLeft', 'KeyA') ? 1 : 0) - (k('ArrowRight', 'KeyD') ? 1 : 0);
    let throttle = k('ArrowUp', 'KeyW') ? 1 : 0;
    let brake = k('ArrowDown', 'KeyS') ? 1 : 0;
    let handbrake = k('Space');
    let nitro = k('ShiftLeft', 'ShiftRight', 'KeyN');
    const p = this.pad();
    let analog = false;
    if (p) {
      const ax = p.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) { target = -Math.sign(ax) * ((Math.abs(ax) - 0.12) / 0.88) ** 1.3; analog = true; }
      if (p.buttons[14]?.pressed) target = 1;
      if (p.buttons[15]?.pressed) target = -1;
      throttle = Math.max(throttle, p.buttons[7]?.value ?? 0);
      brake = Math.max(brake, p.buttons[6]?.value ?? 0);
      handbrake ||= !!p.buttons[0]?.pressed;
      nitro ||= !!p.buttons[2]?.pressed;
    }
    if (analog) this.steer = target;
    else {
      // Digital steering ramps in, snaps back faster.
      const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 11 : 6.5;
      this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    }
    const now = performance.now(), shot = (r: FireRole) => this.fire[r].read(now) || !!p?.buttons[PAD[r]]?.pressed;
    return { throttle, brake, steer: clamp(this.steer, -1, 1), handbrake, nitro, front: shot('front'), rear: shot('rear'), special: shot('special'), item: shot('item') };
  }
}
