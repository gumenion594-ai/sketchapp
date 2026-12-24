// Extract lines: turns a picture into line art with classic edge detection (Canny). No AI: the same
// picture and settings always give the same lines.

export interface LineOptions {
  /** 0..1: how weak an edge may be and still become a line. */
  detail: number;
  thickness: number;
  /** Blur before looking for edges, px. */
  smoothing: number;
  /** Lines with fewer pixels are dropped. */
  speck: number;
  color: string;
}

export const LINE_DEFAULTS: LineOptions = { detail: 0.5, thickness: 2, smoothing: 1.6, speck: 24, color: '#000000' };

export function extractLines(src: OffscreenCanvas, o: LineOptions): OffscreenCanvas {
  const w = src.width, h = src.height, n = w * h;
  const soft = new OffscreenCanvas(w, h), sg = soft.getContext('2d', { willReadFrequently: true })!;
  if (o.smoothing > 0) sg.filter = `blur(${o.smoothing}px)`;
  sg.drawImage(src, 0, 0);
  const d = sg.getImageData(0, 0, w, h).data;
  // strongest colour change at each pixel (so red on green of the same brightness still counts)
  const mag = new Float32Array(n), dir = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    let best = 0, bx = 0, by = 0;
    for (let c = 0; c < 4; c++) {
      const v = (dx: number, dy: number) => d[(i + dy * w + dx) * 4 + c];
      const gx = v(1, -1) + 2 * v(1, 0) + v(1, 1) - v(-1, -1) - 2 * v(-1, 0) - v(-1, 1);
      const gy = v(-1, 1) + 2 * v(0, 1) + v(1, 1) - v(-1, -1) - 2 * v(0, -1) - v(1, -1);
      const m = gx * gx + gy * gy;
      if (m > best) { best = m; bx = gx; by = gy; }
    }
    mag[i] = Math.sqrt(best);
    const a = (Math.atan2(by, bx) * 180 / Math.PI + 180) % 180;
    dir[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
  }
  const off = [1, w + 1, w, w - 1];
  const hi = 300 * Math.pow(0.05, o.detail), lo = hi * 0.4;
  // keep only ridges, then follow strong lines through their weaker parts
  const st = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, m = mag[i];
    if (m >= lo && m >= mag[i + off[dir[i]]] && m > mag[i - off[dir[i]]]) st[i] = m >= hi ? 2 : 1;
  }
  const line = new Uint8Array(n), stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (st[s] !== 2 || line[s]) continue;
    const comp = [s];
    line[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (st[j] && !line[j]) { line[j] = 1; comp.push(j); stack.push(j); }
    }
    if (comp.length < o.speck) for (const i of comp) { line[i] = 0; st[i] = 0; }
  }
  // thickness: how far each pixel is from a line
  const dist = new Float32Array(n).fill(1e6);
  for (let i = 0; i < n; i++) if (line[i]) dist[i] = 0;
  for (let y = 1; y < h; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; dist[i] = Math.min(dist[i], dist[i - 1] + 1, dist[i - w] + 1, dist[i - w - 1] + 1.41, dist[i - w + 1] + 1.41); }
  for (let y = h - 2; y >= 0; y--) for (let x = w - 2; x > 0; x--) { const i = y * w + x; dist[i] = Math.min(dist[i], dist[i + 1] + 1, dist[i + w] + 1, dist[i + w + 1] + 1.41, dist[i + w - 1] + 1.41); }
  const out = new OffscreenCanvas(w, h), og = out.getContext('2d')!;
  const img = og.createImageData(w, h), c = parseInt(o.color.slice(1), 16);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, Math.min(1, o.thickness / 2 + 0.5 - dist[i]));
    if (!a) continue;
    img.data[i * 4] = c >> 16; img.data[i * 4 + 1] = (c >> 8) & 255; img.data[i * 4 + 2] = c & 255; img.data[i * 4 + 3] = a * 255;
  }
  og.putImageData(img, 0, 0);
  return out;
}
