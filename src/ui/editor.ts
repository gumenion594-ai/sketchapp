// The canvas editor: top bar, tools column, the drawing stage and the Objects panel.

import {
  Obj, ObjType, DocMeta, DocData, BLEND_NAMES, Blend, makeObj, findObj, findParent, cloneObj, walk, canHaveChildren,
  FrameRec, OnionSettings, uid, newCanvasTree,
} from '../model/types';
import { parseCurve, curveKind } from '../model/anim';
import { editCurve } from './curveEditor';
import { searchImages, Credit } from './imageSearch';
import { copyForNewFrame, changedPaths, interpolateAround, byId, sceneOf, EASINGS, instanceChanges, applyInstChanges, InstChange } from '../model/anim';
import { FrameBox } from './frames';
import { sceneTransitionAt, composeAnimFrame } from '../engine/animFrames';
import { SoundEditor } from './soundEditor';
import { AudioBank, audioContext, soundClips, scheduleClips, renderMix, wavBlob, defaultSoundProps, Clip, SoundProps } from '../engine/audio';
import { TRANSITIONS } from '../engine/transitions';
import { TileLayer, TILE, snapshotBefore, snapshotAfter, tileFromSnapshot, tileIsEmpty, parseKey, tightBounds as layerBounds, layerPicture, drawInto, transformLayer, makeTile, TileCanvas, tileId, setTileId, markShared } from '../engine/tiles';
import { gridPath, GridCells } from '../engine/grid';
import { PIXEL_PEN, Stroke, PenSettings, BrushDef, BUILTIN_BRUSHES, ERASER, Pt, onTipLoaded, preloadTips } from '../engine/brushes';
import { brushEditor, allBrushes } from './brushEditor';
import { floodMask, paintMask, FillPaint } from '../engine/fill';
import { FONTS, userFonts, importFont, onFontLoaded } from '../engine/fonts';
import { exportProject } from '../store/project';
import { TimeLapse } from './timelapse';
import { saveFile, pickFiles } from './files';
import { findAreas, traceMask, toOutline, FoundArea } from '../engine/trace';
import { extractLines, LINE_DEFAULTS } from '../engine/lines';
import { gradientEditor } from './gradientEditor';
import { MATERIALS, applyMaterial } from '../engine/material';
import { SKINS, isSkin } from '../engine/skins';
import { PARTICLES, frameClock } from '../engine/particles';
import { is3D, get3D, load3D, on3DReady, ready3D, surfaceSize, walkFlat, JOINTS, POSES } from '../engine/bridge3d';
import type { View3D } from './view3d';
import { drawLook, gradientStops, midColors, getImage, applyEffect, effectReach, outlinePath, outlineLoops, objMatrix, FILL_TYPES, simplifyStroke, textBounds, EFFECTS, PATH_TYPES, setImageLoadedCallback } from '../engine/objects';
import { splitVideo, setVideoReadyCallback, videoBlobs, setVideoBlob } from '../engine/video';
import { eraseId, Renderer, RenderEnv, workRect, renderExport, renderExportArea, sampleColor, renderFrame, cameraRect, findCamera, surfacePicture } from '../engine/render';
import { History } from '../engine/history';
import { store, TileRecord } from '../store/db';
import { h, toast, popover, prompt, dialog, menuList } from './dom';
import { icon, icons, typeIcon } from './icons';
import { colorMenu, pushRecent, hexToRgb, rgbToHex, hsl } from './colorMenu';
import { slider, toggle } from './controls';

type HandleKind = 'symCenter' | 'symAngle' | 'vp' | 'pt' | 'g0' | 'g1' | 'gm' | 'hc' | 'xf' | 'sphere';
/** Transform handles, by index: corners, sides, turn. */
const XF = ['tl', 'tr', 'br', 'bl', 't', 'r', 'b', 'l', 'rot'] as const;
/** Objects with a small picture in the list (Drawings and Colors have their own). */
const LOOKS: ObjType[] = ['shape', 'cutout', 'line', 'text', 'image', 'gradient', 'pattern', 'noise', 'hatching', 'fractal', 'mesh', 'plane', 'dummy', 'material', 'effect'];
/** What the eraser works on besides Drawings (with an erase mask). */
const ERASABLE: ObjType[] = ['text', 'image', 'shape', 'cutout', 'line', 'color', 'gradient', 'pattern', 'noise', 'hatching', 'fractal', 'effect', 'material', 'particle'];
const poseProps = (k: string) => Object.fromEntries(JOINTS.map(([j]) => ['j_' + j, [...(POSES[k].j[j] ?? [0, 0, 0])]]));
const pc = (v: number) => Math.round(v * 100) + '%';
/** Pixels copied with the lasso; can be pasted in any document. */
let clipboard: { canvas: OffscreenCanvas; x: number; y: number } | null = null;
type Tool = 'pen' | 'eraser' | 'picker' | 'move' | 'lasso' | 'shape' | 'fill';
type ShapeKind = 'circle' | 'ellipse' | 'square' | 'line' | 'points';

interface Settings {
  tool: Tool;
  /** Id of the current brush (built-in or custom). */
  pen: string;
  /** Size, opacity and smoothing per brush id. */
  pens: Record<string, PenSettings>;
  eraser: PenSettings;
  color: string;
  shape: ShapeKind;
  pointsSmooth: number; // 0..1, how smooth draw-by-points curves are
  straighten: { on: boolean; snapAngle: boolean; leaveCurves: boolean; taper: boolean };
  /** Clean curves: amount 0..1. */
  clean: { on: boolean; amount: number; keepCorners: boolean };
  fill: { mode: 'color' | 'gradient'; color2: string; /** Colours in the middle, or shades of one colour (see gradientStops). */ grad?: Record<string, any>; tolerance: number; grow: number; gap: number; asShape: boolean };
  eraserKind: 'hard' | 'soft' | 'pressure' | 'pixel';
  /** Pixel pen: kind of pixels, pen width in pixels, whether the grid shows, and the eraser used before it. */
  pixel: { hex: boolean; wide: number; grid: boolean; eraser?: Settings['eraserKind'] };
  symmetry: { mode: 'off' | 'line' | 'radial'; angle: number; count: number };
  perspective: { mode: 0 | 1 | 2 | 3 | 'free' | 'sphere' };
  /** Shadow and light pen tint, per brush id. */
  tints: Record<string, { on: boolean; amount: number }>;
}

/** Largest pixel of the Pixel pen, and how big a pixel must be on the screen for the grid to show. */
const PIXEL_MAX = 128, GRID_MIN = 4;

/** The working area reaches 70% of the canvas size past each edge. Fixed. */
const WORK_MARGIN = 0.7;

type Area = { x0: number; y0: number; x1: number; y1: number };
/** Memory for frames kept during playback. */
const PLAY_CACHE_BYTES = 200e6;

const SETTINGS_KEY = 'sketchapp.toolSettings';
const PERF: Record<string, unknown> | null = typeof localStorage !== 'undefined' && localStorage.getItem('sketchapp.perf')
  ? ((window as unknown as Record<string, unknown>).__sketchPerf = { times: [] as number[] }) as Record<string, unknown> : null;

function loadSettings(): Settings {
  const pens: Record<string, PenSettings> = Object.fromEntries(BUILTIN_BRUSHES.map((b) => [b.id, { ...b.defaults }]));
  const def: Settings = {
    tool: 'pen', pen: 'pen', pens, eraser: { ...ERASER.defaults }, color: '#1d1d1f',
    shape: 'circle', pointsSmooth: 0.5,
    straighten: { on: false, snapAngle: true, leaveCurves: false, taper: false },
    clean: { on: false, amount: 0.4, keepCorners: true },
    fill: { mode: 'color', color2: '#ffffff', tolerance: 24, grow: 1, gap: 8, asShape: true },
    eraserKind: 'pressure',
    pixel: { hex: false, wide: 1, grid: true },
    symmetry: { mode: 'off', angle: 90, count: 6 },
    perspective: { mode: 0 },
    tints: {},
  };
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (s) return {
      ...def, ...s, pens: { ...pens, ...(s.pens || {}) },
      straighten: { ...def.straighten, ...(s.straighten || {}) }, clean: { ...def.clean, ...(s.clean || {}) }, fill: { ...def.fill, ...(s.fill || {}) },
      symmetry: { ...def.symmetry, ...(s.symmetry || {}) }, perspective: { ...def.perspective, ...(s.perspective || {}) },
      tints: { ...(s.tints || {}) }, pixel: { ...def.pixel, ...(s.pixel || {}) },
      tool: ['move', 'lasso', 'picker'].includes(s.tool) ? 'pen' : (s.tool || 'pen'),
    };
  } catch { /* ignore */ }
  return def;
}

/** The erasers: hard keeps one size, soft fades out, pressure gets bigger and stronger as you press. */
const ERASERS: Record<Settings['eraserKind'], Partial<BrushDef>> = {
  hard: { hardness: 0.98, sizePressure: 0, opacityPressure: 0 },
  soft: { hardness: 0.1, spacing: 0.06, sizePressure: 0, opacityPressure: 0.6 },
  pressure: {},
  pixel: { sizePressure: 0, opacityPressure: 0 },
};

/** A row of buttons where one is on. */
function seg(opts: [string, string][], value: string, on: (v: string) => void): HTMLElement {
  const el = h('div', { class: 'seg' }, ...opts.map(([v, label]) => h('button', { class: 'seg-btn' + (v === value ? ' active' : ''), onclick: (e: Event) => {
    el.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    (e.currentTarget as HTMLElement).classList.add('active');
    on(v);
  } }, label)));
  return el;
}

function boxOf(pts: { x: number; y: number }[]): Area {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return { x0, y0, x1, y1 };
}

interface TouchInfo { id: number; x: number; y: number; sx: number; sy: number }

/** One frame while the document is open: its tree and the pixels of its Drawings. */
export interface LiveFrame { id: string; name?: string; root: Obj; layers: Map<string, TileLayer>; tiles?: FrameRec['tiles'] }

export const DEFAULT_ONION: OnionSettings = {
  on: true, before: 1, after: 1, opacity: 0.35, colorBefore: '#ff3b3b', colorAfter: '#2bd66a', selectedOnly: false, outline: false,
};

export class Editor {
  root: Obj;
  /** Animations: every frame, the current one, playback speed and onion skin. */
  readonly anim: boolean;
  frames: LiveFrame[] = [];
  cur = 0;
  fps = 12;
  onion: OnionSettings = { ...DEFAULT_ONION };
  /** Scene shown in the frame strip and in playback (Scene object id), or null for all. */
  sceneFilter: string | null = null;
  /** Book: pages use the same machinery as frames. */
  book = false;
  /** Animation or Book: the document has frames/pages. */
  paged = false;
  playing: { timer: number; list: number[]; pos: number; startPos: number; t0: number; nodes: AudioScheduledSourceNode[] } | null = null;
  /** Imported sound files of this Animation. */
  bank = new AudioBank();
  private savedAudio = new Set<string>();
  private savedVideo = new Set<string>();
  soundEditor: SoundEditor | null = null;
  private exportRenderer = new Renderer();
  /** Bumped whenever the picture may have changed (onion skin cache). */
  private treeVersion = 0;
  private dirtyCanvases = new Set<TileCanvas>();
  private rawPush!: History['push'];
  frameBox: FrameBox | null = null;
  layers = new Map<string, TileLayer>();
  selectedId: string;
  settings = loadSettings();
  history: History;
  view = new DOMMatrix();
  exportView = false;
  /** Object view: only this object is shown, big on the screen. Drawing still works. */
  objectViewId: string | null = null;
  private ovLabel!: HTMLElement;
  solo: Set<string> | null = null;

  el!: HTMLElement;
  private stage!: HTMLCanvasElement;
  private stageWrap!: HTMLElement;
  private panelList!: HTMLElement;
  private paramBox!: HTMLElement;
  private zoomLabel!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private toolBtns: Record<string, HTMLElement> = {};
  private colorBtn!: HTMLElement;
  private renderer = new Renderer();
  private raf = 0;
  private dirtyTiles = new Set<string>(); // objId|tx,ty
  private docDirty = false;
  private saveTimer = 0;
  private saving: Promise<void> | null = null;
  private thumbs = new Map<string, string>();
  private thumbTimer = 0;
  private resizeObs!: ResizeObserver;

  // input state
  private stroke: { objId: string; stroke: Stroke; pointerId: number; before: Map<string, TileCanvas | null> } | null = null;
  private moveDrag: { pointerId: number; start: DOMPoint; host?: Obj; objs: { o: Obj; x: number; y: number }[]; moved: boolean; before: Obj } | null = null;
  private pan: { pointerId: number; x: number; y: number; view0: DOMMatrix } | null = null;
  private touches = new Map<number, TouchInfo>();
  private gesture: { t0: number; max: number; moved: boolean; view0: DOMMatrix; a: TouchInfo; b: TouchInfo; active: boolean } | null = null;
  private spaceDown = false;

  constructor(public meta: DocMeta, data: DocData, private onExit: () => void) {
    this.anim = meta.type === 'animation';
    this.book = meta.type === 'book';
    this.paged = this.anim || this.book;
    this.root = data.root;
    if (this.paged) {
      const recs = data.frames?.length ? data.frames : [{ id: uid(), root: data.root }];
      this.frames = recs.map((f) => ({ id: f.id, name: f.name, root: f.root, layers: new Map(), tiles: f.tiles }));
      this.cur = Math.max(0, Math.min(this.frames.length - 1, data.current ?? 0));
      this.fps = data.fps ?? 12;
      this.onion = { ...DEFAULT_ONION, ...(data.onion ?? {}) };
      for (const f of this.frames) {
        walk(f.root, (o) => { if (o.type === 'drawing') f.layers.set(o.id, new TileLayer()); });
        for (const k of Object.keys(f.tiles ?? {})) if (k.endsWith('~e')) f.layers.set(k, new TileLayer());
      }
      this.root = this.frames[this.cur].root;
      this.layers = this.frames[this.cur].layers;
    }
    this.margin = WORK_MARGIN;
    void data.workMargin;
    this.symCenter = { x: this.meta.width / 2, y: this.meta.height / 2 };
    const W = this.meta.width, H = this.meta.height;
    this.vps = [{ x: W * 0.5, y: H * 0.4 }, { x: -W * 0.25, y: H * 0.4 }, { x: W * 1.25, y: H * 0.4 }, { x: W * 0.5, y: H * 2.2 }];
    this.sphere = { x: W / 2, y: H / 2, r: Math.min(W, H) * 0.48 };
    const firstDrawing = this.allObjs().find((o) => o.type === 'drawing');
    this.selectedId = firstDrawing?.id ?? this.root.id;
    walk(this.root, (o) => { if (o.type === 'drawing' && !this.layers.has(o.id)) this.layers.set(o.id, new TileLayer()); });
    this.history = new History(100, () => this.updateUndoButtons());
    this.rawPush = this.history.push.bind(this.history);
    if (this.paged) {
      // every undo step happens on the frame it was made on: undo jumps back to that frame first
      this.history.push = (st) => {
        const fid = this.frames[this.cur].id;
        this.rawPush({ label: st.label, undo: () => { this.goFrameId(fid); st.undo(); }, redo: () => { this.goFrameId(fid); st.redo(); } });
      };
    }
    preloadTips(allBrushes());
    this.offFont = onFontLoaded(() => {
      if (!this.el) return; this.playCache.clear(); this.lookSig.clear(); this.renderPanel(); this.requestRender(); });
    this.lapse = new TimeLapse(meta.id, () => {
      if (this.stroke || this.xform || this.moveDrag || this.handleDrag || this.floating || this.playing) return null;
      return renderExport(this.root, this.envNoStroke(), Math.min(1, 800 / Math.max(this.meta.width, this.meta.height)));
    }, !meta.noLapse);
    this.off3D = on3DReady(() => { this.boundsMemo = null; this.lookSig.clear(); if (this.el) { this.renderPanel(); this.requestRender(); this.frameBox?.refresh(); } });
    setImageLoadedCallback(() => this.requestRender());
    setVideoReadyCallback(() => this.requestRender());
    this.stopTips = onTipLoaded(() => { this.requestRender(); this.refreshTools?.(); });
  }
  private stopTips: () => void;

  margin: number;
  symCenter: { x: number; y: number };
  /** Perspective vanishing points (doc coords): [0] for 1-point, [1],[2] for 2-point, + [3] for 3-point. */
  vps: { x: number; y: number }[];
  /** Spherical (fisheye) guides. */
  private sphere = { x: 0, y: 0, r: 100 };
  private shapeBtn!: HTMLElement;
  private fillBtn!: HTMLElement;
  private symBtn!: HTMLElement;
  private perBtn!: HTMLElement;
  private shapeDraft: { start: DOMPoint } | null = null;
  private pointsDraft: { objId: string; stroke: Stroke; before: Map<string, TileCanvas | null>; pts: { x: number; y: number }[]; lastTap: number } | null = null;
  private fillDrag: { pointerId: number; start: DOMPoint; cur: DOMPoint } | null = null;
  private lassoPath: { pointerId: number; pts: { x: number; y: number }[] } | null = null;
  private floating: {
    objId: string; canvas: OffscreenCanvas; x: number; y: number;
    /** Where the selection is now, from where it was lifted (the Drawing's coordinates). */
    t: DOMMatrix;
    poly: { x: number; y: number }[]; before: Map<string, TileCanvas | null>; dup?: boolean; label?: string;
  } | null = null;
  private handleDrag: { pointerId: number; kind: HandleKind; index: number; before?: Obj } | null = null;
  /** A Shape, Cutout or Line waiting for its outline to be drawn with the next stroke. */
  private outlineFor: string | null = null;
  private lassoBar!: HTMLElement;
  private lapse: TimeLapse;
  private offFont: () => void;
  private xfNote!: HTMLElement;

  // ---------- loading ----------
  async loadTiles(records: TileRecord[]) {
    if (this.paged) {
      // tiles are stored once by id; frames that share a tile point at the same id
      const byTid = new Map<string, TileCanvas>();
      await Promise.all(records.map(async (r) => {
        if (r.key.startsWith('video:')) {
          // pictures of imported videos: video:<id>:<n>
          const [, vid, n] = r.key.split(':');
          setVideoBlob(vid, +n, r.blob);
          this.savedVideo.add(vid);
          return;
        }
        if (r.key.startsWith('audio:')) {
          // imported sound files
          const aid = r.key.slice(6);
          this.savedAudio.add(aid);
          try { await this.bank.add(aid, r.blob); } catch (err) { console.warn('sound not readable', err); }
          return;
        }
        const bmp = await createImageBitmap(r.blob);
        const t = makeTile();
        t.getContext('2d')!.drawImage(bmp, 0, 0);
        bmp.close();
        setTileId(t, r.key);
        byTid.set(r.key, t);
      }));
      const uses = new Map<string, number>();
      for (const f of this.frames) for (const m of Object.values(f.tiles ?? {})) for (const tid of Object.values(m)) uses.set(tid, (uses.get(tid) ?? 0) + 1);
      for (const f of this.frames) {
        for (const [objId, m] of Object.entries(f.tiles ?? {})) {
          const layer = f.layers.get(objId);
          if (!layer) continue;
          for (const [k, tid] of Object.entries(m)) {
            const t = byTid.get(tid);
            if (!t) continue;
            if ((uses.get(tid) ?? 0) > 1) markShared(t);
            layer.tiles.set(k, t);
          }
        }
        delete f.tiles;
      }
      return;
    }
    await Promise.all(records.map(async (r) => {
      if (r.obj.endsWith('~e') && !this.layers.has(r.obj)) this.layers.set(r.obj, new TileLayer());
      const layer = this.layers.get(r.obj);
      if (!layer) return;
      const bmp = await createImageBitmap(r.blob);
      const t = makeTile();
      t.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      layer.tiles.set(r.key, t);
    }));
  }

  // ---------- helpers ----------
  allObjs(): Obj[] { const a: Obj[] = []; walk(this.root, (o) => a.push(o)); return a; }
  get selected(): Obj { return findObj(this.root, this.selectedId) ?? this.root; }

  env(): RenderEnv {
    return {
      layers: this.layers, docW: this.meta.width, docH: this.meta.height,
      margin: Math.round(this.meta.width * this.margin), marginY: Math.round(this.meta.height * this.margin),
      exporting: this.exportView, clipToCanvas: this.exportView,
      stroke: this.stroke ? { objId: this.stroke.objId, stroke: this.stroke.stroke }
        : this.pointsDraft ? { objId: this.pointsDraft.objId, stroke: this.pointsDraft.stroke } : null,
      floating: this.floating ? { objId: this.floating.objId, canvas: this.floating.canvas, m: this.floating.t.translate(this.floating.x, this.floating.y) } : null,
      live: this.xform?.target === 'obj' ? { ids: this.xform.ids, m: this.xform.m } : null,
      videoAt: (o) => this.videoIndex(o, this.shownFrame()),
      editing: this.exportView || this.playing ? undefined : this.selectedId,
    };
  }

  /** How many animation frames a Video lasts at the current speed. */
  videoLength(o: Obj): number {
    const p = o.props ?? {};
    return Math.max(1, Math.floor((p.duration as number ?? 0) * this.fps + 1e-6));
  }

  /**
   * Which picture of a Video frame i shows (-1 = none): the frame it starts on shows the start of the film,
   * later frames show it running in real time. With a lower Video fps a picture is held for several frames.
   */
  videoIndex(o: Obj, i: number): number {
    const p = o.props ?? {};
    let s = this.frames.findIndex((f) => f.id === p.start);
    if (s < 0) s = this.frames.findIndex((f, k) => findObj(k === this.cur ? this.root : f.root, o.id));
    const n = i - s;
    if (s < 0 || n < 0 || n >= this.videoLength(o)) return -1;
    let t = n / this.fps;
    const vf = p.vfps as number | undefined;
    if (vf && vf < this.fps) t = Math.floor(t * vf + 1e-6) / vf;
    return Math.min((p.pictures as number) - 1, Math.floor(t * (p.splitFps as number) + 1e-6));
  }

  /** A new frame at index i doesn't keep Videos that have ended by then. */
  private dropEndedVideos(root: Obj, i: number) {
    walk(root, (o) => {
      o.children = o.children.filter((c) => {
        if (c.type !== 'video') return true;
        const s = this.frames.findIndex((f) => f.id === c.props?.start);
        return s < 0 || i - s < this.videoLength(c);
      });
    });
  }


  private envNoStrokeFull(): RenderEnv { return { ...this.envNoStroke(), exporting: false, clipToCanvas: false }; }
  private envNoStroke() {
    const e = this.env();
    return { layers: e.layers, docW: e.docW, docH: e.docH, margin: e.margin, marginY: e.marginY };
  }

  layerFor(o: Obj): TileLayer {
    let l = this.layers.get(o.id);
    if (!l) { l = new TileLayer(); this.layers.set(o.id, l); }
    return l;
  }

