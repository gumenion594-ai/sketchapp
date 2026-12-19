// Pens and the eraser. Every brush is deterministic: the same points and pressures
// always give the same pixels (the pencil grain is a fixed pattern in document space).

import { TileLayer, TILE } from './tiles';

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
// The pencil works like graphite on paper. The paper has a grain (high points and
// valleys). Light pressure only catches the high points; harder pressure reaches into
// the valleys, and full pressure covers everything. Within one stroke the coverage of a
// pixel is the most it has received (not a sum), so a stroke doesn't darken itself where
// its dabs overlap. Two grain tables with coprime sizes are mixed so the texture does
// not visibly repeat. All values come from fixed seeds: same input, same pixels.

const PAPER_N = 509;   // paper tooth, fixed in document space
const SPECK_N = 383;   // graphite speckle, shifted per stroke so repeated passes fill gaps

function makeGrain(n: number, seed: number, blur: number): Float32Array {
  let s = seed >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const raw = new Float32Array(n * n);
  for (let i = 0; i < raw.length; i++) raw[i] = rnd();
  if (blur <= 0) return raw;
  // light wrap-around box blur gives fibres a little body instead of single-pixel salt
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0, c = 0;
      for (let dy = -blur; dy <= blur; dy++) {
        const yy = ((y + dy) % n + n) % n;
        for (let dx = -blur; dx <= blur; dx++) {
          const xx = ((x + dx) % n + n) % n;
          sum += raw[yy * n + xx]; c++;
        }
      }
      // keep some of the fine pixel noise on top of the blurred fibres
      out[y * n + x] = (sum / c) * 0.65 + raw[y * n + x] * 0.35;
    }
  }
  // stretch back to 0..1
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}

let paperGrain: Float32Array | null = null;
let speckGrain: Float32Array | null = null;

function grainAt(x: number, y: number, sx: number, sy: number): number {
  if (!paperGrain) paperGrain = makeGrain(PAPER_N, 0x9e3779b9, 1);
  if (!speckGrain) speckGrain = makeGrain(SPECK_N, 0x85ebca6b, 0);
  const px = ((x % PAPER_N) + PAPER_N) % PAPER_N, py = ((y % PAPER_N) + PAPER_N) % PAPER_N;
  const qx = (((x + sx) % SPECK_N) + SPECK_N) % SPECK_N, qy = (((y + sy) % SPECK_N) + SPECK_N) % SPECK_N;
  return paperGrain[py * PAPER_N + px] * 0.6 + speckGrain[qy * SPECK_N + qx] * 0.4;
}

const rgbCache = new Map<string, [number, number, number]>();
function toRGB(color: string): [number, number, number] {
  let v = rgbCache.get(color);
  if (v) return v;
  const c = new OffscreenCanvas(1, 1).getContext('2d')!;
  c.fillStyle = color;
  c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  v = [d[0], d[1], d[2]];
  rgbCache.set(color, v);
  return v;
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
  /** Pencil: per-tile coverage this stroke has laid down so far (0..255, max not sum). */
  private cover = new Map<string, Uint8ClampedArray>();
  /** Pencil: speckle offset for this stroke, taken from its first point (deterministic). */
  private speck: [number, number] | null = null;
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
    this.cover.clear();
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
    if (this.kind === 'pencil') { this.pencilDab(x, y, r, p); return; }
    this.buffer.forRect(x - pad, y - pad, x + pad, y + pad, true, (ctx) => {
      switch (this.kind) {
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

  /** One pencil dab: graphite catches the paper grain according to pressure. */
  private pencilDab(x: number, y: number, r: number, p: number) {
    if (!this.speck) {
      // offset from the stroke's first point: different strokes get different speckle,
      // so going over an area again fills in more of it; same stroke, same result
      const h = Math.imul((Math.round(x) * 73856093) ^ (Math.round(y) * 19349663), 0x27d4eb2d) >>> 0;
      this.speck = [h % SPECK_N, (h >>> 9) % SPECK_N];
    }
    const [sx, sy] = this.speck;
    const [cr, cg, cb] = toRGB(this.color);
    // how deep into the grain this pressure reaches: light ≈ only the high points,
    // full pressure covers all of it
    const level = 0.15 + 0.88 * Math.pow(p, 0.8);
    const soft = 0.22;                       // softness of the grain threshold
    const density = 0.55 + 0.37 * p;         // slightly see-through, darker with pressure
    const x0 = Math.floor(x - r - 1), x1 = Math.ceil(x + r + 1);
    const y0 = Math.floor(y - r - 1), y1 = Math.ceil(y + r + 1);
    this.buffer.forRect(x0, y0, x1, y1, true, (ctx, tx, ty, key) => {
      let cov = this.cover.get(key);
      if (!cov) { cov = new Uint8ClampedArray(TILE * TILE); this.cover.set(key, cov); }
      const ox = tx * TILE, oy = ty * TILE;
      const lx0 = Math.max(x0, ox), lx1 = Math.min(x1, ox + TILE - 1);
      const ly0 = Math.max(y0, oy), ly1 = Math.min(y1, oy + TILE - 1);
      if (lx1 < lx0 || ly1 < ly0) return;
      const w = lx1 - lx0 + 1, hgt = ly1 - ly0 + 1;
      const img = new ImageData(w, hgt);
      const d = img.data;
      let changed = false;
      for (let py = ly0; py <= ly1; py++) {
        const dy = py + 0.5 - y;
        for (let px = lx0; px <= lx1; px++) {
          const ci = (py - oy) * TILE + (px - ox);
          const dx = px + 0.5 - x;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const edge = r + 0.5 - dist;           // anti-aliased round tip
          let a = cov[ci];
          if (edge > 0) {
            const g = grainAt(px, py, sx, sy);   // 0 = valley, 1 = high point
            let t = (level - (1 - g)) / soft + 0.5;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            t = t * t * (3 - 2 * t);
            const na = 255 * t * density * (edge < 1 ? edge : 1);
            if (na > a) { a = na; cov[ci] = na; changed = true; }
          }
          const o = ((py - ly0) * w + (px - lx0)) * 4;
          d[o] = cr; d[o + 1] = cg; d[o + 2] = cb; d[o + 3] = a;
        }
      }
      if (changed) ctx.putImageData(img, lx0 - ox, ly0 - oy);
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
