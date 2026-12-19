// Sound in Animations: decoding imported clips, scheduling them against the frames,
// time-stretching (change speed, keep pitch), mixing for export and waveforms.
// The same clips and settings always give the same mix.

import { Obj, FrameRec } from '../model/types';

export interface SoundProps {
  audio: string;        // id of the stored audio file
  file?: string;        // original file name
  duration: number;     // seconds of the whole file
  trimStart: number;    // seconds into the file
  trimEnd: number;      // seconds into the file
  volume: number;       // 0..2
  fadeIn: number;       // seconds
  fadeOut: number;      // seconds
  speed: number;        // 0.25..4
  keepPitch: boolean;
  loop: boolean;
  solo?: boolean;
}

export function defaultSoundProps(audio: string, file: string, duration: number): SoundProps {
  return { audio, file, duration, trimStart: 0, trimEnd: duration, volume: 1, fadeIn: 0, fadeOut: 0, speed: 1, keepPitch: true, loop: false };
}

/** A Sound as it plays: where it starts on the timeline and its settings. */
export interface Clip {
  id: string;
  name: string;
  /** Index of the frame it starts on (in the frame list used). */
  start: number;
  /** All frame indices the object is in, for this playback (a run of frames). */
  frames: number[];
  props: SoundProps;
  muted: boolean;
  reference: boolean;
}

/** Every Sound playback in frame order: a Sound starts at the first frame of each run of frames it is in. */
export function soundClips(frames: { root: Obj }[]): Clip[] {
  const out: Clip[] = [];
  const open = new Map<string, Clip>();
  frames.forEach((f, i) => {
    const here = new Map<string, { o: Obj; hidden: boolean }>();
    const walkS = (o: Obj, hidden: boolean) => {
      const hid = hidden || !o.visible;
      if (o.type === 'sound' && o.props?.audio) here.set(o.id, { o, hidden: hid });
      o.children.forEach((c) => walkS(c, hid));
    };
    walkS(f.root, false);
    for (const id of [...open.keys()]) if (!here.has(id)) open.delete(id);
    for (const [id, { o, hidden }] of here) {
      const run = open.get(id);
      if (run) { run.frames.push(i); continue; }
      const c: Clip = { id, name: o.name, start: i, frames: [i], props: o.props as SoundProps, muted: hidden, reference: o.reference };
      out.push(c);
      open.set(id, c);
    }
  });
  return out;
}

/** Seconds a clip lasts on the timeline (Infinity when looping). */
export function clipLength(p: SoundProps) {
  if (p.loop) return Infinity;
  return Math.max(0, (p.trimEnd - p.trimStart) / (p.speed || 1));
}

// ---------- the audio files ----------

let ac: AudioContext | null = null;
export function audioContext(): AudioContext {
  if (!ac) ac = new AudioContext({ latencyHint: 'interactive' });
  return ac;
}

export class AudioBank {
  blobs = new Map<string, Blob>();
  buffers = new Map<string, AudioBuffer>();
  private stretched = new Map<string, AudioBuffer>();
  private peaks = new Map<string, Float32Array>();

  async add(id: string, blob: Blob): Promise<AudioBuffer> {
    this.blobs.set(id, blob);
    const buf = await audioContext().decodeAudioData(await blob.arrayBuffer());
    this.buffers.set(id, buf);
    return buf;
  }

  /** The buffer to play at this speed: time-stretched (same pitch) when keepPitch is on. */
  bufferFor(p: SoundProps): { buf: AudioBuffer; rate: number; scale: number } | null {
    const raw = this.buffers.get(p.audio);
    if (!raw) return null;
    const sp = p.speed || 1;
    if (!p.keepPitch || Math.abs(sp - 1) < 1e-3) return { buf: raw, rate: sp, scale: 1 };
    const key = p.audio + '@' + sp.toFixed(3);
    let s = this.stretched.get(key);
    if (!s) { s = timeStretch(raw, sp); this.stretched.set(key, s); }
    return { buf: s, rate: 1, scale: 1 / sp };
  }

  /** Loudness outline of a file: max |sample| per bucket, 2000 buckets. */
  peaksOf(id: string): Float32Array | null {
    let pk = this.peaks.get(id);
    if (pk) return pk;
    const b = this.buffers.get(id);
    if (!b) return null;
    const n = 2000;
    pk = new Float32Array(n);
    const chs = Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
    const per = b.length / n;
    for (let i = 0; i < n; i++) {
      let m = 0;
      const a = Math.floor(i * per), z = Math.min(b.length, Math.floor((i + 1) * per));
      const step = Math.max(1, Math.floor((z - a) / 200));
      for (const ch of chs) for (let k = a; k < z; k += step) { const v = Math.abs(ch[k]); if (v > m) m = v; }
      pk[i] = m;
    }
    this.peaks.set(id, pk);
    return pk;
  }
}

