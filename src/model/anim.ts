// Animation logic that does not touch the screen: copying frames, keyframes and easing.
// Everything here is deterministic: the same keyframes always give the same frames.

import { Obj, FrameRec, uid, cloneObj, walk, findObj } from './types';

export const EASINGS: [string, string][] = [
  ['linear', 'Steady (linear)'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in and out'], ['hold', 'Hold'],
];

/** A custom curve is stored as 'cubic:x1,y1,x2,y2' (the two handles of a curve from 0,0 to 1,1). */
export function parseCurve(kind: string | undefined): [number, number, number, number] | null {
  if (!kind?.startsWith('cubic:')) return null;
  const v = kind.slice(6).split(',').map(Number);
  return v.length === 4 && v.every(Number.isFinite) ? [v[0], v[1], v[2], v[3]] : null;
}

export function curveKind(c: number[]) {
  return 'cubic:' + c.map((v) => Math.round(v * 1000) / 1000).join(',');
}

/** Where the curve is at time t: finds the curve's x = t, returns its y (can go past 0..1 to overshoot). */
export function cubicAt(c: number[], t: number): number {
  const [x1, y1, x2, y2] = c;
  const bz = (a: number, b: number, u: number) => 3 * a * u * (1 - u) * (1 - u) + 3 * b * u * u * (1 - u) + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 40; i++) {
    u = (lo + hi) / 2;
    if (bz(x1, x2, u) < t) lo = u; else hi = u;
  }
  return bz(y1, y2, u);
}

/** Presets for the curve editor. */
export const CURVE_PRESETS: [string, number[]][] = [
  ['Steady', [0.33, 0.33, 0.67, 0.67]], ['Gentle', [0.42, 0, 0.58, 1]], ['Fast start', [0.1, 0.7, 0.3, 1]],
  ['Slow start', [0.7, 0, 0.9, 0.3]], ['Overshoot', [0.3, 0, 0.3, 1.5]], ['Anticipate', [0.6, -0.5, 0.7, 1]],
  ['Back and through', [0.6, -0.4, 0.4, 1.4]], ['Snap', [0.9, 0, 0.1, 1]],
];

export function ease(kind: string | undefined, t: number): number {
  const c = parseCurve(kind);
  if (c) return t <= 0 ? 0 : t >= 1 ? 1 : cubicAt(c, t);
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

// ---------- Update all instances ----------

/** One change made to an object (or something inside it) on this frame, compared with another frame. */
export interface InstChange {
  key: string;
  objId: string;
  what: 'value' | 'added' | 'removed' | 'drawn';
  path?: string;
  parentId?: string;
  index?: number;
  /** A move, size or rotation: can be set to the same value or shifted by the same amount. */
  shiftable?: boolean;
  label: string;
  on: boolean;
}

const OBJ_FIELDS = ['name', 'visible', 'opacity', 'blend', 'reference', 'ignoreParentHide', 'locked', 'color', 'noOnion', 'noCopy', 'x', 'y'];
const SHIFTABLE = new Set(['x', 'y', 'props.w', 'props.h', 'props.rot', 'props.rotation', 'props.scale', 'props.size', 'props.angle', 'props.zoom']);
const NAMES: Record<string, string> = {
  name: 'Name', visible: 'Visible', opacity: 'Opacity', blend: 'Blend mode', reference: 'Reference', ignoreParentHide: 'Cannot be hidden by parent',
  locked: 'Lock', color: 'Colour', noOnion: 'Leave out of onion skin', noCopy: 'Don’t copy to next frame', x: 'Position X', y: 'Position Y',
  'props.w': 'Size', 'props.rot': 'Rotation', 'props.points': 'Outline', 'props.thickness': 'Line thickness', 'props.c0': 'Colour 1', 'props.c1': 'Colour 2',
  'props.n': 'Number of colours', ...Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((i) => [['props.k' + i, `Middle colour ${i}`], ['props.p' + i, `Middle colour ${i} position`]])),
};

