// The grid of the Pixel pen: big square or hexagonal "pixels". The grid belongs to the
// Drawing (it starts at its top left corner), so what is already drawn always fits it.

export interface GridCells { size: number; hex: boolean; /** Pen width, in pixels of the grid. */ wide: number }
/** Square: column and row. Hexagon (point up): axial coordinates. */
export interface Cell { q: number; r: number }

const S3 = Math.sqrt(3);
export const cellKey = (c: Cell) => c.q + ',' + c.r;

export function cellAt(g: GridCells, x: number, y: number): Cell {
  if (!g.hex) return { q: Math.floor(x / g.size), r: Math.floor(y / g.size) };
  const R = g.size / S3, r = (y - R / 2) / (1.5 * R), q = x / g.size - 0.5 - r / 2;
  return roundHex(q, r);
}

function roundHex(q: number, r: number): Cell {
  const s = -q - r;
  let a = Math.round(q), b = Math.round(r);
  const c = Math.round(s), da = Math.abs(a - q), db = Math.abs(b - r), dc = Math.abs(c - s);
  if (da > db && da > dc) a = -b - c; else if (db > dc) b = -a - c;
  return { q: a, r: b };
}

export function cellCentre(g: GridCells, c: Cell): { x: number; y: number } {
  if (!g.hex) return { x: (c.q + 0.5) * g.size, y: (c.r + 0.5) * g.size };
  const R = g.size / S3;
  return { x: (c.q + c.r / 2 + 0.5) * g.size, y: (1.5 * c.r + 0.5) * R };
}

/** The pixels under the pen, for its width. */
export function cellsUnder(g: GridCells, x: number, y: number): Cell[] {
  const out: Cell[] = [], n = Math.max(1, Math.round(g.wide));
  if (!g.hex) {
    const q0 = Math.round(x / g.size - n / 2), r0 = Math.round(y / g.size - n / 2);
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) out.push({ q: q0 + q, r: r0 + r });
    return out;
  }
  const c = cellAt(g, x, y), k = Math.floor(n / 2);
  for (let q = -k; q <= k; q++) for (let r = Math.max(-k, -q - k); r <= Math.min(k, -q + k); r++) out.push({ q: c.q + q, r: c.r + r });
  return out;
}

/** The pixels a line from a to b goes through, without a. */
export function cellLine(g: GridCells, a: Cell, b: Cell): Cell[] {
  const dq = b.q - a.q, dr = b.r - a.r;
  const n = g.hex ? Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) : Math.max(Math.abs(dq), Math.abs(dr));
  const out: Cell[] = [];
  for (let i = 1; i <= n; i++) {
    const q = a.q + (dq * i) / n, r = a.r + (dr * i) / n;
    out.push(g.hex ? roundHex(q + 1e-6, r + 2e-6) : { q: Math.round(q), r: Math.round(r) });
  }
  return out;
}

/** Drops the corner pixels that make a thin line look bumpy. */
export function neatLine(g: GridCells, path: Cell[]): Cell[] {
  const near = (a: Cell, b: Cell) => (g.hex ? Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r)) : Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r))) <= 1;
  const out: Cell[] = [];
  path.forEach((c, i) => {
    const last = out[out.length - 1], next = path[i + 1];
    if (last && next && near(last, next) && cellKey(last) !== cellKey(next)) return;
    out.push(c);
  });
  return out;
}

const up = (v: number) => Math.ceil(Math.round(v * 1024) / 1024 - 0.5);
export function cellBox(g: GridCells, c: Cell) {
  const m = cellCentre(g, c), h = g.hex ? g.size / S3 : g.size / 2;
  return { x0: Math.floor(m.x - g.size / 2), y0: Math.floor(m.y - h), x1: Math.ceil(m.x + g.size / 2), y1: Math.ceil(m.y + h) };
}

/** Fills one pixel of the grid with hard edges, so neighbours fit exactly: no gaps, no overlap. */
export function fillCell(ctx: OffscreenCanvasRenderingContext2D, g: GridCells, c: Cell) {
  if (!g.hex) { ctx.fillRect(c.q * g.size, c.r * g.size, g.size, g.size); return; }
  const m = cellCentre(g, c), R = g.size / S3;
  for (let y = up(m.y - R); y < up(m.y + R); y++) {
    const w = Math.min(g.size / 2, (R - Math.abs(y + 0.5 - m.y)) * S3), x0 = up(m.x - w), x1 = up(m.x + w);
    if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
  }
}

/** The lines of the grid inside a box, as a path. */
export function gridPath(ctx: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }, g: GridCells, x0: number, y0: number, x1: number, y1: number) {
  const s = g.size;
  if (!g.hex) {
    for (let x = Math.ceil(x0 / s) * s; x <= x1; x += s) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
    for (let y = Math.ceil(y0 / s) * s; y <= y1; y += s) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    return;
  }
  const R = s / S3;
  for (let r = Math.floor(y0 / (1.5 * R)) - 1; r <= Math.ceil(y1 / (1.5 * R)) + 1; r++) {
    const a = Math.floor(x0 / s - r / 2) - 1, b = Math.ceil(x1 / s - r / 2) + 1;
    for (let q = a; q <= b; q++) {
      // three of the six sides; the neighbours draw the others
      const m = cellCentre(g, { q, r });
      ctx.moveTo(m.x - s / 2, m.y - R / 2); ctx.lineTo(m.x, m.y - R); ctx.lineTo(m.x + s / 2, m.y - R / 2); ctx.lineTo(m.x + s / 2, m.y + R / 2);
    }
  }
}
