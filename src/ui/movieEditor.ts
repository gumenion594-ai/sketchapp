// The Movie editor: a list of Animations played one after another, like scenes in a film.
// It holds no drawings, only links to Animation documents, so fixing a frame in an Animation fixes
// it in every Movie. Player on top, the scenes and extra audio along the bottom, settings on the right.

import { inTrash, folderPath, DocMeta, DocData, MovieClip, MovieAudio, MovieData, uid, newCanvasTree } from '../model/types';
import { loadAnimation, LoadedAnim, composeAnimFrame } from '../engine/animFrames';
import { layoutMovie, drawMovieFrame, scheduleMovie, renderMovieMix, MOVIE_TRANSITIONS, Placed } from '../engine/movie';
import { AudioBank, audioContext } from '../engine/audio';
import { Renderer } from '../engine/render';
import { History } from '../engine/history';
import { store, TileRecord } from '../store/db';
import { h, toast, dialog, prompt } from './dom';
import { icons, typeSymbols } from './icons';
import { slider, toggle } from './controls';

type Sel = { kind: 'clip'; id: string } | { kind: 'audio'; id: string } | null;

export class MovieEditor {
  el!: HTMLElement;
  private movie: MovieData;
  private fps: number;
  private anims = new Map<string, LoadedAnim | null>();
  private bank = new AudioBank();
  private savedAudio = new Set<string>();
  private placed: Placed[] = [];
  private total = 0; // movie frames
  private seconds = 0;
  private cur = 0;
  private sel: Sel = null;
  private renderer = new Renderer();
  private scratchC: OffscreenCanvas | null = null;
  private history: History;
  private playing: { raf: number; t0: number; f0: number; nodes: AudioScheduledSourceNode[] } | null = null;
  private dirty = false;
  private saveTimer = 0;
  private stage!: HTMLCanvasElement;
  private strip!: HTMLElement;
  private audioLane!: HTMLElement;
  private side!: HTMLElement;
  private timeEl!: HTMLElement;
  private scrub!: HTMLInputElement;
  private playBtn!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private resizeObs: ResizeObserver | null = null;
  private thumbCache = new Map<string, HTMLCanvasElement>();

  constructor(public meta: DocMeta, data: DocData, private onExit: () => void, private openDoc: (id: string) => void) {
    this.movie = data.movie ?? { clips: [], audio: [], ownSounds: true };
    this.fps = data.fps ?? 24;
    this.history = new History(100, () => this.updateUndo());
  }

  async load(tiles: TileRecord[]) {
    for (const r of tiles) if (r.key.startsWith('audio:')) {
      const aid = r.key.slice(6);
      this.savedAudio.add(aid);
      try { await this.bank.add(aid, r.blob); } catch { /* unreadable */ }
    }
    await this.loadAnims();
  }

  /** Loads every linked Animation as it is now. */
  private async loadAnims() {
    const ids = [...new Set(this.movie.clips.map((c) => c.doc))].filter((id) => !this.anims.has(id));
    await Promise.all(ids.map(async (id) => {
      const a = await loadAnimation(id).catch(() => null);
      this.anims.set(id, a && !a.meta.trashed ? a : a);
    }));
    this.relayout();
  }

  private relayout() {
    // keep clip ranges inside their Animations (an Animation may have lost frames since)
    for (const c of this.movie.clips) {
      const a = this.anims.get(c.doc);
      if (!a) continue;
      const last = a.frames.length - 1;
      c.start = Math.max(0, Math.min(last, c.start));
      c.end = Math.max(c.start, Math.min(last, c.end));
    }
    const l = layoutMovie(this.movie.clips, this.anims, this.fps);
    this.placed = l.placed; this.total = l.frames; this.seconds = l.seconds;
    this.cur = Math.max(0, Math.min(Math.max(0, this.total - 1), this.cur));
  }

