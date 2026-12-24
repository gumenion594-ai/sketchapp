// The Frames box of an Animation: it sits in the top-right corner, above the object panel.
// A strip of frame thumbnails (tap to jump, hold and drag to reorder), play, onion skin,
// New frame and New scene, and a scene picker.

import type { Editor } from './editor';
import { h, popover, menuList, toast } from './dom';
import { icons, typeSymbols } from './icons';
import { slider, toggle } from './controls';
import { colorMenu } from './colorMenu';
import { sceneOf, keyframesOf } from '../model/anim';

export class FrameBox {
  el: HTMLElement;
  private strip: HTMLElement;
  private counter: HTMLElement;
  private playBtn: HTMLElement;
  private onionBtn: HTMLElement;
  private fpsBtn: HTMLElement;
  private sceneSel: HTMLSelectElement;
  private thumbs = new Map<string, HTMLCanvasElement>();
  private stale = new Set<string>();
  private timer = 0;
  private drag: { from: number; pointerId: number; started: boolean; hold: number; x: number; to: number } | null = null;

  constructor(private ed: Editor, onClose: () => void) {
    this.sceneSel = h('select', { class: 'param-select fb-scene', title: 'Show all scenes or one' }) as HTMLSelectElement;
    this.sceneSel.addEventListener('change', () => {
      this.ed.sceneFilter = this.sceneSel.value || null;
      const vis = this.ed.visibleFrames();
      if (!vis.includes(this.ed.cur)) this.ed.goFrame(vis[0]);
      this.refresh();
      this.ed.requestRender();
    });
    this.strip = h('div', { class: 'fb-strip' });
    this.strip.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.counter = h('span', { class: 'fb-count' });
    this.playBtn = h('button', { class: 'fb-btn play', title: 'Play / pause (Enter)', onclick: () => (this.ed.playing ? this.ed.stopPlay() : this.ed.play()) });
    this.onionBtn = h('button', { class: 'fb-btn', title: 'Onion skin · hold for settings', html: icons.onion, onclick: () => {
      this.ed.onion.on = !this.ed.onion.on; this.ed.markDirty(); this.ed.requestRender(); this.refresh();
    } });
    this.onionBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); this.onionMenu(); });
    let hold = 0;
    this.onionBtn.addEventListener('pointerdown', () => { hold = window.setTimeout(() => { hold = -1; this.onionMenu(); }, 450); });
    this.onionBtn.addEventListener('pointerup', (e) => { if (hold === -1) { e.stopPropagation(); e.preventDefault(); } clearTimeout(hold); });
    this.onionBtn.addEventListener('click', (e) => { if (hold === -1) { hold = 0; e.stopImmediatePropagation(); } }, true);
    const onionMore = h('button', { class: 'fb-btn tiny', title: 'Onion skin settings', html: icons.chevronDown, onclick: () => this.onionMenu() });
    this.fpsBtn = h('button', { class: 'fb-chip', title: 'Frames per second', onclick: () => this.fpsMenu() });
    if (ed.book) {
      // Books: pages, no playback, frames per second, onion skin, scenes or sound
      this.el = h('div', { class: 'framebox book' },
        h('div', { class: 'fb-head' },
          h('span', { class: 'fb-title', html: icons.pages }), h('span', { class: 'fb-name' }, 'Pages'), h('span', { class: 'fb-sp' }),
          h('button', { class: 'fb-btn tiny', title: 'Close the Pages box', html: icons.close, onclick: onClose })),
        this.strip,
        h('div', { class: 'fb-controls' },
          h('button', { class: 'fb-btn', title: 'Previous page (←)', html: icons.prevFrame, onclick: () => this.step(-1) }),
          this.counter,
          h('button', { class: 'fb-btn', title: 'Next page (→)', html: icons.nextFrame, onclick: () => this.step(1) }),
          h('span', { class: 'fb-sp' }),
          h('button', { class: 'btn small', title: 'Adds a blank page after this one', onclick: () => this.ed.addPage() }, h('span', { class: 'ic', html: icons.newPage }), 'Add page'),
          h('button', { class: 'fb-btn danger', title: 'Delete this page', html: icons.trash, onclick: () => this.ed.deleteFrame() })),
      );
      this.refresh();
      return;
    }
    this.el = h('div', { class: 'framebox' },
      h('div', { class: 'fb-head' },
        h('span', { class: 'fb-title', html: icons.frames }), h('span', { class: 'fb-name' }, 'Frames'), this.sceneSel,
        h('button', { class: 'fb-btn tiny', title: 'Close the Frames box', html: icons.close, onclick: onClose })),
      this.strip,
      h('div', { class: 'fb-controls' },
        h('button', { class: 'fb-btn', title: 'Previous frame (←)', html: icons.prevFrame, onclick: () => this.step(-1) }),
        this.playBtn,
        h('button', { class: 'fb-btn', title: 'Next frame (→)', html: icons.nextFrame, onclick: () => this.step(1) }),
        this.counter, this.fpsBtn, h('span', { class: 'fb-sp' }), this.onionBtn, onionMore),
      h('div', { class: 'fb-actions' },
        h('button', { class: 'btn small', title: 'Adds a copy of the last frame at the end', onclick: () => this.ed.addFrame() }, h('span', { class: 'ic', html: icons.newFrame }), 'New frame'),
        h('button', { class: 'btn small', title: 'Starts a new scene with a fresh frame', onclick: () => this.ed.addScene() }, h('span', { class: 'ic', html: icons.newScene }), 'New scene'),
        h('button', { class: 'fb-btn', title: 'Copy previous frame: replace this frame with everything on the frame before it', html: icons.duplicate, onclick: () => this.ed.copyPrevFrame() }),
        h('button', { class: 'fb-btn', title: 'Sound editor', html: typeSymbols.sound, onclick: () => this.ed.openSoundEditor() }),
        h('button', { class: 'fb-btn danger', title: 'Delete this frame', html: icons.trash, onclick: () => this.ed.deleteFrame() })),
    );
    this.refresh();
  }

  step(d: number) {
    if (this.ed.playing) this.ed.stopPlay();
    const vis = this.ed.visibleFrames();
    const p = vis.indexOf(this.ed.cur);
    const n = vis[Math.max(0, Math.min(vis.length - 1, (p < 0 ? 0 : p) + d))];
    this.ed.goFrame(n);
  }

  /** Thumbnails of these frames need redrawing. */
  invalidate(ids: string[]) {
    for (const id of ids) this.stale.add(id);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.drawThumbs(), 450);
  }

  private thumbSize() {
    const W = this.ed.meta.width, H = this.ed.meta.height;
    if (this.ed.book) return W >= H ? { w: 72, h: Math.max(18, Math.round(72 * H / W)) } : { w: Math.max(18, Math.round(72 * W / H)), h: 72 };
    return W >= H ? { w: 64, h: Math.max(16, Math.round(64 * H / W)) } : { w: Math.max(16, Math.round(64 * W / H)), h: 64 };
  }

  private drawThumbs() {
    const { w, h: hh } = this.thumbSize();
    const ids = [...this.stale];
    let k = 0;
    const next = () => {
      // a few per tick so a long animation doesn't freeze the screen
      for (let n = 0; n < 6 && k < ids.length; k++) {
        const id = ids[k];
        const i = this.ed.frames.findIndex((f) => f.id === id);
        const c = this.thumbs.get(id);
        this.stale.delete(id);
        if (i < 0 || !c) continue;
        c.width = w * 2; c.height = hh * 2;
        this.ed.drawFrameThumb(i, c.getContext('2d')!, w * 2, hh * 2);
        n++;
      }
      if (k < ids.length) setTimeout(next, 0);
    };
    next();
  }

  refresh() {
    const ed = this.ed;
    // scene picker
    const scenes: { id: string; name: string }[] = [];
    for (const f of ed.frames) { const sc = sceneOf(f.root); if (sc && !scenes.some((x) => x.id === sc.id)) scenes.push({ id: sc.id, name: sc.name }); }
    if (ed.sceneFilter && !scenes.some((s) => s.id === ed.sceneFilter)) ed.sceneFilter = null;
    this.sceneSel.replaceChildren(h('option', { value: '' }, 'All scenes'), ...scenes.map((s) => h('option', { value: s.id, selected: s.id === ed.sceneFilter }, s.name)));
    // strip
    const shown = ed.shownFrame();
    const vis = ed.visibleFrames();
    const keys = new Set(ed.anim && ed.selected.type !== 'canvas' ? keyframesOf(ed.frames, ed.selectedId) : []);
    const { w, h: hh } = this.thumbSize();
    let prevScene = '';
    const items = vis.map((i) => {
      const f = ed.frames[i];
      let c = this.thumbs.get(f.id);
      if (!c) { c = h('canvas', { class: 'fr-img' }) as HTMLCanvasElement; this.thumbs.set(f.id, c); this.stale.add(f.id); }
      c.style.width = w + 'px'; c.style.height = hh + 'px';
      const sc = sceneOf(i === ed.cur ? ed.root : f.root);
      const start = sc && sc.id !== prevScene;
      prevScene = sc?.id ?? '';
      const el = h('div', { class: 'fr' + (i === shown ? ' current' : '') + (start ? ' scene-start' : ''), 'data-i': String(i) },
        h('div', { class: 'fr-scene' }, start ? sc!.name : ''),
        c,
        h('div', { class: 'fr-foot' }, h('span', { class: 'fr-num' }, f.name ? `${i + 1} ${f.name}` : String(i + 1)), keys.has(i) ? h('span', { class: 'fr-key', title: 'Keyframe of the selected object' }) : null));
      el.addEventListener('pointerdown', (e) => this.downFrame(e, i, el));
      return el;
    });
    for (const id of [...this.thumbs.keys()]) if (!ed.frames.some((f) => f.id === id)) this.thumbs.delete(id);
    this.strip.replaceChildren(...items);
    const cur = this.strip.querySelector('.fr.current') as HTMLElement | null;
    if (cur) {
      const l = cur.offsetLeft, r = l + cur.offsetWidth;
      if (l < this.strip.scrollLeft || r > this.strip.scrollLeft + this.strip.clientWidth) this.strip.scrollLeft = l - this.strip.clientWidth / 2 + cur.offsetWidth / 2;
    }
    this.counter.textContent = `${shown + 1} / ${ed.frames.length}`;
    this.playBtn.innerHTML = ed.playing ? icons.pause : icons.play;
    this.playBtn.classList.toggle('active', !!ed.playing);
    this.onionBtn.classList.toggle('active', ed.onion.on);
    this.fpsBtn.textContent = ed.fps + ' fps';
    if (this.stale.size) { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.drawThumbs(), 60); }
  }

  /** Tapping the current frame again opens what can be done with it. */
  private frameMenu(el: HTMLElement) {
    const ed = this.ed, what = ed.book ? 'page' : 'frame';
    let close = () => {};
    close = popover(el, menuList([
      { label: `Duplicate ${what}`, icon: icons.duplicate, onclick: () => ed.duplicateFrame() },
      { label: 'Rename…', icon: icons.edit, onclick: () => void ed.renameFrame() },
      ...(ed.book ? [] : [{ label: 'Copy previous frame here', icon: icons.duplicate, onclick: () => ed.copyPrevFrame() }]),
      { label: `Delete ${what}`, icon: icons.trash, danger: true, onclick: () => ed.deleteFrame() },
    ], () => close()));
  }

  // tap = jump; hold then drag = move the frame
  private downFrame(e: PointerEvent, i: number, el: HTMLElement) {
    if (this.drag) return;
    const d = { from: i, pointerId: e.pointerId, started: false, hold: 0, x: e.clientX, to: i };
    this.drag = d;
    d.hold = window.setTimeout(() => {
      d.started = true;
      el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch { /* gone */ }
      navigator.vibrate?.(15);
    }, 380);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointerId) return;
      if (!d.started) { if (Math.abs(ev.clientX - d.x) > 8) { clearTimeout(d.hold); cleanup(); } return; }
      ev.preventDefault();
      const items = [...this.strip.querySelectorAll('.fr')] as HTMLElement[];
      items.forEach((it) => it.classList.remove('drop-left', 'drop-right'));
      let to = d.from;
      for (const it of items) {
        const r = it.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right) {
          const j = +it.dataset.i!;
          const right = ev.clientX > r.left + r.width / 2;
          it.classList.add(right ? 'drop-right' : 'drop-left');
          to = right ? j + 1 : j;
        }
      }
      const sr = this.strip.getBoundingClientRect();
      if (ev.clientX < sr.left + 24) this.strip.scrollLeft -= 10;
      if (ev.clientX > sr.right - 24) this.strip.scrollLeft += 10;
      d.to = to;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointerId) return;
      clearTimeout(d.hold);
      const started = d.started;
      cleanup();
      if (!started) { if (this.ed.playing) { this.ed.stopPlay(); this.ed.goFrame(i); } else if (i === this.ed.cur) this.frameMenu(el); else this.ed.goFrame(i); return; }
      let to = d.to;
      if (to > d.from) to--;
      if (to !== d.from) this.ed.moveFrame(d.from, to); else this.refresh();
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.strip.querySelectorAll('.fr').forEach((it) => it.classList.remove('drop-left', 'drop-right', 'dragging'));
      this.drag = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  private fpsMenu() {
    const box = h('div', { class: 'menu-pad' },
      slider('Frames per second', this.ed.fps, 1, 60, 1, (v) => { this.ed.setFps(v); this.fpsBtn.textContent = v + ' fps'; }, (v) => v + ' fps'),
      h('div', { class: 'fps-presets' }, ...[6, 8, 12, 15, 24, 30].map((v) => h('button', { class: 'btn small', onclick: () => { this.ed.setFps(v); this.refresh(); closeIt(); } }, String(v)))));
    const closeIt = popover(this.fpsBtn, box, 'left');
  }

  private onionMenu() {
    const o = this.ed.onion;
    const changed = () => { this.ed.markDirty(); this.ed.requestRender(); this.refresh(); };
    const colorBtn = (key: 'colorBefore' | 'colorAfter') => {
      const b = h('button', { class: 'param-color', style: { background: o[key] } });
      b.addEventListener('click', () => popover(b, colorMenu(o[key], (c) => { o[key] = c; b.style.background = c; changed(); }, () => {}), 'left'));
      return b;
    };
    const box = h('div', { class: 'menu-pad onion-menu' },
      h('div', { class: 'menu-head' }, 'Onion skin'),
      toggle('On', o.on, (v) => { o.on = v; changed(); }),
      slider('Frames before', o.before, 0, 5, 1, (v) => { o.before = v; changed(); }, String),
      slider('Frames after', o.after, 0, 5, 1, (v) => { o.after = v; changed(); }, String),
      slider('Opacity', Math.round(o.opacity * 100), 5, 100, 1, (v) => { o.opacity = v / 100; changed(); }, (v) => v + '%'),
      h('div', { class: 'param-line' }, h('span', {}, 'Earlier frames'), colorBtn('colorBefore')),
      h('div', { class: 'param-line' }, h('span', {}, 'Later frames'), colorBtn('colorAfter')),
      toggle('Outlines only', o.outline, (v) => { o.outline = v; changed(); }),
      toggle('Selected object only', o.selectedOnly, (v) => { o.selectedOnly = v; changed(); }),
      h('p', { class: 'pm-note' }, 'Only what changed from this frame is shown. Never in playback or exports.'),
    );
    popover(this.onionBtn, box, 'left');
    void toast;
  }
}
