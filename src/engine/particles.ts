// Particles: snow, rain, sparks… Every particle's whole life comes from its number and the seed, so
// any moment can be drawn directly and always looks the same.

import { Obj } from '../model/types';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Seconds since the start for a frame, by its set of layers (the one thing every way of drawing passes on). */
export const frameClock = new WeakMap<object, number>();

export const PARTICLES: Record<string, { name: string; p: Record<string, any> }> = {
  dust: { name: 'Dust', p: { look: 'dot', rate: 16, life: 6, speed: 12, dir: 0, spread: 360, gravity: 0, wind: 5, size: 6, size1: 6, c0: '#b9a67e', c1: '#b9a67e', alpha: 0.6, spin: 0 } },
  snow: { name: 'Snow', p: { look: 'dot', rate: 35, life: 9, speed: 95, dir: 92, spread: 35, gravity: 0, wind: 8, size: 12, size1: 12, c0: '#ffffff', c1: '#e6f0ff', alpha: 0.95, spin: 0 } },
  rain: { name: 'Rain', p: { look: 'streak', rate: 220, life: 0.7, speed: 1500, dir: 98, spread: 2, gravity: 0, wind: 0, size: 3, size1: 3, c0: '#7fa8d6', c1: '#7fa8d6', alpha: 0.7, spin: 0 } },
  sparks: { name: 'Sparks', p: { look: 'streak', rate: 90, life: 0.9, speed: 420, dir: 270, spread: 200, gravity: 700, wind: 0, size: 6, size1: 1, c0: '#fff0a0', c1: '#ff4d00', alpha: 1, spin: 0 } },
  smoke: { name: 'Smoke', p: { look: 'soft', rate: 14, life: 4, speed: 80, dir: 270, spread: 30, gravity: -12, wind: 14, size: 50, size1: 170, c0: '#6f7278', c1: '#c6c8cc', alpha: 0.35, spin: 0 } },
  bubbles: { name: 'Bubbles', p: { look: 'ring', rate: 9, life: 5, speed: 75, dir: 270, spread: 30, gravity: -6, wind: 0, size: 18, size1: 30, c0: '#69b7ff', c1: '#b5dcff', alpha: 0.9, spin: 0 } },
  leaves: { name: 'Leaves', p: { look: 'leaf', rate: 6, life: 7, speed: 110, dir: 80, spread: 60, gravity: 0, wind: 22, size: 30, size1: 30, c0: '#c8621b', c1: '#8d9b2c', alpha: 1, spin: 140 } },
};

