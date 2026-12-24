// Draws the object tree. Rules from the design doc:
// - lower in the list is drawn on top
// - parents clip their children (Canvas clips to its area, Drawings to their pixels)
// - hiding a parent hides its children, unless a child has "Cannot be hidden by parent"
// - Reference objects are left out of Export view and exports

import { Obj } from '../model/types';
import { TileLayer, TILE, parseKey } from './tiles';
import type { Stroke } from './brushes';
import { videoFrame } from './video';
import { drawLook, drawMask, applyEffect, FILL_TYPES, followsShape, drawShapeRings, textBounds, objMatrix, outlineLoops } from './objects';

type AnyCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Containers that only group: they draw nothing themselves and don't clip what's inside. */
const NO_CLIP = ['group', 'scene', 'default'];

export interface RenderEnv {
  layers: Map<string, TileLayer>;
  docW: number;
  docH: number;
  margin: number; // working area in px on each side (x), see workRect
  marginY: number;
  exporting: boolean;
  /** Clip everything to the canvas (true) or the whole working area (false). */
  clipToCanvas: boolean;
  stroke?: { objId: string; stroke: Stroke } | null;
  /** Lasso: pixels lifted out of a Drawing, shown at an offset until dropped. */
  floating?: { objId: string; canvas: OffscreenCanvas; m: DOMMatrix } | null;
  /** Move tool: these objects are shown through `m` (document coordinates) until the drag ends. */
  live?: { ids: Set<string>; m: DOMMatrix } | null;
  /** Video objects: which of the video's pictures this frame shows (-1 = none). */
  videoAt?: (o: Obj) => number;
}

/** Layer that holds what the eraser took away from an object that isn't a Drawing. */
export const eraseId = (id: string) => id + '~e';

/** Children that aren't limited to what their parent draws: they are bounded by the parent's own parent. */
export function escapes(c: Obj, parent: Obj): boolean {
  if (parent.type === 'drawing') return c.type === 'shape' && !!c.props?.area;
  if (parent.type === 'line') return c.type === 'text' || (c.type === 'hatching' && c.props?.mode === 'line');
  return false;
}

export function workRect(env: Pick<RenderEnv, 'docW' | 'docH' | 'margin' | 'marginY'>) {
  return { x: -env.margin, y: -env.marginY, w: env.docW + env.margin * 2, h: env.docH + env.marginY * 2 };
}

/** Part of the picture being drawn, in whole device pixels. */
interface Region { x: number; y: number; w: number; h: number }

class BufPool {
  bufs: OffscreenCanvas[] = [];
  w = 0; h = 0;
  /** A cleared buffer. With `reg`, only that part is cleared and drawn to: the rest holds leftovers and must not be read. */
  get(level: number, w: number, h: number, reg?: Region): OffscreenCanvasRenderingContext2D {
    if (w !== this.w || h !== this.h) { this.bufs = []; this.w = w; this.h = h; }
    let b = this.bufs[level];
    if (!b) { b = new OffscreenCanvas(w, h); this.bufs[level] = b; }
    const c = b.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.restore(); c.save(); // drops the clip of the last use
    if (reg) { c.beginPath(); c.rect(reg.x, reg.y, reg.w, reg.h); c.clip(); c.clearRect(reg.x, reg.y, reg.w, reg.h); } else c.clearRect(0, 0, w, h);
    return c;
  }
}

export class Renderer {
  private pool = new BufPool();

  /** The last picture drawn (before it was put on the target), at the size it was drawn. */
  get picture(): OffscreenCanvas | undefined { return this.pool.bufs[0]; }

  render(ctx: AnyCtx, m: DOMMatrix, w: number, h: number, root: Obj, env: RenderEnv) {
    const inv = m.inverse();
    const vis = visibleDocRect(inv, w, h);
    const r = new Pass(ctx, m, w, h, env, vis, this.pool);
    r.root(root);
  }
}

function visibleDocRect(inv: DOMMatrix, w: number, h: number) {
  const pts = [new DOMPoint(0, 0), new DOMPoint(w, 0), new DOMPoint(0, h), new DOMPoint(w, h)].map((p) => p.matrixTransform(inv));
  return {
    x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)),
  };
}

