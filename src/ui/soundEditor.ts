// The Sound editor of an Animation: a sheet over the bottom of the drawing area, opened from the
// Frames box. Scenes along a timeline of frames, one lane per sound. Drag a sound to start it on
// another frame, drag its ends to trim, cut it at the playhead, and set volume, fades, speed
// (keep pitch), loop, mute and solo. The settings are the same ones the panel shows for the Sound.

import type { Editor } from './editor';
import { h, toast } from './dom';
import { icons, typeSymbols } from './icons';
import { slider, toggle } from './controls';
import { sceneOf } from '../model/anim';
import { clipLength, Clip, SoundProps } from '../engine/audio';

const HEAD = 116; // lane header width

export class SoundEditor {
  el: HTMLElement;
  private scroll: HTMLElement;
  private inner: HTMLElement;
  private ruler: HTMLElement;
  private lanes: HTMLElement;
  private line: HTMLElement;
  private footer: HTMLElement;
  private time: HTMLElement;
  private playBtn: HTMLElement;
  private ppf = Number(localStorage.getItem('sketchapp.soundZoom')) || 14; // pixels per frame
  private sel: string | null = null;
  private clips: Clip[] = [];

  constructor(private ed: Editor, onClose: () => void) {
    this.time = h('span', { class: 'se-time' });
    this.playBtn = h('button', { class: 'fb-btn play', title: 'Play / pause (Enter)', onclick: () => (this.ed.playing ? this.ed.stopPlay() : this.ed.play()) });
    const zoom = h('input', { type: 'range', min: '4', max: '48', step: '1', value: String(this.ppf), class: 'se-zoom', title: 'Zoom' }) as HTMLInputElement;
    zoom.addEventListener('input', () => { this.ppf = +zoom.value; localStorage.setItem('sketchapp.soundZoom', zoom.value); this.refresh(); });
    this.ruler = h('div', { class: 'se-ruler' });
    this.lanes = h('div', { class: 'se-lanes' });
    this.line = h('div', { class: 'se-playhead' });
    this.inner = h('div', { class: 'se-inner' }, this.ruler, this.lanes, this.line);
    this.scroll = h('div', { class: 'se-scroll' }, this.inner);
    this.footer = h('div', { class: 'se-footer' });
    this.el = h('div', { class: 'sound-editor' },
      h('div', { class: 'se-head' },
        h('span', { class: 'fb-title', html: typeSymbols.sound }), h('span', { class: 'fb-name' }, 'Sound'),
        h('button', { class: 'btn small', title: 'Import a sound file at the current frame', onclick: () => this.ed.importSound(this.ed.cur) }, 'Import sound'),
        this.playBtn, this.time, h('span', { class: 'fb-sp' }), zoom,
        h('button', { class: 'fb-btn tiny', title: 'Close the Sound editor', html: icons.close, onclick: onClose })),
      this.scroll, this.footer);
    this.scrubber(this.ruler);
  }

  private get fps() { return this.ed.fps; }

