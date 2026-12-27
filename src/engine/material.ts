// Materials on flat objects: metal, glass, plastic… The light and shade follow the outline of the
// object it sits under, as if the object were softly rounded towards its edges.

import { Obj } from '../model/types';
import { SKINS, isSkin, skinFiles, skinReady, folds } from './skins';

export const MATERIALS: [string, string][] = [['metal', 'Metal'], ['glass', 'Glass'], ['plastic', 'Plastic'], ['matte', 'Matte'], ['rubber', 'Rubber'], ['water', 'Water'],
  ['frosted', 'Translucent plastic'], ['gold', 'Gold'], ['copper', 'Copper'], ['chrome', 'Liquid chrome'], ['foil', 'Tinfoil'], ['wood', 'Wood'], ['cardboard', 'Cardboard'], ['polychrome', 'Polychrome']];

const LOOK: Record<string, { shade: number; spec: number; hard: number; clear: number; edge: number }> = {
  metal: { shade: 0.55, spec: 1, hard: 26, clear: 0, edge: 0 },
  glass: { shade: 0.12, spec: 1, hard: 40, clear: 0.8, edge: 0.75 },
  plastic: { shade: 0.35, spec: 0.85, hard: 14, clear: 0, edge: 0 },
  matte: { shade: 0.5, spec: 0, hard: 1, clear: 0, edge: 0 },
  rubber: { shade: 0.45, spec: 0.22, hard: 3, clear: 0, edge: 0 },
  water: { shade: 0.16, spec: 0.75, hard: 22, clear: 0.55, edge: 0.35 },
  frosted: { shade: 0.3, spec: 0.75, hard: 9, clear: 0.42, edge: 0.3 },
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
export function applyMaterial(o: Obj, buf: OffscreenCanvasRenderingContext2D, scale: number, ox: number, oy: number, key: string, form: () => OffscreenCanvas, back?: DOMMatrix) {
  key += skinReady(o.props?.preset) ? 1 : 0;
  const had = kept.get(o.id), ov = had?.key === key ? had.ov : isSkin(o.props?.preset) ? skin(o, form(), scale, back ?? new DOMMatrix([1 / scale, 0, 0, 1 / scale, -ox / scale, -oy / scale])) : shading(o, form(), scale, ox, oy);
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

const LIN = new Float32Array(256).map((_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
const SRGB = new Uint8Array(4097).map((_, i) => { const v = i / 4096; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); });
const out8 = (v: number) => SRGB[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096) | 0];

/** Cardboard, wood, gold and so on: the object gets the material's own colour, bumps and reflections. `back` goes from the picture to the object. */
function skin(o: Obj, pic: OffscreenCanvas, scale: number, back: DOMMatrix): Overlay {
  const p = o.props ?? {}, S = SKINS[p.preset], F = skinFiles(p.preset), W = pic.width, H = pic.height;
  if (!F) return { light: new OffscreenCanvas(1, 1), cut: null };
  const wavy = p.preset === 'chrome' || p.preset === 'polychrome', q = Math.min(1, (wavy ? 1000 : 1500) / Math.max(W, H));
  const w = Math.max(1, Math.round(W * q)), h = Math.max(1, Math.round(H * q));
  const small = new OffscreenCanvas(w, h), g = small.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(pic, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h), d = img.data, n = w * h, hgt = new Float32Array(n);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (d[i * 4 + 3]) { hgt[i] = d[i * 4 + 3] / 255; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const res = g.createImageData(w, h), A = res.data, force = (p.strength ?? 1) * o.opacity, own = p.own ?? S.own, flow = p.flow ?? 0, tile = Math.max(0.02, p.tile ?? 1);
  const depth = Math.max(2, (p.depth ?? 60) * scale * q), r = Math.max(1, Math.round(depth / 2.2)), steep = depth * 1.5;
  if (x1 >= 0) blur(hgt, w, h, r);
  // from a pixel here to the object's own coordinates, and which way its sides point
  const a = back.a / q, b = back.b / q, c = back.c / q, e = back.d / q, inv = back.inverse(), ax = Math.hypot(inv.a, inv.b) || 1, ay = Math.hypot(inv.c, inv.d) || 1;
  const ux = inv.a / ax, uy = inv.b / ax, vx = inv.c / ay, vy = inv.d / ay;
  const turn = ((p.light ?? 225) - 225) * Math.PI / 180, ct = Math.cos(turn), st = Math.sin(turn), ang = (p.light ?? 225) * Math.PI / 180, lx = Math.cos(ang) * 0.62, ly = Math.sin(ang) * 0.62, lz = 0.78;
  const col = [1, 3, 5].map((k) => LIN[parseInt(S.color.slice(k, k + 2), 16)]), P = F.pic, B = F.bumps, M = F.ball, bw = B ? B.w / 3 : 0, size = 600 * tile / S.rep, bend = 620 * tile;
  // the folds of liquid chrome: their height at every pixel, sloped below
  let wave: Float32Array | null = null;
  const amp = p.preset === 'chrome' ? 0.3 : 0.1, wl = 230 * tile;
  if (wavy && x1 >= 0) {
    wave = new Float32Array(n);
    for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
      wave[y * w + x] = folds((a * x + c * y + back.e) / wl, (b * x + e * y + back.f) / wl, 0.5, flow);
    }
  }
  const slope = wave ? amp * wl / Math.max(1e-6, Math.hypot(a, b)) * (p.preset === 'chrome' ? 1.6 : 1) : 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w + x, j = i * 4;
    if (!d[j + 3]) continue;
    const X = a * x + c * y + back.e, Y = b * x + e * y + back.f, L = i - (x ? 1 : 0), R = i + (x < w - 1 ? 1 : 0), U = i - (y ? w : 0), D = i + (y < h - 1 ? w : 0);
    let nx = -(hgt[R] - hgt[L]) * steep, ny = -(hgt[D] - hgt[U]) * steep;
    if (wave) { nx -= (wave[R] - wave[L]) * slope; ny -= (wave[D] - wave[U]) * slope; }
    // even a flat sheet of metal isn't perfectly flat, so its reflections bend a little
    if (S.metal && p.preset !== 'chrome') { const bx = Math.sin(X / bend * 2.1 + 0.6) * 0.42, by = Math.sin(Y / bend * 2.3 + X / bend * 0.5) * 0.42; nx += bx; ny += by; }
    let u = 0, v = 0, gl = 1;
    if (P || B) { u = X / size; v = Y / size; u -= Math.floor(u); v -= Math.floor(v); }
    if (B) {
      const k = (((v * B.h) | 0) * B.w + ((u * bw) | 0)) * 4, tx = (B.d[k] / 127.5 - 1) * 1.15, ty = -(B.d[k + bw * 4] / 127.5 - 1) * 1.15;
      nx += tx * ux + ty * vx; ny += tx * uy + ty * vy; gl = 1 - B.d[k + bw * 8] / 255;
    }
    const m = Math.hypot(nx, ny, 1); nx /= m; ny /= m; const nz = 1 / m;
    // colour of the material, over the colour that was there
    let cr = col[0], cg = col[1], cb = col[2];
    if (P) { const k = (((v * P.h) | 0) * P.w + ((u * P.w) | 0)) * 4; cr = LIN[P.d[k]]; cg = LIN[P.d[k + 1]]; cb = LIN[P.d[k + 2]]; }
    if (p.preset === 'polychrome') { const t = rainbow(X / wl, Y / wl, nx, ny, wave![i], flow); cr = t[0]; cg = t[1]; cb = t[2]; }
    const sr = LIN[d[j]], sg = LIN[d[j + 1]], sb = LIN[d[j + 2]];
    if (own < 1) { cr = sr + (cr - sr) * own; cg = sg + (cg - sg) * own; cb = sb + (cb - sb) * own; }
    const rx = nx * ct + ny * st, ry = ny * ct - nx * st, k = ((Math.min(M.h - 1, (ry * 0.5 + 0.5) * M.h) | 0) * M.w + (Math.min(M.w - 1, (rx * 0.5 + 0.5) * M.w) | 0)) * 4;
    if (p.preset === 'polychrome') {
      const s = LIN[M.d[k + 1]], lit = 0.62 + s * 0.55, hi = Math.pow(s, 3) * 0.55; cr = cr * lit + hi; cg = cg * lit + hi; cb = cb * lit + hi;
    } else if (S.metal) { const edge = Math.pow(1 - nz, 4); cr = (cr + (1 - cr) * edge) * LIN[M.d[k]] * 1.25; cg = (cg + (1 - cg) * edge) * LIN[M.d[k + 1]] * 1.25; cb = (cb + (1 - cb) * edge) * LIN[M.d[k + 2]] * 1.25; } else {
      const lit = Math.max(0.12, 1 + (nx * lx + ny * ly + nz * lz - lz) * 1.15), sh = p.preset === 'wood' ? LIN[M.d[k + 1]] * 0.09 * gl : 0;
      cr = cr * lit + sh; cg = cg * lit + sh; cb = cb * lit + sh;
    }
    A[j] = out8(cr); A[j + 1] = out8(cg); A[j + 2] = out8(cb); A[j + 3] = 255 * force;
  }
  g.putImageData(res, 0, 0);
  return { light: small, cut: null };
}

const hue = [0, 0, 0];
/** Colour of the polychrome sheen, from the place and the way the surface faces. */
function rainbow(x: number, y: number, nx: number, ny: number, wave: number, flow: number) {
  const t = (x * 0.22 + y * 0.34 + nx * 0.55 + ny * 0.4 + wave * 0.9 + flow) * 6.2832;
  for (let k = 0; k < 3; k++) { const v = 0.5 + 0.5 * Math.cos(t - k * 2.0944); hue[k] = 0.06 + 0.94 * v * v; }
  return hue;
}
