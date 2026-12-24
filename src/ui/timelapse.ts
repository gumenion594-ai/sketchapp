// Time-lapse: a small picture is kept after every step while drawing. It can be replayed at any speed
// and exported as a video. Saved on the device with the document.

import { store } from '../store/db';
import { lapseId } from '../store/project';
import { h, dialog, toast } from './dom';
import { slider, toggle } from './controls';
import { canExportMp4, exportMp4, exportGif } from '../engine/animExport';
import { saveFile } from './files';

const MAX = 6000;

export class TimeLapse {
  private n = 0;
  private ready: Promise<void>;
  private timer = 0;
  private busy = false;
  private last = '';

  constructor(private doc: string, private snap: () => OffscreenCanvas | null, public on: boolean) {
    this.ready = store.extraKeys(doc).then((k) => { this.n = k.length ? +k[k.length - 1].split('/')[1] + 1 : 0; }).catch(() => {});
  }

  /** Something changed: keep a picture once things are quiet for a moment. */
  touch() {
    if (!this.on || this.timer) return;
    this.timer = window.setTimeout(() => { this.timer = 0; void this.take(); }, 350);
  }

  private async take() {
    if (this.busy) { this.touch(); return; }
    const c = this.snap();
    if (!c) { this.touch(); return; } // in the middle of a stroke
    this.busy = true;
    try {
      await this.ready;
      const blob = await c.convertToBlob({ type: 'image/webp', quality: 0.8 });
      // skip steps that didn't change the picture (renaming, locking…)
      const sig = blob.size + ':' + new Uint32Array(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer())).join();
      if (sig !== this.last) { this.last = sig; await store.putExtra({ id: lapseId(this.doc, this.n++), doc: this.doc, blob }); if (this.n % 500 === 0) await this.thin(); }
    } catch { /* storage full: drawing goes on */ } finally { this.busy = false; }
  }

  /** Very long recordings keep every second picture of their first half. */
  private async thin() {
    const k = await store.extraKeys(this.doc);
    if (k.length > MAX) await store.deleteExtras(k.slice(0, k.length >> 1).filter((_, i) => i % 2));
  }

  async open(name: string, setOn: (v: boolean) => void) {
    clearTimeout(this.timer); this.timer = 0;
    await this.take();
    let recs = await store.extras(this.doc);
    const size = recs.reduce((s, r) => s + r.blob.size, 0);
    const cv = h('canvas', { class: 'ms-view tl-view' }) as HTMLCanvasElement, g = cv.getContext('2d')!;
    const first = recs[recs.length - 1] ? await createImageBitmap(recs[recs.length - 1].blob) : null;
    cv.width = first?.width ?? 480; cv.height = first?.height ?? 270;
    const st = { at: Math.max(0, recs.length - 1), fps: 12, play: 0, alive: true };
    const show = async (i: number, to: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D = g) => {
      if (!recs[i]) return;
      const b = await createImageBitmap(recs[i].blob);
      const s = Math.min(cv.width / b.width, cv.height / b.height), w = b.width * s, hh = b.height * s;
      to.fillStyle = '#fff'; to.fillRect(0, 0, cv.width, cv.height); to.drawImage(b, (cv.width - w) / 2, (cv.height - hh) / 2, w, hh); b.close();
    };
    void show(st.at);
    const scrub = h('input', { type: 'range', min: 0, max: Math.max(1, recs.length - 1), value: st.at }) as HTMLInputElement;
    const pos = h('span', { class: 'fb-count' }, `${st.at + 1} / ${recs.length}`);
    const go = (i: number) => { st.at = i; scrub.value = String(i); pos.textContent = `${i + 1} / ${recs.length}`; return show(i); };
    scrub.addEventListener('input', () => { stop(); void go(+scrub.value); });
    const btn = h('button', { class: 'btn small', onclick: () => (st.play ? stop() : play()) }, 'Play');
    const stop = () => { st.play = 0; btn.textContent = 'Play'; };
    const play = async () => {
      const me = st.play = Math.random();
      btn.textContent = 'Pause';
      if (st.at >= recs.length - 1) st.at = -1;
      let t = performance.now();
      while (st.play === me && st.alive && st.at < recs.length - 1) {
        // at high speeds pictures are skipped, so it really is that fast
        const now = performance.now(), n = Math.max(1, Math.floor((now - t) * st.fps / 1000));
        t = Math.max(now - 200, t + n * 1000 / st.fps);
        await go(Math.min(recs.length - 1, st.at + n));
        await new Promise((r) => setTimeout(r, Math.max(0, t + 1000 / st.fps - performance.now())));
      }
      if (st.play === me) stop();
    };
    const len = h('span', {}), lenText = () => { len.textContent = `As a video: ${(recs.length / st.fps).toFixed(1)} s`; };
    lenText();
    const body = h('div', { class: 'ms-body' },
      recs.length > 1 ? cv : h('p', { class: 'dialog-text' }, 'Nothing recorded yet. While it is on, every stroke and change is kept here.'),
      ...(recs.length > 1 ? [h('div', { class: 'tl-row' }, btn, scrub, pos), slider('Speed', st.fps, 2, 60, 1, (v) => { st.fps = v; lenText(); }, (v) => v + ' steps a second')] : []),
      toggle('Record this document', this.on, (v) => { this.on = v; setOn(v); }),
      h('p', { class: 'pm-note' }, `${recs.length} step${recs.length === 1 ? '' : 's'} kept · ${(size / 1e6).toFixed(1)} MB. `, len));
    const r = await dialog({ title: 'Time-lapse', body, buttons: [
      ...(recs.length ? [{ label: 'Delete recording', value: 'clear', danger: true }] : []), { label: 'Close', value: '' },
      ...(recs.length > 1 ? [{ label: 'Export video', value: 'video', primary: true }] : [])] });
    st.alive = false;
    if (r === 'clear') {
      if (await dialog({ title: 'Delete the recording?', body: 'The drawing itself stays. This can’t be undone.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'ok', danger: true }] }) !== 'ok') return;
      await store.deleteExtras(await store.extraKeys(this.doc)); this.last = '';
      toast('Recording deleted');
    }
    if (r !== 'video') return;
    // the last picture stays for a second
    const W = cv.width, H = cv.height, count = recs.length + st.fps, bar = h('div', { class: 'vi-fill' });
    let cancelled = false, close = () => {};
    void dialog({ title: 'Making the video…', body: h('div', { class: 'vi-bar' }, bar), buttons: [{ label: 'Cancel', value: '' }] }).then(() => { cancelled = true; });
    close = () => (document.querySelector('.dialog-back:last-child') as HTMLElement | null)?.remove();
    try {
      // the exporter draws synchronously, so pictures are opened a little ahead
      const bmps = new Map<number, ImageBitmap>();
      const mp4 = await canExportMp4(W, H, st.fps);
      for (let i = 0; i < recs.length && !cancelled; i++) { bmps.set(i, await createImageBitmap(recs[i].blob, { resizeWidth: W, resizeHeight: H })); bar.style.width = i / recs.length * 40 + '%'; }
      const draw = (i: number, x: OffscreenCanvasRenderingContext2D) => { x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(bmps.get(Math.min(i, recs.length - 1))!, 0, 0, W, H); };
      const prog = (d: number, t: number) => { bar.style.width = 40 + d / t * 60 + '%'; return !cancelled; };
      const out = cancelled ? null : mp4 ? await exportMp4(count, W, H, st.fps, draw, prog) : await exportGif(count, W, H, Math.min(30, st.fps), draw, prog);
      bmps.forEach((b) => b.close());
      if (out && !cancelled) { close(); saveFile(out, `${name} time-lapse.${mp4 ? 'mp4' : 'gif'}`); toast('Exported'); }
    } catch (e) { if (!cancelled) close(); toast((e as Error).message); }
    recs = [];
  }
}