  /** Builds the timeline again from the frames. */
  refresh() {
    const ed = this.ed, ppf = this.ppf, n = ed.frames.length;
    this.clips = ed.allClips();
    if (this.sel && !this.clips.some((c) => c.id === this.sel)) this.sel = null;
    const end = n / this.fps;
    let last = n;
    for (const c of this.clips) if (Number.isFinite(clipLength(c.props))) last = Math.max(last, c.start + Math.ceil(clipLength(c.props) * this.fps));
    const width = HEAD + last * ppf + 40;
    this.inner.style.width = width + 'px';

    // ruler: scene bands and frame numbers
    this.ruler.replaceChildren(h('div', { class: 'se-lh se-corner' }, 'Frames'));
    let s0 = 0;
    for (let i = 1; i <= n; i++) {
      const sid = sceneOf(ed.frameRoot(s0))?.id;
      if (i === n || sceneOf(ed.frameRoot(i))?.id !== sid) {
        const sc = sceneOf(ed.frameRoot(s0));
        const hasTr = sc?.children.some((c) => c.type === 'transition' && c.visible);
        this.ruler.append(h('div', { class: 'se-scene', style: { left: HEAD + s0 * ppf + 'px', width: (i - s0) * ppf + 'px' }, title: sc?.name ?? '' }, (sc?.name ?? '') + (hasTr ? ' ⟩' : '')));
        s0 = i;
      }
    }
    const every = ppf >= 24 ? 1 : ppf >= 12 ? 2 : ppf >= 7 ? 5 : 10;
    for (let i = 0; i < n; i++) {
      const major = i % every === 0;
      this.ruler.append(h('div', { class: 'se-tick' + (major ? ' major' : ''), style: { left: HEAD + i * ppf + 'px', width: ppf + 'px' } }, major ? String(i + 1) : ''));
    }

    // lanes
    this.lanes.replaceChildren();
    if (!this.clips.length) {
      this.lanes.append(h('div', { class: 'se-empty' }, 'No sounds yet. Import a sound: it starts on the current frame.'));
    }
    // after the last frame: the sound is cut off there
    this.lanes.append(h('div', { class: 'se-after', style: { left: HEAD + n * ppf + 'px' }, title: 'After the last frame (not heard)' }));
    for (const c of this.clips) {
      const p = c.props;
      const startS = c.start / this.fps;
      const len = Number.isFinite(clipLength(p)) ? clipLength(p) : end - startS;
      const left = HEAD + c.start * ppf, w = Math.max(6, len * this.fps * ppf);
      const eye = h('button', { class: 'se-ic' + (c.muted ? ' off' : ''), title: c.muted ? 'Muted: tap to hear it' : 'Mute', html: c.muted ? icons.eyeOff : icons.eye,
        onclick: (e: Event) => { e.stopPropagation(); this.ed.updateSound(c, {}, c.muted ? 'Unmute sound' : 'Mute sound', { visible: c.muted }); } });
      const solo = h('button', { class: 'se-ic solo' + (p.solo ? ' on' : ''), title: 'Solo', onclick: (e: Event) => { e.stopPropagation(); this.ed.updateSound(c, { solo: !p.solo }, 'Solo'); } }, 'S');
      const wave = h('canvas', { class: 'se-wave' }) as HTMLCanvasElement;
      const lh = h('span', { class: 'se-handle l', title: 'Trim the start' });
      const rh = h('span', { class: 'se-handle r', title: 'Trim the end' });
      const clip = h('div', { class: 'se-clip' + (c.id === this.sel ? ' sel' : '') + (c.muted ? ' muted' : '') + (c.reference ? ' ref' : ''), style: { left: left + 'px', width: w + 'px' } },
        wave, h('span', { class: 'se-cname' }, c.name + (p.loop ? ' ↻' : '') + (p.speed !== 1 ? ` ${p.speed.toFixed(2)}×` : '')), lh, rh);
      const lane = h('div', { class: 'se-lane', style: { width: width + 'px' } },
        h('div', { class: 'se-lh', onclick: () => this.select(c.id) }, h('span', { class: 'se-lname', title: c.name }, c.name), eye, solo), clip);
      this.lanes.append(lane);
      requestAnimationFrame(() => this.drawWave(wave, c, w));
      this.dragClip(clip, c, 'move');
      this.dragClip(lh, c, 'l');
      this.dragClip(rh, c, 'r');
    }
    this.footerFor(this.clips.find((c) => c.id === this.sel) ?? null);
    this.playhead();
  }

  /** Moves the playhead line to the frame on screen. */
  playhead() {
    const i = this.ed.shownFrame();
    this.line.style.left = HEAD + i * this.ppf + this.ppf / 2 + 'px';
    this.playBtn.innerHTML = this.ed.playing ? icons.pause : icons.play;
    const t = i / this.fps;
    this.time.textContent = `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')} · frame ${i + 1}`;
    if (this.ed.playing) {
      const x = HEAD + i * this.ppf, sl = this.scroll.scrollLeft, vw = this.scroll.clientWidth;
      if (x < sl + HEAD || x > sl + vw - 30) this.scroll.scrollLeft = x - HEAD - 20;
    }
  }

  private select(id: string) {
    this.sel = id;
    this.refresh();
  }