function hash(n: number, seed: number, k: number) {
  let h = Math.imul(n | 0, 374761393) ^ Math.imul(seed | 0, 668265263) ^ Math.imul(k, 2147483647 / 7 | 0);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const rgb = (c: string) => { const n = parseInt((c || '#000000').slice(1), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; };

export interface Source { x: number; y: number; w: number; h: number; path?: { x: number; y: number }[]; inside?: Path2D; line?: boolean }

/** Draws all particles alive at `t` seconds. `src` is where they start; `sprite` replaces the built-in looks. */
export function drawParticles(o: Obj, ctx: Ctx, src: Source, t: number, sprite: OffscreenCanvas | null) {
  const p = o.props ?? {}, life = Math.max(0.05, p.life ?? 5), rate = Math.max(0.1, Math.min(600, p.rate ?? 20)), seed = p.seed ?? 1;
  const last = Math.floor(t * rate), first = Math.max(p.fresh ? 0 : -1e9, Math.ceil((t - life) * rate));
  const a = rgb(p.c0), b = rgb(p.c1 ?? p.c0), base = ctx.globalAlpha, look = p.look ?? 'dot';
  const edge = (p.from === 'outline' || src.line) && src.path && src.path.length > 1;
  const probe = src.inside && !edge ? new OffscreenCanvas(1, 1).getContext('2d')! : null;
  ctx.save();
  for (let i = Math.max(first, last - 6000); i <= last; i++) {
    const age = t - i / rate;
    if (age < 0 || age > life) continue;
    const r = (k: number) => hash(i, seed, k), f = age / life;
    let x = 0, y = 0;
    if (edge) { const q = r(1) * (src.path!.length - 1), j = Math.floor(q), u = src.path![j], v = src.path![j + 1] ?? u; x = u.x + (v.x - u.x) * (q - j); y = u.y + (v.y - u.y) * (q - j); } else for (let k = 0; k < 8; k++) {
      x = src.x + r(1 + k * 20) * src.w; y = src.y + r(2 + k * 20) * src.h;
      if (!probe || probe.isPointInPath(src.inside!, x, y)) break;
    }
    const dir = ((p.dir ?? 90) + (r(3) - 0.5) * (p.spread ?? 0)) * Math.PI / 180, sp = (p.speed ?? 50) * (0.7 + 0.6 * r(4));
    const vx = Math.cos(dir) * sp, vy = Math.sin(dir) * sp, wob = look === 'streak' ? 0 : Math.sin(age * 1.7 + r(5) * 6.3) * Math.min(24, sp * 0.18);
    x += vx * age + 0.5 * (p.wind ?? 0) * age * age + wob; y += vy * age + 0.5 * (p.gravity ?? 0) * age * age;
    const size = Math.max(0, (p.size ?? 8) + ((p.size1 ?? p.size ?? 8) - (p.size ?? 8)) * f) * (0.6 + 0.8 * r(6));
    if (size < 0.1) continue;
    const fade = p.fade === false ? 1 : Math.min(1, f / 0.12, (1 - f) / 0.25);
    ctx.globalAlpha = base * Math.max(0, fade) * (p.alpha ?? 1);
    const col = `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * (look === 'leaf' ? r(7) : f))).join()})`;
    ctx.fillStyle = col; ctx.strokeStyle = col;
    const turn = (r(8) * 360 + (p.spin ?? 0) * age * (r(9) < 0.5 ? -1 : 1)) * Math.PI / 180;
    if (sprite) {
      const k = size * 2 / Math.max(sprite.width, sprite.height);
      ctx.save(); ctx.translate(x, y); if (p.spin || p.scatterTurn) ctx.rotate(turn); ctx.scale(k, k); ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2); ctx.restore();
    } else if (look === 'streak') {
      const VX = vx + (p.wind ?? 0) * age, VY = vy + (p.gravity ?? 0) * age, l = Math.min(0.03, age);
      ctx.lineWidth = size; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x - VX * l, y - VY * l); ctx.lineTo(x, y); ctx.stroke();
    } else if (look === 'soft') {
      const g = ctx.createRadialGradient(x, y, 0, x, y, size), c = col.slice(4, -1);
      g.addColorStop(0, `rgba(${c},1)`); g.addColorStop(0.5, `rgba(${c},.45)`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g; ctx.fillRect(x - size, y - size, size * 2, size * 2);
    } else if (look === 'ring') {
      ctx.lineWidth = Math.max(1, size * 0.12); ctx.beginPath(); ctx.arc(x, y, size, 0, 6.3); ctx.stroke();
      ctx.beginPath(); ctx.arc(x - size * 0.35, y - size * 0.35, size * 0.18, 0, 6.3); ctx.fill();
    } else if (look === 'leaf') {
      ctx.save(); ctx.translate(x, y); ctx.rotate(turn); ctx.scale(1, 0.25 + 0.75 * Math.abs(Math.cos(turn * 1.3)));
      ctx.beginPath(); ctx.moveTo(-size, 0); ctx.quadraticCurveTo(0, -size * 0.75, size, 0); ctx.quadraticCurveTo(0, size * 0.75, -size, 0); ctx.fill(); ctx.restore();
    } else { ctx.beginPath(); ctx.arc(x, y, size / 2, 0, 6.3); ctx.fill(); }
  }
  ctx.restore();
}
