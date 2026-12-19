// Animation logic that does not touch the screen: copying frames, keyframes and easing.
// Everything here is deterministic: the same keyframes always give the same frames.

import { Obj, FrameRec, uid, cloneObj, walk, findObj } from './types';

export const EASINGS: [string, string][] = [
  ['linear', 'Steady (linear)'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in and out'], ['hold', 'Hold'],
];

export function ease(kind: string | undefined, t: number): number {
  switch (kind) {
    case 'in': return t * t * t;
    case 'out': return 1 - Math.pow(1 - t, 3);
    case 'inout': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'hold': return 0;
    default: return t;
  }
}

/** The Scene object of a frame tree. */
export function sceneOf(root: Obj): Obj | null {
  return root.children.find((c) => c.type === 'scene') ?? null;
}

/** A copy of a frame tree for a new frame: same object ids, without "don't copy" objects and keyframe marks. */
export function copyForNewFrame(root: Obj, newScene: Obj | null): Obj {
  const strip = (o: Obj): Obj => {
    const c = cloneObj(o);
    const clean = (x: Obj) => {
      delete x.kf; delete x.ease;
      x.children = x.children.filter((k) => !k.noCopy);
      x.children.forEach(clean);
    };
    clean(c);
    return c;
  };
  const r = strip(root);
  if (newScene) {
    const i = r.children.findIndex((c) => c.type === 'scene');
    if (i >= 0) r.children[i] = newScene; else r.children.push(newScene);
  }
  return r;
}

export function newFrame(root: Obj): FrameRec {
  return { id: uid(), root };
}

// ---------- keyframes ----------

const SKIP_PROPS = new Set(['points']);

/** Paths of the settings that can be keyframed on an object, with their values. */
export function animValues(o: Obj): Map<string, unknown> {
  const m = new Map<string, unknown>();
  m.set('x', o.x); m.set('y', o.y); m.set('opacity', o.opacity);
  if (o.color) m.set('color', o.color);
  const p = o.props;
  if (p) for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number' || isHex(v)) m.set('props.' + k, v);
    else if (Array.isArray(v) && !SKIP_PROPS.has(k) && v.every((q) => typeof q === 'number')) m.set('props.' + k, v);
    else if (k === 'points' && Array.isArray(v)) m.set('props.points', v);
  }
  return m;
}

export function isHex(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

function getPath(o: Obj, path: string): unknown {
  if (path.startsWith('props.')) return o.props?.[path.slice(6)];
  return (o as unknown as Record<string, unknown>)[path];
}

function setPath(o: Obj, path: string, v: unknown) {
  if (path.startsWith('props.')) { o.props = o.props ?? {}; o.props[path.slice(6)] = v; }
  else (o as unknown as Record<string, unknown>)[path] = v;
}

function hexToRgb(h: string) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(c: number[]) { return '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join(''); }

/** Value between a and b at t (0..1). Values that can't be blended jump at the next keyframe. */
export function lerpValue(a: unknown, b: unknown, t: number): unknown {
  if (typeof a === 'number' && typeof b === 'number') {
    const v = a + (b - a) * t;
    return Number.isInteger(a) && Number.isInteger(b) && Math.abs(b - a) > 3 ? Math.round(v * 100) / 100 : v;
  }
  if (isHex(a) && isHex(b)) { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(x.map((v, i) => v + (y[i] - v) * t)); }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    return a.map((q, i) => {
      const r = b[i];
      if (typeof q === 'number') return q + (r - q) * t;
      if (q && typeof q === 'object' && 'x' in q) return { ...q, x: q.x + (r.x - q.x) * t, y: q.y + (r.y - q.y) * t };
      return t < 1 ? q : r;
    });
  }
  return t < 1 ? structuredClone(a) : structuredClone(b);
}

/** Which keyframable settings differ between two versions of an object. */
export function changedPaths(before: Obj, after: Obj): string[] {
  const a = animValues(before), b = animValues(after);
  const out: string[] = [];
  for (const [k, v] of b) if (JSON.stringify(a.get(k)) !== JSON.stringify(v)) out.push(k);
  return out;
}

/**
 * Recalculates the frames between keyframes of one setting of one object, around frame `c`.
 * Returns the indices of frames whose trees were changed.
 */
export function interpolateAround(frames: FrameRec[], id: string, path: string, c: number): number[] {
  const inst = (i: number) => findObj(frames[i].root, id);
  const isKey = (i: number) => !!inst(i)?.kf?.includes(path);
  const touched: number[] = [];
  const fill = (a: number, b: number) => {
    const oa = inst(a)!, ob = inst(b)!;
    const va = getPath(oa, path), vb = getPath(ob, path);
    const kind = oa.ease?.[path];
    for (let i = a + 1; i < b; i++) {
      const o = inst(i);
      if (!o) continue;
      const v = lerpValue(va, vb, ease(kind, (i - a) / (b - a)));
      if (JSON.stringify(getPath(o, path)) !== JSON.stringify(v)) { setPath(o, path, v); touched.push(i); }
    }
  };
  let a = -1, b = -1;
  for (let i = c - 1; i >= 0; i--) { if (!inst(i)) break; if (isKey(i)) { a = i; break; } }
  for (let i = c + 1; i < frames.length; i++) { if (!inst(i)) break; if (isKey(i)) { b = i; break; } }
  if (isKey(c)) {
    if (a >= 0) fill(a, c);
    if (b >= 0) fill(c, b);
  } else if (a >= 0 && b >= 0) fill(a, b);
  return touched;
}

/** Frames (indices) where an object has any keyframe. */
export function keyframesOf(frames: FrameRec[], id: string): number[] {
  const out: number[] = [];
  frames.forEach((f, i) => { const o = findObj(f.root, id); if (o?.kf?.length) out.push(i); });
  return out;
}

/** All objects of a tree by id. */
export function byId(root: Obj): Map<string, Obj> {
  const m = new Map<string, Obj>();
  walk(root, (o) => m.set(o.id, o));
  return m;
}
