// Finished Animation frames, as played and exported: through the Camera, with scene Transitions.
// Shared by the Animation editor and the Movie player, so both show exactly the same picture.
// Also loads an Animation document for playing (Movies link to Animations, they don't copy them).

import { Obj, walk, DocMeta } from '../model/types';
import { sceneOf } from '../model/anim';
import { TileLayer, makeTile, TileCanvas, setTileId, markShared } from './tiles';
import { Renderer, renderFrame, cameraMatrix } from './render';
import { applyTransition, transitionProgress } from './transitions';
import { AudioBank } from './audio';
import { store } from '../store/db';
import { frameClock } from './particles';
import { ready3D } from './bridge3d';

export interface PlayFrame { root: Obj; layers: Map<string, TileLayer> }
export interface BaseEnv { docW: number; docH: number; margin: number; marginY: number }
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The Transition shown on frame i: a Scene's Transition acts on its last frames. */
export function sceneTransitionAt(rootOf: (k: number) => Obj, count: number, i: number): { kind: string; p: number; next: number } | null {
  const sid = sceneOf(rootOf(i))?.id;
  if (!sid) return null;
  const same = (k: number) => k >= 0 && k < count && sceneOf(rootOf(k))?.id === sid;
  let e = i; while (same(e + 1)) e++;
  let s0 = i; while (same(s0 - 1)) s0--;
  const tr = sceneOf(rootOf(e))!.children.find((c) => c.type === 'transition' && c.visible);
  if (!tr) return null;
  const n = Math.max(1, Math.min(e - s0 + 1, Math.round(tr.props?.length ?? 6)));
  if (i <= e - n) return null;
  const kind = tr.props?.kind ?? 'fadeBlack';
  return { kind, p: transitionProgress(kind, i - (e - n), n), next: e + 1 < count ? e + 1 : -1 };
}

/** Draws frame i into the box x,y,w,h of ctx. */
export function composeAnimFrame(frames: PlayFrame[], env: BaseEnv, i: number, ctx: Ctx, x: number, y: number, w: number, hh: number, renderer: Renderer) {
  const { root, layers } = frames[i];
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath(); ctx.rect(x, y, w, hh); ctx.clip();
  ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, hh);
  const m = new DOMMatrix().translate(x, y).multiply(cameraMatrix(root, env.docW, env.docH, w, hh));
  renderer.render(ctx, m, ctx.canvas.width, ctx.canvas.height, root, { ...env, layers, exporting: true, clipToCanvas: true, stroke: null });
  ctx.restore();
  const t = sceneTransitionAt((k) => frames[k].root, frames.length, i);
  if (t) {
    const next = t.next >= 0 ? renderFrame(frames[t.next].root, { ...env, layers: frames[t.next].layers }, Math.max(1, Math.round(w)), Math.max(1, Math.round(hh))) : null;
    applyTransition(ctx, t.kind, t.p, next, x, y, w, hh);
  }
}

export interface LoadedAnim { meta: DocMeta; fps: number; frames: PlayFrame[]; bank: AudioBank; env: BaseEnv }

/** Loads an Animation document for playing: its frames, their pixels and its sounds. */
export async function loadAnimation(id: string, margin = 0.7): Promise<LoadedAnim | null> {
  const [meta, data, recs] = await Promise.all([store.getMeta(id), store.getDoc(id), store.getTiles(id)]);
  if (!meta || !data || meta.type !== 'animation') return null;
  const bank = new AudioBank();
  const byTid = new Map<string, TileCanvas>();
  await Promise.all(recs.map(async (r) => {
    if (r.key.startsWith('audio:')) { try { await bank.add(r.key.slice(6), r.blob); } catch { /* unreadable sound */ } return; }
    const bmp = await createImageBitmap(r.blob);
    const t = makeTile();
    t.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    setTileId(t, r.key);
    byTid.set(r.key, t);
  }));
  const recsF = data.frames?.length ? data.frames : [{ id: 'f', root: data.root }];
  const frames: PlayFrame[] = recsF.map((f) => {
    const layers = new Map<string, TileLayer>();
    walk(f.root, (o) => { if (o.type === 'drawing') layers.set(o.id, new TileLayer()); });
    for (const [objId, m] of Object.entries(f.tiles ?? {})) {
      if (objId.endsWith('~e')) layers.set(objId, new TileLayer());
      const layer = layers.get(objId);
      if (!layer) continue;
      for (const [k, tid] of Object.entries(m)) { const t = byTid.get(tid); if (t) { markShared(t); layer.tiles.set(k, t); } }
    }
    return { root: f.root, layers };
  });
  frames.forEach((f, i) => frameClock.set(f.layers, i / (data.fps ?? 12)));
  await ready3D(frames.map((f) => f.root)).catch(() => {});
  const env = { docW: meta.width, docH: meta.height, margin: Math.round(meta.width * margin), marginY: Math.round(meta.height * margin) };
  return { meta, fps: data.fps ?? 12, frames, bank, env };
}
