// Turns pixels into editable outlines: the enclosed areas of a Drawing become Shapes, and a fill
// becomes a Shape. Plain geometry, so the same drawing always gives the same shapes. No AI.

import type { P2 } from './objects';

/**
 * Outlines of the set pixels, as closed loops along the pixel edges. Outer edges run one way round and
 * holes the other, so filling all loops together leaves the holes open.
 */
export function traceMask(inside: (x: number, y: number) => boolean, x0: number, y0: number, x1: number, y1: number): P2[][] {
  const w = x1 - x0 + 2, h = y1 - y0 + 2;
  // directions leaving each pixel corner (1 east, 2 south, 4 west, 8 north), with the inside on the right
  const out = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!inside(x, y)) continue;
    const i = (y - y0) * w + x - x0;
    if (y === y0 || !inside(x, y - 1)) out[i] |= 1;
    if (x === x1 || !inside(x + 1, y)) out[i + 1] |= 2;
    if (y === y1 || !inside(x, y + 1)) out[i + w + 1] |= 4;
    if (x === x0 || !inside(x - 1, y)) out[i + w] |= 8;
  }
  const step = [1, w, -1, -w], loops: P2[][] = [];
  for (let s = 0; s < out.length; s++) {
    while (out[s]) {
      let d = 0;
      while (!(out[s] & (1 << d))) d++;
      const pts: P2[] = [];
      let i = s;
      do {
        out[i] &= ~(1 << d);
        const x = i % w, y = (i - x) / w;
        i += step[d];
        const nx = i % w, ny = (i - nx) / w;
        // the middle of each edge: stairs along a slope come out as a slope
        pts.push({ x: x0 + (x + nx) / 2, y: y0 + (y + ny) / 2 });
        if (i === s && !(out[i] & (1 << ((d + 1) & 3)))) break;
        // right turn first, so areas that only touch at a corner stay apart
        const o = out[i];
        d = o & (1 << ((d + 1) & 3)) ? (d + 1) & 3 : o & (1 << d) ? d : (d + 3) & 3;
      } while (out[i] & (1 << d));
      if (pts.length > 3) loops.push(pts);
    }
  }
  return loops;
}

/** Fewer points for a closed loop, never further than `tol` from the original (Ramer-Douglas-Peucker). */
export function simplifyLoop(p: P2[], tol: number): P2[] {
  const n = p.length;
  if (n < 5) return p;
  // start from two points far apart
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < n; i++) { const d = (p[i].x - p[0].x) ** 2 + (p[i].y - p[0].y) ** 2; if (d > best) { best = d; a = i; } }
  best = -1;
  for (let i = 0; i < n; i++) { const d = (p[i].x - p[a].x) ** 2 + (p[i].y - p[a].y) ** 2; if (d > best) { best = d; b = i; } }
  const keep = new Uint8Array(n);
  keep[a] = keep[b] = 1;
  const stack: [number, number][] = [[a, b < a ? b + n : b], [b, a < b ? a + n : a]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const A = p[s % n], B = p[e % n], dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy || 1e-9;
    let at = -1, far = tol * tol;
    for (let i = s + 1; i < e; i++) {
      const q = p[i % n], t = Math.max(0, Math.min(1, ((q.x - A.x) * dx + (q.y - A.y) * dy) / L2));
      const d = (q.x - A.x - t * dx) ** 2 + (q.y - A.y - t * dy) ** 2;
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at % n] = 1; stack.push([s, at], [at, e]); }
  }
  return p.filter((_, i) => keep[i]);
}