  private drawWave(cv: HTMLCanvasElement, c: Clip, w: number) {
    const hh = 34, dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(w * dpr)); cv.height = hh * dpr;
    cv.style.width = w + 'px'; cv.style.height = hh + 'px';
    const pk = this.ed.bank.peaksOf(c.props.audio);
    const ctx = cv.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    if (!pk) { ctx.fillRect(0, hh / 2 - 0.5, w, 1); return; }
    const p = c.props, d = p.duration || 1, sp = p.speed || 1;
    const segLen = p.trimEnd - p.trimStart; // seconds of the file per pass
    for (let x = 0; x < w; x++) {
      let t = (x / (this.ppf * this.fps)) * sp; // seconds into the trimmed sound
      if (p.loop && segLen > 0) t %= segLen;
      else if (t > segLen) break;
      const k = Math.min(pk.length - 1, Math.floor(((p.trimStart + t) / d) * pk.length));
      const a = pk[k] * (hh / 2 - 2) * Math.min(2, p.volume);
      ctx.fillRect(x, hh / 2 - a, 1, Math.max(1, a * 2));
    }
  }

  /** Drag a sound to another frame, or drag its ends to trim it. */
  private dragClip(el: HTMLElement, c: Clip, mode: 'move' | 'l' | 'r') {
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.ed.playing) this.ed.stopPlay();
      const clip = mode === 'move' ? el : el.parentElement!;
      const x0 = e.clientX, left0 = clip.offsetLeft, w0 = clip.offsetWidth;
      const p = c.props, sp = p.speed || 1, fps = this.fps, ppf = this.ppf;
      let df = 0, moved = false;
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < 4) return;
        moved = true;
        if (mode === 'move') {
          df = Math.max(-c.start, Math.min(this.ed.frames.length - 1 - c.start, Math.round(dx / ppf)));
          clip.style.left = left0 + df * ppf + 'px';
        } else if (mode === 'l') {
          // later start: the sound starts later and its beginning is cut, so the rest stays in place
          const maxF = Math.floor(((p.trimEnd - p.trimStart - 0.05) / sp) * fps);
          const minF = Math.max(-c.start, -Math.floor((p.trimStart / sp) * fps));
          df = Math.max(minF, Math.min(maxF, Math.round(dx / ppf)));
          clip.style.left = left0 + df * ppf + 'px';
          clip.style.width = Math.max(6, w0 - df * ppf) + 'px';
        } else {
          const dt = (dx / (ppf * fps)) * sp;
          const te = Math.max(p.trimStart + 0.05, Math.min(p.duration, p.trimEnd + dt));
          df = te;
          clip.style.width = Math.max(6, ((te - p.trimStart) / sp) * fps * ppf) + 'px';
        }
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        if (!moved) { if (mode === 'move') this.select(c.id); return; }
        this.sel = c.id;
        if (mode === 'move') { if (df) this.ed.moveSound(c, c.start + df); else this.refresh(); }
        else if (mode === 'l') {
          if (!df) { this.refresh(); return; }
          const ts = Math.max(0, p.trimStart + (df / fps) * sp);
          this.ed.moveSound(c, c.start + df, { trimStart: ts, fadeIn: Math.min(p.fadeIn, p.trimEnd - ts) }, 'Trim sound');
        } else this.ed.updateSound(c, { trimEnd: df }, 'Trim sound');
        this.refresh();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }

  /** Tap or drag on the frame numbers to move the playhead. */
  private scrubber(el: HTMLElement) {
    const at = (e: PointerEvent) => {
      const r = this.inner.getBoundingClientRect();
      const f = Math.floor((e.clientX - r.left - HEAD) / this.ppf);
      return Math.max(0, Math.min(this.ed.frames.length - 1, f));
    };
    el.addEventListener('pointerdown', (e) => {
      if (this.ed.playing) this.ed.stopPlay();
      el.setPointerCapture(e.pointerId);
      const go = (ev: PointerEvent) => { const f = at(ev); if (f !== this.ed.cur) this.ed.goFrame(f); this.playhead(); };
      go(e);
      const up = () => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', go);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }

  /** The selected sound's settings (the same values as in the panel). */
  private footerFor(c: Clip | null) {
    this.footer.replaceChildren();
    if (!c) {
      this.footer.append(h('p', { class: 'pm-note' }, 'Tap a sound to change it. Drag it to start on another frame, drag its ends to trim. Tap the frame numbers to move the playhead.'));
      return;
    }
    const p = c.props, d = p.duration || 1;
    const sec = (v: number) => v.toFixed(2) + ' s', pct = (v: number) => Math.round(v * 100) + '%';
    const num = (label: string, key: keyof SoundProps, min: number, max: number, step: number, fmt: (v: number) => string) =>
      slider(label, p[key] as number, min, max, step, () => {}, fmt, (v) => this.ed.updateSound(c, { [key]: v } as Partial<SoundProps>, label));
    const chk = (label: string, key: keyof SoundProps) => toggle(label, !!p[key], (v) => this.ed.updateSound(c, { [key]: v } as Partial<SoundProps>, label));
    this.footer.append(
      h('div', { class: 'se-ftitle' }, h('b', {}, c.name), h('span', { class: 'pv' }, `starts on frame ${c.start + 1} · ${(p.file ?? '')}`)),
      h('div', { class: 'se-grid' },
        num('Volume', 'volume', 0, 2, 0.05, pct),
        num('Fade in', 'fadeIn', 0, Math.min(10, d), 0.05, sec),
        num('Fade out', 'fadeOut', 0, Math.min(10, d), 0.05, sec),
        num('Speed', 'speed', 0.25, 4, 0.05, (v) => v.toFixed(2) + '×'),
        chk('Keep pitch', 'keepPitch'),
        chk('Loop', 'loop')),
      h('div', { class: 'se-acts' },
        h('button', { class: 'btn small', title: 'Cut the sound in two at the playhead', onclick: () => this.ed.cutSound(c, this.ed.cur) }, 'Cut at playhead'),
        h('button', { class: 'btn small', title: 'Start the sound at the current frame', onclick: () => this.ed.moveSound(c, this.ed.cur) }, 'Start here'),
        h('button', { class: 'btn small', title: 'Select it in the object list', onclick: () => { this.ed.goFrame(c.start); this.ed.selectObject(c.id); } }, 'Show in list'),
        h('button', { class: 'btn small danger', onclick: () => { this.ed.deleteSound(c); this.sel = null; toast('Sound deleted'); } }, 'Delete')),
    );
  }
}
