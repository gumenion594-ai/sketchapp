// Library: collections in a sidebar, documents as cards, Trash for deleted documents.

import { Collection, DocMeta, DocType, uid, newCanvasTree, newAnimationTree } from '../model/types';
import { store } from '../store/db';
import { h, dialog, prompt, popover, menuList, toast } from './dom';
import { icons } from './icons';

const LAST_COLL = 'sketchapp.lastCollection';
const TRASH = '__trash__';

export class Library {
  el!: HTMLElement;
  private collections: Collection[] = [];
  private docs: DocMeta[] = [];
  private current = localStorage.getItem(LAST_COLL) || '';
  private urls: string[] = [];

  constructor(private openDoc: (id: string) => void) {}

  async mount(parent: HTMLElement) {
    this.el = h('div', { class: 'library' });
    parent.append(this.el);
    await this.reload();
  }

  destroy() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.el.remove();
  }

  private async reload() {
    this.collections = await store.collections();
    this.docs = await store.allMeta();
    if (this.current !== TRASH && !this.collections.some((c) => c.id === this.current)) this.current = this.collections[0].id;
    this.render();
  }

  private render() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    const trashed = this.docs.filter((d) => d.trashed);
    const side = h('div', { class: 'lib-side' },
      h('div', { class: 'lib-brand' }, h('span', { class: 'brand-ic', html: '<img src="./icon.svg" alt="">' }), 'Sketchapp'),
      h('div', { class: 'lib-side-label' }, 'Collections'),
      ...this.collections.map((c) => h('button', {
        class: 'lib-coll' + (c.id === this.current ? ' active' : ''),
        onclick: () => this.select(c.id),
      }, h('span', { class: 'ic', html: icons.collection }), h('span', { class: 'lc-name' }, c.name),
      h('span', { class: 'lc-count' }, String(this.docs.filter((d) => !d.trashed && d.collection === c.id).length)))),
      h('button', { class: 'lib-coll add', onclick: () => this.newCollection() }, h('span', { class: 'ic', html: icons.plus }), 'New collection'),
      h('div', { class: 'tb-spacer' }),
      h('button', { class: 'lib-coll' + (this.current === TRASH ? ' active' : ''), onclick: () => this.select(TRASH) },
        h('span', { class: 'ic', html: icons.trash }), h('span', { class: 'lc-name' }, 'Trash'), h('span', { class: 'lc-count' }, String(trashed.length))),
      h('div', { class: 'lib-version' }, 'Test version 0.1 · saved in this browser'),
    );

    const main = h('div', { class: 'lib-main' });
    if (this.current === TRASH) {
      main.append(
        h('div', { class: 'lib-head' },
          h('div', {}, h('div', { class: 'lib-kicker' }, 'Trash'), h('h1', {}, 'Deleted documents'),
            h('div', { class: 'lib-sub' }, `${trashed.length} document${trashed.length === 1 ? '' : 's'} · restore them or delete forever`)),
          trashed.length ? h('button', { class: 'btn danger-outline', onclick: () => this.emptyTrash() }, 'Empty Trash') : null),
        this.grid(trashed, true));
    } else {
      const coll = this.collections.find((c) => c.id === this.current)!;
      const docs = this.docs.filter((d) => !d.trashed && d.collection === coll.id).sort((a, b) => b.updated - a.updated);
      main.append(
        h('div', { class: 'lib-head' },
          h('div', {},
            h('div', { class: 'lib-kicker' }, 'Collection'),
            h('h1', {}, coll.name, h('button', { class: 'icon-btn', html: icons.more, title: 'Collection options', onclick: (e: Event) => this.collMenu(coll, e.currentTarget as HTMLElement) })),
            h('div', { class: 'lib-sub' }, `${docs.length} document${docs.length === 1 ? '' : 's'}`)),
          h('div', { class: 'lib-actions' },
            h('button', { class: 'btn outline', disabled: true, title: 'Folders are coming in a later version' }, h('span', { class: 'ic', html: icons.folder }), 'New folder'),
            h('button', { class: 'btn primary', onclick: () => this.newDoc() }, h('span', { class: 'ic', html: icons.page }), 'New document'))),
        docs.length ? this.grid(docs, false) : h('div', { class: 'lib-empty' },
          h('p', {}, 'No documents yet.'),
          h('button', { class: 'btn primary', onclick: () => this.newDoc() }, 'Create your first canvas')));
    }
    this.el.replaceChildren(side, main);
  }

  private grid(docs: DocMeta[], trash: boolean) {
    return h('div', { class: 'lib-grid' }, ...docs.map((d) => {
      let url = '';
      if (d.thumb) { url = URL.createObjectURL(d.thumb); this.urls.push(url); }
      const more = h('button', { class: 'card-more', html: icons.more, onclick: (e: Event) => { e.stopPropagation(); this.docMenu(d, e.currentTarget as HTMLElement, trash); } });
      return h('div', { class: 'doc-card', onclick: () => { if (!trash) this.openDoc(d.id); else toast('Restore it to open it'); } },
        h('div', { class: 'card-thumb', style: { aspectRatio: `${d.width} / ${d.height}` } }, url ? h('img', { src: url, alt: '' }) : null),
        h('div', { class: 'card-info' },
          h('div', { class: 'card-name' }, d.name),
          h('div', { class: 'card-sub' }, `${TYPE_NAMES[d.type] ?? 'Canvas'} · ${d.width}×${d.height} · ${timeAgo(d.updated)}`)),
        more);
    }));
  }

  private select(id: string) {
    this.current = id;
    if (id !== TRASH) localStorage.setItem(LAST_COLL, id);
    this.render();
  }

  private async newCollection() {
    const n = await prompt('New collection', 'New collection', 'Create');
    if (!n) return;
    const c: Collection = { id: uid(), name: n, order: Date.now() };
    await store.putCollection(c);
    this.current = c.id;
    localStorage.setItem(LAST_COLL, c.id);
    await this.reload();
  }

  private collMenu(c: Collection, anchor: HTMLElement) {
    let close = () => {};
    close = popover(anchor, menuList([
      { label: 'Rename', onclick: async () => { const n = await prompt('Rename collection', c.name, 'Rename'); if (n) { c.name = n; await store.putCollection(c); await this.reload(); } } },
      {
        label: 'Delete collection', danger: true, disabled: this.collections.length <= 1, onclick: async () => {
          const r = await dialog({ title: `Delete “${c.name}”?`, body: 'Its documents go to the Trash, where you can restore them.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'ok', danger: true }] });
          if (r !== 'ok') return;
          const other = this.collections.find((x) => x.id !== c.id)!;
          for (const d of this.docs.filter((x) => x.collection === c.id)) { d.trashed = true; d.collection = other.id; await store.putMeta(d); }
          await store.deleteCollection(c.id);
          this.current = other.id;
          await this.reload();
        },
      },
    ], () => close()));
  }

  /** An Animation used by Movies: ask first, naming the Movies. */
  private async okToRemove(d: DocMeta, forever: boolean) {
    if (d.type !== 'animation') return true;
    const movies: string[] = [];
    for (const m of this.docs.filter((x) => x.type === 'movie' && x.id !== d.id)) {
      const data = await store.getDoc(m.id);
      if (data?.movie?.clips.some((c) => c.doc === d.id)) movies.push(m.name);
    }
    if (!movies.length) return true;
    const r = await dialog({
      title: `“${d.name}” is used in ${movies.length === 1 ? 'a Movie' : movies.length + ' Movies'}`,
      body: `${movies.map((n) => `“${n}”`).join(', ')} ${movies.length === 1 ? 'plays' : 'play'} it. ${forever ? 'Deleted forever, it shows there as “Missing animation”.' : 'In the Trash it still plays there, until it is deleted forever.'}`,
      buttons: [{ label: 'Cancel', value: '' }, { label: forever ? 'Delete anyway' : 'Move to Trash anyway', value: 'ok', danger: true }],
    });
    return r === 'ok';
  }

  private docMenu(d: DocMeta, anchor: HTMLElement, trash: boolean) {
    let close = () => {};
    const items = trash ? [
      { label: 'Restore', icon: icons.restore, onclick: async () => { d.trashed = false; if (!this.collections.some((c) => c.id === d.collection)) d.collection = this.collections[0].id; await store.putMeta(d); await this.reload(); toast('Restored'); } },
      {
        label: 'Delete forever', icon: icons.trash, danger: true, onclick: async () => {
          if (!(await this.okToRemove(d, true))) return;
          const r = await dialog({ title: `Delete “${d.name}” forever?`, body: 'This can’t be undone.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete forever', value: 'ok', danger: true }] });
          if (r === 'ok') { await store.deleteDocForever(d.id); await this.reload(); }
        },
      },
    ] : [
      { label: 'Open', icon: icons.page, onclick: () => this.openDoc(d.id) },
      { label: 'Rename', onclick: async () => { const n = await prompt('Rename document', d.name, 'Rename'); if (n) { d.name = n; await store.putMeta(d); await this.reload(); } } },
      ...this.collections.filter((c) => c.id !== d.collection).map((c) => ({
        label: 'Move to ' + c.name, icon: icons.collection,
        onclick: async () => { d.collection = c.id; await store.putMeta(d); await this.reload(); toast('Moved to ' + c.name); },
      })),
      { label: 'Move to Trash', icon: icons.trash, danger: true, onclick: async () => { if (!(await this.okToRemove(d, false))) return; d.trashed = true; await store.putMeta(d); await this.reload(); toast('Moved to Trash'); } },
    ];
    close = popover(anchor, menuList(items, () => close()));
  }

  private async emptyTrash() {
    const r = await dialog({ title: 'Empty the Trash?', body: 'Everything in the Trash is deleted forever.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Empty Trash', value: 'ok', danger: true }] });
    if (r !== 'ok') return;
    for (const d of this.docs.filter((x) => x.trashed)) await store.deleteDocForever(d.id);
    await this.reload();
  }

  private async newDoc() {
    const types: { t: DocType; name: string; ic: string; ready: boolean }[] = [
      { t: 'canvas', name: 'Canvas', ic: icons.docCanvas, ready: true },
      { t: 'animation', name: 'Animation', ic: icons.animation, ready: true },
      { t: 'book', name: 'Book', ic: icons.book, ready: true },
      { t: 'movie', name: 'Movie', ic: icons.movie, ready: true },
    ];
    const presets: [string, number, number][] = [
      ['Landscape HD', 1920, 1080], ['Portrait HD', 1080, 1920], ['Square', 2048, 2048],
      ['A4 portrait (150 dpi)', 1240, 1754], ['Large landscape', 3840, 2160],
    ];
    const name = h('input', { class: 'text-input', value: 'Untitled' });
    const w = h('input', { class: 'text-input num', type: 'number', min: 16, max: 4096, value: 1920 });
    const hh = h('input', { class: 'text-input num', type: 'number', min: 16, max: 4096, value: 1080 });
    const presetBtns = presets.map(([n, pw, ph]) => h('button', {
      class: 'preset' + (pw === 1920 && ph === 1080 ? ' active' : ''),
      onclick: (e: Event) => {
        w.value = String(pw); hh.value = String(ph);
        presetBtns.forEach((b) => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
      },
    }, h('span', { class: 'pr-name' }, n), h('span', { class: 'pr-size' }, `${pw} × ${ph}`)));
    let kind = 'canvas' as DocType;
    const note = h('p', { class: 'pm-note nd-note' }, NOTES.canvas);
    const fps = h('select', { class: 'param-select' }, ...[6, 8, 12, 15, 24, 25, 30].map((v) => h('option', { value: String(v), selected: v === 12 }, v + ' frames per second'))) as HTMLSelectElement;
    const fpsRow = h('label', { class: 'nd-label', style: { display: 'none' } }, 'Speed', fps);
    const typeEls = types.map((t) => {
      const el = h('button', { class: 'nd-type' + (t.t === 'canvas' ? ' active' : '') + (t.ready ? '' : ' soon'), disabled: !t.ready, onclick: () => {
        kind = t.t;
        typeEls.forEach((x) => x.classList.remove('active'));
        el.classList.add('active');
        fpsRow.style.display = kind === 'animation' || kind === 'movie' ? '' : 'none';
        fps.value = kind === 'movie' ? '24' : '12';
        note.textContent = NOTES[kind] ?? '';
      } }, h('span', { class: 'ic', html: t.ic }), h('span', {}, t.name), t.ready ? null : h('span', { class: 'soon-tag' }, 'Later'));
      return el;
    });
    const body = h('div', { class: 'newdoc' },
      h('div', { class: 'nd-types' }, ...typeEls),
      h('label', { class: 'nd-label' }, 'Name', name),
      h('div', { class: 'nd-label' }, 'Size'),
      h('div', { class: 'nd-presets' }, ...presetBtns),
      h('div', { class: 'nd-custom' }, w, h('span', {}, '×'), hh, h('span', { class: 'nd-hint' }, 'px · up to 4096 on the long side')),
      fpsRow, note,
    );
    const r = await dialog({ title: 'New document', body, buttons: [{ label: 'Cancel', value: '' }, { label: 'Create', value: 'ok', primary: true }] });
    if (r !== 'ok') return;
    let W = Math.round(+w.value || 1920), H = Math.round(+hh.value || 1080);
    W = Math.max(16, Math.min(4096, W)); H = Math.max(16, Math.min(4096, H));
    const id = uid();
    const now = Date.now();
    const meta: DocMeta = { id, name: name.value.trim() || 'Untitled', type: kind, width: W, height: H, collection: this.current === TRASH ? this.collections[0].id : this.current, trashed: false, created: now, updated: now };
    if (kind === 'animation') {
      const root = newAnimationTree();
      await store.saveDoc(meta, { id, root, workMargin: 0.7, frames: [{ id: uid(), root }], fps: +fps.value, current: 0 }, [], []);
    } else if (kind === 'book') {
      const root = newCanvasTree();
      await store.saveDoc(meta, { id, root, workMargin: 0.7, frames: [{ id: uid(), root }], current: 0 }, [], []);
    } else if (kind === 'movie') {
      await store.saveDoc(meta, { id, root: newCanvasTree(), workMargin: 0.7, fps: +fps.value, movie: { clips: [], audio: [], ownSounds: true } }, [], []);
    } else await store.saveDoc(meta, { id, root: newCanvasTree(), workMargin: 0.7 }, [], []);
    this.openDoc(id);
  }
}

const TYPE_NAMES: Record<string, string> = { canvas: 'Canvas', animation: 'Animation', book: 'Book', movie: 'Movie' };
const NOTES: Record<string, string> = {
  canvas: 'One picture.',
  animation: 'Frames that play in order, with sound.',
  book: 'Pages, each its own picture. For comics and illustrated books. Exports as PDF.',
  movie: 'Your Animations played one after another, like scenes in a film. The size is the video size.',
};

function timeAgo(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
