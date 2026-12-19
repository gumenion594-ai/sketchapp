// Custom brushes: stored on this device, made from scratch, copied from a pen, or imported
// from a brush file (.sketchbrush, GIMP .gbr) or any tip image.

import { BrushDef, BUILTIN_BRUSHES, newCustomBrush, previewStroke, parseGbr, imageToMask, loadTipImage, TipShape, BrushMode, MergeMode, onTipLoaded } from '../engine/brushes';
import { h, toast, dialog } from './dom';
import { slider, toggle } from './controls';
import { icons } from './icons';

const KEY = 'sketchapp.brushes';
let custom: BrushDef[] | null = null;

export function loadCustomBrushes(): BrushDef[] {
  if (custom) return custom;
  try { custom = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { custom = []; }
  if (!Array.isArray(custom)) custom = [];
  return custom!;
}

function saveCustom() {
  try { localStorage.setItem(KEY, JSON.stringify(custom)); }
  catch { toast('Not enough room to save this brush (tip image too big?)'); }
}

export function allBrushes(): BrushDef[] {
  return [...BUILTIN_BRUSHES, ...loadCustomBrushes()];
}

/** Turns a mask canvas into a small PNG data URL for storing in a brush. */
function maskToDataUrl(mask: OffscreenCanvas, max = 256): Promise<string> {
  const s = Math.min(1, max / Math.max(mask.width, mask.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(mask.width * s)); c.height = Math.max(1, Math.round(mask.height * s));
  c.getContext('2d')!.drawImage(mask, 0, 0, c.width, c.height);
  return Promise.resolve(c.toDataURL('image/png'));
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept }) as HTMLInputElement;
    inp.onchange = () => resolve(inp.files?.[0] ?? null);
    inp.click();
  });
}

/** Reads a brush file or tip image. Returns a ready-to-save custom brush. */
async function importFile(file: File, base: BrushDef): Promise<BrushDef | null> {
  const name = file.name.replace(/\.[^.]+$/, '');
  if (/\.(sketchbrush|json)$/i.test(file.name)) {
    try {
      const d = JSON.parse(await file.text());
      if (!d || typeof d !== 'object' || !d.tip) throw new Error();
      return { ...newCustomBrush(base), ...d, id: newCustomBrush().id, custom: true };
    } catch { toast('That file is not a Sketchapp brush'); return null; }
  }
  if (/\.gbr$/i.test(file.name)) {
    const g = parseGbr(await file.arrayBuffer());
    if (!g) { toast('Could not read that .gbr brush'); return null; }
    return { ...newCustomBrush(base), pileUp: true, name: g.name || name, tip: 'image', tipImage: await maskToDataUrl(g.mask), spacing: Math.max(0.02, g.spacing || 0.1) };
  }
  if (/\.(abr|kpp|brushset)$/i.test(file.name)) {
    toast('Photoshop, Krita and Procreate brush files are not supported yet. Import the tip as a PNG instead.');
    return null;
  }
  // any image: becomes the tip
  try {
    const bmp = await createImageBitmap(file);
    const mask = imageToMask(bmp);
    return { ...newCustomBrush(base), pileUp: true, name, tip: 'image', tipImage: await maskToDataUrl(mask) };
  } catch { toast('Could not read that image'); return null; }
}

function download(name: string, text: string) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove();
}

/**
 * The brush editor. `def` = custom brush to edit, or null for a new one (copied from
 * `copyFrom` when given). Calls onDone with the saved brush, or null if deleted/cancelled.
 */