/** Pool slot for the scratch picture of a stroke that mixes with its own Drawing. */
const TMP = 60;

class Pass {
  private rootLevel = new Set<string>();
  constructor(
    private out: AnyCtx, private m: DOMMatrix, private w: number, private h: number,
    private env: RenderEnv, private vis: { x0: number; y0: number; x1: number; y1: number },
    private pool: BufPool,
  ) {}

  root(root: Obj) {
    const env = this.env;
    const rect = env.clipToCanvas ? { x: 0, y: 0, w: env.docW, h: env.docH } : workRect(env);
    // Fills whose (effective) parent is the Canvas cover the canvas itself; elsewhere they
    // cover their parent, which clips them. A child of a fill acts as a child of the fill's parent.
    this.rootLevel = new Set();
    const mark = (o: Obj) => { for (const c of o.children) { this.rootLevel.add(c.id); if (FILL_TYPES.includes(c.type) || c.type === 'scene' || c.type === 'default') mark(c); } };
    mark(root);
    const all: Region = { x: 0, y: 0, w: this.w, h: this.h };
    const buf = this.pool.get(0, this.w, this.h);
    buf.save();
    buf.setTransform(this.m);
    buf.beginPath();
    buf.rect(rect.x, rect.y, rect.w, rect.h);
    buf.clip();
    buf.setTransform(1, 0, 0, 1, 0, 0);
    const hidden = !root.visible;
    for (const c of root.children) this.node(c, buf, 1, hidden, root, all);
    buf.restore();
    this.composite(this.out, buf.canvas, 1, 'source-over', all);
  }

  /** Document position of an object, before its own turn and stretch. */
  private pos(o: Obj): DOMMatrix {
    const l = this.env.live;
    return (l?.ids.has(o.id) ? this.m.multiply(l.m) : this.m).translate(o.x, o.y);
  }
  private mat(o: Obj): DOMMatrix {
    const t = objMatrix(o);
    return t ? this.pos(o).multiply(t) : this.pos(o);
  }

  /** The erase mask of an object: its layer and the eraser stroke in progress. */
  private erased(o: Obj) {
    if (o.type === 'drawing') return null;
    const id = eraseId(o.id), layer = this.env.layers.get(id);
    const st = this.env.stroke?.objId === id ? this.env.stroke.stroke : null;
    return st || layer?.tiles.size ? { layer, st } : null;
  }

  /** Takes the erased parts out of `buf` (or, inverted, keeps only them). `keep` = keep only the erased parts. */
  private applyErase(o: Obj, e: { layer?: TileLayer; st: Stroke | null }, buf: OffscreenCanvasRenderingContext2D, level: number, keep = false) {
    const g = this.pool.get(level, this.w, this.h), mm = this.pos(o);
    g.setTransform(mm);
    if (e.layer) this.tiles(g, e.layer, o, mm);
    if (e.st) { g.globalAlpha = e.st.alpha; this.tiles(g, e.st.buffer, o, mm); g.globalAlpha = 1; }
    buf.save();
    buf.setTransform(1, 0, 0, 1, 0, 0);
    buf.globalCompositeOperation = keep !== !!o.props?.eraseInvert ? 'destination-in' : 'destination-out';
    buf.drawImage(g.canvas, 0, 0);
    buf.restore();
  }

