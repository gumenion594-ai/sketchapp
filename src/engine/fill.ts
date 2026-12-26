// Fill bucket: fills the area of similar colour around a point, looking at the whole
// visible picture, and paints the fill into the selected Drawing. Plain flood fill, no AI.

import { TileLayer } from './tiles';

export interface FillPaint {
  kind: 'color' | 'gradient';
  color: string;
  /** gradient: every colour with its place from 0 to 1 */
  stops?: [number, string][];
  /** gradient start/end in document coordinates */
  from?: { x: number; y: number };
  to?: { x: number; y: number };
}

/**
 * Builds a mask (1 = fill) of the region connected to (sx, sy) whose colour is within `tol` (0..255).
 * The mask is grown by `grow` pixels so the fill tucks under anti-aliased line edges.
 */
export function floodMask(img: ImageData, sx: number, sy: number, tol: number, grow: number, gap = 0) {
  if (gap > 0) {
    const closed = closedFlood(img, sx, sy, tol, Math.round(gap / 2));
    if (closed) return growMask(closed, img.width, img.height, grow);
  }
  return plainFlood(img, sx, sy, tol, grow);
}

/** Within `tol` of the seed colour. */
function sameAs(img: ImageData, sx: number, sy: number, tol: number) {
  const d = img.data, i0 = (sy * img.width + sx) * 4;
  const r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], a0 = d[i0 + 3];
  return (i: number) => {
    const j = i * 4;
    return Math.abs(d[j] - r0) <= tol && Math.abs(d[j + 1] - g0) <= tol && Math.abs(d[j + 2] - b0) <= tol && Math.abs(d[j + 3] - a0) <= tol;
  };
}

/**
 * Close gaps: the lines are thickened by r (a chamfer distance map), the area is flooded inside the
 * thickened lines, so it can't slip through openings narrower than 2r, and then it is spread back
 * out by r up to the real lines. Returns null when the tap is inside a thickened line (a spot too
 * narrow for gap closing), so the plain fill is used there.
 */
function closedFlood(img: ImageData, sx: number, sy: number, tol: number, r: number) {
  const w = img.width, h = img.height, n = w * h;
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  const same = sameAs(img, sx, sy, tol);
  // distance to the nearest line pixel (3/4 chamfer, so 3 = one pixel)
  const BIG = 65000, dist = new Uint16Array(n);
  for (let i = 0; i < n; i++) dist[i] = same(i) ? BIG : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; let v = dist[i]; if (!v) continue;
    if (x > 0) v = Math.min(v, dist[i - 1] + 3);
    if (y > 0) { v = Math.min(v, dist[i - w] + 3); if (x > 0) v = Math.min(v, dist[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, dist[i - w + 1] + 4); }
    dist[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; let v = dist[i]; if (!v) continue;
    if (x < w - 1) v = Math.min(v, dist[i + 1] + 3);
    if (y < h - 1) { v = Math.min(v, dist[i + w] + 3); if (x < w - 1) v = Math.min(v, dist[i + w + 1] + 4); if (x > 0) v = Math.min(v, dist[i + w - 1] + 4); }
    dist[i] = v;
  }
  const R = r * 3, s0 = sy * w + sx;
  if (dist[s0] <= R) return null;
  // flood through pixels further than r from any line, then spread back r steps over same-colour pixels
  const mask = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  mask[s0] = 1; queue[tail++] = s0;
  const visit = (j: number, ok: boolean) => { if (ok && !mask[j]) { mask[j] = 1; queue[tail++] = j; } };
  while (head < tail) {
    const i = queue[head++], x = i % w;
    if (x > 0) visit(i - 1, dist[i - 1] > R); if (x < w - 1) visit(i + 1, dist[i + 1] > R);
    if (i >= w) visit(i - w, dist[i - w] > R); if (i < n - w) visit(i + w, dist[i + w] > R);
  }
  // spread back out in rings, one pixel per step
  let from = 0, to = tail;
  for (let step = 0; step < r + 1 && from < to; step++) {
    for (let k = from; k < to; k++) {
      const i = queue[k], x = i % w;
      if (x > 0) visit(i - 1, dist[i - 1] > 0); if (x < w - 1) visit(i + 1, dist[i + 1] > 0);
      if (i >= w) visit(i - w, dist[i - w] > 0); if (i < n - w) visit(i + w, dist[i + w] > 0);
    }
    from = to; to = tail;
  }
  let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
  for (let i = 0; i < n; i++) if (mask[i]) { count++; const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return count ? { mask, w, h, x0, y0, x1, y1, count } : null;
}

function plainFlood(img: ImageData, sx: number, sy: number, tol: number, grow: number) {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  const i0 = (sy * w + sx) * 4;
  const r0 = data[i0], g0 = data[i0 + 1], b0 = data[i0 + 2], a0 = data[i0 + 3];
  const same = (i: number) => {
    const j = i * 4;
    return Math.abs(data[j] - r0) <= tol && Math.abs(data[j + 1] - g0) <= tol &&
      Math.abs(data[j + 2] - b0) <= tol && Math.abs(data[j + 3] - a0) <= tol;
  };
  const stack = [sx, sy];
  let x0 = sx, x1 = sx, y0 = sy, y1 = sy, count = 0;
  while (stack.length) {
    const y = stack.pop()!, x = stack.pop()!;
    let l = x;
    while (l >= 0 && !mask[y * w + l] && same(y * w + l)) l--;
    l++;
    let r = x;
    while (r < w && !mask[y * w + r] && same(y * w + r)) r++;
    r--;
    if (r < l) continue;
    for (let i = l; i <= r; i++) mask[y * w + i] = 1;
    count += r - l + 1;
    if (l < x0) x0 = l; if (r > x1) x1 = r; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= h) continue;
      let i = l;
      while (i <= r) {
        while (i <= r && (mask[ny * w + i] || !same(ny * w + i))) i++;
        if (i > r) break;
        stack.push(i, ny);
        while (i <= r && !mask[ny * w + i] && same(ny * w + i)) i++;
      }
    }
  }
  if (!count) return null;
  return growMask({ mask, w, h, x0, y0, x1, y1, count }, w, h, grow);
}

