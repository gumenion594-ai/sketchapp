// Fill bucket: fills the area of similar colour around a point, looking at the whole
// visible picture, and paints the fill into the selected Drawing. Plain flood fill, no AI.

import { TileLayer } from './tiles';

export interface FillPaint {
  kind: 'color' | 'gradient';
  color: string;
  color2?: string;
  /** gradient start/end in document coordinates */
  from?: { x: number; y: number };
  to?: { x: number; y: number };
}

/**
 * Builds a mask (1 = fill) of the region connected to (sx, sy) whose colour is within `tol` (0..255).
 * The mask is grown by `grow` pixels so the fill tucks under anti-aliased line edges.
 */
export function floodMask(img: ImageData, sx: number, sy: number, tol: number, grow: number) {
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
  // grow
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
  return { mask, w, h, x0, y0, x1, y1, count };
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
    g.addColorStop(0, paint.color);
    g.addColorStop(1, paint.color2 || paint.color);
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