export function brushEditor(def: BrushDef | null, copyFrom: BrushDef | null, color: string, onDone: (b: BrushDef | null) => void) {
  const list = loadCustomBrushes();
  const isNew = !def;
  const b: BrushDef = def ? structuredClone(def) : newCustomBrush(copyFrom ?? undefined);
  if (isNew && copyFrom) b.credit = copyFrom.credit;
  const settings = { ...b.defaults };

  const prev = h('canvas', { class: 'be-preview', width: 640, height: 150 }) as HTMLCanvasElement;
  const tipPrev = h('canvas', { class: 'be-tip', width: 72, height: 72 }) as HTMLCanvasElement;
  let raf = 0;
  const redraw = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const g = prev.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, prev.width, prev.height);
      g.drawImage(previewStroke(b, settings, color, prev.width, prev.height), 0, 0);
      const t = tipPrev.getContext('2d')!;
      t.fillStyle = '#fff'; t.fillRect(0, 0, 72, 72);
      const one = previewTip(b);
      if (one) t.drawImage(one, 0, 0, 72, 72);
    });
  };
  const stopTips = onTipLoaded(redraw);

  const sel = <T extends string>(label: string, value: T, opts: [T, string][], on: (v: T) => void) => {
    const s = h('select', { class: 'param-select' }, ...opts.map(([v, n]) => h('option', { value: v, selected: v === value }, n))) as HTMLSelectElement;
    s.addEventListener('change', () => { on(s.value as T); redraw(); });
    return h('div', { class: 'param-line' }, h('span', {}, label), s);
  };
  const num = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, fmt: (v: number) => string) =>
    slider(label, get(), min, max, step, (v) => { set(v); redraw(); }, fmt);
  const pct = (v: number) => Math.round(v) + '%';

  const nameIn = h('input', { class: 'text-input', value: b.name }) as HTMLInputElement;
  nameIn.addEventListener('input', () => { b.name = nameIn.value || 'My brush'; });

  const tipRow = h('div', { class: 'be-tiprow' });
  const drawTipRow = () => {
    tipRow.replaceChildren(
      tipPrev,
      h('div', { class: 'be-tipside' },
        sel<TipShape>('Tip', b.tip, [['round', 'Round'], ['square', 'Square'], ['chalk', 'Chalk'], ['bristle', 'Bristles'], ['image', 'Image']], (v) => { b.tip = v; if (v === 'image' && !b.tipImage) b.tipImage = 'brushes/splat.png'; drawTipRow(); }),
        b.tip === 'image' ? h('div', { class: 'be-tipbtns' },
          h('button', { class: 'btn small', onclick: async () => {
            const f = await pickFile('image/*,.gbr');
            if (!f) return;
            const got = await importFile(f, b);
            if (got?.tipImage) { b.tipImage = got.tipImage; loadTipImage(b.tipImage); drawTipRow(); redraw(); }
          } }, 'Tip from image…'),
          sel('Downloaded tips', b.tipImage?.startsWith('brushes/') ? b.tipImage : '', [['', 'Choose…'], ...DOWNLOADED_TIPS] as [string, string][], (v) => { if (v) { b.tipImage = v; loadTipImage(v); } }),
        ) : null),
    );
    redraw();
  };
  drawTipRow();

  const body = h('div', { class: 'brush-editor' },
    h('div', { class: 'be-top' }, nameIn),
    prev,
    h('div', { class: 'be-cols' },
      h('div', { class: 'be-col' },
        h('div', { class: 'menu-head' }, 'Tip'),
        tipRow,
        num('Hardness', () => b.hardness * 100, (v) => { b.hardness = v / 100; }, 0, 100, 1, pct),
        num('Roundness', () => b.roundness * 100, (v) => { b.roundness = Math.max(0.05, v / 100); }, 5, 100, 1, pct),
        num('Angle', () => b.angle, (v) => { b.angle = v; }, 0, 179, 1, (v) => v + '°'),
        toggle('Turn with the stroke', b.followDirection, (v) => { b.followDirection = v; redraw(); }),
        num('Spacing', () => b.spacing * 100, (v) => { b.spacing = v / 100; }, 2, 200, 1, pct),
        h('div', { class: 'menu-head' }, 'Paint'),
        sel<BrushMode>('Kind', b.mode, [['paint', 'Paint'], ['mix', 'Paint that mixes (oil)'], ['smudge', 'Smudge'], ['shade', 'Darken (shadow)'], ['light', 'Lighten (light)']], (v) => { b.mode = v; }),
        sel<MergeMode>('Over other strokes', b.merge, [['normal', 'Cover'], ['multiply', 'Build up darker'], ['screen', 'Build up lighter']], (v) => { b.merge = v; }),
        toggle('Dabs pile up in one stroke', !!b.pileUp, (v) => { b.pileUp = v; redraw(); }),
        num('Flow', () => b.flow * 100, (v) => { b.flow = Math.max(0.01, v / 100); }, 1, 100, 1, pct),
        num('Mixing / pick-up', () => b.mix * 100, (v) => { b.mix = v / 100; }, 0, 100, 1, pct),
        num('Wet edges', () => b.wetEdges * 100, (v) => { b.wetEdges = v / 100; }, 0, 100, 1, pct),
      ),
      h('div', { class: 'be-col' },
        h('div', { class: 'menu-head' }, 'Pen pressure'),
        num('Pressure → size', () => b.sizePressure * 100, (v) => { b.sizePressure = v / 100; }, 0, 100, 1, pct),
        num('Smallest size', () => b.minSize * 100, (v) => { b.minSize = v / 100; }, 0, 100, 1, pct),
        num('Pressure → opacity', () => b.opacityPressure * 100, (v) => { b.opacityPressure = v / 100; }, 0, 100, 1, pct),
        num('Pressure curve', () => b.pressureCurve * 100, (v) => { b.pressureCurve = v / 100; }, 30, 300, 5, (v) => (v / 100).toFixed(2)),
        h('div', { class: 'menu-head' }, 'Paper grain'),
        num('Grain', () => b.grain * 100, (v) => { b.grain = v / 100; }, 0, 100, 1, pct),
        num('Grain size', () => b.grainScale * 100, (v) => { b.grainScale = v / 100; }, 25, 400, 5, pct),
        num('Pressure fills grain', () => b.grainPressure * 100, (v) => { b.grainPressure = v / 100; }, 0, 100, 1, pct),
        h('div', { class: 'menu-head' }, 'Randomness'),
        num('Scatter', () => b.scatter * 100, (v) => { b.scatter = v / 100; }, 0, 200, 1, pct),
        num('Size jitter', () => b.sizeJitter * 100, (v) => { b.sizeJitter = v / 100; }, 0, 100, 1, pct),
        num('Angle jitter', () => b.angleJitter * 100, (v) => { b.angleJitter = v / 100; }, 0, 100, 1, pct),
        num('Opacity jitter', () => b.opacityJitter * 100, (v) => { b.opacityJitter = v / 100; }, 0, 100, 1, pct),
        h('div', { class: 'menu-head' }, 'Starting values'),
        num('Size', () => settings.size, (v) => { settings.size = v; }, 1, 300, 1, (v) => v + ' px'),
        num('Opacity', () => settings.opacity * 100, (v) => { settings.opacity = v / 100; }, 1, 100, 1, pct),
        num('Smoothing', () => settings.smoothing * 100, (v) => { settings.smoothing = v / 100; }, 0, 100, 1, pct),
      ),
    ),
    b.credit ? h('p', { class: 'pm-note' }, b.credit) : null,
  );
  const extra = h('div', { class: 'be-extra' },
    h('button', { class: 'btn small', onclick: async () => {
      const f = await pickFile('.sketchbrush,.json,.gbr,image/*,.abr,.kpp,.brushset');
      if (!f) return;
      const got = await importFile(f, b);
      if (!got) return;
      list.push(got); saveCustom(); back.remove(); stopTips();
      toast('Imported “' + got.name + '”'); onDone(got);
    } }, h('span', { class: 'ic', html: icons.import }), 'Import brush file…'),
    h('button', { class: 'btn small', onclick: () => {
      const { id: _id, custom: _c, ...rest } = { ...b, defaults: { ...settings } };
      download((b.name || 'brush').replace(/[^\w -]+/g, '') + '.sketchbrush', JSON.stringify(rest, null, 1));
    } }, h('span', { class: 'ic', html: icons.export }), 'Export'),
    !isNew ? h('button', { class: 'btn small danger-outline', onclick: async () => {
      const r = await dialog({ title: 'Delete “' + b.name + '”?', body: 'This custom brush will be removed from this device.', buttons: [{ label: 'Cancel', value: '' }, { label: 'Delete', value: 'del', danger: true }] });
      if (r !== 'del') return;
      const i = list.findIndex((x) => x.id === b.id);
      if (i >= 0) list.splice(i, 1);
      saveCustom(); back.remove(); stopTips(); onDone(null);
    } }, 'Delete') : null,
  );

  const box = h('div', { class: 'dialog wide' },
    h('div', { class: 'dialog-title' }, isNew ? 'New custom brush' : 'Edit brush'),
    body,
    h('div', { class: 'dialog-buttons spread' }, extra,
      h('div', { class: 'dialog-buttons' },
        h('button', { class: 'btn', onclick: () => { back.remove(); stopTips(); } }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => {
          b.defaults = { ...settings };
          b.custom = true;
          const i = list.findIndex((x) => x.id === b.id);
          if (i >= 0) list[i] = b; else list.push(b);
          saveCustom(); back.remove(); stopTips();
          onDone(b);
        } }, 'Save brush'))),
  );
  const back = h('div', { class: 'dialog-back' }, box);
  document.body.append(back);
  redraw();
}

