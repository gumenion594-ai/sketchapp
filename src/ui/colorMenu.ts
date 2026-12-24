// Colour menu: saturation/brightness square, hue bar, hex code and recent colours.

import { h } from './dom';

export function hexToRgb(hex: string): [number, number, number] {
  let s = hex.replace('#', '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hh = 0;
  if (d) {
    if (max === r) hh = ((g - b) / d) % 6;
    else if (max === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60; if (hh < 0) hh += 360;
  }
  return [hh, max ? d / max : 0, max];
}

export function hsvToRgb(hh: number, s: number, v: number): [number, number, number] {
  const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Hue 0..360, saturation and lightness 0..1. */
export function hsl(hh: number, s: number, l: number): [number, number, number] {
  const v = l + s * Math.min(l, 1 - l);
  return hsvToRgb(((hh % 360) + 360) % 360, v ? 2 * (1 - l / v) : 0, v);
}

const RECENT_KEY = 'sketchapp.recentColors';
export function recentColors(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
export function pushRecent(c: string) {
  const list = [c, ...recentColors().filter((x) => x !== c)].slice(0, 16);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

const SWATCH_KEY = 'sketchapp.swatches';
function swatches(): string[] { try { return JSON.parse(localStorage.getItem(SWATCH_KEY) || '[]'); } catch { return []; } }

/** Colours that go with `c`, by turning the hue or changing how light it is. */
export function matching(c: string): [string, string[]][] {
  const [hh, s, v] = rgbToHsv(...hexToRgb(c)), turn = (...a: number[]) => a.map((d) => rgbToHex(...hsvToRgb((hh + d + 360) % 360, s, v)));
  const l = v * (1 - s / 2), sl = l && l < 1 ? (v - l) / Math.min(l, 1 - l) : 0;
  return [
    ['Opposite', turn(180)], ['Neighbours', turn(-30, -15, 15, 30)], ['Triad', turn(120, 240)], ['Split', turn(150, 210)],
    ['Lighter, darker', [0.9, 0.75, 0.6, 0.4, 0.25, 0.1].map((x) => rgbToHex(...hsl(hh, sl, x)))],
  ];
}

const BASICS = ['#000000', '#ffffff', '#7f7f7f', '#e63946', '#f4a261', '#ffd166', '#2a9d8f', '#3a86ff', '#8338ec', '#ff70a6', '#6b4226', '#264653'];

export function colorMenu(initial: string, onChange: (hex: string) => void, onDone?: (hex: string) => void): HTMLElement {
  let [hue, sat, val] = rgbToHsv(...hexToRgb(initial));
  let current = initial;

  const sv = h('canvas', { class: 'cm-sv', width: 220, height: 160 });
  const svKnob = h('div', { class: 'cm-knob' });
  const svWrap = h('div', { class: 'cm-sv-wrap' }, sv, svKnob);
  const hueBar = h('div', { class: 'cm-hue' });
  const hueKnob = h('div', { class: 'cm-hue-knob' });
  hueBar.append(hueKnob);
  const swatch = h('div', { class: 'cm-swatch' });
  const hex = h('input', { class: 'cm-hex', maxlength: 7, spellcheck: 'false' });
  const recents = h('div', { class: 'cm-grid' });
  const basics = h('div', { class: 'cm-grid' });
  const saved = h('div', { class: 'cm-grid' }), matches = h('div', { class: 'cm-match' });
  let matchFor = '';
  function drawMatches() {
    // tapping a match keeps the row it came from until another colour is chosen
    if (matchFor === current || matching(matchFor || '#000000').some(([, l]) => l.includes(current)) && matchFor) return;
    matchFor = current;
    matches.replaceChildren(...matching(current).map(([name, list]) => h('div', { class: 'cm-mrow' }, h('span', {}, name), h('span', { class: 'cm-mcells' }, ...list.map(swatchBtn)))));
  }
  function drawSaved() {
    saved.replaceChildren(...swatches().map((c) => {
      const b = swatchBtn(c);
      b.title = c + ' · hold to remove';
      let t = 0, held = false;
      const drop = () => { held = true; localStorage.setItem(SWATCH_KEY, JSON.stringify(swatches().filter((x) => x !== c))); drawSaved(); };
      b.addEventListener('pointerdown', () => { held = false; t = window.setTimeout(drop, 600); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(t));
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(t); if (!held) drop(); });
      return b;
    }), h('button', { class: 'cm-cell cm-add', title: 'Save this colour', onclick: () => {
      localStorage.setItem(SWATCH_KEY, JSON.stringify([...swatches().filter((x) => x !== current), current].slice(-48))); drawSaved();
    } }, '+'));
  }

  function drawSV() {
    const ctx = sv.getContext('2d')!;
    const [r, g, b] = hsvToRgb(hue, 1, 1);
    const gx = ctx.createLinearGradient(0, 0, sv.width, 0);
    gx.addColorStop(0, '#fff'); gx.addColorStop(1, rgbToHex(r, g, b));
    ctx.fillStyle = gx; ctx.fillRect(0, 0, sv.width, sv.height);
    const gy = ctx.createLinearGradient(0, 0, 0, sv.height);
    gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(1, '#000');
    ctx.fillStyle = gy; ctx.fillRect(0, 0, sv.width, sv.height);
  }

  function update(emit = true) {
    current = rgbToHex(...hsvToRgb(hue, sat, val));
    svKnob.style.left = sat * 100 + '%';
    svKnob.style.top = (1 - val) * 100 + '%';
    svKnob.style.background = current;
    hueKnob.style.left = (hue / 360) * 100 + '%';
    swatch.style.background = current;
    if (document.activeElement !== hex) hex.value = current;
    drawMatches();
    if (emit) onChange(current);
  }

  function setHex(c: string, emit = true) {
    [hue, sat, val] = rgbToHsv(...hexToRgb(c));
    drawSV(); update(emit);
  }

  function drag(el: HTMLElement, fn: (fx: number, fy: number) => void) {
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const r = el.getBoundingClientRect();
        fn(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
      };
      move(e);
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); onDone?.(current); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
  }

  drag(svWrap, (fx, fy) => { sat = fx; val = 1 - fy; update(); });
  drag(hueBar, (fx) => { hue = Math.min(359.9, fx * 360); drawSV(); update(); });
  hex.addEventListener('input', () => {
    if (/^#?[0-9a-fA-F]{6}$/.test(hex.value)) setHex(hex.value.startsWith('#') ? hex.value : '#' + hex.value);
  });
  hex.addEventListener('change', () => onDone?.(current));

  function swatchBtn(c: string) {
    return h('button', { class: 'cm-cell', style: { background: c }, title: c, onclick: () => { setHex(c); onDone?.(current); } });
  }
  function fillGrids() {
    recents.replaceChildren(...recentColors().map(swatchBtn));
    basics.replaceChildren(...BASICS.map(swatchBtn));
  }
  fillGrids();
  drawSaved();

  drawSV();
  update(false);

  return h('div', { class: 'color-menu' },
    svWrap, hueBar,
    h('div', { class: 'cm-row' }, swatch, hex),
    recentColors().length ? h('div', { class: 'cm-label' }, 'Recent') : null,
    recents,
    h('div', { class: 'cm-label' }, 'Saved · hold to remove'),
    saved,
    h('div', { class: 'cm-label' }, 'Matching colours'),
    matches,
    h('div', { class: 'cm-label' }, 'Basics'),
    basics,
  );
}
