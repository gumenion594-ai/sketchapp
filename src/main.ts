import './styles.css';
import { Library } from './ui/library';
import { Editor } from './ui/editor';
import { MovieEditor } from './ui/movieEditor';
import { store } from './store/db';
import { toast } from './ui/dom';
import { loadUserFonts } from './engine/fonts';

const app = document.getElementById('app')!;
let library: Library | null = null;
let editor: Editor | MovieEditor | null = null;

async function showLibrary() {
  editor = null;
  library = new Library(openDoc);
  await library.mount(app);
}

async function openDoc(id: string) {
  const [meta, data, tiles] = await Promise.all([store.getMeta(id), store.getDoc(id), store.getTiles(id)]);
  if (!meta || !data) { toast('Could not open that document'); return; }
  library?.destroy();
  library = null;
  if (meta.type === 'movie') {
    const m = new MovieEditor(meta, data, () => { showLibrary(); }, (id) => { void openDoc(id); });
    editor = m;
    await m.load(tiles);
    m.mount(app);
    return;
  }
  const ed = new Editor(meta, data, () => { showLibrary(); });
  editor = ed;
  await ed.loadTiles(tiles);
  ed.mount(app);
}

// Keep the browser from zooming or scrolling the page on the tablet.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => { if ((e.target as HTMLElement).closest?.('.stage')) e.preventDefault(); }, { passive: false });

// Ask the browser to keep this site's storage (test drawings) instead of clearing it under pressure.
navigator.storage?.persist?.().catch(() => {});

window.addEventListener('beforeunload', () => { void editor?.save(); });

loadUserFonts().catch(() => {}).then(showLibrary);