const DOWNLOADED_TIPS: [string, string][] = [
  ['brushes/flat.png', 'Flat'], ['brushes/rake.png', 'Rake'], ['brushes/rake-textured.png', 'Rake, textured'],
  ['brushes/paint-sketch.png', 'Paint sketch'], ['brushes/paint-rough.png', 'Paint rough'], ['brushes/texture.png', 'Texture'],
  ['brushes/square-rough.png', 'Rough square'], ['brushes/splat.png', 'Splat'], ['brushes/starfield.png', 'Starfield'],
  ['brushes/sparkle.png', 'Sparkle'], ['brushes/leaves.png', 'Leaves'], ['brushes/cracks.png', 'Cracks'],
  ['brushes/chain.png', 'Chain'], ['brushes/hair.png', 'Dots'], ['brushes/blurry-dot.png', 'Blurry dot'], ['brushes/dotted-flat.png', 'Dotted flat'],
];

/** One dab of the brush, for the tip preview. */
function previewTip(b: BrushDef): OffscreenCanvas {
  const flat = 'paint';
  return previewStroke({ ...b, pileUp: true, mode: flat as BrushMode, merge: 'normal', scatter: 0, sizeJitter: 0, angleJitter: 0, opacityJitter: 0 },
    { size: 64, opacity: 1, smoothing: 0 }, '#222', 72, 72, true);
}
