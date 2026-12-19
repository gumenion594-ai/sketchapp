// The custom easing curve: a graph of how a setting gets from one keyframe to the next
// (time along, amount up). Drag the two handles; the dot shows the movement playing.

import { h, dialog } from './dom';
import { cubicAt, CURVE_PRESETS } from '../model/anim';

const S = 240, PAD = 50; // graph size and room above/below for overshoot

export async function editCurve(start: number[]): Promise<number[] | null> {
  const c = [...start];
  const W = S + 24, H = S + PAD * 2;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `-12 0 ${W} ${H}`);
  svg.setAttribute('class', 'curve-svg');
  const X = (x: number) => x * S, Y = (y: number) => PAD + (1 - y) * S;
  const el = (tag: string, attrs: Record<string, string | number>) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    svg.append(e);
    return e;
  };
  el('rect', { x: 0, y: Y(1), width: S, height: S, class: 'cv-box' });
  for (let i = 1; i < 4; i++) {
    el('line', { x1: X(i / 4), y1: Y(0), x2: X(i / 4), y2: Y(1), class: 'cv-grid' });
    el('line', { x1: 0, y1: Y(i / 4), x2: S, y2: Y(i / 4), class: 'cv-grid' });
  }
  const arm1 = el('line', { class: 'cv-arm' }), arm2 = el('line', { class: 'cv-arm' });
  const path = el('path', { class: 'cv-path' });
  const h1 = el('circle', { r: 9, class: 'cv-handle' }), h2 = el('circle', { r: 9, class: 'cv-handle two' });
  const dot = el('circle', { r: 6, class: 'cv-dot' });
  const ball = h('div', { class: 'cv-ball' });
  const track = h('div', { class: 'cv-track' }, ball);
  const code = h('span', { class: 'pv' });
  const draw = () => {
    path.setAttribute('d', `M${X(0)},${Y(0)} C${X(c[0])},${Y(c[1])} ${X(c[2])},${Y(c[3])} ${X(1)},${Y(1)}`);
    for (const [a, hd, px, py, ex, ey] of [[arm1, h1, c[0], c[1], 0, 0], [arm2, h2, c[2], c[3], 1, 1]] as const) {
      a.setAttribute('x1', String(X(ex))); a.setAttribute('y1', String(Y(ey)));
      a.setAttribute('x2', String(X(px))); a.setAttribute('y2', String(Y(py)));
      hd.setAttribute('cx', String(X(px))); hd.setAttribute('cy', String(Y(py)));
    }
    code.textContent = c.map((v) => v.toFixed(2)).join(', ');
  };
  const drag = (hd: SVGElement, i: number) => {
    hd.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hd.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const r = svg.getBoundingClientRect(), k = W / r.width;
        const x = ((ev.clientX - r.left) * k - 12) / S, y = 1 - ((ev.clientY - r.top) * k - PAD) / S;
        c[i] = Math.max(0, Math.min(1, x));
        c[i + 1] = Math.max(-PAD / S, Math.min(1 + PAD / S, y));
        draw();
      };
      const up = () => { hd.removeEventListener('pointermove', move); hd.removeEventListener('pointerup', up); hd.removeEventListener('pointercancel', up); };
      hd.addEventListener('pointermove', move);
      hd.addEventListener('pointerup', up);
      hd.addEventListener('pointercancel', up);
    });
  };
  drag(h1, 0); drag(h2, 2);
  // preview: the dot runs along the curve and the ball moves across the track
  let raf = 0;
  const t0 = performance.now();
  const tick = (now: number) => {
    const ph = ((now - t0) / 1400) % 1.5;
    const t = Math.min(1, ph);
    const v = cubicAt(c, t);
    dot.setAttribute('cx', String(X(t))); dot.setAttribute('cy', String(Y(v)));
    ball.style.left = `calc(${(0.1 + v * 0.8) * 100}% - 8px)`;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  draw();
  const presets = h('div', { class: 'cv-presets' }, ...CURVE_PRESETS.map(([n, v]) =>
    h('button', { class: 'btn small', onclick: () => { c.splice(0, 4, ...v); draw(); } }, n)));
  const body = h('div', { class: 'curve-editor' },
    h('p', { class: 'dialog-text' }, 'Across: time to the next keyframe. Up: how far the setting has changed. Drag the two handles; past the top or bottom overshoots and comes back.'),
    svg, track, presets, h('div', { class: 'param-line' }, h('span', {}, 'Curve'), code));
  const r = await dialog({ title: 'Custom easing curve', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Use curve', value: 'ok', primary: true }] });
  cancelAnimationFrame(raf);
  return r === 'ok' ? c : null;
}
