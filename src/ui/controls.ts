// Small form controls shared by menus.
import { h } from './dom';

export function slider(label: string, value: number, min: number, max: number, step: number,
  onInput: (v: number) => void, fmt: (v: number) => string, onCommit?: (v: number, start: number) => void): HTMLElement {
  const val = h('span', { class: 'pv' }, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value, class: 'range' });
  let start = value;
  input.addEventListener('pointerdown', () => { start = +input.value; });
  input.addEventListener('focus', () => { start = +input.value; });
  input.addEventListener('input', () => { val.textContent = fmt(+input.value); onInput(+input.value); });
  input.addEventListener('change', () => { onCommit?.(+input.value, start); start = +input.value; });
  return h('div', { class: 'param-slider' }, h('div', { class: 'ps-top' }, h('span', {}, label), val), input);
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const sw = h('button', { class: 'switch' + (value ? ' on' : ''), role: 'switch', 'aria-checked': String(value) });
  sw.addEventListener('click', () => {
    value = !value;
    sw.classList.toggle('on', value);
    sw.setAttribute('aria-checked', String(value));
    onChange(value);
  });
  return h('div', { class: 'param-line toggle' }, h('span', {}, label), sw);
}

