// Core data model for Sketchapp documents.

export type ObjType = 'canvas' | 'drawing' | 'color' | 'group'
  | 'shape' | 'cutout' | 'line' | 'gradient' | 'image' | 'pattern' | 'noise' | 'text' | 'effect' | 'hatching' | 'fractal'
  | 'material' | 'particle' | 'mesh' | 'plane' | 'dummy' | 'lighting'
  | 'scene' | 'default' | 'camera' | 'sound' | 'transition' | 'video';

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
  /** Animations: left out of every new frame (and everything inside it). */
  noCopy?: boolean;
  /** Animations: never shown in onion skin. */
  noOnion?: boolean;
  /** Animations: settings fixed on this frame (keyframes), e.g. 'x', 'opacity', 'props.c0'. */
  kf?: string[];
  /** Animations: easing from this keyframe to the next, per setting. */
  ease?: Record<string, string>;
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
  /** Folder inside the collection (none = the collection itself). */
  folder?: string;
  /** Time-lapse recording switched off for this document. */
  noLapse?: boolean;
  trashed: boolean;
  created: number;
  updated: number;
  thumb?: Blob;
}

/** One animation frame: its own object tree and the pixel tiles of its Drawings. */
export interface FrameRec {
  id: string;
  /** The person's own name for the frame or page. */
  name?: string;
  root: Obj;
  /** objId -> tile key -> stored tile id. Frames that share a tile share its id. */
  tiles?: Record<string, Record<string, string>>;
}

export interface OnionSettings {
  on: boolean;
  before: number;
  after: number;
  opacity: number;
  colorBefore: string;
  colorAfter: string;
  selectedOnly: boolean;
  outline: boolean;
}

/** A Movie scene: a link to an Animation (not a copy), clipped to frames start..end. */
export interface MovieClip {
  id: string;
  doc: string;
  start: number;
  /** Last frame used (inclusive). */
  end: number;
  /** Into the next clip: cut, fade through black or white, or crossfade, over `length` movie frames. */
  transition: { kind: 'cut' | 'fadeBlack' | 'fadeWhite' | 'crossfade'; length: number };
}

/** Extra audio placed anywhere along a Movie (seconds). */
export interface MovieAudio {
  id: string;
  aid: string;
  name: string;
  start: number;
  trimStart: number;
  trimEnd: number;
  duration: number;
  volume: number;
}

export interface MovieData { clips: MovieClip[]; audio: MovieAudio[]; ownSounds: boolean }

export interface DocData {
  id: string;
  /** Canvas documents: the tree. Animations: the first frame's tree (frames hold the rest). */
  root: Obj;
  frames?: FrameRec[];
  fps?: number;
  current?: number;
  onion?: OnionSettings;
  /** Movies: the linked Animations and extra audio. */
  movie?: MovieData;
  /** Working area around the canvas, as a fraction of the canvas size on each side. */
  workMargin: number;
}

export interface Folder { id: string; name: string; parent?: string; trashed?: boolean }

export interface Collection {
  id: string;
  name: string;
  order: number;
  folders?: Folder[];
  trashed?: boolean;
}

/** In the Trash itself, or inside a folder or collection that is. */
export function inTrash(d: DocMeta, colls: Collection[]): boolean {
  const c = colls.find((x) => x.id === d.collection);
  return d.trashed || !!c?.trashed || folderPath(c, d.folder).some((f) => f.trashed);
}

/** The folders from the collection down to `id`. */
export function folderPath(c: Collection | undefined, id?: string): Folder[] {
  const out: Folder[] = [];
  for (let f = c?.folders?.find((x) => x.id === id); f && !out.includes(f); f = c!.folders!.find((x) => x.id === f!.parent)) out.unshift(f);
  return out;
}

/** Things that can hold children and clip them. */
export const CONTAINER_TYPES: ObjType[] = ['canvas', 'scene', 'default', 'drawing', 'group', 'color', 'shape', 'cutout', 'line', 'gradient', 'image', 'pattern', 'noise', 'text', 'hatching', 'fractal', 'mesh', 'plane', 'dummy', 'lighting', 'particle'];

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

/** A new Animation's first frame: a Default called Background (white) above Scene 1. */
export function newAnimationTree(): Obj {
  const root = makeObj('canvas', 'Canvas');
  const bg = makeObj('default', 'Background');
  bg.children.push(makeObj('color', 'Background color', { color: '#ffffff', isBackground: true }));
  const scene = makeObj('scene', 'Scene 1');
  scene.children.push(makeObj('drawing', 'Drawing 1'));
  root.children.push(bg, scene);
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
