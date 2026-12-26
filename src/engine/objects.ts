// Looks, masks and effects of the object types from the design doc's object table.
// Everything here is deterministic: the same settings always give the same pixels.

import { needFont } from './fonts';
import type { Obj } from '../model/types';

type AnyCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export interface Rect { x: number; y: number; w: number; h: number }
export interface P2 { x: number; y: number }

/** Object types that fill their whole parent (or the canvas). */
export const FILL_TYPES = ['color', 'gradient', 'pattern', 'noise', 'hatching', 'fractal'];
/** Types whose control points make a path. */
export const PATH_TYPES = ['shape', 'cutout', 'line'];

// ------------------------------------------------------------------ paths
/** Smooth path through control points. smooth 0 = straight segments, 1 = round. */
export function pointsPath(pts: P2[], smooth: number, closed: boolean): Path2D {
  const p = new Path2D();
  const n = pts.length;
  if (n === 0) return p;
  if (n === 1) { p.arc(pts[0].x, pts[0].y, 0.5, 0, Math.PI * 2); return p; }
  const t = Math.max(0, Math.min(1, smooth)) * 0.5;
  const at = (i: number) => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  p.moveTo(pts[0].x, pts[0].y);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) * t / 1.5, y: p1.y + (p2.y - p0.y) * t / 1.5 };
    const c2 = { x: p2.x - (p3.x - p1.x) * t / 1.5, y: p2.y - (p3.y - p1.y) * t / 1.5 };
    p.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p2.x, p2.y);
  }
  if (closed) p.closePath();
  return p;
}

/** Whole outline of a Shape, Cutout or Line: its points plus any further loops (holes, merged parts). */
export function outlinePath(p: Record<string, any>, closed = true): Path2D {
  const path = pointsPath(p.points ?? [], p.smooth ?? 0.5, closed);
  for (const l of (p.more ?? []) as P2[][]) if (l.length > 2) path.addPath(pointsPath(l, p.smooth ?? 0.5, true));
  return path;
}

/** The loops of an outline, the main one first. */
export function outlineLoops(p: Record<string, any>): P2[][] { return [p.points ?? [], ...((p.more ?? []) as P2[][])]; }

/** An object's own turn, stretch and slant around its position (Text, Images and fills). */
export function objMatrix(o: Obj): DOMMatrix | null {
  const p = o.props;
  if (!p || o.type === 'camera' || (p.rot === undefined && p.sx === undefined)) return null;
  return new DOMMatrix().rotate(p.rot ?? 0).multiply(new DOMMatrix([1, 0, p.sk ?? 0, 1, 0, 0])).scale(p.sx ?? 1, p.sy ?? 1);
}

/** Points along a smooth path, about `step` apart. */
export function samplePath(pts: P2[], smooth: number, closed: boolean, step = 3): P2[] {
  const n = pts.length, out: P2[] = [];
  if (n < 2) return pts.slice();
  const t = Math.max(0, Math.min(1, smooth)) * 0.5;
  const at = (i: number) => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) * t / 1.5, y: p1.y + (p2.y - p0.y) * t / 1.5 }, c2 = { x: p2.x - (p3.x - p1.x) * t / 1.5, y: p2.y - (p3.y - p1.y) * t / 1.5 };
    const m = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
    for (let k = 0; k < m; k++) {
      const u = k / m, v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
      out.push({ x: a * p1.x + b * c1.x + c * c2.x + d * p2.x, y: a * p1.y + b * c1.y + c * c2.y + d * p2.y });
    }
  }
  out.push(closed ? { ...pts[0] } : { ...pts[n - 1] });
  return out;
}

/** Turns a drawn stroke into a few control points (Ramer-Douglas-Peucker; fixed algorithm). */
export function simplifyStroke(pts: P2[], tolerance: number, closed: boolean): P2[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, bd = 0;
    const ax = pts[a].x, ay = pts[a].y, dx = pts[b].x - ax, dy = pts[b].y - ay;
    const len = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      // an outline that ends where it began: measure from that point instead of a line
      const d = len < 1e-6 ? Math.hypot(pts[i].x - ax, pts[i].y - ay) : Math.abs((pts[i].x - ax) * dy - (pts[i].y - ay) * dx) / len;
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0 && bd > tolerance) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  let out = pts.filter((_, i) => keep[i]).map((q) => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 }));
  if (closed && out.length > 3) {
    const f = out[0], l = out[out.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) < tolerance * 4) out = out.slice(0, -1);
  }
  return out;
}

// ------------------------------------------------------------------ colours
export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
/** Colour between a and b, going through the hues between them (as the doc says). */
export function mixHue(a: string, b: string, t: number): string {
  const A = rgbToHsv(...hexRgb(a)), B = rgbToHsv(...hexRgb(b));
  let dh = B[0] - A[0];
  if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
  // greys have no hue: take the other colour's hue
  const h0 = A[1] < 0.05 ? B[0] : A[0], dh2 = A[1] < 0.05 || B[1] < 0.05 ? 0 : dh;
  const [r, g, bb] = hsvToRgb((h0 + dh2 * t + 360) % 360, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  return `rgb(${r | 0},${g | 0},${bb | 0})`;
}

// ------------------------------------------------------------------ deterministic noise
function hash(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x: number, y: number, seed: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed), c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}
function fbm(x: number, y: number, seed: number, oct = 4) {
  let v = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) { v += amp * valueNoise(x * f, y * f, seed + i * 17); tot += amp; amp *= 0.5; f *= 2; }
  return v / tot;
}
function cells(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let best = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const px = xi + i + hash(xi + i, yi + j, seed), py = yi + j + hash(xi + i, yi + j, seed + 1);
    best = Math.min(best, Math.hypot(x - px, y - py));
  }
  return Math.min(1, best);
}
export function noiseValue(kind: string, x: number, y: number, seed: number): number {
  switch (kind) {
    case 'cells': return cells(x, y, seed);
    case 'marble': return 0.5 + 0.5 * Math.sin(x * 1.3 + fbm(x, y, seed) * 6);
    case 'wood': { const r = Math.hypot(x, y) * 1.5 + fbm(x, y, seed) * 2; return r - Math.floor(r); }
    case 'value': return valueNoise(x, y, seed);
    default: return fbm(x, y, seed);
  }
}

