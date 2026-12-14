type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/**
 * Tiny element builder: h('div', { class: 'card', onclick: fn }, child, ...).
 * Keys starting with "on" become event listeners; `style` may be an object.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props)
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') el.className = String(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Replace everything in root with one screen element. */
export function mount(root: HTMLElement, el: HTMLElement): HTMLElement {
  root.replaceChildren(el);
  return el;
}

export type BtnKind = 'primary' | 'ghost' | 'plain';

export function button(label: string, onClick: () => void, kind: BtnKind = 'primary'): HTMLButtonElement {
  return h('button', { class: `btn btn-${kind}`, type: 'button', onclick: onClick }, label);
}

/**
 * Standard screen layout: scrollable body with a footer pinned to the bottom
 * (put the main action buttons in the footer so the thumb reaches them).
 */
export function screen(body: Child[], footer: Child[] = [], extraClass = ''): HTMLElement {
  return h(
    'section',
    { class: `screen ${extraClass}` },
    h('div', { class: 'screen-body' }, body),
    footer.length ? h('div', { class: 'screen-footer' }, footer) : null,
  );
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
