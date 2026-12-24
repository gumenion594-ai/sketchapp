// Project files (.sketchapp): one document with everything it needs, in a normal zip. Opened again
// on any device it becomes a new document, so it never overwrites the one that's there.

import { zip, unzip, strToU8, strFromU8 } from 'fflate';
import { DocData, DocMeta, uid, walk } from '../model/types';
import { store, TileRecord } from './db';
import { fontBlob, importFont, userFonts } from '../engine/fonts';

interface Entry { meta: Omit<DocMeta, 'thumb'>; data: DocData; tiles: { f: string; id: string; obj: string; key: string; type: string }[]; lapse: string[]; thumb?: string }
interface Manifest { app: 'sketchapp'; version: 1; docs: Entry[]; fonts: { name: string; f: string }[] }

export async function exportProject(ids: string[], onProgress?: (part: number) => void): Promise<Blob> {
  const files: Record<string, Uint8Array> = {}, man: Manifest = { app: 'sketchapp', version: 1, docs: [], fonts: [] };
  const queue = [...ids], fonts = new Set<string>();
  let n = 0;
  const put = async (b: Blob) => { const f = 'files/' + n++; files[f] = new Uint8Array(await b.arrayBuffer()); return f; };
  for (let i = 0; i < queue.length; i++) {
    const [meta, data] = await Promise.all([store.getMeta(queue[i]), store.getDoc(queue[i])]);
    if (!meta || !data) continue;
    // a Movie brings its Animations along
    for (const c of data.movie?.clips ?? []) if (!queue.includes(c.doc)) queue.push(c.doc);
    const { thumb, ...m } = meta, e: Entry = { meta: m, data, tiles: [], lapse: [] };
    if (thumb) e.thumb = await put(thumb);
    for (const t of await store.getTiles(meta.id)) e.tiles.push({ f: await put(t.blob), id: t.id.slice(t.id.indexOf('/') + 1), obj: t.obj, key: t.key, type: t.blob.type });
    for (const x of await store.extras(meta.id)) e.lapse.push(await put(x.blob));
    for (const r of data.frames?.map((f) => f.root) ?? [data.root]) walk(r, (o) => { if (o.type === 'text' && o.props?.font) fonts.add(o.props.font); });
    man.docs.push(e);
    onProgress?.((i + 1) / queue.length);
  }
  for (const name of userFonts()) if (fonts.has(name)) man.fonts.push({ name, f: await put(fontBlob(name)!) });
  files['project.json'] = strToU8(JSON.stringify(man));
  // pictures are already packed, so nothing is packed twice
  const out = await new Promise<Uint8Array>((res, rej) => zip(files, { level: 0 }, (err, d) => err ? rej(err) : res(d)));
  return new Blob([out as BlobPart], { type: 'application/zip' });
}

/** Adds the documents of a project file. Returns their names. */
export async function importProject(file: Blob, collection: string, folder?: string): Promise<string[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let files: Record<string, Uint8Array>;
  try { files = await new Promise((res, rej) => unzip(bytes, (err, d) => err ? rej(err) : res(d))); } catch { throw new Error('This isn’t a Sketchapp project file'); }
  let man: Manifest;
  try { man = JSON.parse(strFromU8(files['project.json'])); } catch { throw new Error('This isn’t a Sketchapp project file'); }
  if (man.app !== 'sketchapp' || !Array.isArray(man.docs)) throw new Error('This isn’t a Sketchapp project file');
  if (man.version > 1) throw new Error('This file was made with a newer Sketchapp. Update the app first.');
  const blob = (f: string, type = '') => { if (!files[f]) throw new Error('The project file is damaged: a part is missing'); return new Blob([files[f] as BlobPart], { type }); };
  const ids = new Map(man.docs.map((d) => [d.meta.id, uid()]));
  // read everything before saving anything
  const ready = man.docs.map((d) => {
    const id = ids.get(d.meta.id)!;
    const meta: DocMeta = { ...d.meta, id, collection, folder, trashed: false, updated: Date.now(), ...(d.thumb ? { thumb: blob(d.thumb, 'image/jpeg') } : {}) };
    const data: DocData = { ...d.data, id };
    if (data.movie) data.movie = { ...data.movie, clips: data.movie.clips.map((c) => ({ ...c, doc: ids.get(c.doc) ?? c.doc })) };
    const tiles: TileRecord[] = d.tiles.map((t) => ({ id: `${id}/${t.id}`, doc: id, obj: t.obj, key: t.key, blob: blob(t.f, t.type) }));
    return { meta, data, tiles, lapse: (d.lapse ?? []).map((f) => blob(f, 'image/webp')) };
  });
  for (const f of man.fonts ?? []) if (!userFonts().includes(f.name)) { try { await importFont(blob(f.f), f.name + '.x'); } catch { /* text falls back to Sans */ } }
  for (const r of ready) {
    await store.saveDoc(r.meta, r.data, r.tiles, []);
    for (let i = 0; i < r.lapse.length; i++) await store.putExtra({ id: lapseId(r.meta.id, i), doc: r.meta.id, blob: r.lapse[i] });
  }
  return ready.map((r) => r.meta.name);
}

export const lapseId = (doc: string, i: number) => `${doc}/${String(i).padStart(7, '0')}`;