export function loopArea(p: P2[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y;
  return a / 2;
}

export interface Outline { points: P2[]; more: P2[][] }

/** Loops → one outline: the biggest loop first, tiny ones dropped, points rounded and moved by (dx, dy). */
export function toOutline(loops: P2[][], tol: number, dx = 0, dy = 0): Outline | null {
  const r = (v: number) => Math.round(v * 4) / 4;
  const ls = loops.map((l) => ({ l: simplifyLoop(l, tol), a: Math.abs(loopArea(l)) }))
    .filter((q) => q.l.length > 2 && q.a > 6).sort((a, b) => b.a - a.a)
    .map((q) => q.l.map((v) => ({ x: r(v.x + dx), y: r(v.y + dy) })));
  return ls.length ? { points: ls[0], more: ls.slice(1) } : null;
}

export interface AreaOptions {
  /** Openings narrower than this still count as closed (px). */
  gap: number;
  /** Areas with fewer pixels are skipped. */
  minSize: number;
  /** The edge of the picture closes areas too (else whatever reaches it is outside). */
  edge: boolean;
}

export interface FoundArea { size: number; loops: P2[][]; at: P2 }

/**
 * Every area the lines enclose, biggest first. `ink` says how opaque each pixel is (0..255).
 * Areas reach under the lines up to their middle, so no light gap shows between a colour and its line.
 */
export function findAreas(ink: Uint8Array, w: number, h: number, opt: AreaOptions): FoundArea[] {
  const n = w * h, WALL = 100;
  // distance to the nearest line, 3 per pixel (chamfer)
  const dist = new Uint16Array(n);
  for (let i = 0; i < n; i++) dist[i] = ink[i] > WALL ? 0 : 60000;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; let v = dist[i]; if (!v) continue;
    if (x) v = Math.min(v, dist[i - 1] + 3);
    if (y) { v = Math.min(v, dist[i - w] + 3); if (x) v = Math.min(v, dist[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, dist[i - w + 1] + 4); }
    dist[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; let v = dist[i]; if (!v) continue;
    if (x < w - 1) v = Math.min(v, dist[i + 1] + 3);
    if (y < h - 1) { v = Math.min(v, dist[i + w] + 3); if (x < w - 1) v = Math.min(v, dist[i + w + 1] + 4); if (x) v = Math.min(v, dist[i + w - 1] + 4); }
    dist[i] = v;
  }
  const label = new Int32Array(n), queue = new Int32Array(n);
  let next = 1; // label 1 = outside
  const flood = (seeds: number[], id: number, R: number) => {
    let head = 0, tail = 0;
    for (const s of seeds) if (!label[s] && dist[s] > R) { label[s] = id; queue[tail++] = s; }
    while (head < tail) {
      const i = queue[head++], x = i % w;
      const go = (j: number) => { if (!label[j] && dist[j] > R) { label[j] = id; queue[tail++] = j; } };
      if (x) go(i - 1); if (x < w - 1) go(i + 1); if (i >= w) go(i - w); if (i < n - w) go(i + w);
    }
    return tail;
  };
  /** Every label grows into free pixels at the same speed. `wall`: may go under lines. */
  const grow = (wall: boolean, steps: number) => {
    let to = 0;
    for (let i = 0; i < n; i++) {
      if (!label[i]) continue;
      const x = i % w;
      if ((x && !label[i - 1]) || (x < w - 1 && !label[i + 1]) || (i >= w && !label[i - w]) || (i < n - w && !label[i + w])) queue[to++] = i;
    }
    let from = 0;
    for (let s = 0; s < steps && from < to; s++) {
      const end = to;
      for (; from < end; from++) {
        const i = queue[from], x = i % w, id = label[i];
        const go = (j: number) => { if (!label[j] && (wall || dist[j] > 0)) { label[j] = id; queue[to++] = j; } };
        if (x) go(i - 1); if (x < w - 1) go(i + 1); if (i >= w) go(i - w); if (i < n - w) go(i + w);
      }
    }
  };
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const R = Math.round(opt.gap * 1.5);
  if (!opt.edge) { flood(border, 1, R); if (R) for (const b of border) if (!label[b] && dist[b] > 0) label[b] = 1; }
  for (let i = 0; i < n; i++) if (!label[i] && dist[i] > R) flood([i], ++next, R);
  if (R) {
    grow(false, w + h);
    // closed spots too narrow for the gap size still count
    for (let i = 0; i < n; i++) if (!label[i] && dist[i] > 0) flood([i], ++next, 0);
  }
  // count the visible part, then let everything meet under the lines
  const size = new Int32Array(next + 1);
  for (let i = 0; i < n; i++) size[label[i]]++;
  size[0] = 0;
  grow(true, 60);
  const box = new Int32Array((next + 1) * 4);
  for (let k = 0; k <= next; k++) { box[k * 4] = w; box[k * 4 + 1] = h; box[k * 4 + 2] = -1; box[k * 4 + 3] = -1; }
  for (let i = 0; i < n; i++) {
    const k = label[i] * 4, x = i % w, y = (i - x) / w;
    if (x < box[k]) box[k] = x; if (y < box[k + 1]) box[k + 1] = y; if (x > box[k + 2]) box[k + 2] = x; if (y > box[k + 3]) box[k + 3] = y;
  }
  const found: FoundArea[] = [];
  for (let id = 2; id <= next; id++) {
    if (size[id] < Math.max(1, opt.minSize)) continue;
    const b = box.subarray(id * 4, id * 4 + 4);
    // the spot furthest from any line, used to recognise the area again later
    let at = -1;
    for (let y = b[1]; y <= b[3]; y++) for (let x = b[0]; x <= b[2]; x++) { const i = y * w + x; if (label[i] === id && (at < 0 || dist[i] > dist[at])) at = i; }
    found.push({ size: size[id], loops: traceMask((x, y) => label[y * w + x] === id, b[0], b[1], b[2], b[3]), at: { x: at % w + 0.5, y: Math.floor(at / w) + 0.5 } });
  }
  return found.sort((a, b) => b.size - a.size);
}