// ------------------------------------------------------------------ caches
const cache = new Map<string, OffscreenCanvas>();
function cached(key: string, make: () => OffscreenCanvas): OffscreenCanvas {
  let c = cache.get(key);
  if (!c) {
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
    c = make();
    cache.set(key, c);
  }
  return c;
}

const images = new Map<string, HTMLImageElement>();
let onImage: (() => void) | null = null;
export function setImageLoadedCallback(fn: () => void) { onImage = fn; }
/** Returns a loaded image for a data URL / URL, or null while it loads. */
export function getImage(src: string): HTMLImageElement | null {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = () => onImage?.();
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

// ------------------------------------------------------------------ looks
/**
 * Draws an object's own look. ctx is already transformed to document space
 * (with the object's x/y offset applied). `area` is what fills cover.
 */
export function drawLook(o: Obj, ctx: AnyCtx, area: Rect, scale: number, parent?: Obj): void {
  const p = (o.props ?? {}) as Record<string, any>;
  switch (o.type) {
    case 'gradient': drawGradient(p, ctx, area); break;
    case 'pattern': {
      if (!p.src) { ctx.fillStyle = checkerPattern(ctx); ctx.fillRect(area.x, area.y, area.w, area.h); break; }
      const img = getImage(p.src);
      if (!img) break;
      const pat = ctx.createPattern(img, 'repeat')!;
      const s = p.scale ?? 1;
      pat.setTransform(new DOMMatrix().scale(s, s));
      ctx.fillStyle = pat;
      ctx.fillRect(area.x, area.y, area.w, area.h);
      break;
    }
    case 'noise': drawNoise(o, p, ctx, area); break;
    case 'hatching':
      if (p.mode === 'shape' && followsShape(parent)) drawShapeRings(o, parent!, ctx, area);
      else if (p.mode === 'line' && parent?.type === 'line' && parent.props?.points?.length > 1) drawShapeRings(o, parent, ctx, area);
      else drawHatching(p, ctx, area, scale);
      break;
    case 'fractal': drawFractal(o, p, ctx, area); break;
    case 'line': {
      const pts = p.points as P2[] | undefined;
      if (!pts?.length || !(p.thickness > 0)) break;
      ctx.lineWidth = p.thickness;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = p.color || '#000';
      ctx.stroke(outlinePath(p, false));
      break;
    }
    case 'text': {
      if (!p.text) break;
      if (parent?.type === 'line' && parent.props?.points?.length > 1) { drawTextOnLine(o, parent, ctx); break; }
      ctx.fillStyle = p.color || '#000';
      ctx.font = textFont(p);
      ctx.textBaseline = 'top';
      ctx.textAlign = p.align || 'left';
      const lh = (p.size || 64) * 1.2;
      String(p.text).split('\n').forEach((line: string, i: number) => ctx.fillText(line, 0, i * lh));
      break;
    }
    case 'image': {
      if (!p.src) break;
      const img = getImage(p.src);
      if (img) ctx.drawImage(img, 0, 0, p.w || img.naturalWidth, p.h || img.naturalHeight);
      break;
    }
  }
}

/** Draws where an object's children may show (opaque = show). */
export function drawMask(o: Obj, ctx: AnyCtx, area: Rect, scale: number, work: Rect, parent?: Obj): void {
  const p = (o.props ?? {}) as Record<string, any>;
  ctx.fillStyle = '#000';
  switch (o.type) {
    case 'shape':
      if (p.points?.length > 2) ctx.fill(outlinePath(p));
      break;
    case 'cutout': {
      // everything except the region
      ctx.save();
      ctx.translate(-o.x, -o.y);
      ctx.fillRect(work.x - 4, work.y - 4, work.w + 8, work.h + 8);
      ctx.restore();
      if (p.points?.length > 2) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fill(outlinePath(p));
        ctx.globalCompositeOperation = 'source-over';
      }
      break;
    }
    case 'line': {
      if (!p.points?.length) break;
      if (!(p.thickness > 0)) break;
      ctx.lineWidth = p.thickness;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#000';
      ctx.stroke(outlinePath(p, false));
      break;
    }
    default:
      if (FILL_TYPES.includes(o.type)) ctx.fillRect(area.x - 4, area.y - 4, area.w + 8, area.h + 8);
      else drawLook(o, ctx, area, scale, parent);
  }
}

