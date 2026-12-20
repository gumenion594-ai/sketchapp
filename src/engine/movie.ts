// Movies: Animations played one after another. Timing, the picture of any movie frame, and the
// sound mix. Pure and deterministic: the same Movie always gives the same video.

import { MovieClip, MovieAudio } from '../model/types';
import { LoadedAnim, composeAnimFrame } from './animFrames';
import { Renderer } from './render';
import { AudioBank, soundClips, scheduleClips } from './audio';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const MOVIE_TRANSITIONS: [MovieClip['transition']['kind'], string][] = [
  ['cut', 'Cut'], ['fadeBlack', 'Fade through black'], ['fadeWhite', 'Fade through white'], ['crossfade', 'Crossfade'],
];

export interface Placed {
  clip: MovieClip;
  anim: LoadedAnim | null;
  /** First movie frame and number of movie frames. */
  f0: number;
  n: number;
  /** Seconds. */
  t0: number;
  dur: number;
}

/** Where every clip sits in the movie. Each Animation keeps its own speed. */
export function layoutMovie(clips: MovieClip[], anims: Map<string, LoadedAnim | null>, fps: number) {
  const placed: Placed[] = [];
  let f = 0, t = 0;
  for (const clip of clips) {
    const anim = anims.get(clip.doc) ?? null;
    const afps = anim?.fps ?? 12;
    const count = Math.max(1, clip.end - clip.start + 1);
    const dur = count / afps;
    const n = Math.max(1, Math.round((t + dur) * fps) - f);
    placed.push({ clip, anim, f0: f, n, t0: t, dur });
    f += n; t += dur;
  }
  return { placed, frames: f, seconds: t };
}

/** The Animation frame shown on movie frame k of a clip. */
function animFrame(p: Placed, k: number, fps: number) {
  const afps = p.anim?.fps ?? 12;
  const local = (k - p.f0) / fps;
  return Math.min(p.clip.end, p.clip.start + Math.floor(local * afps + 1e-6));
}

/** Draws one clip frame fitted inside the movie picture (black around it). */
function drawClipFrame(p: Placed, frame: number, ctx: Ctx, w: number, h: number, renderer: Renderer) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.restore();
  const a = p.anim;
  if (!a) {
    ctx.save();
    ctx.fillStyle = '#2a1d1d'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ff8a8a'; ctx.font = `${Math.round(h / 18)}px system-ui, sans-serif`; ctx.textAlign = 'center';
    ctx.fillText('Missing animation', w / 2, h / 2);
    ctx.restore();
    return;
  }
  const s = Math.min(w / a.meta.width, h / a.meta.height);
  const fw = a.meta.width * s, fh = a.meta.height * s;
  const i = Math.max(0, Math.min(a.frames.length - 1, frame));
  composeAnimFrame(a.frames, a.env, i, ctx, (w - fw) / 2, (h - fh) / 2, fw, fh, renderer);
}

/** Draws movie frame k. Transitions sit across the cut: half at the end of one clip, half at the start of the next. */
export function drawMovieFrame(placed: Placed[], k: number, fps: number, ctx: Ctx, w: number, h: number, renderer: Renderer, scratch: () => OffscreenCanvas) {
  const ci = placed.findIndex((p) => k >= p.f0 && k < p.f0 + p.n);
  if (ci < 0) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); return; }
  const p = placed[ci];
  drawClipFrame(p, animFrame(p, k, fps), ctx, w, h, renderer);
  // transition into the next clip (end of this one) or from the previous one (start of this one)
  const tryCut = (a: Placed, b: Placed | null, before: boolean) => {
    const tr = a.clip.transition;
    if (!tr || tr.kind === 'cut' || tr.length < 1) return false;
    const L = Math.min(tr.length, a.n + (b?.n ?? 0));
    const nb = Math.min(a.n, Math.ceil(L / 2)), na = b ? Math.min(b.n, L - nb) : 0;
    const total = nb + na;
    const cutF = a.f0 + a.n;
    const pos = before ? k - (cutF - nb) : nb + (k - cutF);
    if (pos < 0 || pos >= total) return false;
    const u = (pos + 0.5) / total;
    if (tr.kind === 'fadeBlack' || tr.kind === 'fadeWhite') {
      const alpha = before ? Math.min(1, (pos + 1) / nb) : Math.max(0, 1 - (pos - nb + 1) / Math.max(1, na + 1));
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = alpha; ctx.fillStyle = tr.kind === 'fadeBlack' ? '#000' : '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.restore();
    } else {
      // crossfade: the other side's frame at the cut laid over this one
      const other = before ? b : a;
      if (!other) { ctx.save(); ctx.globalAlpha = u; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.restore(); return true; }
      const c = scratch(), x = c.getContext('2d')!;
      drawClipFrame(other, before ? other.clip.start : other.clip.end, x, w, h, renderer);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = before ? u : 1 - u;
      ctx.drawImage(c, 0, 0, w, h);
      ctx.restore();
    }
    return true;
  };
  if (!tryCut(p, placed[ci + 1] ?? null, true) && ci > 0) tryCut(placed[ci - 1], p, false);
}

/**
 * Schedules the Movie's sound: each Animation's own sounds (as in its Sound editor), clipped to
 * the part used, plus the Movie's extra audio. Movie second `fromT` plays at context time `at`.
 */
export function scheduleMovie(ctx: BaseAudioContext, dest: AudioNode, placed: Placed[], ownSounds: boolean,
  audio: MovieAudio[], bank: AudioBank, fromT: number, at: number, exporting: boolean): AudioScheduledSourceNode[] {
  const nodes: AudioScheduledSourceNode[] = [];
  if (ownSounds) for (const p of placed) {
    const a = p.anim;
    if (!a || p.t0 + p.dur <= fromT) continue;
    const clips = soundClips(a.frames);
    if (!clips.length) continue;
    const s0 = p.clip.start / a.fps; // Animation second where the clip starts
    const skip = Math.max(0, fromT - p.t0);
    const started = scheduleClips(ctx, dest, a.bank, clips, (c) => c.start / a.fps, s0 + skip, at + Math.max(0, p.t0 - fromT), s0 + p.dur, exporting);
    // a scene's sounds stop where the scene ends in the Movie
    const endAt = at + (p.t0 + p.dur - fromT);
    for (const n of started) { try { n.stop(endAt); } catch { /* already set */ } }
    nodes.push(...started);
  }
  for (const m of audio) {
    const buf = bank.buffers.get(m.aid);
    if (!buf) continue;
    const len = Math.max(0, m.trimEnd - m.trimStart);
    if (m.start + len <= fromT) continue;
    const off = Math.max(0, fromT - m.start);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = m.volume;
    src.connect(g).connect(dest);
    src.start(at + Math.max(0, m.start - fromT), m.trimStart + off, len - off);
    nodes.push(src);
  }
  return nodes;
}

export async function renderMovieMix(placed: Placed[], ownSounds: boolean, audio: MovieAudio[], bank: AudioBank, seconds: number, rate = 48000) {
  if (seconds <= 0) return null;
  const has = audio.some((m) => bank.buffers.has(m.aid)) || (ownSounds && placed.some((p) => p.anim && soundClips(p.anim.frames).length));
  if (!has) return null;
  const off = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  scheduleMovie(off, off.destination, placed, ownSounds, audio, bank, 0, 0, true);
  return off.startRendering();
}