  /** Where on the screen a clipping object can show anything, or `reg` when that isn't known cheaply. */
  private regionOf(o: Obj, reg: Region): Region {
    const p = (o.props ?? {}) as Record<string, any>;
    let b: { x0: number; y0: number; x1: number; y1: number } | null = null;
    let pad = 2;
    if (o.type === 'drawing') {
      const st = this.env.stroke?.objId === o.id ? this.env.stroke.stroke : null;
      if (this.env.floating?.objId === o.id) return reg;
      const all = [this.env.layers.get(o.id)?.bounds(), st?.buffer.bounds()].filter((v) => !!v);
      if (!all.length) return { x: reg.x, y: reg.y, w: 0, h: 0 };
      b = { x0: Math.min(...all.map((v) => v!.x0)), y0: Math.min(...all.map((v) => v!.y0)), x1: Math.max(...all.map((v) => v!.x1)), y1: Math.max(...all.map((v) => v!.y1)) };
    } else if ((o.type === 'shape' || o.type === 'line') && p.points?.length) {
      // rings of a follow-the-shape Hatching go outside the Shape
      if (o.type === 'shape' && o.children.some((c) => c.type === 'hatching' && c.props?.mode === 'shape')) return reg;
      b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const l of outlineLoops(p)) for (const q of l) { b.x0 = Math.min(b.x0, q.x); b.y0 = Math.min(b.y0, q.y); b.x1 = Math.max(b.x1, q.x); b.y1 = Math.max(b.y1, q.y); }
      // smooth curves swing outside their points
      pad += Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.6 + (o.type === 'line' ? (p.thickness ?? 0) : 0);
    } else if (o.type === 'text' && p.text) {
      const t = textBounds(p);
      b = { x0: t.x, y0: t.y, x1: t.x + t.w, y1: t.y + t.h };
      pad += (p.size || 64) * 0.6;
    } else if (o.type === 'image' && p.w && p.h) b = { x0: 0, y0: 0, x1: p.w, y1: p.h };
    if (!b) return reg;
    const mm = this.mat(o);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[b.x0 - pad, b.y0 - pad], [b.x1 + pad, b.y0 - pad], [b.x0 - pad, b.y1 + pad], [b.x1 + pad, b.y1 + pad]]) {
      const X = mm.a * x + mm.c * y + mm.e, Y = mm.b * x + mm.d * y + mm.f;
      x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y);
    }
    x0 = Math.max(reg.x, Math.floor(x0) - 1); y0 = Math.max(reg.y, Math.floor(y0) - 1);
    x1 = Math.min(reg.x + reg.w, Math.ceil(x1) + 1); y1 = Math.min(reg.y + reg.h, Math.ceil(y1) + 1);
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  private skip(o: Obj) {
    return this.env.exporting && o.reference;
  }

  private get scale() { return Math.hypot(this.m.a, this.m.b) || 1; }

  private node(o: Obj, out: AnyCtx, level: number, ancestorHidden: boolean, parent: Obj, reg: Region) {
    if (this.skip(o)) return;
    const shown = o.visible && (!ancestorHidden || o.ignoreParentHide);
    if (o.type === 'effect') {
      // An Effect changes everything drawn so far in its parent (the objects above it in the list).
      if (!shown) return;
      const g = out as OffscreenCanvasRenderingContext2D, e = this.erased(o);
      if (!e) { applyEffect(o, g, this.scale, this.m.e, this.m.f); return; }
      // the erased part keeps the picture as it was before the effect
      const was = this.pool.get(level, this.w, this.h);
      was.drawImage(g.canvas, 0, 0);
      this.applyErase(o, e, was, level + 1, true);
      applyEffect(o, g, this.scale, this.m.e, this.m.f);
      this.applyErase(o, e, g, level + 1);
      this.composite(g, was.canvas, 1, 'lighter', { x: 0, y: 0, w: this.w, h: this.h });
      return;
    }
    const kidsHidden = !shown;
    const kids = o.children.filter((c) => !this.skip(c));

    const er = this.erased(o);

    if (!kids.length && !er) {
      if (shown) this.content(o, out, o.opacity, o.blend, parent);
      return;
    }
    // Quick exit: nothing visible in this subtree
    if (!shown && !kids.some((c) => anyShown(c, true))) return;
    const free = kids.filter((c) => escapes(c, o)), inner = free.length ? kids.filter((c) => !free.includes(c)) : kids;

    const group = NO_CLIP.includes(o.type);
    // An Effect inside works on this object's whole buffer, so nothing may be cropped then.
    const effect = kids.some((c) => c.type === 'effect');
    // A plain group (nothing in it mixes with what is around it) needs no buffer of its own.
    if (group && !effect && !er && (!shown || (o.opacity === 1 && o.blend === 'source-over')) && kids.every((c) => c.blend === 'source-over' || !c.visible)) {
      for (const c of kids) this.node(c, out, level, kidsHidden, o, reg);
      return;
    }
    const r = effect ? undefined : group || free.length || this.env.live ? reg : this.regionOf(o, reg);
    if (r && (r.w <= 0 || r.h <= 0)) return; // nothing of it is on screen
    const rr = r ?? { x: 0, y: 0, w: this.w, h: this.h };

    const buf = this.pool.get(level, this.w, this.h, r);
    if (shown) this.content(o, buf, 1, 'source-over', parent);
    for (const c of inner) this.node(c, buf, level + 1, kidsHidden, o, rr);
    if (!group && inner.length) {
      // children (and effects) only show inside this object's area
      const mask = this.pool.get(level + 1, this.w, this.h, r);
      this.maskOf(o, mask, parent);
      buf.globalCompositeOperation = 'destination-in';
      buf.drawImage(mask.canvas, rr.x, rr.y, rr.w, rr.h, rr.x, rr.y, rr.w, rr.h);
      buf.globalCompositeOperation = 'source-over';
    }
    if (free.length) {
      const g = this.pool.get(level + 1, this.w, this.h, r);
      for (const c of free) this.node(c, g, level + 2, kidsHidden, o, rr);
      // areas of a Drawing go behind its lines; text and strokes along a Line go on top
      this.composite(buf, g.canvas, 1, o.type === 'drawing' ? 'destination-over' : 'source-over', rr);
    }
    if (er) this.applyErase(o, er, buf, level + 1);
    this.composite(out, buf.canvas, shown ? o.opacity : 1, shown ? o.blend : 'source-over', rr);
  }

  private area(o: Obj) {
    const r = this.rootLevel.has(o.id) ? { x: 0, y: 0, w: this.env.docW, h: this.env.docH } : workRect(this.env);
    const l = this.env.live, t = objMatrix(o);
    // Fractals (and Noise while it is being dragged) keep their own frame, so the picture itself scales
    if ((!t && !l?.ids.has(o.id)) || o.type === 'fractal' || (o.type === 'noise' && l?.ids.has(o.id))) return { x: r.x - o.x, y: r.y - o.y, w: r.w, h: r.h };
    // turned or stretched: the box that covers the same place in the object's own coordinates
    const back = this.mat(o).inverse().multiply(this.m);
    const q = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(back));
    const x = Math.min(...q.map((v) => v.x)), y = Math.min(...q.map((v) => v.y));
    return { x, y, w: Math.max(...q.map((v) => v.x)) - x, h: Math.max(...q.map((v) => v.y)) - y };
  }

  private maskOf(o: Obj, ctx: AnyCtx, parent?: Obj) {
    ctx.save();
    ctx.setTransform(this.mat(o));
    if (o.type === 'drawing') {
      const layer = this.env.layers.get(o.id);
      if (layer) this.tiles(ctx, layer, o, this.mat(o));
    } else drawMask(o, ctx, this.area(o), this.scale, workRect(this.env), parent);
    if (o.type === 'shape' && followsShape(o)) {
      // a follow-the-shape Hatching inside a Shape draws around it, outside the Shape:
      // its rings are let through, so only the Shape's own parent bounds them
      for (const c of o.children) {
        if (c.type !== 'hatching' || (c.props as any)?.mode !== 'shape' || !c.visible || this.skip(c)) continue;
        ctx.setTransform(this.pos(c));
        drawShapeRings(c, o, ctx, this.area(c), true);
      }
    }
    ctx.restore();
  }

  private composite(out: AnyCtx, src: OffscreenCanvas, alpha: number, blend: GlobalCompositeOperation, r: Region) {
    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalAlpha = alpha;
    out.globalCompositeOperation = blend;
    out.drawImage(src, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    out.restore();
  }

  /** Draws an object's own content (not its children). */
  private content(o: Obj, ctx: AnyCtx, alpha: number, blend: GlobalCompositeOperation, parent?: Obj) {
    if (alpha <= 0 || NO_CLIP.includes(o.type) || o.type === 'camera' || o.type === 'sound' || o.type === 'transition') return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = blend;
    if (o.type === 'color') {
      ctx.setTransform(this.m);
      ctx.fillStyle = o.color || '#000';
      // A Color right under the Canvas (like Background color) fills the canvas itself;
      // inside other objects it fills them (clipped by them).
      if (this.rootLevel.has(o.id)) ctx.fillRect(0, 0, this.env.docW, this.env.docH);
      else { const r = workRect(this.env); ctx.fillRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8); }
    } else if (o.type === 'video') {
      const p = (o.props ?? {}) as Record<string, any>;
      const n = this.env.videoAt ? this.env.videoAt(o) : -1;
      const bmp = p.video ? videoFrame(p.video, n) : null;
      if (bmp) {
        ctx.setTransform(this.mat(o));
        const w = p.w || bmp.width;
        ctx.drawImage(bmp, 0, 0, w, w * (p.vh || bmp.height) / (p.vw || bmp.width));
      }
    } else if (o.type !== 'drawing') {
      const ar = this.area(o);
      // fills stay inside their area (the canvas for top-level ones)
      if (FILL_TYPES.includes(o.type)) {
        const r = this.rootLevel.has(o.id) ? { x: 0, y: 0, w: this.env.docW, h: this.env.docH } : workRect(this.env);
        ctx.setTransform(this.m); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      }
      ctx.setTransform(this.mat(o));
      drawLook(o, ctx, ar, this.scale, parent);
    } else if (o.type === 'drawing') {
      const layer = this.env.layers.get(o.id);
      const mm = this.mat(o);
      ctx.setTransform(mm);
      const st = this.env.stroke && this.env.stroke.objId === o.id ? this.env.stroke.stroke : null;
      if (st && !st.direct && st.composite !== 'source-over') {
        // preview the multiply merge against the drawing itself, not the backdrop
        const tmp = this.pool.get(TMP, this.w, this.h);
        tmp.setTransform(mm);
        if (layer) this.tiles(tmp, layer, o, mm);
        tmp.globalAlpha = st.alpha;
        tmp.globalCompositeOperation = st.composite;
        this.tiles(tmp, st.buffer, o, mm);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(tmp.canvas, 0, 0);
      } else {
        if (layer) this.tiles(ctx, layer, o, mm);
        const fl = this.env.floating;
        if (fl && fl.objId === o.id) { ctx.save(); ctx.setTransform(mm.multiply(fl.m)); ctx.drawImage(fl.canvas, 0, 0); ctx.restore(); }
        if (st && !st.direct) {
          ctx.globalAlpha = alpha * st.alpha;
          ctx.globalCompositeOperation = blend === 'source-over' ? st.composite : blend;
          this.tiles(ctx, st.buffer, o, mm);
        }
      }
    }
    ctx.restore();
  }

  private tiles(ctx: AnyCtx, layer: TileLayer, o: Obj, mm: DOMMatrix) {
    const v = this.vis;
    const all = this.env.live ? Infinity : 0; // shown somewhere else: draw every tile
    const x0 = v.x0 - o.x - TILE - all, y0 = v.y0 - o.y - TILE - all, x1 = v.x1 - o.x + all, y1 = v.y1 - o.y + all;
    const scale = Math.hypot(mm.a, mm.b) || 1;
    ctx.imageSmoothingEnabled = scale < 2;
    // Without rotation, snap each tile's edges to whole screen pixels so neighbours meet
    // exactly: no hairline gaps and no darker double-drawn line on see-through paint.
    const straight = Math.abs(mm.b) < 1e-9 && Math.abs(mm.c) < 1e-9 && mm.a > 0 && mm.d > 0;
    const ov = !straight && (scale > 1.01 || scale < 0.99) ? Math.min(1, 0.5 / scale) : 0;
    if (straight) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); }
    for (const [k, t] of layer.tiles) {
      const [tx, ty] = parseKey(k);
      const px = tx * TILE, py = ty * TILE;
      if (px < x0 || py < y0 || px > x1 || py > y1) continue;
      if (straight) {
        const sx0 = Math.round(px * mm.a + mm.e), sx1 = Math.round((px + TILE) * mm.a + mm.e);
        const sy0 = Math.round(py * mm.d + mm.f), sy1 = Math.round((py + TILE) * mm.d + mm.f);
        ctx.drawImage(t, sx0, sy0, sx1 - sx0, sy1 - sy0);
      } else if (ov) ctx.drawImage(t, px, py, TILE + ov, TILE + ov);
      else ctx.drawImage(t, px, py);
    }
    if (straight) ctx.restore();
  }
}

