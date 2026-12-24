// Storage. In the web test version everything is kept in the browser (IndexedDB).
// The installed Tauri app will swap this for real project files in a folder;
// the rest of the app only talks to the Store interface below.

import { Collection, DocData, DocMeta, uid } from '../model/types';

export interface TileRecord {
  id: string; // docId/objId/tx,ty
  doc: string;
  obj: string;
  key: string; // tx,ty
  blob: Blob;
}

const DB_NAME = 'sketchapp';
const DB_VER = 2;

/** Things kept beside documents: time-lapse pictures and imported fonts. */
export interface Extra { id: string; doc: string; blob: Blob }

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

function txDone(t: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
}

class Store {
  private dbp: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((res, rej) => {
        const r = indexedDB.open(DB_NAME, DB_VER);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('collections', { keyPath: 'id' });
            db.createObjectStore('meta', { keyPath: 'id' });
            db.createObjectStore('docs', { keyPath: 'id' });
            const t = db.createObjectStore('tiles', { keyPath: 'id' });
            t.createIndex('doc', 'doc');
          }
          if (!db.objectStoreNames.contains('extras')) db.createObjectStore('extras', { keyPath: 'id' }).createIndex('doc', 'doc');
        };
        r.onblocked = () => alert('Sketchapp was updated. Close its other tabs, then this one continues.');
        r.onsuccess = () => {
          // a newer version in another tab needs this one to let go of the storage
          r.result.onversionchange = () => { r.result.close(); this.dbp = null; };
          res(r.result);
        };
        r.onerror = () => rej(r.error);
      });
    }
    return this.dbp;
  }

  async collections(): Promise<Collection[]> {
    const db = await this.db();
    let list = await req(db.transaction('collections').objectStore('collections').getAll()) as Collection[];
    if (!list.some((c) => !c.trashed)) {
      const first: Collection = { id: uid(), name: 'Sketches', order: 0 };
      await this.putCollection(first);
      list = [first, ...list];
    }
    return list.sort((a, b) => a.order - b.order);
  }

  async putCollection(c: Collection) {
    const db = await this.db();
    const t = db.transaction('collections', 'readwrite');
    t.objectStore('collections').put(c);
    await txDone(t);
  }

  async deleteCollection(id: string) {
    const db = await this.db();
    const t = db.transaction('collections', 'readwrite');
    t.objectStore('collections').delete(id);
    await txDone(t);
  }

  async allMeta(): Promise<DocMeta[]> {
    const db = await this.db();
    return await req(db.transaction('meta').objectStore('meta').getAll()) as DocMeta[];
  }

  async putMeta(m: DocMeta) {
    const db = await this.db();
    const t = db.transaction('meta', 'readwrite');
    t.objectStore('meta').put(m);
    await txDone(t);
  }

  async getMeta(id: string): Promise<DocMeta | undefined> {
    const db = await this.db();
    return await req(db.transaction('meta').objectStore('meta').get(id)) as DocMeta | undefined;
  }

  async getDoc(id: string): Promise<DocData | undefined> {
    const db = await this.db();
    return await req(db.transaction('docs').objectStore('docs').get(id)) as DocData | undefined;
  }

  async getTiles(docId: string): Promise<TileRecord[]> {
    const db = await this.db();
    return await req(db.transaction('tiles').objectStore('tiles').index('doc').getAll(docId)) as TileRecord[];
  }

  /** Saves the document tree and changed tiles in one transaction. */
  async saveDoc(meta: DocMeta, data: DocData, put: TileRecord[], del: string[]) {
    const db = await this.db();
    const t = db.transaction(['meta', 'docs', 'tiles'], 'readwrite');
    t.objectStore('meta').put(meta);
    t.objectStore('docs').put(data);
    const ts = t.objectStore('tiles');
    for (const r of put) ts.put(r);
    for (const id of del) ts.delete(id);
    await txDone(t);
  }

  async putExtra(x: Extra) {
    const db = await this.db();
    const t = db.transaction('extras', 'readwrite');
    t.objectStore('extras').put(x);
    await txDone(t);
  }

  async extras(doc: string): Promise<Extra[]> {
    const db = await this.db();
    return await req(db.transaction('extras').objectStore('extras').index('doc').getAll(doc)) as Extra[];
  }

  async extraKeys(doc: string): Promise<string[]> {
    const db = await this.db();
    return await req(db.transaction('extras').objectStore('extras').index('doc').getAllKeys(doc)) as string[];
  }

  async deleteExtras(ids: string[]) {
    const db = await this.db();
    const t = db.transaction('extras', 'readwrite');
    for (const id of ids) t.objectStore('extras').delete(id);
    await txDone(t);
  }

  async deleteDocForever(id: string) {
    await this.deleteExtras(await this.extraKeys(id));
    const db = await this.db();
    const keys = (await this.getTiles(id)).map((r) => r.id);
    const t = db.transaction(['meta', 'docs', 'tiles'], 'readwrite');
    t.objectStore('meta').delete(id);
    t.objectStore('docs').delete(id);
    for (const k of keys) t.objectStore('tiles').delete(k);
    await txDone(t);
  }

  async tileIds(docId: string): Promise<string[]> {
    const db = await this.db();
    return await req(db.transaction('tiles').objectStore('tiles').index('doc').getAllKeys(docId)) as string[];
  }
}

export const store = new Store();