/** Text that follows its parent Line, letter by letter. */
function drawTextOnLine(o: Obj, line: Obj, ctx: AnyCtx) {
  const p = o.props as Record<string, any>, lp = line.props as Record<string, any>;
  const path = samplePath(lp.points, lp.smooth ?? 0.5, false, 2).map((q) => ({ x: q.x + line.x, y: q.y + line.y }));
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  const L = at[at.length - 1];
  ctx.save();
  ctx.translate(-o.x, -o.y); // its place comes from the Line
  ctx.font = textFont(p);
  ctx.fillStyle = p.color || '#000';
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const text = String(p.text).replace(/\n/g, ' '), W = ctx.measureText(text).width;
  const start = (p.along ?? 0) * L + (p.align === 'center' ? (L - W) / 2 : p.align === 'right' ? L - W : 0);
  const lift = (lp.thickness || 0) / 2 + (p.lift ?? 4);
  let k = 1;
  const letters = Array.from(text);
  let done = '';
  for (const c of letters) {
    const x0 = ctx.measureText(done).width;
    done += c;
    const mid = start + (x0 + ctx.measureText(done).width) / 2;
    if (mid < 0 || mid > L) continue;
    while (k < at.length - 1 && at[k] < mid) k++;
    const a = path[k - 1], b = path[k], f = (mid - at[k - 1]) / (at[k] - at[k - 1] || 1);
    // direction taken over a letter's width, so letters don't jitter on small bends
    const s0 = path[Math.max(0, k - 5)], s1 = path[Math.min(path.length - 1, k + 4)];
    ctx.save();
    ctx.translate(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
    ctx.rotate(Math.atan2(s1.y - s0.y, s1.x - s0.x));
    ctx.fillText(c, -(mid - start - x0), -lift);
    ctx.restore();
  }
  ctx.restore();
}

export function textFont(p: Record<string, any>) {
  needFont(p.font || 'sans', String(p.text ?? ''));
  const fam: Record<string, string> = {
    sans: 'Inter, system-ui, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'ui-monospace, Menlo, monospace',
    rounded: '"Arial Rounded MT Bold", "Nunito", system-ui, sans-serif', hand: '"Comic Sans MS", "Segoe Print", "Patrick Hand", cursive',
  };
  return `${p.italic ? 'italic ' : ''}${p.bold ? '700 ' : '400 '}${p.size || 64}px ${fam[p.font || 'sans'] ?? `"${p.font}", ${fam.sans}`}`;
}

/** Bounds of a text object's look (object coords). */
export function textBounds(p: Record<string, any>): Rect {
  const c = new OffscreenCanvas(1, 1).getContext('2d')!;
  c.font = textFont(p);
  const lines = String(p.text || '').split('\n');
  const w = Math.max(...lines.map((l) => c.measureText(l).width), 1);
  const lh = (p.size || 64) * 1.2;
  const x = p.align === 'center' ? -w / 2 : p.align === 'right' ? -w : 0;
  return { x, y: 0, w, h: lh * lines.length };
}

let checker: CanvasPattern | null = null;
function checkerPattern(ctx: AnyCtx) {
  if (checker) return checker;
  const c = new OffscreenCanvas(32, 32), g = c.getContext('2d')!;
  g.fillStyle = '#ddd'; g.fillRect(0, 0, 32, 32); g.fillStyle = '#aaa'; g.fillRect(0, 0, 16, 16); g.fillRect(16, 16, 16, 16);
  checker = ctx.createPattern(c, 'repeat')!;
  return checker;
}

/** Most colours between the first and the last one of a gradient. */
export const MAX_MIDS = 6;
/** Colours between the first and the last one. Kept as separate settings (k1, p1, k2…) so each can be a keyframe. */
export function midColors(p: Record<string, any>): { color: string; at: number }[] {
  const out: { color: string; at: number }[] = [];
  for (let i = 1; i <= Math.min(MAX_MIDS, Math.round(p.n ?? 0)); i++) if (p['k' + i]) out.push({ color: p['k' + i], at: Math.max(0, Math.min(1, p['p' + i] ?? 0.5)) });
  return out;
}

/** Every colour of a gradient with its place from 0 to 1. */
export function gradientStops(p: Record<string, any>): [number, string][] {
  const c0 = p.c0 || '#4C8DFF', c1 = p.c1 || '#FF4D8D', range = Math.max(0.02, Math.min(1, p.range ?? 1)), start = (1 - range) / 2;
  if (p.mono) {
    // shades of one colour
    const [r, g, b] = hexRgb(c0), to = (v: number, k: number) => `rgb(${[r, g, b].map((q) => Math.round(q + (v - q) * k)).join()})`, me = to(0, 0);
    const list: [number, string][] = p.mono === 'light' ? [[0, me], [1, to(255, 0.85)]] : p.mono === 'dark' ? [[0, me], [1, to(0, 0.8)]]
      : p.mono === 'clear' ? [[0, me], [1, `rgba(${r},${g},${b},0)`]] : [[0, to(255, 0.75)], [0.5, me], [1, to(0, 0.7)]];
    return list.map(([t, c]) => [start + t * range, c]);
  }
  const all = [{ color: c0, at: 0 }, ...midColors(p).sort((a, b) => a.at - b.at), { color: c1, at: 1 }];
  const out: [number, string][] = [], steps = 12;
  for (let k = 0; k < all.length - 1; k++) for (let i = k ? 1 : 0; i <= steps; i++) {
    const t = i / steps;
    out.push([start + (all[k].at + (all[k + 1].at - all[k].at) * t) * range, mixHue(all[k].color, all[k + 1].color, t)]);
  }
  return out;
}

function drawGradient(p: Record<string, any>, ctx: AnyCtx, area: Rect) {
  const x0 = p.x0 ?? area.x, y0 = p.y0 ?? area.y, x1 = p.x1 ?? area.x + area.w, y1 = p.y1 ?? area.y + area.h;
  const g = p.kind === 'radial'
    ? ctx.createRadialGradient(x0, y0, 0, x0, y0, Math.max(1, Math.hypot(x1 - x0, y1 - y0)))
    : ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [t, c] of gradientStops(p)) g.addColorStop(t, c);
  ctx.globalAlpha *= Math.max(0, Math.min(1, p.strength ?? 1));
  ctx.fillStyle = g;
  ctx.fillRect(area.x - 4, area.y - 4, area.w + 8, area.h + 8);
}

