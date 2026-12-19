// The canvas editor: top bar, tools column, the drawing stage and the Objects panel.

import {
  Obj, DocMeta, DocData, BLEND_NAMES, Blend, makeObj, findObj, findParent, cloneObj, walk, canHaveChildren,
} from '../model/types';
import { TileLayer, TILE, copyTile, tileIsEmpty, parseKey, makeTile, TileCanvas } from '../engine/tiles';
import { Stroke, PenKind, PenSettings, PEN_INFO, ERASER_DEFAULTS } from '../engine/brushes';
import { Renderer, RenderEnv, workRect, renderExport, renderExportArea, sampleColor } from '../engine/render';
import { History } from '../engine/history';
import { store, TileRecord } from '../store/db';
import { h, toast, popover, menuList, prompt, dialog } from './dom';
import { icon, icons } from './icons';
import { colorMenu, pushRecent } from './colorMenu';

type Tool = 'pen' | 'eraser' | 'picker' | 'move';

interface Settings {
  tool: Tool;
  pen: PenKind;
  pens: Record<PenKind, PenSettings>;
  eraser: PenSettings;
  color: string;
}

const SETTINGS_KEY = 'sketchapp.toolSettings';

function loadSettings(): Settings {
  const pens = Object.fromEntries(Object.entries(PEN_INFO).map(([k, v]) => [k, { ...v.defaults }])) as Record<PenKind, PenSettings>;
  const def: Settings = { tool: 'pen', pen: 'pen', pens, eraser: { ...ERASER_DEFAULTS }, color: '#1d1d1f' };
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (s) return { ...def, ...s, pens: { ...pens, ...(s.pens || {}) }, tool: s.tool === 'move' ? 'pen' : (s.tool || 'pen') };
  } catch { /* ignore */ }
  return def;
}

interface TouchInfo { id: number; x: number; y: number; sx: number; sy: number }

export class Editor {
  root: Obj;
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
  private moveDrag: { pointerId: number; start: DOMPoint; objs: { o: Obj; x: number; y: number }[]; moved: boolean } | null = null;
  private pan: { pointerId: number; x: number; y: number; view0: DOMMatrix } | null = null;
  private touches = new Map<number, TouchInfo>();
  private gesture: { t0: number; max: number; moved: boolean; view0: DOMMatrix; a: TouchInfo; b: TouchInfo; active: boolean } | null = null;
  private spaceDown = false;

  constructor(public meta: DocMeta, data: DocData, private onExit: () => void) {
    this.root = data.root;
    this.margin = data.workMargin ?? 0.5;
    const firstDrawing = this.allObjs().find((o) => o.type === 'drawing');
    this.selectedId = firstDrawing?.id ?? this.root.id;
    walk(this.root, (o) => { if (o.type === 'drawing' && !this.layers.has(o.id)) this.layers.set(o.id, new TileLayer()); });
    this.history = new History(100, () => this.updateUndoButtons());
  }

  margin: number;

  // ---------- loading ----------
  async loadTiles(records: TileRecord[]) {
    await Promise.all(records.map(async (r) => {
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
      stroke: this.stroke ? { objId: this.stroke.objId, stroke: this.stroke.stroke } : null,
    };
  }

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
    const after = cloneObj(this.root);
    const selAfter = this.selectedId;
    if (JSON.stringify(before) === JSON.stringify(after) && selBefore === selAfter) return;
    void opts;
    this.history.push({
      label,
      undo: () => { this.root = cloneObj(before); this.selectedId = selBefore; this.afterTreeChange(); },
      redo: () => { this.root = cloneObj(after); this.selectedId = selAfter; this.afterTreeChange(); },
    });
    this.afterTreeChange();
  }

  private afterTreeChange() {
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
    this.docDirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 1500);
  }

