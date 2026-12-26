// Colours of a gradient: one colour in shades, two, or up to eight with their own places.
// Used by Gradient objects and by the gradient fill.

import { h } from './dom';
import { slider } from './controls';
import { gradientStops, midColors, MAX_MIDS } from '../engine/objects';

type Props = Record<string, any>;
export interface GradientHost {
  /** Current settings (kind of colours, n, k1…, p1…, c0, c1). */
  get(): Props;
  /** Show while dragging, without an undo step. */
  live(p: Props): void;
  /** Keep a change. `was` holds the values from before a drag. */
  save(label: string, p: Props, was?: Props): void;
  /** Opens the colour menu on a swatch. */
  pick(anchor: HTMLElement, color: string, key: string, label: string, show: (c: string) => void): void;
  /** Colour for a newly added stop. */
  next(): string;
  /** The first colour is chosen somewhere else (the pen colour). */
  fixedStart?: boolean;
}

const css = (p: Props) => `linear-gradient(90deg, ${gradientStops({ ...p, range: 1 }).map(([t, c]) => `${c} ${Math.round(t * 1000) / 10}%`).join(', ')})`;
/** Settings with these colours in the middle. */
const withMids = (list: { color: string; at: number }[]): Props => {
  const out: Props = { n: list.length };
  list.forEach((m, i) => { out['k' + (i + 1)] = m.color; out['p' + (i + 1)] = Math.round(m.at * 1000) / 1000; });
  return out;
};

export function gradientEditor(host: GradientHost): HTMLElement {
  const box = h('div', { class: 'grad-edit' });
  const draw = () => {
    const p = host.get(), mids = midColors(p), mono = !!p.mono;
    const bar = h('div', { class: 'grad-bar' });
    const paint = (over: Props = {}) => { bar.style.backgroundImage = css({ ...host.get(), ...over }); };
    const keep = (label: string, v: Props, was?: Props) => { host.save(label, v, was); draw(); };
    const swatch = (key: string, color: string, label: string) => {
      const sw = h('button', { class: 'param-color', title: label, 'aria-label': label, style: { background: color } });
      sw.addEventListener('click', () => host.pick(sw, color, key, label, (c) => { sw.style.background = c; paint({ [key]: c }); }));
      return sw;
    };
    const line = (label: string, ...els: HTMLElement[]) => h('div', { class: 'param-line' }, h('span', {}, label), h('span', { class: 'grad-row' }, ...els));
    const select = (label: string, value: string, opts: [string, string][], fn: (v: string) => void) => {
      const e = h('select', { class: 'param-select' }, ...opts.map(([k, n]) => h('option', { value: k, selected: k === value }, n)));
      e.addEventListener('change', () => fn(e.value));
      return line(label, e);
    };
    paint();
    box.replaceChildren(
      select('Colours', mono ? 'one' : 'more', [['one', 'One, in shades'], ['more', 'Two or more']], (v) => keep('Gradient colours', { mono: v === 'one' ? 'both' : '' })),
      bar);
    if (mono) {
      if (!host.fixedStart) box.append(line('Colour', swatch('c0', p.c0, 'Colour')));
      box.append(select('Shades', p.mono, [['both', 'Light to dark'], ['light', 'To lighter'], ['dark', 'To darker'], ['clear', 'To see-through']], (v) => keep('Gradient shades', { mono: v })));
      return;
    }
    if (!host.fixedStart) box.append(line('Start colour', swatch('c0', p.c0, 'Start colour')));
    mids.forEach((m, i) => {
      const at = 'p' + (i + 1);
      const s = slider(`Colour ${i + 2}`, Math.round(m.at * 100), 1, 99, 1, (v) => { host.live({ [at]: v / 100 }); paint(); }, (v) => v + '%',
        (v, v0) => host.save('Colour position', { [at]: v / 100 }, { [at]: v0 / 100 }));
      const del = h('button', { class: 'grad-del', title: 'Remove this colour', 'aria-label': `Remove colour ${i + 2}`, onclick: () => keep('Remove colour', withMids(mids.filter((_, k) => k !== i))) }, '×');
      box.append(h('div', { class: 'grad-mid' }, swatch('k' + (i + 1), m.color, `Colour ${i + 2}`), s, del));
    });
    box.append(line('End colour', swatch('c1', p.c1, 'End colour')));
    const btns = h('div', { class: 'grad-btns' });
    if (mids.length < MAX_MIDS) btns.append(h('button', { class: 'btn small', onclick: () => {
      // in the middle of the widest gap
      const at = [0, ...mids.map((m) => m.at).sort((a, b) => a - b), 1];
      let g = 0; for (let i = 1; i < at.length - 1; i++) if (at[i + 1] - at[i] > at[g + 1] - at[g] + 1e-6) g = i;
      const list = [...mids, { color: host.next(), at: (at[g] + at[g + 1]) / 2 }].sort((a, b) => a.at - b.at);
      keep('Add colour', withMids(list));
    } }, '+ Add colour'));
    if (mids.length) btns.append(h('button', { class: 'btn small', onclick: () => keep('Space colours evenly', withMids([...mids].sort((a, b) => a.at - b.at).map((m, i) => ({ ...m, at: (i + 1) / (mids.length + 1) })))) }, 'Space evenly'));
    if (!host.fixedStart) btns.append(h('button', { class: 'btn small', onclick: () => keep('Reverse colours', { c0: p.c1, c1: p.c0, ...withMids(mids.map((m) => ({ ...m, at: 1 - m.at })).reverse()) }) }, 'Reverse'));
    box.append(btns);
  };
  draw();
  return box;
}