function drawNoise(o: Obj, p: Record<string, any>, ctx: AnyCtx, area: Rect) {
  const scale = Math.max(2, p.scale ?? 80);
  const look = p.look || 'smooth';
  const px = look === 'pixelated' ? Math.max(2, p.pixel ?? 16) : look === 'dotted' ? Math.max(4, p.spacing ?? 14) : Math.max(2, scale / 16);
  const cols = Math.min(1024, Math.ceil(area.w / px)), rows = Math.min(1024, Math.ceil(area.h / px));
  const key = ['noise', JSON.stringify(p), area.x, area.y, area.w, area.h].join('|');
  const c0 = hexRgb(p.c0 || '#1d1d1f'), c1 = hexRgb(p.c1 || '#ffffff');
  const contrast = p.contrast ?? 1, seed = p.seed ?? 1, kind = p.noise || 'clouds';
  const val = (x: number, y: number) => {
    let v = noiseValue(kind, x / scale, y / scale, seed);
    v = Math.max(0, Math.min(1, (v - 0.5) * contrast + 0.5));
    return v;
  };
  if (look === 'dotted') {
    const tex = cached(key, () => {
      const c = new OffscreenCanvas(Math.max(1, Math.ceil(area.w)), Math.max(1, Math.ceil(area.h)));
      const g = c.getContext('2d')!;
      g.fillStyle = `rgb(${c1})`; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = `rgb(${c0})`;
      const dot = p.dotSize ?? 0.9;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        let x = (i + 0.5) * px, y = (j + 0.5) * px;
        if (p.scattered) { x += (hash(i, j, seed) - 0.5) * px; y += (hash(i, j, seed + 7) - 0.5) * px; }
        const v = 1 - val(area.x + x, area.y + y);
        const r = Math.sqrt(v) * px * 0.5 * dot * 1.3;
        if (r > 0.3) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
      }
      return c;
    });
    ctx.drawImage(tex, area.x, area.y);
    return;
  }
  const tex = cached(key, () => {
    const c = new OffscreenCanvas(Math.max(1, cols), Math.max(1, rows));
    const g = c.getContext('2d')!;
    const d = g.createImageData(c.width, c.height);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const v = val(area.x + (i + 0.5) * px, area.y + (j + 0.5) * px);
      const k = (j * cols + i) * 4;
      for (let ch = 0; ch < 3; ch++) d.data[k + ch] = c0[ch] + (c1[ch] - c0[ch]) * v;
      d.data[k + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    return c;
  });
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = look !== 'pixelated';
  ctx.drawImage(tex, area.x, area.y, cols * px, rows * px);
  ctx.imageSmoothingEnabled = smooth;
  void o;
}

function drawHatching(p: Record<string, any>, ctx: AnyCtx, area: Rect, scale: number) {
  const mode = p.mode || 'simple';
  const sp = Math.max(2, p.spacing ?? 16), th = Math.max(0.3, p.thickness ?? 2);
  ctx.strokeStyle = ctx.fillStyle = p.color || '#1d1d1f';
  ctx.globalAlpha *= p.opacity ?? 1;
  ctx.lineWidth = th;
  const cx = area.x + area.w / 2, cy = area.y + area.h / 2, R = Math.hypot(area.w, area.h) / 2 + sp;
  const lines = (deg: number) => {
    const a = (deg * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    ctx.beginPath();
    for (let d = -Math.ceil(R / sp) * sp; d <= R; d += sp) {
      const ox = cx + nx * d, oy = cy + ny * d;
      ctx.moveTo(ox - ux * R, oy - uy * R); ctx.lineTo(ox + ux * R, oy + uy * R);
    }
    ctx.stroke();
  };
  if (mode === 'double') { lines(p.angle ?? 45); lines(p.angle2 ?? 135); }
  else if (mode === 'dots') {
    const r = th;
    for (let y = Math.floor(area.y / sp) * sp; y < area.y + area.h + sp; y += sp)
      for (let x = Math.floor(area.x / sp) * sp; x < area.x + area.w + sp; x += sp) {
        const row = Math.round(y / sp);
        ctx.beginPath(); ctx.arc(x + (row % 2 ? sp / 2 : 0), y, r, 0, Math.PI * 2); ctx.fill();
      }
  } else if (mode === 'concentric') {
    const ccx = p.cx ?? cx, ccy = p.cy ?? cy;
    const far = Math.max(...[[area.x, area.y], [area.x + area.w, area.y], [area.x, area.y + area.h], [area.x + area.w, area.y + area.h]].map(([x, y]) => Math.hypot(x - ccx, y - ccy)));
    for (let r = sp; r < far + sp; r += sp) { ctx.beginPath(); ctx.arc(ccx, ccy, r, 0, Math.PI * 2); ctx.stroke(); }
  } else lines(p.angle ?? 45);
  void scale;
}

// Follow the shape: copies of the parent Shape/Cutout outline, each bigger by the
// spacing. Ring k is a fat stroke of the outline (width 2d+t) minus a slightly thinner
// one (2d-t); drawn from the outside in so each erase only clears what's still to come.
// Miter joins keep corners sharp, so a triangle gives bigger triangles.
export function followsShape(parent?: Obj): boolean {
  return !!parent && (parent.type === 'shape' || parent.type === 'cutout') && (parent.props as any)?.points?.length > 2;
}

/** Draws the rings with ctx set up for `o` (translated by o.x/o.y). Children are clipped by the parent's grandparent, not the parent. */
export function drawShapeRings(o: Obj, parent: Obj, ctx: AnyCtx, area: Rect, solid = false) {
  const p = (o.props ?? {}) as Record<string, any>, pp = (parent.props ?? {}) as Record<string, any>;
  const isLine = parent.type === 'line';
  let pts = pp.points as P2[];
  const sp = Math.max(2, p.spacing ?? 16), th = Math.max(0.3, p.thickness ?? 2);
  const dx = parent.x - o.x, dy = parent.y - o.y;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { x, y } of pts) { x0 = Math.min(x0, x + dx); y0 = Math.min(y0, y + dy); x1 = Math.max(x1, x + dx); y1 = Math.max(y1, y + dy); }
  // far enough to reach every corner of the area from the shape
  const far = Math.max(area.x + area.w - x0, x1 - area.x, area.y + area.h - y0, y1 - area.y, 0);
  const n = Math.min(600, Math.ceil(far / sp) + 1);
  const path = new Path2D();
  if (isLine) {
    // the ends run on straight, so the strokes cross the whole parent
    pts = samplePath(pts, pp.smooth ?? 0.5, false, 6);
    const ext = (q: P2, r: P2) => { const l = Math.hypot(q.x - r.x, q.y - r.y) || 1; return { x: q.x + (q.x - r.x) / l * far * 2, y: q.y + (q.y - r.y) / l * far * 2 }; };
    pts = [ext(pts[0], pts[Math.min(3, pts.length - 1)]), ...pts, ext(pts[pts.length - 1], pts[Math.max(0, pts.length - 4)])];
    path.addPath(pointsPath(pts, 0, false), new DOMMatrix().translate(dx, dy));
  } else path.addPath(outlinePath(pp), new DOMMatrix().translate(dx, dy));
  const cv = ctx.canvas as OffscreenCanvas;
  const buf = new OffscreenCanvas(cv.width, cv.height).getContext('2d')!;
  buf.setTransform(ctx.getTransform());
  buf.lineJoin = isLine ? 'round' : 'miter'; buf.miterLimit = 60;
  buf.strokeStyle = buf.fillStyle = solid ? '#000' : (p.color || '#1d1d1f');
  for (let k = n; k >= 1; k--) {
    const d = k * sp;
    buf.globalCompositeOperation = 'source-over';
    buf.lineWidth = 2 * d + th; buf.stroke(path);
    buf.globalCompositeOperation = 'destination-out';
    buf.lineWidth = Math.max(0.01, 2 * d - th); buf.stroke(path);
  }
  // the fat strokes also reach inside the outline: keep only what's outside
  if (!isLine) buf.fill(path);
  else if (!(pp.thickness > 0)) { buf.globalCompositeOperation = 'source-over'; buf.lineWidth = th; buf.stroke(path); }
  ctx.save();
  if (!solid) ctx.globalAlpha *= p.opacity ?? 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(buf.canvas, 0, 0);
  ctx.restore();
}

