// Library: collections in a sidebar, documents as cards, Trash for deleted documents.

import { Collection, Folder, inTrash, folderPath, DocMeta, DocType, uid, newCanvasTree, newAnimationTree } from '../model/types';
import { store } from '../store/db';
import { h, dialog, prompt, popover, menuList, toast } from './dom';
import { icons } from './icons';
import { exportProject, importProject } from '../store/project';
import { saveFile, pickFiles } from './files';

const LAST_COLL = 'sketchapp.lastCollection';
const TRASH = '__trash__';
/** Coming back from a document opens the folder it was in. */
let lastFolder: string | undefined;

export class Library {
  el!: HTMLElement;
  private collections: Collection[] = [];
  private docs: DocMeta[] = [];
  private current = localStorage.getItem(LAST_COLL) || '';
  private urls: string[] = [];
  private folder: string | undefined = lastFolder;
  /** Selecting several: ids of documents and folders. */
  private picked: Set<string> | null = null;

  constructor(private openDoc: (id: string) => void) {}

  async mount(parent: HTMLElement) {
    this.el = h('div', { class: 'library' });
    parent.append(this.el);
    await this.reload();
  }

  destroy() {
    lastFolder = this.folder;
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.el.remove();
  }

  private async reload() {
    this.collections = await store.collections();
    this.docs = await store.allMeta();
    const live = this.collections.filter((c) => !c.trashed);
    if (this.current !== TRASH && !live.some((c) => c.id === this.current)) { this.current = live[0].id; this.folder = undefined; }
    if (this.folder && !folderPath(this.coll(), this.folder).length) this.folder = undefined;
    this.render();
  }

  private render() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    const gone = this.docs.filter((d) => inTrash(d, this.collections));
    const trashed = gone.filter((d) => d.trashed);
    const goneFolders = this.collections.filter((c) => !c.trashed).flatMap((c) => (c.folders ?? []).filter((f) => f.trashed).map((f) => ({ c, f })));
    const goneColls = this.collections.filter((c) => c.trashed);
    const side = h('div', { class: 'lib-side' },
      h('div', { class: 'lib-brand' }, h('span', { class: 'brand-ic', html: '<img src="./icon.svg" alt="">' }), 'Sketchapp'),
      h('div', { class: 'lib-side-label' }, 'Collections'),
      ...this.collections.filter((c) => !c.trashed).map((c) => h('button', {
        class: 'lib-coll' + (c.id === this.current ? ' active' : ''), 'data-drop': c.id + '|',
        onclick: () => this.select(c.id),
      }, h('span', { class: 'ic', html: icons.collection }), h('span', { class: 'lc-name' }, c.name),
      h('span', { class: 'lc-count' }, String(this.docs.filter((d) => d.collection === c.id && !gone.includes(d)).length)))),
      h('button', { class: 'lib-coll add', onclick: () => this.newCollection() }, h('span', { class: 'ic', html: icons.plus }), 'New collection'),
      h('div', { class: 'tb-spacer' }),
      h('button', { class: 'lib-coll' + (this.current === TRASH ? ' active' : ''), 'data-drop': TRASH, onclick: () => this.select(TRASH) },
        h('span', { class: 'ic', html: icons.trash }), h('span', { class: 'lc-name' }, 'Trash'), h('span', { class: 'lc-count' }, String(gone.length))),
      h('div', { class: 'lib-version' }, 'Test version 0.2 · saved in this browser'),
    );