  // ---------- DOM ----------
  mount(parent: HTMLElement) {
    const top = h('div', { class: 'topbar' });
    const backBtn = h('button', { class: 'tb-btn', title: 'Library', html: icons.back, onclick: () => this.exit() });
    const title = h('button', { class: 'doc-title', onclick: () => this.renameDoc() }, this.meta.name);
    this.toolBtns.move = h('button', { class: 'tb-btn', title: 'Move (V) · tap an object to select it', html: icons.move, onclick: () => this.setTool(this.settings.tool === 'move' ? 'pen' : 'move') });
    this.undoBtn = h('button', { class: 'tb-btn', title: 'Undo (two-finger tap, Ctrl+Z)', html: icons.undo, onclick: () => this.undo() });
    this.redoBtn = h('button', { class: 'tb-btn', title: 'Redo (three-finger tap, Ctrl+Y)', html: icons.redo, onclick: () => this.redo() });
    this.toolBtns.objectView = h('button', { class: 'tb-btn', title: 'Object view (O) · show only the selected object', html: icons.objectView, onclick: () => this.setObjectView(this.objectViewId ? null : this.selectedId) });
    const evBtn = h('button', { class: 'tb-btn', title: 'Export view', html: icons.exportView, onclick: () => this.setExportView(true) });
    const exBtn = h('button', { class: 'tb-btn', title: 'Export', html: icons.export, onclick: () => this.exportDialog() });
    top.append(backBtn, title, h('div', { class: 'tb-spacer' }), this.toolBtns.move, h('div', { class: 'tb-sep' }), this.undoBtn, this.redoBtn, h('div', { class: 'tb-sep' }), this.toolBtns.objectView, evBtn, exBtn);

    // tools column
    const tools = h('div', { class: 'toolcol' });
    this.toolBtns.pen = h('button', { class: 'tool-btn', title: 'Pen (B) · tap again for pens', onclick: (e: Event) => this.toolClick('pen', e.currentTarget as HTMLElement) });
    this.toolBtns.eraser = h('button', { class: 'tool-btn', title: 'Eraser (E) · tap again for size', html: icons.eraser, onclick: (e: Event) => this.toolClick('eraser', e.currentTarget as HTMLElement) });
    this.toolBtns.picker = h('button', { class: 'tool-btn', title: 'Colour picker (I)', html: icons.picker, onclick: () => this.setTool('picker') });
    this.colorBtn = h('button', { class: 'color-btn', title: 'Colour', onclick: () => this.openColorMenu() });
    tools.append(this.toolBtns.pen, this.toolBtns.eraser, this.toolBtns.picker, h('div', { class: 'tool-gap' }), this.colorBtn);

    // stage
    this.stage = h('canvas', { class: 'stage' });
    this.zoomLabel = h('button', { class: 'zoom-label', title: 'Fit to screen', onclick: () => this.fit() });
    const exitEV = h('button', { class: 'exit-ev', onclick: () => this.setExportView(false) }, h('span', { html: icons.close, class: 'ic' }), 'Exit export view');
    this.ovLabel = h('span', { class: 'ov-name' });
    const ovBar = h('div', { class: 'ov-bar' },
      h('span', { class: 'ov-kicker' }, 'Object view'), this.ovLabel,
      h('button', { class: 'ov-close', title: 'Exit object view', html: icons.close, onclick: () => this.setObjectView(null) }));
    this.stageWrap = h('div', { class: 'stage-wrap' }, this.stage, this.zoomLabel, exitEV, ovBar);

    // objects panel
    this.paramBox = h('div', { class: 'params' });
    this.panelList = h('div', { class: 'obj-list' });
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

    this.el = h('div', { class: 'editor' }, top, h('div', { class: 'editor-body' }, tools, this.stageWrap, panel));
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

  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  private draw() {
    const ctx = this.stage.getContext('2d')!;
    const dpr = devicePixelRatio || 1;
    const w = this.stage.width, hh = this.stage.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = this.exportView ? '#2b2b30' : '#b9bcc4';
    ctx.fillRect(0, 0, w, hh);
    const m = new DOMMatrix().scale(dpr, dpr).multiply(this.view);
    const env = this.env();
    const wr = workRect(env);

    if (this.objectViewId) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#f3f3f5';
      ctx.fillRect(0, 0, w, hh);
      this.drawChecker(ctx, m, wr);
    } else if (!this.exportView) {
      // working area backdrop (checker shows where nothing is drawn)
      ctx.setTransform(m);
      ctx.fillStyle = '#eeeef1';
      ctx.fillRect(wr.x, wr.y, wr.w, wr.h);
    } else {
      ctx.setTransform(m);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, this.meta.width, this.meta.height);
    }

    const root = this.objectViewId ? this.isolatedTree(this.objectViewId) : this.solo ? this.soloTree() : this.root;
    this.renderer.render(ctx, m, w, hh, root, env);

