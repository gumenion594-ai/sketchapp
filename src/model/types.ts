// Core data model for Sketchapp documents.

export type ObjType = 'canvas' | 'drawing' | 'color' | 'group'
  | 'shape' | 'cutout' | 'line' | 'gradient' | 'image' | 'pattern' | 'noise' | 'text' | 'effect' | 'hatching' | 'fractal';

export type Blend =
  | 'source-over' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference'
  | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

export const BLEND_NAMES: Record<Blend, string> = {
  'source-over': 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay',
  darken: 'Darken', lighten: 'Lighten', 'color-dodge': 'Colour dodge', 'color-burn': 'Colour burn',
  'hard-light': 'Hard light', 'soft-light': 'Soft light', difference: 'Difference',
  exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Colour', luminosity: 'Luminosity',
};

export interface Obj {
  id: string;
  type: ObjType;
  name: string;
  visible: boolean;
  opacity: number; // 0..1
  blend: Blend;
  /** Reference objects are shown while working but left out of Export view and exports. */
  reference: boolean;
  /** Stays visible when its parent is hidden (the parent still clips it). */
  ignoreParentHide: boolean;
  /** Locked: cannot be drawn on, erased, filled, moved or deleted. */
  locked?: boolean;
  /** Position offset in document pixels (Move tool). */
  x: number;
  y: number;
  /** Color objects: the fill colour. */
  color?: string;
  /** Special flag for the Canvas object's automatic Background color child (can't be renamed). */
  isBackground?: boolean;
  collapsed?: boolean;
  /** Type-specific settings (points, colours, effect values...). */
  props?: Record<string, any>;
  children: Obj[];
}

export type DocType = 'canvas' | 'animation' | 'book' | 'movie';

export interface DocMeta {
  id: string;
  name: string;
  type: DocType;
  width: number;
  height: number;
  collection: string;
  trashed: boolean;
  created: number;
  updated: number;
  thumb?: Blob;
}

export interface DocData {
  id: string;
  root: Obj;
  /** Working area around the canvas, as a fraction of the canvas size on each side. */
  workMargin: number;
}

export interface Collection {
  id: string;
  name: string;
  order: number;
}

/** Things that can hold children and clip them. */
export const CONTAINER_TYPES: ObjType[] = ['canvas', 'drawing', 'group', 'color', 'shape', 'cutout', 'line', 'gradient', 'image', 'pattern', 'noise', 'text', 'hatching', 'fractal'];

export function uid(): string {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14);
}

export function makeObj(type: ObjType, name: string, extra: Partial<Obj> = {}): Obj {
  return {
    id: uid(), type, name, visible: true, opacity: 1, blend: 'source-over',
    reference: false, ignoreParentHide: false, x: 0, y: 0, children: [], ...extra,
  };
}

export function newCanvasTree(): Obj {
  const root = makeObj('canvas', 'Canvas');
  root.children.push(makeObj('color', 'Background color', { color: '#ffffff', isBackground: true }));
  root.children.push(makeObj('drawing', 'Drawing 1'));
  return root;
}

// ---- tree helpers ----

export function walk(o: Obj, fn: (o: Obj, parent: Obj | null, depth: number) => void, parent: Obj | null = null, depth = 0) {
  fn(o, parent, depth);
  for (const c of o.children) walk(c, fn, o, depth + 1);
}

export function findObj(root: Obj, id: string): Obj | null {
  let r: Obj | null = null;
  walk(root, (o) => { if (o.id === id) r = o; });
  return r;
}

export function findParent(root: Obj, id: string): Obj | null {
  let r: Obj | null = null;
  walk(root, (o, p) => { if (o.id === id) r = p; });
  return r;
}

export function cloneObj(o: Obj, newIds = false): Obj {
  const c: Obj = { ...o, props: o.props ? structuredClone(o.props) : undefined, children: o.children.map((ch) => cloneObj(ch, newIds)) };
  if (newIds) c.id = uid();
  return c;
}

export function canHaveChildren(o: Obj) {
  return CONTAINER_TYPES.includes(o.type);
}
