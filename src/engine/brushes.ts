// Brush engine. Every pen in the app, built-in or custom, is a BrushDef: a tip shape,
// pressure response, paper grain and a paint mode. Every brush is deterministic: the same
// points and pressures always give the same pixels (jitter comes from a seed taken from
// the stroke's first point, and so is where the paper grain sits for that stroke).

import { TileLayer, TILE, Ctx2D } from './tiles';
import { cleanCurve } from './cleanCurve';
import { GridCells, Cell, cellAt, cellBox, cellCentre, cellKey, cellLine, cellsUnder, fillCell, neatLine } from './grid';

export type TipShape = 'round' | 'square' | 'chalk' | 'bristle' | 'image';
/** paint: normal paint into a stroke buffer. smudge: drags pixels already there.
 *  mix: paint that also picks up colour under it (oil, acrylic).
 *  shade / light: darkens or lightens the colour below. erase: removes pixels. */
export type BrushMode = 'paint' | 'smudge' | 'mix' | 'shade' | 'light' | 'erase';
export type MergeMode = 'normal' | 'multiply' | 'screen';

export interface PenSettings {
  size: number;      // diameter in document px at full pressure
  opacity: number;   // 0..1
  smoothing: number; // 0..1 (stabiliser)
}

export interface BrushDef {
  id: string;
  name: string;
  desc: string;
  icon: string; // key into icons
  custom?: boolean;
  /** Credit for tips taken from a brush pack. */
  credit?: string;
  tip: TipShape;
  /** For tip 'image': a URL or data URL of a greyscale/alpha image (white or opaque = paint). */
  tipImage?: string;
  hardness: number;        // 0..1 edge softness for round/square
  roundness: number;       // 0.05..1 (1 = round)
  angle: number;           // degrees
  followDirection: boolean;// rotate the tip with the stroke
  spacing: number;         // distance between dabs, fraction of diameter
  scatter: number;         // 0..2, fraction of diameter
  sizeJitter: number;      // 0..1
  angleJitter: number;     // 0..1 (1 = any angle)
  opacityJitter: number;   // 0..1
  sizePressure: number;    // 0..1 how much pressure changes size
  minSize: number;         // 0..1 size at zero pressure (when sizePressure = 1)
  pressureCurve: number;   // gamma, 1 = linear, >1 = needs more pressure
  opacityPressure: number; // 0..1 how much pressure changes opacity
  flow: number;            // 0..1 paint per dab (builds up inside one stroke)
  grain: number;           // 0..1 paper texture strength
  grainScale: number;      // 0.25..4
  grainPressure: number;   // 0..1 more pressure fills the grain in
  wetEdges: number;        // 0..1 darker rims, like watercolour
  mix: number;             // 0..1 smudge/mix: how much colour is picked up
  merge: MergeMode;
  mode: BrushMode;
  /** Dabs pile up inside one stroke (stamp brushes). Off: one stroke reaches its flow and stops. */
  pileUp?: boolean;
  /** shade / light: optional tint (uses the current colour) and how strong it is. */
  tint: boolean;
  tintAmount: number;
  /** Pixel pen: fills whole pixels of this grid instead of stamping a tip. */
  grid?: GridCells;
  defaults: PenSettings;
}

const base: Omit<BrushDef, 'id' | 'name' | 'desc' | 'icon' | 'defaults'> = {
  tip: 'round', hardness: 1, roundness: 1, angle: 0, followDirection: false, spacing: 0.1,
  scatter: 0, sizeJitter: 0, angleJitter: 0, opacityJitter: 0,
  sizePressure: 0.75, minSize: 0.25, pressureCurve: 1, opacityPressure: 0, flow: 1,
  grain: 0, grainScale: 1, grainPressure: 0, wetEdges: 0, mix: 0, merge: 'normal', mode: 'paint',
  tint: false, tintAmount: 0.5,
};

const B = (d: Partial<BrushDef> & Pick<BrushDef, 'id' | 'name' | 'desc' | 'icon' | 'defaults'>): BrushDef => ({ ...base, ...d });

const REVOY = 'Tip from David Revoy’s Krita brush kit (CC-BY 4.0, davidrevoy.com)';

export const PIXEL_PEN = 'pixel';