    const main = h('div', { class: 'lib-main' });
    if (this.current === TRASH) {
      const n = trashed.length + goneFolders.length + goneColls.length;
      main.append(
        h('div', { class: 'lib-head' },
          h('div', {}, h('div', { class: 'lib-kicker' }, 'Trash'), h('h1', {}, 'Deleted items'),
            h('div', { class: 'lib-sub' }, `${gone.length} document${gone.length === 1 ? '' : 's'} · restore them or delete forever`)),
          n ? h('button', { class: 'btn danger-outline', onclick: () => this.emptyTrash() }, 'Empty Trash') : null),
        h('div', { class: 'lib-grid' },
          ...goneColls.map((c) => this.goneCard(c.name, 'Collection', icons.collection, this.docs.filter((d) => d.collection === c.id), () => { c.trashed = false; }, () => store.deleteCollection(c.id), c)),
          ...goneFolders.map(({ c, f }) => this.goneCard(f.name, 'Folder', icons.folder, this.docsIn(c, f), () => { f.trashed = false; if (folderPath(c, f.id).some((x) => x.trashed)) f.parent = undefined; },
            async () => { const inside = this.inside(c, f); c.folders = c.folders!.filter((x) => !inside.includes(x)); await store.putCollection(c); }, c)),
          ...trashed.map((d) => this.card(d, true))));
    } else {
      const coll = this.coll()!, path = folderPath(coll, this.folder), here = path[path.length - 1];
      const docs = this.docs.filter((d) => d.collection === coll.id && !d.trashed && (d.folder && folderPath(coll, d.folder).length ? d.folder : undefined) === this.folder).sort((a, b) => b.updated - a.updated);
      const folders = (coll.folders ?? []).filter((f) => f.parent === this.folder && !f.trashed).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const n = this.picked?.size ?? 0;
      main.append(
        h('div', { class: 'lib-head' },
          h('div', {},
            h('div', { class: 'lib-kicker lib-path' }, here ? h('button', { 'data-drop': coll.id + '|', onclick: () => this.open(undefined) }, coll.name) : 'Collection',
              ...path.slice(0, -1).flatMap((f) => [' › ', h('button', { 'data-drop': coll.id + '|' + f.id, onclick: () => this.open(f.id) }, f.name)])),
            h('h1', {}, here ? h('button', { class: 'icon-btn', html: icons.back, title: 'Up one folder', onclick: () => this.open(here.parent) }) : null, here?.name ?? coll.name,
              h('button', { class: 'icon-btn', html: icons.more, title: 'Options', onclick: (e: Event) => here ? this.folderMenu(here, e.currentTarget as HTMLElement) : this.collMenu(coll, e.currentTarget as HTMLElement) })),
            h('div', { class: 'lib-sub' }, [folders.length ? `${folders.length} folder${folders.length === 1 ? '' : 's'}` : '', `${docs.length} document${docs.length === 1 ? '' : 's'}`].filter(Boolean).join(' · '))),
          h('div', { class: 'lib-actions' },
            docs.length + folders.length ? h('button', { class: 'btn outline', onclick: () => { this.picked = this.picked ? null : new Set(); this.render(); } }, this.picked ? 'Done' : 'Select') : null,
            h('button', { class: 'btn outline', title: 'Open project files (.sketchapp)', onclick: () => this.importFiles() }, 'Import'),
            h('button', { class: 'btn outline', onclick: () => this.newFolder() }, h('span', { class: 'ic', html: icons.folder }), 'New folder'),
            h('button', { class: 'btn primary', onclick: () => this.newDoc() }, h('span', { class: 'ic', html: icons.page }), 'New document'))),
        docs.length + folders.length ? h('div', { class: 'lib-grid' }, ...folders.map((f) => this.folderCard(f)), ...docs.map((d) => this.card(d, false))) : h('div', { class: 'lib-empty' },
          h('p', {}, here ? 'This folder is empty.' : 'No documents yet.'),
          h('button', { class: 'btn primary', onclick: () => this.newDoc() }, here ? 'New document here' : 'Create your first canvas')));
      if (this.picked) main.append(h('div', { class: 'lib-pickbar' }, h('span', {}, n ? `${n} selected` : 'Tap what you want to select'),
        h('button', { class: 'btn small', onclick: () => { const all = [...folders, ...docs]; this.picked = n === all.length ? new Set() : new Set(all.map((x) => x.id)); this.render(); } }, n && n === docs.length + folders.length ? 'None' : 'All'),
        h('button', { class: 'btn small', disabled: !n, onclick: () => this.moveDialog([...this.picked!]) }, 'Move to…'),
        h('button', { class: 'btn small', disabled: !n, onclick: () => this.exportItems([...this.picked!]) }, 'Save as a project file'),
        h('button', { class: 'btn small danger-outline', disabled: !n, onclick: () => this.trashItems([...this.picked!]) }, 'Move to Trash')));
    }
    this.el.replaceChildren(side, main);
  }

  private coll() { return this.collections.find((c) => c.id === this.current); }

  /** A folder and every folder inside it. */
  private inside(c: Collection, f: Folder) { return (c.folders ?? []).filter((x) => folderPath(c, x.id).includes(f)); }
  private docsIn(c: Collection, f: Folder) { return this.docs.filter((d) => d.collection === c.id && folderPath(c, d.folder).includes(f)); }

  private open(folder?: string) { this.folder = folder; this.picked = null; this.render(); }

  private card(d: DocMeta, trash: boolean) {
    let url = '';
    if (d.thumb) { url = URL.createObjectURL(d.thumb); this.urls.push(url); }
    const more = h('button', { class: 'card-more', html: icons.more, onclick: (e: Event) => { e.stopPropagation(); this.docMenu(d, e.currentTarget as HTMLElement, trash); } });
    const el = h('div', { class: 'doc-card' + (this.picked?.has(d.id) ? ' picked' : ''), onclick: () => {
      if (this.picked) this.pick(d.id); else if (!trash) this.openDoc(d.id); else toast('Restore it to open it');
    } },
      h('div', { class: 'card-thumb', style: { aspectRatio: `${d.width} / ${d.height}` } }, url ? h('img', { src: url, alt: '', draggable: 'false' }) : null),
      h('div', { class: 'card-info' },
        h('div', { class: 'card-name' }, d.name),
        h('div', { class: 'card-sub' }, `${TYPE_NAMES[d.type] ?? 'Canvas'} · ${d.width}×${d.height} · ${timeAgo(d.updated)}`)),
      this.picked ? h('span', { class: 'card-tick' }, this.picked.has(d.id) ? '✓' : '') : more);
    if (!trash) this.dragCard(el, d.id, d.name);
    return el;
  }

  private folderCard(f: Folder) {
    const c = this.coll()!, docs = this.docsIn(c, f).filter((d) => !d.trashed).sort((a, b) => b.updated - a.updated);
    const pics = docs.filter((d) => d.thumb).slice(0, 4).map((d) => { const u = URL.createObjectURL(d.thumb!); this.urls.push(u); return h('img', { src: u, alt: '', draggable: 'false' }); });
    const more = h('button', { class: 'card-more', html: icons.more, onclick: (e: Event) => { e.stopPropagation(); this.folderMenu(f, e.currentTarget as HTMLElement); } });
    const el = h('div', { class: 'doc-card folder-card' + (this.picked?.has(f.id) ? ' picked' : ''), 'data-drop': c.id + '|' + f.id, onclick: () => { if (this.picked) this.pick(f.id); else this.open(f.id); } },
      h('div', { class: 'card-thumb fc-pics' }, ...(pics.length ? pics : [h('span', { class: 'fc-ic', html: icons.folder })])),
      h('div', { class: 'card-info' }, h('div', { class: 'card-name' }, h('span', { class: 'ic', html: icons.folder }), f.name), h('div', { class: 'card-sub' }, `Folder · ${docs.length} document${docs.length === 1 ? '' : 's'}`)),
      this.picked ? h('span', { class: 'card-tick' }, this.picked.has(f.id) ? '✓' : '') : more);
    this.dragCard(el, f.id, f.name);
    return el;
  }

  private pick(id: string) { const p = this.picked!; if (p.has(id)) p.delete(id); else p.add(id); this.render(); }

  /** A folder or collection in the Trash. */
  private goneCard(name: string, kind: string, ic: string, docs: DocMeta[], restore: () => void, remove: () => Promise<void>, c: Collection) {
    const more = h('button', { class: 'card-more', html: icons.more, onclick: (e: Event) => {
      e.stopPropagation();
      let close = () => {};
      close = popover(e.currentTarget as HTMLElement, menuList([
        { label: 'Restore', icon: icons.restore, onclick: async () => { restore(); await store.putCollection(c); await this.reload(); toast('Restored'); } },
        { label: 'Delete forever', icon: icons.trash, danger: true, onclick: async () => {
          for (const d of docs) if (!(await this.okToRemove(d, true))) return;
          if (await dialog({ title: `Delete “${name}” forever?`, body: `Its ${docs.length} document${docs.length === 1 ? '' : 's'} will be deleted too. This can’t be undone.`, buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete forever', value: 'ok', danger: true }] }) !== 'ok') return;
          for (const d of docs) await store.deleteDocForever(d.id);
          await remove(); await this.reload();
        } },
      ], () => close()));
    } });
    return h('div', { class: 'doc-card folder-card' }, h('div', { class: 'card-thumb fc-pics' }, h('span', { class: 'fc-ic', html: ic })),
      h('div', { class: 'card-info' }, h('div', { class: 'card-name' }, name), h('div', { class: 'card-sub' }, `${kind} · ${docs.length} document${docs.length === 1 ? '' : 's'}`)), more);
  }

  /** Hold a card, then drag it onto a folder, a collection or the Trash. Selected cards move together. */
  private dragCard(el: HTMLElement, id: string, name: string) {
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      let ghost: HTMLElement | null = null, over: HTMLElement | null = null;
      const x0 = e.clientX, y0 = e.clientY;
      const stopScroll = (t: TouchEvent) => { if (ghost) t.preventDefault(); };
      const start = () => {
        const n = this.picked?.has(id) ? this.picked.size : 1;
        ghost = h('div', { class: 'drag-ghost' }, n > 1 ? `${n} items` : name);
        document.body.append(ghost);
        place(x0, y0);
        el.classList.add('drag-src');
        navigator.vibrate?.(15);
      };
      const place = (x: number, y: number) => { if (ghost) { ghost.style.left = x + 12 + 'px'; ghost.style.top = y + 8 + 'px'; } };
      const hold = window.setTimeout(start, 380);
      const move = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        if (!ghost) {
          if (Math.hypot(m.clientX - x0, m.clientY - y0) < 8) return;
          clearTimeout(hold);
          if (e.pointerType === 'mouse') start(); else { end(); return; }
        }
        place(m.clientX, m.clientY);
        const t = (document.elementFromPoint(m.clientX, m.clientY)?.closest('[data-drop]') ?? null) as HTMLElement | null;
        if (t !== over) { over?.classList.remove('drop-on'); over = t && t !== el ? t : null; over?.classList.add('drop-on'); }
      };
      const end = () => {
        clearTimeout(hold);
        ghost?.remove(); over?.classList.remove('drop-on'); el.classList.remove('drag-src');
        removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', end); removeEventListener('touchmove', stopScroll);
      };
      const up = (u: PointerEvent) => {
        if (u.pointerId !== e.pointerId) return;
        const was = ghost, to = over?.dataset.drop;
        end();
        if (!was) return;
        // the click that follows a drag must not open the card
        const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
        addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', eat, true), 50);
        if (!to) return;
        const ids = this.picked?.has(id) ? [...this.picked] : [id];
        if (to === TRASH) void this.trashItems(ids); else { const [c, f] = to.split('|'); void this.moveItems(ids, c, f || undefined); }
      };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', end);
      addEventListener('touchmove', stopScroll, { passive: false });
    });
  }

  private async moveItems(ids: string[], to: string, folder?: string) {
    const target = this.collections.find((c) => c.id === to)!, changed = new Set<Collection>();
    for (const id of ids) {
      const d = this.docs.find((x) => x.id === id);
      if (d) { d.collection = to; d.folder = folder; await store.putMeta(d); continue; }
      const c = this.collections.find((x) => x.folders?.some((f) => f.id === id)), f = c?.folders?.find((x) => x.id === id);
      if (!c || !f) continue;
      if (folderPath(target, folder).includes(f)) { toast('A folder can’t go inside itself'); continue; }
      if (c !== target) {
        const fs = this.inside(c, f), docs = this.docsIn(c, f);
        c.folders = c.folders!.filter((x) => !fs.includes(x));
        target.folders = [...(target.folders ?? []), ...fs];
        for (const x of docs) { x.collection = to; await store.putMeta(x); }
      }
      f.parent = folder;
      changed.add(c).add(target);
    }
    for (const c of changed) await store.putCollection(c);
    this.picked = null;
    await this.reload();
    toast('Moved to ' + (folderPath(target, folder).pop()?.name ?? target.name));
  }

  /** Move to…: every collection and folder. */
  private async moveDialog(ids: string[]) {
    const moving = this.collections.flatMap((c) => (c.folders ?? []).filter((f) => ids.includes(f.id)).flatMap((f) => this.inside(c, f)));
    let to = '';
    const list = h('div', { class: 'mv-list' });
    const row = (label: string, depth: number, value: string, ic: string) => h('button', { class: 'menu-item', style: { paddingLeft: 10 + depth * 18 + 'px' }, onclick: (e: Event) => {
      to = value; list.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); (e.currentTarget as HTMLElement).classList.add('on');
    } }, h('span', { class: 'mi-ic', html: ic }), label);
    for (const c of this.collections.filter((x) => !x.trashed)) {
      list.append(row(c.name, 0, c.id + '|', icons.collection));
      const walkF = (parent: string | undefined, depth: number) => { for (const f of (c.folders ?? []).filter((x) => x.parent === parent && !x.trashed && !moving.includes(x))) { list.append(row(f.name, depth, c.id + '|' + f.id, icons.folder)); walkF(f.id, depth + 1); } };
      walkF(undefined, 1);
    }
    if (await dialog({ title: ids.length > 1 ? `Move ${ids.length} items to…` : 'Move to…', body: list, buttons: [{ label: 'Cancel', value: '' }, { label: 'Move', value: 'ok', primary: true }] }) !== 'ok' || !to) return;
    const [c, f] = to.split('|');
    await this.moveItems(ids, c, f || undefined);
  }

  private async trashItems(ids: string[]) {
    for (const id of ids) {
      const d = this.docs.find((x) => x.id === id);
      if (d) { if (!(await this.okToRemove(d, false))) continue; d.trashed = true; await store.putMeta(d); continue; }
      const c = this.collections.find((x) => x.folders?.some((f) => f.id === id)), f = c?.folders?.find((x) => x.id === id);
      if (!c || !f) continue;
      f.trashed = true;
      await store.putCollection(c);
      if (this.folder && folderPath(c, this.folder).includes(f)) this.folder = f.parent;
    }
    this.picked = null;
    await this.reload();
    toast('Moved to Trash');
  }

  private async exportItems(ids: string[]) {
    const docs = this.docs.filter((d) => !d.trashed && (ids.includes(d.id) || folderPath(this.collections.find((c) => c.id === d.collection), d.folder).some((f) => ids.includes(f.id))));
    if (!docs.length) { toast('No documents in there'); return; }
    toast('Making the project file…');
    try {
      saveFile(await exportProject(docs.map((d) => d.id)), (docs.length === 1 ? docs[0].name : `Sketchapp ${docs.length} documents`) + '.sketchapp');
      toast('Project file saved');
    } catch (e) { toast('That didn’t work: ' + (e as Error).message); }
  }

  private async importFiles() {
    const files = await pickFiles('.sketchapp,.zip,application/zip,application/octet-stream', true);
    const names: string[] = [];
    for (const f of files) { try { names.push(...await importProject(f, this.current, this.folder)); } catch (e) { toast(`“${f.name}”: ${(e as Error).message}`); } }
    if (names.length) { await this.reload(); toast(names.length === 1 ? `“${names[0]}” added` : `${names.length} documents added`); }
  }

  private async newFolder() {
    const n = await prompt('New folder', 'New folder', 'Create');
    if (!n) return;
    const c = this.coll()!;
    c.folders = [...(c.folders ?? []), { id: uid(), name: n, parent: this.folder }];
    await store.putCollection(c);
    await this.reload();
  }

  private folderMenu(f: Folder, anchor: HTMLElement) {
    const c = this.coll()!;
    let close = () => {};
    close = popover(anchor, menuList([
      { label: 'Rename', icon: icons.edit, onclick: async () => { const n = await prompt('Rename folder', f.name, 'Rename'); if (n) { f.name = n; await store.putCollection(c); await this.reload(); } } },
      { label: 'Move to…', icon: icons.folder, onclick: () => void this.moveDialog([f.id]) },
      { label: 'Save as a project file', icon: icons.page, onclick: () => void this.exportItems([f.id]) },
      { label: 'Move to Trash', icon: icons.trash, danger: true, onclick: () => void this.trashItems([f.id]) },
    ], () => close()));
  }

  private select(id: string) {
    this.current = id;
    this.folder = undefined;
    this.picked = null;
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
        label: 'Delete collection', danger: true, disabled: this.collections.filter((x) => !x.trashed).length <= 1, onclick: async () => {
          const r = await dialog({ title: `Delete “${c.name}”?`, body: 'Its documents go to the Trash, where you can restore them.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'ok', danger: true }] });
          if (r !== 'ok') return;
          c.trashed = true;
          await store.putCollection(c);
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
      { label: 'Restore', icon: icons.restore, onclick: async () => { d.trashed = false; const c = this.collections.find((x) => x.id === d.collection); if (!c || c.trashed) { d.collection = this.collections.find((x) => !x.trashed)!.id; d.folder = undefined; } else if (inTrash(d, this.collections)) d.folder = undefined; await store.putMeta(d); await this.reload(); toast('Restored'); } },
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
      { label: 'Move to…', icon: icons.folder, onclick: () => void this.moveDialog([d.id]) },
      { label: 'Duplicate', icon: icons.duplicate, onclick: () => void this.duplicate(d) },
      { label: 'Save as a project file', icon: icons.page, onclick: () => void this.exportItems([d.id]) },
      { label: 'Move to Trash', icon: icons.trash, danger: true, onclick: () => void this.trashItems([d.id]) },
    ];
    close = popover(anchor, menuList(items, () => close()));
  }

  private async duplicate(d: DocMeta) {
    const [data, tiles] = await Promise.all([store.getDoc(d.id), store.getTiles(d.id)]);
    if (!data) return;
    const id = uid();
    await store.saveDoc({ ...d, id, name: d.name + ' copy', created: Date.now(), updated: Date.now() }, { ...data, id }, tiles.map((t) => ({ ...t, id: id + t.id.slice(d.id.length), doc: id })), []);
    await this.reload();
    toast('Copy made');
  }

  private async emptyTrash() {
    const r = await dialog({ title: 'Empty the Trash?', body: 'Everything in the Trash is deleted forever.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Empty Trash', value: 'ok', danger: true }] });
    if (r !== 'ok') return;
    for (const d of this.docs.filter((x) => inTrash(x, this.collections))) await store.deleteDocForever(d.id);
    for (const c of this.collections) {
      if (c.trashed) { await store.deleteCollection(c.id); continue; }
      const gone = (c.folders ?? []).filter((f) => folderPath(c, f.id).some((x) => x.trashed));
      if (gone.length) { c.folders = c.folders!.filter((f) => !gone.includes(f)); await store.putCollection(c); }
    }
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
    const meta: DocMeta = { id, name: name.value.trim() || 'Untitled', type: kind, width: W, height: H, collection: this.current, folder: this.folder, trashed: false, created: now, updated: now };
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