// ------------------------------------------------------------------ fractals
const PALETTES: Record<string, string[]> = {
  fire: ['#000000', '#5a0a00', '#c42a00', '#ff8a00', '#ffe066', '#ffffff'],
  ocean: ['#020b1f', '#0b3b6f', '#1f7fbf', '#5fd4e8', '#e8fbff'],
  grey: ['#000000', '#ffffff'],
  rainbow: ['#ff004c', '#ff9a00', '#ffe600', '#22d46a', '#2a8cff', '#8a3cff', '#ff004c'],
  forest: ['#0b1a0b', '#1f4d1f', '#5c9e2e', '#d8e86a', '#fff6c2'],
};
function paletteColor(name: string, t: number): [number, number, number] {
  const pal = (PALETTES[name] ?? PALETTES.fire).map(hexRgb);
  t = Math.max(0, Math.min(0.9999, t)) * (pal.length - 1);
  const i = Math.floor(t), f = t - i;
  return [0, 1, 2].map((k) => pal[i][k] + (pal[i + 1][k] - pal[i][k]) * f) as [number, number, number];
}

function drawFractal(o: Obj, p: Record<string, any>, ctx: AnyCtx, area: Rect) {
  const f = p.formula || 'mandelbrot';
  const res = Math.min(900, Math.max(area.w, area.h));
  const s = res / Math.max(area.w, area.h);
  const W = Math.max(1, Math.round(area.w * s)), H = Math.max(1, Math.round(area.h * s));
  const key = ['fractal', JSON.stringify(p), W, H].join('|');
  const tex = cached(key, () => {
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d')!;
    if (['mandelbrot', 'julia', 'burningship', 'newton'].includes(f)) escapeFractal(g, W, H, p, f);
    else lineFractal(g, W, H, p, f);
    return c;
  });
  ctx.drawImage(tex, area.x, area.y, area.w, area.h);
  void o;
}

function escapeFractal(g: OffscreenCanvasRenderingContext2D, W: number, H: number, p: Record<string, any>, f: string) {
  const d = g.createImageData(W, H);
  const iter = Math.max(8, Math.min(2000, p.iterations ?? 120));
  const zoom = Math.max(0.01, p.zoom ?? 1);
  const cx = p.cx ?? (f === 'mandelbrot' ? -0.6 : f === 'burningship' ? -0.4 : 0), cy = p.cy ?? (f === 'burningship' ? -0.6 : 0);
  const rot = ((p.rotation ?? 0) * Math.PI) / 180, cr = Math.cos(rot), sr = Math.sin(rot);
  const span = 3.2 / zoom, k = span / Math.max(W, H);
  const jr = p.jr ?? -0.8, ji = p.ji ?? 0.156, power = Math.max(2, Math.round(p.power ?? 2));
  const inside = hexRgb(p.inside || '#000000'), banded = !!p.banded, pal = p.palette || 'fire';
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ux = (x - W / 2) * k, uy = (y - H / 2) * k;
    const re = cx + ux * cr - uy * sr, im = cy + ux * sr + uy * cr;
    let zr: number, zi: number, cR: number, cI: number;
    if (f === 'julia') { zr = re; zi = im; cR = jr; cI = ji; } else { zr = 0; zi = 0; cR = re; cI = im; }
    let n = 0, col: [number, number, number] | null = null;
    if (f === 'newton') {
      // z^3 - 1: colour by which root it reaches
      zr = re; zi = im;
      for (; n < iter; n++) {
        const r2 = zr * zr - zi * zi, i2 = 2 * zr * zi;            // z^2
        const r3 = r2 * zr - i2 * zi, i3 = r2 * zi + i2 * zr;      // z^3
        const dr = 3 * r2, di = 3 * i2;                            // 3z^2
        const den = dr * dr + di * di || 1e-12;
        const nr = r3 - 1, ni = i3;
        zr -= (nr * dr + ni * di) / den; zi -= (ni * dr - nr * di) / den;
        if (Math.abs(nr) + Math.abs(ni) < 1e-6) break;
      }
      const root = zr > 0 ? 0 : zi > 0 ? 1 : 2;
      const c = paletteColor(pal, (root + 0.5) / 3);
      const shade = 1 - Math.min(1, n / 40);
      col = [c[0] * (0.35 + 0.65 * shade), c[1] * (0.35 + 0.65 * shade), c[2] * (0.35 + 0.65 * shade)];
    } else {
      let r2 = 0;
      for (; n < iter; n++) {
        if (f === 'burningship') { zr = Math.abs(zr); zi = Math.abs(zi); }
        let nr = zr, ni = zi;
        for (let q = 1; q < power; q++) { const t = nr * zr - ni * zi; ni = nr * zi + ni * zr; nr = t; }
        zr = nr + cR; zi = ni + cI;
        r2 = zr * zr + zi * zi;
        if (r2 > 256) break;
      }
      if (n < iter) {
        const sm = banded ? n : n + 1 - Math.log(Math.log(Math.sqrt(r2))) / Math.log(power);
        col = paletteColor(pal, ((sm / 48) % 1 + 1) % 1);
      }
    }
    const i = (y * W + x) * 4;
    const c = col ?? inside;
    d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2]; d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
}

