// Transitions at the end of a scene (and, later, between Animations in a Movie).
// p goes from 0 (no change) towards 1 (fully into the next picture). Pure maths, the same every time.

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const TRANSITIONS: [string, string][] = [
  ['fadeBlack', 'Fade to black'], ['fadeWhite', 'Fade to white'], ['crossfade', 'Crossfade'],
  ['wipeLeft', 'Wipe left'], ['wipeRight', 'Wipe right'], ['wipeUp', 'Wipe up'], ['wipeDown', 'Wipe down'],
  ['slideLeft', 'Slide left'], ['slideRight', 'Slide right'], ['iris', 'Iris (circle closing in)'],
];

/** Fades end fully black/white on the last frame; the others never quite reach the next picture. */
export function transitionProgress(kind: string, j: number, n: number) {
  return kind === 'fadeBlack' || kind === 'fadeWhite' || kind === 'iris' ? j / n : j / (n + 1);
}

/**
 * Draws the transition over `a` (the frame as drawn, in ctx, x/y/w/h on screen).
 * `next` is the next scene's first frame (or null at the very end: black).
 */
export function applyTransition(ctx: Ctx, kind: string, p: number, next: CanvasImageSource | null, x: number, y: number, w: number, h: number) {
  p = Math.max(0, Math.min(1, p));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const drawNext = () => { if (next) ctx.drawImage(next, x, y, w, h); else { ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, h); } };
  if (kind === 'fadeBlack' || kind === 'fadeWhite') {
    ctx.globalAlpha = p;
    ctx.fillStyle = kind === 'fadeBlack' ? '#000' : '#fff';
    ctx.fillRect(x, y, w, h);
  } else if (kind === 'crossfade') {
    ctx.globalAlpha = p;
    drawNext();
  } else if (kind.startsWith('wipe')) {
    ctx.beginPath();
    if (kind === 'wipeLeft') ctx.rect(x + w * (1 - p), y, w * p, h);
    else if (kind === 'wipeRight') ctx.rect(x, y, w * p, h);
    else if (kind === 'wipeUp') ctx.rect(x, y + h * (1 - p), w, h * p);
    else ctx.rect(x, y, w, h * p);
    ctx.clip();
    drawNext();
  } else if (kind.startsWith('slide')) {
    // the old picture slides out while the next one slides in after it
    const dir = kind === 'slideLeft' ? -1 : 1;
    const snap = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    snap.getContext('2d')!.drawImage(ctx.canvas as CanvasImageSource, x, y, w, h, 0, 0, snap.width, snap.height);
    ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, h);
    ctx.drawImage(snap, x + dir * w * p, y, w, h);
    ctx.translate(x - dir * w * (1 - p), y);
    if (next) ctx.drawImage(next, 0, 0, w, h); else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
  } else if (kind === 'iris') {
    const r = Math.hypot(w, h) / 2 * (1 - p);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.arc(x + w / 2, y + h / 2, Math.max(0, r), 0, Math.PI * 2, true);
    ctx.fillStyle = '#000';
    ctx.fill('evenodd');
  }
  ctx.restore();
}