type FloodMask = { mask: Uint8Array; w: number; h: number; x0: number; y0: number; x1: number; y1: number; count: number };

function growMask(m: FloodMask, w: number, h: number, grow: number): FloodMask {
  let { mask, x0, y0, x1, y1 } = m;
  for (let g = 0; g < grow; g++) {
    const src = mask.slice();
    for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
        if (src[y * w + x]) continue;
        if ((x > 0 && src[y * w + x - 1]) || (x < w - 1 && src[y * w + x + 1]) ||
          (y > 0 && src[(y - 1) * w + x]) || (y < h - 1 && src[(y + 1) * w + x])) mask[y * w + x] = 1;
      }
    }
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);
  }
  return { mask, w, h, x0, y0, x1, y1, count: m.count };
}

/**
 * Paints the masked region into a drawing layer.
 * `ox, oy` is the document position of the mask's pixel (0,0); `objX, objY` the drawing's offset.
 */
export function paintMask(
  layer: TileLayer, m: NonNullable<ReturnType<typeof floodMask>>, ox: number, oy: number,
  objX: number, objY: number, paint: FillPaint, beforeTouch: (key: string, existed: boolean) => void,
) {
  const bw = m.x1 - m.x0 + 1, bh = m.y1 - m.y0 + 1;
  const c = new OffscreenCanvas(bw, bh);
  const ctx = c.getContext('2d')!;
  // mask as alpha
  const img = ctx.createImageData(bw, bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      if (m.mask[(y + m.y0) * m.w + x + m.x0]) img.data[(y * bw + x) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  // c's pixel (0,0) is at document (ox + x0, oy + y0)
  const docX = ox + m.x0, docY = oy + m.y0;
  if (paint.kind === 'gradient' && paint.from && paint.to) {
    const g = ctx.createLinearGradient(paint.from.x - docX, paint.from.y - docY, paint.to.x - docX, paint.to.y - docY);
    for (const [t, c] of paint.stops ?? [[0, paint.color]] as [number, string][]) g.addColorStop(t, c);
    ctx.fillStyle = g;
  } else ctx.fillStyle = paint.color;
  ctx.fillRect(0, 0, bw, bh);
  // into the layer (layer coords = doc - obj offset)
  const lx = docX - objX, ly = docY - objY;
  const existing = new Set(layer.tiles.keys());
  layer.forRect(lx, ly, lx + bw, ly + bh, true, (tctx, _tx, _ty, key) => {
    beforeTouch(key, existing.has(key));
    tctx.drawImage(c, lx, ly);
  });
}