function lineFractal(g: OffscreenCanvasRenderingContext2D, W: number, H: number, p: Record<string, any>, f: string) {
  const bg = p.background || '#ffffff', col = p.color || '#1d1d1f';
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.fillStyle = col; g.strokeStyle = col;
  g.lineWidth = Math.max(0.5, p.thickness ?? 1.5);
  g.lineCap = 'round';
  const zoom = Math.max(0.05, p.zoom ?? 1);
  const S = Math.min(W, H) * 0.9 * zoom;
  g.translate(W / 2 + (p.cx ?? 0) * S, H / 2 + (p.cy ?? 0) * S);
  g.rotate(((p.rotation ?? 0) * Math.PI) / 180);
  const depth = Math.max(1, Math.min(f === 'dragon' ? 16 : f === 'tree' ? 14 : 7, Math.round(p.depth ?? (f === 'dragon' ? 12 : f === 'tree' ? 10 : 5))));
  let seed = (p.seed ?? 1) >>> 0 || 1;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  if (f === 'sierpinski') {
    const tri = (x: number, y: number, s: number, d: number) => {
      if (d === 0) { g.beginPath(); g.moveTo(x, y - s * 0.577); g.lineTo(x + s / 2, y + s * 0.289); g.lineTo(x - s / 2, y + s * 0.289); g.fill(); return; }
      tri(x, y - s * 0.289, s / 2, d - 1); tri(x - s / 4, y + s * 0.144, s / 2, d - 1); tri(x + s / 4, y + s * 0.144, s / 2, d - 1);
    };
    tri(0, 0, S, depth);
  } else if (f === 'carpet') {
    const sq = (x: number, y: number, s: number, d: number) => {
      if (d === 0) { g.fillRect(x - s / 2, y - s / 2, s, s); return; }
      const t = s / 3;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j) sq(x + i * t, y + j * t, t, d - 1);
    };
    sq(0, 0, S, Math.min(depth, 5));
  } else if (f === 'koch') {
    const pts: [number, number][] = [];
    const seg = (ax: number, ay: number, bx: number, by: number, d: number) => {
      if (d === 0) { pts.push([ax, ay]); return; }
      const dx = (bx - ax) / 3, dy = (by - ay) / 3;
      const px = ax + dx * 1.5 - dy * 0.866, py = ay + dy * 1.5 + dx * 0.866;
      seg(ax, ay, ax + dx, ay + dy, d - 1); seg(ax + dx, ay + dy, px, py, d - 1);
      seg(px, py, ax + 2 * dx, ay + 2 * dy, d - 1); seg(ax + 2 * dx, ay + 2 * dy, bx, by, d - 1);
    };
    const r = S * 0.5, v = [0, 1, 2].map((i) => [Math.cos(-Math.PI / 2 + i * 2.094) * r, Math.sin(-Math.PI / 2 + i * 2.094) * r]);
    for (let i = 0; i < 3; i++) seg(v[i][0], v[i][1], v[(i + 1) % 3][0], v[(i + 1) % 3][1], Math.min(depth, 6));
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    if (p.filled) g.fill(); else g.stroke();
  } else if (f === 'dragon') {
    let seq: number[] = [];
    for (let i = 0; i < depth; i++) seq = [...seq, 1, ...seq.slice().reverse().map((t) => -t)];
    const step = S / Math.pow(Math.SQRT2, depth) * 0.9;
    let x = -S * 0.2, y = 0, a = 0;
    g.beginPath(); g.moveTo(x, y);
    x += step; g.lineTo(x, y);
    for (const t of seq) { a += t * Math.PI / 2; x += Math.cos(a) * step; y += Math.sin(a) * step; g.lineTo(x, y); }
    g.stroke();
  } else if (f === 'fern' || f === 'flame') {
    let x = 0, y = 0;
    const n = 60000;
    const sc = S / (f === 'fern' ? 10.5 : 2.4);
    g.translate(0, f === 'fern' ? S * 0.48 : 0);
    for (let i = 0; i < n; i++) {
      const r = rnd();
      let nx: number, ny: number;
      if (f === 'fern') {
        if (r < 0.01) { nx = 0; ny = 0.16 * y; }
        else if (r < 0.86) { nx = 0.85 * x + 0.04 * y; ny = -0.04 * x + 0.85 * y + 1.6; }
        else if (r < 0.93) { nx = 0.2 * x - 0.26 * y; ny = 0.23 * x + 0.22 * y + 1.6; }
        else { nx = -0.15 * x + 0.28 * y; ny = 0.26 * x + 0.24 * y + 0.44; }
      } else {
        // flame-style swirls: three affine maps followed by a swirl variation
        const k = Math.floor(r * 3);
        const A = [[0.5, 0, 0, 0.5, -0.5, 0], [0.5, 0.2, -0.2, 0.5, 0.5, 0], [0.4, -0.3, 0.3, 0.4, 0, 0.6]][k];
        const ax = A[0] * x + A[1] * y + A[4], ay = A[2] * x + A[3] * y + A[5];
        const r2 = ax * ax + ay * ay;
        nx = ax * Math.sin(r2) - ay * Math.cos(r2); ny = ax * Math.cos(r2) + ay * Math.sin(r2);
      }
      x = nx; y = ny;
      if (i > 20) g.fillRect(x * sc, -y * sc, 1, 1);
    }
  } else {
    // fractal tree
    const ang = ((p.branchAngle ?? 25) * Math.PI) / 180, ratio = p.ratio ?? 0.72;
    const br = (x: number, y: number, len: number, a: number, d: number, w: number) => {
      if (d === 0 || len < 0.5) return;
      const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
      g.lineWidth = Math.max(0.5, w);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
      br(x2, y2, len * ratio, a - ang, d - 1, w * 0.7);
      br(x2, y2, len * ratio, a + ang, d - 1, w * 0.7);
    };
    br(0, S * 0.45, S * 0.28, -Math.PI / 2, depth, (p.thickness ?? 1.5) * 4);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

// ------------------------------------------------------------------ effects
export const EFFECTS: [string, string][] = [
  ['bw', 'Black and white'], ['tint', 'Colour filter'], ['pixelate', 'Pixelate'], ['invert', 'Invert'], ['blur', 'Blur'],
  ['edges', 'Edges'], ['contrast', 'Contrast'], ['saturation', 'Saturation'], ['posterize', 'Posterize'], ['simplify', 'Simplify (value study)'],
];

/** Applies an Effect to everything already drawn in buf (screen pixels). scale = screen px per doc px. */
/**
 * How far (in screen px) an effect looks around a pixel, so a changed area can be redrawn on its own.
 * Infinity = it depends on the whole picture.
 */
export function effectReach(o: Obj, scale: number): number {
  const p = (o.props ?? {}) as Record<string, any>;
  switch (p.effect || 'bw') {
    case 'blur': return Math.ceil(Math.max(0, (p.amount ?? 8) * scale) * 3) + 2;
    case 'edges': return 2;
    case 'pixelate': return Math.ceil(Math.max(1, (p.size ?? 12) * scale)) * 2 + 2;
    case 'simplify': return p.coloring === 'keep' || p.speck > 0 ? Infinity : Math.round(Math.max(0, p.amount ?? 6) * scale) * 3 + 2;
    default: return 0;
  }
}

/** `ox`,`oy`: where the document's corner sits in the buffer. Grids and dither stay put on the picture. */
export function applyEffect(o: Obj, buf: OffscreenCanvasRenderingContext2D, scale: number, ox = 0, oy = 0) {
  const p = (o.props ?? {}) as Record<string, any>;
  const c = buf.canvas, W = c.width, H = c.height;
  const kind = p.effect || 'bw';
  const amt = o.opacity ?? 1; // the Effect's opacity mixes the result with the original
  const filtered = (filter: string) => {
    const t = new OffscreenCanvas(W, H), g = t.getContext('2d')!;
    g.filter = filter;
    g.drawImage(c, 0, 0);
    buf.save(); buf.setTransform(1, 0, 0, 1, 0, 0);
    buf.globalCompositeOperation = 'source-atop';
    buf.globalAlpha = amt;
    buf.drawImage(t, 0, 0);
    buf.restore();
  };
  if (kind === 'blur') {
    const r = Math.max(0, (p.amount ?? 8) * scale);
    // keep the alpha of what was there: blur, then copy in place of the original
    const t = new OffscreenCanvas(W, H), g = t.getContext('2d')!;
    g.filter = `blur(${r}px)`;
    g.drawImage(c, 0, 0);
    buf.save(); buf.setTransform(1, 0, 0, 1, 0, 0);
    buf.globalAlpha = amt;
    buf.globalCompositeOperation = 'source-atop';
    buf.drawImage(t, 0, 0);
    buf.restore();
    return;
  }
  if (kind === 'invert') return filtered('invert(1)');
  if (kind === 'contrast') return filtered(`contrast(${Math.max(0, 1 + (p.amount ?? 40) / 100)})`);
  if (kind === 'saturation') return filtered(`saturate(${Math.max(0, 1 + (p.amount ?? 50) / 100)})`);
  if (kind === 'pixelate') {
    const size = Math.max(1, (p.size ?? 12) * scale);
    // the grid starts at the document's corner, so blocks don't crawl while the view moves
    const gx = ((ox % size) + size) % size - size, gy = ((oy % size) + size) % size - size;
    const sw = Math.max(1, Math.ceil((W - gx) / size)), sh = Math.max(1, Math.ceil((H - gy) / size));
    const small = new OffscreenCanvas(sw, sh), sg = small.getContext('2d')!;
    sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'medium';
    sg.drawImage(c, gx, gy, sw * size, sh * size, 0, 0, sw, sh);
    const t = new OffscreenCanvas(W, H), g = t.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(small, gx, gy, sw * size, sh * size);
    buf.save(); buf.setTransform(1, 0, 0, 1, 0, 0);
    buf.globalAlpha = amt; buf.globalCompositeOperation = 'source-atop';
    buf.drawImage(t, 0, 0); buf.restore();
    return;
  }
  // pixel effects
  const img = buf.getImageData(0, 0, W, H);
  const d = img.data;
  const orig = amt < 1 ? new Uint8ClampedArray(d) : null;
  if (kind === 'bw') {
    for (let i = 0; i < d.length; i += 4) { const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; d[i] = d[i + 1] = d[i + 2] = l; }
  } else if (kind === 'tint') {
    const t = hexRgb(p.color || '#ff8a3c'), a = p.amount ?? 0.5;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
      for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * (1 - a) + t[k] * l * a * 1.15;
    }
  } else if (kind === 'posterize') {
    const L = Math.max(2, Math.min(16, p.levels ?? 4)), dither = p.dither || 'none', keepHue = !!p.keepHue;
    const dx = -Math.round(ox), dy = -Math.round(oy);
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const off = dither === 'ordered' ? (bayer[((y + dy) & 3) * 4 + ((x + dx) & 3)] / 16 - 0.5) : dither === 'noise' ? hash(x + dx, y + dy, 3) - 0.5 : 0;
      const q = (v: number) => Math.max(0, Math.min(255, Math.round((v / 255) * (L - 1) + off) * (255 / (L - 1))));
      if (keepHue) {
        const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 || 1;
        const nl = q(l), f = nl / l;
        for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, d[i + k] * f);
      } else for (let k = 0; k < 3; k++) d[i + k] = q(d[i + k]);
    }
  } else if (kind === 'edges') {
    const lum = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) lum[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    const thr = p.threshold ?? 40, inv = p.dark !== false;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const at = (xx: number, yy: number) => lum[Math.min(H - 1, Math.max(0, yy)) * W + Math.min(W - 1, Math.max(0, xx))];
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      const m = Math.min(255, Math.max(0, (Math.hypot(gx, gy) - thr) * 2));
      const v = inv ? 255 - m : m;
      const i = (y * W + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  } else if (kind === 'simplify') {
    simplifyPixels(d, W, H, p, scale);
  }
  if (orig) for (let i = 0; i < d.length; i++) d[i] = orig[i] + (d[i] - orig[i]) * amt;
  buf.putImageData(img, 0, 0);
}

