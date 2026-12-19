// Searching for reference pictures online (no AI, just image search): Openverse and Wikimedia
// Commons, both free and without an account. Results show as a grid; tapping one downloads it.
// Google Images can't be shown inside the app, so it opens in the browser instead.

import { h, toast } from './dom';

export interface Credit { title: string; creator: string; license: string; page: string; source: string }
export interface Found { blob: Blob; credit: Credit }

interface Hit { thumb: string; full: string; fallback?: string; credit: Credit; w?: number; h?: number }

/** Wikimedia asks apps to say who they are; browsers can't change User-Agent, so this header does it. */
const WM_HEADERS = { 'Api-User-Agent': 'Sketchapp/0.7 (drawing app; reference picture search)' };

const SOURCES: [string, string][] = [['openverse', 'Openverse'], ['commons', 'Wikimedia Commons']];

async function searchOpenverse(q: string, page: number): Promise<Hit[]> {
  const r = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20&page=${page}&mature=false`);
  if (!r.ok) throw new Error(`Openverse answered ${r.status}`);
  const j = await r.json();
  return (j.results ?? []).map((x: Record<string, any>) => ({
    thumb: x.thumbnail || `https://api.openverse.org/v1/images/${x.id}/thumb/`,
    full: x.url, fallback: `https://api.openverse.org/v1/images/${x.id}/thumb/?full_size=true`,
    w: x.width, h: x.height,
    credit: { title: x.title || 'Image', creator: x.creator || '', license: `${(x.license || '').toUpperCase()} ${x.license_version || ''}`.trim(), page: x.foreign_landing_url || '', source: 'Openverse' },
  }));
}

const strip = (s: string) => { const d = document.createElement('div'); d.innerHTML = s; return (d.textContent || '').trim(); };

async function searchCommons(q: string, page: number): Promise<Hit[]> {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6'
    + `&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrlimit=20&gsroffset=${(page - 1) * 20}`
    + '&prop=imageinfo&iiprop=url|extmetadata|size&iiurlwidth=1600&iiextmetadatafilter=Artist|LicenseShortName|ObjectName';
  const r = await fetch(u, { headers: WM_HEADERS });
  if (!r.ok) throw new Error(`Wikimedia answered ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.info || 'Wikimedia search failed');
  const pages = Object.values(j.query?.pages ?? {}) as Record<string, any>[];
  pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return pages.filter((p) => p.imageinfo?.[0]).map((p) => {
    const ii = p.imageinfo[0], md = ii.extmetadata ?? {};
    const small = String(ii.thumburl || ii.url).replace(/\/(\d+)px-/, '/330px-');
    return {
      thumb: small, full: ii.thumburl || ii.url, fallback: ii.url, w: ii.width, h: ii.height,
      credit: { title: strip(md.ObjectName?.value ?? p.title.replace(/^File:/, '').replace(/\.\w+$/, '')), creator: strip(md.Artist?.value ?? ''),
        license: strip(md.LicenseShortName?.value ?? ''), page: ii.descriptionurl ?? '', source: 'Wikimedia Commons' },
    };
  });
}

async function download(hit: Hit): Promise<Blob> {
  for (const u of [hit.full, hit.fallback]) {
    if (!u) continue;
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      const b = await r.blob();
      if (b.type.startsWith('image/') && !b.type.includes('svg')) return b;
    } catch { /* the site doesn't allow downloading from the app: try the next */ }
  }
  throw new Error('This picture can’t be downloaded here. Try another one.');
}

export function openGoogleImages(q: string) {
  window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`, '_blank', 'noopener');
}

/** The search sheet. Resolves with the chosen picture, or null when closed. */
export function searchImages(initial = ''): Promise<Found | null> {
  return new Promise((resolve) => {
    let src = localStorage.getItem('sketchapp.imgsrc') || 'openverse';
    let page = 1, query = '', busy = false;
    const input = h('input', { class: 'is-input', type: 'search', placeholder: 'Search pictures (e.g. horse running)', value: initial }) as HTMLInputElement;
    const srcSel = h('select', { class: 'param-select is-src' }, ...SOURCES.map(([k, n]) => h('option', { value: k, selected: k === src }, n))) as HTMLSelectElement;
    const grid = h('div', { class: 'is-grid' });
    const status = h('div', { class: 'is-status' });
    const more = h('button', { class: 'btn small', style: { display: 'none' } }, 'More results');
    const done = (v: Found | null) => { back.remove(); document.removeEventListener('keydown', esc, true); resolve(v); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    const run = async (append: boolean) => {
      const q = input.value.trim();
      if (!q || busy) return;
      if (!navigator.onLine) { status.textContent = 'You’re offline. Image search works when the device is online.'; return; }
      if (!append) { page = 1; grid.replaceChildren(); }
      query = q; busy = true;
      status.textContent = 'Searching…';
      try {
        const hits = await (src === 'commons' ? searchCommons(q, page) : searchOpenverse(q, page));
        status.textContent = hits.length || append ? '' : 'Nothing found. Try other words or another source.';
        more.style.display = hits.length >= 20 ? '' : 'none';
        for (const hit of hits) {
          const img = h('img', { src: hit.thumb, loading: 'lazy', alt: hit.credit.title }) as HTMLImageElement;
          img.onerror = () => cell.remove();
          const cell = h('button', { class: 'is-cell', title: `${hit.credit.title}${hit.credit.creator ? ' · ' + hit.credit.creator : ''}${hit.credit.license ? ' · ' + hit.credit.license : ''}` }, img);
          cell.addEventListener('click', async () => {
            if (busy) return;
            busy = true; cell.classList.add('loading'); status.textContent = 'Downloading…';
            try { done({ blob: await download(hit), credit: hit.credit }); }
            catch (err) { status.textContent = (err as Error).message; cell.classList.remove('loading'); }
            finally { busy = false; }
          });
          grid.append(cell);
        }
      } catch (err) {
        console.warn(err);
        status.textContent = `Couldn’t search ${src === 'commons' ? 'Wikimedia Commons' : 'Openverse'} right now. Try the other source.`;
      } finally { busy = false; }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void run(false); } });
    srcSel.addEventListener('change', () => { src = srcSel.value; localStorage.setItem('sketchapp.imgsrc', src); if (input.value.trim()) void run(false); });
    more.addEventListener('click', () => { page++; void run(true); });
    const box = h('div', { class: 'dialog image-search' },
      h('div', { class: 'is-head' }, h('div', { class: 'dialog-title' }, 'Search reference pictures'),
        h('button', { class: 'fb-btn tiny', title: 'Close', onclick: () => done(null) }, '✕')),
      h('div', { class: 'is-bar' }, input, srcSel, h('button', { class: 'btn small primary', onclick: () => run(false) }, 'Search')),
      status, h('div', { class: 'is-scroll' }, grid, more),
      h('div', { class: 'is-foot' },
        h('span', { class: 'pm-note' }, 'Free pictures from Openverse and Wikimedia Commons. Added as a Reference: shown while drawing, left out of exports.'),
        h('button', { class: 'btn small', title: 'Opens Google Images in the browser. Save a picture there, then use Add → Image.', onclick: () => {
          if (!input.value.trim()) { toast('Type what to search for first'); return; }
          openGoogleImages(input.value.trim());
        } }, 'Open in Google Images')));
    const back = h('div', { class: 'dialog-back', onpointerdown: (e: PointerEvent) => { if (e.target === back) done(null); } }, box);
    document.body.append(back);
    document.addEventListener('keydown', esc, true);
    setTimeout(() => input.focus(), 50);
    if (initial) void run(false);
    void query;
  });
}