function anyShown(o: Obj, ancestorHidden: boolean): boolean {
  const shown = o.visible && (!ancestorHidden || o.ignoreParentHide);
  if (shown) return true;
  return o.children.some((c) => anyShown(c, true));
}

/** Renders the document's exported area (the canvas inside the red outline). */
export function renderExport(root: Obj, env: Omit<RenderEnv, 'exporting' | 'clipToCanvas' | 'stroke' | 'floating'>, scale = 1): OffscreenCanvas {
  const w = Math.max(1, Math.round(env.docW * scale)), h = Math.max(1, Math.round(env.docH * scale));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  new Renderer().render(ctx, new DOMMatrix().scale(scale, scale), w, h, root,
    { ...env, exporting: true, clipToCanvas: true, stroke: null });
  return c;
}

/** Colour of the composited picture at a document point (eyedropper). */
export function sampleColor(root: Obj, env: Omit<RenderEnv, 'exporting' | 'clipToCanvas' | 'stroke'>, x: number, y: number): string | null {
  const c = new OffscreenCanvas(1, 1);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  new Renderer().render(ctx, new DOMMatrix().translate(-Math.floor(x), -Math.floor(y)), 1, 1, root,
    { ...env, exporting: false, clipToCanvas: false, stroke: null });
  const d = ctx.getImageData(0, 0, 1, 1).data;
  if (d[3] === 0) return null;
  return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Exact bounds (doc coords) of what an object tree paints inside a rough box, or null if nothing. */
export function renderExportArea(root: Obj, env: Omit<RenderEnv, 'exporting' | 'clipToCanvas' | 'stroke'>,
  box: { x0: number; y0: number; x1: number; y1: number }) {
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
  const s = Math.min(1, 512 / Math.max(bw, bh));
  const w = Math.max(1, Math.ceil(bw * s)), h = Math.max(1, Math.ceil(bh * s));
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  new Renderer().render(ctx, new DOMMatrix().scale(s, s).translate(-box.x0, -box.y0), w, h, root,
    { ...env, exporting: false, clipToCanvas: false, stroke: null });
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  return { x0: box.x0 + x0 / s, y0: box.y0 + y0 / s, x1: box.x0 + (x1 + 1) / s, y1: box.y0 + (y1 + 1) / s };
}

/** The rectangle a Camera shows (doc coords): centre, size and rotation in degrees. */
export function cameraRect(cam: Obj | null, docW: number, docH: number) {
  if (!cam) return { cx: docW / 2, cy: docH / 2, w: docW, h: docH, rot: 0 };
  const w = Math.max(8, cam.props?.w ?? docW);
  return { cx: docW / 2 + cam.x, cy: docH / 2 + cam.y, w, h: w * docH / docW, rot: cam.props?.rot ?? 0 };
}

/** Finds the frame's Camera (a child of the Scene or a Default), if any. */
export function findCamera(root: Obj): Obj | null {
  for (const c of root.children) for (const k of c.children) if (k.type === 'camera' && k.visible) return k;
  return null;
}

/** Matrix that maps what the camera sees onto an output of w × h pixels. */
export function cameraMatrix(root: Obj, docW: number, docH: number, w: number, h: number): DOMMatrix {
  const r = cameraRect(findCamera(root), docW, docH);
  const s = w / r.w;
  return new DOMMatrix().translate(w / 2, h / 2).scale(s, s).rotate(-r.rot).translate(-r.cx, -r.cy);
}

/** Renders one animation frame as exported: through its Camera, at w × h. */
export function renderFrame(root: Obj, env: Omit<RenderEnv, 'exporting' | 'clipToCanvas' | 'stroke' | 'floating'>, w: number, h: number, ctx?: AnyCtx): OffscreenCanvas | null {
  let c: OffscreenCanvas | null = null;
  if (!ctx) { c = new OffscreenCanvas(w, h); ctx = c.getContext('2d')!; }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  new Renderer().render(ctx, cameraMatrix(root, env.docW, env.docH, w, h), w, h, root,
    { ...env, exporting: true, clipToCanvas: true, stroke: null });
  return c;
}
