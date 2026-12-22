// Clean curves: turns a wobbly freehand stroke into the smoothest curve that still follows it.
//
// The stroke is resampled evenly, split at its sharp corners, and each piece is replaced by the
// curve whose bend changes as little as possible (a penalised spline) while staying within a
// tolerance of what was drawn. Plain geometry: the same stroke always gives the same curve.

export interface CurvePt { x: number; y: number; p: number }

/** Smooths evenly spaced values: minimises sum w(z-y)^2 + lambda * (third differences of z)^2. */
function smooth(cols: number[][], w: number[], lambda: number): number[][] {
  const n = w.length, B = 3;
  // band[k][i] = A[i][i+k] of the symmetric matrix W + lambda * D'D
  const band = Array.from({ length: B + 1 }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) band[0][i] = w[i];
  const c = [-1, 3, -3, 1];
  for (let r = 0; r + B < n; r++) for (let a = 0; a <= B; a++) for (let b = a; b <= B; b++) band[b - a][r + a] += lambda * c[a] * c[b];
  // LDL' factorisation in place (band[0] = D, band[k][i] = L[i+k][i])
  for (let i = 0; i < n; i++) {
    const d = band[0][i];
    const l = [0, 0, 0, 0];
    for (let k = 1; k <= B && i + k < n; k++) l[k] = band[k][i] / d;
    for (let a = 1; a <= B && i + a < n; a++) for (let b = a; b <= B && i + b < n; b++) band[b - a][i + a] -= l[a] * l[b] * d;
    for (let k = 1; k <= B; k++) band[k][i] = l[k];
  }
  return cols.map((y) => {
    const z = y.map((v, i) => v * w[i]);
    for (let i = 0; i < n; i++) for (let k = 1; k <= B && i + k < n; k++) z[i + k] -= band[k][i] * z[i];
    for (let i = n - 1; i >= 0; i--) {
      z[i] /= band[0][i];
      for (let k = 1; k <= B && i + k < n; k++) z[i] -= band[k][i] * z[i + k];
    }
    return z;
  });
}

/** Points at even distances along the stroke, about `step` apart. */
function resample(pts: CurvePt[], step: number): CurvePt[] {
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const len = at[at.length - 1];
  const n = Math.max(2, Math.round(len / step));
  const out: CurvePt[] = [];
  let j = 1;
  for (let i = 0; i <= n; i++) {
    const d = (len * i) / n;
    while (j < pts.length - 1 && at[j] < d) j++;
    const a = pts[j - 1], b = pts[j], t = at[j] > at[j - 1] ? Math.min(1, (d - at[j - 1]) / (at[j] - at[j - 1])) : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: a.p + (b.p - a.p) * t });
  }
  return out;
}

