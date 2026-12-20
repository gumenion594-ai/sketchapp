// Video references: an imported video is split into one JPEG picture per animation frame when it is
// added, so every frame shows exactly the same picture each time, offline too. The pictures are
// kept as blobs and decoded on demand into a small cache.

export interface VideoInfo { frames: number; w: number; h: number; duration: number }

const blobs = new Map<string, Blob[]>();
const cache = new Map<string, ImageBitmap>();
const pending = new Set<string>();
const CACHE = 48;
let onReady: () => void = () => {};

export function setVideoReadyCallback(fn: () => void) { onReady = fn; }

export function videoBlobs(vid: string): Blob[] | undefined { return blobs.get(vid); }
export function setVideoBlob(vid: string, n: number, b: Blob) {
  let a = blobs.get(vid);
  if (!a) { a = []; blobs.set(vid, a); }
  a[n] = b;
}
export function hasVideo(vid: string) { return blobs.has(vid); }

function load(vid: string, n: number) {
  const key = vid + ':' + n;
  if (cache.has(key) || pending.has(key)) return;
  const b = blobs.get(vid)?.[n];
  if (!b) return;
  pending.add(key);
  createImageBitmap(b).then((bmp) => {
    pending.delete(key);
    cache.set(key, bmp);
    while (cache.size > CACHE) { const k = cache.keys().next().value!; cache.get(k)?.close(); cache.delete(k); }
    onReady();
  }, () => pending.delete(key));
}

/** The picture for frame n of a video, or null while it is being decoded (onReady fires when it is). */
export function videoFrame(vid: string, n: number): ImageBitmap | null {
  const a = blobs.get(vid);
  if (!a || n < 0 || n >= a.length) return null;
  const key = vid + ':' + n;
  const bmp = cache.get(key);
  // read ahead so playback doesn't wait
  for (let k = 1; k <= 8; k++) if (n + k < a.length) load(vid, n + k);
  if (bmp) { cache.delete(key); cache.set(key, bmp); return bmp; }
  load(vid, n);
  return null;
}

/**
 * Splits a video file into pictures at `fps`, scaled so the long side is at most `maxSide`.
 * `progress(done, total)` is called as it goes; `cancelled()` stops early.
 */
export async function splitVideo(file: Blob, fps: number, maxSide: number,
  progress: (done: number, total: number) => void, cancelled: () => boolean): Promise<{ frames: Blob[]; info: VideoInfo }> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('This video can’t be read here')); });
    const duration = v.duration;
    if (!isFinite(duration) || duration <= 0 || !v.videoWidth) throw new Error('This video can’t be read here');
    const total = Math.max(1, Math.floor(duration * fps + 1e-6));
    const s = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(1, Math.round(v.videoWidth * s)), h = Math.max(1, Math.round(v.videoHeight * s));
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
    const frames: Blob[] = [];
    for (let k = 0; k < total; k++) {
      if (cancelled()) break;
      // the middle of frame k, so rounding never shows the previous picture
      const t = Math.min(duration - 0.001, (k + 0.5) / fps);
      await new Promise<void>((res) => { v.onseeked = () => res(); v.currentTime = t; });
      g.drawImage(v, 0, 0, w, h);
      frames.push(await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 }));
      progress(k + 1, total);
    }
    return { frames, info: { frames: frames.length, w, h, duration } };
  } finally {
    URL.revokeObjectURL(url);
    v.removeAttribute('src'); v.load();
  }
}
