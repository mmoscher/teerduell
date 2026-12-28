type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown>;

/** Element factory. Text always goes through text nodes, so nothing can inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k in e && typeof v !== 'string') (e as unknown as Props)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...children.filter((c): c is Node | string => c != null && c !== false));
  return e;
}
export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export interface ButtonOptions { class?: string; disabled?: boolean; first?: boolean; label?: string }
/** `first` marks where keyboard focus starts. */
export function button(content: string | Node, onclick: () => void, o: ButtonOptions = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: `btn ${o.class ?? ''}`, 'data-f': o.first ? 'first' : 'x', disabled: o.disabled ?? false, 'aria-label': o.label, onclick }, content);
}

export interface Stepper { el: HTMLElement; refresh(): void }
/** Value with arrows on both sides; left and right keys change it. */
export function stepper(label: string, text: () => string, change: (dir: 1 | -1) => void, o: { disabled?: () => boolean } = {}): Stepper {
  const value = h('span', { class: 'step-value' });
  const side = (d: 1 | -1) => h('button', { type: 'button', class: 'step-arrow', tabindex: '-1', 'aria-label': d < 0 ? `${label}: weniger` : `${label}: mehr`, onclick: () => act(d) }, d < 0 ? '◀' : '▶');
  const el = h('div', { class: 'stepper', 'data-f': 'x', tabindex: '0', role: 'group', 'aria-label': label }, h('span', { class: 'step-label' }, label), side(-1), value, side(1));
  const act = (d: 1 | -1) => { if (o.disabled?.()) return; change(d); refresh(); };
  const refresh = () => { value.textContent = text(); el.classList.toggle('off', !!o.disabled?.()); };
  el.addEventListener('step', (e) => { act((e as CustomEvent<1 | -1>).detail); e.preventDefault(); });
  refresh();
  return { el, refresh };
}
