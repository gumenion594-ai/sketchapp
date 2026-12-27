// Materials with a look of their own: cardboard, wood, gold… Their textures are small files that come
// with the app and are loaded the first time one is used. Credits are in the README.

import { Obj, walk } from '../model/types';
import { tell3DReady } from './bridge3d';

export interface Skin {
  /** Own colour, where there is no colour texture. */
  color: string;
  /** Has a colour texture / a bumps-and-shine texture. */
  pic?: boolean; bumps?: boolean;
  metal: boolean;
  rough: number;
  /** Ball picture that gives the reflections on flat objects. */
  ball: 'mirror' | 'soft' | 'satin';
  /** Copies of the texture across one side of a cube. */
  rep: number;
  /** How much of its own colour covers the object's colour at the start. */
  own: number;
}

export const SKINS: Record<string, Skin> = {
  cardboard: { color: '#b28860', pic: true, bumps: true, metal: false, rough: 0.66, ball: 'satin', rep: 1, own: 1 },
  wood: { color: '#683917', pic: true, bumps: true, metal: false, rough: 0.48, ball: 'satin', rep: 1, own: 1 },
  chrome: { color: '#f4f6fa', metal: true, rough: 0.02, ball: 'mirror', rep: 1, own: 1 },
  foil: { color: '#e9ebee', bumps: true, metal: true, rough: 0.1, ball: 'soft', rep: 0.5, own: 1 },
  gold: { color: '#e4b108', metal: true, rough: 0.075, ball: 'mirror', rep: 1, own: 1 },
  copper: { color: '#cb845c', pic: true, bumps: true, metal: true, rough: 0.26, ball: 'satin', rep: 1, own: 1 },
  polychrome: { color: '#ffffff', metal: true, rough: 0.2, ball: 'soft', rep: 1, own: 0.75 },
};
export const isSkin = (preset: unknown): preset is string => typeof preset === 'string' && preset in SKINS;

export interface Pixels { w: number; h: number; d: Uint8ClampedArray; c: OffscreenCanvas }
export interface SkinFiles { pic?: Pixels; bumps?: Pixels; ball: Pixels; studio?: Pixels }

const files = new Map<string, Promise<Pixels>>(), ready = new Map<string, SkinFiles>(), loading = new Map<string, Promise<void>>();

function read(name: string): Promise<Pixels> {
  let f = files.get(name);
  if (!f) {
    f = (async () => {
      const r = await fetch(`materials/${name}.webp`);
      if (!r.ok) throw new Error('Material file missing: ' + name);
      const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(b, 0, 0); b.close();
      return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data, c };
    })();
    f.catch(() => files.delete(name));
    files.set(name, f);
  }
  return f;
}

export function loadSkin(preset: string): Promise<void> {
  let l = loading.get(preset);
  if (!l) {
    const s = SKINS[preset];
    l = (async () => {
      const [ball, pic, bumps, studio] = await Promise.all([read(s.ball), s.pic ? read(preset) : undefined, s.bumps ? read(preset + '-n') : undefined, s.metal ? read('studio') : undefined]);
      ready.set(preset, { ball, pic, bumps, studio });
      tell3DReady();
    })();
    l.catch(() => loading.delete(preset));
    loading.set(preset, l);
  }
  return l;
}

/** The files of a material, or null (and loading starts) when they aren't there yet. */
export function skinFiles(preset: string): SkinFiles | null {
  const f = ready.get(preset);
  if (!f) void loadSkin(preset).catch(() => {});
  return f ?? null;
}
export const skinReady = (preset: unknown) => !isSkin(preset) || ready.has(preset);

/** Before an export: drawing itself can't wait for files. */
export async function readySkins(roots: Obj[]) {
  const all = new Set<string>();
  for (const r of roots) walk(r, (o) => { if (o.type === 'material' && isSkin(o.props?.preset)) all.add(o.props!.preset); });
  await Promise.all([...all].map(loadSkin));
}

// ---------- smooth noise, always the same ----------
const P = new Uint8Array(512);
{ let s = 1234567; const t = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { s = Math.imul(s, 1664525) + 1013904223 | 0; const j = (s >>> 8) % (i + 1); [t[i], t[j]] = [t[j], t[i]]; } for (let i = 0; i < 512; i++) P[i] = t[i & 255]; }
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const dot = (h: number, x: number, y: number, z: number) => { h &= 15; const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z; return (h & 1 ? -u : u) + (h & 2 ? -v : v); };
export function noise3(x: number, y: number, z: number): number {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z), X = fx & 255, Y = fy & 255, Z = fz & 255;
  x -= fx; y -= fy; z -= fz;
  const u = fade(x), v = fade(y), w = fade(z), A = P[X] + Y, B = P[X + 1] + Y, a = P[A] + Z, b = P[A + 1] + Z, c = P[B] + Z, d = P[B + 1] + Z;
  const l = (p: number, q: number, t: number) => p + (q - p) * t;
  return l(l(l(dot(P[a], x, y, z), dot(P[c], x - 1, y, z), u), l(dot(P[b], x, y - 1, z), dot(P[d], x - 1, y - 1, z), u), v),
    l(l(dot(P[a + 1], x, y, z - 1), dot(P[c + 1], x - 1, y, z - 1), u), l(dot(P[b + 1], x, y - 1, z - 1), dot(P[d + 1], x - 1, y - 1, z - 1), u), v), w);
}
/** Folds of liquid metal, about -0.6 to 0.6. */
export function folds(x: number, y: number, z: number, flow: number): number {
  const w = noise3(x * 0.7 + 3, y * 0.7 + flow * 0.35, z * 0.7) * 1.4;
  return noise3(x + w, y - w + 5, z + w * 0.5 + 9 + flow);
}