/** Value study: blur away detail, sort by brightness into groups, paint each group flat. */
function simplifyPixels(d: Uint8ClampedArray, W: number, H: number, p: Record<string, any>, scale: number) {
  const groups = Math.max(2, Math.min(6, p.groups ?? 3));
  const amount = Math.max(0, p.amount ?? 6) * scale;
  // box blur of brightness (3 passes ≈ gaussian), radius from "simplify amount"
  let lum: Float32Array<ArrayBufferLike> = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
  const r = Math.round(amount);
  if (r > 0) for (let pass = 0; pass < 3; pass++) lum = boxBlur(boxBlur(lum, W, H, r, true), W, H, r, false);
  const th: number[] = Array.isArray(p.thresholds) && p.thresholds.length === groups - 1 ? p.thresholds : Array.from({ length: groups - 1 }, (_, i) => (i + 1) / groups);
  const coloring = p.coloring || 'greys';
  const pal: string[] = Array.isArray(p.palette) ? p.palette : ['#111111', '#c0392b', '#f1c40f', '#ffffff', '#3498db', '#2ecc71'];
  const grp = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) { let g = 0; while (g < th.length && lum[i] >= th[g]) g++; grp[i] = g; }
  const speck = Math.round((p.speck ?? 0) * scale);
  if (speck > 1) dropSpecks(grp, W, H, speck * speck);
  let cols: [number, number, number][];
  if (coloring === 'keep') {
    const sum = Array.from({ length: groups }, () => [0, 0, 0, 0]);
    for (let i = 0; i < W * H; i++) { const s = sum[grp[i]]; s[0] += d[i * 4]; s[1] += d[i * 4 + 1]; s[2] += d[i * 4 + 2]; s[3]++; }
    cols = sum.map((s) => s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] as [number, number, number] : [0, 0, 0]);
  } else if (coloring === 'palette') cols = Array.from({ length: groups }, (_, g) => hexRgb(pal[g % pal.length]));
  else cols = Array.from({ length: groups }, (_, g) => { const v = (g / (groups - 1)) * 255; return [v, v, v] as [number, number, number]; });
  for (let i = 0; i < W * H; i++) { const c = cols[grp[i]]; d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; }
}

