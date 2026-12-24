// Tiny DOM helpers.

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of kids) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

let toastTimer = 0;
export function toast(msg: string) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast' }); document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.remove('show'), 1400);
}

/** Simple modal dialog. Resolves with the clicked button's value. */
export function dialog(opts: {
  title: string; body?: Node | string; buttons: { label: string; value: string; primary?: boolean; danger?: boolean }[];
}): Promise<string | null> {
  return new Promise((resolve) => {
    const close = (v: string | null) => { back.remove(); resolve(v); };
    const box = h('div', { class: 'dialog' },
      h('div', { class: 'dialog-title' }, opts.title),
      opts.body ? (typeof opts.body === 'string' ? h('p', { class: 'dialog-text' }, opts.body) : opts.body) : null,
      h('div', { class: 'dialog-buttons' }, ...opts.buttons.map((b) =>
        h('button', { class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''), onclick: () => close(b.value) }, b.label))),
    );
    const back = h('div', { class: 'dialog-back', onpointerdown: (e: PointerEvent) => { if (e.target === back) close(null); } }, box);
    document.body.append(back);
    const inp = box.querySelector('input');
    if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });
}

export async function prompt(title: string, value: string, okLabel = 'OK', emptyOk = false): Promise<string | null> {
  const input = h('input', { class: 'text-input', value });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') (document.querySelector('.dialog .btn.primary') as HTMLButtonElement)?.click(); });
  const r = await dialog({ title, body: input, buttons: [{ label: 'Cancel', value: '' }, { label: okLabel, value: 'ok', primary: true }] });
  if (r !== 'ok') return null;
  const v = input.value.trim();
  return v || (emptyOk ? '' : null);
}

/** A popover menu anchored to an element. */
export function popover(anchor: HTMLElement, content: HTMLElement, side: 'below' | 'right' | 'left' = 'below', onClose?: () => void): () => void {
  document.querySelectorAll('.popover').forEach((p) => (p as any)._close?.());
  const pop = h('div', { class: 'popover' }, content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let x: number, y: number;
  if (side === 'right') { x = r.right + 8; y = r.top; }
  else if (side === 'left') { x = r.left - pr.width - 8; y = r.top; }
  else { x = r.left; y = r.bottom + 6; }
  x = Math.max(8, Math.min(x, innerWidth - pr.width - 8));
  y = Math.max(8, Math.min(y, innerHeight - pr.height - 8));
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
  const onDown = (e: PointerEvent) => {
    if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  const close = () => {
    pop.remove();
    document.removeEventListener('pointerdown', onDown, true);
    onClose?.();
  };
  (pop as any)._close = close;
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
  return close;
}

export function menuList(items: { label: string; icon?: string; danger?: boolean; disabled?: boolean; onclick: () => void }[], close: () => void): HTMLElement {
  return h('div', { class: 'menu-list' }, ...items.map((it) =>
    h('button', {
      class: 'menu-item' + (it.danger ? ' danger' : ''), disabled: it.disabled,
      onclick: () => { close(); it.onclick(); },
    }, it.icon ? h('span', { html: it.icon, class: 'mi-ic' }) : null, it.label)));
}