/** WSOLA time-stretch: plays `speed` times faster without changing pitch. */
export function timeStretch(src: AudioBuffer, speed: number): AudioBuffer {
  const sr = src.sampleRate, N = Math.round(sr * 0.046) & ~1, Hs = N / 2, tol = Math.round(sr * 0.012);
  const outLen = Math.max(N, Math.ceil(src.length / speed));
  const chs = Array.from({ length: src.numberOfChannels }, (_, c) => src.getChannelData(c));
  const mono = new Float32Array(src.length);
  for (const ch of chs) for (let i = 0; i < src.length; i++) mono[i] += ch[i] / chs.length;
  const out = chs.map(() => new Float32Array(outLen + N));
  const norm = new Float32Array(outLen + N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  let prev = 0; // input position of the last frame copied
  for (let o = 0; o < outLen; o += Hs) {
    const target = Math.round(o * speed);
    let best = Math.max(0, Math.min(src.length - N, target));
    if (o > 0) {
      // pick the input position near `target` that best continues the previous frame
      const nat = prev + Hs;
      let bestScore = -Infinity;
      const lo = Math.max(0, target - tol), hi = Math.min(src.length - N, target + tol);
      for (let c = lo; c <= hi; c += 4) {
        let s = 0;
        for (let k = 0; k < Hs; k += 8) s += mono[c + k] * (mono[nat + k] ?? 0);
        if (s > bestScore) { bestScore = s; best = c; }
      }
    }
    if (best < 0) break;
    for (let c = 0; c < chs.length; c++) {
      const ic = chs[c], oc = out[c];
      for (let k = 0; k < N && best + k < src.length; k++) oc[o + k] += ic[best + k] * win[k];
    }
    for (let k = 0; k < N; k++) norm[o + k] += win[k];
    prev = best;
  }
  const res = new AudioBuffer({ length: outLen, numberOfChannels: chs.length, sampleRate: sr });
  for (let c = 0; c < chs.length; c++) {
    const d = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) d[i] = norm[i] > 1e-3 ? out[c][i] / norm[i] : 0;
    res.copyToChannel(d, c);
  }
  return res;
}

/**
 * Starts the clips on an audio context. Timeline second `fromT` plays at context time `at`.
 * `startTime(clip)` gives a clip's start in timeline seconds. Returns the started nodes.
 */
export function scheduleClips(ctx: BaseAudioContext, dest: AudioNode, bank: AudioBank, clips: Clip[],
  startTime: (c: Clip) => number, fromT: number, at: number, endT: number, exporting: boolean): AudioScheduledSourceNode[] {
  const nodes: AudioScheduledSourceNode[] = [];
  const solo = clips.some((c) => c.props.solo);
  for (const c of clips) {
    if (c.muted || (exporting && c.reference) || (solo && !c.props.solo)) continue;
    const p = c.props;
    const b = bank.bufferFor(p);
    if (!b) continue;
    const st = startTime(c);
    const len = clipLength(p);
    if (st >= endT || st + len <= fromT) continue;
    const off = Math.max(0, fromT - st); // timeline seconds already played
    const when = at + Math.max(0, st - fromT);
    const bStart = p.trimStart * b.scale, bEnd = Math.min(b.buf.duration, p.trimEnd * b.scale);
    const src = ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value = b.rate;
    const g = ctx.createGain();
    const vol = p.volume ?? 1;
    const clipLen = p.loop ? Infinity : (bEnd - bStart) / b.rate;
    const gainAt = (t: number) => {
      let v = vol;
      if (p.fadeIn > 0 && t < p.fadeIn) v *= t / p.fadeIn;
      if (!p.loop && p.fadeOut > 0 && t > clipLen - p.fadeOut) v *= Math.max(0, (clipLen - t) / p.fadeOut);
      return v;
    };
    g.gain.setValueAtTime(gainAt(off), when);
    if (p.fadeIn > 0 && off < p.fadeIn) g.gain.linearRampToValueAtTime(vol, when + (p.fadeIn - off));
    if (!p.loop && p.fadeOut > 0) {
      const fs = Math.max(off, clipLen - p.fadeOut);
      g.gain.setValueAtTime(gainAt(fs), when + (fs - off));
      g.gain.linearRampToValueAtTime(0, when + (clipLen - off));
    }
    src.connect(g).connect(dest);
    if (p.loop) {
      src.loop = true;
      src.loopStart = bStart; src.loopEnd = bEnd;
      const loopLen = Math.max(0.001, bEnd - bStart);
      src.start(when, bStart + ((off * b.rate) % loopLen));
      src.stop(at + Math.max(0, endT - fromT));
    } else {
      const bufOff = bStart + off * b.rate;
      if (bufOff >= bEnd) continue;
      src.start(when, bufOff, bEnd - bufOff);
    }
    nodes.push(src);
  }
  return nodes;
}

/** The whole mix of an animation (for export), or null when there is no sound. */
export async function renderMix(bank: AudioBank, clips: Clip[], startTime: (c: Clip) => number, seconds: number, sampleRate = 48000): Promise<AudioBuffer | null> {
  const playing = clips.filter((c) => !c.muted && !c.reference && bank.buffers.has(c.props.audio));
  if (!playing.length || seconds <= 0) return null;
  const off = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  scheduleClips(off, off.destination, bank, playing, startTime, 0, 0, seconds, true);
  return off.startRendering();
}

/** A 16-bit WAV file of an audio buffer. */
export function wavBlob(b: AudioBuffer): Blob {
  const ch = b.numberOfChannels, n = b.length, sr = b.sampleRate;
  const buf = new ArrayBuffer(44 + n * ch * 2), v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => b.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return new Blob([buf], { type: 'audio/wav' });
}

export type { FrameRec };