/** Best straight line through q[i0..i1]: a point on it, its direction (the way the stroke goes). */
function line(q: CurvePt[], i0: number, i1: number) {
  let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
  const n = i1 - i0 + 1;
  for (let i = i0; i <= i1; i++) { mx += q[i].x / n; my += q[i].y / n; }
  for (let i = i0; i <= i1; i++) { const dx = q[i].x - mx, dy = q[i].y - my; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  let ux = Math.cos(a), uy = Math.sin(a);
  if (ux * (q[i1].x - q[i0].x) + uy * (q[i1].y - q[i0].y) < 0) { ux = -ux; uy = -uy; }
  return { mx, my, ux, uy };
}

/**
 * Sharp corners: places where two straight lines meeting at an angle explain the stroke clearly
 * better than one smooth bend does, whose sides are straight, and that turn as much close up as from further away (a bend
 * turns less the closer you look). This keeps tight bends, waves and hand shake out.
 */
function corners(q: CurvePt[], arm: number): { i: number; x: number; y: number }[] {
  const n = q.length;
  // least-squares fits over the window -a..a; s runs from -1 to 1
  const basis = (a: number, fs: ((s: number) => number)[]) => {
    const S = Array.from({ length: a * 2 + 1 }, (_, k) => k / a - 1);
    const out: number[][] = [];
    for (const f of fs) { // Gram-Schmidt
      const v = S.map(f);
      for (const o of out) { const d = v.reduce((t, a, i) => t + a * o[i], 0); o.forEach((a, i) => { v[i] -= d * a; }); }
      const l = Math.sqrt(v.reduce((t, a) => t + a * a, 0));
      out.push(v.map((a) => a / l));
    }
    return out;
  };
  const half = Math.max(3, Math.round(arm / 2));
  const LINES = [() => 1, (s: number) => s, (s: number) => Math.abs(s)];
  const two = basis(arm, LINES), twoNear = basis(half, LINES);
  const CUBIC = [() => 1, (s: number) => s, (s: number) => s * s, (s: number) => s * s * s];
  const bend = basis(arm, CUBIC), px = arm * Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
  const fitted = (v: number[], b: number[][]) => {
    const r = v.map(() => 0);
    for (const o of b) { const d = v.reduce((t, a, i) => t + a * o[i], 0); o.forEach((a, i) => { r[i] += d * a; }); }
    return r;
  };
  const sq = (v: number[], f: number[]) => v.reduce((t, a, i) => t + (a - f[i]) ** 2, 0);
  const angle = (fx: number[], fy: number[], m: number) => {
    const ax = fx[m] - fx[0], ay = fy[m] - fy[0], bx = fx[m * 2] - fx[m], by = fy[m * 2] - fy[m];
    return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  };
  const c = q.map((p, i) => {
    if (i < arm || i >= n - arm) return null;
    const w = q.slice(i - arm, i + arm + 1), xs = w.map((v) => v.x - p.x), ys = w.map((v) => v.y - p.y);
    const fx = fitted(xs, two), fy = fitted(ys, two), turn = angle(fx, fy, arm);
    if (turn < CORNER.angle) return null;
    const xn = xs.slice(arm - half, arm + half + 1), yn = ys.slice(arm - half, arm + half + 1);
    const nx = fitted(xn, twoNear), ny = fitted(yn, twoNear);
    if (angle(nx, ny, half) < 0.75 * turn) return null;
    if (Math.sqrt((sq(xs, fx) + sq(ys, fy)) / xs.length) > CORNER.bow * px) return null; // the sides are not straight
    const ratio = (sq(xs, fx) + sq(ys, fy)) / (sq(xs, fitted(xs, bend)) + sq(ys, fitted(ys, bend)) + 1e-9);
    return ratio > CORNER.ratio ? null : { i, x: p.x + fx[arm], y: p.y + fy[arm], ratio };
  });
  return c.filter((v, i) => {
    if (!v) return false;
    for (let k = Math.max(0, i - arm); k <= Math.min(n - 1, i + arm); k++) { const o = c[k]; if (o && (o.ratio < v.ratio || (o.ratio === v.ratio && k < i))) return false; }
    return true;
  }) as { i: number; x: number; y: number }[];
}
const CORNER = { angle: 0.8, ratio: 0.55, bow: 0.03 };

/** The smoothest version of `seg` whose average distance from it is at most `tol`. */
function fit(seg: CurvePt[], tol: number, closed: boolean): CurvePt[] {
  const m = seg.length;
  if (m < 5) return seg;
  let src = seg, from = 0;
  if (closed) {
    // share out the small gap between the ends, then go round the loop on both sides so the join is smooth too
    const gx = seg[0].x - seg[m - 1].x, gy = seg[0].y - seg[m - 1].y;
    const loop = seg.map((p, i) => { const k = i / (m - 1) - 0.5; return { x: p.x + gx * k, y: p.y + gy * k, p: p.p }; }).slice(0, -1);
    src = [...loop, ...loop, ...loop, loop[0]]; from = m - 1;
  }
  const ox = src[0].x, oy = src[0].y;
  const xs = src.map((p) => p.x - ox), ys = src.map((p) => p.y - oy);
  const w = src.map(() => 1);
  // the ends (and corners) stay where they were drawn, so lines still meet
  if (!closed) { w[0] = 1e5; w[m - 1] = 1e5; }
  const run = (e: number) => {
    const [x, y] = smooth([xs, ys], w, Math.pow(10, e));
    let s = 0;
    for (let i = from; i < from + m; i++) s += (x[i] - xs[i]) ** 2 + (y[i] - ys[i]) ** 2;
    return { x, y, err: Math.sqrt(s / m) };
  };
  let lo = -2, hi = 11, best = run(hi);
  if (best.err > tol) {
    best = run(lo);
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2, r = run(mid);
      if (r.err <= tol) { lo = mid; best = r; } else hi = mid;
    }
  }
  const out = seg.map((p, i) => ({ x: best.x[from + i] + ox, y: best.y[from + i] + oy, p: p.p }));
  if (closed) { out[m - 1].x = out[0].x; out[m - 1].y = out[0].y; }
  return out;
}