    ctx.setTransform(m);
    const scale = Math.hypot(m.a, m.b);
    if (!this.exportView && !this.objectViewId) {
      // dim the working area outside the canvas
      ctx.fillStyle = 'rgba(30,32,40,0.13)';
      ctx.beginPath();
      ctx.rect(wr.x, wr.y, wr.w, wr.h);
      ctx.rect(this.meta.width, 0, -this.meta.width, this.meta.height);
      ctx.fill('evenodd');
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.strokeRect(wr.x, wr.y, wr.w, wr.h);
      ctx.lineWidth = 2 * dpr / scale;
      ctx.strokeStyle = '#e5383b';
      ctx.strokeRect(0, 0, this.meta.width, this.meta.height);
      // selection outline for the Move tool
      if (this.settings.tool === 'move') this.drawSelectionBox(ctx, scale, dpr);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.zoomLabel.textContent = Math.round(Math.hypot(this.view.a, this.view.b) * 100) + '%';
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
    const b = this.objBounds(this.selected);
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
    walk(o, (d) => {
      if (d.type !== 'drawing') return;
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
  private toolClick(tool: Tool, btn: HTMLElement) {
    if (this.settings.tool === tool) {
      if (tool === 'pen') this.penMenu(btn);
      if (tool === 'eraser') this.eraserMenu(btn);
    } else this.setTool(tool);
  }

  setTool(t: Tool) {
    this.settings.tool = t;
    this.saveSettings();
    this.refreshTools();
    this.requestRender();
  }

  private refreshTools() {
    const t = this.settings.tool;
    for (const [k, b] of Object.entries(this.toolBtns)) b.classList.toggle('active', k === t);
    this.toolBtns.pen.innerHTML = icons[this.settings.pen];
    this.colorBtn.style.setProperty('--c', this.settings.color);
    this.stage.style.cursor = t === 'move' ? 'move' : t === 'picker' ? 'copy' : 'crosshair';
  }

  private penMenu(anchor: HTMLElement) {
    const box = h('div', { class: 'pen-menu' });
    const draw = () => {
      const kind = this.settings.pen;
      const s = this.settings.pens[kind];
      box.replaceChildren(
        h('div', { class: 'pm-list' }, ...(Object.keys(PEN_INFO) as PenKind[]).map((k) =>
          h('button', {
            class: 'pm-item' + (k === kind ? ' active' : ''),
            onclick: () => { this.settings.pen = k; this.saveSettings(); this.refreshTools(); draw(); },
          }, h('span', { class: 'ic', html: icons[k] }), h('span', { class: 'pm-name' }, PEN_INFO[k].name), h('span', { class: 'pm-desc' }, PEN_INFO[k].desc)))),
        slider('Size', s.size, 1, 200, 1, (v) => { s.size = v; this.saveSettings(); }, (v) => v + ' px'),
        slider('Opacity', Math.round(s.opacity * 100), 1, 100, 1, (v) => { s.opacity = v / 100; this.saveSettings(); }, (v) => v + '%'),
        slider('Smoothing', Math.round(s.smoothing * 100), 0, 100, 1, (v) => { s.smoothing = v / 100; this.saveSettings(); }, (v) => v + '%'),
      );
    };
    draw();
    popover(anchor, box, 'right');
  }

  private eraserMenu(anchor: HTMLElement) {
    const s = this.settings.eraser;
    const box = h('div', { class: 'pen-menu' },
      h('div', { class: 'pm-title' }, 'Eraser'),
      slider('Size', s.size, 1, 300, 1, (v) => { s.size = v; this.saveSettings(); }, (v) => v + ' px'),
      slider('Strength', Math.round(s.opacity * 100), 1, 100, 1, (v) => { s.opacity = v / 100; this.saveSettings(); }, (v) => v + '%'),
      h('p', { class: 'pm-note' }, 'Erases the selected Drawing.'),
    );
    popover(anchor, box, 'right');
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
    s.addEventListener('pointerdown', (e) => this.onDown(e));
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
        this.requestRender();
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
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === ' ') { this.spaceDown = true; this.stage.style.cursor = 'grab'; e.preventDefault(); }
    else if (k === 'b') this.setTool('pen');
    else if (k === 'e') this.setTool('eraser');
    else if (k === 'i') this.setTool('picker');
    else if (k === 'v') this.setTool('move');
    else if (k === '0') this.fit();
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
    const s = this.settings.tool === 'eraser' ? this.settings.eraser : this.settings.pens[this.settings.pen];
    s.size = Math.max(1, Math.min(300, Math.round(s.size * (dir > 0 ? 1.2 : 1 / 1.2)) + (dir > 0 ? 1 : 0)));
    this.saveSettings();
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
    this.requestRender();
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
    // pen buttons: eraser end / eraser button = erase, barrel button = colour picker
    let tool = this.settings.tool;
    if (e.pointerType === 'pen' && (e.buttons & 32)) tool = 'eraser';
    else if (e.pointerType === 'pen' && (e.buttons & 2)) tool = 'picker';

    if (tool === 'picker') { this.pickColor(d.x, d.y); return; }
    if (tool === 'move') { this.startMove(e, d); return; }
    this.startStroke(e, tool === 'eraser', d);
  }

  private capture(id: number) {
    try { this.stage.setPointerCapture(id); } catch { /* pointer already gone */ }
  }

  private pressure(e: PointerEvent) {
    if (e.pointerType === 'mouse') return 1;
    return e.pressure > 0 ? e.pressure : 0.5;
  }

  private startStroke(e: PointerEvent, erase: boolean, d: DOMPoint) {
    const o = this.selected;
    if (o.type !== 'drawing') {
      toast(erase ? 'Select a Drawing to erase on' : 'Select a Drawing to draw on (or add one with +)');
      return;
    }
    if (!o.visible) { toast('This Drawing is hidden'); return; }
    const layer = this.layerFor(o);
    const before = new Map<string, TileCanvas | null>();
    const stroke = new Stroke(
      erase ? 'eraser' : this.settings.pen,
      erase ? { ...this.settings.eraser } : { ...this.settings.pens[this.settings.pen] },
      this.settings.color,
      { layer, beforeTouch: (key, existed) => { if (!before.has(key)) before.set(key, existed ? copyTile(layer.tiles.get(key)!) : null); } },
    );
    this.stroke = { objId: o.id, stroke, pointerId: e.pointerId, before };
    stroke.add(d.x - o.x, d.y - o.y, this.pressure(e));
    this.requestRender();
  }

  private onMove(e: PointerEvent) {
    if (e.pointerType === 'touch') { this.touchMove(e); return; }
    if (this.pan && e.pointerId === this.pan.pointerId) {
      const p = this.local(e);
      this.view = new DOMMatrix().translate(p.x - this.pan.x, p.y - this.pan.y).multiply(this.pan.view0);
      this.requestRender();
      return;
    }
    if (this.moveDrag && e.pointerId === this.moveDrag.pointerId) {
      const p = this.local(e);
      const d = this.toDoc(p.x, p.y);
      const dx = Math.round(d.x - this.moveDrag.start.x), dy = Math.round(d.y - this.moveDrag.start.y);
      if (Math.abs(dx) + Math.abs(dy) > 2) this.moveDrag.moved = true;
      for (const it of this.moveDrag.objs) { it.o.x = it.x + dx; it.o.y = it.y + dy; }
      this.requestRender();
      return;
    }
    if (this.stroke && e.pointerId === this.stroke.pointerId) {
      const o = findObj(this.root, this.stroke.objId)!;
      const evs = (e.getCoalescedEvents?.() || []).length ? e.getCoalescedEvents() : [e];
      for (const ev of evs) {
        const p = this.local(ev);
        const d = this.toDoc(p.x, p.y);
        this.stroke.stroke.add(d.x - o.x, d.y - o.y, this.pressure(ev));
      }
      this.requestRender();
    }
  }

  private onUp(e: PointerEvent, cancel = false) {
    if (e.pointerType === 'touch') { this.touchUp(e); return; }
    if (this.pan && e.pointerId === this.pan.pointerId) { this.pan = null; return; }
    if (this.moveDrag && e.pointerId === this.moveDrag.pointerId) { this.endMove(); return; }
    if (this.stroke && e.pointerId === this.stroke.pointerId) this.endStroke(cancel);
  }

  private endStroke(cancel: boolean) {
    const st = this.stroke!;
    this.stroke = null;
    const o = findObj(this.root, st.objId);
    const layer = this.layers.get(st.objId)!;
    if (cancel || !o) {
      for (const [k, t] of st.before) { if (t) layer.tiles.set(k, copyTile(t)); else layer.tiles.delete(k); }
      this.requestRender();
      return;
    }
    st.stroke.finish();
    st.stroke.commit();
    const after = new Map<string, TileCanvas | null>();
    for (const k of st.before.keys()) { const t = layer.tiles.get(k); after.set(k, t ? copyTile(t) : null); }
    const id = st.objId;
    const apply = (m: Map<string, TileCanvas | null>) => {
      const l = this.layers.get(id)!;
      for (const [k, t] of m) {
        if (t) l.tiles.set(k, copyTile(t)); else l.tiles.delete(k);
        this.dirtyTiles.add(id + '|' + k);
      }
      this.markDirty();
      this.scheduleThumb(id);
      this.requestRender();
    };
    for (const k of st.before.keys()) this.dirtyTiles.add(id + '|' + k);
    this.history.push({ label: st.stroke.erase ? 'Erase' : 'Stroke', undo: () => apply(st.before), redo: () => apply(after) });
    this.markDirty();
    this.scheduleThumb(id);
    this.requestRender();
  }

  private pickColor(x: number, y: number) {
    const c = sampleColor(this.root, this.envNoStroke(), x, y);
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
    const hit = this.hitTest(d.x, d.y);
    if (hit && hit.id !== this.selectedId && !this.isInside(hit, this.selected)) {
      this.selectedId = hit.id;
      this.renderPanel();
    }
    const o = this.selected;
    const objs: { o: Obj; x: number; y: number }[] = [];
    walk(o, (c) => { if (c.type === 'drawing') objs.push({ o: c, x: c.x, y: c.y }); });
    if (!objs.length) { this.requestRender(); return; }
    this.moveDrag = { pointerId: e.pointerId, start: d, objs, moved: false };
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
    const before = md.objs.map((it) => ({ id: it.o.id, x: it.x, y: it.y }));
    const after = md.objs.map((it) => ({ id: it.o.id, x: it.o.x, y: it.o.y }));
    const apply = (list: { id: string; x: number; y: number }[]) => {
      for (const it of list) { const o = findObj(this.root, it.id); if (o) { o.x = it.x; o.y = it.y; } }
      this.markDirty();
      this.requestRender();
    };
    this.history.push({ label: 'Move', undo: () => apply(before), redo: () => apply(after) });
    this.markDirty();
  }

  /** Topmost visible Drawing with paint at a document point. */
  hitTest(x: number, y: number): Obj | null {
    const order: Obj[] = [];
    walk(this.root, (o) => { if (o.type === 'drawing' && o.visible) order.push(o); });
    for (let i = order.length - 1; i >= 0; i--) {
      const o = order[i];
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
    if (this.stroke || this.moveDrag) return; // pen is active: ignore the palm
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
    this.requestRender();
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
    const l = this.history.undo();
    if (l) toast('Undo: ' + l); else if (fromGesture) toast('Nothing to undo');
  }

  redo(fromGesture = false) {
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
  }

  private row(o: Obj, depth: number, selected: boolean, hiddenByParent: boolean): HTMLElement {
    const typeIcon = o.type === 'canvas' ? icons.canvas : o.type === 'drawing' ? icons.drawing : o.type === 'color' ? icons.color : icons.group;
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
    if (o.reference) tags.push(h('span', { class: 'row-tag ref', html: icons.ref, title: 'Reference: not exported' }));
    if (this.solo && this.solo.has(o.id) && [...this.solo][this.solo.size - 1] === o.id) tags.push(h('span', { class: 'row-tag solo' }, 'Solo'));
    const name = h('span', { class: 'row-name' }, o.name);
    const row = h('div', {
      class: 'obj-row' + (selected ? ' selected' : '') + (!o.visible || hiddenByParent ? ' hidden' : ''),
      style: { paddingLeft: 4 + depth * 14 + 'px' },
      onclick: () => {
        if (this.selectedId === o.id) { this.renameObj(o); return; }
        this.selectedId = o.id;
        if (this.objectViewId && o.type !== 'canvas') { this.setObjectView(o.id); return; }
        this.renderPanel(); this.requestRender();
      },
    }, eye, caret, h('span', { class: 'row-type', html: typeIcon }), name, ...tags, preview);
    return row;
  }

  private previewEl(o: Obj): HTMLElement {
    if (o.type === 'color') return h('span', { class: 'row-prev swatch', style: { background: o.color } });
    if (o.type === 'drawing') {
      const url = this.thumbs.get(o.id);
      if (!url && !this.layers.get(o.id)?.isEmpty()) this.scheduleThumb(o.id);
      return h('span', { class: 'row-prev', style: url ? { backgroundImage: `url(${url})` } : {} });
    }
    return h('span', { class: 'row-prev none' });
  }

  private pendingThumbs = new Set<string>();
  private scheduleThumb(id: string) {
    this.pendingThumbs.add(id);
    clearTimeout(this.thumbTimer);
    this.thumbTimer = window.setTimeout(async () => {
      const ids = [...this.pendingThumbs];
      this.pendingThumbs.clear();
      for (const i of ids) {
        const l = this.layers.get(i);
        const old = this.thumbs.get(i);
        if (old) URL.revokeObjectURL(old);
        this.thumbs.delete(i);
        const b = l?.bounds();
        if (!l || !b) continue;
        const W = 72, H = 48;
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext('2d')!;
        const s = Math.min(W / (b.x1 - b.x0), H / (b.y1 - b.y0));
        ctx.translate((W - (b.x1 - b.x0) * s) / 2, (H - (b.y1 - b.y0) * s) / 2);
        ctx.scale(s, s);
        ctx.translate(-b.x0, -b.y0);
        for (const [k, t] of l.tiles) { const [tx, ty] = parseKey(k); ctx.drawImage(t, tx * TILE, ty * TILE); }
        const blob = await c.convertToBlob();
        this.thumbs.set(i, URL.createObjectURL(blob));
      }
      this.renderPanel();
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
    if (n) this.change('Rename', () => { o.name = n; });
  }

  private nextName(base: string) {
    const names = new Set(this.allObjs().map((o) => o.name));
    let i = 1;
    while (names.has(`${base} ${i}`)) i++;
    return `${base} ${i}`;
  }

  private addMenu(anchor: HTMLElement) {
    const sel = this.selected;
    const make = (type: 'drawing' | 'color' | 'group', inside: boolean) => () => {
      const name = type === 'drawing' ? this.nextName('Drawing') : type === 'color' ? this.nextName('Color') : this.nextName('Group');
      const o = makeObj(type, name, type === 'color' ? { color: this.settings.color } : {});
      this.change('Add ' + type, () => {
        const s = this.selected;
        if (inside || s.type === 'canvas' || s.type === 'group') {
          // add as the last child (drawn on top inside it)
          s.children.push(o);
          s.collapsed = false;
        } else {
          const p = findParent(this.root, s.id) ?? this.root;
          p.children.splice(p.children.indexOf(s) + 1, 0, o);
        }
        this.selectedId = o.id;
      });
    };
    let close = () => {};
    const items = [
      { label: 'Drawing', icon: icons.drawing, onclick: make('drawing', false) },
      { label: 'Color', icon: icons.color, onclick: make('color', false) },
      { label: 'Group', icon: icons.group, onclick: make('group', false) },
    ];
    const box = h('div', {}, h('div', { class: 'menu-head' }, sel.type === 'canvas' || sel.type === 'group' ? `Add to “${sel.name}”` : 'Add above the selected object'), menuList(items, () => close()));
    if ((sel.type === 'drawing' || sel.type === 'color')) {
      box.append(
        h('div', { class: 'menu-head' }, `Inside “${sel.name}” (clipped to it)`),
        menuList([
          { label: 'Drawing', icon: icons.drawing, onclick: make('drawing', true) },
          { label: 'Color', icon: icons.color, onclick: make('color', true) },
        ], () => close()),
      );
    }
    close = popover(anchor, box, 'left');
  }

  private duplicateSelected() {
    const s = this.selected;
    if (s.type === 'canvas') { toast('The Canvas can’t be duplicated'); return; }
    const copy = cloneObj(s, true);
    copy.name = s.name + ' copy';
    copy.isBackground = false;
    // copy pixels of all drawings in the subtree
    const srcs: Obj[] = [], dsts: Obj[] = [];
    walk(s, (o) => srcs.push(o)); walk(copy, (o) => dsts.push(o));
    srcs.forEach((o, i) => {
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
    const o = this.selected;
    const box = this.paramBox;
    box.replaceChildren();
    const head = h('div', { class: 'param-head' },
      h('span', { class: 'ph-type', html: o.type === 'canvas' ? icons.canvas : o.type === 'drawing' ? icons.drawing : o.type === 'color' ? icons.color : icons.group }),
      h('span', { class: 'ph-name' }, o.name),
      h('span', { class: 'ph-kind' }, o.type === 'canvas' ? 'Canvas' : o.type[0].toUpperCase() + o.type.slice(1)));
    box.append(head);

    if (o.type === 'canvas') {
      box.append(
        h('div', { class: 'param-line' }, h('span', {}, 'Size'), h('span', { class: 'pv' }, `${this.meta.width} × ${this.meta.height} px`)),
        slider('Working area', Math.round(this.margin * 100), 0, 100, 5, (v) => { this.margin = v / 100; this.requestRender(); }, (v) => v + '% each side', () => this.markDirty()),
      );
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

    box.append(slider('Opacity', Math.round(o.opacity * 100), 0, 100, 1,
      (v) => { o.opacity = v / 100; this.requestRender(); }, (v) => v + '%',
      (v, v0) => { o.opacity = v0 / 100; this.change('Opacity', () => { o.opacity = v / 100; }); }));

    const blend = h('select', { class: 'param-select' }, ...Object.entries(BLEND_NAMES).map(([k, n]) => h('option', { value: k, selected: k === o.blend }, n)));
    blend.addEventListener('change', () => this.change('Blend mode', () => { o.blend = blend.value as Blend; }));
    box.append(h('div', { class: 'param-line' }, h('span', {}, 'Blend'), blend));

    box.append(
      toggle('Visible', o.visible, (v) => this.change(v ? 'Show' : 'Hide', () => { o.visible = v; })),
      toggle('Reference (not exported)', o.reference, (v) => this.change('Reference', () => { o.reference = v; })),
      toggle('Cannot be hidden by parent', o.ignoreParentHide, (v) => this.change('Cannot be hidden by parent', () => { o.ignoreParentHide = v; })),
    );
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

  private async renameDoc() {
    const n = await prompt('Rename document', this.meta.name, 'Rename');
    if (!n) return;
    this.meta.name = n;
    (this.el.querySelector('.doc-title') as HTMLElement).textContent = n;
    this.markDirty();
  }

  // ---------- saving ----------
  async save(): Promise<void> {
    if (this.saving) { await this.saving; if (!this.docDirty) return; }
    if (!this.docDirty) return;
    clearTimeout(this.saveTimer);
    this.docDirty = false;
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
  private async collectGarbage() {
    const live = new Set<string>();
    walk(this.root, (o) => live.add(o.id));
    const ids = await store.tileIds(this.meta.id);
    const del = ids.filter((id) => !live.has(id.split('/')[1]));
    if (del.length) await store.saveDoc(this.meta, { id: this.meta.id, root: cloneObj(this.root), workMargin: this.margin }, [], del);
  }

  async exit() {
    await this.save();
    await this.collectGarbage().catch(() => {});
    this.destroy();
    this.onExit();
  }

  destroy() {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('visibilitychange', this.onVis);
    this.resizeObs?.disconnect();
    for (const u of this.thumbs.values()) URL.revokeObjectURL(u);
    this.el.remove();
  }
}

// ---------- small controls ----------
function slider(label: string, value: number, min: number, max: number, step: number,
  onInput: (v: number) => void, fmt: (v: number) => string, onCommit?: (v: number, start: number) => void): HTMLElement {
  const val = h('span', { class: 'pv' }, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value, class: 'range' });
  let start = value;
  input.addEventListener('pointerdown', () => { start = +input.value; });
  input.addEventListener('focus', () => { start = +input.value; });
  input.addEventListener('input', () => { val.textContent = fmt(+input.value); onInput(+input.value); });
  input.addEventListener('change', () => { onCommit?.(+input.value, start); start = +input.value; });
  return h('div', { class: 'param-slider' }, h('div', { class: 'ps-top' }, h('span', {}, label), val), input);
}

function toggle(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const sw = h('button', { class: 'switch' + (value ? ' on' : ''), role: 'switch', 'aria-checked': String(value) });
  sw.addEventListener('click', () => onChange(!value));
  return h('div', { class: 'param-line toggle' }, h('span', {}, label), sw);
}

export { icon };