/** The starting pens from the design doc, plus a few extra brushes made from downloaded tips. */
export const BUILTIN_BRUSHES: BrushDef[] = [
  B({ id: 'pen', name: 'Pen', desc: 'Clean, solid line. Pressure changes width.', icon: 'pen',
    spacing: 0.08, defaults: { size: 8, opacity: 1, smoothing: 0.2 } }),
  B({ id: 'pencil', name: 'Pencil', desc: 'Grainy graphite, darker with more pressure.', icon: 'pencil',
    hardness: 0.7, spacing: 0.12, sizePressure: 0.4, minSize: 0.6, opacityPressure: 0.75, pressureCurve: 1.2,
    flow: 0.85, grain: 0.85, grainScale: 0.9, grainPressure: 0.7, defaults: { size: 6, opacity: 0.95, smoothing: 0.1 } }),
  B({ id: 'inker', name: 'Inker', desc: 'Smooth line art that tapers with pressure.', icon: 'inker',
    spacing: 0.06, sizePressure: 1, minSize: 0.03, pressureCurve: 1.4, defaults: { size: 10, opacity: 1, smoothing: 0.55 } }),
  B({ id: 'watercolour', name: 'Watercolour', desc: 'Transparent and soft; builds up where strokes overlap.', icon: 'watercolour',
    hardness: 0.25, spacing: 0.06, sizePressure: 0.35, minSize: 0.6, flow: 0.55, wetEdges: 0.7, grain: 0.25, grainScale: 1.5,
    merge: 'multiply', defaults: { size: 40, opacity: 0.7, smoothing: 0.3 } }),
  B({ id: 'oil', name: 'Oil brush', desc: 'Thick paint that picks up and mixes the colours under it.', icon: 'oil',
    tip: 'bristle', followDirection: true, roundness: 0.55, spacing: 0.05, sizePressure: 0.4, minSize: 0.6,
    mode: 'mix', mix: 0.55, defaults: { size: 30, opacity: 1, smoothing: 0.25 } }),
  B({ id: 'smudge', name: 'Smudge pen', desc: 'Mixes and drags colours already on the drawing.', icon: 'smudge',
    hardness: 0.35, spacing: 0.08, sizePressure: 0.3, minSize: 0.7, opacityPressure: 0.6,
    mode: 'smudge', mix: 0.85, defaults: { size: 30, opacity: 0.9, smoothing: 0.2 } }),
  B({ id: 'highlighter', name: 'Highlighter', desc: 'Flat, see-through marker that doesn’t darken over itself.', icon: 'highlighter',
    tip: 'square', roundness: 0.4, hardness: 0.95, spacing: 0.08, sizePressure: 0, merge: 'multiply',
    defaults: { size: 24, opacity: 0.4, smoothing: 0.3 } }),
  B({ id: 'charcoal', name: 'Charcoal', desc: 'Dusty, grainy strokes with rough soft edges.', icon: 'charcoal',
    tip: 'chalk', hardness: 0.5, spacing: 0.1, scatter: 0.06, angleJitter: 1, sizePressure: 0.35, minSize: 0.6,
    opacityPressure: 0.6, flow: 0.8, grain: 0.95, grainScale: 1.4, grainPressure: 0.35, defaults: { size: 18, opacity: 0.95, smoothing: 0.15 } }),
  B({ id: 'acrylic', name: 'Acrylic', desc: 'Thick, opaque paint with bristle marks and little blending.', icon: 'acrylic',
    tip: 'bristle', followDirection: true, roundness: 0.45, spacing: 0.05, sizePressure: 0.3, minSize: 0.7,
    mode: 'mix', mix: 0.18, defaults: { size: 28, opacity: 1, smoothing: 0.25 } }),
  B({ id: 'pastel', name: 'Pastel', desc: 'Soft chalky colour; light pressure skips over the paper grain.', icon: 'pastel',
    tip: 'chalk', hardness: 0.6, spacing: 0.1, angleJitter: 1, sizePressure: 0.25, minSize: 0.75, opacityPressure: 0.3,
    flow: 0.85, grain: 1, grainScale: 1.2, grainPressure: 1, defaults: { size: 22, opacity: 0.9, smoothing: 0.15 } }),
  B({ id: 'shadow', name: 'Shadow pen', desc: 'Darkens whatever is already there. Optional tint.', icon: 'shadow',
    hardness: 0.45, spacing: 0.08, sizePressure: 0.3, minSize: 0.7, opacityPressure: 0.5, mode: 'shade',
    tintAmount: 0.4, defaults: { size: 40, opacity: 0.5, smoothing: 0.25 } }),
  B({ id: 'light', name: 'Light pen', desc: 'Lightens whatever is already there. Optional tint.', icon: 'light',
    hardness: 0.45, spacing: 0.08, sizePressure: 0.3, minSize: 0.7, opacityPressure: 0.5, mode: 'light',
    tintAmount: 0.4, defaults: { size: 40, opacity: 0.5, smoothing: 0.25 } }),
  B({ id: PIXEL_PEN, name: 'Pixel pen', desc: 'Pixel art: fills big square or hexagonal pixels on a grid.', icon: 'pixel',
    sizePressure: 0, defaults: { size: 16, opacity: 1, smoothing: 0 } }),
  // Extra brushes made from downloaded tips
  B({ id: 'flat', name: 'Flat brush', desc: 'Flat painting brush that turns with the stroke.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/flat.png', followDirection: true, spacing: 0.05, sizePressure: 0.4, minSize: 0.6,
    opacityPressure: 0.4, flow: 0.95, defaults: { size: 30, opacity: 1, smoothing: 0.25 } }),
  B({ id: 'rake', name: 'Rake', desc: 'Many fine bristles: hair, grass, fur.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/rake.png', followDirection: true, spacing: 0.04, sizePressure: 0.3, minSize: 0.7,
    opacityPressure: 0.5, defaults: { size: 40, opacity: 1, smoothing: 0.3 } }),
  B({ id: 'paint-sketch', name: 'Paint sketch', desc: 'Rough textured paint for quick studies.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/paint-sketch.png', followDirection: true, spacing: 0.08, sizePressure: 0.3, minSize: 0.7,
    opacityPressure: 0.6, flow: 0.85, defaults: { size: 50, opacity: 1, smoothing: 0.2 } }),
  B({ id: 'texture', name: 'Texture', desc: 'Cloudy textured stamp for backgrounds.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/texture.png', spacing: 0.25, angleJitter: 1, sizeJitter: 0.3, sizePressure: 0.2, minSize: 0.8,
    opacityPressure: 0.7, flow: 0.4, defaults: { size: 120, opacity: 0.8, smoothing: 0.1 } }),
  B({ id: 'splatter', name: 'Splatter', desc: 'Scattered paint drops.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/splat.png', spacing: 0.6, scatter: 0.8, angleJitter: 1, sizeJitter: 0.5,
    sizePressure: 0.3, minSize: 0.7, defaults: { size: 60, opacity: 1, smoothing: 0 } }),
  B({ id: 'stars', name: 'Starfield', desc: 'Tiny stars and sparkles.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/starfield.png', spacing: 0.7, scatter: 0.6, angleJitter: 1, sizeJitter: 0.4,
    sizePressure: 0, defaults: { size: 90, opacity: 1, smoothing: 0 } }),
  B({ id: 'leaves', name: 'Leaves', desc: 'Stamped leaves and petals.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/leaves.png', spacing: 0.8, scatter: 0.5, angleJitter: 1, sizeJitter: 0.5,
    sizePressure: 0.3, minSize: 0.6, defaults: { size: 50, opacity: 1, smoothing: 0 } }),
  B({ id: 'cracks', name: 'Cracks', desc: 'Cracked, crackled texture stamps.', icon: 'brush', credit: REVOY,
    pileUp: true, tip: 'image', tipImage: 'brushes/cracks.png', spacing: 0.7, angleJitter: 1, sizeJitter: 0.3, sizePressure: 0,
    defaults: { size: 120, opacity: 0.9, smoothing: 0 } }),
];

