// Fonts for Text: the bundled ones (all free, SIL Open Font License) work offline; imported font
// files are kept on the device and travel inside exported project files.

import '@fontsource/nunito/latin-400.css'; import '@fontsource/nunito/latin-ext-400.css'; import '@fontsource/nunito/cyrillic-400.css';
import '@fontsource/nunito/latin-700.css'; import '@fontsource/nunito/latin-ext-700.css';
import '@fontsource/lora/latin-400.css'; import '@fontsource/lora/latin-ext-400.css'; import '@fontsource/lora/cyrillic-400.css';
import '@fontsource/lora/latin-700.css'; import '@fontsource/lora/latin-ext-700.css';
import '@fontsource/playfair-display/latin-400.css'; import '@fontsource/playfair-display/latin-ext-400.css';
import '@fontsource/roboto-mono/latin-400.css'; import '@fontsource/roboto-mono/latin-ext-400.css';
import '@fontsource/patrick-hand/latin-400.css'; import '@fontsource/patrick-hand/latin-ext-400.css';
import '@fontsource/caveat/latin-400.css'; import '@fontsource/caveat/latin-ext-400.css'; import '@fontsource/caveat/cyrillic-400.css';
import '@fontsource/bangers/latin-400.css'; import '@fontsource/bangers/latin-ext-400.css';
import '@fontsource/press-start-2p/latin-400.css'; import '@fontsource/press-start-2p/latin-ext-400.css';
import { store } from '../store/db';

/** Stored name → what the menu says. */
export const FONTS: [string, string][] = [
  ['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono'], ['rounded', 'Rounded'], ['hand', 'Handwritten'],
  ['Nunito', 'Nunito'], ['Lora', 'Lora'], ['Playfair Display', 'Playfair'], ['Roboto Mono', 'Roboto Mono'], ['Patrick Hand', 'Patrick Hand'],
  ['Caveat', 'Caveat'], ['Bangers', 'Bangers (comic)'], ['Press Start 2P', 'Pixel'],
];
const user = new Map<string, Blob>();
export const userFonts = () => [...user.keys()];
export const fontBlob = (name: string) => user.get(name);
const waiting = new Set<() => void>();
export function onFontLoaded(f: () => void) { waiting.add(f); return () => { waiting.delete(f); }; }

const asked = new Set<string>();
/** Loads a font the first time a Text uses it, then redraws. */
export function needFont(font: string, sample: string) {
  if (font === 'sans' || font === 'serif' || font === 'mono') return;
  // tablets don't have the usual system fonts for these two
  if (font === 'rounded') font = 'Nunito';
  if (font === 'hand') font = 'Patrick Hand';
  const key = font + '|' + [...new Set(sample)].sort().join('');
  if (asked.has(key)) return;
  asked.add(key);
  if (document.fonts.check(`20px "${font}"`, sample)) return;
  document.fonts.load(`20px "${font}"`, sample).then(() => waiting.forEach((f) => f())).catch(() => {});
}

async function register(name: string, blob: Blob) {
  const face = new FontFace(name, await blob.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  user.set(name, blob);
}

/** Adds a font file (.ttf, .otf, .woff, .woff2). Returns the name to use. */
export async function importFont(file: Blob, fileName: string): Promise<string> {
  const name = fileName.replace(/\.[^.]+$/, '').replace(/["\\]/g, '').trim() || 'My font';
  await register(name, file);
  await store.putExtra({ id: 'font:' + name, doc: '~fonts', blob: file });
  return name;
}

export async function loadUserFonts() {
  for (const r of await store.extras('~fonts')) { try { await register(r.id.slice(5), r.blob); } catch { /* unreadable font */ } }
}
