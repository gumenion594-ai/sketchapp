// The 3D part of the app is big, so it is only loaded when a picture has something 3D in it.
// Everything else asks for it here.

import { Obj, walk } from '../model/types';
import type { Engine3D } from './three3d';
import { readySkins } from './skins';

export const TYPES_3D = ['mesh', 'plane', 'dummy'];
export const is3D = (o: Obj) => TYPES_3D.includes(o.type);

let impl: Engine3D | null = null, loading: Promise<Engine3D> | null = null;
const waiting = new Set<() => void>();

export const get3D = () => impl;
/** Called when 3D (or an imported model) becomes ready, to draw again. */
export function on3DReady(f: () => void) { waiting.add(f); return () => { waiting.delete(f); }; }
export const tell3DReady = () => waiting.forEach((f) => f());

export function load3D(): Promise<Engine3D> {
  loading ??= import('./three3d').then((m) => { impl = new m.Engine3D(); tell3DReady(); return impl; });
  loading.catch(() => { loading = null; });
  return loading;
}

/** Before an export: 3D and its models must be there, because drawing itself can't wait. */
export async function ready3D(roots: Obj[]) {
  await readySkins(roots);
  const models = new Set<string>();
  let any = false;
  for (const r of roots) walk(r, (o) => { if (is3D(o)) { any = true; if (o.props?.src) models.add(o.props.src); } });
  if (!any) return;
  const e = await load3D();
  await Promise.all([...models].map((s) => e.model(s).catch(() => null)));
}

/** Translucent plastic blurs what is behind the object it is on. */
export const frostOf = (o: Obj) => o.children.find((c) => c.type === 'material' && c.visible && c.props?.preset === 'frosted') ?? null;

/** Size of the flat picture that wraps around an object. */
export function surfaceSize(o: Obj): { w: number; h: number } {
  const p = o.props ?? {};
  if (o.type === 'plane') return { w: Math.max(8, Math.round(p.w ?? 600)), h: Math.max(8, Math.round(p.h ?? 600)) };
  return p.form === 'sphere' || p.form === 'torus' ? { w: 2048, h: 1024 } : { w: 1536, h: 1024 };
}

/** An object and what is inside it, without what is painted on 3D surfaces (that has its own coordinates). */
export function walkFlat(o: Obj, fn: (o: Obj) => void) {
  fn(o);
  for (const c of o.children) if (!is3D(o) || is3D(c)) walkFlat(c, fn);
}

/** Joints of a Dummy, with the name the person sees. */
export const JOINTS: [string, string][] = [
  ['head', 'Head'], ['neck', 'Neck'], ['chest', 'Chest'], ['spine', 'Waist'], ['shoulderL', 'Left shoulder'], ['elbowL', 'Left elbow'], ['wristL', 'Left wrist'],
  ['shoulderR', 'Right shoulder'], ['elbowR', 'Right elbow'], ['wristR', 'Right wrist'], ['hipL', 'Left hip'], ['kneeL', 'Left knee'], ['ankleL', 'Left ankle'],
  ['hipR', 'Right hip'], ['kneeR', 'Right knee'], ['ankleR', 'Right ankle'],
];

export const POSES: Record<string, { name: string; j: Record<string, [number, number, number]> }> = {
  stand: { name: 'Standing', j: { shoulderL: [0, 0, 8], shoulderR: [0, 0, -8] } },
  walk: { name: 'Walking', j: { hipL: [-28, 0, 0], kneeL: [12, 0, 0], hipR: [22, 0, 0], kneeR: [24, 0, 0], ankleR: [18, 0, 0], shoulderL: [24, 0, 5], elbowL: [-18, 0, 0], shoulderR: [-26, 0, -5], elbowR: [-22, 0, 0] } },
  run: { name: 'Running', j: { spine: [12, 0, 0], hipL: [-68, 0, 0], kneeL: [78, 0, 0], hipR: [28, 0, 0], kneeR: [62, 0, 0], ankleR: [25, 0, 0], shoulderL: [48, 0, 8], elbowL: [-92, 0, 0], shoulderR: [-48, 0, -8], elbowR: [-92, 0, 0], head: [-8, 0, 0] } },
  sit: { name: 'Sitting', j: { hipL: [-88, 0, 6], hipR: [-88, 0, -6], kneeL: [88, 0, 0], kneeR: [88, 0, 0], shoulderL: [-32, 0, 6], shoulderR: [-32, 0, -6], elbowL: [-40, 0, 0], elbowR: [-40, 0, 0] } },
  reach: { name: 'Reaching', j: { shoulderR: [-150, 0, -12], elbowR: [-8, 0, 0], shoulderL: [6, 0, 14], chest: [-6, 0, 6], head: [-18, 0, 0], hipR: [8, 0, -4], ankleR: [16, 0, 0] } },
  tpose: { name: 'Arms out', j: { shoulderL: [0, 0, 90], shoulderR: [0, 0, -90] } },
};