/** Starts loading every image tip and the paper texture, so the first stroke already has them. */
export function preloadTips(defs: BrushDef[]) {
  paper();
  for (const d of defs) if (d.tip === 'image' && d.tipImage) loadTipImage(d.tipImage);
}

export const ERASER: BrushDef = B({ id: 'eraser', name: 'Eraser', desc: '', icon: 'eraser', mode: 'erase',
  hardness: 0.9, spacing: 0.08, sizePressure: 0.65, minSize: 0.35, defaults: { size: 30, opacity: 1, smoothing: 0.1 } });

/** A blank custom brush to start from. */
export function newCustomBrush(from?: BrushDef): BrushDef {
  const src = from ?? BUILTIN_BRUSHES[0];
  return { ...src, id: 'c_' + Math.random().toString(36).slice(2, 9), name: from ? from.name + ' copy' : 'My brush',
    desc: 'Custom brush', custom: true, icon: 'brush', defaults: { ...src.defaults } };
}

export interface StrokeTarget {
  layer: TileLayer;
  /** Called before a target tile is modified the first time in this stroke (for undo). */
  beforeTouch(key: string, existed: boolean): void;
  /** shade / light: the colour of the picture below at a point (layer coords), or null. */
  sample?(x: number, y: number, r: number): [number, number, number] | null;
}

// ---------------------------------------------------------------- tips
const TIP = 128;
const tipCache = new Map<string, OffscreenCanvas>();
const imageTips = new Map<string, OffscreenCanvas | 'loading' | 'failed'>();
const tipListeners = new Set<() => void>();
/** Calls fn whenever an image tip finishes loading. Returns a function that stops it. */
export function onTipLoaded(fn: () => void): () => void { tipListeners.add(fn); return () => tipListeners.delete(fn); }

function rng(seed: number) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Loads an image tip (URL or data URL) into an alpha mask. */
export function loadTipImage(src: string): OffscreenCanvas | null {
  const have = imageTips.get(src);
  if (have instanceof OffscreenCanvas) return have;
  if (have) return null;
  imageTips.set(src, 'loading');
  const img = new Image();
  img.onload = () => {
    imageTips.set(src, imageToMask(img));
    for (const k of [...tipCache.keys()]) if (k.includes(src)) tipCache.delete(k);
    tipListeners.forEach((f) => f());
  };
  img.onerror = () => imageTips.set(src, 'failed');
  img.src = src;
  return null;
}

/** White-on-alpha mask from any image: uses alpha, and darkness when the image is opaque. */
export function imageToMask(img: CanvasImageSource & { width: number; height: number }): OffscreenCanvas {
  const w = img.width, h = img.height;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, w, h);
  let opaque = true, transparentSeen = false;
  for (let i = 3; i < d.data.length; i += 4) { if (d.data[i] < 250) opaque = false; if (d.data[i] < 5) transparentSeen = true; }
  // Mostly-opaque images: dark = paint (like Photoshop/GIMP tips). Images with transparency and
  // white paint (our converted tips) keep their alpha.
  let whiteOnAlpha = false;
  if (!opaque && transparentSeen) {
    let sum = 0, n = 0;
    for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] > 128) { sum += d.data[i]; n++; }
    whiteOnAlpha = n > 0 && sum / n > 200;
  }
  for (let i = 0; i < d.data.length; i += 4) {
    const lum = (d.data[i] * 0.3 + d.data[i + 1] * 0.59 + d.data[i + 2] * 0.11);
    const a = whiteOnAlpha ? d.data[i + 3] : opaque ? 255 - lum : d.data[i + 3] * (1 - lum / 255);
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
    d.data[i + 3] = a;
  }
  g.putImageData(d, 0, 0);
  return c;
}

/** Reads a GIMP .gbr brush file into an alpha mask. */
export function parseGbr(buf: ArrayBuffer): { name: string; mask: OffscreenCanvas; spacing: number } | null {
  const v = new DataView(buf);
  if (buf.byteLength < 28) return null;
  const hs = v.getUint32(0), w = v.getUint32(8), h = v.getUint32(12), bpp = v.getUint32(16);
  const magic = String.fromCharCode(...new Uint8Array(buf, 20, 4));
  if (magic !== 'GIMP' || (bpp !== 1 && bpp !== 4) || w > 4096 || h > 4096) return null;
  const spacing = v.getUint32(24);
  const name = new TextDecoder().decode(new Uint8Array(buf, 28, Math.max(0, hs - 29))).replace(/\0/g, '') || 'Imported brush';
  const px = new Uint8Array(buf, hs, w * h * bpp);
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  const d = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255;
    d.data[i * 4 + 3] = bpp === 1 ? px[i] : px[i * 4 + 3];
  }
  g.putImageData(d, 0, 0);
  return { name, mask: c, spacing: spacing / 100 };
}