  private saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
  }

  /** Records a change to the object tree as one undo step. */
  change(label: string, fn: () => void, opts: { coalesceKey?: string } = {}) {
    const before = cloneObj(this.root);
    const selBefore = this.selectedId;
    fn();
    void opts;
    this.commitTree(label, before, selBefore);
  }

  /** Records the tree as it is now against `before` as one undo step (with keyframes in Animations). */
  private commitTree(label: string, before: Obj, selBefore: string) {
    if (this.anim) {
      const bad = this.animStructureError();
      if (bad) {
        this.root = cloneObj(before);
        this.selectedId = selBefore;
        toast(bad);
        this.afterTreeChange();
        return;
      }
    }
    if (this.anim) {
      // the Camera stays inside the real canvas (the red outline)
      const cam = findCamera(this.root);
      if (cam) {
        const W = this.meta.width, H = this.meta.height;
        const w = Math.min(W, Math.max(8, cam.props?.w ?? W)), hh = w * H / W;
        cam.props = { ...(cam.props ?? {}), w };
        cam.x = Math.round(Math.max(-(W - w) / 2, Math.min((W - w) / 2, cam.x)));
        cam.y = Math.round(Math.max(-(H - hh) / 2, Math.min((H - hh) / 2, cam.y)));
      }
    }
    const kf0 = this.anim ? this.keyframeSync(before) : null;
    const ssx = this.anim ? this.sceneSync(before) : null;
    const kfx = kf0 || ssx ? { undo: () => { ssx?.undo(); kf0?.undo(); }, redo: () => { kf0?.redo(); ssx?.redo(); } } : null;
    const after = cloneObj(this.root);
    const selAfter = this.selectedId;
    if (!kfx && JSON.stringify(before) === JSON.stringify(after) && selBefore === selAfter) return;
    this.history.push({
      label,
      undo: () => { this.root = cloneObj(before); this.selectedId = selBefore; kfx?.undo(); this.afterTreeChange(); },
      redo: () => { this.root = cloneObj(after); this.selectedId = selAfter; kfx?.redo(); this.afterTreeChange(); },
    });
    this.afterTreeChange();
  }

  // ---------- animation: frames ----------

  /** In an Animation the Canvas holds only Defaults and one Scene; a Camera sits in one of them. */
  private animStructureError(): string | null {
    const kids = this.root.children;
    if (kids.some((c) => c.type !== 'scene' && c.type !== 'default')) return 'In an Animation the Canvas holds only Defaults and the Scene. Put it inside one of them.';
    if (kids.filter((c) => c.type === 'scene').length !== 1) return 'Each frame has exactly one Scene';
    let bad: string | null = null, cams = 0, trs = 0;
    walk(this.root, (o, par) => {
      if (o.type === 'scene' || o.type === 'default') { if (par !== this.root) bad = 'Scenes and Defaults stay right under the Canvas'; }
      if (o.type === 'sound' && (!par || (par.type !== 'scene' && par.type !== 'default'))) bad = 'A Sound can only be inside the Scene or a Default';
      if (o.type === 'video' && (!par || (par.type !== 'scene' && par.type !== 'default'))) bad = 'A Video can only be inside the Scene or a Default';
      if (o.type === 'transition') { trs++; if (par?.type !== 'scene') bad = 'A Transition goes right inside the Scene'; }
      if (o.type === 'camera') { cams++; if (!par || (par.type !== 'scene' && par.type !== 'default')) bad = 'The Camera can only be inside the Scene or a Default'; }
    });
    if (cams > 1) return 'One Camera per frame';
    if (trs > 1) return 'One Transition per scene';
    return bad;
  }

  /**
   * A Sound's settings are the same on every frame it is in, and a Scene's Transition is the same on
   * every frame of that scene. Returns how to undo/redo the other frames.
   */
  private sceneSync(before: Obj) {
    const bmap = byId(before);
    const sounds: Obj[] = [];
    walk(this.root, (o) => {
      if (o.type !== 'sound' && o.type !== 'video') return;
      const b = bmap.get(o.id);
      const look = (x: Obj) => JSON.stringify([x.props, x.name, x.visible, x.type === 'video' ? [x.opacity, x.blend, x.x, x.y, x.locked] : 0]);
      if (b && look(b) !== look(o)) sounds.push(o);
    });
    const sc = sceneOf(this.root), sb = sceneOf(before);
    const tr = sc?.children.find((c) => c.type === 'transition') ?? null;
    const tb = sb?.id === sc?.id ? sb?.children.find((c) => c.type === 'transition') ?? null : tr;
    const trChanged = JSON.stringify(tr) !== JSON.stringify(tb);
    if (!sounds.length && !trChanged) return null;
    const touched: number[] = [], bef: Obj[] = [];
    this.frames.forEach((f, i) => {
      if (i === this.cur) return;
      const snap = cloneObj(f.root);
      let hit = false;
      for (const so of sounds) {
        const o = findObj(f.root, so.id);
        if (o) {
          o.props = structuredClone(so.props); o.name = so.name; o.visible = so.visible; hit = true;
          // a Video is one film: every instance looks the same and sits in the same place
          if (so.type === 'video') { o.opacity = so.opacity; o.blend = so.blend; o.x = so.x; o.y = so.y; o.locked = so.locked; }
        }
      }
      const fsc = sceneOf(f.root);
      if (trChanged && fsc && fsc.id === sc?.id) {
        fsc.children = fsc.children.filter((c) => c.type !== 'transition');
        if (tr) fsc.children.push(cloneObj(tr));
        hit = true;
      }
      if (hit) { touched.push(i); bef.push(snap); }
    });
    if (!touched.length) return null;
    const ids = touched.map((i) => this.frames[i].id);
    const aft = touched.map((i) => cloneObj(this.frames[i].root));
    this.frameBox?.invalidate(ids);
    const apply = (roots: Obj[]) => {
      ids.forEach((fid, k) => { const f = this.frames.find((x) => x.id === fid); if (f && f !== this.frames[this.cur]) f.root = cloneObj(roots[k]); });
      this.frameBox?.invalidate(ids);
    };
    return { undo: () => apply(bef), redo: () => apply(aft) };
  }

  /**
   * Keyframes: settings changed on this frame become keyframes here, and the frames between this
   * keyframe and its neighbours are recalculated. Returns how to undo/redo the other frames.
   */
  private keyframeSync(before: Obj) {
    const bmap = byId(before);
    const edits: [string, string[]][] = [];
    walk(this.root, (o) => {
      const b = bmap.get(o.id);
      if (!b || o.type === 'canvas' || o.type === 'scene' || o.type === 'default' || o.type === 'sound' || o.type === 'transition' || o.type === 'video') return;
      const paths = changedPaths(b, o);
      if (!paths.length) return;
      o.kf = [...new Set([...(o.kf ?? []), ...paths])];
      edits.push([o.id, paths]);
    });
    if (!edits.length) return null;
    this.frames[this.cur].root = this.root;
    const snap = this.frames.map((f, i) => (i === this.cur ? null : cloneObj(f.root)));
    const changed = new Set<number>();
    for (const [id, paths] of edits) for (const p of paths) interpolateAround(this.frames, id, p, this.cur).forEach((i) => changed.add(i));
    changed.delete(this.cur);
    if (!changed.size) return null;
    const ids = [...changed].map((i) => this.frames[i].id);
    const bef = [...changed].map((i) => snap[i]!);
    const aft = [...changed].map((i) => cloneObj(this.frames[i].root));
    this.frameBox?.invalidate(ids);
    const apply = (roots: Obj[]) => {
      ids.forEach((fid, k) => { const f = this.frames.find((x) => x.id === fid); if (f && f !== this.frames[this.cur]) f.root = cloneObj(roots[k]); });
      this.frameBox?.invalidate(ids);
    };
    return { undo: () => apply(bef), redo: () => apply(aft) };
  }

  /** Remembers which tiles of the current frame changed, before leaving it. */
  private flushDirty() {
    for (const d of this.dirtyTiles) {
      const [objId, key] = d.split('|');
      const t = this.layers.get(objId)?.tiles.get(key);
      if (t) this.dirtyCanvases.add(t);
    }
    if (this.paged) this.dirtyTiles.clear();
  }

  goFrameId(fid: string) {
    const i = this.frames.findIndex((f) => f.id === fid);
    if (i >= 0) this.goFrame(i);
  }

  goFrame(i: number) {
    if (!this.paged) return;
    i = Math.max(0, Math.min(this.frames.length - 1, i));
    if (i === this.cur && this.frames[i].root === this.root) return;
    if (this.stroke) this.endStroke(true);
    this.finishPoints();
    this.dropFloating();
    this.outlineFor = null;
    this.flushDirty();
    if (this.frames[this.cur]) this.frames[this.cur].root = this.root;
    this.cur = i;
    this.root = this.frames[i].root;
    this.layers = this.frames[i].layers;
    walk(this.root, (o) => { if (o.type === 'drawing') { this.layerFor(o); this.scheduleThumb(o.id); } });
    if (!findObj(this.root, this.selectedId)) this.selectedId = (sceneOf(this.root) ?? this.root).id;
    if (this.objectViewId && !findObj(this.root, this.objectViewId)) this.setObjectView(null);
    this.treeVersion++;
    this.renderPanel();
    this.requestRender();
    this.frameBox?.refresh();
  }

  /** Frame indices shown in the strip and played (one scene or all). */
  visibleFrames(): number[] {
    const out: number[] = [];
    this.frames.forEach((f, i) => { if (!this.sceneFilter || sceneOf(f.root)?.id === this.sceneFilter) out.push(i); });
    return out.length ? out : this.frames.map((_, i) => i);
  }

  private syncCur() { if (this.paged) this.frames[this.cur].root = this.root; }

  private insertFrame(f: LiveFrame, at: number, label: string) {
    const from = this.frames[this.cur].id;
    const doIt = () => { this.frames.splice(at, 0, f); this.cur = this.frames.indexOf(this.frames.find((x) => x.id === from)!); this.goFrame(at); this.markDirty(); };
    const undo = () => { this.syncCur(); const i = this.frames.indexOf(f); if (i < 0) return; this.flushDirty(); this.frames.splice(i, 1); this.cur = -1; this.goFrame(Math.max(0, this.frames.findIndex((x) => x.id === from))); this.markDirty(); };
    this.syncCur();
    doIt();
    this.rawPush({ label, undo, redo: () => { this.syncCur(); doIt(); } });
  }

  /** New frame: a copy of the last frame, added at the end. */
  addFrame() {
    if (this.playing) this.stopPlay();
    this.syncCur();
    const last = this.frames[this.frames.length - 1];
    const root = copyForNewFrame(last.root, null);
    this.dropEndedVideos(root, this.frames.length);
    this.insertFrame(this.frameFrom(root, last), this.frames.length, 'New frame');
  }

  /** Replaces this frame with a copy of everything on the frame before it (its drawings too). One undo step. */
  copyPrevFrame() {
    if (this.playing) this.stopPlay();
    const i = this.cur;
    if (i <= 0) { toast('This is the first frame: there is no frame before it'); return; }
    this.syncCur();
    const f = this.frames[i], prev = this.frames[i - 1];
    if (sceneOf(prev.root)?.id !== sceneOf(f.root)?.id) { toast('The frame before is in another scene'); return; }
    const oldRoot = f.root, oldLayers = f.layers;
    const root = copyForNewFrame(prev.root, null);
    // sounds and videos on this frame stay on it
    walk(oldRoot, (o) => {
      o.children.forEach((c, k) => {
        if ((c.type !== 'sound' && c.type !== 'video') || findObj(root, c.id)) return;
        const host = findObj(root, o.id) ?? sceneOf(root)!;
        if (c.type === 'video' && k === 0) host.children.unshift(cloneObj(c)); else host.children.push(cloneObj(c));
      });
    });
    this.dropEndedVideos(root, i);
    const layers = this.frameFrom(root, prev).layers;
    const apply = (r: Obj, l: Map<string, TileLayer>) => {
      this.flushDirty();
      f.root = r; f.layers = l;
      this.cur = -1; this.goFrame(i);
      this.frameBox?.invalidate([f.id]);
      this.markDirty();
    };
    apply(root, layers);
    this.rawPush({ label: 'Copy previous frame', undo: () => apply(oldRoot, oldLayers), redo: () => apply(root, layers) });
  }

  /** A copy of this frame or page right after it. */
  duplicateFrame() {
    if (this.playing) this.stopPlay();
    this.syncCur();
    const f = this.frames[this.cur];
    if (!this.book) { this.insertFrame(this.frameFrom(copyForNewFrame(f.root, null), f), this.cur + 1, 'Duplicate frame'); return; }
    // pages stand on their own, so the copy gets its own objects
    const root = cloneObj(f.root), layers = new Map<string, TileLayer>();
    walk(root, (o) => {
      const was = o.id;
      o.id = uid();
      for (const [a, b] of [[was, o.id], [eraseId(was), eraseId(o.id)]]) { const l = f.layers.get(a); if (l) layers.set(b, l.share()); }
    });
    this.insertFrame({ id: uid(), name: f.name && f.name + ' copy', root, layers }, this.cur + 1, 'Duplicate page');
  }

  async renameFrame() {
    const f = this.frames[this.cur], n = await prompt(this.book ? 'Page name' : 'Frame name', f.name ?? '', 'Rename', true);
    if (n === null || n === (f.name ?? '')) return;
    const was = f.name, set = (v?: string) => { f.name = v; this.markDirty(); this.frameBox?.refresh(); };
    set(n || undefined);
    this.rawPush({ label: 'Rename', undo: () => set(was), redo: () => set(n || undefined) });
  }

  /** Books: a new blank page right after this one (it does not copy the page). */
  addPage() {
    this.syncCur();
    const root = newCanvasTree();
    const layers = new Map<string, TileLayer>();
    walk(root, (o) => { if (o.type === 'drawing') layers.set(o.id, new TileLayer()); });
    this.insertFrame({ id: uid(), root, layers }, this.cur + 1, 'Add page');
    const d = root.children.find((c) => c.type === 'drawing');
    if (d) { this.selectedId = d.id; this.renderPanel(); }
  }

  /** New scene: a fresh frame with the same Defaults and an empty Scene. */
  addScene() {
    if (this.playing) this.stopPlay();
    this.syncCur();
    const last = this.frames[this.frames.length - 1];
    const names = new Set(this.frames.map((f) => sceneOf(f.root)?.name));
    let n = 1;
    while (names.has('Scene ' + n)) n++;
    const scene = makeObj('scene', 'Scene ' + n);
    scene.children.push(makeObj('drawing', 'Drawing 1'));
    const root = copyForNewFrame(last.root, scene);
    this.insertFrame(this.frameFrom(root, last), this.frames.length, 'New scene');
    this.selectedId = scene.children[0].id;
    this.renderPanel();
    toast(`${scene.name} started`);
  }

  /** A frame for `root`, sharing the pixels of the drawings it took from `src`. */
  private frameFrom(root: Obj, src: LiveFrame): LiveFrame {
    const layers = new Map<string, TileLayer>();
    walk(root, (o) => {
      const er = src.layers.get(eraseId(o.id));
      if (er?.tiles.size) layers.set(eraseId(o.id), er.share());
      if (o.type !== 'drawing') return;
      const l = src.layers.get(o.id);
      layers.set(o.id, l ? l.share() : new TileLayer());
    });
    return { id: uid(), root, layers };
  }

  deleteFrame(i = this.cur) {
    if (this.frames.length <= 1) { toast(this.book ? 'A Book needs at least one page' : 'An Animation needs at least one frame'); return; }
    if (this.playing) this.stopPlay();
    this.syncCur();
    const f = this.frames[i];
    const doIt = () => {
      this.syncCur(); this.flushDirty();
      const k = this.frames.indexOf(f);
      this.frames.splice(k, 1);
      this.cur = -1;
      this.goFrame(Math.min(k, this.frames.length - 1));
      this.markDirty();
    };
    const undo = () => {
      this.syncCur(); this.flushDirty();
      this.frames.splice(i, 0, f);
      this.cur = -1;
      this.goFrame(i);
      this.markDirty();
    };
    doIt();
    this.rawPush({ label: this.book ? 'Delete page' : 'Delete frame', undo, redo: doIt });
  }

  moveFrame(from: number, to: number) {
    if (from === to) return;
    this.syncCur();
    const f = this.frames[from];
    const curId = this.frames[this.cur].id;
    const apply = (a: number, b: number) => {
      this.syncCur();
      const [x] = this.frames.splice(a, 1);
      this.frames.splice(b, 0, x);
      this.cur = this.frames.findIndex((y) => y.id === curId);
      this.root = this.frames[this.cur].root;
      this.layers = this.frames[this.cur].layers;
      this.frameBox?.refresh();
      this.markDirty();
      this.requestRender();
    };
    void f;
    apply(from, to);
    this.rawPush({ label: 'Move frame', undo: () => apply(to, from), redo: () => apply(from, to) });
  }

  setFps(v: number) { this.fps = Math.max(1, Math.min(60, Math.round(v))); this.markDirty(); }

  play() {
    if (!this.anim || this.playing) return;
    this.syncCur();
    if (this.stroke) this.endStroke(true);
    this.dropFloating();
    const list = this.visibleFrames();
    let pos = list.indexOf(this.cur);
    if (pos < 0) pos = 0;
    this.playing = { timer: 0, list, pos, startPos: pos, t0: 0, nodes: [] };
    this.startAudio();
    // frames follow the audio clock, so picture and sound stay together
    const tick = () => {
      const P = this.playing;
      if (!P) return;
      const t = Math.max(0, audioContext().currentTime - P.t0);
      let np = P.startPos + Math.floor(t * this.fps + 1e-6);
      if (np >= P.list.length) { P.startPos = 0; np = 0; this.startAudio(); }
      if (np !== P.pos) {
        P.pos = np;
        this.playTick = true;
        this.requestRender();
        this.playTick = false;
        this.frameBox?.refresh();
        this.soundEditor?.playhead();
      }
      P.timer = requestAnimationFrame(tick);
    };
    this.playing.timer = requestAnimationFrame(tick);
    this.el.classList.add('playing');
    this.requestRender();
    this.frameBox?.refresh();
    this.soundEditor?.playhead();
  }

  stopPlay() {
    if (!this.playing) return;
    const p = this.playing;
    cancelAnimationFrame(p.timer);
    this.stopAudio();
    this.playing = null;
    this.playCache.clear();
    this.el.classList.remove('playing');
    this.goFrame(p.list[p.pos]);
    this.requestRender();
    this.frameBox?.refresh();
    this.soundEditor?.playhead();
  }

  /** Starts every Sound that plays from the current playback position (sounds already going are picked up part-way). */
  private startAudio() {
    const P = this.playing!;
    this.stopAudio();
    const ac = audioContext();
    ac.resume().catch(() => {});
    const at = ac.currentTime + 0.06;
    P.t0 = at; // timeline second startPos/fps plays at `at`
    const clips = soundClips(P.list.map((i) => ({ root: this.frameRoot(i) })));
    P.nodes = scheduleClips(ac, ac.destination, this.bank, clips, (c) => c.start / this.fps, P.startPos / this.fps, at, P.list.length / this.fps, false);
  }

  private stopAudio() {
    const P = this.playing;
    if (!P) return;
    for (const n of P.nodes) { try { n.stop(); } catch { /* not started */ } }
    P.nodes = [];
  }

  frameRoot(i: number) { return i === this.cur ? this.root : this.frames[i].root; }

  /** Sound playbacks over all frames (start = frame index). */
  allClips(): Clip[] { return soundClips(this.frames.map((_, i) => ({ root: this.frameRoot(i) }))); }

  /** Transition shown on frame i: the Scene's Transition acts on its last frames. */
  transitionAt(i: number) { return sceneTransitionAt((k) => this.frameRoot(k), this.frames.length, i); }

  /** A finished frame as played and exported: through its Camera, with its scene's Transition. */
  composeFrame(i: number, ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, hh: number, renderer: Renderer) {
    const frames = this.frames.map((f, k) => ({ root: this.frameRoot(k), layers: f.layers }));
    const e = this.envNoStroke();
    composeAnimFrame(frames, { docW: e.docW, docH: e.docH, margin: e.margin, marginY: e.marginY }, i, ctx, x, y, w, hh, renderer);
  }

  /** Changes made across several frames (sounds) as one undo step. */
  changeFrames(label: string, fn: () => void) {
    this.syncCur();
    const ids = this.frames.map((f) => f.id);
    const bef = this.frames.map((f) => cloneObj(f.root));
    fn();
    this.syncCur();
    const aft = this.frames.map((f) => cloneObj(f.root));
    if (JSON.stringify(bef) === JSON.stringify(aft)) return;
    const apply = (roots: Obj[]) => {
      ids.forEach((id, k) => { const f = this.frames.find((x) => x.id === id); if (f) f.root = cloneObj(roots[k]); });
      this.root = this.frames[this.cur].root;
      this.frameBox?.invalidate(ids);
      this.afterTreeChange();
    };
    this.rawPush({ label, undo: () => apply(bef), redo: () => apply(aft) });
    this.root = this.frames[this.cur].root;
    this.afterTreeChange();
  }

  /** Each instance of a Sound in a run of frames. */
  private soundInstances(c: Clip) {
    return c.frames.map((i) => findObj(this.frames[i].root, c.id)).filter(Boolean) as Obj[];
  }

  updateSound(c: Clip, patch: Partial<SoundProps>, label: string, objPatch: Partial<Obj> = {}) {
    this.changeFrames(label, () => { for (const o of this.soundInstances(c)) { o.props = { ...o.props, ...patch }; Object.assign(o, objPatch); } });
  }

  /** Where a Sound goes on frame `to`: the same Default if that frame has it, else the Scene. */
  private soundHost(root: Obj, parentId: string | null) {
    const par = parentId ? findObj(root, parentId) : null;
    return par && (par.type === 'default' || par.type === 'scene') ? par : sceneOf(root)!;
  }

  moveSound(c: Clip, to: number, patch: Partial<SoundProps> | null = null, label = 'Move sound') {
    to = Math.max(0, Math.min(this.frames.length - 1, to));
    if (to === c.start && !patch) return;
    this.changeFrames(label, () => {
      const first = this.frames[c.start].root;
      const o = cloneObj(findObj(first, c.id)!);
      if (patch) o.props = { ...o.props, ...patch };
      const parId = findParent(first, c.id)?.id ?? null;
      for (const i of c.frames) { const r = this.frames[i].root; const p = findParent(r, c.id); if (p) p.children = p.children.filter((x) => x.id !== c.id); }
      this.soundHost(this.frames[to].root, parId).children.push(o);
    });
  }

  cutSound(c: Clip, at: number) {
    const p = c.props;
    const t = p.trimStart + ((at - c.start) / this.fps) * (p.speed || 1);
    if (at <= c.start || t >= p.trimEnd - 0.01) { toast('Put the playhead inside the sound to cut it'); return; }
    this.changeFrames('Cut sound', () => {
      const insts = this.soundInstances(c);
      const copy = cloneObj(insts[0], true);
      copy.name = insts[0].name.replace(/ \(\d+\)$/, '') + ' (2)';
      copy.props = { ...copy.props, trimStart: t, fadeIn: 0 };
      for (const o of insts) o.props = { ...o.props, trimEnd: t, fadeOut: 0 };
      const parId = findParent(this.frames[c.start].root, c.id)?.id ?? null;
      this.soundHost(this.frames[at].root, parId).children.push(copy);
    });
  }

  deleteSound(c: Clip) {
    this.changeFrames('Delete sound', () => {
      for (const i of c.frames) { const r = this.frames[i].root; const p = findParent(r, c.id); if (p) p.children = p.children.filter((x) => x.id !== c.id); }
    });
  }

  /** Import a sound file onto a frame. */
  async importSound(at = this.cur, host?: Obj) {
    const file = await new Promise<File | null>((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm';
      inp.onchange = () => resolve(inp.files?.[0] ?? null);
      inp.click();
    });
    if (!file) return;
    const id = uid();
    let buf: AudioBuffer;
    try { buf = await this.bank.add(id, file); } catch { toast('That sound file can’t be read here'); return; }
    const o = makeObj('sound', file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Sound', { noCopy: true });
    o.props = defaultSoundProps(id, file.name, buf.duration) as unknown as Record<string, unknown>;
    this.goFrame(at);
    this.changeFrames('Add sound', () => {
      const h0 = host && findObj(this.root, host.id) ? findObj(this.root, host.id)! : sceneOf(this.root)!;
      h0.children.push(o);
      this.selectedId = o.id;
    });
    this.markDirty();
    toast(`Added “${o.name}” at frame ${at + 1}`);
  }

  /** Import a video as a reference: split into one picture per frame, starting on frame `at`. */
  async importVideo(at = this.cur, host?: Obj) {
    const file = await new Promise<File | null>((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'video/*,.mp4,.webm,.mov,.m4v,.mkv';
      inp.onchange = () => resolve(inp.files?.[0] ?? null);
      inp.click();
    });
    if (!file) return;
    let stop = false;
    const msg = h('p', {}, 'Reading the video…');
    const bar = h('div', { class: 'vi-bar' }, h('div', { class: 'vi-fill' }));
    const back = h('div', { class: 'dialog-back' }, h('div', { class: 'dialog' },
      h('h3', {}, 'Adding video'), msg, bar,
      h('div', { class: 'dialog-btns' }, h('button', { class: 'btn', onclick: () => { stop = true; } }, 'Cancel'))));
    document.body.append(back);
    let res: Awaited<ReturnType<typeof splitVideo>>;
    try {
      res = await splitVideo(file, this.fps, 960, (d, t) => {
        msg.textContent = `Splitting into frames: ${d} of ${t}`;
        (bar.firstElementChild as HTMLElement).style.width = (100 * d / t) + '%';
      }, () => stop);
    } catch (err) { back.remove(); toast((err as Error).message); return; }
    back.remove();
    if (stop || !res.frames.length) { toast('Video not added'); return; }
    const vid = uid();
    res.frames.forEach((b, n) => setVideoBlob(vid, n, b));
    const W = this.meta.width, H = this.meta.height, { w: vw, h: vh } = res.info;
    const sc = Math.min(W / vw, H / vh);
    const proto = makeObj('video', file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Video', { reference: true });
    proto.x = Math.round((W - vw * sc) / 2); proto.y = Math.round((H - vh * sc) / 2);
    proto.props = { video: vid, pictures: res.frames.length, splitFps: this.fps, duration: res.info.duration, vfps: this.fps, vw, vh, w: Math.round(vw * sc), file: file.name, start: this.frames[at].id };
    this.goFrame(at);
    const hostId = host?.id;
    this.changeFrames('Add video', () => {
      // an instance on every frame the film covers that exists already; later frames get theirs when made
      for (let i = at; i < this.frames.length && i - at < res.frames.length; i++) {
        // only the frames that exist: the film stops at the last one (New frame carries it on)
        const r = this.frames[i].root;
        const h0 = (hostId && findObj(r, hostId)) || sceneOf(r);
        if (h0) h0.children.unshift(cloneObj(proto)); // under the drawings, to trace over
      }
      this.selectedId = proto.id;
    });
    this.markDirty();
    const shown = Math.min(res.frames.length, this.frames.length - at);
    toast(`Added “${proto.name}” on frames ${at + 1}–${at + shown}` + (shown < res.frames.length ? `. It’s ${res.frames.length} frames long: New frame carries it on` : ''));
  }

  selectObject(id: string) {
    if (!findObj(this.root, id)) return;
    this.selectedId = id;
    this.renderPanel();
    this.requestRender();
  }

  openSoundEditor() {
    if (!this.anim) return;
    if (!this.soundEditor) this.soundEditor = new SoundEditor(this, () => { this.soundEditor?.el.remove(); this.soundEditor = null; });
    if (!this.soundEditor.el.isConnected) this.stageWrap.append(this.soundEditor.el);
    this.soundEditor.refresh();
  }

  /** Index of the frame on screen (the playing one during playback). */
  shownFrame() { return this.playing ? this.playing.list[this.playing.pos] : this.cur; }

  /** Small picture of a frame, as exported (through its Camera). */
  drawFrameThumb(i: number, ctx: CanvasRenderingContext2D, w: number, hh: number) {
    const f = this.frames[i];
    const root = i === this.cur ? this.root : f.root;
    renderFrame(root, { ...this.envNoStroke(), layers: f.layers }, w, hh, ctx);
  }

  private afterTreeChange() {
    if (this.paged) this.frames[this.cur].root = this.root;
    walk(this.root, (o) => { if (o.type === 'drawing') this.layerFor(o); });
    if (!findObj(this.root, this.selectedId)) this.selectedId = this.root.id;
    if (this.objectViewId) {
      const ov = findObj(this.root, this.objectViewId);
      if (!ov) this.setObjectView(null); else this.ovLabel.textContent = ov.name;
    }
    this.markDirty();
    this.renderPanel();
    this.requestRender();
  }

  markDirty() {
    this.treeVersion++;
    if (this.anim) { const id = this.frames[this.cur].id; this.frameVersion.set(id, (this.frameVersion.get(id) ?? 0) + 1); }
    if (this.paged) this.frameBox?.invalidate([this.frames[this.cur].id]);
    this.docDirty = true;
    clearTimeout(this.saveTimer);
    this.autosave();
  }

  /** Saves a moment after the last change, but never in the middle of a stroke, a selection or a drag. */
  private autosave() {
    this.lapse?.touch();
    this.saveTimer = window.setTimeout(() => {
      if (this.stroke || this.floating || this.pointsDraft || this.xform || this.moveDrag || this.handleDrag || this.lassoPath || this.outlineDraft) { clearTimeout(this.saveTimer); this.autosave(); }
      else void this.save();
    }, 1500);
  }

  // ---------- DOM ----------
  mount(parent: HTMLElement) {
    const top = h('div', { class: 'topbar' });
    const backBtn = h('button', { class: 'tb-btn', title: 'Library', html: icons.back, onclick: () => this.exit() });
    const title = h('button', { class: 'doc-title', title: 'Rename, time-lapse, project file', onclick: (e: Event) => this.docMenu(e.currentTarget as HTMLElement) },
      h('span', { class: 'dt-name' }, this.meta.name), h('span', { class: 'dt-sub' }, `${this.anim ? 'Animation' : this.book ? 'Book' : 'Canvas'} · ${this.meta.width} × ${this.meta.height} px`));
    const caret = '<svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>';
    this.toolBtns.move = h('button', { class: 'tb-btn', title: 'Move (V) · tap an object to select it', html: icons.move, onclick: () => this.setTool(this.settings.tool === 'move' ? 'pen' : 'move') });
    this.toolBtns.lasso = h('button', { class: 'tb-btn', title: 'Lasso (L) · draw around part of a Drawing, then drag it', html: icons.lasso, onclick: () => this.setTool(this.settings.tool === 'lasso' ? 'pen' : 'lasso') });
    this.symBtn = h('button', { class: 'tb-btn', title: 'Symmetry', html: icons.symmetry, onclick: (e: Event) => this.symmetryMenu(e.currentTarget as HTMLElement) });
    this.perBtn = h('button', { class: 'tb-btn', title: 'Perspective guides', html: icons.perspective, onclick: (e: Event) => this.perspectiveMenu(e.currentTarget as HTMLElement) });
    this.shapeBtn = h('button', { class: 'tb-btn wide', title: 'Shapes (S)', onclick: (e: Event) => this.shapeMenu(e.currentTarget as HTMLElement) });
    this.toolBtns.shape = this.shapeBtn;
    this.fillBtn = h('button', { class: 'tb-btn wide', title: 'Fill (G) · tap again for options', html: icons.fill + caret, onclick: (e: Event) => {
      if (this.settings.tool !== 'fill') this.setTool('fill'); else this.fillMenu(e.currentTarget as HTMLElement);
    } });
    this.toolBtns.fill = this.fillBtn;
    this.undoBtn = h('button', { class: 'tb-btn', title: 'Undo (two-finger tap, Ctrl+Z)', html: icons.undo, onclick: () => this.undo() });
    this.redoBtn = h('button', { class: 'tb-btn', title: 'Redo (three-finger tap, Ctrl+Y)', html: icons.redo, onclick: () => this.redo() });
    this.toolBtns.objectView = h('button', { class: 'tb-btn', title: 'Object view (O) · show only the selected object', html: icons.objectView, onclick: () => this.setObjectView(this.objectViewId ? null : this.selectedId) });
    const evBtn = h('button', { class: 'tb-btn', title: 'Export view', html: icons.exportView, onclick: () => this.setExportView(true) });
    const exBtn = h('button', { class: 'tb-text', title: 'Export', onclick: () => this.exportDialog() }, 'Export');
    const sep = () => h('div', { class: 'tb-sep' });
    top.append(
      h('div', { class: 'tb-left' }, backBtn, title),
      h('div', { class: 'tb-center' }, this.toolBtns.move, this.toolBtns.lasso, this.symBtn, this.perBtn, sep(), this.shapeBtn, this.fillBtn, sep(), this.undoBtn, this.redoBtn),
      h('div', { class: 'tb-right' }, this.toolBtns.objectView, evBtn, exBtn),
    );

    // tools column
    const tools = h('div', { class: 'toolcol' });
    this.toolBtns.pen = h('button', { class: 'tool-btn', title: 'Pen (B) · tap again to choose a pen', onclick: (e: Event) => this.toolClick('pen', e.currentTarget as HTMLElement) });
    const penEdit = h('button', { class: 'tool-btn', title: 'Pen edit: size, opacity, smoothing', html: icons.penEdit, onclick: (e: Event) => this.penEditMenu(e.currentTarget as HTMLElement) });
    this.toolBtns.eraser = h('button', { class: 'tool-btn', title: 'Eraser (E) · tap again for size', html: icons.eraser, onclick: (e: Event) => this.toolClick('eraser', e.currentTarget as HTMLElement) });
    this.toolBtns.picker = h('button', { class: 'tool-btn', title: 'Colour picker (I)', html: icons.picker, onclick: () => this.setTool('picker') });
    this.colorBtn = h('button', { class: 'color-btn', title: 'Colour · tap for the colour menu, swipe sideways for saturation, up or down for lightness' });
    this.colorSwipe(this.colorBtn);
    tools.append(this.toolBtns.pen, penEdit, this.toolBtns.eraser, this.toolBtns.picker, h('div', { class: 'tool-line' }), this.colorBtn, h('div', { class: 'tool-gap' }));

    // stage
    this.stage = h('canvas', { class: 'stage' });
    // low-latency canvas: the pen's pixels reach the screen without waiting for the page compositor
    this.stage.getContext('2d', { desynchronized: true });
    if (PERF) (PERF as any).ed = this;
    this.zoomLabel = h('button', { class: 'zoom-label', title: 'Tap to fit to screen', onclick: () => this.fit() });
    this.lassoBar = h('div', { class: 'lasso-bar' });
    const sheetBtn = h('button', { class: 'sheet-btn', title: 'Objects and settings', html: icons.layers, onclick: () => this.toggleSheet() });
    this.xfNote = h('div', { class: 'xf-note' });
    const exitEV = h('button', { class: 'exit-ev', onclick: () => this.setExportView(false) }, h('span', { html: icons.close, class: 'ic' }), 'Exit export view');
    this.ovLabel = h('span', { class: 'ov-name' });
    const ovBar = h('div', { class: 'ov-bar' },
      h('span', { class: 'ov-kicker' }, 'Object view'), this.ovLabel,
      h('button', { class: 'ov-close', title: 'Exit object view', html: icons.close, onclick: () => this.setObjectView(null) }));
    const viewMode = h('div', { class: 'view-mode', role: 'group', 'aria-label': 'View mode' },
      ...(this.vmBtns = [h('button', { class: 'vm-btn active', 'aria-pressed': 'true', onclick: () => void this.setView3D(false) }, '2D'),
        h('button', { class: 'vm-btn', 'aria-pressed': 'false', title: 'Look around the scene and arrange 3D objects', onclick: () => void this.setView3D(true) }, '3D')]));
    this.stageWrap = h('div', { class: 'stage-wrap' }, this.stage, this.zoomLabel, exitEV, ovBar, viewMode, this.lassoBar, this.xfNote, sheetBtn);

    // objects panel
    this.paramBox = h('div', { class: 'params' });
    this.panelList = h('div', { class: 'obj-list' });
    // while a row is being dragged, the list must not scroll under the finger
    this.panelList.addEventListener('touchmove', (e) => { if (this.rowDrag) e.preventDefault(); }, { passive: false });
    const actions = h('div', { class: 'obj-actions' },
      h('button', { class: 'oa-btn', title: 'Add object', html: icons.plus, onclick: (e: Event) => this.addMenu(e.currentTarget as HTMLElement) }),
      h('button', { class: 'oa-btn', title: 'Duplicate', html: icons.duplicate, onclick: () => this.duplicateSelected() }),
      h('button', { class: 'oa-btn', title: 'Move up the list (drawn lower)', html: icons.up, onclick: () => this.reorder(-1) }),
      h('button', { class: 'oa-btn', title: 'Move down the list (drawn on top)', html: icons.down, onclick: () => this.reorder(1) }),
      h('button', { class: 'oa-btn', title: 'Put inside the object above (clipped by it)', html: icons.indent, onclick: () => this.indent() }),
      h('button', { class: 'oa-btn', title: 'Take out of its parent', html: icons.outdent, onclick: () => this.outdent() }),
      h('button', { class: 'oa-btn danger', title: 'Delete', html: icons.trash, onclick: () => this.deleteSelected() }),
    );
    const panel = h('div', { class: 'panel' }, this.paramBox, h('div', { class: 'panel-head' }, 'Objects'), this.panelList, actions);
    let framesBtn: HTMLElement | null = null;
    if (this.paged) {
      const setOpen = (open: boolean) => {
        this.frameBox!.el.style.display = open ? '' : 'none';
        framesBtn!.classList.toggle('active', open);
        localStorage.setItem('sketchapp.framebox', open ? '1' : '0');
      };
      framesBtn = h('button', { class: 'tb-btn', title: this.book ? 'Pages box' : 'Frames box', html: icons.frames, onclick: () => setOpen(this.frameBox!.el.style.display === 'none') });
      this.frameBox = new FrameBox(this, () => setOpen(false));
      panel.prepend(this.frameBox.el);
      setOpen(localStorage.getItem('sketchapp.framebox') !== '0');
      if (this.book) framesBtn.innerHTML = icons.pages;
      top.querySelector('.tb-right')!.prepend(framesBtn);
    }

    this.el = h('div', { class: 'editor' + (this.anim ? ' anim' : '') + (this.book ? ' book' : '') }, top, h('div', { class: 'editor-body' }, tools, this.stageWrap, panel));
    // a tapped button must not keep the keyboard: Enter would press it again
    this.el.addEventListener('click', (e) => { ((e.target as HTMLElement).closest('button') as HTMLElement | null)?.blur(); });
    parent.append(this.el);

    this.bindInput();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.stageWrap);
    this.resize();
    this.fit();
    this.refreshTools();
    this.renderPanel();
    this.updateUndoButtons();
  }

  private resize() {
    const r = this.stageWrap.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    this.stage.width = Math.max(1, Math.round(r.width * dpr));
    this.stage.height = Math.max(1, Math.round(r.height * dpr));
    this.stage.style.width = r.width + 'px';
    this.stage.style.height = r.height + 'px';
    this.requestRender();
  }

  fit() {
    const r = this.stageWrap.getBoundingClientRect();
    let box = { x0: 0, y0: 0, x1: this.meta.width, y1: this.meta.height };
    let pad = this.exportView ? 24 : 60;
    if (this.objectViewId) {
      const o = findObj(this.root, this.objectViewId);
      // a Color or Group without drawings of its own takes the size of what it sits in
      let b = o ? this.objBounds(o) : null;
      let p = o ? findParent(this.root, o.id) : null;
      while (!b && p && p.type !== 'canvas') { b = this.objBounds(p); p = findParent(this.root, p.id); }
      if (b) box = this.tightBounds(o!, b);
      pad = 48;
    }
    const bw = Math.max(1, box.x1 - box.x0), bh = Math.max(1, box.y1 - box.y0);
    let s = Math.min((r.width - pad * 2) / bw, (r.height - pad * 2) / bh);
    if (this.objectViewId) s = Math.min(s, 8);
    this.view = new DOMMatrix()
      .translate(r.width / 2, r.height / 2)
      .scale(s, s)
      .translate(-(box.x0 + bw / 2), -(box.y0 + bh / 2));
    this.requestRender();
  }

  /** Pixel-exact bounds of an object's paint, within the rough tile bounds. */
  private tightBounds(o: Obj, rough: { x0: number; y0: number; x1: number; y1: number }) {
    const c = renderExportArea(this.isolatedTree(o.id), this.envNoStroke(), rough);
    if (!c) return rough;
    return c;
  }

  /** A copy of the tree where only one object (and what's inside it) shows. Its parents still clip it. */
  isolatedTree(id: string): Obj {
    const r = cloneObj(this.root);
    const target = findObj(r, id);
    if (!target) return r;
    const inside = new Set<string>();
    walk(target, (c) => inside.add(c.id));
    walk(r, (o) => { if (!inside.has(o.id)) o.visible = false; });
    target.visible = true;
    target.ignoreParentHide = true;
    return r;
  }

  setObjectView(id: string | null) {
    if (id && findObj(this.root, id)?.type === 'canvas') { toast('Select an object first, then tap Object view'); return; }
    this.objectViewId = id;
    if (id) this.solo = null;
    this.el.classList.toggle('object-view', !!id);
    this.toolBtns.objectView.classList.toggle('active', !!id);
    if (id) this.ovLabel.textContent = findObj(this.root, id)?.name ?? '';
    this.fit();
    this.renderPanel();
  }

  /** Device-pixel area to redraw on the next frame; null = the whole screen. */
  private dirty: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private fullRedraw = true;
  private partRenderer = new Renderer();
  private partCanvas: OffscreenCanvas | null = null;

  /** Everything asked for since the last frame was only a move of the view (pan, zoom, turn). */
  private viewOnly = true;
  /** The last full picture, moved around while panning or zooming a heavy document. */
  private snap: { m: DOMMatrix; w: number; h: number; ms: number; at: number } | null = null;
  private settleTimer = 0;

  /** Redraw on the next frame. `area` (device pixels) limits it to that part when nothing else changed. */
  requestRender(area?: Area, viewMove = false) {
    if (!this.el) return; // a font or picture finished loading before the editor is on screen
    if (!viewMove) { this.viewOnly = false; if (!this.playTick) this.playCache.clear(); }
    if (!area) this.fullRedraw = true;
    else if (!this.dirty) this.dirty = { ...area };
    else { const d = this.dirty; d.x0 = Math.min(d.x0, area.x0); d.y0 = Math.min(d.y0, area.y0); d.x1 = Math.max(d.x1, area.x1); d.y1 = Math.max(d.y1, area.y1); }
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const t0 = performance.now();
      const part = this.fullRedraw ? null : this.dirty;
      const quick = this.viewOnly && this.fullRedraw && this.canMoveSnap();
      this.fullRedraw = false; this.dirty = null; this.viewOnly = true;
      this.draw(part, quick);
      // timing for performance checks (only when the debug flag is set)
      if (PERF) (PERF.times as number[]).push(performance.now() - t0);
    });
  }

  /** The view moved: redraw, and once it rests draw it sharp again (see `snap`). */
  private viewMoved() { this.requestRender(undefined, true); }

  // ---------- 3D ----------
  private v3: View3D | null = null;
  private vmBtns: HTMLElement[] = [];
  /** Joint of the selected Dummy being posed. */
  joint: string | null = null;

  async setView3D(on: boolean) {
    if (on === !!this.v3) return;
    if (on) {
      if (this.playing) this.stopPlay();
      this.finishPoints(); this.dropFloating();
      try {
        const [e, m] = await Promise.all([load3D(), import('./view3d')]);
        if (this.v3 || !this.stageWrap.isConnected) return;
        const ed = this;
        this.v3 = new m.View3D({
          get root() { return ed.root; }, get selectedId() { return ed.selectedId; }, meta: this.meta,
          get joint() { return ed.joint; }, set joint(j) { ed.joint = j; },
          flatPicture: (scale) => {
            const c = new OffscreenCanvas(Math.max(1, Math.round(this.meta.width * scale)), Math.max(1, Math.round(this.meta.height * scale)));
            new Renderer().render(c.getContext('2d')!, new DOMMatrix().scale(scale, scale), c.width, c.height, this.root, { ...this.env(), exporting: false, clipToCanvas: true, flat: true });
            return c;
          },
          surfacePicture: (o) => surfacePicture(o, this.env()),
          pick: (id) => { this.selectedId = id; this.renderPanel(); },
          isLocked: (o) => !!this.lockedBy(o),
          commit: (before, label) => this.pushTreeStep(before, label),
        }, e, this.stageWrap);
      } catch { toast('3D could not start on this device'); return; }
    } else { this.v3!.destroy(); this.v3 = null; this.requestRender(); }
    this.vmBtns.forEach((b, i) => { b.classList.toggle('active', (i === 1) === on); b.setAttribute('aria-pressed', String((i === 1) === on)); });
  }

  /** The 3D object whose surface this object is on, if any. */
  private surfaceOf(o: Obj): Obj | null {
    for (let c = findParent(this.root, o.id); c; c = findParent(this.root, c.id)) if (is3D(c)) return is3D(o) ? null : c;
    return null;
  }
  /** A place on the screen (canvas coordinates) as a place on a 3D object's own picture; null = beside it. */
  private toSurface(host: Obj, d: { x: number; y: number }): DOMPoint | null {
    const q = get3D()?.hit(host, this.meta.width, this.meta.height, d.x, d.y), s = surfaceSize(host);
    return q ? new DOMPoint(q.u * s.w, q.v * s.h) : null;
  }
  /** Surface pixels per canvas pixel around a place, so the pen looks as thick as it says. */
  private surfaceDensity(host: Obj, d: { x: number; y: number }, q: DOMPoint): number {
    let k = 0;
    for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
      const v = this.toSurface(host, { x: d.x + dx, y: d.y + dy });
      if (v) { const l = Math.hypot(v.x - q.x, v.y - q.y) / 4; if (l < 12 && (!k || l < k)) k = l; }
    }
    return Math.max(0.1, Math.min(8, k || 1));
  }

  /** While the view moves on a heavy document, the last picture can stand in for a new one. */
  private canMoveSnap(): boolean {
    const s = this.snap;
    if (!s || s.ms < 8 || s.w !== this.stage.width || s.h !== this.stage.height || this.exportView || this.playing) return false;
    const m = this.deviceView().multiply(s.m.inverse());
    const k = Math.hypot(m.a, m.b);
    // draw afresh now and then when it gets blurry or when empty edges come into view
    const c = [[0, 0], [s.w, 0], [0, s.h], [s.w, s.h]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m.inverse()));
    const covered = c.every((q) => q.x >= -1 && q.y >= -1 && q.x <= s.w + 1 && q.y <= s.h + 1);
    return (covered && k < 2.5) || performance.now() - s.at < Math.max(250, s.ms * 5);
  }

  private deviceView() { const dpr = devicePixelRatio || 1; return new DOMMatrix().scale(dpr, dpr).multiply(this.view); }

  /** Visible Effects make a change show further away: how far, in device pixels (Infinity = anywhere). */
  private effectPad(): number {
    let pad = 0;
    const scale = Math.hypot(this.view.a, this.view.b) * (devicePixelRatio || 1);
    walk(this.root, (x) => { if (!x.visible) return; if (x.type === 'effect') pad += effectReach(x, scale); else if (x.type === 'material' || x.type === 'particle' || is3D(x)) pad = Infinity; });
    return pad;
  }

  /** Screen area (device pixels) for a box in an object's coordinates; undefined = redraw everything. */
  private areaOf(o: Obj, b: Area | null): Area | undefined {
    if (!b || !(b.x1 >= b.x0) || this.playing || this.exportView || this.surfaceOf(o)) return undefined;
    const pad = this.effectPad() + 3;
    if (pad === Infinity) return undefined;
    const m = this.deviceView();
    const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => new DOMPoint(x + o.x, y + o.y).matrixTransform(m));
    return {
      x0: Math.floor(Math.min(...pts.map((q) => q.x))) - pad, y0: Math.floor(Math.min(...pts.map((q) => q.y))) - pad,
      x1: Math.ceil(Math.max(...pts.map((q) => q.x))) + pad, y1: Math.ceil(Math.max(...pts.map((q) => q.y))) + pad,
    };
  }

  private draw(part: Area | null = null, quick = false) {
    if (this.paged) this.frames.forEach((f, i) => frameClock.set(f.layers, this.anim ? i / this.fps : 0));
    this.v3?.refresh();
    const ctx = this.stage.getContext('2d')!;
    const dpr = devicePixelRatio || 1;
    const w = this.stage.width, hh = this.stage.height;
    // only part of the screen changed (a stroke): clip everything to it and render just that piece
    let px = 0, py = 0, pw = 0, ph = 0;
    // the ghosts changed too: they can show anywhere
    if (part && this.onionShown() && this.onionPlan(this.deviceView(), w, hh)?.key !== this.onionCache?.key) part = null;
    if (part) {
      px = Math.max(0, part.x0); py = Math.max(0, part.y0);
      pw = Math.min(w, part.x1) - px; ph = Math.min(hh, part.y1) - py;
      if (pw <= 0 || ph <= 0) return;
      if (pw * ph > w * hh * 0.6) part = null; // most of the screen anyway
    }
    if (part) { ctx.save(); ctx.beginPath(); ctx.rect(px, py, pw, ph); ctx.clip(); }
    try { this.drawScene(ctx, dpr, w, hh, part ? { px, py, pw, ph } : null, quick); } finally { if (part) ctx.restore(); }
  }

  private drawScene(ctx: CanvasRenderingContext2D, dpr: number, w: number, hh: number, part: { px: number; py: number; pw: number; ph: number } | null, quick = false) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#141518';
    ctx.fillRect(0, 0, w, hh);
    if (this.anim && (this.playing || this.exportView)) { this.drawCameraView(ctx, w, hh, dpr); return; }
    const m = new DOMMatrix().scale(dpr, dpr).multiply(this.view);
    const env = this.env();
    const wr = workRect(env);

    if (this.objectViewId) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#141518';
      ctx.fillRect(0, 0, w, hh);
      this.drawChecker(ctx, m, wr);
    } else if (!this.exportView) {
      // working area backdrop (checker shows where nothing is drawn)
      ctx.setTransform(m);
      ctx.fillStyle = '#5d6068';
      ctx.fillRect(wr.x, wr.y, wr.w, wr.h);
    } else {
      ctx.setTransform(m);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, this.meta.width, this.meta.height);
    }

    const root = this.objectViewId ? this.isolatedTree(this.objectViewId) : this.solo ? this.soloTree() : this.root;
    if (part) {
      // render just this piece into a small canvas (sizes rounded up so it can be reused),
      // with enough around it for Effects that look at neighbouring pixels
      const pad = this.effectPad();
      const ox = Math.max(0, part.px - pad), oy = Math.max(0, part.py - pad), dx = part.px - ox, dy = part.py - oy;
      const nw = Math.min(w, part.px + part.pw + pad) - ox, nh = Math.min(hh, part.py + part.ph + pad) - oy;
      const cw = Math.ceil(nw / 128) * 128, ch = Math.ceil(nh / 128) * 128;
      let pc = this.partCanvas;
      if (!pc || pc.width < cw || pc.height < ch || pc.width * pc.height > cw * ch * 6) pc = this.partCanvas = new OffscreenCanvas(cw, ch);
      const pctx = pc.getContext('2d')!;
      pctx.setTransform(1, 0, 0, 1, 0, 0);
      pctx.clearRect(0, 0, pc.width, pc.height);
      this.partRenderer.render(pctx, new DOMMatrix().translate(-ox, -oy).multiply(m), pc.width, pc.height, root, env);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(pc, dx, dy, part.pw, part.ph, part.px, part.py, part.pw, part.ph);
      ctx.restore();
      this.snap = null; // the kept picture misses this change
      // edges of shapes can come out a hair different in pieces: tidy up once the pen rests
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => { if (!this.stroke) this.requestRender(undefined, true); }, 700);
    } else if (quick && this.snap && this.renderer.picture) {
      ctx.setTransform(m.multiply(this.snap.m.inverse()));
      ctx.drawImage(this.renderer.picture, 0, 0);
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.requestRender(), 130);
    } else {
      clearTimeout(this.settleTimer);
      const t0 = performance.now();
      this.renderer.render(ctx, m, w, hh, root, env);
      const at = performance.now();
      this.snap = { m, w, h: hh, ms: at - t0, at };
    }
    if (this.onionShown()) this.drawOnion(ctx, m, w, hh, quick);

    ctx.setTransform(m);
    const scale = Math.hypot(m.a, m.b);
    if (!this.exportView && !this.objectViewId) {
      // dim the working area outside the canvas
      ctx.fillStyle = 'rgba(10,11,14,0.12)';
      ctx.beginPath();
      ctx.rect(wr.x, wr.y, wr.w, wr.h);
      ctx.rect(this.meta.width, 0, -this.meta.width, this.meta.height);
      ctx.fill('evenodd');
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.strokeRect(wr.x, wr.y, wr.w, wr.h);
      ctx.lineWidth = 2 * dpr / scale;
      ctx.strokeStyle = '#FF4D4D';
      ctx.strokeRect(0, 0, this.meta.width, this.meta.height);
      // selection outline for the Move tool
      if (this.settings.tool === 'move' && !this.xformBox()) this.drawSelectionBox(ctx, scale, dpr);
    }
    if (!this.exportView) this.drawPixelGrid(ctx, m, scale, dpr);
    if (!this.exportView) this.drawGuides(ctx, m, scale, dpr, wr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.zoomLabel.textContent = Math.round(Math.hypot(this.view.a, this.view.b) * 100) + '%';
  }

  private playCache = new Map<number, OffscreenCanvas>();
  private playCacheSize = '';
  /** The redraw being asked for only moves playback on (it changes no picture). */
  private playTick = false;

  /** Playback and the Export view in Animations: only what the Camera sees, fitted to the screen. */
  private drawCameraView(ctx: CanvasRenderingContext2D, w: number, hh: number, dpr: number) {
    const i = this.shownFrame();
    const f = this.frames[i];
    const root = i === this.cur ? this.root : f.root;
    const pad = (this.exportView ? 24 : 16) * dpr;
    const W = this.meta.width, H = this.meta.height;
    const s = Math.min((w - pad * 2) / W, (hh - pad * 2) / H);
    const ow = Math.round(W * s), oh = Math.round(H * s);
    const ox = Math.round((w - ow) / 2), oy = Math.round((hh - oh) / 2);
    void root; void f;
    this.snap = null;
    const size = ow + 'x' + oh;
    if (this.playCacheSize !== size) { this.playCache.clear(); this.playCacheSize = size; }
    let kept = this.playing ? this.playCache.get(i) : undefined;
    if (kept) ctx.drawImage(kept, ox, oy);
    else {
      this.composeFrame(i, ctx, ox, oy, ow, oh, this.renderer);
      // keep played frames, so the next time round (loops, slow frames) they only need copying
      if (this.playing && (this.playCache.size + 1) * ow * oh * 4 < PLAY_CACHE_BYTES) {
        kept = new OffscreenCanvas(ow, oh);
        kept.getContext('2d')!.drawImage(this.stage, ox, oy, ow, oh, 0, 0, ow, oh);
        this.playCache.set(i, kept);
      }
    }
    this.zoomLabel.textContent = this.playing ? `${i + 1} / ${this.frames.length}` : Math.round(s / dpr * 100) + '%';
  }

  private onionCache: { key: string; canvas: OffscreenCanvas; m: DOMMatrix } | null = null;
  private onionRenderer = new Renderer();
  /** Counts changes to each frame's drawings, so its ghost is redrawn when needed. */
  private frameVersion = new Map<string, number>();
  private onionMemo: { quick: string; plan: { key: string; picks: { i: number; tint: string; a: number; hide: Set<string> }[] } | null } | null = null;

  private onionShown() { return this.anim && this.onion.on && !this.objectViewId && !this.playing && !this.exportView; }

  /** Which ghosts to show and what to leave out of them; `key` changes only when that picture would. */
  private onionPlan(m: DOMMatrix, w: number, hh: number) {
    const o = this.onion;
    const quick = [m.toString(), w, hh, this.treeVersion, this.cur, this.selectedId, this.sceneFilter, JSON.stringify(o)].join('|');
    if (this.onionMemo?.quick === quick) return this.onionMemo.plan;
    const done = (plan: NonNullable<Editor['onionMemo']>['plan']) => { this.onionMemo = { quick, plan }; return plan; };
    // onion skin stays inside the current scene
    const sid = sceneOf(this.root)?.id;
    const list = this.visibleFrames().filter((i) => sceneOf(this.frames[i].root)?.id === sid);
    const pos = list.indexOf(this.cur);
    if (pos < 0) return done(null);
    const picks: { i: number; tint: string; a: number; hide: Set<string> }[] = [];
    for (let k = 1; k <= o.before; k++) if (pos - k >= 0) picks.push({ i: list[pos - k], tint: o.colorBefore, a: o.opacity * (1 - (k - 1) / (o.before + 1)), hide: new Set() });
    for (let k = 1; k <= o.after; k++) if (pos + k < list.length) picks.push({ i: list[pos + k], tint: o.colorAfter, a: o.opacity * (1 - (k - 1) / (o.after + 1)), hide: new Set() });
    if (!picks.length) return done(null);
    const cur = byId(this.root), sigs = new Map<string, string | null>();
    const curSig = (id: string) => {
      if (!sigs.has(id)) { const c = cur.get(id); sigs.set(id, c ? this.objSig(c, this.layers) : null); }
      return sigs.get(id)!;
    };
    let only: Set<string> | null = null;
    if (o.selectedOnly && this.selected.type !== 'canvas') { only = new Set(); walk(this.selected, (c) => only!.add(c.id)); }
    const parts = [m.toString(), w, hh, JSON.stringify(o)];
    for (const p of picks) {
      const f = this.frames[p.i];
      parts.push('#' + f.id + ':' + (this.frameVersion.get(f.id) ?? 0));
      walk(f.root, (g) => {
        const sig = this.objSig(g, f.layers);
        if (g.type !== 'canvas' && g.type !== 'scene' && g.type !== 'default' && (curSig(g.id) === sig || g.noOnion || (only && !only.has(g.id)))) { p.hide.add(g.id); parts.push('-' + g.id); } else parts.push(sig);
      });
    }
    return done({ key: parts.join('|'), picks });
  }

  /** Onion skin: earlier and later frames, tinted, over the current one. Only what changed shows. */
  private drawOnion(ctx: CanvasRenderingContext2D, m: DOMMatrix, w: number, hh: number, quick = false) {
    const o = this.onion;
    if (quick && this.onionCache) {
      ctx.save();
      ctx.setTransform(m.multiply(this.onionCache.m.inverse()));
      ctx.drawImage(this.onionCache.canvas, 0, 0);
      ctx.restore();
      return;
    }
    const plan = this.onionPlan(m, w, hh);
    if (!plan) return;
    const { key, picks } = plan;
    if (this.onionCache?.key !== key) {
      const out = new OffscreenCanvas(w, hh);
      const octx = out.getContext('2d')!;
      for (const p of picks) {
        const f = this.frames[p.i];
        const ghost = cloneObj(f.root);
        walk(ghost, (g) => {
          if (g.type === 'canvas' || g.type === 'scene' || g.type === 'default') return;
          if (p.hide.has(g.id)) g.visible = false; else g.ignoreParentHide = true;
        });
        const layer = new OffscreenCanvas(w, hh);
        const lctx = layer.getContext('2d')!;
        this.onionRenderer.render(lctx, m, w, hh, ghost, { ...this.envNoStroke(), layers: f.layers, exporting: true, clipToCanvas: false, stroke: null });
        if (o.outline) {
          // thin outline of the ghost's edges: the shape minus itself shifted inward
          const inner = new OffscreenCanvas(w, hh), ic = inner.getContext('2d')!;
          ic.drawImage(layer, 0, 0);
          lctx.globalCompositeOperation = 'source-in';
          lctx.fillStyle = p.tint; lctx.fillRect(0, 0, w, hh);
          const ring = new OffscreenCanvas(w, hh), rc = ring.getContext('2d')!;
          for (const [dx, dy] of [[-1.5, 0], [1.5, 0], [0, -1.5], [0, 1.5]]) rc.drawImage(layer, dx, dy);
          rc.globalCompositeOperation = 'destination-out';
          rc.drawImage(inner, 0, 0);
          octx.globalAlpha = Math.min(1, p.a * 2.2);
          octx.drawImage(ring, 0, 0);
        } else {
          lctx.globalCompositeOperation = 'source-in';
          lctx.fillStyle = p.tint; lctx.fillRect(0, 0, w, hh);
          octx.globalAlpha = p.a;
          octx.drawImage(layer, 0, 0);
        }
      }
      this.onionCache = { key, canvas: out, m };
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.onionCache.canvas, 0, 0);
    ctx.restore();
  }

  /** Identity of an object's look on a frame (settings, and for Drawings the very same tiles). */
  private objSig(o: Obj, layers: Map<string, TileLayer>): string {
    const { children: _c, kf: _k, ease: _e, collapsed: _co, ...rest } = o;
    void _c; void _k; void _e; void _co;
    let s = JSON.stringify(rest);
    if (o.type === 'drawing') {
      const l = layers.get(o.id);
      if (l) { s += '|'; for (const [k, t] of l.tiles) s += k + ':' + this.canvasTag(t) + ';'; }
    } else {
      const l = layers.get(eraseId(o.id));
      if (l) for (const [k, t] of l.tiles) s += '~' + k + ':' + this.canvasTag(t);
    }
    return s;
  }
  private canvasTags = new WeakMap<TileCanvas, number>();
  private canvasTagN = 0;
  private canvasTag(t: TileCanvas) { let n = this.canvasTags.get(t); if (n === undefined) { n = ++this.canvasTagN; this.canvasTags.set(t, n); } return n; }

  /** Camera outline (and its onion positions). Never exported. */
  private drawCameraGuide(ctx: CanvasRenderingContext2D, px: number) {
    const W = this.meta.width, H = this.meta.height;
    const rectPath = (cam: Obj) => {
      const r = cameraRect(cam, W, H);
      ctx.save();
      ctx.translate(r.cx, r.cy); ctx.rotate((r.rot * Math.PI) / 180);
      ctx.strokeRect(-r.w / 2, -r.h / 2, r.w, r.h);
      return r;
    };
    if (this.onion.on) {
      const sid = sceneOf(this.root)?.id;
      const list = this.visibleFrames().filter((i) => sceneOf(this.frames[i].root)?.id === sid), pos = list.indexOf(this.cur);
      for (const [d, col] of [[-1, this.onion.colorBefore], [1, this.onion.colorAfter]] as const) {
        const f = this.frames[list[pos + d]];
        const c = f && findCamera(f.root);
        if (!c) continue;
        ctx.strokeStyle = col; ctx.globalAlpha = 0.6; ctx.lineWidth = 1.5 * px; ctx.setLineDash([]);
        rectPath(c); ctx.restore();
        ctx.globalAlpha = 1;
      }
    }
    const cam = findCamera(this.root);
    if (!cam) return;
    const sel = this.selectedId === cam.id;
    ctx.strokeStyle = sel ? '#4C8DFF' : '#FFC24C'; ctx.lineWidth = 2 * px; ctx.setLineDash([10 * px, 6 * px]);
    const r = rectPath(cam);
    ctx.setLineDash([]);
    ctx.fillStyle = sel ? '#4C8DFF' : '#FFC24C';
    ctx.font = `${12 * px}px Inter, system-ui, sans-serif`;
    ctx.fillText('Camera', -r.w / 2 + 6 * px, -r.h / 2 - 6 * px);
    ctx.restore();
  }

  /** Symmetry and perspective guides, lasso outline, draw-by-points markers. Never exported. */
  private drawGuides(ctx: CanvasRenderingContext2D, m: DOMMatrix, scale: number, dpr: number, wr: { x: number; y: number; w: number; h: number }) {
    const px = dpr / scale; // one screen pixel in doc units
    const big = Math.max(wr.w, wr.h) * 3;
    ctx.save();
    ctx.setTransform(m);
    if (this.anim) this.drawCameraGuide(ctx, px);
    const dot = (x: number, y: number, r: number, fill: string) => {
      ctx.beginPath(); ctx.arc(x, y, r * px, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#fff'; ctx.stroke();
    };
    const sy = this.settings.symmetry;
    if (sy.mode !== 'off' && !this.objectViewId) {
      const c = this.symCenter;
      ctx.strokeStyle = 'rgba(76,141,255,0.85)'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([8 * px, 6 * px]);
      if (sy.mode === 'line') {
        const a = (sy.angle * Math.PI) / 180;
        ctx.beginPath(); ctx.moveTo(c.x - Math.cos(a) * big, c.y - Math.sin(a) * big); ctx.lineTo(c.x + Math.cos(a) * big, c.y + Math.sin(a) * big); ctx.stroke();
        ctx.setLineDash([]);
        const r = 110 * px / dpr * dpr;
        const hx = c.x + Math.cos(a) * (110 / this.viewScale()), hy = c.y + Math.sin(a) * (110 / this.viewScale());
        void r;
        ctx.fillStyle = '#4C8DFF'; ctx.fillRect(hx - 6 * px, hy - 6 * px, 12 * px, 12 * px);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * px; ctx.strokeRect(hx - 6 * px, hy - 6 * px, 12 * px, 12 * px);
      } else {
        for (let i = 0; i < sy.count; i++) {
          const a = (i / sy.count) * Math.PI * 2 - Math.PI / 2;
          ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + Math.cos(a) * big, c.y + Math.sin(a) * big); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      dot(c.x, c.y, 7, '#4C8DFF');
    }
    const vps = this.activeVps();
    if (vps.length) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1 * px;
      // horizon (free points don't share one)
      const hy = this.vps[vps[0]].y;
      ctx.strokeStyle = 'rgba(255,170,60,0.9)';
      if (this.settings.perspective.mode !== 'free') { ctx.beginPath(); ctx.moveTo(-big, hy); ctx.lineTo(big, hy); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,170,60,0.45)';
      for (const i of vps) {
        const v = this.vps[i];
        const n = 36;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(v.x, v.y); ctx.lineTo(v.x + Math.cos(a) * big, v.y + Math.sin(a) * big); ctx.stroke();
        }
      }
      for (const i of vps) dot(this.vps[i].x, this.vps[i].y, 7, '#FF9F1C');
    }
    if (this.settings.perspective.mode === 'sphere' && !this.objectViewId) {
      const { x, y, r } = this.sphere, N = 8;
      ctx.lineWidth = 1 * px; ctx.strokeStyle = 'rgba(255,170,60,0.55)';
      ctx.beginPath();
      for (let i = 1; i < N; i++) {
        // curves through the poles, evenly spaced by angle: one set stands up, one lies down
        const q = r * Math.tan(i / N * Math.PI / 4);
        ctx.moveTo(x, y - r); ctx.ellipse(x, y, q, r, 0, -Math.PI / 2, Math.PI * 1.5);
        ctx.moveTo(x + r, y); ctx.ellipse(x, y, r, q, 0, 0, Math.PI * 2);
      }
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI; ctx.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,170,60,0.95)'; ctx.lineWidth = 1.5 * px;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      dot(x, y, 7, '#FF9F1C'); dot(x + r, y, 6, '#FFB547');
    }
    // lasso path being drawn
    if (this.lassoPath) {
      const pts = this.lassoPath.pts;
      ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
      ctx.fillStyle = 'rgba(76,141,255,0.12)'; ctx.fill();
      ctx.lineWidth = 1.5 * px; ctx.setLineDash([6 * px, 4 * px]); ctx.strokeStyle = '#4C8DFF'; ctx.stroke(); ctx.setLineDash([]);
    }
    // floating lasso selection
    const fl = this.floating;
    if (fl) {
      const o = findObj(this.root, fl.objId);
      const fm = new DOMMatrix().translate(o?.x ?? 0, o?.y ?? 0).multiply(fl.t);
      ctx.beginPath(); fl.poly.forEach((q0, i) => { const q = new DOMPoint(q0.x, q0.y).matrixTransform(fm); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.closePath();
      ctx.lineWidth = 1.5 * px; ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.lineDashOffset = 5 * px; ctx.strokeStyle = '#4C8DFF'; ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0;
    }
    // outline being drawn for a Shape, Cutout or Line
    if (this.outlineDraft && !this.surf) {
      const pts = this.outlineDraft.pts;
      ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#4C8DFF'; ctx.stroke();
    }
    // outline of the Shape / Cutout the selection sits in (helper only, never exported)
    for (const so of this.outlineObjs()) {
      const sp = so.props ?? {};
      if (!sp.points?.length) continue;
      ctx.save(); ctx.translate(so.x, so.y);
      const path = outlinePath(sp, so.type !== 'line');
      ctx.lineWidth = 1.5 * px; ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = '#ffffff'; ctx.stroke(path);
      ctx.lineDashOffset = 5 * px; ctx.strokeStyle = so.type === 'cutout' ? '#FF4D8D' : '#4C8DFF'; ctx.stroke(path);
      ctx.setLineDash([]); ctx.lineDashOffset = 0;
      ctx.restore();
    }
    const hds = this.handles();
    const many = hds.length > 60 ? 0.55 : 1; // lots of points: smaller dots
    const xb = this.xformBox();
    if (xb && hds.some((q) => q.kind === 'xf')) {
      ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#4C8DFF'; ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeRect(xb.x0, xb.y0, xb.x1 - xb.x0, xb.y1 - xb.y0); ctx.setLineDash([]);
    }
    const xfDot = (hd: { index: number; x: number; y: number }) => {
      if (XF[hd.index] === 'rot') { dot(hd.x, hd.y, 7, '#35C38A'); return; }
      const r = (hd.index < 4 ? 6 : 5) * px;
      ctx.fillStyle = '#fff'; ctx.fillRect(hd.x - r, hd.y - r, r * 2, r * 2);
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#4C8DFF'; ctx.strokeRect(hd.x - r, hd.y - r, r * 2, r * 2);
    };
    for (const hd of hds) {
      if (hd.kind === 'pt') { const on = this.ptSel ? this.ptSel.has(hd.index) : hd.index === this.lastPoint; dot(hd.x, hd.y, (on ? 7 : 5.5) * many, on ? '#FFB547' : '#4C8DFF'); }
      else if (hd.kind === 'xf') xfDot(hd);
      else if (hd.kind === 'gm') dot(hd.x, hd.y, 6, this.selected.props?.['k' + (hd.index + 1)] ?? '#fff');
      else if (hd.kind === 'g0' || hd.kind === 'g1') dot(hd.x, hd.y, 7, hd.kind === 'g0' ? (this.selected.props?.c0 ?? '#4C8DFF') : (this.selected.props?.c1 ?? '#fff'));
      else if (hd.kind === 'hc') dot(hd.x, hd.y, 6, '#4C8DFF');
    }
    if (this.selected.type === 'gradient' && this.selected.props) {
      const g = this.selected.props, so = this.selected;
      ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#fff'; ctx.setLineDash([5 * px, 4 * px]);
      ctx.beginPath(); ctx.moveTo(g.x0 + so.x, g.y0 + so.y); ctx.lineTo(g.x1 + so.x, g.y1 + so.y); ctx.stroke(); ctx.setLineDash([]);
    }
    // draw-by-points markers
    if (this.pointsDraft) for (const q of this.pointsDraft.pts) dot(q.x, q.y, 5, '#4C8DFF');
    // gradient fill direction
    if (this.fillDrag && this.settings.fill.mode === 'gradient') {
      const a = this.fillDrag.start, b = this.fillDrag.cur;
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      dot(a.x, a.y, 6, this.settings.color); dot(b.x, b.y, 6, this.settings.fill.color2);
    }
    ctx.restore();
  }

  /** Light checkerboard so see-through parts of an object are visible in Object view. */
  private drawChecker(ctx: CanvasRenderingContext2D, m: DOMMatrix, wr: { x: number; y: number; w: number; h: number }) {
    if (!this.checker) {
      const c = new OffscreenCanvas(16, 16);
      const g = c.getContext('2d')!;
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, 16, 16);
      g.fillStyle = '#e9e9ed'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
      this.checker = ctx.createPattern(c, 'repeat');
    }
    ctx.setTransform(m);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(wr.x, wr.y, wr.w, wr.h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.setTransform(m);
    ctx.beginPath(); ctx.rect(wr.x, wr.y, wr.w, wr.h); ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.checker!;
    ctx.fillRect(0, 0, this.stage.width, this.stage.height);
    ctx.restore();
  }
  private checker: CanvasPattern | null = null;

  private drawSelectionBox(ctx: CanvasRenderingContext2D, scale: number, dpr: number) {
    const b = this.objBounds(this.surfaceOf(this.selected) ?? this.selected);
    if (!b) return;
    ctx.lineWidth = 1.5 * dpr / scale;
    ctx.setLineDash([6 * dpr / scale, 4 * dpr / scale]);
    ctx.strokeStyle = '#2f6df6';
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.setLineDash([]);
  }

  /** Bounds of drawn pixels of an object's drawings (approximate, tile-based). */
  objBounds(o: Obj) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    walkFlat(o, (d) => {
      if (d.type !== 'drawing') {
        const ob = this.ownBounds(d);
        if (ob) { x0 = Math.min(x0, ob.x0); y0 = Math.min(y0, ob.y0); x1 = Math.max(x1, ob.x1); y1 = Math.max(y1, ob.y1); }
        return;
      }
      const b = this.layers.get(d.id)?.bounds();
      if (!b) return;
      x0 = Math.min(x0, b.x0 + d.x); y0 = Math.min(y0, b.y0 + d.y);
      x1 = Math.max(x1, b.x1 + d.x); y1 = Math.max(y1, b.y1 + d.y);
    });
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }

  /** For solo: a copy of the tree with everything but the solo object's branch hidden. */
  private soloTree(): Obj {
    const r = cloneObj(this.root);
    const keep = this.solo!;
    walk(r, (o) => { if (!keep.has(o.id)) o.visible = false; else o.visible = true; });
    // objects inside the solo object keep their own eye state
    const target = findObj(r, [...keep][keep.size - 1]);
    if (target) {
      const orig = findObj(this.root, target.id)!;
      const restore = (a: Obj, b: Obj) => { a.children.forEach((c, i) => { c.visible = b.children[i].visible; restore(c, b.children[i]); }); };
      restore(target, orig);
    }
    // the hidden siblings shouldn't hide ancestors' content needed for clipping: ancestors stay visible
    return r;
  }

  // ---------- tools ----------
  /** Small screens: the object panel slides up from the bottom. */
  private toggleSheet() { this.el.classList.toggle('sheet'); }

  private toolClick(tool: Tool, btn: HTMLElement) {
    if (this.settings.tool === tool) {
      if (tool === 'pen') this.penMenu(btn);
      if (tool === 'eraser') this.eraserMenu(btn);
    } else this.setTool(tool);
  }

  setTool(t: Tool) {
    if (t !== 'lasso') this.dropFloating();
    if (t !== 'shape' || this.settings.shape !== 'points') this.finishPoints();
    if (t !== 'lasso') this.ptSel = null;
    this.settings.tool = t;
    this.saveSettings();
    this.refreshTools();
    this.updateLassoBar();
    this.requestRender();
  }

  /** The eraser is greyed out while it can't do anything. */
  private eraserState() { const s = this.selected; this.toolBtns.eraser?.classList.toggle('dim', s.type !== 'drawing' && !ERASABLE.includes(s.type)); }

  private refreshTools() {
    if (!this.colorBtn) return; // a pen tip finished loading before the editor is on screen
    const t = this.settings.tool;
    for (const [k, b] of Object.entries(this.toolBtns)) if (k !== 'objectView') b.classList.toggle('active', k === t);
    this.toolBtns.pen.innerHTML = (icons as Record<string, string>)[this.brush().icon] ?? icons.brush;
    const caret = '<svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>';
    this.shapeBtn.innerHTML = icons[this.settings.shape] + caret + (this.settings.straighten.on || this.settings.clean.on
      ? `<span class="tb-dot" title="${[this.settings.straighten.on && 'Straighten every stroke', this.settings.clean.on && 'Clean curves'].filter(Boolean).join(' and ')} on"></span>` : '');
    this.eraserState();
    this.symBtn.classList.toggle('on', this.settings.symmetry.mode !== 'off');
    this.symBtn.innerHTML = this.settings.symmetry.mode === 'radial' ? icons.radial : icons.symmetry;
    this.perBtn.classList.toggle('on', this.settings.perspective.mode !== 0);
    this.colorBtn.style.setProperty('--c', this.settings.color);
    this.stage.style.cursor = t === 'move' ? 'move' : t === 'picker' || t === 'fill' ? 'copy' : 'crosshair';
  }

  /** The current brush definition. */
  brush(): BrushDef {
    return allBrushes().find((b) => b.id === this.settings.pen) ?? BUILTIN_BRUSHES[0];
  }

  penSettings(def = this.brush()): PenSettings {
    let s = this.settings.pens[def.id];
    if (!s) { s = { ...def.defaults }; this.settings.pens[def.id] = s; }
    return s;
  }

  /** Changes the pen. With the Pixel pen the eraser takes whole pixels too, until another pen is picked. */
  private pickPen(id: string) {
    const s = this.settings, was = s.pen;
    s.pen = id;
    if (id === PIXEL_PEN && was !== id && s.eraserKind !== 'pixel') { s.pixel.eraser = s.eraserKind; s.eraserKind = 'pixel'; }
    else if (id !== PIXEL_PEN && was === PIXEL_PEN && s.eraserKind === 'pixel') s.eraserKind = s.pixel.eraser ?? 'pressure';
    this.saveSettings(); this.refreshTools(); this.requestRender();
  }

  private gridCells(): GridCells {
    const p = this.settings.pixel, size = this.penSettings(BUILTIN_BRUSHES.find((b) => b.id === PIXEL_PEN)!).size;
    return { size: Math.max(p.hex ? 4 : 1, Math.min(PIXEL_MAX, Math.round(size))), hex: p.hex, wide: p.wide };
  }
  /** Whether the current tool works on the pixel grid. */
  private onGrid() {
    const s = this.settings;
    return s.tool === 'eraser' ? s.eraserKind === 'pixel' : (s.tool === 'pen' || s.tool === 'shape' || s.tool === 'fill') && s.pen === PIXEL_PEN;
  }

  /** The settings of the pixel grid, shared by the Pixel pen and the pixel eraser. */
  private pixelSettings(): HTMLElement {
    const s = this.settings.pixel, pen = this.penSettings(BUILTIN_BRUSHES.find((b) => b.id === PIXEL_PEN)!);
    const box = h('div', { class: 'pixel-set' }), note = h('p', { class: 'pm-note' });
    const changed = () => {
      const g = this.gridCells(), w = this.meta.width / g.size, hh = this.meta.height / (g.hex ? g.size * Math.sqrt(3) / 2 : g.size);
      note.textContent = `This canvas is about ${Math.ceil(w)} × ${Math.ceil(hh)} pixels of this size.` + (g.size * this.viewScale() < GRID_MIN ? ' The grid shows when you zoom in.' : '');
      this.saveSettings(); this.requestRender();
    };
    const draw = () => {
      box.replaceChildren(
        seg([['sq', 'Squares'], ['hex', 'Hexagons']], s.hex ? 'hex' : 'sq', (v) => { s.hex = v === 'hex'; if (s.hex) { s.wide |= 1; pen.size = Math.max(4, pen.size); } changed(); draw(); }),
        slider('Pixel size', pen.size, s.hex ? 4 : 1, PIXEL_MAX, 1, (v) => { pen.size = v; changed(); }, (v) => v + ' px'),
        slider('Pen width', s.wide, 1, s.hex ? 9 : 10, s.hex ? 2 : 1, (v) => { s.wide = v; changed(); }, (v) => v + (v === 1 ? ' pixel' : ' pixels')),
        toggle('Show the grid', s.grid, (v) => { s.grid = v; changed(); }), note);
    };
    draw(); changed();
    return box;
  }

  private gridPicture: { key: string; c: OffscreenCanvas } | null = null;
  /** Draws the pixel grid over the canvas while a tool uses it. Kept as a picture, so drawing stays quick. */
  private drawPixelGrid(ctx: CanvasRenderingContext2D, m: DOMMatrix, scale: number, dpr: number) {
    const o = this.selected;
    if (!this.settings.pixel.grid || !this.onGrid() || (o.type !== 'drawing' && !(this.settings.tool === 'eraser' && ERASABLE.includes(o.type))) || this.surfaceOf(o)) return;
    const g = this.gridCells();
    if (g.size * scale / dpr < GRID_MIN) return;
    const w = ctx.canvas.width, hh = ctx.canvas.height, W = this.meta.width, H = this.meta.height;
    const key = [m.a, m.b, m.c, m.d, m.e, m.f, w, hh, W, H, g.size, g.hex, o.x, o.y].join();
    if (this.gridPicture?.key !== key) {
      const c = this.gridPicture && this.gridPicture.c.width === w && this.gridPicture.c.height === hh ? this.gridPicture.c : new OffscreenCanvas(w, hh);
      const x = c.getContext('2d')!, inv = m.inverse();
      x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, hh); x.setTransform(m);
      const b = boxOf([[0, 0], [w, 0], [0, hh], [w, hh]].map(([a, d]) => new DOMPoint(a, d).matrixTransform(inv)));
      x.beginPath(); x.rect(0, 0, W, H); x.clip(); x.translate(o.x, o.y); x.beginPath();
      gridPath(x, g, Math.max(0, b.x0) - o.x, Math.max(0, b.y0) - o.y, Math.min(W, b.x1) - o.x, Math.min(H, b.y1) - o.y);
      x.lineWidth = dpr / scale; x.strokeStyle = 'rgba(118,128,150,0.42)'; x.stroke();
      this.gridPicture = { key, c };
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(this.gridPicture.c, 0, 0); ctx.restore();
  }

  private penMenu(anchor: HTMLElement) {
    const box = h('div', { class: 'pen-menu' });
    let close = () => {};
    const item = (b: BrushDef) => {
      const row = h('div', { class: 'pm-row' },
        h('button', {
          class: 'pm-item' + (b.id === this.settings.pen ? ' active' : ''),
          onclick: () => { this.pickPen(b.id); draw(); },
        }, h('span', { class: 'ic', html: (icons as Record<string, string>)[b.icon] ?? icons.brush }), h('span', { class: 'pm-name' }, b.name), h('span', { class: 'pm-desc' }, b.desc)),
        b.id === PIXEL_PEN ? null : h('button', { class: 'pm-edit', title: b.custom ? 'Edit brush' : 'Make an editable copy', html: b.custom ? icons.edit : icons.duplicate,
          onclick: () => { close(); this.openBrushEditor(b.custom ? b : null, b); } }));
      return row;
    };
    const draw = () => {
      const all = allBrushes();
      const custom = all.filter((b) => b.custom);
      box.replaceChildren(
        h('div', { class: 'menu-head' }, 'Pens'),
        h('div', { class: 'pm-list' }, ...BUILTIN_BRUSHES.slice(0, 13).map(item)),
        h('div', { class: 'menu-head' }, 'Downloaded brushes'),
        h('div', { class: 'pm-list' }, ...BUILTIN_BRUSHES.slice(13).map(item)),
        h('div', { class: 'menu-head' }, 'Custom brushes'),
        custom.length ? h('div', { class: 'pm-list' }, ...custom.map(item)) : h('p', { class: 'pm-note' }, 'None yet. Make one from scratch, copy a pen with its copy button, or import a brush file (.sketchbrush, GIMP .gbr) or a tip image.'),
        h('button', { class: 'btn small full', onclick: () => { close(); this.openBrushEditor(null); } }, h('span', { class: 'ic', html: icons.plus }), 'New custom brush'),
      );
    };
    draw();
    close = popover(anchor, box, 'right');
  }

  private openBrushEditor(def: BrushDef | null, copyFrom?: BrushDef) {
    brushEditor(def, copyFrom ?? null, this.settings.color, (saved) => {
      if (saved) { this.pickPen(saved.id); if (!this.settings.pens[saved.id]) this.settings.pens[saved.id] = { ...saved.defaults }; }
      else if (!allBrushes().some((b) => b.id === this.settings.pen)) this.pickPen('pen');
      this.saveSettings(); this.refreshTools();
    });
  }

  private penEditMenu(anchor: HTMLElement) {
    const def = this.brush();
    const s = this.penSettings(def);
    let close = () => {};
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, h('span', { class: 'ic', html: (icons as Record<string, string>)[def.icon] ?? icons.brush }), def.name + ' settings'),
      ...(def.id === PIXEL_PEN ? [this.pixelSettings()] : [slider('Size', s.size, 1, 300, 1, (v) => { s.size = v; this.saveSettings(); }, (v) => v + ' px')]),
      slider(def.mode === 'shade' || def.mode === 'light' ? 'Strength' : 'Opacity', Math.round(s.opacity * 100), 1, 100, 1, (v) => { s.opacity = v / 100; this.saveSettings(); }, (v) => v + '%'),
      slider('Smoothing', Math.round(s.smoothing * 100), 0, 100, 1, (v) => { s.smoothing = v / 100; this.saveSettings(); }, (v) => v + '%'),
    );
    if ((def.mode === 'shade' || def.mode === 'light') && !def.custom) {
      const tint = this.settings.tints[def.id] ?? (this.settings.tints[def.id] = { on: false, amount: def.tintAmount });
      box.append(
        toggle('Tint with the current colour', tint.on, (v) => { tint.on = v; this.saveSettings(); }),
        slider('Tint amount', Math.round(tint.amount * 100), 0, 100, 1, (v) => { tint.amount = v / 100; this.saveSettings(); }, (v) => v + '%'),
      );
    }
    box.append(
      h('div', { class: 'pm-btns' },
        h('button', { class: 'btn small', onclick: () => { Object.assign(s, def.defaults); if (def.id === PIXEL_PEN) Object.assign(this.settings.pixel, { hex: false, wide: 1, grid: true }); this.saveSettings(); this.requestRender(); close(); toast('Pen reset'); } }, 'Reset'),
        def.id === PIXEL_PEN ? null : h('button', { class: 'btn small', onclick: () => { close(); this.openBrushEditor(def.custom ? def : null, def); } }, def.custom ? 'Edit brush…' : 'Copy to custom…')),
    );
    if (def.credit) box.append(h('p', { class: 'pm-note' }, def.credit));
    close = popover(anchor, box, 'right');
  }

  private shapeMenu(anchor: HTMLElement) {
    const items: [ShapeKind, string][] = [['circle', 'Circle'], ['ellipse', 'Ellipse'], ['square', 'Square'], ['line', 'Straight line'], ['points', 'Draw by points']];
    let close = () => {};
    const st = this.settings.straighten, cl = this.settings.clean;
    const reopen = () => { close(); this.shapeMenu(anchor); };
    const box = h('div', { class: 'shape-menu' }, h('div', { class: 'menu-head' }, 'Shapes'));
    for (const [k, label] of items) {
      box.append(h('button', {
        class: 'menu-item' + (this.settings.tool === 'shape' && this.settings.shape === k ? ' active' : ''),
        onclick: () => { this.settings.shape = k; this.setTool('shape'); close(); },
      }, h('span', { class: 'mi-ic', html: icons[k] }), label));
      if (k === 'line') {
        const opts = h('div', { class: 'sub-opts' + (st.on ? '' : ' collapsed') },
          toggle('Snap angle to 15°', st.snapAngle, (v) => { st.snapAngle = v; this.saveSettings(); }),
          toggle('Leave curves alone', st.leaveCurves, (v) => { st.leaveCurves = v; this.saveSettings(); }),
          toggle('Taper the ends', st.taper, (v) => { st.taper = v; this.saveSettings(); }));
        box.append(h('div', { class: 'sub-toggle' }, toggle('Straighten every stroke', st.on, (v) => {
          st.on = v; this.saveSettings(); this.refreshTools(); opts.classList.toggle('collapsed', !v);
          if (v && this.settings.tool !== 'pen') this.setTool('pen');
          if (v && cl.on) { st.leaveCurves = true; this.saveSettings(); reopen(); toast('Straight strokes become lines, curved ones become clean curves'); return; }
          toast(v ? 'Every pen stroke becomes a straight line' : 'Straighten off');
        })), opts);
        const cOpts = h('div', { class: 'sub-opts' + (cl.on ? '' : ' collapsed') },
          slider('Cleanup', Math.round(cl.amount * 100), 0, 100, 1, (v) => { cl.amount = v / 100; this.saveSettings(); }, (v) => v + '%'),
          toggle('Keep corners', cl.keepCorners, (v) => { cl.keepCorners = v; this.saveSettings(); }));
        box.append(h('div', { class: 'sub-toggle' }, toggle('Clean curves', cl.on, (v) => {
          cl.on = v; this.saveSettings(); this.refreshTools(); cOpts.classList.toggle('collapsed', !v);
          if (v && this.settings.tool !== 'pen') this.setTool('pen');
          // both on: straight strokes are straightened, the rest cleaned
          if (v && st.on) { st.leaveCurves = true; this.saveSettings(); reopen(); toast('Straight strokes become lines, curved ones become clean curves'); return; }
          toast(v ? 'Every pen stroke becomes a clean curve' : 'Clean curves off');
        })), cOpts);
      }
      if (k === 'points') {
        box.append(h('div', { class: 'sub-opts' }, slider('Curve smoothness', Math.round(this.settings.pointsSmooth * 100), 0, 100, 1,
          (v) => { this.settings.pointsSmooth = v / 100; this.saveSettings(); this.redrawPoints(); }, (v) => v + '%')),
          h('p', { class: 'pm-note' }, 'Tap to place points. Double-tap to finish.'));
      }
    }
    close = popover(anchor, box, 'below');
  }

  private fillMenuShut = 0;
  private fillMenu(anchor: HTMLElement) {
    const f = this.settings.fill;
    const put = (v: Record<string, any>) => { const { c1, ...rest } = v; if (c1) f.color2 = c1; f.grad = { ...f.grad, ...rest }; this.saveSettings(); };
    const all = () => ({ ...f.grad, c0: this.settings.color, c1: f.color2 });
    const gradRow = h('div', { class: f.mode === 'gradient' ? '' : 'hidden' }, h('p', { class: 'pm-note' }, 'It starts with the colour you are drawing with.'), gradientEditor({
      get: all, live: put, save: (_l, v) => put(v), fixedStart: true, next: () => this.nextStopColor(all()),
      pick: (sw, color, key, _l, show) => popover(sw, colorMenu(color, (c) => { show(c); put({ [key]: c }); }, () => {}), 'below', () => { this.fillMenuShut = performance.now(); setTimeout(() => { if (!document.querySelector('.popover') && this.settings.tool === 'fill' && !this.fillDrag) this.fillMenu(anchor); }); }),
    }));
    const seg = h('div', { class: 'seg' },
      ...(['color', 'gradient'] as const).map((m) => h('button', {
        class: 'seg-btn' + (f.mode === m ? ' active' : ''),
        onclick: (e: Event) => {
          f.mode = m; this.saveSettings();
          seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          (e.currentTarget as HTMLElement).classList.add('active');
          gradRow.classList.toggle('hidden', m !== 'gradient');
        },
      }, m === 'color' ? 'Colour fill' : 'Gradient fill')));
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, 'Fill'), seg, gradRow,
      toggle('Fill as a Shape you can change later', f.asShape, (v) => { f.asShape = v; this.saveSettings(); }),
      slider('Tolerance', f.tolerance, 0, 128, 1, (v) => { f.tolerance = v; this.saveSettings(); }, (v) => String(v)),
      slider('Grow under lines', f.grow, 0, 6, 1, (v) => { f.grow = v; this.saveSettings(); }, (v) => v + ' px'),
      slider('Close gaps', f.gap, 0, 40, 1, (v) => { f.gap = v; this.saveSettings(); }, (v) => v ? 'up to ' + v + ' px' : 'Off'),
      h('p', { class: 'pm-note' }, 'Tap an area to fill it on the selected Drawing. As a Shape, the fill goes behind the lines and can be recoloured, reshaped or given a Pattern; off paints it right into the Drawing. For a gradient, press and drag from where the colour starts to where the end colour is.'));
    popover(anchor, box, 'below', () => { this.fillMenuShut = performance.now(); });
  }

  private symmetryMenu(anchor: HTMLElement) {
    const sy = this.settings.symmetry;
    let close = () => {};
    const set = (m: 'off' | 'line' | 'radial') => { sy.mode = m; this.saveSettings(); this.refreshTools(); this.requestRender(); close(); };
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, 'Symmetry'),
      h('div', { class: 'seg' },
        h('button', { class: 'seg-btn' + (sy.mode === 'off' ? ' active' : ''), onclick: () => set('off') }, 'Off'),
        h('button', { class: 'seg-btn' + (sy.mode === 'line' ? ' active' : ''), onclick: () => set('line') }, 'Line'),
        h('button', { class: 'seg-btn' + (sy.mode === 'radial' ? ' active' : ''), onclick: () => set('radial') }, 'Radial')),
      slider('Line angle', sy.angle, 0, 179, 1, (v) => { sy.angle = v; this.saveSettings(); this.requestRender(); }, (v) => v + '°'),
      slider('Radial repeats', sy.count, 2, 24, 1, (v) => { sy.count = v; this.saveSettings(); this.requestRender(); }, (v) => String(v)),
      h('button', { class: 'btn small', onclick: () => { this.symCenter = { x: this.meta.width / 2, y: this.meta.height / 2 }; this.requestRender(); } }, 'Centre on canvas'),
      h('p', { class: 'pm-note' }, 'Drag the blue dot to move the symmetry. Drag the small square at the end of the line to rotate it.'));
    close = popover(anchor, box, 'below');
  }

  private perspectiveMenu(anchor: HTMLElement) {
    const pe = this.settings.perspective;
    let close = () => {};
    const set = (m: Settings['perspective']['mode']) => {
      pe.mode = m;
      if (m === 'free' && this.vps.length < 5) this.vps.push({ x: this.meta.width * 0.3, y: this.meta.height * 0.4 }, { x: this.meta.width * 0.7, y: this.meta.height * 0.4 });
      this.saveSettings(); this.refreshTools(); this.requestRender(); close();
    };
    const pts = (n: number) => { if (n > 0) this.vps.push({ x: this.meta.width * (0.2 + 0.6 * Math.random()), y: this.meta.height * (0.2 + 0.6 * Math.random()) }); else if (this.vps.length > 5) this.vps.pop(); this.requestRender(); };
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, 'Perspective guides'),
      h('div', { class: 'seg' },
        h('button', { class: 'seg-btn' + (pe.mode === 0 ? ' active' : ''), onclick: () => set(0) }, 'Off'),
        h('button', { class: 'seg-btn' + (pe.mode === 1 ? ' active' : ''), onclick: () => set(1) }, '1-point'),
        h('button', { class: 'seg-btn' + (pe.mode === 2 ? ' active' : ''), onclick: () => set(2) }, '2-point'),
        h('button', { class: 'seg-btn' + (pe.mode === 3 ? ' active' : ''), onclick: () => set(3) }, '3-point')),
      h('div', { class: 'seg' },
        h('button', { class: 'seg-btn' + (pe.mode === 'free' ? ' active' : ''), onclick: () => set('free') }, 'Any points'),
        h('button', { class: 'seg-btn' + (pe.mode === 'sphere' ? ' active' : ''), onclick: () => set('sphere') }, 'Spherical')),
      pe.mode === 'free' ? h('div', { class: 'pm-btns' }, h('button', { class: 'btn small', onclick: () => pts(1) }, 'Add a point'), h('button', { class: 'btn small', onclick: () => pts(-1) }, 'Remove the last')) : null,
      h('p', { class: 'pm-note' }, 'Guide lines only: they are never drawn or exported. Drag a vanishing point to move it. With "Straighten every stroke" on, lines snap towards the nearest vanishing point.'));
    close = popover(anchor, box, 'below');
  }

  private eraserMenu(anchor: HTMLElement) {
    const s = this.settings.eraser, size = h('div');
    const kind = () => size.replaceChildren(this.settings.eraserKind === 'pixel' ? this.pixelSettings() : slider('Size', s.size, 1, 300, 1, (v) => { s.size = v; this.saveSettings(); }, (v) => v + ' px'));
    kind();
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, 'Eraser'),
      seg([['hard', 'Hard'], ['soft', 'Soft'], ['pressure', 'Pressure'], ['pixel', 'Pixels']], this.settings.eraserKind, (v) => { this.settings.eraserKind = v as Settings['eraserKind']; this.saveSettings(); kind(); this.requestRender(); }),
      size,
      slider('Strength', Math.round(s.opacity * 100), 1, 100, 1, (v) => { s.opacity = v / 100; this.saveSettings(); }, (v) => v + '%'),
      h('p', { class: 'pm-note' }, 'Erases the selected object. On Text, Images, Shapes, fills and Effects it only hides parts, so they stay editable: see “Erased parts” in their settings.'),
    );
    popover(anchor, box, 'right');
  }

  /**
   * Swipe on the colour circle: left/right changes saturation, up/down changes lightness (up = lighter),
   * whichever way the finger or pen first goes. A tap without moving opens the colour menu.
   */
  private colorSwipe(btn: HTMLElement) {
    btn.style.touchAction = 'none';
    let d: { id: number; x: number; y: number; axis: '' | 'x' | 'y'; hsl: [number, number, number] } | null = null;
    const readout = h('div', { class: 'color-swipe' });
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: '', hsl: rgbToHsl(...hexToRgb(this.settings.color)) };
      try { btn.setPointerCapture(e.pointerId); } catch { /* gone */ }
      e.preventDefault();
    });
    btn.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.axis) {
        if (Math.hypot(dx, dy) < 8) return;
        d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        // start from where the finger is now, so the colour doesn't jump
        d.x = e.clientX; d.y = e.clientY;
        btn.parentElement?.append(readout);
        return;
      }
      const [hh, ss, ll] = d.hsl;
      const k = 1 / 160; // a full change over 160 px
      const ns = d.axis === 'x' ? Math.max(0, Math.min(1, ss + dx * k)) : ss;
      const nl = d.axis === 'y' ? Math.max(0, Math.min(1, ll - dy * k)) : ll;
      this.settings.color = rgbToHex(...hslToRgb(hh, ns, nl));
      this.refreshTools();
      const r = btn.getBoundingClientRect();
      readout.textContent = d.axis === 'x' ? `Saturation ${Math.round(ns * 100)}%` : `Lightness ${Math.round(nl * 100)}%`;
      readout.style.left = (r.right + 12) + 'px'; readout.style.top = (r.top + r.height / 2 - 14) + 'px';
      readout.style.setProperty('--c', this.settings.color);
    });
    const end = (e: PointerEvent, cancel: boolean) => {
      if (!d || e.pointerId !== d.id) return;
      const swiped = !!d.axis;
      d = null;
      readout.remove();
      if (swiped) { pushRecent(this.settings.color); this.saveSettings(); }
      else if (!cancel) this.openColorMenu();
    };
    btn.addEventListener('pointerup', (e) => end(e, false));
    btn.addEventListener('pointercancel', (e) => end(e, true));
  }

  private openColorMenu() {
    const menu = colorMenu(this.settings.color, (c) => {
      this.settings.color = c;
      this.refreshTools();
    }, (c) => { pushRecent(c); this.saveSettings(); });
    popover(this.colorBtn, menu, 'right');
  }

  // ---------- input ----------
  private bindInput() {
    const s = this.stage;
    s.addEventListener('pointerdown', (e) => { if (this.playing) { this.stopPlay(); return; } this.onDown(e); });
    s.addEventListener('pointermove', (e) => this.onMove(e));
    s.addEventListener('pointerup', (e) => this.onUp(e));
    s.addEventListener('pointercancel', (e) => this.onUp(e, true));
    s.addEventListener('contextmenu', (e) => e.preventDefault());
    s.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.local(e);
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
        this.zoomAt(p.x, p.y, k);
      } else {
        this.view = new DOMMatrix().translate(-e.deltaX, 0).multiply(this.view);
        this.viewMoved();
      }
    }, { passive: false });
    this.onKey = this.onKey.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    this.onVis = this.onVis.bind(this);
    document.addEventListener('visibilitychange', this.onVis);
  }

  private onVis() { if (document.visibilityState === 'hidden') this.save(); }

  private onKey(e: KeyboardEvent) {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === 'c' || k === 'x') && this.floating) { e.preventDefault(); this.copySelection(k === 'x'); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'v' && clipboard) { e.preventDefault(); this.pasteSelection(); return; }
    if ((k === 'delete' || k === 'backspace') && (this.floating || this.ptSel)) { e.preventDefault(); this.deleteFloating(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'd' && this.floating) { e.preventDefault(); this.duplicateFloating(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === ' ') { this.spaceDown = true; this.stage.style.cursor = 'grab'; e.preventDefault(); }
    else if (k === 'b') this.setTool('pen');
    else if (k === 'e') this.setTool('eraser');
    else if (k === 'i') this.setTool('picker');
    else if (k === 'v') this.setTool('move');
    else if (k === 'l') this.setTool('lasso');
    else if (k === 's') this.setTool('shape');
    else if (k === 'g') this.setTool('fill');
    else if (k === 'enter' && this.anim && !this.floating && !this.pointsDraft) { if (this.playing) this.stopPlay(); else this.play(); }
    else if (k === 'enter') { this.finishPoints(); this.dropFloating(); }
    else if (this.paged && (k === 'arrowleft' || k === ',')) this.frameBox?.step(-1);
    else if (this.paged && (k === 'arrowright' || k === '.')) this.frameBox?.step(1);
    else if (k === '0') this.fit();
    else if (k === 'escape' && (this.floating || this.pointsDraft || this.outlineFor)) { this.dropFloating(); this.finishPoints(); this.outlineFor = null; }
    else if (k === 'escape' && this.exportView) this.setExportView(false);
    else if (k === 'escape' && this.objectViewId) this.setObjectView(null);
    else if (k === 'o') this.setObjectView(this.objectViewId ? null : this.selectedId);
    else if (k === '[') this.bumpSize(-1);
    else if (k === ']') this.bumpSize(1);
  }

  private onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') { this.spaceDown = false; this.refreshTools(); }
  }

  private bumpSize(dir: number) {
    const g = this.onGrid(), s = g ? this.penSettings(BUILTIN_BRUSHES.find((b) => b.id === PIXEL_PEN)!) : this.settings.tool === 'eraser' ? this.settings.eraser : this.penSettings();
    s.size = Math.max(g && this.settings.pixel.hex ? 4 : 1, Math.min(g ? PIXEL_MAX : 300, Math.round(s.size * (dir > 0 ? 1.2 : 1 / 1.2)) + (dir > 0 ? 1 : 0)));
    this.saveSettings();
    if (g) this.requestRender();
    toast('Size ' + s.size + ' px');
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private toDoc(x: number, y: number) {
    return new DOMPoint(x, y).matrixTransform(this.view.inverse());
  }

  zoomAt(x: number, y: number, k: number) {
    const cur = Math.hypot(this.view.a, this.view.b);
    const nk = Math.max(0.03, Math.min(40, cur * k)) / cur;
    this.view = new DOMMatrix().translate(x, y).scale(nk, nk).translate(-x, -y).multiply(this.view);
    this.viewMoved();
  }

  private onDown(e: PointerEvent) {
    if (e.pointerType === 'touch') { this.touchDown(e); return; }
    // the pen (or mouse) always wins over fingers resting on the screen
    this.gesture = null;
    this.capture(e.pointerId);
    const p = this.local(e);
    if (e.pointerType === 'mouse' && (e.button === 1 || (e.button === 0 && this.spaceDown))) {
      this.pan = { pointerId: e.pointerId, x: p.x, y: p.y, view0: this.view };
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.exportView) return;
    const d = this.toDoc(p.x, p.y);
    // symmetry and perspective handles can be dragged with any tool
    const hd = this.handleAt(p.x, p.y);
    if (hd?.kind === 'xf') { this.xformStart(e.pointerId, XF[hd.index], d); return; }
    if (hd) { this.handleDrag = { pointerId: e.pointerId, ...hd, before: ['pt', 'g0', 'g1', 'gm', 'hc'].includes(hd.kind) ? cloneObj(this.root) : undefined }; return; }
    // pen buttons: eraser end / eraser button = erase, barrel button = colour picker
    let tool = this.settings.tool;
    if (e.pointerType === 'pen' && (e.buttons & 32)) tool = 'eraser';
    else if (e.pointerType === 'pen' && (e.buttons & 2)) tool = 'picker';

    // the tap that closes the Fill menu doesn't fill as well
    if (tool === 'fill' && performance.now() - this.fillMenuShut < 80) return;
    if (tool === 'picker') { this.pickColor(d.x, d.y); return; }
    const host = this.surfaceOf(this.selected);
    if (host && tool !== 'move') { this.surfaceDown(e, host, tool, d); return; }
    if (tool === 'move') { this.startMove(e, d); return; }
    if (tool === 'lasso') { this.lassoDown(e, d); return; }
    if (tool === 'fill') { this.fillDrag = { pointerId: e.pointerId, start: d, cur: d }; return; }
    if (this.outlineFor && (tool === 'pen' || tool === 'shape')) { this.outlineDown(e, d); return; }
    if (tool === 'shape') {
      if (this.settings.shape === 'points') { this.pointsTap(d); return; }
      if (this.startStroke(e, false, d, true)) this.shapeDraft = { start: d };
      return;
    }
    this.startStroke(e, tool === 'eraser', d);
  }

  private capture(id: number) {
    try { this.stage.setPointerCapture(id); } catch { /* pointer already gone */ }
  }

  private pressure(e: PointerEvent) {
    if (e.pointerType === 'mouse') return 1;
    return e.pressure > 0 ? e.pressure : 0.5;
  }

  /** The Drawing new paint goes into, or null (with a hint) if none is selected. */
  private paintTarget(what = 'draw on'): Obj | null {
    const o = this.selected;
    if (o.type !== 'drawing') { toast(`Select a Drawing to ${what} (or add one with +)`); return null; }
    if (this.lockedBy(o)) { toast(`“${this.lockedBy(o)!.name}” is locked`); return null; }
    if (this.objectViewId !== o.id && this.isHidden(o)) { toast('This Drawing is hidden: show it to draw on it'); return null; }
    return o;
  }

  /** The object itself or the nearest parent that is locked, if any. */
  private lockedBy(o: Obj): Obj | null {
    let c: Obj | null = o;
    while (c) { if (c.locked) return c; c = findParent(this.root, c.id); }
    return null;
  }

  /** Hidden itself, or hidden by a parent it is not protected from. */
  private isHidden(o: Obj): boolean {
    if (!o.visible) return true;
    let c = o, protectedFrom = o.ignoreParentHide;
    for (let par = findParent(this.root, c.id); par; c = par, par = findParent(this.root, c.id)) {
      if (!par.visible && !protectedFrom) return true;
      protectedFrom = protectedFrom || par.ignoreParentHide;
    }
    return false;
  }

  /** `mask`: the eraser works on an object that isn't a Drawing, so it draws into the object's erase mask. */
  private newStroke(o: Obj, erase: boolean, mask = false) {
    const id = mask ? eraseId(o.id) : o.id;
    let layer = this.layers.get(id)!;
    if (!layer) { layer = new TileLayer(); this.layers.set(id, layer); }
    const before = new Map<string, TileCanvas | null>();
    let def = erase ? { ...ERASER, ...ERASERS[this.settings.eraserKind] } : this.brush();
    if (mask) def = { ...def, mode: 'paint' };
    if (erase ? this.settings.eraserKind === 'pixel' : def.id === PIXEL_PEN) def = { ...def, grid: this.gridCells() };
    const tint = this.settings.tints[def.id];
    if (!def.custom && tint) def = { ...def, tint: tint.on, tintAmount: tint.amount };
    // Even line thickness: every line of this Drawing is exactly as thick as the pen says
    if (o.props?.even && !erase) def = { ...def, sizePressure: 0, sizeJitter: 0 };
    const onIt = !!this.surfaceOf(o), scaled = (s: PenSettings) => { if (onIt) s.size *= this.surfScale; return s; };
    const stroke = new Stroke(
      def,
      scaled(erase ? { ...this.settings.eraser } : { ...this.penSettings(def) }),
      mask ? '#000000' : this.settings.color,
      {
        layer, beforeTouch: (key, existed) => { if (!before.has(key)) before.set(key, existed ? snapshotBefore(layer.tiles.get(key)!) : null); },
        sample: def.mode === 'shade' || def.mode === 'light' ? this.belowSampler(o) : undefined,
      },
    );
    stroke.mirrors = this.mirrorsFor(o);
    if (erase && def.grid) stroke.settings.smoothing = 0;
    return { stroke, before };
  }

  /** Snapshot of the picture (visible part of the working area) for the shadow and light pens. */
  private belowSampler(o: Obj): (x: number, y: number, r: number) => [number, number, number] | null {
    if (this.surfaceOf(o)) return () => null;
    const env = this.envNoStroke();
    const wr = workRect(env);
    const r = this.stage.getBoundingClientRect();
    const inv = this.view.inverse();
    const pts = [[0, 0], [r.width, 0], [0, r.height], [r.width, r.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(inv));
    const x0 = Math.max(wr.x, Math.floor(Math.min(...pts.map((p) => p.x)))), y0 = Math.max(wr.y, Math.floor(Math.min(...pts.map((p) => p.y))));
    const x1 = Math.min(wr.x + wr.w, Math.ceil(Math.max(...pts.map((p) => p.x)))), y1 = Math.min(wr.y + wr.h, Math.ceil(Math.max(...pts.map((p) => p.y))));
    if (x1 <= x0 || y1 <= y0) return () => null;
    const sc = Math.min(1, Math.sqrt(4e6 / ((x1 - x0) * (y1 - y0))));
    const w = Math.max(1, Math.round((x1 - x0) * sc)), hh = Math.max(1, Math.round((y1 - y0) * sc));
    const c = new OffscreenCanvas(w, hh);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    new Renderer().render(ctx, new DOMMatrix().scale(sc, sc).translate(-x0, -y0), w, hh, this.root,
      { ...env, exporting: false, clipToCanvas: false, stroke: null });
    const d = ctx.getImageData(0, 0, w, hh).data;
    return (lx, ly, rad) => {
      // average over a few points inside the dab
      const cx = (lx + o.x - x0) * sc, cy = (ly + o.y - y0) * sc, rr = Math.max(0.5, rad * sc * 0.5);
      let rs = 0, gs = 0, bs = 0, n = 0;
      for (const [dx, dy] of [[0, 0], [rr, 0], [-rr, 0], [0, rr], [0, -rr]]) {
        const ix = Math.round(cx + dx), iy = Math.round(cy + dy);
        if (ix < 0 || iy < 0 || ix >= w || iy >= hh) continue;
        const i = (iy * w + ix) * 4;
        if (d[i + 3] < 10) continue;
        rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++;
      }
      return n ? [rs / n, gs / n, bs / n] : null;
    };
  }

  /** Pen down while the selected object is on the surface of a 3D object. */
  private surfaceDown(e: PointerEvent, host: Obj, tool: Tool, d: DOMPoint) {
    if (!get3D()) { toast('3D is still loading, try again in a moment'); return; }
    if (tool === 'lasso' || (tool === 'shape' && this.settings.shape === 'points')) { toast('This tool only works on the flat canvas, not on a 3D surface'); return; }
    const q = this.toSurface(host, d);
    if (!q) { toast(`Draw on “${host.name}”: its surface is the paper for this object`); return; }
    this.surfScale = this.surfaceDensity(host, d, q);
    this.surf = { pointerId: e.pointerId, host, n: this.history.size, erase: tool === 'eraser', last: q, screen: d };
    if (tool === 'fill') { this.fillAt(q, q); this.surf = null; return; }
    if (this.outlineFor && (tool === 'pen' || tool === 'shape')) { this.outlineDown(e, q); return; }
    if (tool === 'shape') { if (this.startStroke(e, false, q, true)) this.shapeDraft = { start: q }; else this.surf = null; return; }
    if (!this.startStroke(e, tool === 'eraser', q)) this.surf = null;
  }
  private surf: { pointerId: number; host: Obj; n: number; erase: boolean; last: DOMPoint; screen: { x: number; y: number } } | null = null;
  private surfScale = 1;

  private surfaceMove(e: PointerEvent) {
    const s = this.surf!, size = surfaceSize(s.host);
    const evs = (e.getCoalescedEvents?.() || []).length ? e.getCoalescedEvents() : [e];
    for (const ev of this.shapeDraft || this.outlineDraft ? [e] : evs) {
      const l = this.local(ev), d = this.toDoc(l.x, l.y), q = this.toSurface(s.host, d);
      if (this.outlineDraft) { if (q) this.outlineDraft.pts.push({ x: q.x, y: q.y }); continue; }
      if (this.shapeDraft) { const o = findObj(this.root, this.stroke!.objId); if (q && o) this.stroke!.stroke.replay(this.shapePath(this.shapeDraft.start, q, o)); continue; }
      // off the edge, or over a seam to another part of the picture: this piece of the line ends here
      const far = q && Math.hypot(q.x - s.last.x, q.y - s.last.y) > Math.max(size.w / 24, Math.hypot(d.x - s.screen.x, d.y - s.screen.y) * this.surfScale * 4);
      if (this.stroke && (!q || far)) this.endStroke(false);
      if (!q) continue;
      if (!this.stroke) { this.surfScale = this.surfaceDensity(s.host, d, q); if (!this.startStroke(ev, s.erase, q)) { this.surf = null; return; } this.stroke!.pointerId = e.pointerId; } else {
        const o = findObj(this.root, this.stroke.objId.split('~')[0])!;
        this.stroke.stroke.add(q.x - o.x, q.y - o.y, this.pressure(ev));
      }
      s.last = q; s.screen = d;
    }
    this.requestRender();
  }
  private surfaceUp(cancel: boolean) {
    const s = this.surf!;
    this.surf = null;
    if (this.outlineDraft) this.outlineUp(cancel);
    if (this.stroke) this.endStroke(cancel);
    // a line over several sides is one step to undo
    if (this.history.size - s.n > 1) this.history.merge(this.history.size - s.n, s.erase ? 'Erase' : 'Stroke');
  }

  private startStroke(e: PointerEvent, erase: boolean, d: DOMPoint, shape = false): boolean {
    const mask = erase && ERASABLE.includes(this.selected.type);
    const o = mask ? this.selected : this.paintTarget(erase ? 'erase on' : 'draw on');
    if (!o) return false;
    if (mask && this.lockedBy(o)) { toast(`“${this.lockedBy(o)!.name}” is locked`); return false; }
    if (mask && this.isHidden(o)) { toast('This object is hidden: show it to erase on it'); return false; }
    const { stroke, before } = this.newStroke(o, erase, mask);
    if (shape) stroke.settings.smoothing = 0;
    this.stroke = { objId: mask ? eraseId(o.id) : o.id, stroke, pointerId: e.pointerId, before };
    if (!shape) stroke.add(d.x - o.x, d.y - o.y, this.pressure(e));
    this.requestRender(this.areaOf(o, stroke.takeDirty()));
    return true;
  }

  private onMove(e: PointerEvent) {
    if (e.pointerType === 'touch') { this.touchMove(e); return; }
    const p = this.local(e);
    if (this.pan && e.pointerId === this.pan.pointerId) {
      this.view = new DOMMatrix().translate(p.x - this.pan.x, p.y - this.pan.y).multiply(this.pan.view0);
      this.viewMoved();
      return;
    }
    const d = this.toDoc(p.x, p.y);
    if (this.surf && e.pointerId === this.surf.pointerId) { this.surfaceMove(e); return; }
    if (this.handleDrag && e.pointerId === this.handleDrag.pointerId) { this.dragHandle(d); return; }
    if (this.xform && e.pointerId === this.xform.pointerId) { this.xformMove(d, e.shiftKey); return; }
    if (this.moveDrag && e.pointerId === this.moveDrag.pointerId) {
      const at = this.moveDrag.host ? this.toSurface(this.moveDrag.host, d) : d;
      if (!at) return;
      const dx = Math.round(at.x - this.moveDrag.start.x), dy = Math.round(at.y - this.moveDrag.start.y);
      if (Math.abs(dx) + Math.abs(dy) > 2) this.moveDrag.moved = true;
      for (const it of this.moveDrag.objs) { it.o.x = it.x + dx; it.o.y = it.y + dy; }
      this.requestRender();
      return;
    }
    if (this.fillDrag && e.pointerId === this.fillDrag.pointerId) { this.fillDrag.cur = d; this.requestRender(); return; }
    if (this.outlineDraft && e.pointerId === this.outlineDraft.pointerId) {
      const last = this.outlineDraft.pts[this.outlineDraft.pts.length - 1];
      if (Math.hypot(d.x - last.x, d.y - last.y) * this.viewScale() > 2) this.outlineDraft.pts.push({ x: d.x, y: d.y });
      this.requestRender();
      return;
    }
    if (this.lassoPath && e.pointerId === this.lassoPath.pointerId) {
      const last = this.lassoPath.pts[this.lassoPath.pts.length - 1];
      if (Math.hypot(d.x - last.x, d.y - last.y) * this.viewScale() > 2) this.lassoPath.pts.push({ x: d.x, y: d.y });
      this.requestRender();
      return;
    }
    if (this.stroke && e.pointerId === this.stroke.pointerId) {
      const o = findObj(this.root, this.stroke.objId.split('~')[0])!;
      if (this.shapeDraft) {
        this.stroke.stroke.replay(this.shapePath(this.shapeDraft.start, d, o));
        this.requestRender(this.areaOf(o, this.stroke.stroke.area));
        return;
      }
      const evs = (e.getCoalescedEvents?.() || []).length ? e.getCoalescedEvents() : [e];
      for (const ev of evs) {
        const q = this.local(ev);
        const dd = this.toDoc(q.x, q.y);
        this.stroke.stroke.add(dd.x - o.x, dd.y - o.y, this.pressure(ev));
      }
      this.requestRender(this.areaOf(o, this.stroke.stroke.takeDirty()));
    }
  }

  private onUp(e: PointerEvent, cancel = false) {
    if (e.pointerType === 'touch') { this.touchUp(e); return; }
    if (this.pan && e.pointerId === this.pan.pointerId) { this.pan = null; return; }
    if (this.surf && e.pointerId === this.surf.pointerId) { this.surfaceUp(cancel); return; }
    if (this.handleDrag && e.pointerId === this.handleDrag.pointerId) {
      const hd = this.handleDrag; this.handleDrag = null;
      if (hd.before) this.pushTreeStep(hd.before, hd.kind === 'pt' ? 'Move point' : 'Move handle');
      return;
    }
    if (this.xform && e.pointerId === this.xform.pointerId) { this.xformEnd(cancel); return; }
    if (this.moveDrag && e.pointerId === this.moveDrag.pointerId) { this.endMove(); return; }
    if (this.fillDrag && e.pointerId === this.fillDrag.pointerId) {
      const fd = this.fillDrag; this.fillDrag = null;
      if (!cancel) this.fillAt(fd.start, fd.cur);
      this.requestRender();
      return;
    }
    if (this.lassoPath && e.pointerId === this.lassoPath.pointerId) { this.lassoUp(); return; }
    if (this.outlineDraft && e.pointerId === this.outlineDraft.pointerId) { this.outlineUp(cancel); return; }
    if (this.stroke && e.pointerId === this.stroke.pointerId) this.endStroke(cancel);
  }

  private endStroke(cancel: boolean) {
    const st = this.stroke!;
    this.stroke = null;
    const wasShape = !!this.shapeDraft;
    this.shapeDraft = null;
    const mask = st.objId.endsWith('~e');
    const o = findObj(this.root, st.objId.split('~')[0]);
    const layer = this.layers.get(st.objId)!;
    if (cancel || !o) {
      for (const [k, t] of st.before) { if (t) layer.tiles.set(k, tileFromSnapshot(t)); else layer.tiles.delete(k); }
      this.requestRender();
      return;
    }
    st.stroke.finish();
    let straightened = false;
    if (!wasShape && !mask && !st.stroke.erase && this.settings.straighten.on) {
      const sv = this.settings.straighten;
      straightened = st.stroke.straighten({
        snapAngle: sv.snapAngle, leaveCurves: sv.leaveCurves, curveLimit: 0.08, taper: sv.taper,
        snapTo: this.settings.perspective.mode && !this.surfaceOf(o) ? (a, b) => this.snapToVanishing(a, b, o) : undefined,
      });
    }
    if (!wasShape && !mask && !st.stroke.erase && !straightened && this.settings.clean.on) st.stroke.clean(this.settings.clean.amount, this.settings.clean.keepCorners);
    if (!mask) this.clipToShapes(o, st.stroke);
    st.stroke.commit();
    this.pushTileStep(st.objId, st.before, wasShape ? 'Shape' : st.stroke.erase || mask ? 'Erase' : 'Stroke', this.areaOf(o, st.stroke.area));
  }

  /** Records changed tiles of a Drawing (snapshot `before` vs now) as one undo step. */
  private pushTileStep(id: string, before: Map<string, TileCanvas | null>, label: string, area?: Area) {
    const layer = this.layers.get(id)!;
    const after = new Map<string, TileCanvas | null>();
    for (const k of before.keys()) { const t = layer.tiles.get(k); after.set(k, t ? snapshotAfter(t) : null); }
    const apply = (m: Map<string, TileCanvas | null>) => {
      const l = this.layers.get(id)!;
      for (const [k, t] of m) {
        if (t) l.tiles.set(k, tileFromSnapshot(t)); else l.tiles.delete(k);
        this.dirtyTiles.add(id + '|' + k);
      }
      this.markDirty();
      this.scheduleThumb(id);
      this.requestRender();
    };
    for (const k of before.keys()) this.dirtyTiles.add(id + '|' + k);
    this.history.push({ label, undo: () => apply(before), redo: () => apply(after) });
    this.markDirty();
    this.scheduleThumb(id);
    this.requestRender(area);
  }

  private viewScale() { return Math.hypot(this.view.a, this.view.b); }

  // ---------- symmetry ----------
  /** Extra copies of each dab for the current symmetry, in the Drawing's own coordinates. */
  private mirrorsFor(o: Obj): DOMMatrix[] {
    const sy = this.settings.symmetry;
    if (sy.mode === 'off' || this.surfaceOf(o)) return [];
    const c = { x: this.symCenter.x - o.x, y: this.symCenter.y - o.y };
    if (sy.mode === 'line') {
      return [new DOMMatrix().translate(c.x, c.y).rotate(sy.angle).scale(1, -1).rotate(-sy.angle).translate(-c.x, -c.y)];
    }
    const out: DOMMatrix[] = [];
    for (let i = 1; i < sy.count; i++) out.push(new DOMMatrix().translate(c.x, c.y).rotate((360 * i) / sy.count).translate(-c.x, -c.y));
    return out;
  }

  // ---------- handles (symmetry centre/angle, vanishing points) ----------
  private handles(): { kind: HandleKind; index: number; x: number; y: number }[] {
    const out: { kind: HandleKind; index: number; x: number; y: number }[] = [];
    // handles of the selected object: control points, gradient ends, hatching centre
    const so = this.selected, sp = so.props ?? {};
    if (!this.exportView) out.push(...this.xformHandles());
    if (!this.lockedBy(so) && !this.exportView && !this.surfaceOf(so) && this.settings.tool !== 'eraser' && !(this.settings.tool === 'move' && out.length)) {
      if (PATH_TYPES.includes(so.type)) { let i = 0; for (const l of outlineLoops(sp)) for (const q of l) out.push({ kind: 'pt', index: i++, x: q.x + so.x, y: q.y + so.y }); }
      if (so.type === 'gradient') {
        out.push({ kind: 'g0', index: 0, x: (sp.x0 ?? 0) + so.x, y: (sp.y0 ?? 0) + so.y });
        out.push({ kind: 'g1', index: 0, x: (sp.x1 ?? 0) + so.x, y: (sp.y1 ?? 0) + so.y });
        if (!sp.mono && sp.x0 !== undefined && sp.x1 !== undefined) midColors(sp).forEach((m, index) => {
          const r = Math.max(0.02, sp.range ?? 1), t = (1 - r) / 2 + m.at * r;
          out.push({ kind: 'gm', index, x: sp.x0 + (sp.x1 - sp.x0) * t + so.x, y: sp.y0 + (sp.y1 - sp.y0) * t + so.y });
        });
      }
      if (so.type === 'hatching' && sp.mode === 'concentric') out.push({ kind: 'hc', index: 0, x: (sp.cx ?? this.meta.width / 2) + so.x, y: (sp.cy ?? this.meta.height / 2) + so.y });
    }
    const sy = this.settings.symmetry;
    if (sy.mode !== 'off' && !this.objectViewId) {
      out.push({ kind: 'symCenter', index: 0, ...this.symCenter });
      if (sy.mode === 'line') {
        const r = 110 / this.viewScale(), a = (sy.angle * Math.PI) / 180;
        out.push({ kind: 'symAngle', index: 0, x: this.symCenter.x + Math.cos(a) * r, y: this.symCenter.y + Math.sin(a) * r });
      }
    }
    for (const i of this.activeVps()) out.push({ kind: 'vp', index: i, ...this.vps[i] });
    if (this.settings.perspective.mode === 'sphere' && !this.objectViewId) out.push({ kind: 'sphere', index: 0, x: this.sphere.x, y: this.sphere.y }, { kind: 'sphere', index: 1, x: this.sphere.x + this.sphere.r, y: this.sphere.y });
    return out;
  }

  private activeVps(): number[] {
    if (this.objectViewId) return [];
    const m = this.settings.perspective.mode;
    return m === 1 ? [0] : m === 2 ? [1, 2] : m === 3 ? [1, 2, 3] : m === 'free' ? this.vps.slice(4).map((_, i) => i + 4) : [];
  }

  private handleAt(px: number, py: number) {
    for (const hd of this.handles()) {
      const q = new DOMPoint(hd.x, hd.y).matrixTransform(this.view);
      if (Math.hypot(q.x - px, q.y - py) < 16) return { kind: hd.kind, index: hd.index };
    }
    return null;
  }

  private dragHandle(d: DOMPoint) {
    const hd = this.handleDrag!;
    const so = this.selected;
    if (hd.kind === 'pt' || hd.kind === 'g0' || hd.kind === 'g1' || hd.kind === 'gm' || hd.kind === 'hc') {
      const p = so.props ?? (so.props = {});
      const x = Math.round(d.x - so.x), y = Math.round(d.y - so.y);
      if (hd.kind === 'pt') { let k = hd.index; for (const l of outlineLoops(p)) { if (k < l.length) { l[k] = { x, y }; break; } k -= l.length; } }
      else if (hd.kind === 'g0') { p.x0 = x; p.y0 = y; }
      else if (hd.kind === 'g1') { p.x1 = x; p.y1 = y; }
      else if (hd.kind === 'gm') {
        // slides along the line between the two ends
        const vx = p.x1 - p.x0, vy = p.y1 - p.y0, r = Math.max(0.02, p.range ?? 1), t = ((x - p.x0) * vx + (y - p.y0) * vy) / (vx * vx + vy * vy || 1);
        p['p' + (hd.index + 1)] = Math.round(Math.max(0.01, Math.min(0.99, (t - (1 - r) / 2) / r)) * 100) / 100;
      }
      else { p.cx = x; p.cy = y; }
      this.lastPoint = hd.kind === 'pt' ? hd.index : this.lastPoint;
      this.requestRender();
      return;
    }
    if (hd.kind === 'sphere') {
      if (hd.index === 0) { this.sphere.x = d.x; this.sphere.y = d.y; } else this.sphere.r = Math.max(40, Math.hypot(d.x - this.sphere.x, d.y - this.sphere.y));
    } else if (hd.kind === 'symCenter') this.symCenter = { x: Math.round(d.x), y: Math.round(d.y) };
    else if (hd.kind === 'symAngle') {
      let a = (Math.atan2(d.y - this.symCenter.y, d.x - this.symCenter.x) * 180) / Math.PI;
      a = ((a % 180) + 180) % 180;
      for (const snap of [0, 45, 90, 135, 180]) if (Math.abs(a - snap) < 3) a = snap % 180;
      this.settings.symmetry.angle = Math.round(a);
      this.saveSettings();
    } else {
      this.vps[hd.index] = { x: d.x, y: d.y };
      // the horizon stays level in 2- and 3-point perspective
      if (hd.index === 1 || hd.index === 2) { const o = hd.index === 1 ? 2 : 1; this.vps[o] = { ...this.vps[o], y: d.y }; }
    }
    this.requestRender();
  }

  /** For straightened lines: turn the line towards a vanishing point it nearly points at. */
  private snapToVanishing(a: Pt, b: Pt, o: Obj): [Pt, Pt] | null {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 4) return null;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    let best: { d: number; ang: number } | null = null;
    for (const i of this.activeVps()) {
      const vp = { x: this.vps[i].x - o.x, y: this.vps[i].y - o.y };
      const va = Math.atan2(vp.y - my, vp.x - mx);
      let diff = Math.abs(((ang - va + Math.PI * 3) % Math.PI) - Math.PI / 2 * 2);
      diff = Math.min(diff, Math.PI - diff);
      if (diff < (12 * Math.PI) / 180 && (!best || diff < best.d)) best = { d: diff, ang: va };
    }
    if (!best) return null;
    const ux = Math.cos(best.ang), uy = Math.sin(best.ang);
    const sgn = Math.sign((b.x - a.x) * ux + (b.y - a.y) * uy) || 1;
    return [{ x: mx - (ux * len * sgn) / 2, y: my - (uy * len * sgn) / 2, p: 0 }, { x: mx + (ux * len * sgn) / 2, y: my + (uy * len * sgn) / 2, p: 0 }];
  }

  // ---------- shapes ----------
  private shapePath(s: DOMPoint, e: DOMPoint, o: Obj): Pt[] {
    const p = 0.75;
    const sx = s.x - o.x, sy = s.y - o.y; let ex = e.x - o.x, ey = e.y - o.y;
    const pts: Pt[] = [];
    const ring = (cx: number, cy: number, rx: number, ry: number) => {
      const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / 2));
      for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI * 2; pts.push({ x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry, p }); }
    };
    switch (this.settings.shape) {
      case 'circle': { const r = Math.hypot(ex - sx, ey - sy); ring(sx, sy, r, r); break; }
      case 'ellipse': ring((sx + ex) / 2, (sy + ey) / 2, Math.abs(ex - sx) / 2, Math.abs(ey - sy) / 2); break;
      case 'square': {
        const side = Math.max(Math.abs(ex - sx), Math.abs(ey - sy));
        ex = sx + Math.sign(ex - sx || 1) * side; ey = sy + Math.sign(ey - sy || 1) * side;
        for (const [x, y] of [[sx, sy], [ex, sy], [ex, ey], [sx, ey], [sx, sy]]) pts.push({ x, y, p });
        break;
      }
      case 'line': {
        if (this.settings.straighten.snapAngle) {
          const len = Math.hypot(ex - sx, ey - sy);
          const st = Math.PI / 12;
          const a = Math.round(Math.atan2(ey - sy, ex - sx) / st) * st;
          ex = sx + Math.cos(a) * len; ey = sy + Math.sin(a) * len;
        }
        pts.push({ x: sx, y: sy, p }, { x: ex, y: ey, p });
        break;
      }
      default: break;
    }
    return pts;
  }

  // draw by points: each tap adds a point; double-tap finishes
  private pointsTap(d: DOMPoint) {
    const now = performance.now();
    const pd = this.pointsDraft;
    if (pd) {
      const last = pd.pts[pd.pts.length - 1];
      const near = Math.hypot(d.x - last.x, d.y - last.y) * this.viewScale() < 24;
      if (near && now - pd.lastTap < 450) { this.finishPoints(); return; }
      pd.pts.push({ x: d.x, y: d.y });
      pd.lastTap = now;
      this.redrawPoints();
      return;
    }
    const o = this.paintTarget();
    if (!o) return;
    const { stroke, before } = this.newStroke(o, false);
    stroke.settings.smoothing = 0;
    this.pointsDraft = { objId: o.id, stroke, before, pts: [{ x: d.x, y: d.y }], lastTap: now };
    this.redrawPoints();
  }

  private redrawPoints() {
    const pd = this.pointsDraft;
    if (!pd) return;
    const o = findObj(this.root, pd.objId);
    if (!o) return;
    const pts = pd.pts.map((q) => ({ x: q.x - o.x, y: q.y - o.y }));
    pd.stroke.replay(catmullRom(pts, this.settings.pointsSmooth));
    this.requestRender();
  }

  finishPoints() {
    const pd = this.pointsDraft;
    if (!pd) return;
    this.pointsDraft = null;
    if (pd.pts.length < 2 || !findObj(this.root, pd.objId)) { this.requestRender(); return; }
    pd.stroke.commit();
    this.pushTileStep(pd.objId, pd.before, 'Draw by points');
  }

  // ---------- fill ----------
  private fillAt(start: DOMPoint, end: DOMPoint) {
    // with one of a Drawing's own areas selected, fill on that Drawing
    if (this.selected.type !== 'drawing') {
      let c: Obj | null = this.selected;
      while (c && !(c.type === 'shape' && c.props?.area)) c = findParent(this.root, c.id);
      const d = c && findParent(this.root, c.id);
      if (d?.type === 'drawing') { this.selectedId = d.id; this.renderPanel(); }
    }
    const o = this.paintTarget('fill');
    if (!o) return;
    const host = this.surfaceOf(o), env = this.envNoStroke();
    const side = host?.type === 'mesh' && (host.props?.form ?? 'cube') === 'cube' ? 512 : 0; // one side of a cube at a time
    const wr = side ? { x: Math.floor(start.x / side) * side, y: Math.floor(start.y / side) * side, w: side, h: side } : host ? { x: 0, y: 0, ...surfaceSize(host) } : workRect(env);
    const w = Math.round(wr.w), hh = Math.round(wr.h);
    const c = new OffscreenCanvas(w, hh);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    if (host) { const pic = surfacePicture(host, this.env()); if (pic) ctx.drawImage(pic, -wr.x, -wr.y); } else new Renderer().render(ctx, new DOMMatrix().translate(-wr.x, -wr.y), w, hh, this.root,
      { ...env, exporting: false, clipToCanvas: false, stroke: null });
    const img = ctx.getImageData(0, 0, w, hh);
    const f = this.settings.fill;
    if (f.asShape && this.recolorArea(o, start, end)) return;
    const m = floodMask(img, Math.floor(start.x - wr.x), Math.floor(start.y - wr.y), f.tolerance, f.asShape ? f.grow + 1 : f.grow, f.gap);
    if (!m) { toast('Tap inside the working area to fill'); return; }
    const dragged = Math.hypot(end.x - start.x, end.y - start.y) * this.viewScale() > 12;
    const paint: FillPaint = f.mode === 'gradient'
      ? { kind: 'gradient', color: this.settings.color, stops: gradientStops({ ...f.grad, c0: this.settings.color, c1: f.color2 }), from: dragged ? start : { x: start.x, y: start.y - 1 }, to: dragged ? end : { x: start.x, y: start.y + 200 } }
      : { kind: 'color', color: this.settings.color };
    if (f.asShape) {
      const out = toOutline(traceMask((x, y) => !!m.mask[y * m.w + x], m.x0, m.y0, m.x1, m.y1), 0.8, wr.x - o.x, wr.y - o.y);
      if (!out) { toast('That area is too small'); return; }
      const a = this.areaShape(o, out);
      a.children.push(this.areaFill(start, end));
      this.change('Fill', () => { o.children.unshift(a); if (o.children.length > 6) o.collapsed = true; });
      return;
    }
    const layer = this.layerFor(o);
    const before = new Map<string, TileCanvas | null>();
    paintMask(layer, m, wr.x, wr.y, o.x, o.y, paint, (key, existed) => {
      if (!before.has(key)) before.set(key, existed ? snapshotBefore(layer.tiles.get(key)!) : null);
    });
    this.pushTileStep(o.id, before, 'Fill');
  }

  /** A Shape inside a Drawing that covers one of its areas, behind the lines. */
  private async importModel(o: Obj) {
    const [f] = await pickFiles('.glb,.gltf,.obj');
    if (!f) return;
    if (f.size > 8e6) { toast('That model is too big (at most 8 MB). Try a lighter one.'); return; }
    const src = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = no; r.readAsDataURL(f); });
    try { await (await load3D()).model(src); } catch { toast('This model can’t be opened. A .glb file works best (a .gltf must have everything in one file).'); return; }
    this.change('Import model', () => { const t = findObj(this.root, o.id)!; t.props = { ...t.props, form: 'model', src, file: f.name.replace(/\.\w+$/, '').slice(0, 32) }; });
  }

  /** Pose and body of a Dummy. */
  private dummyParams(o: Obj, box: HTMLElement) {
    const P = o.props!, line = (t: string, e: HTMLElement) => box.append(h('div', { class: 'param-line' }, h('span', {}, t), e));
    const pose = h('select', { class: 'param-select' }, h('option', { value: '' }, 'Choose…'), ...Object.entries(POSES).map(([k, v]) => h('option', { value: k }, v.name)));
    pose.addEventListener('change', () => { if (pose.value) this.change('Pose', () => { Object.assign(o.props!, poseProps(pose.value)); }); });
    line('Pose', pose);
    if (!JOINTS.some((j) => j[0] === this.joint)) this.joint = 'head';
    const js = h('select', { class: 'param-select' }, ...JOINTS.map(([k, n]) => h('option', { value: k, selected: k === this.joint }, n)));
    js.addEventListener('change', () => { this.joint = js.value; this.renderPanel(); this.requestRender(); });
    line('Joint', js);
    const key = 'j_' + this.joint;
    ['Bend', 'Twist', 'Sideways'].forEach((n, i) => {
      const with_ = (v: number) => { const a = [...(P[key] ?? [0, 0, 0])]; a[i] = v; return a; };
      box.append(slider(n, Math.round((P[key] ?? [0, 0, 0])[i]), -180, 180, 1, (v) => { P[key] = with_(v); this.requestRender(); }, (v) => v + '°',
        (v, v0) => { P[key] = with_(v0); this.change(n, () => { P[key] = with_(v); }); }));
    });
    const body: [string, string, number, number, number, (v: number) => string][] = [
      ['Heads tall', 'heads', 7.5, 2, 10, (v) => v.toFixed(1)], ['Shoulders', 'shoulders', 1, 0.5, 1.8, pc], ['Arms', 'arms', 1, 0.5, 1.6, pc], ['Forearms', 'forearm', 1, 0.6, 1.5, pc],
      ['Legs', 'legs', 1, 0.5, 1.35, pc], ['Hands', 'hand', 1, 0.5, 2, pc], ['Thickness', 'build', 1, 0.5, 2.2, pc]];
    for (const [n, k, d, a, b, f] of body) box.append(slider(n, P[k] ?? d, a, b, 0.05, (v) => { P[k] = v; this.requestRender(); }, f, (v, v0) => { P[k] = v0; this.change(n, () => { P[k] = v; }); }));
    const saved: Record<string, Record<string, number>> = JSON.parse(localStorage.getItem('sketchapp.bodies') || '{}');
    const all: Record<string, Record<string, number>> = { Adult: {}, Child: { heads: 5, legs: 0.88, shoulders: 0.85 }, Cartoon: { heads: 3, legs: 0.7, hand: 1.4, build: 1.3 }, Hero: { heads: 8.5, shoulders: 1.35, build: 1.3 }, ...saved };
    const bs = h('select', { class: 'param-select' }, h('option', { value: '' }, 'Choose…'), ...Object.keys(all).map((k) => h('option', { value: k }, k)));
    bs.addEventListener('change', () => { const v = all[bs.value]; if (v) this.change('Body', () => { for (const q of body) o.props![q[1]] = v[q[1]] ?? q[2]; }); });
    line('Body', bs);
    box.append(h('button', { class: 'btn small full', onclick: async () => {
      const n = await prompt('Save body', 'My body', 'Save');
      if (!n) return;
      saved[n] = Object.fromEntries(body.map((q) => [q[1], P[q[1]] ?? q[2]]));
      localStorage.setItem('sketchapp.bodies', JSON.stringify(saved));
      this.renderPanel();
    } }, 'Save these proportions…'));
  }

  private areaShape(d: Obj, out: { points: { x: number; y: number }[]; more: { x: number; y: number }[][] }): Obj {
    const names = new Set(d.children.map((c) => c.name));
    let i = 1;
    while (names.has('Area ' + i)) i++;
    return makeObj('shape', 'Area ' + i, { x: d.x, y: d.y, props: { points: out.points, ...(out.more.length ? { more: out.more } : {}), smooth: 0, area: true } });
  }

  /** The Color or Gradient a fill puts in its Shape. */
  /** A colour for a new place in a gradient: the pen colour, or one that isn't in it yet. */
  private nextStopColor(p: Record<string, any>): string {
    const used = [p.c0, p.c1, ...midColors(p).map((m) => m.color)].map((c) => String(c).toLowerCase());
    return [this.settings.color, '#ffd23f', '#ff5d5d', '#3bceac', '#7b5cff', '#ff8a3c', '#2f9bff', '#ffffff', '#1d1d1f'].find((c) => !used.includes(c.toLowerCase()))!;
  }

  private areaFill(start: { x: number; y: number }, end: { x: number; y: number }): Obj {
    const f = this.settings.fill, far = Math.hypot(end.x - start.x, end.y - start.y) * this.viewScale() > 12, r = Math.round;
    if (f.mode === 'color') return makeObj('color', this.nextName('Color'), { color: this.settings.color });
    return makeObj('gradient', this.nextName('Gradient'), { props: { ...f.grad, kind: 'linear', c0: this.settings.color, c1: f.color2, x0: r(start.x), y0: r(start.y), x1: r(far ? end.x : start.x), y1: r(far ? end.y : start.y + 200), range: 1, strength: 1 } });
  }

  /** Filling an area that already has its Shape changes that Shape's fill instead of stacking another one. */
  private recolorArea(d: Obj, start: { x: number; y: number }, end: { x: number; y: number }): boolean {
    const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
    const a = d.children.filter((c) => c.type === 'shape' && c.props?.area && c.visible && !c.locked)
      .find((c) => probe.isPointInPath(outlinePath(c.props!), start.x - c.x, start.y - c.y));
    if (!a) return false;
    this.change('Fill', () => {
      const i = a.children.findIndex((c) => c.type === 'color' || c.type === 'gradient'), n = this.areaFill(start, end);
      if (i < 0) a.children.unshift(n); else a.children[i] = { ...n, name: a.children[i].type === n.type ? a.children[i].name : n.name };
    });
    return true;
  }

  /** Make shapes: every area the Drawing's lines enclose becomes a Shape inside the Drawing, behind its lines. */
  private async makeShapes(o: Obj) {
    const layer = this.layers.get(o.id), b = layer && layerBounds(layer);
    if (!layer || !b) { toast('Draw some lines first'); return; }
    const opt = { gap: this.settings.fill.gap, minSize: 60, edge: false, one: false, fill: 'none' };
    // only the lines themselves count, not what is inside or under the Drawing
    const input = () => {
      const q = opt.edge ? { x0: -o.x, y0: -o.y, x1: this.meta.width - o.x, y1: this.meta.height - o.y } : { x0: b.x0 - 3, y0: b.y0 - 3, x1: b.x1 + 3, y1: b.y1 + 3 };
      const c = layerPicture(layer, q), d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const ink = new Uint8Array(c.width * c.height);
      for (let i = 0; i < ink.length; i++) ink[i] = d[i * 4 + 3];
      return { q, c, ink };
    };
    const tone = (i: number) => rgbToHex(...hsl((i * 137.5) % 360, 0.55, 0.76));
    const view = h('canvas', { class: 'ms-view' }) as HTMLCanvasElement, note = h('p', { class: 'pm-note' });
    let found: { a: FoundArea; out: NonNullable<ReturnType<typeof toOutline>> }[] = [], timer = 0;
    const run = () => {
      const { q, c, ink } = input();
      found = findAreas(ink, c.width, c.height, opt).slice(0, 300)
        .map((a) => ({ a: { ...a, at: { x: a.at.x + q.x0, y: a.at.y + q.y0 } }, out: toOutline(a.loops, 0.8, q.x0, q.y0)! })).filter((x) => x.out);
      const s = Math.min(1, 560 / c.width, 300 / c.height) * 2;
      view.width = Math.max(1, c.width * s); view.height = Math.max(1, c.height * s);
      view.style.width = view.width / 2 + 'px';
      const g = view.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, view.width, view.height);
      g.setTransform(s, 0, 0, s, -q.x0 * s, -q.y0 * s);
      found.forEach(({ out }, i) => { g.fillStyle = opt.one ? tone(0) : tone(i); g.fill(outlinePath({ ...out, smooth: 0 })); });
      g.drawImage(c, q.x0, q.y0);
      note.textContent = found.length ? `${found.length} area${found.length === 1 ? '' : 's'} found.` : 'No closed areas found. Try closing bigger gaps.';
    };
    const later = () => { clearTimeout(timer); timer = window.setTimeout(run, 120); };
    const body = h('div', { class: 'ms-body' }, view, note,
      slider('Close gaps', opt.gap, 0, 60, 1, (v) => { opt.gap = v; later(); }, (v) => v ? 'up to ' + v + ' px' : 'Off'),
      slider('Skip areas smaller than', opt.minSize, 0, 2000, 10, (v) => { opt.minSize = v; later(); }, (v) => v + ' px'),
      toggle('The canvas edge closes areas too', opt.edge, (v) => { opt.edge = v; later(); }),
      h('div', { class: 'param-line' }, h('span', {}, 'Make'), seg([['many', 'A Shape for each'], ['one', 'One Shape']], 'many', (v) => { opt.one = v === 'one'; later(); })),
      h('div', { class: 'param-line' }, h('span', {}, 'Fill them with'), seg([['none', 'Nothing'], ['color', 'My colour'], ['mixed', 'Different colours']], 'none', (v) => { opt.fill = v; })),
      h('p', { class: 'pm-note' }, 'Each Shape goes inside this Drawing, behind the lines. Add a Color, Gradient, Pattern… inside a Shape to fill it, or tap it with the Fill tool. Making shapes again after changing the lines updates the ones you have and keeps what is in them.'));
    setTimeout(run, 30);
    if (await dialog({ title: `Make shapes from “${o.name}”`, body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Make shapes', value: 'ok', primary: true }] }) !== 'ok') return;
    clearTimeout(timer); run();
    if (!found.length) { toast('No closed areas found'); return; }
    const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
    let fresh = 0, kept = 0;
    this.change('Make shapes', () => {
      const old = o.children.filter((c) => c.type === 'shape' && c.props?.area), used = new Set<Obj>();
      const list = opt.one ? [{ at: found[0].a.at, out: { points: found[0].out.points, more: found.flatMap((x, i) => i ? [x.out.points, ...x.out.more] : x.out.more) } }] : found.map((x) => ({ at: x.a.at, out: x.out }));
      const add: Obj[] = [];
      list.forEach(({ at, out }, i) => {
        const was = old.find((c) => !used.has(c) && !c.locked && probe.isPointInPath(outlinePath(c.props!), at.x + o.x - c.x, at.y + o.y - c.y));
        if (was) {
          const m = (q: { x: number; y: number }) => ({ x: q.x + o.x - was.x, y: q.y + o.y - was.y });
          used.add(was); kept++;
          was.props = { ...was.props, points: out.points.map(m), more: out.more.map((l) => l.map(m)) };
          return;
        }
        const a = this.areaShape(o, out);
        a.name = 'Area ' + (o.children.filter((c) => /^Area \d+$/.test(c.name)).length + ++fresh);
        if (opt.fill !== 'none') a.children.push(makeObj('color', 'Color', { color: opt.fill === 'color' ? this.settings.color : tone(i) }));
        add.push(a);
      });
      o.children.unshift(...add);
      o.collapsed = false;
    });
    toast([fresh && `${fresh} Shape${fresh === 1 ? '' : 's'} made`, kept && `${kept} updated`].filter(Boolean).join(', ') + ' inside “' + o.name + '”');
  }

  /** Extract lines: a Drawing with black lines along the picture's edges, inside the Image. */
  private async extractImageLines(o: Obj) {
    const p = o.props ?? {}, img = getImage(p.src as string);
    if (!img) { toast('The picture is still loading'); return; }
    const w = Math.max(1, Math.round(p.w)), hh = Math.max(1, Math.round(p.h)), s = Math.min(1, 2400 / Math.max(w, hh));
    const src = new OffscreenCanvas(Math.max(3, Math.round(w * s)), Math.max(3, Math.round(hh * s)));
    src.getContext('2d')!.drawImage(img, 0, 0, src.width, src.height);
    const opt = { ...LINE_DEFAULTS };
    const view = h('canvas', { class: 'ms-view', width: src.width, height: src.height }) as HTMLCanvasElement;
    view.style.width = Math.min(560, 300 * src.width / src.height) + 'px';
    let out: OffscreenCanvas | null = null, timer = 0, over = false;
    const run = () => {
      out = extractLines(src, { ...opt, thickness: opt.thickness * s, smoothing: opt.smoothing * s });
      const g = view.getContext('2d')!;
      g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(0, 0, view.width, view.height);
      if (over) { g.globalAlpha = 0.45; g.drawImage(src, 0, 0); g.globalAlpha = 1; }
      g.drawImage(out, 0, 0);
    };
    const later = () => { clearTimeout(timer); timer = window.setTimeout(run, 120); };
    const sw = h('button', { class: 'param-color', style: { background: opt.color } });
    sw.addEventListener('click', () => popover(sw, colorMenu(opt.color, (c) => { opt.color = c; sw.style.background = c; later(); }, () => {}), 'below'));
    const body = h('div', { class: 'ms-body' }, view,
      slider('Detail', Math.round(opt.detail * 100), 0, 100, 1, (v) => { opt.detail = v / 100; later(); }, (v) => v + '%'),
      slider('Line thickness', opt.thickness, 1, 12, 0.5, (v) => { opt.thickness = v; later(); }, (v) => v + ' px'),
      slider('Smoothing', opt.smoothing, 0, 8, 0.2, (v) => { opt.smoothing = v; later(); }, (v) => v.toFixed(1) + ' px'),
      slider('Ignore specks shorter than', opt.speck, 0, 200, 2, (v) => { opt.speck = v; later(); }, (v) => v + ' px'),
      h('div', { class: 'param-line' }, h('span', {}, 'Line colour'), sw),
      toggle('Show the picture behind', over, (v) => { over = v; run(); }));
    setTimeout(run, 30);
    if (await dialog({ title: 'Extract lines', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Make lines', value: 'ok', primary: true }] }) !== 'ok') return;
    clearTimeout(timer); run();
    const m = new DOMMatrix().translate(o.x, o.y).multiply(objMatrix(o) ?? new DOMMatrix()).scale(w / src.width, hh / src.height);
    const d = makeObj('drawing', this.nextName('Lines'), { ignoreParentHide: true }), l = new TileLayer();
    drawInto(l, out!, m);
    this.layers.set(d.id, l);
    for (const [k, t] of [...l.tiles]) if (tileIsEmpty(t)) l.tiles.delete(k); else this.dirtyTiles.add(d.id + '|' + k);
    this.change('Extract lines', () => { const x = findObj(this.root, o.id)!; x.children.push(d); x.collapsed = false; this.selectedId = d.id; });
    this.scheduleThumb(d.id);
    toast('Lines made. Hide the Image to see only the lines.');
  }

  /** The next object in the list, if this one can be merged with it. */
  private mergeTarget(o: Obj): Obj | null {
    if (!['drawing', 'shape', 'cutout', 'line', 'group', 'text'].includes(o.type)) return null;
    const p = findParent(this.root, o.id), n = p?.children[p.children.indexOf(o) + 1];
    return n?.type === o.type ? n : null;
  }

  /** Merges the object after `o` into it. Their children are kept. */
  private mergeNext(o: Obj) {
    const b = this.mergeTarget(o);
    if (!b) return;
    for (const x of [o, b]) if (this.lockedBy(x)) { toast(`“${this.lockedBy(x)!.name}” is locked`); return; }
    const n = this.history.size, dx = b.x - o.x, dy = b.y - o.y;
    if (o.type === 'drawing') {
      const la = this.layerFor(o), lb = this.layerFor(b), neu = new TileLayer(), same = o.opacity === b.opacity;
      for (const [l, x, y, a] of [[la, 0, 0, same ? 1 : o.opacity], [lb, dx, dy, same ? 1 : b.opacity]] as [TileLayer, number, number, number][]) {
        const q = layerBounds(l);
        if (q) drawInto(neu, layerPicture(l, q), new DOMMatrix().translate(q.x0 + x, q.y0 + y), undefined, a);
      }
      const put = (l: TileLayer) => { this.layers.set(o.id, l); for (const k of [...la.tiles.keys(), ...neu.tiles.keys()]) this.dirtyTiles.add(o.id + '|' + k); this.markDirty(); this.scheduleThumb(o.id); this.requestRender(); };
      put(neu);
      this.history.push({ label: 'Merge', undo: () => put(la), redo: () => put(neu) });
    }
    this.change('Merge', () => {
      const p = o.props ?? {}, q = b.props ?? {};
      const mv = (l: { x: number; y: number }[]) => l.map((v) => ({ x: v.x + dx, y: v.y + dy }));
      if (o.type === 'shape' || o.type === 'cutout') {
        // both outlines run the same way round, so where they overlap they add up instead of cancelling
        const area = (l: { x: number; y: number }[]) => l.reduce((s, v, i) => { const w = l[(i + 1) % l.length]; return s + v.x * w.y - w.x * v.y; }, 0);
        const way = (ls: { x: number; y: number }[][]) => area(ls[0] ?? []) < 0 ? ls.map((l) => l.slice().reverse()) : ls;
        const all = [...way(outlineLoops(p)), ...way(outlineLoops(q).map(mv))];
        o.props = { ...p, points: all[0], more: all.slice(1) };
      } else if (o.type === 'line') {
        // joined at the nearest ends
        const A = p.points as { x: number; y: number }[], B = mv(q.points), d = (u: { x: number; y: number }, v: { x: number; y: number }) => Math.hypot(u.x - v.x, u.y - v.y);
        const a0 = A[0], a1 = A[A.length - 1], b0 = B[0], b1 = B[B.length - 1];
        const opts: [number, () => { x: number; y: number }[]][] = [[d(a1, b0), () => [...A, ...B]], [d(a1, b1), () => [...A, ...B.reverse()]], [d(a0, b1), () => [...B, ...A]], [d(a0, b0), () => [...B.reverse(), ...A]]];
        o.props = { ...p, points: opts.sort((x, y) => x[0] - y[0])[0][1]() };
      } else if (o.type === 'text') o.props = { ...p, text: `${p.text}\n${q.text}` };
      if (o.type === 'drawing' && o.opacity !== b.opacity) o.opacity = 1;
      o.children.push(...b.children);
      const par = findParent(this.root, b.id)!;
      par.children.splice(par.children.indexOf(b), 1);
    });
    this.history.merge(this.history.size - n, 'Merge');
    toast(`“${b.name}” is now part of “${o.name}”`);
  }

  // ---------- lasso ----------
  private lassoDown(e: PointerEvent, d: DOMPoint) {
    if (this.floating || this.ptSel) {
      const b = this.xformBox();
      if (b && d.x >= b.x0 && d.x <= b.x1 && d.y >= b.y0 && d.y <= b.y1) { this.xformStart(e.pointerId, 'move', d); return; }
      this.dropFloating();
      this.ptSel = null;
    }
    if (PATH_TYPES.includes(this.selected.type)) {
      if (this.lockedBy(this.selected)) { toast(`“${this.lockedBy(this.selected)!.name}” is locked`); return; }
    } else if (!this.paintTarget('select from')) return;
    this.updateLassoBar();
    this.lassoPath = { pointerId: e.pointerId, pts: [{ x: d.x, y: d.y }] };
  }

  private lassoUp() {
    const lp = this.lassoPath!;
    this.lassoPath = null;
    this.requestRender();
    const o = this.selected;
    if (lp.pts.length < 3) return;
    if (PATH_TYPES.includes(o.type)) {
      const sel = new Set<number>();
      let i = 0;
      for (const l of outlineLoops(o.props ?? {})) for (const q of l) { if (pointInPoly(q.x + o.x, q.y + o.y, lp.pts)) sel.add(i); i++; }
      if (!sel.size) { toast('No control points in there'); return; }
      this.ptSel = sel;
      this.updateLassoBar();
      toast(`${sel.size} point${sel.size === 1 ? '' : 's'} selected · drag inside the box to move them`);
      return;
    }
    if (o.type !== 'drawing') return;
    const poly = lp.pts.map((q) => ({ x: q.x - o.x, y: q.y - o.y }));
    const xs = poly.map((q) => q.x), ys = poly.map((q) => q.y);
    const bx = Math.floor(Math.min(...xs)), by = Math.floor(Math.min(...ys));
    const bw = Math.ceil(Math.max(...xs)) - bx + 1, bh = Math.ceil(Math.max(...ys)) - by + 1;
    if (bw < 2 || bh < 2) return;
    const layer = this.layerFor(o);
    const canvas = new OffscreenCanvas(bw, bh);
    const cx = canvas.getContext('2d')!;
    cx.translate(-bx, -by);
    cx.beginPath(); poly.forEach((q, i) => (i ? cx.lineTo(q.x, q.y) : cx.moveTo(q.x, q.y))); cx.closePath(); cx.clip();
    for (const [k, t] of layer.tiles) { const [tx, ty] = parseKey(k); cx.drawImage(t, tx * TILE, ty * TILE); }
    if (tileIsEmptyCanvas(canvas)) { toast('Nothing there on the selected Drawing'); return; }
    const before = new Map<string, TileCanvas | null>();
    layer.forRect(bx, by, bx + bw, by + bh, false, (ctx, _tx, _ty, key) => {
      if (!before.has(key)) before.set(key, snapshotBefore(layer.tiles.get(key)!));
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    });
    this.floating = { objId: o.id, canvas, x: bx, y: by, t: new DOMMatrix(), poly, before };
    this.updateLassoBar();
    toast('Drag inside to move, handles to resize or turn · tap outside to drop it');
    this.requestRender();
  }

  /** Puts lifted lasso pixels down where they are now (one undo step). */
  dropFloating() {
    const fl = this.floating;
    if (!fl) return;
    this.floating = null;
    this.updateLassoBar();
    const layer = this.layers.get(fl.objId);
    if (!layer) return;
    if (fl.t.isIdentity && !fl.dup) {
      // nothing moved: put the original tiles back exactly, no undo step
      for (const [k, t] of fl.before) { if (t) layer.tiles.set(k, tileFromSnapshot(t)); else layer.tiles.delete(k); }
      this.requestRender();
      return;
    }
    this.stampFloating(fl, layer);
    this.pushTileStep(fl.objId, fl.before, fl.label ?? (fl.dup ? 'Lasso duplicate' : 'Lasso move'));
    this.updateLassoBar();
  }

  /** Lasso: leaves a copy where the selection is now and keeps moving the selection. */
  duplicateFloating() {
    const fl = this.floating;
    if (!fl) return;
    const layer = this.layers.get(fl.objId);
    if (!layer) return;
    this.stampFloating(fl, layer);
    fl.dup = true;
    const off = Math.round(24 / this.viewScale());
    fl.t = new DOMMatrix().translate(off, off).multiply(fl.t);
    toast('Copy made in the same Drawing · drag the selection to place it');
    this.requestRender();
  }

  /** Puts the lifted pixels down where they are now. */
  private stampFloating(fl: NonNullable<Editor['floating']>, layer: TileLayer) {
    const had = new Set(layer.tiles.keys());
    drawInto(layer, fl.canvas, fl.t.translate(fl.x, fl.y), (key) => {
      if (!fl.before.has(key)) fl.before.set(key, had.has(key) ? snapshotBefore(layer.tiles.get(key)!) : null);
    });
  }

  /** Puts a lifted selection back as if it was never made. */
  private cancelFloating() {
    const fl = this.floating;
    if (!fl) return;
    this.floating = null;
    const layer = this.layers.get(fl.objId);
    if (layer) for (const [k, t] of fl.before) { if (t) layer.tiles.set(k, tileFromSnapshot(t)); else layer.tiles.delete(k); }
    this.updateLassoBar();
    this.requestRender();
  }

  /** The selection as it looks now (resized, turned), and where it is in the document. */
  private floatingPicture(fl: NonNullable<Editor['floating']>) {
    const o = findObj(this.root, fl.objId)!, l = new TileLayer();
    drawInto(l, fl.canvas, fl.t.translate(fl.x, fl.y));
    const b = layerBounds(l);
    return b ? { canvas: layerPicture(l, b), x: b.x0 + o.x, y: b.y0 + o.y } : null;
  }

  private copySelection(cut = false) {
    const fl = this.floating;
    if (!fl) { toast('Draw around something with the lasso first'); return; }
    clipboard = this.floatingPicture(fl);
    if (cut) this.deleteFloating('Cut');
    else toast('Copied · paste with Ctrl+V or the Paste button');
    this.updateLassoBar();
  }

  /** Pastes copied pixels into the selected Drawing, ready to be placed. */
  private pasteSelection() {
    if (!clipboard) { toast('Nothing copied yet'); return; }
    this.dropFloating();
    const o = this.paintTarget('paste into');
    if (!o) return;
    const { canvas, x, y } = clipboard, w = canvas.width, hh = canvas.height;
    const px = x - o.x, py = y - o.y;
    if (this.settings.tool !== 'lasso') this.setTool('lasso');
    this.floating = { objId: o.id, canvas, x: px, y: py, t: new DOMMatrix(), before: new Map(), dup: true, label: 'Paste',
      poly: [{ x: px, y: py }, { x: px + w, y: py }, { x: px + w, y: py + hh }, { x: px, y: py + hh }] };
    this.updateLassoBar();
    this.requestRender();
  }

  /** Turns the selection into a new Drawing right after this one. */
  private selectionToObject() {
    const fl = this.floating;
    if (!fl) return;
    const src = findObj(this.root, fl.objId)!, pic = this.floatingPicture(fl);
    if (!pic) return;
    const n = this.history.size;
    this.deleteFloating('New object');
    const o = makeObj('drawing', this.nextName('Drawing'), { x: src.x, y: src.y, opacity: src.opacity, blend: src.blend });
    this.addDrawingWith(o, pic, 'New object', () => { const p = findParent(this.root, src.id)!; p.children.splice(p.children.findIndex((c) => c.id === src.id) + 1, 0, o); });
    this.history.merge(this.history.size - n, 'Selection to new object');
    toast(`Now its own object: “${o.name}”`);
  }

  /** Adds a Drawing that already holds a picture (document coordinates). */
  private addDrawingWith(o: Obj, pic: { canvas: OffscreenCanvas; x: number; y: number }, label: string, place: () => void) {
    const l = new TileLayer();
    drawInto(l, pic.canvas, new DOMMatrix().translate(pic.x - o.x, pic.y - o.y));
    this.layers.set(o.id, l);
    for (const k of l.tiles.keys()) this.dirtyTiles.add(o.id + '|' + k);
    this.change(label, () => { place(); this.selectedId = o.id; });
    this.scheduleThumb(o.id);
  }

  // ---------- move, resize, stretch, mirror and turn ----------
  /** Control points picked with the lasso on the selected Shape, Cutout or Line. */
  private ptSel: Set<number> | null = null;
  private xform: {
    pointerId: number; kind: string; target: 'obj' | 'lasso' | 'points'; box: Area; start: { x: number; y: number };
    m: DOMMatrix; ids: Set<string>; t0?: DOMMatrix; before?: Obj; pts0?: { x: number; y: number }[][];
  } | null = null;
  private boundsMemo: { key: string; box: Area | null } | null = null;

  /** The box the transform handles sit on: the lasso selection, the picked points or the selected object. */
  private xformBox(): Area | null {
    if (this.exportView || this.playing) return null;
    const fl = this.floating;
    if (fl) {
      const o = findObj(this.root, fl.objId), m = new DOMMatrix().translate(o?.x ?? 0, o?.y ?? 0).multiply(fl.t);
      return boxOf(fl.poly.map((q) => new DOMPoint(q.x, q.y).matrixTransform(m)));
    }
    const o = this.selected;
    if (this.settings.tool === 'lasso' && this.ptSel && PATH_TYPES.includes(o.type)) {
      const all = outlineLoops(o.props ?? {}).flat().filter((_, i) => this.ptSel!.has(i));
      if (!all.length) return null;
      const b = boxOf(all), pad = 14 / this.viewScale();
      return { x0: b.x0 + o.x - pad, y0: b.y0 + o.y - pad, x1: b.x1 + o.x + pad, y1: b.y1 + o.y + pad };
    }
    if (this.settings.tool !== 'move' || this.lockedBy(o) || ['canvas', 'color', 'effect', 'material', 'particle', 'lighting', 'camera', 'video', 'sound', 'transition'].includes(o.type) || this.surfaceOf(o)) return null;
    if (this.xform?.target === 'obj') {
      const { box: b, m } = this.xform;
      return boxOf([[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m)));
    }
    const key = this.treeVersion + '|' + o.id + '|' + this.cur + (this.moveDrag ? `|${o.x},${o.y}` : '');
    if (this.boundsMemo?.key === key) return this.boundsMemo.box;
    let b: Area | null = null;
    const add = (q: Area | null) => { if (q) b = b ? { x0: Math.min(b.x0, q.x0), y0: Math.min(b.y0, q.y0), x1: Math.max(b.x1, q.x1), y1: Math.max(b.y1, q.y1) } : { ...q }; };
    walkFlat(o, (c) => {
      if (c.type === 'drawing') { const l = this.layers.get(c.id), q = l && layerBounds(l); if (q) add({ x0: q.x0 + c.x, y0: q.y0 + c.y, x1: q.x1 + c.x, y1: q.y1 + c.y }); } else add(this.ownBounds(c));
    });
    // fills have no size of their own: the canvas stands in for it
    if (!b && FILL_TYPES.includes(o.type)) b = { x0: 0, y0: 0, x1: this.meta.width, y1: this.meta.height };
    this.boundsMemo = { key, box: b };
    return b;
  }

  private xformHandles(): { kind: HandleKind; index: number; x: number; y: number }[] {
    const b = this.xformBox();
    if (!b || (this.ptSel?.size === 1 && !this.floating && this.settings.tool === 'lasso')) return [];
    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, up = 34 / this.viewScale();
    const at: Record<string, [number, number]> = { tl: [b.x0, b.y0], tr: [b.x1, b.y0], br: [b.x1, b.y1], bl: [b.x0, b.y1], t: [mx, b.y0], r: [b.x1, my], b: [mx, b.y1], l: [b.x0, my], rot: [mx, b.y0 - up] };
    const small = (b.x1 - b.x0) * this.viewScale() < 50 || (b.y1 - b.y0) * this.viewScale() < 50;
    return XF.map((k, index) => ({ kind: 'xf' as HandleKind, index, x: at[k][0], y: at[k][1] })).filter((q) => !small || q.index < 4 || XF[q.index] === 'rot');
  }

  private xformStart(pointerId: number, kind: string, d: { x: number; y: number }) {
    const box = this.xformBox();
    if (!box) return;
    const o = this.selected, ids = new Set<string>();
    walkFlat(o, (c) => ids.add(c.id));
    const target = this.floating ? 'lasso' : this.settings.tool === 'lasso' && this.ptSel ? 'points' : 'obj';
    this.xform = {
      pointerId, kind, target, box, start: { x: d.x, y: d.y }, m: new DOMMatrix(), ids, t0: this.floating?.t,
      before: target === 'points' ? cloneObj(this.root) : undefined, pts0: target === 'points' ? structuredClone(outlineLoops(o.props ?? {})) : undefined,
    };
  }

  private xformMove(d: { x: number; y: number }, free = false) {
    const x = this.xform!, b = x.box, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const about = (ax: number, ay: number, m: DOMMatrix) => new DOMMatrix().translate(ax, ay).multiply(m).translate(-ax, -ay);
    const lim = (k: number) => Math.abs(k) < 0.02 ? 0.02 * (Math.sign(k) || 1) : k;
    const w = b.x1 - b.x0 || 1, hh = b.y1 - b.y0 || 1;
    const dx = d.x - x.start.x, dy = d.y - x.start.y;
    if (x.kind === 'move') x.m = new DOMMatrix().translate(Math.round(dx), Math.round(dy));
    else if (x.kind === 'rot') {
      let a = (Math.atan2(d.y - cy, d.x - cx) - Math.atan2(x.start.y - cy, x.start.x - cx)) * 180 / Math.PI;
      const near = Math.round(a / 15) * 15;
      if (Math.abs(a - near) < 2.5) a = near;
      x.m = about(cx, cy, new DOMMatrix().rotate(a));
      this.zoomNote(`${Math.round(((a + 540) % 360) - 180)}°`);
    } else {
      const left = x.kind.includes('l'), top = x.kind === 't' || x.kind[0] === 't';
      const ax = left ? b.x1 : b.x0, ay = top ? b.y1 : b.y0;
      const kx = lim(1 + (left ? -dx : dx) / w), ky = lim(1 + (top ? -dy : dy) / hh);
      if (x.kind.length === 2) {
        // corners keep the proportions (Shift: free)
        const k = lim(((left ? -dx : dx) * w + (top ? -dy : dy) * hh) / (w * w + hh * hh) + 1);
        x.m = about(ax, ay, free ? new DOMMatrix().scale(kx, ky) : new DOMMatrix().scale(k, k));
        this.zoomNote(free ? `${Math.round(kx * 100)}% × ${Math.round(ky * 100)}%` : `${Math.round(k * 100)}%`);
      } else {
        const hor = x.kind === 'l' || x.kind === 'r';
        x.m = about(ax, ay, new DOMMatrix().scale(hor ? kx : 1, hor ? 1 : ky));
        this.zoomNote(`${Math.round((hor ? kx : ky) * 100)}%`);
      }
    }
    this.xformShow();
    this.requestRender();
  }

  /** Applies the drag so far to the lasso selection or the picked points (objects are shown through the renderer). */
  private xformShow() {
    const x = this.xform!;
    if (x.target === 'lasso' && this.floating) {
      const o = findObj(this.root, this.floating.objId)!;
      this.floating.t = new DOMMatrix().translate(-o.x, -o.y).multiply(x.m).translate(o.x, o.y).multiply(x.t0!);
    } else if (x.target === 'points') {
      const o = this.selected, r = (v: number) => Math.round(v * 10) / 10;
      let i = 0;
      const loops = x.pts0!.map((l) => l.map((q) => {
        if (!this.ptSel?.has(i++)) return { ...q };
        const n = new DOMPoint(q.x + o.x, q.y + o.y).matrixTransform(x.m);
        return { x: r(n.x - o.x), y: r(n.y - o.y) };
      }));
      o.props!.points = loops[0];
      if (loops.length > 1) o.props!.more = loops.slice(1);
    }
  }

  private noteTimer = 0;
  private zoomNote(t: string) { this.xfNote.textContent = t; this.xfNote.classList.add('show'); clearTimeout(this.noteTimer); this.noteTimer = window.setTimeout(() => this.xfNote.classList.remove('show'), 900); }

  private xformEnd(cancel: boolean) {
    const x = this.xform!;
    if (cancel) { x.m = new DOMMatrix(); this.xformShow(); }
    this.xform = null;
    if (!x.m.isIdentity) {
      if (x.target === 'obj') this.transformSelected(x.m, x.kind === 'rot' ? 'Rotate' : 'Resize');
      else if (x.target === 'points') this.pushTreeStep(x.before!, 'Move points');
    }
    this.requestRender();
  }

  /** Mirror and quarter-turn buttons: work on the lasso selection, picked points or the selected object. */
  private xformBy(m: DOMMatrix, label: string) {
    const b = this.xformBox();
    if (!b) { toast('Nothing to change here'); return; }
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    this.xformStart(-1, 'button', { x: 0, y: 0 });
    const x = this.xform!;
    x.m = new DOMMatrix().translate(cx, cy).multiply(m).translate(-cx, -cy);
    this.xformShow();
    this.xform = null;
    if (x.target === 'obj') this.transformSelected(x.m, label);
    else if (x.target === 'points') this.pushTreeStep(x.before!, label);
    this.requestRender();
  }

  /** Puts a transform (document coordinates) into the selected object and everything inside it. One undo step. */
  private transformSelected(T: DOMMatrix, label: string) {
    const before = cloneObj(this.root), sel = this.selectedId, n = this.history.size;
    const k = Math.sqrt(Math.abs(T.a * T.d - T.b * T.c)), r = (v: number) => Math.round(v * 1000) / 1000;
    const swaps: { id: string; old: TileLayer; neu: TileLayer }[] = [];
    walkFlat(this.selected, (o) => {
      if (is3D(o)) { get3D()?.apply(o, T); return; }
      if (o.type === 'lighting') { const q = new DOMPoint(o.x, o.y).matrixTransform(T); o.x = Math.round(q.x); o.y = Math.round(q.y); return; }
      if (['canvas', 'particle', 'material', 'camera', 'video', 'sound', 'transition'].includes(o.type)) return;
      const P = new DOMMatrix().translate(o.x, o.y), own = P.inverse().multiply(T).multiply(P), p = o.props;
      const at = (q: { x: number; y: number }) => { const v = new DOMPoint(q.x, q.y).matrixTransform(own); return { x: Math.round(v.x * 10) / 10, y: Math.round(v.y * 10) / 10 }; };
      const ox = o.x, oy = o.y;
      if (o.type === 'drawing') {
        const old = this.layers.get(o.id);
        if (old?.tiles.size) swaps.push({ id: o.id, old, neu: transformLayer(old, own) });
      } else if (PATH_TYPES.includes(o.type) && p) {
        p.points = (p.points ?? []).map(at);
        if (p.more) p.more = p.more.map((l: { x: number; y: number }[]) => l.map(at));
        if (o.type === 'line') p.thickness = r((p.thickness ?? 0) * k);
      } else if (o.type === 'gradient' && p) {
        const a = at({ x: p.x0, y: p.y0 }), b = at({ x: p.x1, y: p.y1 });
        p.x0 = a.x; p.y0 = a.y; p.x1 = b.x; p.y1 = b.y;
      } else if (o.type === 'hatching' && p && (p.mode === 'shape' || p.mode === 'line')) {
        p.spacing = r((p.spacing ?? 16) * k); p.thickness = r((p.thickness ?? 2) * k);
      } else if (p && ['text', 'image', 'pattern', 'noise', 'hatching', 'fractal'].includes(o.type)) {
        const par = findParent(this.root, o.id);
        if (o.type === 'text' && par?.type === 'line') p.size = r((p.size ?? 64) * k);
        else {
          const N = T.multiply(P).multiply(objMatrix(o) ?? new DOMMatrix());
          o.x = r(N.e); o.y = r(N.f);
          const sx = Math.hypot(N.a, N.b) || 1e-3, rot = Math.atan2(N.b, N.a), c = Math.cos(rot), s2 = Math.sin(rot);
          const sy = c * N.d - s2 * N.c || 1e-3, sh = c * N.c + s2 * N.d;
          p.rot = r(rot * 180 / Math.PI); p.sx = r(sx); p.sy = r(sy); p.sk = r(sh / sy);
        }
      }
      const er = this.layers.get(eraseId(o.id));
      if (er?.tiles.size) swaps.push({ id: eraseId(o.id), old: er, neu: transformLayer(er, new DOMMatrix().translate(ox - o.x, oy - o.y).multiply(own)) });
    });
    this.commitTree(label, before, sel);
    if (swaps.length) {
      const put = (w: 'old' | 'neu') => {
        for (const q of swaps) {
          this.layers.set(q.id, q[w]);
          for (const key of [...q.old.tiles.keys(), ...q.neu.tiles.keys()]) this.dirtyTiles.add(q.id + '|' + key);
          this.scheduleThumb(q.id);
        }
        this.markDirty();
        this.requestRender();
      };
      put('neu');
      this.history.push({ label, undo: () => put('old'), redo: () => put('neu') });
      this.history.merge(this.history.size - n, label);
    }
  }

  /** Lasso: removes the selected pixels. */
  private deleteFloating(label = 'Delete selection') {
    const fl = this.floating;
    if (!fl) { this.deletePoints(); return; }
    this.floating = null;
    this.pushTileStep(fl.objId, fl.before, label);
    this.updateLassoBar();
  }

  /** Removes the control points picked with the lasso. */
  private deletePoints() {
    const o = this.selected, sel = this.ptSel;
    if (!sel || !PATH_TYPES.includes(o.type)) return;
    const min = o.type === 'line' ? 2 : 3;
    let i = 0;
    const loops = outlineLoops(o.props ?? {}).map((l) => l.filter(() => !sel.has(i++))).filter((l) => l.length >= min);
    if (!loops.length) { toast(`Needs at least ${min} points`); return; }
    this.ptSel = null;
    this.change('Delete points', () => { o.props!.points = loops[0]; if (loops.length > 1) o.props!.more = loops.slice(1); else delete o.props!.more; });
    this.updateLassoBar();
  }

  /** The bar under the picture: what can be done with the selection or the selected object right now. */
  private updateLassoBar() {
    if (!this.lassoBar) return;
    const fl = !!this.floating, lasso = this.settings.tool === 'lasso', pts = lasso && !!this.ptSel && !fl;
    const obj = this.settings.tool === 'move' && !!this.xformBox();
    const b = (label: string, ic: string, fn: () => void, title = label, cls = '') => h('button', { class: 'btn small ' + cls, title, onclick: fn }, h('span', { class: 'ic', html: ic }), label);
    const items: HTMLElement[] = [];
    if (fl || pts || obj) items.push(
      b('Mirror', icons.mirrorH, () => this.xformBy(new DOMMatrix().scale(-1, 1), 'Mirror'), 'Mirror left to right'),
      b('Flip', icons.mirrorV, () => this.xformBy(new DOMMatrix().scale(1, -1), 'Mirror'), 'Mirror top to bottom'),
      b('90°', icons.rotate, () => this.xformBy(new DOMMatrix().rotate(90), 'Rotate'), 'Turn a quarter to the right'));
    if (fl) items.push(
      b('Copy', icons.duplicate, () => this.copySelection()), b('Cut', icons.cut, () => this.copySelection(true)),
      b('Duplicate', icons.duplicate, () => this.duplicateFloating()), b('New object', icons.plus, () => this.selectionToObject(), 'Move the selection into its own Drawing'));
    if (fl || pts) items.push(b('Delete', icons.trash, () => this.deleteFloating()));
    if (lasso && !fl && !pts && clipboard && this.selected.type === 'drawing') items.push(b('Paste', icons.duplicate, () => this.pasteSelection()));
    if (fl || pts) items.push(b('Done', icons.check, () => { this.dropFloating(); this.ptSel = null; this.updateLassoBar(); this.requestRender(); }, 'Done', 'primary'));
    this.lassoBar.replaceChildren(...items);
    this.lassoBar.classList.toggle('show', items.length > 0);
  }

  private pickColor(x: number, y: number) {
    const c = sampleColor(this.root, { ...this.envNoStroke(), videoAt: (o: Obj) => this.videoIndex(o, this.cur) }, x, y);
    if (!c) { toast('Nothing there'); return; }
    this.settings.color = c;
    pushRecent(c);
    this.saveSettings();
    this.refreshTools();
    toast('Picked ' + c);
    if (this.settings.tool === 'picker') this.setTool('pen');
  }

  // Move tool: tap selects the object under the pen; drag moves the selected object.
  private startMove(e: PointerEvent, d: DOMPoint) {
    const insideCam = (() => {
      if (this.selected.type === 'lighting') return Math.hypot(d.x - this.selected.x, d.y - this.selected.y) < Math.max(24, 30 / this.viewScale());
      if (this.selected.type !== 'camera') return false;
      const r = cameraRect(this.selected, this.meta.width, this.meta.height);
      const p = new DOMPoint(d.x - r.cx, d.y - r.cy).matrixTransform(new DOMMatrix().rotate(-r.rot));
      return Math.abs(p.x) <= r.w / 2 && Math.abs(p.y) <= r.h / 2;
    })();
    const hit = insideCam ? null : this.hitTest(d.x, d.y);
    const on = this.surfaceOf(this.selected), at = on && hit === on ? this.toSurface(on, d) : null;
    if (hit && !at && hit.id !== this.selectedId && !this.isInside(hit, this.selected)) {
      this.selectedId = hit.id;
      this.renderPanel();
    }
    const o = this.selected;
    if (this.lockedBy(o)) { toast(`“${this.lockedBy(o)!.name}” is locked`); this.requestRender(); return; }
    const objs: { o: Obj; x: number; y: number }[] = [];
    walkFlat(o, (c) => { if (!['canvas', 'effect', 'material'].includes(c.type)) objs.push({ o: c, x: c.x, y: c.y }); });
    if (!objs.length) { this.requestRender(); return; }
    this.moveDrag = { pointerId: e.pointerId, start: at ?? d, host: at ? on! : undefined, objs, moved: false, before: cloneObj(this.root) };
    this.requestRender();
  }

  private isInside(o: Obj, parent: Obj) {
    let r = false;
    walk(parent, (c) => { if (c.id === o.id) r = true; });
    return r;
  }

  private endMove() {
    const md = this.moveDrag!;
    this.moveDrag = null;
    if (!md.moved) return;
    this.pushTreeStep(md.before, 'Move');
  }

  /** Topmost visible Drawing with paint at a document point. */
  hitTest(x: number, y: number): Obj | null {
    const order: Obj[] = [];
    walkFlat(this.root, (o) => { if (is3D(o) && o.visible) order.push(o); if (['drawing', 'text', 'image', 'shape', 'cutout', 'line', 'video'].includes(o.type) && o.visible) order.push(o); });
    const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
    for (let i = order.length - 1; i >= 0; i--) {
      const o = order[i];
      if (is3D(o)) {
        // of 3D objects over each other, the nearest one
        const e = get3D(); let best: Obj | null = null, near = Infinity;
        for (let j = i; j >= 0 && is3D(order[j]); j--) { const q = e?.hit(order[j], this.meta.width, this.meta.height, x, y); if (q && q.dist < near) { near = q.dist; best = order[j]; } }
        if (best) return best;
        while (i > 0 && is3D(order[i - 1])) i--;
        continue;
      }
      if (o.type !== 'drawing') {
        const b = this.ownBounds(o);
        if (!b || x < b.x0 || y < b.y0 || x > b.x1 || y > b.y1) continue;
        if (o.type === 'shape' || o.type === 'cutout') { if (probe.isPointInPath(outlinePath(o.props!), x - o.x, y - o.y)) return o; continue; }
        if (o.type === 'line') { probe.lineWidth = Math.max(12, o.props!.thickness || 0); if (probe.isPointInStroke(outlinePath(o.props!, false), x - o.x, y - o.y)) return o; continue; }
        return o;
      }
      const l = this.layers.get(o.id);
      if (!l) continue;
      const lx = Math.floor(x - o.x), ly = Math.floor(y - o.y);
      const t = l.get(Math.floor(lx / TILE), Math.floor(ly / TILE));
      if (!t) continue;
      const a = t.getContext('2d')!.getImageData(((lx % TILE) + TILE) % TILE, ((ly % TILE) + TILE) % TILE, 1, 1).data[3];
      if (a > 10) return o;
    }
    return null;
  }

  // ---------- touch gestures ----------
  // One finger: nothing (palm rest). Two fingers: pan, pinch-zoom, rotate.
  // Two-finger tap: undo. Three-finger tap: redo.
  private touchDown(e: PointerEvent) {
    if (this.stroke || this.moveDrag || this.xform) return; // pen is active: ignore the palm
    this.capture(e.pointerId);
    const p = this.local(e);
    this.touches.set(e.pointerId, { id: e.pointerId, x: p.x, y: p.y, sx: p.x, sy: p.y });
    const n = this.touches.size;
    if (n === 1) {
      this.gesture = null;
      return;
    }
    const [a, b] = [...this.touches.values()];
    if (!this.gesture) {
      this.gesture = { t0: performance.now(), max: n, moved: false, view0: this.view, a: { ...a }, b: { ...b }, active: false };
    } else {
      this.gesture.max = Math.max(this.gesture.max, n);
      if (n >= 2) { this.gesture.a = { ...a }; this.gesture.b = { ...b }; this.gesture.view0 = this.view; }
    }
  }

  private touchMove(e: PointerEvent) {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    const p = this.local(e);
    t.x = p.x; t.y = p.y;
    const g = this.gesture;
    if (!g || this.touches.size < 2) return;
    const a = this.touches.get(g.a.id), b = this.touches.get(g.b.id);
    if (!a || !b) return;
    const moved = Math.max(Math.hypot(a.x - a.sx, a.y - a.sy), Math.hypot(b.x - b.sx, b.y - b.sy));
    if (moved > 10) g.moved = true;
    if (!g.moved) return;
    const vs = { x: g.b.x - g.a.x, y: g.b.y - g.a.y };
    const vp = { x: b.x - a.x, y: b.y - a.y };
    const ls = Math.hypot(vs.x, vs.y) || 1, lp = Math.hypot(vp.x, vp.y) || 1;
    let k = lp / ls;
    const ang = (Math.atan2(vp.y, vp.x) - Math.atan2(vs.y, vs.x)) * 180 / Math.PI;
    const cur = Math.hypot(g.view0.a, g.view0.b);
    k = Math.max(0.03, Math.min(40, cur * k)) / cur;
    let v = new DOMMatrix().translate(a.x, a.y).rotate(ang).scale(k, k).translate(-g.a.x, -g.a.y).multiply(g.view0);
    // snap rotation to straight when close
    const rot = Math.atan2(v.b, v.a) * 180 / Math.PI;
    const snapTo = Math.round(rot / 90) * 90;
    if (Math.abs(rot - snapTo) < 4) {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      v = new DOMMatrix().translate(mx, my).rotate(snapTo - rot).translate(-mx, -my).multiply(v);
    }
    this.view = v;
    this.viewMoved();
  }

  private touchUp(e: PointerEvent) {
    if (!this.touches.has(e.pointerId)) return;
    this.touches.delete(e.pointerId);
    const g = this.gesture;
    if (this.touches.size === 0) {
      if (g && !g.moved && performance.now() - g.t0 < 350) {
        if (g.max === 2) this.undo(true);
        else if (g.max >= 3) this.redo(true);
      }
      this.gesture = null;
    } else if (g && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      g.a = { ...a, sx: a.x, sy: a.y }; g.b = { ...b, sx: b.x, sy: b.y }; g.view0 = this.view;
      a.sx = a.x; a.sy = a.y; b.sx = b.x; b.sy = b.y;
    }
  }

  // ---------- undo ----------
  undo(fromGesture = false) {
    if (this.stroke || this.xform || this.moveDrag) return;
    if (this.pointsDraft) {
      // takes back the last point
      this.pointsDraft.pts.pop();
      if (this.pointsDraft.pts.length) this.redrawPoints(); else { this.pointsDraft = null; this.requestRender(); }
      return;
    }
    if (this.floating) { this.cancelFloating(); toast('Undo: Selection'); return; }
    const l = this.history.undo();
    if (l) toast('Undo: ' + l); else if (fromGesture) toast('Nothing to undo');
  }

  redo(fromGesture = false) {
    if (this.stroke || this.xform || this.moveDrag || this.pointsDraft) return;
    this.dropFloating();
    const l = this.history.redo();
    if (l) toast('Redo: ' + l); else if (fromGesture) toast('Nothing to redo');
  }

  private updateUndoButtons() {
    if (!this.undoBtn) return;
    this.undoBtn.disabled = !this.history.canUndo;
    this.redoBtn.disabled = !this.history.canRedo;
  }

  // ---------- objects panel ----------
  renderPanel() {
    this.frameBox?.refresh();
    this.soundEditor?.refresh();
    const rows: HTMLElement[] = [];
    const sel = this.selectedId;
    const addRows = (o: Obj, depth: number, parentHidden: boolean) => {
      const hiddenByParent = parentHidden && !o.ignoreParentHide;
      rows.push(this.row(o, depth, o.id === sel, hiddenByParent));
      if (!o.collapsed) for (const c of o.children) addRows(c, depth + 1, hiddenByParent || !o.visible);
    };
    addRows(this.root, 0, false);
    this.panelList.replaceChildren(...rows);
    this.renderParams();
    if (this.ptSel && !PATH_TYPES.includes(this.selected.type)) this.ptSel = null;
    this.updateLassoBar();
  }

  private row(o: Obj, depth: number, selected: boolean, hiddenByParent: boolean): HTMLElement {
    const eye = h('button', { class: 'row-eye' + (hiddenByParent ? ' dim' : ''), html: o.visible ? icons.eye : icons.eyeOff, title: 'Show / hide · long-press to solo' });
    let pressT = 0, longPressed = false;
    eye.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      longPressed = false;
      pressT = window.setTimeout(() => { longPressed = true; this.toggleSolo(o); }, 550);
    });
    eye.addEventListener('pointerup', () => clearTimeout(pressT));
    eye.addEventListener('pointerleave', () => clearTimeout(pressT));
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      if (longPressed) return;
      if (this.solo) { this.solo = null; this.renderPanel(); this.requestRender(); return; }
      this.change(o.visible ? 'Hide' : 'Show', () => { o.visible = !o.visible; });
    });
    const hasKids = o.children.length > 0;
    const caret = h('button', {
      class: 'row-caret' + (hasKids ? '' : ' none'), html: o.collapsed ? icons.chevron : icons.chevronDown,
      onclick: (e: Event) => { e.stopPropagation(); if (!hasKids) return; o.collapsed = !o.collapsed; this.renderPanel(); this.markDirty(); },
    });
    const preview = this.previewEl(o);
    const tags: HTMLElement[] = [];
    if (o.locked) tags.push(h('span', { class: 'row-tag lock', html: icons.lock, title: 'Locked' }));
    if (o.ignoreParentHide) tags.push(h('span', { class: 'row-tag pin', html: icons.pinned, title: 'Cannot be hidden by parent' }));
    if (o.reference) tags.push(h('span', { class: 'row-tag ref', html: icons.ref, title: 'Reference: not exported' }));
    if (this.solo && this.solo.has(o.id) && [...this.solo][this.solo.size - 1] === o.id) tags.push(h('span', { class: 'row-tag solo' }, 'Solo'));
    const name = h('span', { class: 'row-name' }, o.name);
    const row = h('div', {
      class: 'obj-row' + (selected ? ' selected' : '') + (!o.visible || hiddenByParent ? ' is-hidden' : ''),
      style: { paddingLeft: 4 + depth * 14 + 'px' },
      onclick: () => {
        if (this.selectedId === o.id) { this.renameObj(o); return; }
        this.dropFloating();
        this.finishPoints();
        this.ptSel = null;
        this.selectedId = o.id;
        if (this.objectViewId && o.type !== 'canvas') { this.setObjectView(o.id); return; }
        this.renderPanel(); this.requestRender();
      },
    }, eye, caret, h('span', { class: 'row-type', html: typeIcon(o.type, o.color) }), name, ...tags, preview);
    row.dataset.id = o.id;
    this.attachRowDrag(row, o);
    return row;
  }

  // ---------- object types ----------
  private outlineDraft: { pointerId: number; pts: { x: number; y: number }[] } | null = null;
  lastPoint = -1;

  /** Shapes, Cutouts and Lines whose outline helps right now: the selected one and those above the selection. */
  private outlineObjs(): Obj[] {
    if (this.exportView || this.surfaceOf(this.selected)) return [];
    const out: Obj[] = [];
    let c: Obj | null = this.selected;
    while (c) { if (PATH_TYPES.includes(c.type)) out.push(c); c = findParent(this.root, c.id); }
    return out;
  }

  /** Own bounds of a non-Drawing object (doc coords), or null. */
  ownBounds(o: Obj): { x0: number; y0: number; x1: number; y1: number } | null {
    const p = o.props ?? {};
    if (PATH_TYPES.includes(o.type) && p.points?.length) {
      const pad = o.type === 'line' ? (p.thickness || 0) / 2 + 2 : 2;
      const xs: number[] = [], ys: number[] = [];
      for (const l of outlineLoops(p)) for (const q of l) { xs.push(q.x); ys.push(q.y); }
      return { x0: Math.min(...xs) - pad + o.x, y0: Math.min(...ys) - pad + o.y, x1: Math.max(...xs) + pad + o.x, y1: Math.max(...ys) + pad + o.y };
    }
    const turned = (b: { x: number; y: number; w: number; h: number }) => {
      const m = new DOMMatrix().translate(o.x, o.y).multiply(objMatrix(o) ?? new DOMMatrix());
      return boxOf([[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m)));
    };
    if (o.type === 'text' && p.text) {
      const par = findParent(this.root, o.id);
      if (par?.type === 'line' && par.props?.points?.length > 1) { const b = this.ownBounds(par)!, z = p.size || 64; return { x0: b.x0 - z, y0: b.y0 - z, x1: b.x1 + z, y1: b.y1 + z }; }
      return turned(textBounds(p));
    }
    if (is3D(o)) return get3D()?.bounds(o, this.meta.width, this.meta.height) ?? null;
    if (o.type === 'lighting') return { x0: o.x - 24, y0: o.y - 24, x1: o.x + 24, y1: o.y + 24 };
    if (o.type === 'image' && p.src) return turned({ x: 0, y: 0, w: p.w || 0, h: p.h || 0 });
    if (o.type === 'video' && p.w) return { x0: o.x, y0: o.y, x1: o.x + p.w, y1: o.y + p.w * (p.vh || 1) / (p.vw || 1) };
    return null;
  }

  /** Records a tree change made outside change() (handles, outlines) as one undo step. */
  private pushTreeStep(before: Obj, label: string) {
    this.commitTree(label, before, this.selectedId);
  }

  private outlineDown(e: PointerEvent, d: DOMPoint) {
    this.outlineDraft = { pointerId: e.pointerId, pts: [{ x: d.x, y: d.y }] };
  }

  private outlineUp(cancel: boolean) {
    const od = this.outlineDraft!;
    this.outlineDraft = null;
    const o = this.outlineFor ? findObj(this.root, this.outlineFor) : null;
    this.requestRender();
    if (cancel || !o || od.pts.length < 2) return;
    const closed = o.type !== 'line';
    const pts = simplifyStroke(od.pts.map((q) => ({ x: q.x - o.x, y: q.y - o.y })), Math.max(2, 6 / this.viewScale()), closed);
    if (closed && pts.length < 3) { toast('Draw a closed outline'); return; }
    this.outlineFor = null;
    this.change(o.type === 'line' ? 'Draw line' : 'Draw outline', () => { const t = findObj(this.root, o.id)!; t.props = { ...(t.props ?? {}), points: pts }; });
    toast(`${pts.length} control points · drag them to adjust`);
  }

  /** "Drawing stays inside its shape": cut a stroke to the Shapes / Cutouts above its Drawing. */
  private clipToShapes(o: Obj, stroke: Stroke) {
    if (stroke.direct) return;
    const regions: Obj[] = [];
    let c = findParent(this.root, o.id);
    while (c && !is3D(c)) { if ((c.type === 'shape' || c.type === 'cutout') && (c.props?.points?.length ?? 0) > 2) regions.push(c); c = findParent(this.root, c.id); }
    if (!regions.length) return;
    for (const [k, t] of stroke.buffer.tiles) {
      const [tx, ty] = parseKey(k);
      const g = t.getContext('2d')!;
      for (const r of regions) {
        g.save();
        g.setTransform(1, 0, 0, 1, -tx * TILE + r.x - o.x, -ty * TILE + r.y - o.y);
        g.globalCompositeOperation = r.type === 'shape' ? 'destination-in' : 'destination-out';
        g.fill(outlinePath(r.props!));
        g.restore();
      }
    }
  }

  /** Default settings for a new object of a type. */
  private newObjOf(type: ObjType, host: Obj | null = null): Obj | null {
    const { w: W, h: H } = host ? surfaceSize(host) : { w: this.meta.width, h: this.meta.height }, col = this.settings.color;
    const names: Record<string, string> = { drawing: 'Drawing', color: 'Color', group: 'Group', shape: 'Shape', cutout: 'Cutout', line: 'Line', gradient: 'Gradient', image: 'Image', pattern: 'Pattern', noise: 'Noise', material: 'Material', particle: 'Particle', mesh: 'Mesh', plane: 'Plane', dummy: 'Dummy', lighting: 'Light', text: 'Text', effect: 'Effect', hatching: 'Hatching', fractal: 'Fractal', default: 'Default', camera: 'Camera' };
    const o = makeObj(type, this.nextName(names[type] ?? type));
    // a default outline in the middle of what is on screen
    const r = this.stage.getBoundingClientRect();
    // (or in the middle of the side that faces you, on a 3D surface)
    const face = host && (this.toSurface(host, host) ?? { x: W / 2, y: H / 2 });
    const c = face ?? this.toDoc(r.width / 2, r.height / 2), size = Math.round(Math.min(this.meta.width, this.meta.height) * 0.35);
    const R = Math.min(W, H) * (host ? 0.15 : 0.22);
    const mid = { x: Math.round(c.x), y: Math.round(c.y) };
    const ring = Array.from({ length: 8 }, (_, i) => ({ x: Math.round(c.x + Math.cos(i * Math.PI / 4) * R), y: Math.round(c.y + Math.sin(i * Math.PI / 4) * R * 0.8) }));
    switch (type) {
      case 'color': o.color = col; break;
      case 'shape': case 'cutout': o.props = { points: ring, smooth: 0.8 }; break;
      case 'line': o.props = { points: [{ x: c.x - R, y: c.y + R * 0.3 }, { x: c.x - R * 0.3, y: c.y - R * 0.4 }, { x: c.x + R * 0.4, y: c.y + R * 0.3 }, { x: c.x + R, y: c.y - R * 0.3 }].map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })), smooth: 0.6, thickness: 8, color: col }; break;
      case 'gradient': o.props = { kind: 'linear', c0: col, c1: '#ffffff', x0: Math.round(W / 2), y0: 0, x1: Math.round(W / 2), y1: H, range: 1, strength: 1 }; break;
      case 'noise': o.props = { look: 'smooth', noise: 'clouds', scale: 120, contrast: 1.3, seed: 1, c0: col, c1: '#ffffff', pixel: 16, dotSize: 0.9, spacing: 14 }; break;
      case 'hatching': o.props = { mode: 'simple', angle: 45, angle2: 135, spacing: 16, thickness: 2, color: col, opacity: 1 }; break;
      case 'fractal': o.props = { formula: 'mandelbrot', iterations: 150, zoom: 1, rotation: 0, palette: 'fire', inside: '#000000', jr: -0.8, ji: 0.156, power: 2, depth: 10, branchAngle: 25, ratio: 0.72, thickness: 1.5, seed: 1, color: col, background: '#ffffff' }; break;
      case 'effect': o.props = { effect: 'bw', amount: 40, size: 12, levels: 4, dither: 'none', groups: 3, coloring: 'greys', threshold: 40, color: '#ff8a3c' }; break;
      case 'text': o.props = { text: 'Text', size: Math.round(H / 8), font: 'sans', color: col, align: 'left', bold: false, italic: false }; o.x = Math.round(c.x - H / 6); o.y = Math.round(c.y - H / 16); break;
      case 'pattern': o.props = { scale: 1 }; break;
      case 'material': o.props = { preset: 'metal', strength: 1, depth: 60, light: 225 }; break;
      case 'particle': o.props = { preset: 'snow', from: 'area', seed: 1, ...PARTICLES.snow.p }; break;
      case 'mesh': Object.assign(o, mid); o.props = { form: 'cube', size, z: Math.round(size * 0.8), rx: 20, ry: -30, rz: 0, sx: 1, sy: 1, sz: 1, color: '#dcdce0' }; break;
      case 'plane': Object.assign(o, mid); o.props = { w: Math.round(size * 1.4), h: size, z: Math.round(size * 0.5), rx: -35, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, color: '#ffffff' }; break;
      case 'dummy': Object.assign(o, mid); o.reference = true; o.props = { size: Math.round(this.meta.height * 0.7), z: Math.round(this.meta.height * 0.2), rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, color: '#d8b283', ...poseProps('stand') }; break;
      case 'lighting': o.x = Math.round(this.meta.width * 0.25); o.y = Math.round(this.meta.height * 0.15); o.props = { kind: 'sun', strength: 1, ambient: 0.35, soft: 0.4, z: Math.round(Math.max(this.meta.width, this.meta.height) * 0.5), color: '#ffffff' }; break;
      case 'camera': o.props = { w: Math.round(W * 0.8), rot: 0 }; o.name = 'Camera'; break;
      case 'transition': o.props = { kind: 'fadeBlack', length: 6 }; o.name = 'Transition'; break;
    }
    return o;
  }

  /** Add → Search pictures online: the picture comes in as a Reference image. */
  private async addSearchedImage(inside: boolean) {
    const r = await searchImages();
    if (!r) return;
    await this.addObject('image', inside, { file: new File([r.blob], 'picture', { type: r.blob.type }), credit: r.credit });
  }

  private async addObject(type: ObjType, inside: boolean, found?: { file: File; credit: Credit }) {
    const host = is3D({ type } as Obj) || type === 'lighting' ? null : inside && is3D(this.selected) ? this.selected : this.surfaceOf(this.selected);
    if (is3D({ type } as Obj) || type === 'lighting') await load3D().catch(() => toast('3D could not start on this device'));
    const o = this.newObjOf(type, host);
    if (!o) return;
    if (found) {
      o.reference = true;
      o.name = (found.credit.title || 'Reference').slice(0, 32);
    }
    if (type === 'image' || type === 'pattern') {
      const file = found?.file ?? await pickImageFile();
      if (!file) return;
      const { src, w, h: ih } = await fileToDataUrl(file, 2048);
      if (type === 'pattern') o.props = { src, scale: 1 };
      else {
        const A = host ? surfaceSize(host) : { w: this.meta.width, h: this.meta.height }, fill = host?.type === 'plane' || (host && host.props?.form !== 'cube') ? 1 : 0.8;
        const s = Math.min(host ? 4 : 1, (A.w * fill) / w, (A.h * fill) / ih);
        o.props = { src, w: Math.round(w * s), h: Math.round(ih * s), ...(found ? { credit: found.credit } : {}) };
        o.x = Math.round((A.w - w * s) / 2); o.y = Math.round((A.h - ih * s) / 2);
      }
    }
    if (type === 'text') {
      const t = await prompt('Text', 'Text', 'Add');
      if (!t) return;
      o.props!.text = t;
    }
    if (this.anim && type === 'camera' && findCamera(this.root)) { toast('There is already a Camera in this frame'); return; }
    if (type === 'sound') {
      const s = this.selected;
      const host = s.type === 'default' ? s : this.root.children.find((c) => c.type === 'default' && this.isInside(s, c));
      await this.importSound(this.cur, host);
      return;
    }
    if (type === 'video') {
      const s = this.selected;
      const host = s.type === 'default' ? s : this.root.children.find((c) => c.type === 'default' && this.isInside(s, c));
      await this.importVideo(this.cur, host);
      return;
    }
    if (type === 'transition') {
      if (sceneOf(this.root)!.children.some((c) => c.type === 'transition')) { toast('This scene already has a Transition'); return; }
      this.change('Add transition', () => { sceneOf(this.root)!.children.push(o); this.selectedId = o.id; });
      toast('The Transition plays over the last frames of this scene');
      return;
    }
    this.change('Add ' + type, () => {
      const s = this.selected;
      if (this.anim && (type === 'default' || type === 'camera' || s.type === 'canvas')) {
        // Animations: Defaults sit right under the Canvas, above the Scene; everything else goes in the Scene or a Default
        const scene = sceneOf(this.root)!;
        if (type === 'default') {
          const top = s.type === 'default' || s.type === 'scene' ? s : (this.root.children.find((c) => this.isInside(s, c)) ?? scene);
          this.root.children.splice(this.root.children.indexOf(top), 0, o);
        } else {
          const host = s.type === 'default' ? s : type === 'camera' ? (this.root.children.find((c) => c.type === 'default' && this.isInside(s, c)) ?? scene) : scene;
          host.children.push(o); host.collapsed = false;
        }
      } else if (inside || s.type === 'canvas' || s.type === 'group' || s.type === 'scene' || s.type === 'default') { s.children.push(o); s.collapsed = false; }
      else {
        const p = findParent(this.root, s.id) ?? this.root;
        p.children.splice(p.children.indexOf(s) + 1, 0, o);
      }
      this.selectedId = o.id;
      if (type === 'drawing') this.layers.set(o.id, new TileLayer());
    });
    if (type === 'dummy') toast('A Dummy is a drawing aid: it is left out of exports (switch Reference off to keep it)');
    if (PATH_TYPES.includes(type)) {
      this.outlineFor = o.id;
      if (!['pen', 'shape'].includes(this.settings.tool)) this.setTool('pen');
      toast(`Draw the ${type === 'line' ? 'line' : 'outline'} with the pen (or drag the points of the default one)`);
    }
  }

  // ---------- hold and drag to rearrange ----------
  private rowDrag: { id: string; pointerId: number; ghost: HTMLElement; target: { id: string; where: 'before' | 'after' | 'inside' } | null; scrollV: number } | null = null;
  private suppressRowClick = false;

  private attachRowDrag(row: HTMLElement, o: Obj) {
    if (o.type === 'canvas') return;
    let timer = 0, sx = 0, sy = 0, pid = -1;
    const cancelHold = () => { clearTimeout(timer); timer = 0; };
    row.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.row-eye, .row-caret') || e.button > 0) return;
      sx = e.clientX; sy = e.clientY; pid = e.pointerId;
      cancelHold();
      timer = window.setTimeout(() => { timer = 0; this.startRowDrag(row, o, pid, sx, sy); }, 380);
    });
    row.addEventListener('pointermove', (e) => {
      if (timer && e.pointerId === pid && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) cancelHold();
    });
    row.addEventListener('pointerup', cancelHold);
    row.addEventListener('pointercancel', cancelHold);
    row.addEventListener('click', (e) => { if (this.suppressRowClick) { e.stopImmediatePropagation(); e.preventDefault(); this.suppressRowClick = false; } }, true);
  }

  private startRowDrag(row: HTMLElement, o: Obj, pointerId: number, x: number, y: number) {
    navigator.vibrate?.(15);
    void x;
    const r = row.getBoundingClientRect();
    const ghost = h('div', { class: 'row-ghost', style: { width: r.width + 'px', left: r.left + 'px', top: y - r.height / 2 + 'px' } },
      h('span', { class: 'row-type', html: typeIcon(o.type, o.color) }), h('span', { class: 'row-name' }, o.name));
    document.body.append(ghost);
    row.classList.add('drag-src');
    this.rowDrag = { id: o.id, pointerId, ghost, target: null, scrollV: 0 };
    const move = (e: PointerEvent) => { if (e.pointerId === pointerId) { e.preventDefault(); this.rowDragMove(e.clientX, e.clientY); } };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.endRowDrag(e.type === 'pointerup');
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    this.rowDragMove(x, y);
    const tick = () => {
      if (!this.rowDrag) return;
      if (this.rowDrag.scrollV) this.panelList.scrollTop += this.rowDrag.scrollV;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private rowDragMove(_x: number, y: number) {
    const d = this.rowDrag!;
    d.ghost.style.top = y - 17 + 'px';
    const lr = this.panelList.getBoundingClientRect();
    d.scrollV = y < lr.top + 30 ? -6 : y > lr.bottom - 30 ? 6 : 0;
    this.panelList.querySelectorAll('.drop-before, .drop-after, .drop-inside').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-inside'));
    d.target = null;
    const el = (document.elementsFromPoint(lr.left + lr.width / 2, y).find((e) => (e as HTMLElement).classList?.contains('obj-row')) as HTMLElement | undefined);
    if (!el || !el.dataset.id) return;
    const t = findObj(this.root, el.dataset.id);
    const dragged = findObj(this.root, d.id);
    if (!t || !dragged || t.id === d.id || findObj(dragged, t.id)) return;
    const er = el.getBoundingClientRect();
    const f = (y - er.top) / er.height;
    let where: 'before' | 'after' | 'inside' = f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside';
    if (where === 'inside' && !canHaveChildren(t)) where = f < 0.5 ? 'before' : 'after';
    if (t.type === 'canvas') where = 'inside';
    d.target = { id: t.id, where };
    el.classList.add('drop-' + where);
  }

  private endRowDrag(drop: boolean) {
    const d = this.rowDrag!;
    this.rowDrag = null;
    d.ghost.remove();
    this.suppressRowClick = true;
    setTimeout(() => { this.suppressRowClick = false; }, 50);
    const t = d.target;
    if (!drop || !t) { this.renderPanel(); return; }
    this.change('Rearrange', () => {
      const o = findObj(this.root, d.id)!;
      const from = findParent(this.root, o.id)!;
      from.children.splice(from.children.indexOf(o), 1);
      const target = findObj(this.root, t.id)!;
      if (t.where === 'inside') { target.children.unshift(o); target.collapsed = false; }
      else {
        const p = findParent(this.root, target.id)!;
        const i = p.children.indexOf(target);
        p.children.splice(t.where === 'before' ? i : i + 1, 0, o);
      }
    });
  }

  private previewEl(o: Obj): HTMLElement {
    if (o.type === 'color') return h('span', { class: 'row-prev swatch', style: { background: o.color } });
    if (o.type === 'drawing') {
      const url = this.thumbs.get(o.id);
      if (!url && !this.layers.get(o.id)?.isEmpty()) this.scheduleThumb(o.id);
      return h('span', { class: 'row-prev', style: url ? { backgroundImage: `url(${url})` } : {} });
    }
    if (LOOKS.includes(o.type)) {
      // drawn again only when something about it changed
      const sig = o.type + '|' + (is3D(o) ? this.treeVersion : '') + (o.children.find((c) => c.type === 'color')?.color ?? '') + JSON.stringify(o.props ?? {}, (k, v) => k === 'src' ? (v as string)?.length : v);
      if (this.lookSig.get(o.id) !== sig) { this.lookSig.set(o.id, sig); this.scheduleThumb(o.id); }
      const url = this.thumbs.get(o.id);
      return h('span', { class: 'row-prev', style: url ? { backgroundImage: `url(${url})` } : {} });
    }
    return h('span', { class: 'row-prev none' });
  }

  private pendingThumbs = new Set<string>();
  private lookSig = new Map<string, string>();
  /** A small picture of a Shape, Line, Text, Image or fill for the object list. */
  private lookThumb(o: Obj): OffscreenCanvas | null {
    const W = 72, H = 48, c = new OffscreenCanvas(W, H), g = c.getContext('2d')!;
    if (is3D(o)) {
      const e = get3D(), b3 = e?.bounds(o, this.meta.width, this.meta.height);
      if (!e || !b3) { this.lookSig.delete(o.id); return null; }
      const s3 = Math.min(W / (b3.x1 - b3.x0), H / (b3.y1 - b3.y0)) * 0.95, w = W / s3, hh = H / s3;
      const pic = e.picture({ objs: [{ ...o, children: o.children.filter((k) => k.type === 'material' || (k.type === 'color' && o.type === 'dummy')) }], lights: [], docW: this.meta.width, docH: this.meta.height,
        rect: { x: (b3.x0 + b3.x1 - w) / 2, y: (b3.y0 + b3.y1 - hh) / 2, w, h: hh }, px: s3, solid: false, surface: (q) => surfacePicture(q, this.envNoStrokeFull()), stamp: null });
      g.drawImage(pic, 0, 0); return c;
    }
    if (o.type === 'material' || o.type === 'effect') {
      // a small ball in that material; for an effect, before and after side by side
      if (o.type === 'material') { g.fillStyle = '#8fa3b8'; g.beginPath(); g.arc(W / 2, H / 2, 21, 0, 6.3); g.fill(); applyMaterial({ ...o, id: o.id + 'th', props: { ...o.props, depth: 18, bands: 40, tile: 0.13 } }, g, 1, 0, 0, Math.random() + '', () => c); return c; }
      const half = (x: OffscreenCanvasRenderingContext2D) => { const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#ff9d5c'); gr.addColorStop(1, '#3f6fd8'); x.fillStyle = gr; x.fillRect(0, 0, 36, H); x.fillStyle = '#ffe27a'; x.beginPath(); x.arc(18, 20, 10, 0, 6.3); x.fill(); };
      half(g);
      const a = new OffscreenCanvas(36, H), ag = a.getContext('2d', { willReadFrequently: true })!; half(ag);
      applyEffect({ ...o, opacity: 1 }, ag, 0.3, 0, 0); g.drawImage(a, 36, 0); return c;
    }
    const b = FILL_TYPES.includes(o.type) ? { x0: 0, y0: 0, x1: this.meta.width, y1: this.meta.height } : this.ownBounds(o);
    if (!b || !(b.x1 > b.x0) || !(b.y1 > b.y0)) return null;
    if (o.type === 'image' && !getImage(o.props?.src as string)) { this.lookSig.delete(o.id); return null; }
    const pad = PATH_TYPES.includes(o.type) ? 6 : 0;
    const s = (FILL_TYPES.includes(o.type) ? Math.max : Math.min)((W - pad) / (b.x1 - b.x0), (H - pad) / (b.y1 - b.y0));
    g.translate(W / 2, H / 2); g.scale(s, s); g.translate(-(b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2);
    g.translate(o.x, o.y);
    if (PATH_TYPES.includes(o.type)) {
      const path = outlinePath(o.props!, o.type !== 'line'), col = o.children.find((x) => x.type === 'color')?.color;
      g.lineJoin = 'round';
      if (o.type === 'line') { g.strokeStyle = o.props!.color || '#000'; g.lineWidth = Math.max(o.props!.thickness || 0, 2.5 / s); g.stroke(path); return c; }
      if (col) { g.fillStyle = col; g.fill(path); }
      g.strokeStyle = o.type === 'cutout' ? '#FF4D8D' : '#8a8f9a'; g.lineWidth = 2 / s; g.stroke(path);
      return c;
    }
    const m = objMatrix(o);
    if (m) g.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    drawLook(o, g, { x: -o.x, y: -o.y, w: this.meta.width, h: this.meta.height }, s, findParent(this.root, o.id) ?? undefined);
    return c;
  }

  private scheduleThumb(id: string) {
    this.pendingThumbs.add(id);
    clearTimeout(this.thumbTimer);
    this.thumbTimer = window.setTimeout(async () => {
      const ids = [...this.pendingThumbs];
      this.pendingThumbs.clear();
      // the old previews stay until the new ones are in the list
      const gone: string[] = [], swap = (i: string, b: Blob | null) => { const was = this.thumbs.get(i); if (was) gone.push(was); if (b) this.thumbs.set(i, URL.createObjectURL(b)); else this.thumbs.delete(i); };
      for (const i of ids) {
        const lo = this.layers.has(i) ? null : findObj(this.root, i);
        if (lo && LOOKS.includes(lo.type)) {
          const c = this.lookThumb(lo);
          swap(i, c ? await c.convertToBlob() : null);
          continue;
        }
        const l = this.layers.get(i);
        const b = l?.bounds();
        if (!l || !b) { swap(i, null); continue; }
        const W = 72, H = 48;
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext('2d')!;
        const s = Math.min(W / (b.x1 - b.x0), H / (b.y1 - b.y0));
        ctx.translate((W - (b.x1 - b.x0) * s) / 2, (H - (b.y1 - b.y0) * s) / 2);
        ctx.scale(s, s);
        ctx.translate(-b.x0, -b.y0);
        for (const [k, t] of l.tiles) { const [tx, ty] = parseKey(k); ctx.drawImage(t, tx * TILE, ty * TILE); }
        swap(i, await c.convertToBlob());
      }
      this.renderPanel();
      setTimeout(() => gone.forEach((u) => URL.revokeObjectURL(u)), 1000);
    }, 400);
  }

  private toggleSolo(o: Obj) {
    if (this.solo && [...this.solo][this.solo.size - 1] === o.id) { this.solo = null; }
    else {
      const ids: string[] = [];
      let p: Obj | null = o;
      while (p) { ids.unshift(p.id); p = findParent(this.root, p.id); }
      const set = new Set(ids);
      walk(o, (c) => { if (c.id !== o.id) set.add(c.id); });
      // keep o last for "solo target" lookups
      set.delete(o.id); set.add(o.id);
      this.solo = set;
      toast('Solo: ' + o.name + ' · tap any eye to end');
    }
    this.renderPanel();
    this.requestRender();
  }

  private async renameObj(o: Obj) {
    if (o.type === 'canvas' || o.isBackground) { toast(o.type === 'canvas' ? 'The Canvas can’t be renamed' : 'Background color can’t be renamed'); return; }
    const n = await prompt('Rename object', o.name, 'Rename');
    if (!n) return;
    if (o.type === 'scene') {
      if (this.frames.some((f) => { const sc = sceneOf(f.root); return sc && sc.id !== o.id && sc.name === n; })) { toast('Another scene already has that name'); return; }
      this.syncCur();
      const old = this.frames.map((f) => sceneOf(f.root)?.id === o.id ? f : null).filter(Boolean) as LiveFrame[];
      const prev = o.name;
      const apply = (name: string) => { for (const f of old) { const sc = f === this.frames[this.cur] ? sceneOf(this.root) : sceneOf(f.root); if (sc) sc.name = name; } this.renderPanel(); this.frameBox?.refresh(); this.markDirty(); };
      apply(n);
      this.rawPush({ label: 'Rename scene', undo: () => apply(prev), redo: () => apply(n) });
      return;
    }
    this.change('Rename', () => { o.name = n; });
  }

  private nextName(base: string) {
    const names = new Set(this.allObjs().map((o) => o.name));
    let i = 1;
    while (names.has(`${base} ${i}`)) i++;
    return `${base} ${i}`;
  }

  private addMenu(anchor: HTMLElement) {
    const sel = this.selected;
    let close = () => {};
    const groups: [string, [ObjType, string][]][] = [
      ['Draw', [['drawing', 'Drawing'], ['text', 'Text'], ['image', 'Image']]],
      ['Areas', [['shape', 'Shape'], ['cutout', 'Cutout'], ['line', 'Line'], ['group', 'Group']]],
      ['Fills', [['color', 'Color'], ['gradient', 'Gradient'], ['pattern', 'Pattern'], ['noise', 'Noise'], ['hatching', 'Hatching'], ['fractal', 'Fractal']]],
      ['Changes', [['effect', 'Effect'], ['material', 'Material'], ['particle', 'Particle']]],
      ['3D', [['mesh', 'Mesh'], ['plane', 'Plane'], ['dummy', 'Dummy'], ['lighting', 'Lighting']]],
    ];
    if (this.anim) groups.push(['Animation', [['default', 'Default'], ['camera', 'Camera'], ['sound', 'Sound'], ['video', 'Video'], ['transition', 'Transition']]]);
    const canInside = sel.type !== 'canvas' && sel.type !== 'group' && canHaveChildren(sel);
    let inside = sel.type === 'canvas' || sel.type === 'group';
    const where = h('div', { class: 'seg add-where' });
    const drawWhere = () => where.replaceChildren(
      h('button', { class: 'seg-btn' + (!inside ? ' active' : ''), disabled: sel.type === 'canvas', onclick: () => { inside = false; drawWhere(); } }, sel.type === 'canvas' ? 'Next to —' : 'Next to it'),
      h('button', { class: 'seg-btn' + (inside ? ' active' : ''), disabled: !canInside && sel.type !== 'canvas' && sel.type !== 'group', onclick: () => { inside = true; drawWhere(); } }, 'Inside it'),
    );
    drawWhere();
    const box = h('div', { class: 'add-menu' },
      h('div', { class: 'menu-head' }, `Add · selected: “${sel.name}”`), where,
      ...groups.map(([title, items]) => h('div', {},
        h('div', { class: 'menu-head' }, title),
        h('div', { class: 'add-grid' }, ...items.map(([t, label]) =>
          h('button', { class: 'add-item', onclick: () => { close(); this.addObject(t, inside); } },
            h('span', { class: 'mi-ic', html: typeIcon(t, t === 'color' ? this.settings.color : undefined) }), label))),
        title === 'Draw' ? h('button', { class: 'btn small full add-search', title: 'Find a reference picture online (Openverse, Wikimedia Commons, or Google Images in the browser)', onclick: () => { close(); void this.addSearchedImage(inside); } },
          h('span', { class: 'mi-ic', html: icons.search }), 'Search pictures online…') : null)),
      is3D(sel) ? h('p', { class: 'pm-note' }, 'Inside a Mesh or Plane, objects are drawn on its surface.') : null,
    );
    close = popover(anchor, box, 'left');
  }

  private duplicateSelected() {
    const s = this.selected;
    if (s.type === 'canvas') { toast('The Canvas can’t be duplicated'); return; }
    if (s.type === 'scene') { toast('Each frame has one Scene. Use New scene in the Frames box.'); return; }
    if (s.type === 'camera') { toast('One Camera per frame'); return; }
    const copy = cloneObj(s, true);
    copy.name = s.name + ' copy';
    copy.isBackground = false;
    // copy pixels of all drawings in the subtree
    const srcs: Obj[] = [], dsts: Obj[] = [];
    walk(s, (o) => srcs.push(o)); walk(copy, (o) => dsts.push(o));
    srcs.forEach((o, i) => {
      const er = this.layers.get(eraseId(o.id));
      if (er?.tiles.size) {
        this.layers.set(eraseId(dsts[i].id), er.clone());
        for (const k of er.tiles.keys()) this.dirtyTiles.add(eraseId(dsts[i].id) + '|' + k);
      }
      if (o.type === 'drawing') {
        const l = this.layers.get(o.id);
        this.layers.set(dsts[i].id, l ? l.clone() : new TileLayer());
        for (const k of this.layers.get(dsts[i].id)!.tiles.keys()) this.dirtyTiles.add(dsts[i].id + '|' + k);
      }
    });
    this.change('Duplicate', () => {
      const p = findParent(this.root, s.id)!;
      p.children.splice(p.children.indexOf(s) + 1, 0, copy);
      this.selectedId = copy.id;
    });
    for (const d of dsts) if (d.type === 'drawing') this.scheduleThumb(d.id);
  }

  private deleteSelected() {
    const s = this.selected;
    if (s.type === 'canvas') { toast('The Canvas can’t be deleted'); return; }
    if (s.type === 'scene') { toast('The Scene can’t be deleted (it can be renamed)'); return; }
    let lockedInside: Obj | null = this.lockedBy(s);
    walk(s, (c) => { if (!lockedInside && c.locked) lockedInside = c; });
    if (lockedInside) { toast(`“${(lockedInside as Obj).name}” is locked`); return; }
    this.change('Delete', () => {
      const p = findParent(this.root, s.id)!;
      const i = p.children.indexOf(s);
      p.children.splice(i, 1);
      const next = p.children[Math.min(i, p.children.length - 1)] ?? p;
      this.selectedId = next.id;
    });
    // pixels of deleted drawings stay in memory so undo can bring them back
  }

  private reorder(dir: number) {
    const s = this.selected;
    const p = findParent(this.root, s.id);
    if (!p) return;
    const i = p.children.indexOf(s), j = i + dir;
    if (j < 0 || j >= p.children.length) return;
    this.change('Reorder', () => { p.children.splice(i, 1); p.children.splice(j, 0, s); });
  }

  private indent() {
    const s = this.selected;
    const p = findParent(this.root, s.id);
    if (!p) return;
    const i = p.children.indexOf(s);
    const prev = p.children[i - 1];
    if (!prev || !canHaveChildren(prev)) { toast('Nothing above to put it in'); return; }
    this.change('Put inside', () => { p.children.splice(i, 1); prev.children.push(s); prev.collapsed = false; });
  }

  /** Removes only the selected object's direct parent; its contents move up into its place. */
  private removeParent() {
    const s = this.selected;
    const p = findParent(this.root, s.id);
    if (!p || p.type === 'canvas' || p.type === 'scene' || p.type === 'default') { toast(p && p.type !== 'canvas' ? `The ${p.type === 'scene' ? 'Scene' : 'Default'} can’t be removed this way` : 'This object has no parent that can be removed'); return; }
    const gp = findParent(this.root, p.id)!;
    this.change('Remove parent', () => {
      const i = gp.children.indexOf(p);
      gp.children.splice(i, 1, ...p.children);
    });
    toast(`Removed “${p.name}”`);
  }

  private outdent() {
    const s = this.selected;
    const p = findParent(this.root, s.id);
    if (!p || p.type === 'canvas') { toast('Already at the top level'); return; }
    const gp = findParent(this.root, p.id)!;
    this.change('Take out', () => {
      p.children.splice(p.children.indexOf(s), 1);
      gp.children.splice(gp.children.indexOf(p) + 1, 0, s);
    });
  }

  // ---------- parameter menu ----------
  private renderParams() {
    this.eraserState();
    const o = this.selected;
    const box = this.paramBox;
    box.replaceChildren();
    const head = h('div', { class: 'param-head' },
      h('span', { class: 'ph-type', html: typeIcon(o.type, o.color) }),
      h('span', { class: 'ph-name' }, o.name),
      h('span', { class: 'ph-kind' }, o.type === 'canvas' ? 'Canvas' : o.type[0].toUpperCase() + o.type.slice(1)));
    box.append(head);

    if (o.type === 'canvas') {
      box.append(
        h('div', { class: 'param-line' }, h('span', {}, 'Size'), h('span', { class: 'pv' }, `${this.meta.width} × ${this.meta.height} px`)),
        h('div', { class: 'param-line' }, h('span', {}, 'Working area'), h('span', { class: 'pv' }, '70% past each edge')),
      );
      if (this.anim) box.append(h('p', { class: 'pm-note' }, 'In an Animation the Canvas holds Defaults (they last across scenes) and the Scene (this scene only).'));
      return;
    }

    if (o.type === 'color') {
      const sw = h('button', { class: 'param-color', style: { background: o.color } });
      sw.addEventListener('click', () => {
        const start = cloneObj(this.root);
        const menu = colorMenu(o.color || '#000', (c) => { o.color = c; sw.style.background = c; this.requestRender(); this.refreshRowSwatch(o); },
          () => {});
        popover(sw, menu, 'left', () => {
          const end = o.color;
          // record one undo step for the whole colour change
          const startColor = findObj(start, o.id)?.color;
          if (startColor !== end) {
            pushRecent(end!);
            o.color = startColor;
            this.change('Colour', () => { o.color = end; });
          }
        });
      });
      box.append(h('div', { class: 'param-line' }, h('span', {}, 'Colour'), sw));
    }

    this.typeParams(o, box);

    const pictureless = o.type === 'sound' || o.type === 'transition' || o.type === 'camera';
    if (!pictureless) box.append(slider('Opacity', Math.round(o.opacity * 100), 0, 100, 1,
      (v) => { o.opacity = v / 100; this.requestRender(); }, (v) => v + '%',
      (v, v0) => { o.opacity = v0 / 100; this.change('Opacity', () => { o.opacity = v / 100; }); }));

    const blend = h('select', { class: 'param-select' }, ...Object.entries(BLEND_NAMES).map(([k, n]) => h('option', { value: k, selected: k === o.blend }, n)));
    blend.addEventListener('change', () => this.change('Blend mode', () => { o.blend = blend.value as Blend; }));
    if (!pictureless) box.append(h('div', { class: 'param-line' }, h('span', {}, 'Blend'), blend));

    const lockLine = toggle('Lock', !!o.locked, (v) => this.change(v ? 'Lock' : 'Unlock', () => { o.locked = v; }));
    lockLine.firstElementChild!.prepend(h('span', { class: 'lock-ic' + (o.locked ? ' on' : ''), html: o.locked ? icons.lock : icons.unlock }));
    box.append(
      toggle('Visible', o.visible, (v) => this.change(v ? 'Show' : 'Hide', () => { o.visible = v; })),
      o.type === 'video' ? h('p', { class: 'pm-note' }, 'A Video is always a Reference: shown while you draw, left out of exports.')
        : toggle('Reference (not exported)', o.reference, (v) => this.change('Reference', () => { o.reference = v; })),
      toggle('Cannot be hidden by parent', o.ignoreParentHide, (v) => this.change('Cannot be hidden by parent', () => { o.ignoreParentHide = v; })),
      lockLine,
    );
    if (this.anim) this.animParams(o, box);
    const mt = this.mergeTarget(o);
    if (mt) box.append(h('button', { class: 'btn small full', title: 'Joins it with the next object in the list', onclick: () => this.mergeNext(o) }, `Merge with “${mt.name}”`));
    const par = findParent(this.root, o.id);
    if (par && par.type !== 'canvas' && par.type !== 'scene' && par.type !== 'default') {
      box.append(h('button', { class: 'btn small full', title: `Removes “${par.name}” only; what was inside it moves up one level`, onclick: () => this.removeParent() }, `Remove parent (“${par.name}”)`));
    }
  }

  /** Animation settings of an object: keyframes here, easing, don't copy, onion skin. */
  private animParams(o: Obj, box: HTMLElement) {
    if (o.type === 'canvas') return;
    if (o.type === 'scene') {
      const n = this.frames.filter((f) => sceneOf(f.root)?.id === o.id).length;
      box.append(h('div', { class: 'param-line' }, h('span', {}, 'Frames in this scene'), h('span', { class: 'pv' }, String(n))));
      return;
    }
    const names: Record<string, string> = { x: 'Position X', y: 'Position Y', opacity: 'Opacity', color: 'Colour' };
    const label = (p: string) => names[p] ?? (p === 'props.points' ? 'Outline' : p === 'props.w' && o.type === 'camera' ? 'Size' : p.replace('props.', ''));
    if (o.kf?.length) {
      const sec = h('div', { class: 'kf-box' },
        h('div', { class: 'kf-head' }, h('span', { class: 'kf-dia' }), 'Keyframe on this frame'),
        h('div', { class: 'kf-list' }, o.kf.map(label).join(', ')));
      const cur = o.ease?.[o.kf[0]] ?? 'linear';
      const custom = parseCurve(cur);
      const sel = h('select', { class: 'param-select' }, ...EASINGS.map(([k, n]) => h('option', { value: k, selected: k === cur }, n)),
        h('option', { value: 'custom', selected: !!custom }, 'Custom curve…')) as HTMLSelectElement;
      const setEase = (kind: string) => {
        const before = cloneObj(this.root);
        o.ease = { ...(o.ease ?? {}) };
        for (const p of o.kf!) o.ease[p] = kind;
        this.reinterpolate(o, before, 'Easing');
      };
      const NAMED: Record<string, number[]> = { linear: [0.33, 0.33, 0.67, 0.67], in: [0.32, 0, 0.67, 0], out: [0.33, 1, 0.68, 1], inout: [0.65, 0, 0.35, 1] };
      const openCurve = async () => {
        const c = await editCurve(custom ?? NAMED[cur] ?? [0.42, 0, 0.58, 1]);
        if (c) setEase(curveKind(c)); else this.renderParams();
      };
      sel.addEventListener('change', () => { if (sel.value === 'custom') void openCurve(); else setEase(sel.value); });
      let curveLine: HTMLElement | null = null;
      if (custom) {
        const pv = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        pv.setAttribute('viewBox', '-4 -14 48 48'); pv.setAttribute('class', 'kf-curve');
        pv.innerHTML = `<rect x="0" y="0" width="40" height="20" fill="none" stroke="#3A3D44"/><path d="M0,20 C${custom[0] * 40},${20 - custom[1] * 20} ${custom[2] * 40},${20 - custom[3] * 20} 40,0" fill="none" stroke="#FFC24C" stroke-width="2"/>`;
        curveLine = h('div', { class: 'param-line' }, pv, h('button', { class: 'btn small', onclick: () => void openCurve() }, 'Edit curve'));
      }
      sec.append(h('div', { class: 'param-line' }, h('span', {}, 'Easing to the next keyframe'), sel), ...(curveLine ? [curveLine] : []),
        h('button', { class: 'btn small full', onclick: () => {
          const before = cloneObj(this.root);
          const paths = o.kf!;
          delete o.kf; delete o.ease;
          this.reinterpolate(o, before, 'Remove keyframe', paths);
        } }, 'Remove keyframe here'));
      box.append(sec);
    }
    if (this.frames.filter((f) => findObj(f.root, o.id)).length > 1) {
      box.append(h('button', { class: 'btn small full', title: 'Carry changes made on this frame to the other frames this object is in', onclick: () => this.updateAllInstances(o.id) }, 'Update all instances…'));
    }
    box.append(
      toggle('Don’t copy to next frame', !!o.noCopy, (v) => this.change('Don’t copy to next frame', () => { o.noCopy = v; })),
      toggle('Leave out of onion skin', !!o.noOnion, (v) => this.change('Onion skin', () => { o.noOnion = v; })),
    );
  }

  /** Does a Drawing's drawn content differ between this frame and frame k? */
  private drawnDiffers(id: string, k: number) {
    const a = this.layers.get(id), b = this.frames[k].layers.get(id);
    if (!a || !b) return !!(a?.tiles.size || b?.tiles.size);
    if (a.tiles.size !== b.tiles.size) return true;
    for (const [key, t] of a.tiles) if (b.tiles.get(key) !== t) return true;
    return false;
  }

  /**
   * Update all instances: the changes made to an object on this frame (compared with the frame
   * before, or after), each with a checkbox, carried to the other frames it is in. One undo step.
   */
  async updateAllInstances(id: string) {
    if (this.playing) this.stopPlay();
    this.syncCur();
    const has = (k: number) => !!findObj(this.frames[k].root, id);
    let prev = -1, next = -1;
    for (let k = this.cur - 1; k >= 0; k--) if (has(k)) { prev = k; break; }
    for (let k = this.cur + 1; k < this.frames.length; k++) if (has(k)) { next = k; break; }
    if (prev < 0 && next < 0) { toast('This object is only on this frame'); return; }
    const o = findObj(this.root, id)!;
    const cmp = h('select', { class: 'param-select' },
      ...(prev >= 0 ? [h('option', { value: String(prev) }, `Frame ${prev + 1} (before)`)] : []),
      ...(next >= 0 ? [h('option', { value: String(next) }, `Frame ${next + 1} (after)`)] : [])) as HTMLSelectElement;
    const sc = sceneOf(this.root);
    const range = h('select', { class: 'param-select' },
      h('option', { value: 'all' }, 'Every frame'), h('option', { value: 'scene' }, `Only “${sc?.name ?? 'this scene'}”`),
      h('option', { value: 'after' }, 'From this frame onward')) as HTMLSelectElement;
    const mode = h('select', { class: 'param-select' },
      h('option', { value: 'set' }, 'Set the same value'), h('option', { value: 'shift' }, 'Shift by the same amount')) as HTMLSelectElement;
    const modeLine = h('label', {}, 'Moves and resizes', mode);
    const list = h('div', { class: 'ui-list' });
    let changes: InstChange[] = [];
    const build = () => {
      const k = +cmp.value;
      changes = instanceChanges(o, findObj(this.frames[k].root, id)!, (d) => this.drawnDiffers(d, k));
      list.replaceChildren(...(changes.length ? changes.map((c) => toggle(c.label + (c.what === 'drawn' ? ' (makes frames look the same)' : ''), c.on, (v) => { c.on = v; })) : [h('p', { class: 'pm-note' }, 'Nothing changed compared with that frame.')]));
      modeLine.style.display = changes.some((c) => c.shiftable) ? '' : 'none';
    };
    cmp.addEventListener('change', build);
    build();
    const body = h('div', { class: 'export-form' },
      h('p', { class: 'dialog-text' }, `Changes to “${o.name}” on this frame. Ticked ones are carried to the other frames it is in.`),
      h('label', {}, 'Compared with', cmp), list, modeLine, h('label', {}, 'Frames', range));
    const r = await dialog({ title: 'Update all instances', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Update', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    const chosen = changes.filter((c) => c.on);
    if (!chosen.length) return;
    const ref = this.frames[+cmp.value].root;
    const targets = this.frames.map((_, k) => k).filter((k) => k !== this.cur && has(k) &&
      (range.value === 'all' || (range.value === 'scene' && sceneOf(this.frames[k].root)?.id === sc?.id) || (range.value === 'after' && k > this.cur)));
    if (!targets.length) { toast('No other frames in that range have this object'); return; }
    const ids = targets.map((k) => this.frames[k].id);
    const bef = targets.map((k) => ({ root: cloneObj(this.frames[k].root), layers: new Map(this.frames[k].layers) }));
    for (const k of targets) {
      const f = this.frames[k];
      const copy = applyInstChanges(f.root, this.root, ref, chosen, mode.value === 'shift');
      for (const d of copy) { const l = this.layers.get(d); f.layers.set(d, l ? l.share() : new TileLayer()); }
    }
    const aft = targets.map((k) => ({ root: cloneObj(this.frames[k].root), layers: new Map(this.frames[k].layers) }));
    const apply = (st: { root: Obj; layers: Map<string, TileLayer> }[]) => {
      ids.forEach((fid, j) => {
        const f = this.frames.find((x) => x.id === fid);
        if (!f) return;
        f.root = cloneObj(st[j].root);
        f.layers.clear();
        for (const [lk, lv] of st[j].layers) f.layers.set(lk, lv);
        if (f === this.frames[this.cur]) { this.root = f.root; if (!findObj(this.root, this.selectedId)) this.selectedId = this.root.id; }
      });
      this.frameBox?.invalidate(ids);
      this.afterTreeChange();
      this.markDirty();
    };
    this.rawPush({ label: 'Update all instances', undo: () => apply(bef), redo: () => apply(aft) });
    this.frameBox?.invalidate(ids);
    this.afterTreeChange();
    this.markDirty();
    toast(`Updated ${targets.length} other frame${targets.length === 1 ? '' : 's'}`);
  }

  /** After easing or a removed keyframe: recalculates the frames around this one, as one undo step. */
  private reinterpolate(o: Obj, before: Obj, label: string, paths?: string[]) {
    this.syncCur();
    const snap = this.frames.map((f) => cloneObj(f.root));
    const ps = paths ?? o.kf ?? [];
    const changed = new Set<number>();
    for (const p of ps) interpolateAround(this.frames, o.id, p, this.cur).forEach((i) => changed.add(i));
    changed.delete(this.cur);
    const ids = [...changed].map((i) => this.frames[i].id);
    const bef = [...changed].map((i) => snap[i]), aft = [...changed].map((i) => cloneObj(this.frames[i].root));
    const after = cloneObj(this.root);
    const apply = (roots: Obj[], mine: Obj) => {
      this.root = cloneObj(mine);
      ids.forEach((fid, k) => { const f = this.frames.find((x) => x.id === fid); if (f) f.root = cloneObj(roots[k]); });
      this.frameBox?.invalidate(ids);
      this.afterTreeChange();
    };
    this.frameBox?.invalidate(ids);
    this.history.push({ label, undo: () => apply(bef, before), redo: () => apply(aft, after) });
    this.afterTreeChange();
  }

  /** The settings that belong to one object type (props), each change one undo step. */
  private typeParams(o: Obj, box: HTMLElement) {
    if (o.type === 'drawing') {
      box.append(
        h('button', { class: 'btn small full primary', title: 'Turns the areas your lines enclose into Shapes you can fill', onclick: () => void this.makeShapes(o) }, 'Make shapes from the lines…'),
        toggle('Even line thickness', !!o.props?.even, (v) => this.change('Even line thickness', () => { o.props = { ...(o.props ?? {}), even: v }; })));
    }
    if (ERASABLE.includes(o.type) && this.layers.get(eraseId(o.id))?.tiles.size) {
      box.append(h('div', { class: 'param-line' }, h('span', {}, 'Erased parts'), h('span', { class: 'btn-pair' },
        h('button', { class: 'btn small', title: 'Show only what was erased', onclick: () => this.change('Invert erased parts', () => { o.props = { ...(o.props ?? {}), eraseInvert: !o.props?.eraseInvert }; }) }, 'Invert'),
        h('button', { class: 'btn small', title: 'Bring everything back', onclick: () => this.clearErased(o) }, 'Clear'))));
    }
    if (!o.props) return;
    const P = o.props;
    const set = (label: string, key: string, v: any, v0: any) => {
      if (v === v0) return;
      P[key] = v0;
      this.change(label, () => { P[key] = v; });
    };
    const num = (label: string, key: string, def: number, min: number, max: number, step = 1, fmt: (v: number) => string = (v) => String(v)) =>
      box.append(slider(label, P[key] ?? def, min, max, step, (v) => { P[key] = v; this.requestRender(); }, fmt, (v, v0) => set(label, key, v, v0)));
    const sel = (label: string, key: string, def: string, opts: [string, string][]) => {
      const e = h('select', { class: 'param-select' }, ...opts.map(([k, n]) => h('option', { value: k, selected: k === (P[key] ?? def) }, n)));
      e.addEventListener('change', () => set(label, key, e.value, P[key] ?? def));
      box.append(h('div', { class: 'param-line' }, h('span', {}, label), e));
    };
    const col = (label: string, key: string, def: string) => {
      const sw = h('button', { class: 'param-color', style: { background: P[key] ?? def } });
      sw.addEventListener('click', () => {
        const v0 = P[key] ?? def;
        popover(sw, colorMenu(v0, (c) => { P[key] = c; sw.style.background = c; this.requestRender(); }, () => {}), 'left', () => {
          const v = P[key];
          if (v !== v0) { pushRecent(v); set(label, key, v, v0); }
        });
      });
      box.append(h('div', { class: 'param-line' }, h('span', {}, label), sw));
    };
    const chk = (label: string, key: string, def = false) => box.append(toggle(label, P[key] ?? def, (v) => set(label, key, v, !v)));
    const btn = (label: string, fn: () => void) => box.append(h('button', { class: 'btn small full', onclick: fn }, label));
    const sub = (t: string) => box.append(h('div', { class: 'param-sub' }, t));
    const pct = (v: number) => Math.round(v * 100) + '%';

    switch (o.type) {
      case 'sound': {
        const d = P.duration ?? 1;
        const sec = (v: number) => v.toFixed(2) + ' s';
        num('Volume', 'volume', 1, 0, 2, 0.05, pct);
        num('Fade in', 'fadeIn', 0, 0, Math.min(10, d), 0.05, sec);
        num('Fade out', 'fadeOut', 0, 0, Math.min(10, d), 0.05, sec);
        num('Speed', 'speed', 1, 0.25, 4, 0.05, (v) => v.toFixed(2) + '×');
        chk('Keep pitch', 'keepPitch', true);
        chk('Loop to the end of the animation', 'loop');
        num('Trim start', 'trimStart', 0, 0, d, 0.01, sec);
        num('Trim end', 'trimEnd', d, 0, d, 0.01, sec);
        chk('Solo', 'solo');
        btn('Open Sound editor', () => this.openSoundEditor());
        box.append(h('p', { class: 'pm-note' }, `${P.file ?? 'Sound'} · ${d.toFixed(1)} s. It starts on the frame it is in; the eye mutes it.`));
        break;
      }
      case 'video': {
        const n = this.videoLength(o);
        const s = this.frames.findIndex((f) => f.id === P.start);
        num('Video fps', 'vfps', this.fps, 1, Math.max(this.fps, P.splitFps ?? this.fps), 1, (v) => v >= this.fps ? v + ' fps (every frame)' : v + ' fps');
        num('Size', 'w', P.vw ?? 640, 16, Math.max(4096, this.meta.width * 3), 1, (v) => Math.round(v) + ' px wide');
        btn('Fit to the canvas', () => {
          const W = this.meta.width, H = this.meta.height, sc = Math.min(W / P.vw, H / P.vh);
          this.change('Fit video', () => { P.w = Math.round(P.vw * sc); o.x = Math.round((W - P.vw * sc) / 2); o.y = Math.round((H - P.vh * sc) / 2); });
        });
        if (s >= 0) btn('Go to its first frame', () => this.goFrame(s));
        const end = Math.min(this.frames.length, s + n);
        box.append(h('p', { class: 'pm-note' }, `${P.file ?? 'Video'} · ${(P.duration ?? 0).toFixed(1)} s = ${n} frames at ${this.fps} fps` +
          (s >= 0 ? `. Plays on frames ${s + 1}–${end}` + (s + n > this.frames.length ? `, then stops (it needs ${s + n - this.frames.length} more frames to finish)` : '') : '') +
          '. Video fps below the animation’s holds each picture for a few frames, like animating on twos. Every frame of it is linked: opacity, blend, position, size and fps change on all of them.'));
        break;
      }
      case 'transition': {
        sel('Kind', 'kind', 'fadeBlack', TRANSITIONS);
        num('Length', 'length', 6, 1, 120, 1, (v) => v + (v === 1 ? ' frame' : ' frames'));
        box.append(h('p', { class: 'pm-note' }, 'Plays over the last frames of this scene, into the first frame of the next scene (or black after the last). The same on every frame of the scene.'));
        break;
      }
      case 'camera': {
        const W = this.meta.width;
        num('Size', 'w', W, Math.round(W * 0.1), W, 1, (v) => Math.round((v / W) * 100) + '% of the canvas');
        num('Rotation', 'rot', 0, -180, 180, 1, (v) => v + '°');
        box.append(h('p', { class: 'pm-note' }, 'Shows what each frame exports and plays. Drag it with the Move tool; change it on another frame to pan or zoom.'));
        break;
      }
      case 'shape': case 'cutout': case 'line': {
        if (o.type === 'shape' && findParent(this.root, o.id)?.type === 'drawing') chk('Fill behind the Drawing’s lines', 'area');
        if (o.type === 'line') { num('Thickness', 'thickness', 8, 0, 200, 1, (v) => v ? v + ' px' : 'Invisible'); col('Colour', 'color', '#1d1d1f'); }
        num('Smoothness', 'smooth', 0.8, 0, 1, 0.05, pct);
        box.append(h('div', { class: 'param-line' }, h('span', {}, 'Points'), h('span', { class: 'pv' }, String(outlineLoops(P).flat().length))));
        btn(this.outlineFor === o.id ? 'Drawing the outline… (draw with the pen)' : 'Redraw outline', () => {
          this.outlineFor = o.id;
          if (!['pen', 'shape'].includes(this.settings.tool)) this.setTool('pen');
          toast('Draw the new outline with the pen');
          this.renderParams();
        });
        btn('Add point after the orange one', () => {
          const pts: Pt[] = P.points ?? [];
          if (pts.length < 2) return;
          const i = Math.min(this.lastPoint ?? pts.length - 1, pts.length - 1);
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const np = pts.map((q) => ({ ...q }));
          np.splice(i + 1, 0, { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) } as Pt);
          this.lastPoint = i + 1;
          set('Add point', 'points', np, pts);
        });
        btn('Remove the orange point', () => {
          const pts: Pt[] = P.points ?? [];
          if (pts.length <= (o.type === 'line' ? 2 : 3)) { toast('Needs at least ' + (o.type === 'line' ? 2 : 3) + ' points'); return; }
          const i = Math.min(this.lastPoint ?? pts.length - 1, pts.length - 1);
          const np = pts.filter((_, k) => k !== i).map((q) => ({ ...q }));
          this.lastPoint = Math.max(0, i - 1);
          set('Remove point', 'points', np, pts);
        });
        break;
      }
      case 'text': {
        const ta = h('textarea', { class: 'param-text', rows: 2 }) as HTMLTextAreaElement;
        ta.value = P.text ?? '';
        let t0 = ta.value;
        ta.addEventListener('focus', () => { t0 = ta.value; });
        ta.addEventListener('input', () => { P.text = ta.value; this.requestRender(); });
        ta.addEventListener('change', () => set('Text', 'text', ta.value, t0));
        box.append(ta);
        sel('Font', 'font', 'sans', [...FONTS, ...userFonts().map((n): [string, string] => [n, n + ' (yours)'])]);
        btn('Import a font file…', async () => {
          const [file] = await pickFiles('.ttf,.otf,.woff,.woff2,font/*');
          if (!file) return;
          try { set('Font', 'font', await importFont(file, file.name), P.font); this.renderPanel(); toast('Font added. It’s also in the Font list of every Text now.'); }
          catch { toast('That font file can’t be read'); }
        });
        num('Size', 'size', 64, 6, 1000, 1, (v) => v + ' px');
        col('Colour', 'color', '#1d1d1f');
        sel('Align', 'align', 'left', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]);
        chk('Bold', 'bold'); chk('Italic', 'italic');
        if (findParent(this.root, o.id)?.type === 'line') {
          num('Start along the Line', 'along', 0, 0, 1, 0.01, pct);
          num('Height above the Line', 'lift', 4, -200, 200, 1, (v) => v + ' px');
        } else box.append(h('p', { class: 'pm-note' }, 'Put a Text inside a Line and it follows the Line. A Line with thickness 0 is invisible.'));
        break;
      }
      case 'image':
        btn('Replace image…', async () => {
          const f = await pickImageFile(); if (!f) return;
          const r = await fileToDataUrl(f, 2048);
          set('Replace image', 'src', r.src, P.src);
        });
        btn('Replace from online search…', async () => {
          const found = await searchImages();
          if (!found) return;
          const r = await fileToDataUrl(new File([found.blob], 'picture', { type: found.blob.type }), 2048);
          this.change('Replace image', () => { const x = findObj(this.root, o.id); if (x) x.props = { ...x.props, src: r.src, credit: found.credit }; });
        });
        if (P.credit) {
          const c = P.credit as Credit;
          const link = c.page ? h('a', { href: c.page, target: '_blank', rel: 'noopener' }, 'source') : null;
          box.append(h('p', { class: 'pm-note' }, `“${c.title}”${c.creator ? ' by ' + c.creator : ''}${c.license ? ' · ' + c.license : ''} · ${c.source} `, link));
        }
        num('Width', 'w', 100, 4, Math.max(4000, P.w ?? 0), 1, (v) => v + ' px');
        num('Height', 'h', 100, 4, Math.max(4000, P.h ?? 0), 1, (v) => v + ' px');
        btn('Extract lines…', () => void this.extractImageLines(o));
        break;
      case 'gradient':
        sel('Kind', 'kind', 'linear', [['linear', 'Straight'], ['radial', 'Round']]);
        box.append(gradientEditor({
          get: () => ({ c0: '#4C8DFF', c1: '#FF4D8D', ...P }),
          live: (v) => { Object.assign(P, v); this.requestRender(); },
          save: (label, v, was) => { if (was) Object.assign(P, was); this.change(label, () => { Object.assign(P, v); }); },
          pick: (sw, color, key, label, show) => {
            const v0 = P[key];
            popover(sw, colorMenu(color, (c) => { P[key] = c; show(c); this.requestRender(); }, () => {}), 'left', () => {
              const v = P[key];
              if (v !== v0) { pushRecent(v); set(label, key, v, v0); }
            });
          },
          next: () => this.nextStopColor(P),
        }));
        num('Range', 'range', 1, 0.02, 1, 0.01, pct);
        num('Strength', 'strength', 1, 0, 1, 0.01, pct);
        box.append(h('p', { class: 'pm-note' }, 'Drag the round handles on the canvas: the ends set direction and length, the ones between slide each colour.'));
        break;
      case 'pattern':
        btn(P.src ? 'Change image…' : 'Choose image…', async () => {
          const f = await pickImageFile(); if (!f) return;
          const r = await fileToDataUrl(f, 1024);
          set('Pattern image', 'src', r.src, P.src);
        });
        num('Scale', 'scale', 1, 0.05, 8, 0.05, pct);
        break;
      case 'noise':
        sel('Look', 'look', 'smooth', [['smooth', 'Smooth'], ['pixelated', 'Pixelated'], ['dotted', 'Dotted']]);
        sel('Noise', 'noise', 'clouds', [['clouds', 'Clouds'], ['value', 'Value'], ['cells', 'Cells'], ['marble', 'Marble'], ['wood', 'Wood']]);
        num('Scale', 'scale', 120, 4, 1000);
        num('Contrast', 'contrast', 1.3, 0.2, 4, 0.05, (v) => v.toFixed(2));
        num('Seed', 'seed', 1, 1, 999);
        col('Dark colour', 'c0', '#1d1d1f'); col('Light colour', 'c1', '#ffffff');
        if (P.look === 'pixelated') num('Pixel size', 'pixel', 16, 2, 200, 1, (v) => v + ' px');
        if (P.look === 'dotted') { num('Dot spacing', 'spacing', 14, 4, 200, 1, (v) => v + ' px'); num('Dot size', 'dotSize', 0.9, 0.1, 1.5, 0.05, pct); chk('Scattered', 'scattered'); }
        break;
      case 'hatching':
        sel('Mode', 'mode', 'simple', [['simple', 'Lines'], ['double', 'Cross-hatch'], ['dots', 'Dots'], ['concentric', 'Circles'], ['line', 'Follow the line'], ['shape', 'Follow the shape']]);
        if (P.mode === 'line') box.append(h('p', { class: 'pm-note' }, findParent(this.root, o.id)?.type === 'line' ? 'Strokes run along the Line and bend with it, out to the Line’s own parent.' : 'Put this Hatching inside a Line to follow it. Until then it draws lines.'));
        if (P.mode === 'shape') {
          const par = findParent(this.root, o.id);
          box.append(h('p', { class: 'pm-note' }, par && (par.type === 'shape' || par.type === 'cutout')
            ? 'Draws bigger and bigger copies of the ' + (par.type === 'shape' ? 'Shape' : 'Cutout') + ' around it, out to its parent.'
            : 'Put this Hatching inside a Shape or Cutout to follow its outline. Until then it draws lines.'));
        }
        if (P.mode !== 'concentric' && P.mode !== 'shape' && P.mode !== 'line') num('Angle', 'angle', 45, 0, 180, 1, (v) => v + '°');
        if (P.mode === 'double') num('Second angle', 'angle2', 135, 0, 180, 1, (v) => v + '°');
        if (P.mode === 'concentric') box.append(h('p', { class: 'pm-note' }, 'Drag the centre handle on the canvas.'));
        num('Spacing', 'spacing', 16, 2, 200, 1, (v) => v + ' px');
        num('Thickness', 'thickness', 2, 0.5, 40, 0.5, (v) => v + ' px');
        col('Colour', 'color', '#1d1d1f');
        num('Line opacity', 'opacity', 1, 0, 1, 0.01, pct);
        break;
      case 'fractal': {
        const f = P.formula ?? 'mandelbrot';
        const escape = ['mandelbrot', 'julia', 'burningship', 'newton'].includes(f);
        sel('Formula', 'formula', 'mandelbrot', [['mandelbrot', 'Mandelbrot'], ['julia', 'Julia'], ['burningship', 'Burning ship'], ['newton', 'Newton'],
          ['sierpinski', 'Sierpiński triangle'], ['carpet', 'Sierpiński carpet'], ['koch', 'Koch snowflake'], ['dragon', 'Dragon curve'], ['fern', 'Fern'], ['flame', 'Flame'], ['tree', 'Tree']]);
        num('Zoom', 'zoom', 1, 0.1, 200, 0.1, (v) => '×' + v);
        num('Centre X', 'cx', f === 'mandelbrot' ? -0.6 : 0, -2, 2, 0.001, (v) => v.toFixed(3));
        num('Centre Y', 'cy', 0, -2, 2, 0.001, (v) => v.toFixed(3));
        num('Rotation', 'rotation', 0, -180, 180, 1, (v) => v + '°');
        if (escape) {
          num('Detail (iterations)', 'iterations', 150, 8, 1000);
          sel('Palette', 'palette', 'fire', [['fire', 'Fire'], ['ocean', 'Ocean'], ['grey', 'Grey'], ['rainbow', 'Rainbow'], ['forest', 'Forest']]);
          col('Inside colour', 'inside', '#000000');
          chk('Bands', 'banded');
          if (f === 'julia') { num('Julia C (real)', 'jr', -0.8, -1.5, 1.5, 0.001, (v) => v.toFixed(3)); num('Julia C (imag.)', 'ji', 0.156, -1.5, 1.5, 0.001, (v) => v.toFixed(3)); }
          if (f === 'mandelbrot' || f === 'julia') num('Power', 'power', 2, 2, 8);
        } else {
          num('Depth', 'depth', f === 'dragon' ? 12 : f === 'tree' ? 10 : 5, 1, f === 'dragon' ? 16 : f === 'tree' ? 14 : 7);
          if (f === 'tree') { num('Branch angle', 'branchAngle', 25, 0, 90, 1, (v) => v + '°'); num('Branch length', 'ratio', 0.72, 0.4, 0.9, 0.01, pct); }
          if (f === 'tree' || f === 'koch' || f === 'dragon') num('Thickness', 'thickness', 1.5, 0.5, 20, 0.5, (v) => v + ' px');
          if (f === 'fern' || f === 'flame' || f === 'tree') num('Seed', 'seed', 1, 1, 999);
          col('Colour', 'color', '#1d1d1f'); col('Background', 'background', '#ffffff');
        }
        break;
      }
      case 'material': {
        const under = findParent(this.root, o.id), deep = !!under && is3D(under);
        sel('Preset', 'preset', 'metal', MATERIALS);
        num('Strength', 'strength', 1, 0, 1, 0.01, pct);
        const pre = P.preset ?? 'metal', skin = isSkin(pre) ? SKINS[pre] : null;
        if (skin) {
          num('Material colour', 'own', skin.own, 0, 1, 0.01, pct);
          if (pre !== 'gold') num(pre === 'chrome' ? 'Wave size' : pre === 'polychrome' ? 'Colour band size' : 'Texture size', 'tile', 1, 0.2, 4, 0.05, (v) => Math.round(v * 100) + '%');
          if (pre === 'chrome' || pre === 'polychrome') num(pre === 'chrome' ? 'Flow' : 'Colour shift', 'flow', 0, 0, 5, 0.01, (v) => v.toFixed(2));
        }
        if (pre === 'frosted') num('Blur behind', 'frost', 14, 0, 60, 1, (v) => v ? v + ' px' : 'Off');
        if (!deep) {
          num('Rounding', 'depth', 60, 4, 300, 1, (v) => v + ' px');
          num('Light from', 'light', 225, 0, 360, 5, (v) => v + '°');
          if ((P.preset ?? 'metal') === 'metal') num('Reflection size', 'bands', 160, 20, 1000, 5, (v) => v + ' px');
        }
        box.append(h('p', { class: 'pm-note' }, deep ? 'Changes the surface of the object it is in. It reacts to Lighting objects.'
          : 'Changes how its parent looks. Right under the Canvas, Glass makes the canvas see-through.'));
        if (skin) box.append(h('p', { class: 'pm-note' }, 'Turn Material colour down to let the object’s own colours show through.' + (pre === 'chrome' || pre === 'polychrome' ? ` In an Animation, change ${pre === 'chrome' ? 'Flow' : 'Colour shift'} on two frames to make it move.` : '')));
        break;
      }
      case 'particle': {
        const pr = h('select', { class: 'param-select' }, ...Object.entries(PARTICLES).map(([id, v]) => h('option', { value: id, selected: id === P.preset }, v.name)));
        pr.addEventListener('change', () => this.change('Particle preset', () => { o.props = { ...P, ...PARTICLES[pr.value].p, preset: pr.value, leave: ['sparks', 'smoke', 'bubbles'].includes(pr.value) }; }));
        box.append(h('div', { class: 'param-line' }, h('span', {}, 'Preset'), pr));
        sel('Start from', 'from', 'area', [['area', 'The parent’s area'], ['outline', 'The parent’s outline']]);
        chk('Can leave its parent', 'leave');
        if (!o.children.some((c) => c.type !== 'color')) sel('Look', 'look', 'dot', [['dot', 'Dots'], ['soft', 'Soft puffs'], ['streak', 'Streaks'], ['ring', 'Bubbles'], ['leaf', 'Leaves']]);
        num('How many a second', 'rate', 20, 0.5, 400, 0.5);
        num('Lifetime', 'life', 5, 0.1, 20, 0.1, (v) => v + ' s');
        num('Speed', 'speed', 50, 0, 2000, 1, (v) => v + ' px/s');
        num('Direction', 'dir', 90, 0, 360, 1, (v) => v + '°');
        num('Spread', 'spread', 30, 0, 360, 1, (v) => v + '°');
        num('Gravity', 'gravity', 0, -1000, 1000, 1);
        num('Wind', 'wind', 0, -500, 500, 1);
        num('Size at the start', 'size', 8, 0, 400, 1, (v) => v + ' px');
        num('Size at the end', 'size1', 8, 0, 400, 1, (v) => v + ' px');
        col('Colour at the start', 'c0', '#ffffff'); col('Colour at the end', 'c1', '#ffffff');
        num('See-through', 'alpha', 1, 0, 1, 0.01, pct);
        num('Spin', 'spin', 0, 0, 720, 1, (v) => v + '°/s');
        chk('Fade in and out', 'fade', true);
        if (this.anim) chk('Start empty', 'fresh');
        num('Seed', 'seed', 1, 1, 99, 1);
        box.append(h('p', { class: 'pm-note' }, (this.anim ? 'They move from frame to frame by themselves. ' : 'A still picture shows one frozen moment; the seed picks which. ')
          + 'Put a Drawing inside to choose what one particle looks like.'));
        break;
      }
      case 'mesh': case 'plane': case 'dummy': {
        const deg = (v: number) => v + '°', big = Math.max(this.meta.width, this.meta.height), px = (v: number) => Math.round(v) + ' px';
        if (o.type === 'mesh') {
          sel('Form', 'form', 'cube', [['cube', 'Cube'], ['sphere', 'Ball'], ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['pyramid', 'Pyramid'], ['torus', 'Ring'], ['capsule', 'Capsule'], ...(P.src ? [['model', P.file || 'Imported model'] as [string, string]] : [])]);
          btn(P.src ? 'Import another model…' : 'Import a model (GLB, glTF or OBJ)…', () => void this.importModel(o));
        }
        if (o.type === 'plane') {
          num('Width', 'w', 600, 16, big * 2, 1, px); num('Height', 'h', 600, 16, big * 2, 1, px);
          chk('Paper', 'paper', true); chk('Only from the front', 'oneSided');
        }
        if (o.type === 'dummy') this.dummyParams(o, box);
        if (o.type !== 'plane') num('Size', 'size', 300, 10, big * 2, 1, px);
        num('In front / behind', 'z', 0, -big, big, 1, (v) => v > 0 ? `${Math.round(v)} px in front` : v < 0 ? `${-Math.round(v)} px behind` : 'On the canvas');
        num('Tilt', 'rx', 0, -180, 180, 1, deg); num('Turn', 'ry', 0, -180, 180, 1, deg); num('Roll', 'rz', 0, -180, 180, 1, deg);
        num('Stretch across', 'sx', 1, 0.05, 5, 0.01, pct); num('Stretch up', 'sy', 1, 0.05, 5, 0.01, pct);
        if (o.type !== 'plane') num('Stretch deep', 'sz', 1, 0.05, 5, 0.01, pct);
        col(o.type === 'plane' ? 'Paper colour' : 'Colour', 'color', '#dcdce0');
        chk('Shadows', 'shadows', true);
        if (o.type !== 'dummy') box.append(h('p', { class: 'pm-note' }, 'Its surface is a canvas: add a Drawing inside it and draw right on it. The 3D button at the top lets you look around.'));
        break;
      }
      case 'lighting': {
        const big = Math.max(this.meta.width, this.meta.height), k = P.kind ?? 'sun';
        sel('Type', 'kind', 'sun', [['sun', 'Sun (from far away)'], ['point', 'Lamp (all around)'], ['spot', 'Spotlight']]);
        num('Strength', 'strength', 1, 0, 4, 0.05, pct);
        num('Light everywhere', 'ambient', 0.35, 0, 1.5, 0.05, pct);
        num('Soft shadows', 'soft', 0.4, 0, 1, 0.05, pct);
        if (k === 'spot') num('Width of the beam', 'angle', 30, 3, 80, 1, (v) => v + '°');
        num('In front', 'z', big * 0.5, -big, big * 3, 1, (v) => Math.round(v) + ' px');
        const c = o.children.find((x) => x.type === 'color');
        if (!c) col('Colour', 'color', '#ffffff');
        box.append(h('p', { class: 'pm-note' }, 'Lights every 3D object. Move it with the Move tool or in the 3D view. A Color inside it colours the light.'));
        break;
      }
      case 'effect': {
        const k = P.effect ?? 'bw';
        const e = h('select', { class: 'param-select' }, ...EFFECTS.map(([id, n]) => h('option', { value: id, selected: id === k }, n)));
        e.addEventListener('change', () => {
          const defs: Record<string, number> = { tint: 0.5, blur: 8, contrast: 40, saturation: 50, simplify: 6 };
          const v = e.value, v0 = k, a0 = P.amount;
          P.effect = v0;
          this.change('Effect type', () => { P.effect = v; if (defs[v] !== undefined) P.amount = defs[v]; });
          void a0;
        });
        box.append(h('div', { class: 'param-line' }, h('span', {}, 'Effect'), e));
        sub('Changes everything drawn before it inside its parent. Opacity below = how strongly.');
        if (k === 'tint') { col('Colour', 'color', '#ff8a3c'); num('Amount', 'amount', 0.5, 0, 1, 0.01, pct); }
        if (k === 'blur') num('Blur', 'amount', 8, 0, 100, 0.5, (v) => v + ' px');
        if (k === 'pixelate') num('Pixel size', 'size', 12, 1, 200, 1, (v) => v + ' px');
        if (k === 'contrast' || k === 'saturation') num('Amount', 'amount', k === 'contrast' ? 40 : 50, -100, 200, 1, (v) => (v > 0 ? '+' : '') + v + '%');
        if (k === 'edges') { num('Threshold', 'threshold', 40, 0, 255); chk('Dark lines on white', 'dark', true); }
        if (k === 'posterize') {
          num('Levels', 'levels', 4, 2, 16);
          chk('Keep hue', 'keepHue');
          sel('Dither', 'dither', 'none', [['none', 'None'], ['ordered', 'Ordered'], ['noise', 'Noise']]);
        }
        if (k === 'simplify') {
          num('Simplify amount', 'amount', 6, 0, 60, 1, (v) => v + ' px');
          const g = P.groups ?? 3;
          box.append(slider('Groups', g, 2, 6, 1, () => {}, (v) => String(v), (v, v0) => {
            if (v === v0) return;
            const t0 = P.thresholds;
            P.groups = v0;
            this.change('Groups', () => { P.groups = v; P.thresholds = Array.from({ length: v - 1 }, (_, i) => (i + 1) / v); });
            void t0;
          }));
          const th: number[] = Array.isArray(P.thresholds) && P.thresholds.length === g - 1 ? P.thresholds : Array.from({ length: g - 1 }, (_, i) => (i + 1) / g);
          th.forEach((t, i) => box.append(slider(`Threshold ${i + 1}`, Math.round(t * 100), 1, 99, 1,
            (v) => { const n = th.slice(); n[i] = v / 100; P.thresholds = n; this.requestRender(); }, (v) => v + '%',
            (v, v0) => { const a = th.slice(), b = th.slice(); a[i] = v0 / 100; b[i] = v / 100; P.thresholds = a; this.change('Threshold', () => { P.thresholds = b; }); })));
          sel('Colouring', 'coloring', 'greys', [['greys', 'Greys'], ['palette', 'Palette colours'], ['keep', 'Average of each group']]);
          num('Remove specks smaller than', 'speck', 0, 0, 80, 1, (v) => v ? v + ' px' : 'Off');
          if (P.coloring === 'palette') {
            const pal: string[] = [...(Array.isArray(P.palette) ? P.palette : ['#111111', '#c0392b', '#f1c40f', '#ffffff', '#3498db', '#2ecc71'])];
            for (let i = 0; i < g; i++) {
              const sw = h('button', { class: 'param-color', style: { background: pal[i] } });
              sw.addEventListener('click', () => {
                const was = P.palette, c0 = pal[i];
                popover(sw, colorMenu(c0, (c) => { pal[i] = c; sw.style.background = c; P.palette = [...pal]; this.requestRender(); }, () => {}), 'left', () => {
                  if (pal[i] !== c0) { pushRecent(pal[i]); set('Palette colour', 'palette', [...pal], was); }
                });
              });
              box.append(h('div', { class: 'param-line' }, h('span', {}, i === 0 ? 'Darkest group' : i === g - 1 ? 'Lightest group' : `Group ${i + 1}`), sw));
            }
          }
        }
        break;
      }
    }
  }

  /** Brings back everything the eraser hid on an object. */
  private clearErased(o: Obj) {
    const id = eraseId(o.id), layer = this.layers.get(id);
    if (!layer) return;
    const before = new Map<string, TileCanvas | null>();
    for (const [k, t] of layer.tiles) before.set(k, snapshotBefore(t));
    layer.tiles.clear();
    this.pushTileStep(id, before, 'Clear erased parts');
    this.renderPanel();
  }

  private refreshRowSwatch(o: Obj) {
    const rows = this.panelList.querySelectorAll('.obj-row');
    const all: Obj[] = [];
    const addRows = (x: Obj) => { all.push(x); if (!x.collapsed) x.children.forEach(addRows); };
    addRows(this.root);
    const i = all.indexOf(o);
    const sw = rows[i]?.querySelector('.row-prev.swatch') as HTMLElement | null;
    if (sw) sw.style.background = o.color || '';
  }

  // ---------- export ----------
  setExportView(on: boolean) {
    if (on && this.objectViewId) this.setObjectView(null);
    this.exportView = on;
    this.el.classList.toggle('export-view', on);
    requestAnimationFrame(() => { this.resize(); this.fit(); });
  }

  private async exportDialog() {
    this.syncCur();
    await ready3D(this.paged ? this.frames.map((f) => f.root) : [this.root]).catch(() => toast('3D could not start, so 3D objects are missing'));
    this.finishPoints();
    this.dropFloating();
    if (this.anim) { await this.animExportDialog(); return; }
    if (this.book) { await this.bookExportDialog(); return; }
    const scaleSel = h('select', { class: 'param-select' },
      h('option', { value: '1' }, `Full size (${this.meta.width} × ${this.meta.height})`),
      h('option', { value: '0.5' }, `Half size (${Math.round(this.meta.width / 2)} × ${Math.round(this.meta.height / 2)})`),
      h('option', { value: '2' }, `Double (${this.meta.width * 2} × ${this.meta.height * 2})`));
    const fmt = h('select', { class: 'param-select' }, h('option', { value: 'png' }, 'PNG (keeps transparency)'), h('option', { value: 'jpeg' }, 'JPG (smaller file)'));
    const body = h('div', { class: 'export-form' },
      h('label', {}, 'Format', fmt), h('label', {}, 'Size', scaleSel),
      h('p', { class: 'dialog-text' }, 'Exports what’s inside the red outline. Reference objects and the working area are left out.'));
    const r = await dialog({ title: 'Export image', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Export', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    const scale = +scaleSel.value;
    const c = renderExport(this.root, this.envNoStroke(), scale);
    let out: OffscreenCanvas = c;
    if (fmt.value === 'jpeg') {
      out = new OffscreenCanvas(c.width, c.height);
      const x = out.getContext('2d')!;
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0);
    }
    const blob = await out.convertToBlob({ type: 'image/' + fmt.value, quality: 0.92 });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${this.meta.name}.${fmt.value === 'jpeg' ? 'jpg' : 'png'}` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Exported');
  }

  /** Books: every page as a PDF, all pages as PNG pictures, or this page as PNG. */
  private async bookExportDialog() {
    this.syncCur();
    const W = this.meta.width, H = this.meta.height;
    const fmt = h('select', { class: 'param-select' },
      h('option', { value: 'pdf' }, `PDF (${this.frames.length} page${this.frames.length === 1 ? '' : 's'})`), h('option', { value: 'png' }, 'PNG pages (.zip)'), h('option', { value: 'page' }, 'This page as PNG'));
    const scaleSel = h('select', { class: 'param-select' },
      h('option', { value: '1' }, `Full size (${W} × ${H})`), h('option', { value: '0.5' }, `Half size (${Math.round(W / 2)} × ${Math.round(H / 2)})`));
    const body = h('div', { class: 'export-form' }, h('label', {}, 'Format', fmt), h('label', {}, 'Size', scaleSel),
      h('p', { class: 'dialog-text' }, 'Each page as drawn inside the red outline. Reference and hidden objects and the working area are left out.'));
    const r = await dialog({ title: 'Export book', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Export', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    const sc = +scaleSel.value;
    const save = (blob: Blob, ext: string) => {
      const a = h('a', { href: URL.createObjectURL(blob), download: `${this.meta.name}.${ext}` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
    const pageCanvas = (i: number, white = false) => {
      const c = renderExport(this.frameRoot(i), { ...this.envNoStroke(), layers: this.frames[i].layers }, sc);
      if (!white) return c;
      // PDF pictures have no see-through parts: pages without a background become white
      const w = new OffscreenCanvas(c.width, c.height), x = w.getContext('2d')!;
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0);
      return w;
    };
    if (fmt.value === 'page') { save(await pageCanvas(this.cur).convertToBlob({ type: 'image/png' }), 'png'); toast('Exported'); return; }
    toast('Exporting…');
    if (fmt.value === 'pdf') {
      const { makePdf } = await import('../engine/pdf');
      const pages = [];
      for (let i = 0; i < this.frames.length; i++) {
        const c = pageCanvas(i, true);
        pages.push({ jpeg: new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer()), w: c.width, h: c.height });
        await new Promise((res) => setTimeout(res, 0));
      }
      save(makePdf(pages, this.meta.name, 0.75 / sc), 'pdf');
    } else {
      const { zipSync } = await import('fflate');
      const files: Record<string, Uint8Array> = {};
      const name = this.meta.name.replace(/[^\w-]+/g, '_');
      for (let i = 0; i < this.frames.length; i++) {
        files[`${name}_page_${String(i + 1).padStart(3, '0')}.png`] = new Uint8Array(await (await pageCanvas(i).convertToBlob({ type: 'image/png' })).arrayBuffer());
      }
      save(new Blob([zipSync(files, { level: 0 }).slice()], { type: 'application/zip' }), 'zip');
    }
    toast('Exported');
  }

  private async animExportDialog() {
    if (this.playing) this.stopPlay();
    this.syncCur();
    const W = this.meta.width, H = this.meta.height;
    const fmt = h('select', { class: 'param-select' },
      h('option', { value: 'mp4' }, 'MP4 video'), h('option', { value: 'gif' }, 'GIF (loops)'),
      h('option', { value: 'png' }, 'PNG frames (.zip)'), h('option', { value: 'frame' }, 'This frame as PNG'));
    const scaleSel = h('select', { class: 'param-select' },
      h('option', { value: '1' }, `Full size (${W} × ${H})`), h('option', { value: '0.5', selected: W * H > 2.5e6 }, `Half size (${Math.round(W / 2)} × ${Math.round(H / 2)})`),
      h('option', { value: '0.25' }, `Quarter size (${Math.round(W / 4)} × ${Math.round(H / 4)})`));
    const scene = sceneOf(this.root);
    const range = h('select', { class: 'param-select' }, h('option', { value: 'all' }, `All frames (${this.frames.length})`),
      h('option', { value: 'scene' }, `Only “${scene?.name ?? 'this scene'}”`));
    const body = h('div', { class: 'export-form' },
      h('label', {}, 'Format', fmt), h('label', {}, 'Size', scaleSel), h('label', {}, 'Frames', range),
      h('p', { class: 'dialog-text' }, `${this.fps} frames per second. Each frame shows what its Camera sees (the whole canvas when there is no Camera). Reference objects, onion skin and the working area are left out.`));
    const r = await dialog({ title: 'Export animation', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Export', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    const sc = +scaleSel.value;
    const ow = Math.max(2, Math.round(W * sc)), oh = Math.max(2, Math.round(H * sc));
    const list = range.value === 'scene' ? this.frames.map((f, i) => (sceneOf(f.root)?.id === scene?.id ? i : -1)).filter((i) => i >= 0) : this.frames.map((_, i) => i);
    const draw = (k: number, ctx: OffscreenCanvasRenderingContext2D) => {
      this.composeFrame(list[k], ctx, 0, 0, ctx.canvas.width, ctx.canvas.height, this.exportRenderer);
    };
    // the sounds of the exported frames, mixed (Reference and muted sounds left out)
    const mix = async () => {
      if (fmt.value === 'gif') return null;
      const clips = soundClips(list.map((i) => ({ root: this.frameRoot(i) })));
      if (!clips.length) return null;
      try { return await renderMix(this.bank, clips, (c) => c.start / this.fps, list.length / this.fps); } catch (err) { console.warn(err); return null; }
    };
    const save = (blob: Blob, ext: string) => {
      const a = h('a', { href: URL.createObjectURL(blob), download: `${this.meta.name}.${ext}` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
    if (fmt.value === 'frame') {
      const c = renderFrame(this.root, this.envNoStroke(), ow, oh)!;
      save(await c.convertToBlob({ type: 'image/png' }), 'png');
      toast('Exported');
      return;
    }
    let cancelled = false;
    const bar = h('div', { class: 'progress-fill' });
    const label = h('div', { class: 'dialog-text' }, 'Preparing…');
    const prog = h('div', { class: 'export-progress' }, label, h('div', { class: 'progress' }, bar));
    const pd = dialog({ title: 'Exporting…', body: prog, buttons: [{ label: 'Cancel', value: 'cancel' }] });
    pd.then(() => { cancelled = true; });
    const progress = (done: number, total: number) => {
      bar.style.width = Math.round((done / total) * 100) + '%';
      label.textContent = `Frame ${done} of ${total}`;
      return !cancelled;
    };
    const closeProgress = () => (prog.closest('.dialog-back')?.querySelector('.dialog-buttons button') as HTMLElement | null)?.click();
    try {
      const { exportMp4, exportGif, exportPngZip } = await import('../engine/animExport');
      let blob: Blob | null = null;
      label.textContent = 'Mixing sound…';
      const sound = await mix();
      if (fmt.value === 'mp4') blob = await exportMp4(list.length, ow, oh, this.fps, draw, progress, sound);
      else if (fmt.value === 'gif') blob = await exportGif(list.length, ow, oh, this.fps, draw, progress);
      else blob = await exportPngZip(list.length, ow, oh, this.meta.name.replace(/[^\w-]+/g, '_'), draw, progress,
        sound ? { 'sound.wav': new Uint8Array(await wavBlob(sound).arrayBuffer()) } : {});
      if (!cancelled) closeProgress();
      if (blob) { save(blob, fmt.value === 'png' ? 'zip' : fmt.value); toast('Exported'); }
    } catch (err) {
      if (!cancelled) closeProgress();
      toast((err as Error).message);
    }
  }

  private docMenu(anchor: HTMLElement) {
    let close = () => {};
    close = popover(anchor, menuList([
      { label: 'Rename', icon: icons.edit, onclick: () => void this.renameDoc() },
      { label: 'Time-lapse…', icon: icons.play, onclick: () => void this.lapse.open(this.meta.name, (v) => { this.meta.noLapse = !v; this.markDirty(); }) },
      { label: 'Save as a project file', icon: icons.folder, onclick: async () => {
        await this.save();
        toast('Making the project file…');
        try { saveFile(await exportProject([this.meta.id]), this.meta.name + '.sketchapp'); toast('Project file saved. Open it on another device with Import in the library.'); } catch (e) { toast((e as Error).message); }
      } },
    ], () => close()));
  }

  private async renameDoc() {
    const n = await prompt('Rename document', this.meta.name, 'Rename');
    if (!n) return;
    this.meta.name = n;
    (this.el.querySelector('.dt-name') as HTMLElement).textContent = n;
    this.markDirty();
  }

  // ---------- saving ----------
  async save(): Promise<void> {
    this.finishPoints();
    this.dropFloating();
    if (this.saving) { await this.saving; if (!this.docDirty) return; }
    if (!this.docDirty) return;
    clearTimeout(this.saveTimer);
    this.docDirty = false;
    if (this.paged) { await this.saveAnim(); return; }
    const dirty = [...this.dirtyTiles];
    this.dirtyTiles.clear();
    this.saving = (async () => {
      const put: TileRecord[] = [];
      const del: string[] = [];
      for (const dk of dirty) {
        const [objId, key] = dk.split('|');
        const id = `${this.meta.id}/${objId}/${key}`;
        const t = this.layers.get(objId)?.tiles.get(key);
        if (!t || tileIsEmpty(t)) { del.push(id); continue; }
        put.push({ id, doc: this.meta.id, obj: objId, key, blob: await t.convertToBlob() });
      }
      const thumb = renderExport(this.root, this.envNoStroke(), Math.min(1, 360 / Math.max(this.meta.width, this.meta.height)));
      this.meta.thumb = await thumb.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      this.meta.updated = Date.now();
      const data: DocData = { id: this.meta.id, root: cloneObj(this.root), workMargin: this.margin };
      await store.saveDoc(this.meta, data, put, del);
    })();
    try { await this.saving; } catch (err) {
      console.error(err);
      toast('Saving failed: ' + (err as Error).message);
      this.docDirty = true;
      for (const d of dirty) this.dirtyTiles.add(d);
    } finally { this.saving = null; }
  }

  /** Remove stored tiles that belong to objects no longer in the document. */
  /** Animations: every frame's tree, and each tile stored once by id (frames share unchanged tiles). */
  private async saveAnim() {
    this.syncCur();
    this.flushDirty();
    const changed = this.dirtyCanvases;
    this.dirtyCanvases = new Set();
    this.saving = (async () => {
      const live = new Set<string>();
      const fresh: [string, TileCanvas][] = [];
      const canvasOf = new Map<string, TileCanvas>();
      const frames: FrameRec[] = this.frames.map((f) => {
        const ids = new Set<string>();
        walk(f.root, (o) => ids.add(o.type === 'drawing' ? o.id : eraseId(o.id)));
        const tiles: Record<string, Record<string, string>> = {};
        for (const [objId, layer] of f.layers) {
          if (!ids.has(objId) || !layer.tiles.size) continue;
          const m: Record<string, string> = {};
          for (const [k, t] of layer.tiles) {
            const tid = tileId(t, () => { const n = uid(); fresh.push([n, t]); return n; });
            m[k] = tid;
            canvasOf.set(tid, t);
            live.add(tid);
          }
          tiles[objId] = m;
        }
        return { id: f.id, ...(f.name ? { name: f.name } : {}), root: cloneObj(f.root), tiles };
      });
      const put: TileRecord[] = [];
      const audio = new Set<string>();
      for (const f of this.frames) walk(f.root, (o) => { if (o.type === 'sound' && o.props?.audio) audio.add(o.props.audio as string); });
      const videos = new Set<string>();
      for (const f of this.frames) walk(f.root, (o) => { if (o.type === 'video' && o.props?.video) videos.add(o.props.video as string); });
      for (const vid of videos) {
        const list = videoBlobs(vid) ?? [];
        list.forEach((blob, n) => {
          const key = `video:${vid}:${n}`;
          live.add(key);
          if (!this.savedVideo.has(vid)) put.push({ id: `${this.meta.id}/${key}`, doc: this.meta.id, obj: '~video', key, blob });
        });
      }
      for (const aid of audio) {
        live.add('audio:' + aid);
        const blob = this.bank.blobs.get(aid);
        if (blob && !this.savedAudio.has(aid)) put.push({ id: `${this.meta.id}/audio:${aid}`, doc: this.meta.id, obj: '~audio', key: 'audio:' + aid, blob });
      }
      const seen = new Set<string>();
      const add = async (tid: string, t: TileCanvas) => {
        if (seen.has(tid) || !live.has(tid)) return;
        seen.add(tid);
        put.push({ id: `${this.meta.id}/${tid}`, doc: this.meta.id, obj: '~', key: tid, blob: await t.convertToBlob() });
      };
      for (const [tid, t] of fresh) await add(tid, t);
      for (const t of changed) await add(tileId(t, () => uid()), t);
      const stored = await store.tileIds(this.meta.id);
      // e.g. a deleted frame that came back with Undo after a save had removed its pixels
      const have = new Set(stored.map((id) => id.slice(id.indexOf('/') + 1)));
      for (const [tid, t] of canvasOf) if (!have.has(tid)) await add(tid, t);
      const del = stored.filter((id) => !live.has(id.slice(id.indexOf('/') + 1)));
      const thumb = this.frames.length ? renderFrame(this.frames[0].root, { ...this.envNoStroke(), layers: this.frames[0].layers },
        Math.round(360 * Math.min(1, this.meta.width / this.meta.height)), Math.round(360 * Math.min(1, this.meta.height / this.meta.width)))! : null;
      if (thumb) this.meta.thumb = await thumb.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      this.meta.updated = Date.now();
      const data: DocData = { id: this.meta.id, root: frames[0].root, workMargin: this.margin, frames, fps: this.fps, current: this.cur, onion: this.onion };
      await store.saveDoc(this.meta, data, put, del);
      this.savedAudio = audio;
      this.savedVideo = videos;
    })();
    try { await this.saving; } catch (err) {
      console.error(err);
      toast('Saving failed: ' + (err as Error).message);
      this.docDirty = true;
      for (const t of changed) this.dirtyCanvases.add(t);
    } finally { this.saving = null; }
  }

  private async collectGarbage() {
    if (this.paged) return;
    const live = new Set<string>();
    walk(this.root, (o) => { live.add(o.id); live.add(eraseId(o.id)); });
    const ids = await store.tileIds(this.meta.id);
    const del = ids.filter((id) => !live.has(id.split('/')[1]));
    if (del.length) await store.saveDoc(this.meta, { id: this.meta.id, root: cloneObj(this.root), workMargin: this.margin }, [], del);
  }

  private off3D = () => {};

  async exit() {
    this.offFont(); this.off3D();
    if (this.v3) { this.v3.destroy(); this.v3 = null; }
    await this.save();
    await this.collectGarbage().catch(() => {});
    this.destroy();
    this.onExit();
  }

  destroy() {
    if (this.playing) { cancelAnimationFrame(this.playing.timer); this.stopAudio(); }
    this.stopTips();
    clearTimeout(this.settleTimer);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('visibilitychange', this.onVis);
    this.resizeObs?.disconnect();
    for (const u of this.thumbs.values()) URL.revokeObjectURL(u);
    this.el.remove();
  }
}

// ---------- small controls ----------
export { icon };

/** Smooth curve through points (Catmull-Rom). smooth 0 = straight segments, 1 = very round. */
function catmullRom(pts: { x: number; y: number }[], smooth: number): Pt[] {
  const p = 0.75;
  if (pts.length < 2) return pts.map((q) => ({ ...q, p }));
  const out: Pt[] = [];
  const t = smooth;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const n = Math.max(4, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 3));
    for (let j = 0; j < n; j++) {
      const u = j / n;
      const c1x = p1.x + ((p2.x - p0.x) / 6) * t * 1.5, c1y = p1.y + ((p2.y - p0.y) / 6) * t * 1.5;
      const c2x = p2.x - ((p3.x - p1.x) / 6) * t * 1.5, c2y = p2.y - ((p3.y - p1.y) / 6) * t * 1.5;
      const a = (1 - u) ** 3, b = 3 * (1 - u) ** 2 * u, c = 3 * (1 - u) * u * u, d = u ** 3;
      out.push({ x: a * p1.x + b * c1x + c * c2x + d * p2.x, y: a * p1.y + b * c1y + c * c2y + d * p2.y, p });
    }
  }
  const last = pts[pts.length - 1];
  out.push({ x: last.x, y: last.y, p });
  return out;
}

function pointInPoly(x: number, y: number, poly: { x: number; y: number }[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function tileIsEmptyCanvas(c: OffscreenCanvas) {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false;
  return true;
}


function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => resolve(inp.files?.[0] ?? null);
    inp.click();
  });
}

/** Reads an image file as a PNG/JPEG data URL, scaled down to `max` px on its long side. */
async function fileToDataUrl(file: File, max: number): Promise<{ src: string; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const png = /png|gif|webp|svg/.test(file.type);
  return { src: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9), w, h };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const dd = mx - mn, sat = l > 0.5 ? dd / (2 - mx - mn) : dd / (mx + mn);
  const hue = mx === r ? (g - b) / dd + (g < b ? 6 : 0) : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  return [hue / 6, sat, l];
}

function hslToRgb(hh: number, ss: number, ll: number): [number, number, number] {
  if (ss === 0) return [ll * 255, ll * 255, ll * 255];
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss, p = 2 * ll - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  return [f(hh + 1 / 3), f(hh), f(hh - 1 / 3)];
}
