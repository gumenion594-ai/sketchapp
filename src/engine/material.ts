// Materials on flat objects: metal, glass, plastic… The light and shade follow the outline of the
// object it sits under, as if the object were softly rounded towards its edges.

import { Obj } from '../model/types';

export const MATERIALS: [string, string][] = [['metal', 'Metal'], ['glass', 'Glass'], ['plastic', 'Plastic'], ['matte', 'Matte'], ['rubber', 'Rubber'], ['water', 'Water']];

const LOOK: Record<string, { shade: number; spec: number; hard: number; clear: number; edge: number }> = {
  metal: { shade: 0.55, spec: 1, hard: 26, clear: 0, edge: 0 },
  glass: { shade: 0.12, spec: 1, hard: 40, clear: 0.8, edge: 0.75 },
  plastic: { shade: 0.35, spec: 0.85, hard: 14, clear: 0, edge: 0 },
  matte: { shade: 0.5, spec: 0, hard: 1, clear: 0, edge: 0 },
  rubber: { shade: 0.45, spec: 0.22, hard: 3, clear: 0, edge: 0 },
  water: { shade: 0.16, spec: 0.75, hard: 22, clear: 0.55, edge: 0.35 },
};

function blur(a: Float32Array, w: number, h: number, r: number) {
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = -r; x < w; x++) { if (x + r < w) s += a[o + x + r]; if (x - r - 1 >= 0) s -= a[o + x - r - 1]; if (x >= 0) t[o + x] = s / n; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y < h; y++) { if (y + r < h) s += t[(y + r) * w + x]; if (y - r - 1 >= 0) s -= t[(y - r - 1) * w + x]; if (y >= 0) a[y * w + x] = s / n; } }
  }
}

interface Overlay { light: OffscreenCanvas; cut: OffscreenCanvas | null }
const kept = new Map<string, { key: string; ov: Overlay }>();

/** `key` names everything the picture under it depends on, so the shading is only worked out once. */
export function applyMaterial(o: Obj, buf: OffscreenCanvasRenderingContext2D, scale: number, ox: number, oy: number, key: string, form: () => OffscreenCanvas) {
  const had = kept.get(o.id), ov = had?.key === key ? had.ov : shading(o, form(), scale, ox, oy);
  kept.delete(o.id); kept.set(o.id, { key, ov });
  if (kept.size > 12) kept.delete(kept.keys().next().value!);
  const W = buf.canvas.width, H = buf.canvas.height;
  buf.save();
  buf.setTransform(1, 0, 0, 1, 0, 0);
  buf.imageSmoothingQuality = 'high';
  if (ov.cut) { buf.globalCompositeOperation = 'destination-out'; buf.drawImage(ov.cut, 0, 0, W, H); }
  // glass and water keep their highlights even where the rest is see-through
  buf.globalCompositeOperation = ov.cut ? 'source-over' : 'source-atop';
  buf.drawImage(ov.light, 0, 0, W, H);
  buf.restore();
}

function shading(o: Obj, pic: OffscreenCanvas, scale: number, ox: number, oy: number): Overlay {
  const p = o.props ?? {}, L = LOOK[p.preset] ?? LOOK.metal, force = (p.strength ?? 1) * o.opacity;
  const W = pic.width, H = pic.height, q = Math.min(1, 760 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * q)), h = Math.max(1, Math.round(H * q));
  const small = new OffscreenCanvas(w, h), g = small.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(pic, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data, n = w * h, hgt = new Float32Array(n);
  for (let i = 0; i < n; i++) hgt[i] = d[i * 4 + 3] / 255;
  const depth = Math.max(2, (p.depth ?? 60) * scale * q), r = Math.max(1, Math.round(depth / 2.2));
  blur(hgt, w, h, r);
  const ang = (p.light ?? 225) * Math.PI / 180, lx = Math.cos(ang) * 0.66, ly = Math.sin(ang) * 0.66, lz = 0.75;
  const hl = Math.hypot(lx, ly, lz + 1), hx = lx / hl, hy = ly / hl, hz = (lz + 1) / hl;
  const add = g.createImageData(w, h), A = add.data, cut = L.clear ? g.createImageData(w, h) : null;
  const steep = depth * 1.5;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!d[i * 4 + 3]) continue;
    const gx = (hgt[i + (x < w - 1 ? 1 : 0)] - hgt[i - (x ? 1 : 0)]) * steep, gy = (hgt[i + (y < h - 1 ? w : 0)] - hgt[i - (y ? w : 0)]) * steep;
    const m = Math.hypot(gx, gy, 1), nx = -gx / m, ny = -gy / m, nz = 1 / m;
    const diff = nx * lx + ny * ly + nz * lz;
    let v = (diff - lz) * L.shade; // lighter towards the light, darker away from it, flat parts unchanged
    if (p.preset === 'metal' || !p.preset) {
      // reflections: bright and dark bands that bend with the surface and lie across flat parts
      const sx = (x / q - ox) / scale, sy = (y / q - oy) / scale;
      v += 0.34 * Math.sin((sy * 0.9 + sx * 0.45) / Math.max(20, p.bands ?? 160) * 6.283 + ny * 7 + nx * 3);
    } else if (p.preset === 'water') { const sx = (x / q - ox) / scale, sy = (y / q - oy) / scale; v += 0.14 * Math.sin(sy / 17 + Math.sin(sx / 41) * 2.2) * Math.sin(sx / 53 + sy / 90); }
    v += L.spec * Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz) - (nz > 0.995 ? 0.02 : 0), L.hard) * (1 - nz) * 2.2;
    v += L.edge * Math.max(0, 1 - nz * 1.15);
    v *= force;
    const j = i * 4, c = v > 0 ? 255 : 0;
    A[j] = A[j + 1] = A[j + 2] = c; A[j + 3] = Math.min(230, Math.abs(v) * 255);
    if (cut) cut.data[j + 3] = Math.max(0, L.clear * force * nz) * 255;
  }
  const out = (i: ImageData) => { const c = new OffscreenCanvas(w, h); c.getContext('2d')!.putImageData(i, 0, 0); return c; };
  const light = out(add);
  if (cut) { const k = light.getContext('2d')!; k.globalCompositeOperation = 'destination-in'; k.drawImage(out(img), 0, 0); }
  return { light, cut: cut && out(cut) };
}
