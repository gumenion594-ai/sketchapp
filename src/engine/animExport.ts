// Exporting an animation: MP4 video, GIF, or a zip of PNG frames.
// Each frame is drawn by the caller (through its Camera); these just encode.

import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { zipSync } from 'fflate';

export type DrawFrame = (i: number, ctx: OffscreenCanvasRenderingContext2D) => void;
export type Progress = (done: number, total: number) => boolean | void; // return false to cancel

/** Picks a video codec this device can encode into MP4. */
async function pickCodec(w: number, h: number, fps: number) {
  const options: { codec: string; mux: 'avc' | 'vp9' }[] = [
    { codec: 'avc1.640034', mux: 'avc' }, { codec: 'avc1.4d0034', mux: 'avc' }, { codec: 'avc1.42003e', mux: 'avc' },
    { codec: 'vp09.00.40.08', mux: 'vp9' },
  ];
  if (typeof VideoEncoder === 'undefined') return null;
  for (const o of options) {
    const cfg: VideoEncoderConfig = { codec: o.codec, width: w, height: h, bitrate: Math.min(40e6, w * h * fps * 0.2), framerate: fps };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return { cfg, mux: o.mux }; } catch { /* try next */ }
  }
  return null;
}

export async function canExportMp4(w: number, h: number, fps: number) {
  return !!(await pickCodec(even(w), even(h), fps));
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Picks an audio codec this device can encode into MP4: AAC, else Opus. */
async function pickAudio(rate: number, channels: number) {
  if (typeof AudioEncoder === 'undefined') return null;
  const options: { codec: string; mux: 'aac' | 'opus' }[] = [{ codec: 'mp4a.40.2', mux: 'aac' }, { codec: 'opus', mux: 'opus' }];
  for (const o of options) {
    const cfg: AudioEncoderConfig = { codec: o.codec, sampleRate: rate, numberOfChannels: channels, bitrate: 160000 };
    try { if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux: o.mux }; } catch { /* try next */ }
  }
  return null;
}

/** Encodes the sound mix into the muxer's audio track. */
async function encodeAudio(muxer: Muxer<ArrayBufferTarget>, a: { cfg: AudioEncoderConfig }, buf: AudioBuffer, seconds: number) {
  let err: Error | null = null;
  const enc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { err = e as Error; } });
  enc.configure(a.cfg);
  const ch = buf.numberOfChannels, rate = buf.sampleRate, total = Math.min(buf.length, Math.ceil(seconds * rate));
  const chans = Array.from({ length: ch }, (_, k) => buf.getChannelData(k));
  const N = 1024;
  for (let s = 0; s < total; s += N) {
    if (err) throw err;
    const n = Math.min(N, total - s);
    const data = new Float32Array(n * ch);
    for (let k = 0; k < ch; k++) data.set(chans[k].subarray(s, s + n), k * n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((s / rate) * 1e6), data });
    enc.encode(ad);
    ad.close();
    if (enc.encodeQueueSize > 32) await new Promise((r) => setTimeout(r, 0));
  }
  await enc.flush();
  if (err) throw err;
  enc.close();
}

export async function exportMp4(count: number, w: number, h: number, fps: number, draw: DrawFrame, progress: Progress, audio: AudioBuffer | null = null): Promise<Blob | null> {
  w = even(w); h = even(h);
  const pick = await pickCodec(w, h, fps);
  if (!pick) throw new Error('This device can’t make MP4 video here. Try GIF or PNG frames.');
  const apick = audio ? await pickAudio(audio.sampleRate, audio.numberOfChannels) : null;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(), video: { codec: pick.mux, width: w, height: h, frameRate: fps }, fastStart: 'in-memory',
    ...(apick && audio ? { audio: { codec: apick.mux, sampleRate: audio.sampleRate, numberOfChannels: audio.numberOfChannels }, firstTimestampBehavior: 'offset' as const } : {}),
  });
  if (apick && audio) await encodeAudio(muxer, apick, audio, count / fps);
  let err: Error | null = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { err = e as Error; } });
  enc.configure(pick.cfg);
  const c = new OffscreenCanvas(w, h), ctx = c.getContext('2d')!;
  const us = 1e6 / fps;
  for (let i = 0; i < count; i++) {
    if (err) throw err;
    draw(i, ctx);
    const vf = new VideoFrame(c, { timestamp: Math.round(i * us), duration: Math.round(us) });
    enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
    vf.close();
    while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
    if (progress(i + 1, count) === false) { enc.close(); return null; }
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }
  await enc.flush();
  if (err) throw err;
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

export async function exportGif(count: number, w: number, h: number, fps: number, draw: DrawFrame, progress: Progress): Promise<Blob | null> {
  const gif = GIFEncoder();
  const c = new OffscreenCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true })!;
  const delay = Math.round(1000 / fps);
  for (let i = 0; i < count; i++) {
    draw(i, ctx);
    const d = ctx.getImageData(0, 0, w, h).data;
    const pal = quantize(d, 256);
    gif.writeFrame(applyPalette(d, pal), w, h, { palette: pal, delay, repeat: 0 });
    if (progress(i + 1, count) === false) return null;
    await new Promise((r) => setTimeout(r, 0));
  }
  gif.finish();
  return new Blob([gif.bytes().slice()], { type: 'image/gif' });
}

export async function exportPngZip(count: number, w: number, h: number, name: string, draw: DrawFrame, progress: Progress, extra: Record<string, Uint8Array> = {}): Promise<Blob | null> {
  const files: Record<string, Uint8Array> = { ...extra };
  const c = new OffscreenCanvas(w, h), ctx = c.getContext('2d')!;
  const pad = String(count).length;
  for (let i = 0; i < count; i++) {
    draw(i, ctx);
    const b = await c.convertToBlob({ type: 'image/png' });
    files[`${name}_${String(i + 1).padStart(Math.max(4, pad), '0')}.png`] = new Uint8Array(await b.arrayBuffer());
    if (progress(i + 1, count) === false) return null;
  }
  const zip = zipSync(files, { level: 0 });
  return new Blob([zip.slice()], { type: 'application/zip' });
}
