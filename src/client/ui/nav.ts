import type { NavAction } from '../input';

const visible = (e: HTMLElement) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled;
export const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-f]')].filter(visible);

export function focusFirst(root: HTMLElement): void {
  const l = focusables(root);
  (l.find((e) => e.dataset.f === 'first') ?? l[0])?.focus({ preventScroll: true });
}

/** Moves focus to the nearest control in a direction. Returns true when something happened. */
export function navigate(root: HTMLElement, a: NavAction): boolean {
  const list = focusables(root), cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur) || cur === document.body) { focusFirst(root); return true; }
  if (a === 'ok') {
    if (cur instanceof HTMLInputElement) { if (cur.form) cur.form.requestSubmit(); else cur.blur(); }
    else if (cur.classList.contains('stepper')) cur.dispatchEvent(new CustomEvent('step', { detail: 1, cancelable: true }));
    else cur.click();
    return true;
  }
  if (a === 'left' || a === 'right') {
    if (!cur.dispatchEvent(new CustomEvent('step', { detail: a === 'left' ? -1 : 1, cancelable: true }))) return true;
  }
  const r = cur.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
  let best: HTMLElement | null = null, cost = Infinity;
  for (const e of list) {
    if (e === cur) continue;
    const q = e.getBoundingClientRect();
    const main = a === 'up' ? r.top - q.bottom : a === 'down' ? q.top - r.bottom : a === 'left' ? r.left - q.right : q.left - r.right;
    if (main < -6) continue;
    const vertical = a === 'up' || a === 'down';
    // Overlap across the direction of travel counts as "straight ahead".
    const gap = vertical ? Math.max(0, q.left - r.right, r.left - q.right) : Math.max(0, q.top - r.bottom, r.top - q.bottom);
    const drift = vertical ? Math.abs((q.left + q.right) / 2 - cx) : Math.abs((q.top + q.bottom) / 2 - cy);
    const c = Math.max(0, main) + gap * 4 + drift * 0.3;
    if (c < cost) { cost = c; best = e; }
  }
  if (!best) return false;
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