function tipMask(def: BrushDef): OffscreenCanvas {
  const key = [def.tip, def.hardness.toFixed(2), def.wetEdges.toFixed(2), def.tipImage ?? ''].join('|');
  let c = tipCache.get(key);
  if (c) return c;
  if (def.tip === 'image' && def.tipImage) {
    const img = loadTipImage(def.tipImage);
    if (!img) return tipMask({ ...def, tip: 'round', tipImage: undefined });
    c = img;
    tipCache.set(key, c);
    return c;
  }
  c = new OffscreenCanvas(TIP, TIP);
  const g = c.getContext('2d')!;
  const R = TIP / 2;
  const hard = Math.max(0, Math.min(1, def.hardness));
  if (def.tip === 'round' || def.tip === 'square') {
    const d = g.createImageData(TIP, TIP);
    for (let y = 0; y < TIP; y++) for (let x = 0; x < TIP; x++) {
      const nx = (x + 0.5 - R) / R, ny = (y + 0.5 - R) / R;
      const dist = def.tip === 'round' ? Math.hypot(nx, ny) : Math.max(Math.abs(nx), Math.abs(ny));
      let a: number;
      if (dist >= 1) a = 0;
      else if (dist <= hard) a = 1;
      else { const t = (dist - hard) / (1 - hard); a = 1 - t * t * (3 - 2 * t); }
      if (def.wetEdges > 0 && dist < 1) a *= (1 - def.wetEdges * 0.6) + def.wetEdges * 0.6 * Math.pow(dist, 3);
      const i = (y * TIP + x) * 4;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
      d.data[i + 3] = Math.round(a * 255);
    }
    g.putImageData(d, 0, 0);
  } else if (def.tip === 'chalk') {
    const r = rng(7);
    g.fillStyle = '#fff';
    for (let i = 0; i < 90; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.78;
      const s = R * (0.08 + r() * 0.2);
      g.globalAlpha = 0.25 + r() * 0.5;
      g.beginPath(); g.ellipse(R + Math.cos(a) * d, R + Math.sin(a) * d, s, s * (0.5 + r() * 0.5), r() * 3, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  } else if (def.tip === 'bristle') {
    // a row of bristles across the tip; drawn along the stroke they leave streaks
    const r = rng(11);
    g.fillStyle = '#fff';
    const n = 15;
    for (let i = 0; i < n; i++) {
      const y = R + ((i + 0.5) / n - 0.5) * TIP * 0.9 + (r() - 0.5) * 2;
      const len = R * (0.45 + r() * 0.45);
      g.globalAlpha = 0.35 + r() * 0.65;
      g.beginPath(); g.ellipse(R, y, len, 1.3 + r() * 1.8, 0, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  }
  tipCache.set(key, c);
  return c;
}

const tintCache = new Map<string, OffscreenCanvas>();
function tintedTip(def: BrushDef, color: string): OffscreenCanvas {
  const m = tipMask(def);
  const key = color + '|' + def.tip + def.hardness + def.wetEdges + (def.tipImage ?? '') + m.width;
  let c = tintCache.get(key);
  if (c) return c;
  if (tintCache.size > 64) tintCache.clear();
  c = new OffscreenCanvas(m.width, m.height);
  const g = c.getContext('2d')!;
  g.drawImage(m, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, m.width, m.height);
  tintCache.set(key, c);
  return c;
}

// ---------------------------------------------------------------- paper grain
// A paper height map (soft tooth, no hard single-pixel holes). Pressure lowers the
// threshold, so pressing harder fills the grain in instead of leaving fixed white specks.
const GRAIN = 256;
let paperHeights: Float32Array | null = null;
let paperLoading = false;

function proceduralPaper(): Float32Array {
  const a = new Float32Array(GRAIN * GRAIN);
  const r = rng(0x5eed);
  const octave = (cell: number, amp: number) => {
    const n = GRAIN / cell;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = r();
    for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) {
      const fx = x / cell, fy = y / cell;
      const x0 = Math.floor(fx) % n, y0 = Math.floor(fy) % n, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
      const tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (g[y0 * n + x0] * (1 - sx) + g[y0 * n + x1] * sx) * (1 - sy) + (g[y1 * n + x0] * (1 - sx) + g[y1 * n + x1] * sx) * sy;
      a[y * GRAIN + x] += v * amp;
    }
  };
  octave(16, 0.25); octave(8, 0.3); octave(4, 0.3); octave(2, 0.15);
  return a;
}

function paper(): Float32Array {
  if (paperHeights) return paperHeights;
  if (!paperLoading && typeof Image !== 'undefined') {
    paperLoading = true;
    const img = new Image();
    img.onload = () => {
      const c = new OffscreenCanvas(GRAIN, GRAIN);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, GRAIN, GRAIN);
      const d = g.getImageData(0, 0, GRAIN, GRAIN).data;
      const a = new Float32Array(GRAIN * GRAIN);
      // blend the scanned paper with the procedural one so it tiles without visible seams
      const p = proceduralPaper();
      for (let i = 0; i < a.length; i++) a[i] = 0.6 * (d[i * 4] / 255) + 0.4 * p[i];
      paperHeights = a;
      grainCache.clear();
    };
    img.src = 'brushes/paper.png';
  }
  return proceduralPaper();
}

const grainCache = new Map<string, OffscreenCanvas>();
/** Grain mask for a fill level (0..1) and strength (0..1): alpha = how much paint gets through. */
function grainMask(level: number, strength: number): OffscreenCanvas {
  const L = Math.round(level * 16), S = Math.round(strength * 10);
  const key = L + '|' + S;
  let c = grainCache.get(key);
  if (c) return c;
  const hgt = paper();
  c = new OffscreenCanvas(GRAIN, GRAIN);
  const g = c.getContext('2d')!;
  const d = g.createImageData(GRAIN, GRAIN);
  const lv = L / 16, st = S / 10;
  for (let i = 0; i < hgt.length; i++) {
    // paint reaches the paper's peaks first; more pressure (level) reaches the valleys
    const t = Math.max(0, Math.min(1, (hgt[i] - (1 - lv) * 0.85 + 0.05) * 3.2));
    const a = (1 - st) + st * t;
    d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255;
    d.data[i * 4 + 3] = Math.round(a * 255);
  }
  g.putImageData(d, 0, 0);
  grainCache.set(key, c);
  return c;
}

/** Scratch canvas for one dab. */
let scratch: OffscreenCanvas | null = null;
function scratchCtx(w: number, h: number): OffscreenCanvasRenderingContext2D {
  if (!scratch || scratch.width < w || scratch.height < h) scratch = new OffscreenCanvas(Math.max(w, scratch?.width ?? 0), Math.max(h, scratch?.height ?? 0));
  const g = scratch.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, w, h);
  return g;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbStr = (c: [number, number, number]) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

/** Reads a rectangle of a layer (layer coords) into a canvas. */
function readRect(layer: TileLayer, x: number, y: number, w: number, h: number): OffscreenCanvas {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  const tx0 = Math.floor(x / TILE), ty0 = Math.floor(y / TILE), tx1 = Math.floor((x + w) / TILE), ty1 = Math.floor((y + h) / TILE);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const t = layer.get(tx, ty);
    if (t) g.drawImage(t, tx * TILE - x, ty * TILE - y);
  }
  return c;
}

export interface Pt { x: number; y: number; p: number }

interface Carry { c: OffscreenCanvas; size: number }

export class Stroke {
  /** Pens paint into this buffer; it is merged into the target when the stroke ends. */
  buffer = new TileLayer();
  readonly erase: boolean;
  /** Paints straight into the layer (eraser, smudge, mix) rather than a buffer. */
  readonly direct: boolean;
  private last: Pt | null = null;
  private smoothed: Pt | null = null;
  private residual = 0;
  private touched = new Set<string>();
  private lastInput: Pt | null = null;
  private rand: (() => number) | null = null;
  /** Where the paper grain sits for this stroke: shifted and turned per stroke (from its first point),
   *  so going over a spot again fills the white specks in instead of hitting the same ones. */
  private grainAt: DOMMatrix | null = null;
  /** Area painted since the last takeDirty() (in the target's coordinates), so the screen can redraw only that. */
  private dirtyBox: { x0: number; y0: number; x1: number; y1: number } | null = null;

  /** Everything painted since the stroke began, also what was replaced later (straightened, cleaned, reshaped). */
  readonly area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };

  private mark(x0: number, y0: number, x1: number, y1: number) {
    if (!this.dirtyBox) this.dirtyBox = { x0, y0, x1, y1 };
    for (const d of [this.dirtyBox, this.area]) { d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0); d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1); }
  }

  /** What was painted since the last call (null = nothing), and forgets it. */
  takeDirty() { const d = this.dirtyBox; this.dirtyBox = null; return d; }
  private dir = 0;
  private carries: (Carry | null)[] = [];
  private rgb: [number, number, number];
  /** Raw input points, used to straighten or clean the stroke afterwards. */
  raw: Pt[] = [];
  /** Symmetry: extra copies of every dab, as transforms in the target's coordinates. */
  mirrors: DOMMatrix[] = [];

  constructor(
    readonly def: BrushDef,
    readonly settings: PenSettings,
    readonly color: string,
    readonly target: StrokeTarget,
  ) {
    this.erase = def.mode === 'erase';
    this.direct = def.mode === 'erase' || def.mode === 'smudge' || def.mode === 'mix';
    this.rgb = hexToRgb(color);
  }

  get kind() { return this.def.id; }

  /** Composite used to show/merge the buffer onto the target. */
  get composite(): GlobalCompositeOperation {
    return this.def.merge === 'multiply' ? 'multiply' : this.def.merge === 'screen' ? 'screen' : 'source-over';
  }

  get alpha() { return this.settings.opacity; }

  private curve(p: number) { return Math.pow(p, this.def.pressureCurve || 1); }

  private radius(p: number): number {
    const r = this.settings.size / 2;
    const d = this.def;
    const k = d.minSize + (1 - d.minSize) * this.curve(p);
    return Math.max(0.3, r * (1 - d.sizePressure + d.sizePressure * k));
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
    if (this.def.grid && this.last && !this.settings.smoothing) { this.gridTo(this.def.grid, this.last, true); return; }
    if (this.lastInput && this.smoothed && this.settings.smoothing > 0) {
      const steps = 6;
      const s = this.smoothed, e = this.lastInput;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        this.moveTo({ x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t, p: s.p + (e.p - s.p) * t * 0.5 });
      }
    }
  }

  /** Clears what this (buffered) stroke has painted so far. */
  reset() {
    this.buffer.clear();
    this.cells.clear(); this.lastCell = null;
    this.last = null; this.smoothed = null; this.residual = 0; this.lastInput = null; this.rand = null; this.carries = [];
  }

  /** Repaints the stroke along exact points (shapes, draw by points, straightened lines). */
  replay(pts: Pt[]) {
    this.reset();
    const g = this.def.grid;
    if (g && g.wide <= 1 && pts.length) {
      const path = [cellAt(g, pts[0].x, pts[0].y)];
      for (const p of pts) path.push(...cellLine(g, path[path.length - 1], cellAt(g, p.x, p.y)));
      for (const c of neatLine(g, path)) this.fillCells([c]);
      return;
    }
    for (const p of pts) this.moveTo(p);
  }

  /** Pixel pen: what this stroke has filled already, and where the pen was. */
  private cells = new Set<string>();
  private lastCell: Cell | null = null;

  /** Pixel pen: fills every pixel between the last point and this one. */
  private gridTo(g: GridCells, pt: Pt, end = false) {
    // with an even width the pen sits between pixels
    const off = !g.hex && Math.round(g.wide) % 2 === 0 ? g.size / 2 : 0;
    const c = cellAt(g, pt.x + off, pt.y + off);
    this.last = pt;
    if (this.lastCell && !end && g.wide <= 1 && cellLine(g, this.lastCell, c).length === 1) {
      // a pixel the pen only grazes waits: if the line goes on past it, it stays empty, so slanted lines are clean
      const m = cellCentre(g, c);
      if (Math.hypot(pt.x - m.x, pt.y - m.y) > g.size * 0.42) return;
    }
    for (const k of this.lastCell ? cellLine(g, this.lastCell, c) : [c]) { const m = cellCentre(g, k); this.fillCells(cellsUnder(g, m.x - off, m.y - off)); }
    this.lastCell = c;
  }

  private fillCells(list: Cell[]) {
    const g = this.def.grid!;
    const one = (c: Cell) => {
      const id = cellKey(c);
      if (this.cells.has(id)) return;
      this.cells.add(id);
      const b = cellBox(g, c);
      this.mark(b.x0, b.y0, b.x1, b.y1);
      if (this.erase) {
        this.target.layer.forRect(b.x0, b.y0, b.x1, b.y1, false, (ctx, _tx, _ty, key) => {
          if (!this.touched.has(key)) { this.touched.add(key); this.target.beforeTouch(key, true); }
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = this.settings.opacity;
          ctx.fillStyle = '#000';
          fillCell(ctx, g, c);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        });
      } else this.buffer.forRect(b.x0, b.y0, b.x1 - 1, b.y1 - 1, true, (ctx) => { ctx.fillStyle = this.color; fillCell(ctx, g, c); });
    };
    for (const c of list) {
      one(c);
      const m = cellCentre(g, c);
      for (const t of this.mirrors) { const q = new DOMPoint(m.x, m.y).matrixTransform(t); one(cellAt(g, q.x, q.y)); }
    }
  }

  /**
   * Replaces the stroke with the straight line that best fits it.
   * Returns false (and leaves the stroke) when it is clearly curved and leaveCurves is set.
   */
  straighten(opts: { snapAngle: boolean; leaveCurves: boolean; curveLimit: number; taper: boolean; snapTo?: (a: Pt, b: Pt) => [Pt, Pt] | null }): boolean {
    const pts = this.raw;
    if (pts.length < 2 || this.direct) return true;
    let mx = 0, my = 0;
    for (const p of pts) { mx += p.x; my += p.y; }
    mx /= pts.length; my /= pts.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    let ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const len = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
    if (opts.leaveCurves && len > 0) {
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

  /** Replaces the stroke with a clean, smooth curve that follows it (see cleanCurve.ts). */
  clean(amount: number, keepCorners: boolean) {
    if (this.direct || this.raw.length < 4) return;
    const pts = cleanCurve(this.raw, amount, keepCorners);
    if (pts !== this.raw) this.replay(pts);
  }

  private moveTo(pt: Pt) {
    if (this.def.grid) { this.gridTo(this.def.grid, pt); return; }
    if (!this.rand) this.rand = rng(Math.round(pt.x * 73856093) ^ Math.round(pt.y * 19349663) ^ 0x2545f491);
    if (!this.grainAt) {
      const r = rng(Math.round(pt.x * 2654435761) ^ Math.round(pt.y * 40503) ^ 0x6a09e667);
      this.grainAt = new DOMMatrix().translate(r() * GRAIN * 4, r() * GRAIN * 4).rotate(Math.floor(r() * 4) * 90);
    }
    if (!this.last) {
      this.last = pt;
      this.dab(pt.x, pt.y, pt.p);
      return;
    }
    const a = this.last;
    const dx = pt.x - a.x, dy = pt.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-6) return;
    const nd = Math.atan2(dy, dx);
    // smooth the direction a little so followDirection tips don't flicker
    const diff = Math.atan2(Math.sin(nd - this.dir), Math.cos(nd - this.dir));
    this.dir = this.raw.length < 3 && this.residual === 0 ? nd : this.dir + diff * Math.min(1, dist / 6);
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
    return Math.max(0.35, this.radius(p) * 2 * Math.max(0.01, this.def.spacing));
  }

  private dab(x: number, y: number, p: number) {
    const r = this.rand!;
    const d = this.def;
    // jitter is drawn once per dab and shared by the mirror copies
    const j = {
      sx: (r() - 0.5) * 2, sy: (r() - 0.5) * 2, size: r(), ang: r(), op: r(),
    };
    this.dabOne(x, y, p, j, 0, 0);
    this.mirrors.forEach((m, i) => {
      const q = new DOMPoint(x, y).matrixTransform(m);
      const flip = m.a * m.d - m.b * m.c < 0;
      const rot = Math.atan2(m.b, m.a);
      this.dabOne(q.x, q.y, p, j, i + 1, flip ? -1 : 1, rot);
    });
    void d;
  }

  private dabOne(x: number, y: number, p: number, j: { sx: number; sy: number; size: number; ang: number; op: number },
    copy: number, flip: number, rot = 0) {
    const d = this.def;
    let r = this.radius(p) * (1 - d.sizeJitter * j.size * 0.8);
    if (d.scatter > 0) { x += j.sx * d.scatter * r * 2; y += j.sy * d.scatter * r * 2; }
    let ang = (d.angle * Math.PI) / 180 + (d.followDirection ? this.dir : 0) + d.angleJitter * j.ang * Math.PI * 2;
    if (flip === -1) ang = rot - ang; else ang += rot;
    let alpha = d.flow * (1 - d.opacityPressure + d.opacityPressure * this.curve(p)) * (1 - d.opacityJitter * j.op);
    if (r < 0.5) { alpha *= r / 0.5; r = 0.5; }
    const mask = tipMask(d);
    const aspect = mask.width / mask.height;
    // tip size: the longer side of the tip equals the diameter
    const hw = aspect >= 1 ? r : r * aspect, hh = aspect >= 1 ? r / aspect : r;
    const rx = hw, ry = hh * d.roundness;
    // a round tip reaches as far as its longer side whichever way it turns; others can stick out at the corners
    const ext = (d.tip === 'round' ? Math.max(rx, ry) : Math.hypot(rx, ry)) + 2;
    this.mark(x - ext, y - ext, x + ext, y + ext);

    if (d.mode === 'erase') {
      this.target.layer.forRect(x - ext, y - ext, x + ext, y + ext, false, (ctx, _tx, _ty, key) => {
        if (!this.touched.has(key)) { this.touched.add(key); this.target.beforeTouch(key, true); }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = Math.min(1, alpha * this.settings.opacity);
        this.drawTip(ctx, mask, x, y, rx, ry, ang);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      });
      return;
    }
    if (d.mode === 'smudge' || d.mode === 'mix') { this.smudgeDab(x, y, rx, ry, ang, alpha, mask, copy); return; }

    let color = this.color;
    if (d.mode === 'shade' || d.mode === 'light') {
      const below = this.target.sample?.(x, y, r);
      if (!below) return;
      const k = 0.5;
      const t = d.tint ? d.tintAmount : 0;
      const tc = this.rgb;
      const out: [number, number, number] = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        const b = below[i];
        const tinted = d.mode === 'shade' ? b * (1 - k) : b + (255 - b) * k;
        out[i] = tinted * (1 - t) + (d.mode === 'shade' ? tinted * (tc[i] / 255) * 1.3 : (tinted + tc[i]) / 2) * t;
      }
      color = rgbStr(out);
    }

    // Many dabs overlap at every point of a stroke. Spread the wanted opacity over them so
    // one stroke reaches about `alpha`, instead of piling up to solid black.
    if (!d.pileUp) {
      const overlaps = Math.max(1, 0.7 / Math.max(0.01, d.spacing));
      alpha = 1 - Math.pow(1 - Math.min(0.999, alpha), 1 / overlaps);
    }
    const grain = d.grain > 0;
    const x0 = Math.floor(x - ext), y0 = Math.floor(y - ext), w = Math.ceil(ext * 2) + 2;
    if (grain) {
      // dab into a scratch canvas and cut it with the paper grain (once, however many tiles it touches)
      const g = scratchCtx(w, w);
      g.translate(-x0, -y0);
      this.drawTip(g, tintedTip(d, color), x, y, rx, ry, ang);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      const level = Math.min(1, 0.35 + d.grainPressure * 0.65 * this.curve(p) + (1 - d.grainPressure) * 0.3);
      const pat = g.createPattern(grainMask(level, d.grain), 'repeat')!;
      const s = d.grainScale || 1;
      pat.setTransform(new DOMMatrix().translate(-x0, -y0).multiply(this.grainAt ?? new DOMMatrix()).scale(s, s));
      g.fillStyle = pat;
      g.fillRect(0, 0, w, w);
    }
    const tip = grain ? null : d.mode === 'shade' || d.mode === 'light' ? tintedTipFresh(mask, color) : tintedTip(d, color);
    this.buffer.forRect(x - ext, y - ext, x + ext, y + ext, true, (ctx) => {
      ctx.globalAlpha = Math.min(1, alpha);
      if (tip) this.drawTip(ctx, tip, x, y, rx, ry, ang);
      else ctx.drawImage(scratch!, 0, 0, w, w, x0, y0, w, w);
      ctx.globalAlpha = 1;
    });
  }

  private drawTip(ctx: Ctx2D, img: OffscreenCanvas, x: number, y: number, rx: number, ry: number, ang: number) {
    if (ang === 0) { ctx.drawImage(img, x - rx, y - ry, rx * 2, ry * 2); return; }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.drawImage(img, -rx, -ry, rx * 2, ry * 2);
    ctx.restore();
  }

  /** Smudge and mix: carry a patch of pixels along the stroke and lay it down again. */
  private smudgeDab(x: number, y: number, rx: number, ry: number, ang: number, alpha: number, mask: OffscreenCanvas, copy: number) {
    const d = this.def;
    const layer = this.target.layer;
    const R = Math.ceil(Math.max(this.settings.size / 2, Math.hypot(rx, ry))) + 2;
    const S = R * 2;
    const x0 = Math.round(x) - R, y0 = Math.round(y) - R;
    let carry = this.carries[copy];
    const here = readRect(layer, x0, y0, S, S);
    if (!carry || carry.size !== S) {
      carry = { c: new OffscreenCanvas(S, S), size: S };
      carry.c.getContext('2d')!.drawImage(here, 0, 0);
      this.carries[copy] = carry;
      if (d.mode === 'smudge') return; // nothing to drag yet
    }
    const cg = carry.c.getContext('2d')!;
    if (d.mode === 'mix') {
      // reload a little of the brush colour into the carried paint
      cg.globalCompositeOperation = 'source-over';
      cg.globalAlpha = 1 - d.mix;
      cg.fillStyle = this.color;
      cg.fillRect(0, 0, S, S);
      cg.globalAlpha = 1;
    }
    // the dab: carried paint, cut to the tip shape
    const g = scratchCtx(S, S);
    g.drawImage(carry.c, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.translate(R, R);
    g.rotate(ang);
    g.drawImage(mask, -rx, -ry, rx * 2, ry * 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    const strength = Math.min(1, alpha * this.settings.opacity);
    this.mark(x0, y0, x0 + S, y0 + S);
    layer.forRect(x0, y0, x0 + S, y0 + S, true, (ctx, _tx, _ty, key) => {
      if (!this.touched.has(key)) { this.touched.add(key); this.target.beforeTouch(key, layer.tiles.has(key)); }
      ctx.globalAlpha = strength;
      ctx.drawImage(scratch!, 0, 0, S, S, x0, y0, S, S);
      ctx.globalAlpha = 1;
    });
    // pick up what is under the brush now: lerp the carried patch towards it (alpha included)
    const pick = d.mode === 'smudge' ? 1 - d.mix : d.mix * 0.5;
    const after = readRect(layer, x0, y0, S, S);
    const cd = cg.getImageData(0, 0, S, S), ad = after.getContext('2d')!.getImageData(0, 0, S, S);
    const c = cd.data, a = ad.data;
    for (let i = 0; i < c.length; i += 4) {
      const ca = c[i + 3] / 255, aa = a[i + 3] / 255;
      const na = ca + (aa - ca) * pick;
      if (na <= 0.001) { c[i + 3] = 0; continue; }
      for (let k = 0; k < 3; k++) c[i + k] = (c[i + k] * ca * (1 - pick) + a[i + k] * aa * pick) / na;
      c[i + 3] = na * 255;
    }
    cg.putImageData(cd, 0, 0);
  }

  /** Merge the stroke buffer into the target layer. */
  commit() {
    if (this.direct) return;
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

let freshTint: OffscreenCanvas | null = null;
function tintedTipFresh(mask: OffscreenCanvas, color: string): OffscreenCanvas {
  if (!freshTint || freshTint.width !== mask.width || freshTint.height !== mask.height) freshTint = new OffscreenCanvas(mask.width, mask.height);
  const g = freshTint.getContext('2d')!;
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, mask.width, mask.height);
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, mask.width, mask.height);
  return freshTint;
}

/** Draws a sample S-curve with a pressure ramp, for brush previews. */
export function previewStroke(def: BrushDef, settings: PenSettings, color: string, w: number, h: number, single = false): OffscreenCanvas {
  const layer = new TileLayer();
  // a soft backdrop so smudge, mix and shade brushes have something to work on
  if (def.mode === 'smudge' || def.mode === 'mix' || def.mode === 'shade' || def.mode === 'light') {
    layer.forRect(0, 0, w, h, true, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, '#e9a23b'); g.addColorStop(0.5, '#d2463c'); g.addColorStop(1, '#3b6fd2');
      ctx.fillStyle = g; ctx.fillRect(0, h * 0.3, w, h * 0.4);
    });
  }
  const base = new OffscreenCanvas(w, h);
  const bg = base.getContext('2d', { willReadFrequently: true })!;
  const drawLayer = () => { bg.clearRect(0, 0, w, h); for (const [k, t] of layer.tiles) { const [tx, ty] = k.split(',').map(Number); bg.drawImage(t, tx * TILE, ty * TILE); } };
  drawLayer();
  const snap = bg.getImageData(0, 0, w, h);
  const st = new Stroke(def, { ...settings, smoothing: 0, size: Math.min(settings.size, single ? h * 0.9 : h * 0.45) }, color, {
    layer, beforeTouch: () => {},
    sample: (x, y) => {
      const ix = Math.max(0, Math.min(w - 1, Math.round(x))), iy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const i = (iy * w + ix) * 4;
      return snap.data[i + 3] < 10 ? null : [snap.data[i], snap.data[i + 1], snap.data[i + 2]];
    },
  });
  const n = single ? -1 : 60;
  if (single) st.add(w / 2, h / 2, 1);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    st.add(w * 0.08 + t * w * 0.84, h / 2 + Math.sin(t * Math.PI * 2) * h * 0.22, Math.sin(t * Math.PI) * 0.9 + 0.1);
  }
  st.finish();
  st.commit();
  drawLayer();
  return base;
}

export { TILE };
