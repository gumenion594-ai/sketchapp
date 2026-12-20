// Draws the object tree. Rules from the design doc:
// - lower in the list is drawn on top
// - parents clip their children (Canvas clips to its area, Drawings to their pixels)
// - hiding a parent hides its children, unless a child has "Cannot be hidden by parent"
// - Reference objects are left out of Export view and exports

import { Obj } from '../model/types';
import { TileLayer, TILE, parseKey } from './tiles';
import type { Stroke } from './brushes';
import { videoFrame } from './video';
import { drawLook, drawMask, applyEffect, FILL_TYPES, followsShape, drawShapeRings } from './objects';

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
  floating?: { objId: string; canvas: OffscreenCanvas; x: number; y: number } | null;
  /** Video objects: which of the video's pictures this frame shows (-1 = none). */
  videoAt?: (o: Obj) => number;
}

export function workRect(env: Pick<RenderEnv, 'docW' | 'docH' | 'margin' | 'marginY'>) {
  return { x: -env.margin, y: -env.marginY, w: env.docW + env.margin * 2, h: env.docH + env.marginY * 2 };
}

class BufPool {
  bufs: OffscreenCanvas[] = [];
  w = 0; h = 0;
  get(level: number, w: number, h: number): OffscreenCanvasRenderingContext2D {
    if (w !== this.w || h !== this.h) { this.bufs = []; this.w = w; this.h = h; }
    let b = this.bufs[level];
    if (!b) { b = new OffscreenCanvas(w, h); this.bufs[level] = b; }
    const c = b.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    return c;
  }
}

export class Renderer {
  private pool = new BufPool();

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
    const buf = this.pool.get(0, this.w, this.h);
    buf.save();
    buf.setTransform(this.m);
    buf.beginPath();
    buf.rect(rect.x, rect.y, rect.w, rect.h);
    buf.clip();
    buf.setTransform(1, 0, 0, 1, 0, 0);
    const hidden = !root.visible;
    for (const c of root.children) this.node(c, buf, 1, hidden, root);
    buf.restore();
    this.composite(this.out, buf.canvas, 1, 'source-over');
  }

  private skip(o: Obj) {
    return this.env.exporting && o.reference;
  }

  private get scale() { return Math.hypot(this.m.a, this.m.b) || 1; }

  private node(o: Obj, out: AnyCtx, level: number, ancestorHidden: boolean, parent?: Obj) {
    if (this.skip(o)) return;
    const shown = o.visible && (!ancestorHidden || o.ignoreParentHide);
    if (o.type === 'effect') {
      // An Effect changes everything drawn so far in its parent (the objects above it in the list).
      if (shown) applyEffect({ ...o, opacity: o.opacity }, out as OffscreenCanvasRenderingContext2D, this.scale);
      return;
    }
    const kidsHidden = !shown;
    const kids = o.children.filter((c) => !this.skip(c));

    if (!kids.length) {
      if (shown) this.content(o, out, o.opacity, o.blend, parent);
      return;
    }
    // Quick exit: nothing visible in this subtree
    if (!shown && !kids.some((c) => anyShown(c, true))) return;

    const buf = this.pool.get(level, this.w, this.h);
    if (shown) this.content(o, buf, 1, 'source-over', parent);
    for (const c of kids) this.node(c, buf, level + 1, kidsHidden, o);
    if (!NO_CLIP.includes(o.type)) {
      // children (and effects) only show inside this object's area
      const mask = this.pool.get(level + 1, this.w, this.h);
      this.maskOf(o, mask);
      buf.globalCompositeOperation = 'destination-in';
      buf.drawImage(mask.canvas, 0, 0);
      buf.globalCompositeOperation = 'source-over';
    }
    this.composite(out, buf.canvas, shown ? o.opacity : 1, shown ? o.blend : 'source-over');
  }

  private area(o: Obj) {
    const r = this.rootLevel.has(o.id) ? { x: 0, y: 0, w: this.env.docW, h: this.env.docH } : workRect(this.env);
    return { x: r.x - o.x, y: r.y - o.y, w: r.w, h: r.h };
  }

  private maskOf(o: Obj, ctx: AnyCtx) {
    ctx.save();
    ctx.setTransform(this.m.translate(o.x, o.y));
    if (o.type === 'drawing') {
      const layer = this.env.layers.get(o.id);
      if (layer) this.tiles(ctx, layer, o, this.m.translate(o.x, o.y));
    } else drawMask(o, ctx, this.area(o), this.scale, workRect(this.env));
    if (o.type === 'shape' && followsShape(o)) {
      // a follow-the-shape Hatching inside a Shape draws around it, outside the Shape:
      // its rings are let through, so only the Shape's own parent bounds them
      for (const c of o.children) {
        if (c.type !== 'hatching' || (c.props as any)?.mode !== 'shape' || !c.visible || this.skip(c)) continue;
        ctx.setTransform(this.m.translate(c.x, c.y));
        drawShapeRings(c, o, ctx, this.area(c), true);
      }
    }
    ctx.restore();
  }

  private composite(out: AnyCtx, src: OffscreenCanvas, alpha: number, blend: GlobalCompositeOperation) {
    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalAlpha = alpha;
    out.globalCompositeOperation = blend;
    out.drawImage(src, 0, 0);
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
        ctx.setTransform(this.m.translate(o.x, o.y));
        const w = p.w || bmp.width;
        ctx.drawImage(bmp, 0, 0, w, w * (p.vh || bmp.height) / (p.vw || bmp.width));
      }
    } else if (o.type !== 'drawing') {
      ctx.setTransform(this.m.translate(o.x, o.y));
      const ar = this.area(o);
      // fills stay inside their area (the canvas for top-level ones)
      if (FILL_TYPES.includes(o.type)) { ctx.beginPath(); ctx.rect(ar.x, ar.y, ar.w, ar.h); ctx.clip(); }
      drawLook(o, ctx, ar, this.scale, parent);
    } else if (o.type === 'drawing') {
      const layer = this.env.layers.get(o.id);
      const mm = this.m.translate(o.x, o.y);
      ctx.setTransform(mm);
      const st = this.env.stroke && this.env.stroke.objId === o.id ? this.env.stroke.stroke : null;
      if (st && !st.direct && st.composite !== 'source-over') {
        // preview the multiply merge against the drawing itself, not the backdrop
        const tmp = new OffscreenCanvas(this.w, this.h).getContext('2d')!;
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
        if (fl && fl.objId === o.id) ctx.drawImage(fl.canvas, fl.x, fl.y);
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
    const x0 = v.x0 - o.x - TILE, y0 = v.y0 - o.y - TILE, x1 = v.x1 - o.x, y1 = v.y1 - o.y;
    const scale = Math.hypot(mm.a, mm.b) || 1;
    ctx.imageSmoothingEnabled = scale < 2;
    // Without rotation, snap each tile's edges to whole screen pixels so neighbours meet
    // exactly: no hairline gaps and no darker double-drawn line on see-through paint.
    const straight = Math.abs(mm.b) < 1e-9 && Math.abs(mm.c) < 1e-9;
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
