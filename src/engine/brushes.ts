// Pens and the eraser. Every brush is deterministic: the same points and pressures
// always give the same pixels (the pencil grain is a fixed pattern in document space).

import { TileLayer, TILE, Ctx2D } from './tiles';

export type PenKind = 'pen' | 'pencil' | 'inker' | 'highlighter';

export interface PenSettings {
  size: number;      // diameter in document px at full pressure
  opacity: number;   // 0..1
  smoothing: number; // 0..1 (stabiliser)
}

export const PEN_INFO: Record<PenKind, { name: string; desc: string; defaults: PenSettings }> = {
  pen: { name: 'Pen', desc: 'Clean, even line. Pressure changes width.', defaults: { size: 8, opacity: 1, smoothing: 0.2 } },
  pencil: { name: 'Pencil', desc: 'Grainy graphite that builds up.', defaults: { size: 6, opacity: 1, smoothing: 0.1 } },
  inker: { name: 'Inker', desc: 'Tapered ink line with strong smoothing.', defaults: { size: 10, opacity: 1, smoothing: 0.55 } },
  highlighter: { name: 'Highlighter', desc: 'Flat, see-through marker.', defaults: { size: 24, opacity: 0.4, smoothing: 0.3 } },
};

export const ERASER_DEFAULTS: PenSettings = { size: 30, opacity: 1, smoothing: 0.1 };

export interface StrokeTarget {
  layer: TileLayer;
  /** Called before a target tile is modified the first time in this stroke (for undo). */
  beforeTouch(key: string, existed: boolean): void;
}

// ---- deterministic pencil grain ----
const grainCache = new Map<string, CanvasPattern>();
let grainBase: Uint8ClampedArray | null = null;
const GRAIN = 128;

function grainNoise(): Uint8ClampedArray {
  if (grainBase) return grainBase;
  // xorshift32 with a fixed seed: same texture on every device, every time.
  let s = 0x9e3779b9;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const a = new Uint8ClampedArray(GRAIN * GRAIN);
  for (let i = 0; i < a.length; i++) {
    const r = rnd();
    a[i] = r < 0.18 ? 0 : Math.round(90 + 165 * Math.pow(r, 0.7));
  }
  grainBase = a;
  return a;
}

function grainPattern(ctx: Ctx2D, color: string): CanvasPattern {
  let p = grainCache.get(color);
  if (p) return p;
  const c = new OffscreenCanvas(GRAIN, GRAIN);
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.fillRect(0, 0, GRAIN, GRAIN);
  const img = g.getImageData(0, 0, GRAIN, GRAIN);
  const n = grainNoise();
  for (let i = 0; i < n.length; i++) img.data[i * 4 + 3] = n[i];
  g.putImageData(img, 0, 0);
  p = ctx.createPattern(c, 'repeat')!;
  grainCache.set(color, p);
  return p;
}

export interface Pt { x: number; y: number; p: number }

export class Stroke {
  /** Pens paint into this buffer; it is merged into the target when the stroke ends. */
  buffer = new TileLayer();
  readonly erase: boolean;
  private last: Pt | null = null;
  private smoothed: Pt | null = null;
  private residual = 0;
  private touched = new Set<string>();
  private lastInput: Pt | null = null;
  /** Raw input points, used to straighten the stroke afterwards. */
  raw: Pt[] = [];
  /** Symmetry: extra copies of every dab, as transforms in the target's coordinates. */
  mirrors: DOMMatrix[] = [];

  constructor(
    readonly kind: PenKind | 'eraser',
    readonly settings: PenSettings,
    readonly color: string,
    readonly target: StrokeTarget,
  ) {
    this.erase = kind === 'eraser';
  }

  /** Composite used to show/merge the buffer onto the target. */
  get composite(): GlobalCompositeOperation {
    return this.kind === 'highlighter' ? 'multiply' : 'source-over';
  }

  get alpha() { return this.settings.opacity; }

  private radius(p: number): number {
    const r = this.settings.size / 2;
    switch (this.kind) {
      case 'pen': return r * (0.25 + 0.75 * p);
      case 'inker': return Math.max(0.35, r * Math.pow(p, 1.4));
      case 'pencil': return r * (0.55 + 0.45 * p);
      case 'highlighter': return r;
      case 'eraser': return r * (0.35 + 0.65 * p);
    }
  }

  add(x: number, y: number, p: number) {
    const input = { x, y, p: Math.max(0.01, Math.min(1, p)) };
    this.lastInput = input;
    this.raw.push(input);
    const k = this.settings.smoothing;
    if (!this.smoothed || k <= 0) this.smoothed = input;
    else {
      const f = 1 - Math.min(0.92, k * 0.9);
      this.smoothed = {
        x: this.smoothed.x + (input.x - this.smoothed.x) * f,
        y: this.smoothed.y + (input.y - this.smoothed.y) * f,
        p: this.smoothed.p + (input.p - this.smoothed.p) * f,
      };
    }
    this.moveTo(this.smoothed);
  }

