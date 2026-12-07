/** 极简 DOM 构建辅助与通用表单控件（无框架） */

export type ElChild = Node | string | null | undefined | false;

export type ElProps<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & {
  class?: string;
  dataset?: Record<string, string>;
  style?: Record<string, string> | Partial<CSSStyleDeclaration>;
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps<K> = {},
  children: ElChild[] | ElChild = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v as Record<string, string>)) {
        if (sk.startsWith('--')) node.style.setProperty(sk, String(sv));
        else (node.style as unknown as Record<string, string>)[sk] = String(sv);
      }
    }
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else {
      (node as unknown as Record<string, unknown>)[k] = v;
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const c of list) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export interface SliderOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  decimals?: number;
  hint?: string;
  accent?: string;
  onInput?: (v: number) => void;
}

export interface SliderRow {
  root: HTMLElement;
  input: HTMLInputElement;
  valueLabel: HTMLElement;
  setValue: (v: number) => void;
}

export function sliderRow(o: SliderOpts): SliderRow {
  const decimals = o.decimals ?? (o.step < 0.1 ? 2 : o.step < 1 ? 1 : 0);
  const valueLabel = el('span', { class: 'slider-value' }, `${o.value.toFixed(decimals)}${o.unit ?? ''}`);
  const input = el('input', {
    type: 'range',
    min: String(o.min),
    max: String(o.max),
    step: String(o.step),
    value: String(o.value),
    class: 'range',
    style: o.accent ? { ['--accent']: o.accent } : undefined,
  }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valueLabel.textContent = `${v.toFixed(decimals)}${o.unit ?? ''}`;
    o.onInput?.(v);
  });
  const root = el('div', { class: 'field' }, [
    el('div', { class: 'field-head' }, [el('span', { class: 'field-label' }, o.label), valueLabel]),
    input,
    o.hint ? el('div', { class: 'field-hint' }, o.hint) : null,
  ]);
  return {
    root,
    input,
    valueLabel,
    setValue(v: number) {
      input.value = String(v);
      valueLabel.textContent = `${v.toFixed(decimals)}${o.unit ?? ''}`;
    },
  };
}

export interface SegOption<T extends string | number> {
  value: T;
  label: string;
  title?: string;
}

export function segmented<T extends string | number>(
  options: SegOption<T>[],
  initial: T,
  onChange: (v: T) => void,
): { root: HTMLElement; setValue: (v: T) => void } {
  const root = el('div', { class: 'segmented' });
  const buttons = new Map<T, HTMLButtonElement>();
  for (const opt of options) {
    const btn = el('button', {
      type: 'button',
      class: 'seg-btn' + (opt.value === initial ? ' active' : ''),
      title: opt.title ?? '',
      textContent: opt.label,
    }) as HTMLButtonElement;
    btn.addEventListener('click', () => {
      for (const b of buttons.values()) b.classList.remove('active');
      btn.classList.add('active');
      onChange(opt.value);
    });
    buttons.set(opt.value, btn);
    root.appendChild(btn);
  }
  return {
    root,
    setValue(v: T) {
      for (const [val, b] of buttons) b.classList.toggle('active', val === v);
    },
  };
}

export function card(title: string, ...children: ElChild[]): HTMLElement {
  return el('section', { class: 'card' }, [
    el('h3', { class: 'card-title' }, title),
    ...children,
  ]);
}

export function badge(text: string, tone: 'red' | 'amber' | 'green' | 'blue' | 'slate' | 'cyan'): HTMLElement {
  return el('span', { class: `badge badge-${tone}` }, text);
}

export function toast(message: string, kind: 'info' | 'ok' | 'warn' = 'info'): void {
  const wrap = document.getElementById('toast-wrap');
  if (!wrap) return;
  const t = el('div', { class: `toast toast-${kind}` }, message);
  wrap.appendChild(t);
  setTimeout(() => {
    t.classList.add('toast-out');
    setTimeout(() => t.remove(), 320);
  }, 3200);
}

/** 两段式确认按钮：第一次点击进入确认态，3 秒内再点执行 */
export function confirmButton(label: string, confirmLabel: string, onConfirm: () => void): HTMLButtonElement {
  const btn = el('button', { type: 'button', class: 'btn btn-danger-ghost', textContent: label }) as HTMLButtonElement;
  let armed = false;
  let timer = 0;
  btn.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      btn.textContent = confirmLabel;
      btn.classList.add('armed');
      timer = window.setTimeout(() => {
        armed = false;
        btn.textContent = label;
        btn.classList.remove('armed');
      }, 3000);
    } else {
      clearTimeout(timer);
      armed = false;
      btn.textContent = label;
      btn.classList.remove('armed');
      onConfirm();
    }
  });
  return btn;
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