  // ---------- screen ----------
  mount(parent: HTMLElement) {
    const back = h('button', { class: 'tb-btn', title: 'Library', html: icons.back, onclick: () => this.exit() });
    const title = h('button', { class: 'doc-title', onclick: () => this.rename() },
      h('span', { class: 'dt-name' }, this.meta.name), h('span', { class: 'dt-sub mv-sub' }));
    this.undoBtn = h('button', { class: 'tb-btn', title: 'Undo (Ctrl+Z)', html: icons.undo, onclick: () => this.history.undo() }) as HTMLButtonElement;
    this.redoBtn = h('button', { class: 'tb-btn', title: 'Redo (Ctrl+Y)', html: icons.redo, onclick: () => this.history.redo() }) as HTMLButtonElement;
    const full = h('button', { class: 'tb-btn', title: 'Play full screen', html: icons.exportView, onclick: () => this.fullScreen(true) });
    const top = h('div', { class: 'topbar' },
      h('div', { class: 'tb-left' }, back, title),
      h('div', { class: 'tb-center' }, this.undoBtn, this.redoBtn),
      h('div', { class: 'tb-right' }, full, h('button', { class: 'tb-text', onclick: () => this.exportDialog() }, 'Export')));
    this.stage = h('canvas', { class: 'mv-stage' }) as HTMLCanvasElement;
    this.playBtn = h('button', { class: 'fb-btn play', title: 'Play / pause (Enter)', onclick: () => (this.playing ? this.stop() : this.play()) });
    this.scrub = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', class: 'mv-scrub' }) as HTMLInputElement;
    this.scrub.addEventListener('input', () => { if (this.playing) this.stop(); this.cur = +this.scrub.value; this.drawStage(); this.updateTime(); });
    this.timeEl = h('span', { class: 'se-time' });
    const exitFull = h('button', { class: 'btn small mv-exitfull', onclick: () => this.fullScreen(false) }, 'Leave full screen');
    const player = h('div', { class: 'mv-player' },
      h('div', { class: 'mv-stagewrap' }, this.stage, exitFull),
      h('div', { class: 'mv-controls' },
        h('button', { class: 'fb-btn', title: 'Previous frame (←)', html: icons.prevFrame, onclick: () => this.step(-1) }),
        this.playBtn,
        h('button', { class: 'fb-btn', title: 'Next frame (→)', html: icons.nextFrame, onclick: () => this.step(1) }),
        this.scrub, this.timeEl));
    this.strip = h('div', { class: 'mv-strip' });
    this.audioLane = h('div', { class: 'mv-audio' });
    const timeline = h('div', { class: 'mv-timeline' },
      h('div', { class: 'mv-row-head' }, h('span', { class: 'fb-title', html: icons.animation }), h('b', {}, 'Scenes'),
        h('span', { class: 'pm-note' }, 'Hold and drag to reorder'), h('span', { class: 'fb-sp' }),
        h('button', { class: 'btn small', onclick: () => this.addAnimations() }, h('span', { class: 'ic', html: icons.plus }), 'Add animation')),
      this.strip,
      h('div', { class: 'mv-row-head' }, h('span', { class: 'fb-title', html: typeSymbols.sound }), h('b', {}, 'Extra audio'), h('span', { class: 'fb-sp' }),
        h('button', { class: 'btn small', onclick: () => this.importAudio() }, h('span', { class: 'ic', html: icons.plus }), 'Add audio')),
      this.audioLane);
    this.side = h('div', { class: 'panel mv-side' });
    this.el = h('div', { class: 'editor movie' }, top, h('div', { class: 'editor-body mv-body' }, h('div', { class: 'mv-main' }, player, timeline), this.side));
    parent.append(this.el);
    this.resizeObs = new ResizeObserver(() => this.drawStage());
    this.resizeObs.observe(this.stage.parentElement!);
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVis);
    this.refresh();
  }

  private onVis = () => { if (document.visibilityState === 'hidden') void this.save(); };

  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || document.querySelector('.dialog-back')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) this.history.redo(); else this.history.undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.history.redo(); }
    else if (k === 'enter') { e.preventDefault(); if (this.playing) this.stop(); else this.play(); }
    else if (k === 'arrowleft') this.step(-1);
    else if (k === 'arrowright') this.step(1);
    else if (k === 'escape' && this.el.classList.contains('full')) this.fullScreen(false);
  };

  private fullScreen(on: boolean) {
    this.el.classList.toggle('full', on);
    if (on && !this.playing) this.play();
    requestAnimationFrame(() => this.drawStage());
  }

  private updateUndo() {
    if (!this.undoBtn) return;
    this.undoBtn.disabled = !this.history.canUndo;
    this.redoBtn.disabled = !this.history.canRedo;
  }

  /** Every change: one undo step that restores the whole Movie. */
  private change(label: string, fn: () => void) {
    const before = JSON.stringify(this.movie), fps0 = this.fps, w0 = this.meta.width, h0 = this.meta.height;
    fn();
    const after = JSON.stringify(this.movie), fps1 = this.fps, w1 = this.meta.width, h1 = this.meta.height;
    if (before === after && fps0 === fps1 && w0 === w1 && h0 === h1) return;
    const apply = (s: string, fps: number, w: number, hh: number) => { this.movie = JSON.parse(s); this.fps = fps; this.meta.width = w; this.meta.height = hh; void this.loadAnims().then(() => this.changed()); };
    this.history.push({ label, undo: () => apply(before, fps0, w0, h0), redo: () => apply(after, fps1, w1, h1) });
    void this.loadAnims().then(() => this.changed());
  }

  private changed() {
    this.relayout();
    this.dirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), 1500);
    this.refresh();
  }

  refresh() {
    (this.el.querySelector('.mv-sub') as HTMLElement).textContent = `Movie · ${this.meta.width} × ${this.meta.height} px · ${this.fps} fps`;
    this.scrub.max = String(Math.max(0, this.total - 1));
    this.scrub.value = String(this.cur);
    this.renderStrip();
    this.renderAudio();
    this.renderSide();
    this.drawStage();
    this.updateTime();
  }

  private updateTime() {
    const t = this.cur / this.fps;
    const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
    this.timeEl.textContent = `${fmt(t)} / ${fmt(this.seconds)}`;
    this.playBtn.innerHTML = this.playing ? icons.pause : icons.play;
    this.playBtn.classList.toggle('active', !!this.playing);
    this.scrub.value = String(this.cur);
    const ci = this.placed.findIndex((p) => this.cur >= p.f0 && this.cur < p.f0 + p.n);
    this.strip.querySelectorAll('.mv-card').forEach((c, i) => c.classList.toggle('playing', i === ci));
  }

  private scratch = () => {
    const w = this.stage.width, hh = this.stage.height;
    if (!this.scratchC || this.scratchC.width !== w || this.scratchC.height !== hh) this.scratchC = new OffscreenCanvas(w, hh);
    return this.scratchC;
  };

  private drawStage() {
    const wrap = this.stage.parentElement!;
    const r = wrap.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const s = Math.min(r.width / this.meta.width, r.height / this.meta.height);
    const cw = Math.max(2, Math.floor(this.meta.width * s)), ch = Math.max(2, Math.floor(this.meta.height * s));
    this.stage.style.width = cw + 'px'; this.stage.style.height = ch + 'px';
    const pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
    if (this.stage.width !== pw || this.stage.height !== ph) { this.stage.width = pw; this.stage.height = ph; }
    const ctx = this.stage.getContext('2d')!;
    if (!this.placed.length) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, pw, ph);
      ctx.fillStyle = '#8b8f97'; ctx.font = `${Math.round(ph / 16)}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText('Add an Animation to start', pw / 2, ph / 2);
      return;
    }
    drawMovieFrame(this.placed, this.cur, this.fps, ctx, pw, ph, this.renderer, this.scratch);
  }

  private step(d: number) {
    if (this.playing) this.stop();
    this.cur = Math.max(0, Math.min(this.total - 1, this.cur + d));
    this.drawStage(); this.updateTime();
  }

  // ---------- playback (follows the sound clock) ----------
  play() {
    if (this.playing || !this.total) return;
    if (this.cur >= this.total - 1) this.cur = 0;
    const ac = audioContext();
    void ac.resume();
    const at = ac.currentTime + 0.06;
    const nodes = scheduleMovie(ac, ac.destination, this.placed, this.movie.ownSounds, this.movie.audio, this.bank, this.cur / this.fps, at, false);
    this.playing = { raf: 0, t0: at, f0: this.cur, nodes };
    const tick = () => {
      const P = this.playing;
      if (!P) return;
      const f = P.f0 + Math.floor(Math.max(0, ac.currentTime - P.t0) * this.fps + 1e-6);
      if (f >= this.total) { this.cur = this.total - 1; this.stop(); return; }
      if (f !== this.cur) { this.cur = f; this.drawStage(); this.updateTime(); }
      P.raf = requestAnimationFrame(tick);
    };
    this.playing.raf = requestAnimationFrame(tick);
    this.updateTime();
  }

  stop() {
    const P = this.playing;
    if (!P) return;
    cancelAnimationFrame(P.raf);
    for (const n of P.nodes) { try { n.stop(); } catch { /* not started */ } }
    this.playing = null;
    this.drawStage(); this.updateTime();
  }

  // ---------- scenes ----------
  private clipThumb(c: MovieClip) {
    const key = `${c.doc}|${c.start}`;
    const copy = (src: HTMLCanvasElement) => {
      // the same scene can be used twice: each card gets its own copy of the picture
      const out = h('canvas', { class: 'mv-thumb' }) as HTMLCanvasElement;
      out.width = src.width; out.height = src.height;
      out.getContext('2d')!.drawImage(src, 0, 0);
      return out;
    };
    let cv = this.thumbCache.get(key);
    if (cv) return copy(cv);
    cv = document.createElement('canvas');
    const a = this.anims.get(c.doc);
    const W = 112, H = 63;
    cv.width = W * 2; cv.height = H * 2;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W * 2, H * 2);
    if (a) {
      const s = Math.min((W * 2) / a.meta.width, (H * 2) / a.meta.height);
      const fw = a.meta.width * s, fh = a.meta.height * s;
      composeAnimFrame(a.frames, a.env, Math.min(c.start, a.frames.length - 1), ctx, (W * 2 - fw) / 2, (H * 2 - fh) / 2, fw, fh, this.renderer);
    }
    this.thumbCache.set(key, cv);
    return copy(cv);
  }

  private renderStrip() {
    const items: HTMLElement[] = [];
    this.placed.forEach((p, i) => {
      const c = p.clip, a = p.anim;
      const card = h('div', { class: 'mv-card' + (this.sel?.kind === 'clip' && this.sel.id === c.id ? ' sel' : '') + (a ? '' : ' missing'), 'data-i': String(i) },
        this.clipThumb(c),
        h('div', { class: 'mv-cname' }, a?.meta.name ?? 'Missing animation'),
        h('div', { class: 'mv-cinfo' }, a ? `frames ${c.start + 1}–${c.end + 1} · ${p.dur.toFixed(1)} s` : 'It was deleted'));
      this.dragCard(card, i);
      items.push(card);
      if (i < this.placed.length - 1) {
        const tr = c.transition;
        const name = MOVIE_TRANSITIONS.find(([k]) => k === tr.kind)?.[1] ?? 'Cut';
        items.push(h('button', { class: 'mv-tr' + (tr.kind === 'cut' ? '' : ' on'), title: 'Transition into the next scene', onclick: () => { this.sel = { kind: 'clip', id: c.id }; this.refresh(); this.side.querySelector('.mv-trsec')?.scrollIntoView({ block: 'nearest' }); } },
          tr.kind === 'cut' ? '|' : name.replace('Fade through ', 'Fade ').replace('Crossfade', 'Cross')));
      }
    });
    if (!items.length) items.push(h('div', { class: 'se-empty mv-empty' }, 'No scenes yet. Add an Animation: the Movie plays your Animations one after another.'));
    this.strip.replaceChildren(...items);
  }

  /** Tap selects; hold then drag moves the scene. */
  private dragCard(card: HTMLElement, from: number) {
    card.addEventListener('pointerdown', (e) => {
      let started = false, to = from;
      const x0 = e.clientX;
      const hold = window.setTimeout(() => { started = true; card.classList.add('dragging'); try { card.setPointerCapture(e.pointerId); } catch { /* gone */ } navigator.vibrate?.(15); }, 350);
      const move = (ev: PointerEvent) => {
        if (!started) { if (Math.abs(ev.clientX - x0) > 8) { clearTimeout(hold); cleanup(); } return; }
        const cards = [...this.strip.querySelectorAll('.mv-card')] as HTMLElement[];
        cards.forEach((c) => c.classList.remove('drop-left', 'drop-right'));
        for (const c of cards) {
          const r = c.getBoundingClientRect();
          if (ev.clientX >= r.left && ev.clientX <= r.right) {
            const right = ev.clientX > r.left + r.width / 2;
            c.classList.add(right ? 'drop-right' : 'drop-left');
            to = +c.dataset.i! + (right ? 1 : 0);
          }
        }
      };
      const up = () => {
        clearTimeout(hold);
        const was = started;
        cleanup();
        const c = this.movie.clips[from];
        if (!was) { this.sel = { kind: 'clip', id: c.id }; if (this.playing) this.stop(); this.cur = this.placed[from].f0; this.refresh(); return; }
        if (to > from) to--;
        if (to !== from) this.change('Move scene', () => { const [x] = this.movie.clips.splice(from, 1); this.movie.clips.splice(to, 0, x); });
        else this.refresh();
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        this.strip.querySelectorAll('.mv-card').forEach((c) => c.classList.remove('drop-left', 'drop-right', 'dragging'));
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }

  /** Pick Animations from the library: one by one, or a whole collection in its order. */
  private async addAnimations() {
    const [docs, colls] = await Promise.all([store.allMeta(), store.collections()]);
    const all = docs.filter((d) => !inTrash(d, colls));
    const animsList = all.filter((d) => d.type === 'animation' && !d.trashed).sort((a, b) => a.name.localeCompare(b.name));
    if (!animsList.length) { toast('Make an Animation first: the Movie plays Animations'); return; }
    const chosen: string[] = [];
    const count = h('span', { class: 'pm-note' }, 'Tap Animations in the order they should play.');
    const list = h('div', { class: 'mv-pick' }, ...animsList.map((d) => {
      const img = h('img', { class: 'mv-pthumb' }) as HTMLImageElement;
      if (d.thumb) img.src = URL.createObjectURL(d.thumb);
      const badge = h('span', { class: 'mv-badge' });
      const b = h('button', { class: 'mv-pitem' }, img, h('span', { class: 'mv-pname' }, d.name), badge);
      b.addEventListener('click', () => {
        chosen.push(d.id);
        const n = chosen.filter((x) => x === d.id).length;
        badge.textContent = n > 1 ? `×${n}` : '✓';
        b.classList.add('on');
        count.textContent = `${chosen.length} chosen`;
      });
      return b;
    }));
    const collSel = h('select', { class: 'param-select' }, h('option', { value: '' }, 'Add a whole collection or folder…'),
      ...colls.filter((c) => animsList.some((d) => d.collection === c.id)).flatMap((c) => [h('option', { value: c.id }, c.name),
        ...(c.folders ?? []).filter((f) => animsList.some((d) => folderPath(c, d.folder).includes(f)))
          .map((f) => h('option', { value: f.id }, `${c.name} › ${folderPath(c, f.id).map((x) => x.name).join(' › ')}`))])) as HTMLSelectElement;
    const body = h('div', { class: 'mv-pickbox' }, count, list, h('label', { class: 'mv-coll' }, collSel));
    const r = await dialog({ title: 'Add animations', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Add', value: 'ok', primary: true }] });
    list.querySelectorAll('img').forEach((i) => URL.revokeObjectURL((i as HTMLImageElement).src));
    if (r !== 'ok') return;
    if (collSel.value) {
      // a whole collection, in the collection's order (oldest first)
      animsList.filter((d) => d.collection === collSel.value || folderPath(colls.find((c) => c.id === d.collection), d.folder).some((f) => f.id === collSel.value)).sort((a, b) => a.created - b.created).forEach((d) => chosen.push(d.id));
    }
    if (!chosen.length) return;
    for (const id of chosen) if (!this.anims.has(id)) this.anims.set(id, await loadAnimation(id).catch(() => null));
    this.change(chosen.length > 1 ? 'Add animations' : 'Add animation', () => {
      for (const id of chosen) {
        const a = this.anims.get(id);
        this.movie.clips.push({ id: uid(), doc: id, start: 0, end: Math.max(0, (a?.frames.length ?? 1) - 1), transition: { kind: 'cut', length: 12 } });
      }
    });
    toast(chosen.length > 1 ? `Added ${chosen.length} animations` : 'Added');
  }

  // ---------- extra audio ----------
  private renderAudio() {
    const lane = this.audioLane;
    lane.replaceChildren();
    if (!this.movie.audio.length) { lane.append(h('div', { class: 'se-empty mv-empty' }, 'Music or sound placed anywhere along the Movie, on top of each Animation’s own sounds.')); return; }
    const span = Math.max(this.seconds, ...this.movie.audio.map((m) => m.start + m.trimEnd - m.trimStart), 1);
    const track = h('div', { class: 'mv-atrack' });
    for (const m of this.movie.audio) {
      const len = m.trimEnd - m.trimStart;
      const b = h('button', { class: 'mv-aclip' + (this.sel?.kind === 'audio' && this.sel.id === m.id ? ' sel' : ''), style: { left: (m.start / span) * 100 + '%', width: Math.max(2, (len / span) * 100) + '%' },
        title: `${m.name} · starts at ${m.start.toFixed(1)} s`, onclick: () => { this.sel = { kind: 'audio', id: m.id }; this.refresh(); } }, m.name);
      track.append(b);
    }
    track.append(h('div', { class: 'mv-aend', style: { left: (this.seconds / span) * 100 + '%' }, title: 'End of the Movie' }));
    lane.append(track);
  }

  private async importAudio() {
    const file = await new Promise<File | null>((res) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm';
      inp.onchange = () => res(inp.files?.[0] ?? null);
      inp.click();
    });
    if (!file) return;
    const aid = uid();
    let buf: AudioBuffer;
    try { buf = await this.bank.add(aid, file); } catch { toast('That sound file can’t be read here'); return; }
    const m: MovieAudio = { id: uid(), aid, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Audio', start: this.cur / this.fps, trimStart: 0, trimEnd: buf.duration, duration: buf.duration, volume: 1 };
    this.change('Add audio', () => { this.movie.audio.push(m); this.sel = { kind: 'audio', id: m.id }; });
    toast(`Added “${m.name}” at ${m.start.toFixed(1)} s`);
  }

  // ---------- settings ----------
  private renderSide() {
    const box = this.side;
    box.replaceChildren();
    const sec = (t: string, ...kids: (Node | null)[]) => h('div', { class: 'params mv-sec' }, h('div', { class: 'pm-title' }, t), ...kids);
    const clip = this.sel?.kind === 'clip' ? this.movie.clips.find((c) => c.id === this.sel!.id) : null;
    const au = this.sel?.kind === 'audio' ? this.movie.audio.find((m) => m.id === this.sel!.id) : null;
    if (clip) {
      const i = this.movie.clips.indexOf(clip);
      const a = this.anims.get(clip.doc);
      const n = a?.frames.length ?? 1;
      const tr = clip.transition;
      box.append(sec(a?.meta.name ?? 'Missing animation',
        a ? slider('Starts on frame', clip.start + 1, 1, n, 1, () => {}, String, (v) => this.change('Clip start', () => { clip.start = v - 1; clip.end = Math.max(clip.end, clip.start); })) : null,
        a ? slider('Ends on frame', clip.end + 1, 1, n, 1, () => {}, String, (v) => this.change('Clip end', () => { clip.end = v - 1; clip.start = Math.min(clip.start, clip.end); })) : null,
        h('p', { class: 'pm-note' }, a ? `${n} frames at ${a.fps} fps. Linked, not copied: changes to the Animation show here.` : 'This Animation was deleted. Remove it or add another.'),
        h('div', { class: 'mv-btns' },
          a ? h('button', { class: 'btn small', onclick: async () => { await this.save(); this.destroy(); this.openDoc(clip.doc); } }, 'Open animation') : null,
          h('button', { class: 'btn small', onclick: () => this.change('Use again', () => { const c2 = { ...structuredClone(clip), id: uid() }; this.movie.clips.splice(i + 1, 0, c2); }) }, 'Use again'),
          h('button', { class: 'btn small danger', onclick: () => { this.change('Remove scene', () => { this.movie.clips.splice(i, 1); }); this.sel = null; } }, 'Remove'))));
      if (i < this.movie.clips.length - 1) box.append(sec('Transition into the next scene',
          (() => {
            const s = h('select', { class: 'param-select' }, ...MOVIE_TRANSITIONS.map(([k, nm]) => h('option', { value: k, selected: k === tr.kind }, nm))) as HTMLSelectElement;
            s.addEventListener('change', () => this.change('Transition', () => { clip.transition = { ...tr, kind: s.value as MovieClip['transition']['kind'] }; }));
            return h('div', { class: 'param-line mv-trsec' }, h('span', {}, 'Kind'), s);
          })(),
          tr.kind !== 'cut' ? slider('Length', tr.length, 2, 96, 1, () => {}, (v) => `${v} frames (${(v / this.fps).toFixed(1)} s)`, (v) => this.change('Transition length', () => { clip.transition = { ...tr, length: v }; })) : null,
          h('p', { class: 'pm-note' }, 'Half at the end of this scene, half at the start of the next.')));
      return;
    }
    if (au) {
      const i = this.movie.audio.indexOf(au);
      const sec2 = (v: number) => v.toFixed(2) + ' s';
      box.append(sec(au.name,
        slider('Starts at', au.start, 0, Math.max(this.seconds, au.start, 1), 0.05, () => {}, sec2, (v) => this.change('Audio start', () => { au.start = v; })),
        h('button', { class: 'btn small full', onclick: () => this.change('Audio start', () => { au.start = this.cur / this.fps; }) }, 'Start at the playhead'),
        slider('Trim start', au.trimStart, 0, au.duration, 0.01, () => {}, sec2, (v) => this.change('Trim audio', () => { au.trimStart = Math.min(v, au.trimEnd - 0.05); })),
        slider('Trim end', au.trimEnd, 0, au.duration, 0.01, () => {}, sec2, (v) => this.change('Trim audio', () => { au.trimEnd = Math.max(v, au.trimStart + 0.05); })),
        slider('Volume', au.volume, 0, 2, 0.05, () => {}, (v) => Math.round(v * 100) + '%', (v) => this.change('Audio volume', () => { au.volume = v; })),
        h('button', { class: 'btn small full danger', onclick: () => { this.change('Remove audio', () => { this.movie.audio.splice(i, 1); }); this.sel = null; } }, 'Remove audio')));
      return;
    }
    const wIn = h('input', { class: 'text-input num', type: 'number', min: 16, max: 4096, value: this.meta.width }) as HTMLInputElement;
    const hIn = h('input', { class: 'text-input num', type: 'number', min: 16, max: 4096, value: this.meta.height }) as HTMLInputElement;
    const setSize = () => {
      const w = Math.max(16, Math.min(4096, Math.round(+wIn.value || this.meta.width))), hh = Math.max(16, Math.min(4096, Math.round(+hIn.value || this.meta.height)));
      this.change('Movie size', () => { this.meta.width = w; this.meta.height = hh; });
    };
    wIn.addEventListener('change', setSize); hIn.addEventListener('change', setSize);
    const fpsSel = h('select', { class: 'param-select' }, ...[12, 15, 24, 25, 30, 60].map((v) => h('option', { value: String(v), selected: v === this.fps }, v + ' fps'))) as HTMLSelectElement;
    fpsSel.addEventListener('change', () => this.change('Movie speed', () => { this.fps = +fpsSel.value; }));
    box.append(sec('Movie',
      h('div', { class: 'param-line' }, h('span', {}, 'Size'), h('span', { class: 'mv-size' }, wIn, '×', hIn)),
      h('div', { class: 'param-line' }, h('span', {}, 'Frames per second'), fpsSel),
      toggle('Play each Animation’s own sounds', this.movie.ownSounds, (v) => this.change('Own sounds', () => { this.movie.ownSounds = v; })),
      h('p', { class: 'pm-note' }, `${this.movie.clips.length} scene${this.movie.clips.length === 1 ? '' : 's'} · ${this.seconds.toFixed(1)} s. Animations of another size are fitted inside and keep their own speed. Tap a scene or an audio clip to change it.`)));
  }

  // ---------- export ----------
  private async exportDialog() {
    if (this.playing) this.stop();
    if (!this.total) { toast('Add an Animation first'); return; }
    const W = this.meta.width, H = this.meta.height;
    const scaleSel = h('select', { class: 'param-select' },
      h('option', { value: '1' }, `Full size (${W} × ${H})`), h('option', { value: '0.5' }, `Half size (${Math.round(W / 2)} × ${Math.round(H / 2)})`),
      h('option', { value: '0.25' }, `Quarter size (${Math.round(W / 4)} × ${Math.round(H / 4)})`));
    const body = h('div', { class: 'export-form' }, h('label', {}, 'Size', scaleSel),
      h('p', { class: 'dialog-text' }, `One MP4 video: ${this.seconds.toFixed(1)} s at ${this.fps} fps, with each Animation’s sounds${this.movie.audio.length ? ' and the extra audio' : ''}.`));
    const r = await dialog({ title: 'Export movie', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Export', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    const sc = +scaleSel.value;
    const ow = Math.max(2, Math.round(W * sc)), oh = Math.max(2, Math.round(H * sc));
    let cancelled = false;
    const bar = h('div', { class: 'progress-fill' });
    const label = h('div', { class: 'dialog-text' }, 'Mixing sound…');
    const prog = h('div', { class: 'export-progress' }, label, h('div', { class: 'progress' }, bar));
    void dialog({ title: 'Exporting…', body: prog, buttons: [{ label: 'Cancel', value: 'cancel' }] }).then(() => { cancelled = true; });
    const closeProgress = () => (prog.closest('.dialog-back')?.querySelector('.dialog-buttons button') as HTMLElement | null)?.click();
    try {
      const renderer = new Renderer();
      let sc2: OffscreenCanvas | null = null;
      const scratch = () => (sc2 && sc2.width === ow ? sc2 : (sc2 = new OffscreenCanvas(ow, oh)));
      const mix = await renderMovieMix(this.placed, this.movie.ownSounds, this.movie.audio, this.bank, this.total / this.fps).catch(() => null);
      const { exportMp4 } = await import('../engine/animExport');
      const blob = await exportMp4(this.total, ow, oh, this.fps, (k, ctx) => drawMovieFrame(this.placed, k, this.fps, ctx, ctx.canvas.width, ctx.canvas.height, renderer, scratch),
        (done, total) => { bar.style.width = Math.round((done / total) * 100) + '%'; label.textContent = `Frame ${done} of ${total}`; return !cancelled; }, mix);
      if (!cancelled) closeProgress();
      if (blob) {
        const a = h('a', { href: URL.createObjectURL(blob), download: `${this.meta.name}.mp4` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        toast('Exported');
      }
    } catch (err) {
      if (!cancelled) closeProgress();
      toast((err as Error).message);
    }
  }

  // ---------- saving ----------
  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    clearTimeout(this.saveTimer);
    const put: TileRecord[] = [];
    const live = new Set(this.movie.audio.map((m) => m.aid));
    for (const aid of live) {
      const blob = this.bank.blobs.get(aid);
      if (blob && !this.savedAudio.has(aid)) put.push({ id: `${this.meta.id}/audio:${aid}`, doc: this.meta.id, obj: '~audio', key: 'audio:' + aid, blob });
    }
    const stored = await store.tileIds(this.meta.id);
    const del = stored.filter((id) => !live.has(id.slice(id.indexOf('/') + 1).replace(/^audio:/, '')));
    // library picture: the first frame
    if (this.total) {
      const tw = Math.round(360 * Math.min(1, this.meta.width / this.meta.height)), th = Math.round(360 * Math.min(1, this.meta.height / this.meta.width));
      const c = new OffscreenCanvas(tw, th);
      drawMovieFrame(this.placed, 0, this.fps, c.getContext('2d')!, tw, th, new Renderer(), () => new OffscreenCanvas(tw, th));
      this.meta.thumb = await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
    } else this.meta.thumb = undefined;
    this.meta.updated = Date.now();
    const data: DocData = { id: this.meta.id, root: newCanvasTree(), workMargin: 0.7, fps: this.fps, movie: this.movie };
    try {
      await store.saveDoc(this.meta, data, put, del);
      this.savedAudio = live;
    } catch (err) { this.dirty = true; toast('Saving failed: ' + (err as Error).message); }
  }

  private async rename() {
    const n = await prompt('Rename movie', this.meta.name, 'Rename');
    if (!n) return;
    this.meta.name = n;
    (this.el.querySelector('.dt-name') as HTMLElement).textContent = n;
    this.dirty = true;
    void this.save();
  }

  async exit() {
    if (this.playing) this.stop();
    await this.save();
    this.destroy();
    this.onExit();
  }

  destroy() {
    if (this.playing) this.stop();
    clearTimeout(this.saveTimer);
    window.removeEventListener('keydown', this.onKey);
    document.removeEventListener('visibilitychange', this.onVis);
    this.resizeObs?.disconnect();
    this.el.remove();
  }
}
