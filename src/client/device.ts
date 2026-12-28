/** Fullscreen, orientation and wake lock, each only where the browser offers it. */
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> };

export const canFullscreen = (): boolean => !!document.fullscreenEnabled && !matchMedia('(display-mode: fullscreen)').matches;
export async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch { /* refused by the browser */ }
}
/** Only works in fullscreen on Android; elsewhere the player turns the phone. */
export function lockLandscape(on: boolean): void {
  const o = screen.orientation as LockableOrientation | undefined;
  try { if (on) void o?.lock?.('landscape').catch(() => {}); else o?.unlock?.(); } catch { /* not supported */ }
}

let wanted = false, lock: WakeLockSentinel | null = null;
async function acquire(): Promise<void> {
  if (!wanted || lock || document.hidden || !('wakeLock' in navigator)) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
    if (!wanted) void lock.release();
  } catch { /* low battery or not allowed */ }
}
document.addEventListener('visibilitychange', () => void acquire());
/** Keeps the display on, also after returning from another app. */
export function keepAwake(on: boolean): void { wanted = on; if (on) void acquire(); else void lock?.release(); }
export const hasWakeLock = (): boolean => 'wakeLock' in navigator;

export async function share(text: string, url: string): Promise<'shared' | 'copied' | 'failed'> {
  if (navigator.share) {
    try { await navigator.share({ title: 'Teerduell', text, url }); return 'shared'; } catch (e) { if ((e as Error).name === 'AbortError') return 'shared'; }
  }
  try { await navigator.clipboard.writeText(url); return 'copied'; } catch { /* no permission or plain http */ }
  const t = document.createElement('textarea');
  t.value = url; t.style.cssText = 'position:fixed;opacity:0;font-size:16px'; document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  t.remove(); return ok ? 'copied' : 'failed';
}