  /** Finish: catch the smoothed line up with the pen's last position. */
  finish() {
    if (this.lastInput && this.smoothed && this.settings.smoothing > 0) {
      const steps = 6;
      const s = this.smoothed, e = this.lastInput;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        this.moveTo({ x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t, p: s.p + (e.p - s.p) * t * 0.5 });
      }
    }
  }

  /** Clears what this (pen) stroke has painted so far. */
  reset() {
    this.buffer.clear();
    this.last = null; this.smoothed = null; this.residual = 0; this.lastInput = null;
  }

  /** Repaints the stroke along exact points (shapes, draw by points, straightened lines). */
  replay(pts: Pt[]) {
    this.reset();
    for (const p of pts) this.moveTo(p);
  }

  /**
   * Replaces the stroke with the straight line that best fits it.
   * Returns false (and leaves the stroke) when it is clearly curved and leaveCurves is set.
   */
  straighten(opts: { snapAngle: boolean; leaveCurves: boolean; curveLimit: number; taper: boolean; snapTo?: (a: Pt, b: Pt) => [Pt, Pt] | null }): boolean {
    const pts = this.raw;
    if (pts.length < 2) return true;
    // total least squares line through all points
    let mx = 0, my = 0;
    for (const p of pts) { mx += p.x; my += p.y; }
    mx /= pts.length; my /= pts.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    let ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const len = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
    if (opts.leaveCurves && len > 0) {
      // largest distance from the fitted line, compared to the stroke's length
      const nx = -Math.sin(ang), ny = Math.cos(ang);
      let dev = 0;
      for (const p of pts) dev = Math.max(dev, Math.abs((p.x - mx) * nx + (p.y - my) * ny));
      if (dev / len > opts.curveLimit) return false;
    }
    if (opts.snapAngle) { const st = Math.PI / 12; ang = Math.round(ang / st) * st; }
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const proj = (p: Pt) => (p.x - mx) * ux + (p.y - my) * uy;
    const t0 = proj(pts[0]), t1 = proj(pts[pts.length - 1]);
    let a: Pt = { x: mx + ux * t0, y: my + uy * t0, p: 0 };
    let b: Pt = { x: mx + ux * t1, y: my + uy * t1, p: 0 };
    const snapped = opts.snapTo?.(a, b);
    if (snapped) [a, b] = snapped;
    const avg = pts.reduce((s, p) => s + p.p, 0) / pts.length;
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    const line: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const taper = opts.taper ? Math.min(1, Math.min(t, 1 - t) * 8) : 1;
      line.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: Math.max(0.05, avg * (0.3 + 0.7 * taper)) });
    }
    this.replay(line);
    return true;
  }

  private moveTo(pt: Pt) {
    if (!this.last) {
      this.last = pt;
      this.dab(pt.x, pt.y, pt.p);
      return;
    }
    const a = this.last;
    const dx = pt.x - a.x, dy = pt.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-6) return;
    let d = this.residual;
    while (true) {
      const t = d / dist;
      if (t > 1) break;
      const pp = a.p + (pt.p - a.p) * t;
      const spacing = this.spacing(pp);
      if (d > 0 || this.residual > 0) this.dab(a.x + dx * t, a.y + dy * t, pp);
      d += spacing;
    }
    this.residual = d - dist;
    this.last = pt;
  }

  private spacing(p: number): number {
    const r = this.radius(p);
    const f = this.kind === 'pencil' ? 0.3 : this.kind === 'highlighter' ? 0.15 : 0.12;
    return Math.max(0.35, r * 2 * f);
  }

  private dab(x: number, y: number, p: number) {
    this.dabOne(x, y, p);
    for (const m of this.mirrors) {
      const q = new DOMPoint(x, y).matrixTransform(m);
      this.dabOne(q.x, q.y, p);
    }
  }

  private dabOne(x: number, y: number, p: number) {
    const r = this.radius(p);
    const pad = r + 2;
    if (this.erase) {
      this.target.layer.forRect(x - pad, y - pad, x + pad, y + pad, false, (ctx, _tx, _ty, key) => {
        if (!this.touched.has(key)) { this.touched.add(key); this.target.beforeTouch(key, true); }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = this.settings.opacity;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      });
      return;
    }
    this.buffer.forRect(x - pad, y - pad, x + pad, y + pad, true, (ctx) => {
      switch (this.kind) {
        case 'pencil':
          ctx.globalAlpha = 0.18 + 0.4 * p;
          ctx.fillStyle = grainPattern(ctx, this.color);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
          break;
        case 'highlighter': {
          ctx.fillStyle = this.color;
          const w = r * 0.55;
          ctx.beginPath();
          ctx.roundRect(x - w, y - r, w * 2, r * 2, w * 0.6);
          ctx.fill();
          break;
        }
        default:
          ctx.fillStyle = this.color;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    });
  }

  /** Merge the stroke buffer into the target layer. */
  commit() {
    if (this.erase) return;
    for (const [k, bt] of this.buffer.tiles) {
      const existed = this.target.layer.tiles.has(k);
      this.target.beforeTouch(k, existed);
      const [tx, ty] = k.split(',').map(Number);
      const t = this.target.layer.ensure(tx, ty);
      const ctx = t.getContext('2d')!;
      ctx.globalAlpha = this.alpha;
      ctx.globalCompositeOperation = this.composite;
      ctx.drawImage(bt, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    this.buffer.clear();
  }
}

export { TILE };