/**
 * @param amount 0..1: 0 only takes out the shake, 1 leaves one sweeping curve
 * @param keepCorners sharp turns stay sharp instead of being rounded off
 */
export function cleanCurve(raw: CurvePt[], amount: number, keepCorners: boolean): CurvePt[] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
  raw.forEach((p, i) => {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    if (i) len += Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y);
  });
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (raw.length < 4 || diag < 6) return raw; // a dot or a tick: nothing to clean
  const step = Math.max(1, len / 600);
  const q = resample(raw, step), n = q.length;
  // loops and scribbles have detail much smaller than their overall size, so they get less tolerance
  const size = diag * Math.min(1, (2.3 * diag) / len);
  const tol = Math.max(0.4, size * (0.005 + 0.05 * amount * amount));
  // pressure changes stay, without their jitter
  const ps = smooth([q.map((p) => p.p)], q.map(() => 1), 200)[0];
  q.forEach((p, i) => { p.p = Math.max(0.01, Math.min(1, ps[i])); });

  const arm = Math.max(4, Math.round(Math.max(8, size * 0.1) / step));
  const found = keepCorners ? corners(q, arm) : [];
  for (const c of found) { q[c.i].x = c.x; q[c.i].y = c.y; } // sharpen the tip
  const cs = found.map((c) => c.i);
  const gap = Math.hypot(q[0].x - q[n - 1].x, q[0].y - q[n - 1].y);
  let joinTurn = Math.PI;
  if (n > arm * 2) { const a = line(q, n - 1 - arm, n - 1), b = line(q, 0, arm); joinTurn = Math.abs(Math.atan2(a.ux * b.uy - a.uy * b.ux, a.ux * b.ux + a.uy * b.uy)); }
  const closed = !cs.length && len > diag * 1.8 && gap < Math.max(4, diag * 0.05) && (!keepCorners || joinTurn < 1);

  const cuts = [0, ...cs, n - 1];
  const out: CurvePt[] = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const seg = fit(q.slice(cuts[c], cuts[c + 1] + 1), tol, closed);
    // fill in between the points (Catmull-Rom) so big strokes have no flat facets
    const sub = Math.max(1, Math.ceil(step / 2));
    for (let i = 0; i + 1 < seg.length; i++) {
      const a = seg[i - 1] ?? (closed ? seg[seg.length - 2] : seg[i]), b = seg[i], d = seg[i + 1], e = seg[i + 2] ?? (closed ? seg[1] : d);
      for (let k = 0; k < sub; k++) {
        const t = k / sub, t2 = t * t, t3 = t2 * t;
        const mix = (A: number, B: number, D: number, E: number) => 0.5 * (2 * B + (D - A) * t + (2 * A - 5 * B + 4 * D - E) * t2 + (3 * B - A - 3 * D + E) * t3);
        out.push({ x: mix(a.x, b.x, d.x, e.x), y: mix(a.y, b.y, d.y, e.y), p: b.p + (d.p - b.p) * t });
      }
    }
    if (c + 2 === cuts.length) out.push(seg[seg.length - 1]);
  }
  return out;
}