/** Patches with fewer than `min` pixels take over the group around them. */
function dropSpecks(g: Uint8Array, W: number, H: number, min: number) {
  const seen = new Uint8Array(W * H), q = new Int32Array(W * H);
  for (let s = 0; s < g.length; s++) {
    if (seen[s]) continue;
    let head = 0, tail = 0, around = -1;
    const v = g[s];
    q[tail++] = s; seen[s] = 1;
    while (head < tail) {
      const i = q[head++], x = i % W;
      const go = (j: number) => { if (g[j] === v) { if (!seen[j]) { seen[j] = 1; q[tail++] = j; } } else if (around < 0 || seen[j]) around = g[j]; };
      if (x) go(i - 1); if (x < W - 1) go(i + 1); if (i >= W) go(i - W); if (i < W * H - W) go(i + W);
    }
    if (tail < min && around >= 0) for (let k = 0; k < tail; k++) g[q[k]] = around;
  }
}

function boxBlur(src: Float32Array<ArrayBufferLike>, W: number, H: number, r: number, horiz: boolean): Float32Array<ArrayBufferLike> {
  const out = new Float32Array(W * H), k = 1 / (2 * r + 1);
  if (horiz) {
    for (let y = 0; y < H; y++) {
      const o = y * W, last = o + W - 1;
      let acc = src[o] * r;
      for (let i = 0; i <= r; i++) acc += src[Math.min(last, o + i)];
      for (let i = o; i <= last; i++) {
        out[i] = acc * k;
        const a = i + r + 1, b = i - r;
        acc += src[a > last ? last : a] - src[b < o ? o : b];
      }
    }
    return out;
  }
  // down the columns, but walking row by row: much kinder to the memory cache
  const acc = new Float64Array(W), end = (H - 1) * W;
  for (let x = 0; x < W; x++) acc[x] = src[x] * r;
  for (let i = 0; i <= r; i++) { const o = Math.min(H - 1, i) * W; for (let x = 0; x < W; x++) acc[x] += src[o + x]; }
  for (let y = 0; y < H; y++) {
    const o = y * W, a = Math.min(end, o + (r + 1) * W), b = Math.max(0, o - r * W);
    for (let x = 0; x < W; x++) { out[o + x] = acc[x] * k; acc[x] += src[a + x] - src[b + x]; }
  }
  return out;
}
