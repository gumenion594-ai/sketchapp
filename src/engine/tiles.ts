// Sparse tiled pixel storage. A Drawing's pixels live in 256x256 tiles that are only
// created where something was drawn, so a large working area costs nothing until used.

export const TILE = 256;

export type TileCanvas = OffscreenCanvas;
export type Ctx2D = OffscreenCanvasRenderingContext2D;

export function makeTile(): TileCanvas {
  return new OffscreenCanvas(TILE, TILE);
}

export function tileKey(tx: number, ty: number) {
  return tx + ',' + ty;
}

export function parseKey(k: string): [number, number] {
  const i = k.indexOf(',');
  return [+k.slice(0, i), +k.slice(i + 1)];
}

export function copyTile(t: TileCanvas): TileCanvas {
  const c = makeTile();
  c.getContext('2d')!.drawImage(t, 0, 0);
  return c;
}

/** Undo copies that still match their tile: the picture after one step is the picture before the next. */
const SNAPSHOTS = new WeakMap<TileCanvas, TileCanvas>();
/** Undo copy of a tile that is about to change (reuses the last step's copy, never draw on it). */
export function snapshotBefore(t: TileCanvas): TileCanvas {
  const s = SNAPSHOTS.get(t);
  if (!s) return copyTile(t);
  SNAPSHOTS.delete(t);
  return s;
}
/** A live tile made from an undo copy. */
export function tileFromSnapshot(s: TileCanvas): TileCanvas {
  const t = copyTile(s);
  SNAPSHOTS.set(t, s);
  return t;
}
/** Undo copy of a tile that has just changed. */
export function snapshotAfter(t: TileCanvas): TileCanvas {
  const s = copyTile(t);
  SNAPSHOTS.set(t, s);
  return s;
}

/** Tiles used by more than one frame. Writing to one makes a private copy first. */
const SHARED = new WeakSet<TileCanvas>();
/** Stored id of each tile (animations store each shared tile once). */
const TILE_IDS = new WeakMap<TileCanvas, string>();

export function tileId(t: TileCanvas, make: () => string): string {
  let id = TILE_IDS.get(t);
  if (!id) { id = make(); TILE_IDS.set(t, id); }
  return id;
}
export function setTileId(t: TileCanvas, id: string) { TILE_IDS.set(t, id); }
export function markShared(t: TileCanvas) { SHARED.add(t); }

export class TileLayer {
  tiles = new Map<string, TileCanvas>();

  get(tx: number, ty: number): TileCanvas | undefined {
    return this.tiles.get(tileKey(tx, ty));
  }

  ensure(tx: number, ty: number): TileCanvas {
    const k = tileKey(tx, ty);
    let t = this.tiles.get(k);
    if (!t) { t = makeTile(); this.tiles.set(k, t); }
    return this.own(k, t);
  }

  /** Before writing: a tile shared with another frame is replaced by a private copy. */
  own(k: string, t: TileCanvas): TileCanvas {
    if (!SHARED.has(t)) return t;
    const c = copyTile(t);
    this.tiles.set(k, c);
    return c;
  }

  /** A layer for a new frame that uses the same tiles until one of them is drawn on. */
  share(): TileLayer {
    const l = new TileLayer();
    for (const [k, t] of this.tiles) { SHARED.add(t); l.tiles.set(k, t); }
    return l;
  }

  /** Calls fn for every tile overlapping the rect (doc coords). Creates tiles if `create`. */
  forRect(x0: number, y0: number, x1: number, y1: number, create: boolean,
    fn: (ctx: Ctx2D, tx: number, ty: number, key: string, tile: TileCanvas) => void) {
    const tx0 = Math.floor(x0 / TILE), ty0 = Math.floor(y0 / TILE);
    const tx1 = Math.floor(x1 / TILE), ty1 = Math.floor(y1 / TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const k = tileKey(tx, ty);
        let t = this.tiles.get(k);
        if (!t) {
          if (!create) continue;
          t = makeTile();
          this.tiles.set(k, t);
        }
        t = this.own(k, t);
        const ctx = t.getContext('2d')!;
        ctx.setTransform(1, 0, 0, 1, -tx * TILE, -ty * TILE);
        fn(ctx, tx, ty, k, t);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
  }

  clone(): TileLayer {
    const l = new TileLayer();
    for (const [k, t] of this.tiles) l.tiles.set(k, copyTile(t));
    return l;
  }

  clear() { this.tiles.clear(); }

  isEmpty() { return this.tiles.size === 0; }

  /** Bounding box of allocated tiles (doc coords), or null. */
  bounds(): { x0: number; y0: number; x1: number; y1: number } | null {
    if (!this.tiles.size) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of this.tiles.keys()) {
      const [tx, ty] = parseKey(k);
      x0 = Math.min(x0, tx * TILE); y0 = Math.min(y0, ty * TILE);
      x1 = Math.max(x1, (tx + 1) * TILE); y1 = Math.max(y1, (ty + 1) * TILE);
    }
    return { x0, y0, x1, y1 };
  }
}

/** True if a tile has no visible pixels. */
export function tileIsEmpty(t: TileCanvas): boolean {
  const d = t.getContext('2d')!.getImageData(0, 0, TILE, TILE).data;
  for (let i = 3; i < d.length; i += 16) if (d[i] !== 0) return false;
  // sparse check passed; do a full check to be safe
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
  return true;
}