export function pathLabel(path: string) {
  if (NAMES[path]) return NAMES[path];
  const k = path.replace('props.', '').replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return k.charAt(0).toUpperCase() + k.slice(1);
}

export function getValue(o: Obj, path: string) { return getPath(o, path); }

/**
 * What differs between object `o` (this frame) and the same object `ref` on another frame, including
 * everything inside it. Drawn content (`drawnDiffers`) starts unchecked.
 */
export function instanceChanges(o: Obj, ref: Obj, drawnDiffers: (id: string) => boolean): InstChange[] {
  const out: InstChange[] = [];
  const visit = (a: Obj, b: Obj, top: boolean) => {
    const pre = top ? '' : a.name + ': ';
    const keys = new Set([...Object.keys(a.props ?? {}), ...Object.keys(b.props ?? {})]);
    for (const p of [...OBJ_FIELDS, ...[...keys].map((k) => 'props.' + k)]) {
      if (JSON.stringify(getPath(a, p) ?? null) === JSON.stringify(getPath(b, p) ?? null)) continue;
      const sh = SHIFTABLE.has(p) && typeof getPath(a, p) === 'number' && typeof getPath(b, p) === 'number';
      out.push({ key: a.id + '|' + p, objId: a.id, what: 'value', path: p, shiftable: sh, label: pre + pathLabel(p), on: true });
    }
    if (a.type === 'drawing' && drawnDiffers(a.id)) out.push({ key: a.id + '|drawn', objId: a.id, what: 'drawn', label: pre + 'Drawn content', on: false });
    a.children.forEach((c, i) => {
      const bc = b.children.find((x) => x.id === c.id);
      if (bc) visit(c, bc, false);
      else out.push({ key: c.id + '|added', objId: c.id, what: 'added', parentId: a.id, index: i, label: `Added “${c.name}”` + (top ? '' : ` in ${a.name}`), on: true });
    });
    for (const bc of b.children) if (!a.children.some((x) => x.id === bc.id)) {
      out.push({ key: bc.id + '|removed', objId: bc.id, what: 'removed', parentId: a.id, label: `Removed “${bc.name}”` + (top ? '' : ` from ${a.name}`), on: true });
    }
  };
  visit(o, ref, true);
  return out;
}

/**
 * Applies the chosen changes to one frame's tree. `cur` is this frame's tree, `ref` the tree it was
 * compared with; shift adds the same difference instead of setting the same value.
 * Returns the ids of objects whose drawn content (or new drawings) should be copied.
 */
export function applyInstChanges(target: Obj, cur: Obj, ref: Obj, changes: InstChange[], shift: boolean): string[] {
  const copyLayers: string[] = [];
  for (const c of changes) {
    if (c.what === 'value') {
      const t = findObj(target, c.objId), s = findObj(cur, c.objId);
      if (!t || !s) continue;
      const v = getPath(s, c.path!);
      if (shift && c.shiftable) {
        const r = findObj(ref, c.objId);
        const tv = getPath(t, c.path!), rv = r ? getPath(r, c.path!) : undefined;
        if (typeof tv === 'number' && typeof rv === 'number' && typeof v === 'number') { setPath(t, c.path!, tv + (v - rv)); continue; }
      }
      setPath(t, c.path!, structuredClone(v));
    } else if (c.what === 'added') {
      if (findObj(target, c.objId)) continue;
      const par = findObj(target, c.parentId!), s = findObj(cur, c.objId);
      if (!par || !s) continue;
      const copy = cloneObj(s);
      walk(copy, (x) => { delete x.kf; delete x.ease; if (x.type === 'drawing') copyLayers.push(x.id); });
      par.children.splice(Math.min(c.index ?? par.children.length, par.children.length), 0, copy);
    } else if (c.what === 'removed') {
      const par = findObj(target, c.parentId!);
      if (par) par.children = par.children.filter((x) => x.id !== c.objId);
    } else if (c.what === 'drawn') {
      if (findObj(target, c.objId)) copyLayers.push(c.objId);
    }
  }
  return copyLayers;
}
