// Draws Meshes, Planes and Dummies with three.js, as seen by a camera that looks straight at the
// canvas from a set distance. The result is an ordinary picture that goes in the object list like
// anything else. Same objects, same settings, same picture.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Obj } from '../model/types';
import { is3D, tell3DReady, frostOf } from './bridge3d';
import { SKINS, isSkin, skinFiles, skinReady, folds, type Pixels } from './skins';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';

export interface Rect3 { x: number; y: number; w: number; h: number }
export interface Shot {
  objs: Obj[]; lights: Obj[];
  docW: number; docH: number;
  rect: Rect3; px: number;
  /** The canvas has a background: it hides what is behind it and catches shadows. */
  solid: boolean;
  /** Picture that wraps around an object (null = nothing on it). */
  surface: (o: Obj) => OffscreenCanvas | null;
  /** Changes whenever a surface picture may have changed; null = don't keep this picture. */
  stamp: string | null;
  /** Translucent plastic is drawn apart, over a blurred copy of the rest: everything else, its outline, or itself. */
  pass?: 'rest' | 'mask' | 'frosted';
}
export interface Rooms { room: THREE.Texture; studio: () => THREE.Texture | null }

const D = Math.PI / 180;
const FORMS = ['cube', 'sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'capsule', 'model'];
export const cameraDistance = (docW: number, docH: number) => Math.max(docW, docH) * 2;
const noSrc = (k: string, v: unknown) => k === 'src' && typeof v === 'string' ? v.length + v.slice(-24) : v;

/** Materials presets on 3D surfaces. */
function look(preset: string | undefined, strength: number): Partial<THREE.MeshPhysicalMaterialParameters> {
  const k = Math.max(0, Math.min(1, strength));
  switch (preset) {
    case 'metal': return { metalness: 0.95 * k, roughness: 0.75 - 0.55 * k, envMapIntensity: 1.1 };
    case 'glass': return { metalness: 0, roughness: 0.05, transparent: true, opacity: 1 - 0.75 * k, envMapIntensity: 1.6, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false };
    case 'plastic': return { metalness: 0, roughness: 0.6 - 0.35 * k, clearcoat: 0.6 * k, clearcoatRoughness: 0.2, envMapIntensity: 0.35 };
    case 'rubber': return { metalness: 0, roughness: 0.85, sheen: 0.4 * k, sheenRoughness: 0.6, envMapIntensity: 0.12 };
    case 'water': return { metalness: 0, roughness: 0.12, transparent: true, opacity: 1 - 0.55 * k, envMapIntensity: 1.1, clearcoat: 0.5, side: THREE.DoubleSide, depthWrite: false };
    case 'frosted': return { metalness: 0, roughness: 0.42, transparent: true, opacity: 1 - 0.42 * k, envMapIntensity: 0.4, clearcoat: 0.35 * k, clearcoatRoughness: 0.35, depthWrite: false };
    default: return { metalness: 0, roughness: 1, envMapIntensity: 0 };
  }
}

export class Engine3D {
  private gl: THREE.WebGLRenderer | null = null;
  private env: Rooms | null = null;
  private maps = new Map<string, THREE.Texture>();
  private geos = new Map<string, THREE.BufferGeometry>();
  private models = new Map<string, THREE.Object3D | null>();
  private loads = new Map<string, Promise<THREE.Object3D>>();
  private kept = new Map<string, OffscreenCanvas>();

  private renderer() {
    if (!this.gl) {
      this.gl = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(4, 4) as unknown as HTMLCanvasElement, alpha: true, antialias: true, preserveDrawingBuffer: true });
      this.gl.shadowMap.enabled = true;
      this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
      this.gl.setClearColor(0, 0);
      this.env = this.environment(this.gl);
    }
    return this.gl;
  }

  /** Soft room reflections, for shiny materials. */
  environment(gl: THREE.WebGLRenderer): Rooms {
    const g = new THREE.PMREMGenerator(gl), room = g.fromScene(new RoomEnvironment(), 0.03).texture; g.dispose();
    let studio: THREE.Texture | null = null;
    // a photographed studio, for metals that act like a mirror
    return { room, studio: () => {
      const f = studio ? null : skinFiles('gold')?.studio;
      if (f) {
        const n = f.w * f.h, d = new Uint16Array(n * 4), one = THREE.DataUtils.toHalfFloat(1), lut = new Uint16Array(256).map((_, i) => THREE.DataUtils.toHalfFloat(24 * Math.pow(i / 255, 4)));
        for (let i = 0; i < n * 4; i += 4) { d[i] = lut[f.d[i]]; d[i + 1] = lut[f.d[i + 1]]; d[i + 2] = lut[f.d[i + 2]]; d[i + 3] = one; }
        const t = new THREE.DataTexture(d, f.w, f.h, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter);
        t.flipY = true; t.needsUpdate = true;
        const q = new THREE.PMREMGenerator(gl); studio = q.fromEquirectangular(t).texture; q.dispose(); t.dispose();
      }
      return studio;
    } };
  }

  // ---------- materials with their own look ----------
  /** How many times a texture goes around an object. */
  private repeat(o: Obj, rep: number, tile: number): [number, number] {
    const p = o.props ?? {}, k = rep / Math.max(0.02, tile), f = o.type === 'mesh' ? (FORMS.includes(p.form) ? p.form : 'cube') : o.type;
    if (f === 'plane') return [(p.w ?? 600) / 600 * k, (p.h ?? 600) / 600 * k];
    if (f === 'dummy') return [k * 0.5, k * 0.5];
    if (f === 'cube') return [3 * k, 2 * k];
    if (f === 'pyramid' || f === 'cylinder' || f === 'cone') return [Math.max(1, Math.round(3 * k)), 1.5 * k];
    return [Math.max(1, Math.round(2 * k)), k];
  }

  private texture(key: string, make: () => OffscreenCanvas, srgb: boolean) {
    let t = this.maps.get(key);
    if (!t) {
      t = new THREE.CanvasTexture(make() as unknown as HTMLCanvasElement);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (this.maps.size > 60) { this.maps.forEach((x) => x.dispose()); this.maps.clear(); }
      this.maps.set(key, t);
    }
    return t;
  }

  /** The same texture, repeated this often. Kept, so it isn't sent to the graphics card again for every picture. */
  private tiled(t: THREE.Texture, key: string, rx: number, ry: number) {
    const k = [key, rx, ry].join();
    let c = this.maps.get(k);
    if (!c) { c = t.clone(); c.repeat.set(rx, ry); this.maps.set(k, c); }
    return c;
  }

  /** Splits the bumps file (sideways, up, shine next to each other) into the textures three.js wants. */
  private bumps(name: string, b: Pixels, shine: boolean) {
    return this.texture(name + (shine ? '~r' : '~n'), () => {
      const w = b.w / 3, c = new OffscreenCanvas(w, b.h), g = c.getContext('2d')!, out = g.createImageData(w, b.h), O = out.data;
      for (let y = 0; y < b.h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, k = (y * b.w + x) * 4;
        if (shine) O[i] = O[i + 1] = O[i + 2] = b.d[k + w * 8];
        else { const u = b.d[k], v = b.d[k + w * 4], nx = u / 127.5 - 1, ny = v / 127.5 - 1; O[i] = u; O[i + 1] = v; O[i + 2] = 127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)); }
        O[i + 3] = 255;
      }
      g.putImageData(out, 0, 0); return c;
    }, false);
  }

  /** Cardboard, wood, gold…: colour, bumps and reflections of their own, with what is painted on the object on top. */
  private skin(o: Obj, mt: Obj, colour: string, picture: OffscreenCanvas | null, env: Rooms | null, bin?: { dispose(): void }[]): THREE.MeshPhysicalMaterial {
    const mp = mt.props ?? {}, S = SKINS[mp.preset], F = skinFiles(mp.preset), k = Math.max(0, Math.min(1, (mp.strength ?? 1) * mt.opacity)), own = (mp.own ?? S.own) * k;
    const m = new THREE.MeshPhysicalMaterial({ metalness: S.metal ? k : 0, roughness: 0.85 + (S.rough - 0.85) * k, envMap: (S.metal ? env?.studio() : null) ?? env?.room ?? null, envMapIntensity: !S.metal ? 0.25 : { chrome: 0.8, foil: 0.95, gold: 1.35 }[mp.preset as string] ?? 1.1 });
    const [rx, ry] = this.repeat(o, S.rep, mp.tile ?? 1), flat = '#' + new THREE.Color(colour).lerp(new THREE.Color(S.color), own).getHexString();
    if (F?.pic && own > 0) {
      const pic = F.pic, tile = () => {
        const c = new OffscreenCanvas(pic.w, pic.h), g = c.getContext('2d')!;
        g.fillStyle = colour; g.fillRect(0, 0, pic.w, pic.h); g.globalAlpha = own; g.drawImage(pic.c, 0, 0); return c;
      };
      const key = [mp.preset, own, own < 1 ? colour : ''].join();
      m.map = this.tiled(this.texture(key, tile, true), key, rx, ry);
    } else m.color.set(flat);
    if (picture) {
      // what is painted on the surface lies over the material
      const { w, h } = { w: picture.width, h: picture.height }, c = new OffscreenCanvas(w, h), g = c.getContext('2d')!, under = m.map?.image as OffscreenCanvas | undefined;
      if (under) { const pt = g.createPattern(under, 'repeat')!; pt.setTransform(new DOMMatrix().translate(0, h).scale(w / rx / under.width, h / ry / under.height)); g.fillStyle = pt; } else g.fillStyle = flat;
      g.fillRect(0, 0, w, h); g.drawImage(picture, 0, 0);
      m.map = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement); m.map.colorSpace = THREE.SRGBColorSpace; m.map.anisotropy = 4; m.color.set('#ffffff'); bin?.push(m.map);
    }
    if (F?.bumps) {
      m.normalMap = this.tiled(this.bumps(mp.preset, F.bumps, false), mp.preset + '~n', rx, ry); m.roughnessMap = this.tiled(this.bumps(mp.preset, F.bumps, true), mp.preset + '~r', rx, ry);
      m.normalScale.setScalar(k); m.roughness = 1;
    }
    const poly = mp.preset === 'polychrome';
    if (poly) { m.metalness = 0.55 * k; m.clearcoat = 0.7 * k; m.clearcoatRoughness = 0.12; m.color.set(picture ? '#ffffff' : colour); }
    if (S.metal) {
      // deeper darks, like a photo; and flat sides bend a little, so they don't reflect one single colour
      const deep = 1 + ({ chrome: 1.1, foil: 0.45, gold: 0.15 }[mp.preset as string] ?? 0) * k, bend = { gold: 0.035, copper: 0.06, foil: 0.06 }[mp.preset as string] ?? 0;
      const u = { pcOwn: { value: own }, pcFlow: { value: mp.flow ?? 0 }, pcSize: { value: 1 / Math.max(0.05, mp.tile ?? 1) }, pcDeep: { value: deep }, pcBend: { value: bend * k } };
      m.onBeforeCompile = (c) => {
        Object.assign(c.uniforms, u);
        c.vertexShader = c.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 pcAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\npcAt = position' + (o.type === 'plane' ? ' / 600.0' : '') + ';');
        c.fragmentShader = c.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 pcAt; uniform float pcOwn, pcFlow, pcSize, pcDeep, pcBend;')
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (poly ? `
            { vec3 q = pcAt * pcSize; float wob = sin(q.x * 5.1 + sin(q.y * 4.3 + 1.0) * 1.3) * 0.12 + sin(q.z * 4.7 + q.y * 3.1) * 0.1;
              float t = (q.x * 0.55 + q.y * 0.85 + q.z * 0.45 + normal.x * 0.45 + normal.y * 0.35 + dot(normal, normalize(vViewPosition)) * 0.5 + wob + pcFlow) * 6.2832;
              vec3 c = 0.5 + 0.5 * cos(t - vec3(0.0, 2.0944, 4.1888)); diffuseColor.rgb = mix(diffuseColor.rgb, 0.06 + 0.94 * c * c, pcOwn); }`
            : 'normal = normalize(normal + pcBend * vec3(sin(pcAt.x * 6.0 + pcAt.y * 2.0 + 0.7), sin(pcAt.y * 6.5 + pcAt.z * 5.0), 0.0));'))
          .replace('#include <opaque_fragment>', 'outgoingLight = pow(max(outgoingLight, vec3(0.0)), vec3(pcDeep));\n#include <opaque_fragment>');
      };
      m.customProgramCacheKey = () => 'skin' + poly + (o.type === 'plane');
    }
    return m;
  }

  /** The object's form in liquid folds. */
  private melted(o: Obj, k: number, tile: number, flow: number): THREE.BufferGeometry {
    const p = o.props ?? {}, form = FORMS.includes(p.form) ? p.form : 'cube', base = o.type === 'plane' ? `plane${p.w}x${p.h}` : form, key = ['melted', base, k, tile, flow].join();
    const had = this.geos.get(key);
    if (had) return had;
    const u = o.type === 'plane' ? Math.max(p.w ?? 600, p.h ?? 600) : 1;
    let g = this.geos.get('fine' + base);
    if (!g) {
      g = this.geo(o).clone(); g.deleteAttribute('normal'); g.clearGroups();
      g = new TessellateModifier(0.034 * u, 14).modify(g);
      // corners that are at the same place move together, so the skin stays closed
      const a = g.attributes.position, ids = new Map<string, number>(), same = new Uint32Array(a.count), v = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i < a.count; i++) { const s = `${Math.round(a.getX(i) / u * 1e4)},${Math.round(a.getY(i) / u * 1e4)},${Math.round(a.getZ(i) / u * 1e4)}`; let n = ids.get(s); if (n === undefined) ids.set(s, n = ids.size); same[i] = n; }
      if (form === 'cube' && o.type === 'mesh') for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i); c.copy(v).clampScalar(-0.3, 0.3); v.sub(c).normalize().multiplyScalar(0.2).add(c); a.setXYZ(i, v.x, v.y, v.z); }
      g.userData = { same, n: ids.size };
      this.smooth(g);
      this.geos.set('fine' + base, g);
    }
    const out = g.clone(), a = out.attributes.position, n = g.attributes.normal, f = 3.4 / Math.max(0.05, tile), amp = 0.12 * k * u;
    out.userData = g.userData;
    for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), d = folds(x / u * f, y / u * f, z / u * f, flow) * amp; a.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d); }
    this.smooth(out);
    if (this.geos.size > 60) { this.geos.forEach((x) => x.dispose()); this.geos.clear(); }
    this.geos.set(key, out);
    return out;
  }

  private smooth(g: THREE.BufferGeometry) {
    const { same, n } = g.userData as { same: Uint32Array; n: number }, P = g.attributes.position.array, sum = new Float32Array(n * 3), out = new Float32Array(P.length);
    for (let i = 0; i < P.length; i += 9) {
      const ax = P[i + 3] - P[i], ay = P[i + 4] - P[i + 1], az = P[i + 5] - P[i + 2], bx = P[i + 6] - P[i], by = P[i + 7] - P[i + 1], bz = P[i + 8] - P[i + 2];
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      for (let k = 0; k < 3; k++) { const s = same[i / 3 + k] * 3; sum[s] += x; sum[s + 1] += y; sum[s + 2] += z; }
    }
    for (let i = 0; i < same.length; i++) { const s = same[i] * 3, l = Math.hypot(sum[s], sum[s + 1], sum[s + 2]) || 1; out[i * 3] = sum[s] / l; out[i * 3 + 1] = sum[s + 1] / l; out[i * 3 + 2] = sum[s + 2] / l; }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  }

  camera(docW: number, docH: number, r: Rect3) {
    const dist = cameraDistance(docW, docH), near = dist * 0.02, k = near / dist;
    const cx = docW / 2, cy = docH / 2, c = new THREE.PerspectiveCamera();
    c.position.set(cx, -cy, dist);
    // off-centre view: exactly the part of the canvas plane in `r`
    c.projectionMatrix.makePerspective((r.x - cx) * k, (r.x + r.w - cx) * k, (cy - r.y) * k, (cy - r.y - r.h) * k, near, dist * 6);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
    return c;
  }

  // ---------- shapes ----------
  private geo(o: Obj): THREE.BufferGeometry {
    const p = o.props ?? {}, form = FORMS.includes(p.form) ? p.form : 'cube';
    const key = o.type === 'plane' ? `plane${p.w}x${p.h}` : form;
    let g = this.geos.get(key);
    if (g) return g;
    if (o.type === 'plane') g = new THREE.PlaneGeometry(p.w ?? 600, p.h ?? 600);
    else if (form === 'sphere') g = new THREE.SphereGeometry(0.5, 64, 40).rotateY(-Math.PI / 2);
    else if (form === 'torus') g = new THREE.TorusGeometry(0.35, 0.15, 32, 72);
    else if (form === 'capsule') g = new THREE.CapsuleGeometry(0.28, 0.44, 16, 48).rotateY(-Math.PI / 2);
    else if (form === 'cylinder' || form === 'cone') {
      g = form === 'cylinder' ? new THREE.CylinderGeometry(0.4, 0.4, 1, 64) : new THREE.ConeGeometry(0.48, 1, 64);
      g.rotateY(-Math.PI / 2);
      // side on the top two thirds of the picture, the round ends below
      const uv = g.attributes.uv, ix = g.index!, seen = new Set<number>();
      g.groups.forEach((gr) => { for (let i = gr.start; i < gr.start + gr.count; i++) {
        const v = ix.getX(i); if (seen.has(v)) continue; seen.add(v);
        const m = gr.materialIndex!, x = uv.getX(v), y = uv.getY(v);
        if (m === 0) uv.setXY(v, x, 0.34 + y * 0.66); else uv.setXY(v, 0.01 + (m - 1) * 0.25 + x * 0.21, 0.01 + y * 0.31);
      } });
    } else if (form === 'pyramid') { g = new THREE.ConeGeometry(0.68, 1, 4, 1).toNonIndexed(); g.rotateY(Math.PI / 4); g.computeVertexNormals(); } else {
      g = new THREE.BoxGeometry(1, 1, 1);
      // six faces side by side: front, right, back / left, top, bottom
      const cell = [[1, 1], [0, 0], [1, 0], [2, 0], [0, 1], [2, 1]], uv = g.attributes.uv;
      for (let f = 0; f < 6; f++) for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, (cell[f][0] + uv.getX(i)) / 3, (cell[f][1] + uv.getY(i)) / 2);
    }
    if (this.geos.size > 60) { this.geos.forEach((x) => x.dispose()); this.geos.clear(); }
    this.geos.set(key, g);
    return g;
  }

  /** An imported model, centred and one unit big. */
  model(src: string): Promise<THREE.Object3D> {
    let l = this.loads.get(src);
    if (!l) {
      l = (async () => {
        const buf = await (await fetch(src)).arrayBuffer();
        const head = new TextDecoder().decode(buf.slice(0, 200));
        const obj = head.startsWith('glTF') || head.trimStart().startsWith('{')
          ? (await new GLTFLoader().parseAsync(buf, '')).scene : new OBJLoader().parse(new TextDecoder().decode(buf));
        const box = new THREE.Box3().setFromObject(obj), s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        if (box.isEmpty()) throw new Error('Nothing to show in that model');
        const k = 1 / Math.max(s.x, s.y, s.z, 1e-6), wrap = new THREE.Group();
        obj.position.sub(c); wrap.add(obj); wrap.scale.setScalar(k);
        const out = new THREE.Group(); out.add(wrap); out.updateMatrixWorld(true);
        out.traverse((m) => {
          if (!(m instanceof THREE.Mesh)) return;
          const g = m.geometry as THREE.BufferGeometry;
          if (!g.attributes.normal) g.computeVertexNormals();
          if (g.attributes.uv) return;
          // no texture layout of its own: wrap the picture around it like a globe
          const pos = g.attributes.position, uv = new Float32Array(pos.count * 2), v = new THREE.Vector3();
          for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).normalize(); uv[i * 2] = 0.5 + Math.atan2(v.x, v.z) / (2 * Math.PI); uv[i * 2 + 1] = 0.5 + Math.asin(Math.max(-1, Math.min(1, v.y))) / Math.PI; }
          g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        });
        this.models.set(src, out);
        this.kept.clear();
        tell3DReady();
        return out;
      })();
      l.catch(() => this.models.set(src, null));
      this.loads.set(src, l);
    }
    return l;
  }

  private dummy(o: Obj, mat: THREE.Material, dark: THREE.Material): THREE.Object3D {
    const p = o.props ?? {}, num = (k: string, d: number) => typeof p[k] === 'number' ? p[k] as number : d;
    const head = 1 / num('heads', 7.5), leg = 0.47 * num('legs', 1), torso = Math.max(0.12, 1 - head - 0.045 - leg);
    const wide = num('shoulders', 1), arm = 0.37 * num('arms', 1), t = 0.032 * num('build', 1), root = new THREE.Group();
    const add = (to: THREE.Object3D, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, m = mat) => { const q = new THREE.Mesh(g, m); q.position.set(x, y, z); to.add(q); return q; };
    const ball = (to: THREE.Object3D, r: number) => add(to, new THREE.SphereGeometry(r, 20, 14), 0, 0, 0, dark);
    /** A limb hanging down from its joint. */
    const limb = (to: THREE.Object3D, l: number, a: number, b: number) => add(to, new THREE.CylinderGeometry(a, b, Math.max(0.01, l - a * 0.6), 20), 0, -l / 2, 0);
    const joint = (name: string, to: THREE.Object3D, x: number, y: number, z = 0) => {
      const j = new THREE.Group(), r = p['j_' + name] as number[] | undefined;
      j.position.set(x, y, z); j.userData.joint = name;
      if (r) j.rotation.set(r[0] * D, r[1] * D, r[2] * D, 'YXZ');
      j.rotation.order = 'YXZ';
      to.add(j); return j;
    };
    const base = new THREE.Group(); base.position.y = leg - 0.5; root.add(base);
    const hipW = 0.05 * (0.6 + 0.4 * wide);
    const pelvis = add(base, new THREE.SphereGeometry(0.075, 24, 16), 0, 0.02, 0); pelvis.scale.set(1.12 * (0.6 + 0.4 * wide), 0.8, 0.8);
    const spine = joint('spine', base, 0, 0.06); ball(spine, t * 1.5);
    const waist = add(spine, new THREE.SphereGeometry(0.06, 24, 16), 0, torso * 0.2, 0); waist.scale.set(1.05, Math.max(0.6, torso * 3), 0.8);
    const chest = joint('chest', spine, 0, torso * 0.36);
    const rib = add(chest, new THREE.SphereGeometry(0.09, 28, 20), 0, torso * 0.24, 0); rib.scale.set(1.1 * wide, torso * 3.2, 0.78);
    const sw = 0.115 * wide, sy = torso * 0.44;
    const neck = joint('neck', chest, 0, torso * 0.64 - 0.06); limb(neck, -0.06, t * 0.9, t * 0.8).position.y = 0.025;
    const hd = joint('head', neck, 0, 0.045);
    const skull = add(hd, new THREE.SphereGeometry(head / 2, 32, 24), 0, head / 2, 0); skull.scale.set(0.74, 1, 0.86);
    // just enough of a face to show where it looks
    const f = head * 0.43;
    for (const s of [-1, 1]) {
      add(hd, new THREE.SphereGeometry(head * 0.075, 12, 8), s * head * 0.15, head * 0.52, f * 0.86, dark).scale.set(1.2, 0.7, 0.35);
      add(hd, new THREE.SphereGeometry(head * 0.09, 12, 8), s * head * 0.37, head * 0.47, 0).scale.set(0.35, 1.1, 0.7);
    }
    const nose = add(hd, new THREE.ConeGeometry(head * 0.06, head * 0.2, 4), 0, head * 0.42, f * 0.98); nose.rotation.x = -0.25;
    add(hd, new THREE.BoxGeometry(head * 0.2, head * 0.018, head * 0.05), 0, head * 0.24, f * 0.84, dark);
    for (const [S, s] of [['L', 1], ['R', -1]] as [string, number][]) {
      const sh = joint('shoulder' + S, chest, s * (sw + t * 0.5), sy); ball(sh, t * 1.25);
      limb(sh, arm * 0.45, t * 1.05, t * 0.85);
      const el = joint('elbow' + S, sh, 0, -arm * 0.45); ball(el, t * 0.95);
      const fore = arm * 0.4 * num('forearm', 1);
      limb(el, fore, t * 0.85, t * 0.6);
      const wr = joint('wrist' + S, el, 0, -fore); ball(wr, t * 0.65);
      const hand = 0.085 * num('hand', 1), palm = add(wr, new THREE.SphereGeometry(hand / 2, 16, 12), 0, -hand * 0.5, 0); palm.scale.set(0.32, 1, 0.55);
      add(wr, new THREE.CapsuleGeometry(hand * 0.09, hand * 0.3, 4, 8), 0, -hand * 0.4, hand * 0.3).rotation.x = -0.5;
      const hp = joint('hip' + S, base, s * hipW, -0.01); ball(hp, t * 1.5);
      const l2 = leg - 0.045; limb(hp, l2 * 0.5, t * 1.5, t * 1.1);
      const kn = joint('knee' + S, hp, 0, -l2 * 0.5); ball(kn, t * 1.2); limb(kn, l2 * 0.5, t * 1.1, t * 0.7);
      const an = joint('ankle' + S, kn, 0, -l2 * 0.5 + 0.005); ball(an, t * 0.85);
      const foot = add(an, new THREE.SphereGeometry(0.06, 20, 12), 0, -0.018, 0.035); foot.scale.set(0.5, 0.38, 1.15);
    }
    return root;
  }

  /** One object, placed in the scene. `picture` wraps around it. */
  node(o: Obj, picture: OffscreenCanvas | null, bin?: { dispose(): void }[], env: Rooms | null = this.env): THREE.Object3D {
    const p = o.props ?? {}, mt = o.children.find((c) => c.type === 'material' && c.visible);
    const lk = look(mt?.props?.preset, (mt?.props?.strength ?? 1) * (mt?.opacity ?? 1));
    let map: THREE.Texture | null = null;
    if (picture) { map = new THREE.CanvasTexture(picture as unknown as HTMLCanvasElement); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; bin?.push(map); }
    const colour = o.type === 'dummy' ? o.children.find((c) => c.type === 'color' && c.visible)?.color ?? p.color ?? '#d8b283' : p.color ?? (o.type === 'plane' ? '#ffffff' : '#dcdce0');
    const own = isSkin(mt?.props?.preset) ? this.skin(o, mt!, colour, picture, env, bin) : null;
    if (own) { own.flatShading = p.form === 'pyramid' && mt!.props!.preset !== 'chrome'; if (o.type === 'plane' && !p.oneSided) own.side = THREE.DoubleSide; }
    const mat = own ?? new THREE.MeshPhysicalMaterial({ envMap: lk.envMapIntensity ? env?.room ?? null : null, color: map ? '#ffffff' : colour, map, flatShading: p.form === 'pyramid', ...(o.type === 'plane' ? { side: p.oneSided ? THREE.FrontSide : THREE.DoubleSide } : {}), ...lk });
    // a Plane shows only what is on it when its own paper is switched off
    if (o.type === 'plane' && p.paper === false) { mat.transparent = true; mat.alphaTest = 0.02; }
    if (o.opacity < 1) { mat.transparent = true; mat.opacity *= o.opacity; }
    bin?.push(mat);
    let body: THREE.Object3D;
    if (o.type === 'dummy') { const dark = mat.clone(); dark.color.multiplyScalar(0.72); bin?.push(dark); body = this.dummy(o, mat, dark); body.traverse((m) => { if (m instanceof THREE.Mesh) bin?.push(m.geometry); }); } else if (p.form === 'model') {
      const m = p.src ? this.models.get(p.src) : null;
      if (p.src && m === undefined) void this.model(p.src).catch(() => {});
      body = m ? m.clone(true) : new THREE.Mesh(this.geos.get('cube') ?? this.geo({ ...o, props: {} }), new THREE.MeshBasicMaterial({ wireframe: true, color: '#8a8f9a' }));
      if (m) body.traverse((x) => {
        if (!(x instanceof THREE.Mesh)) return;
        // its own colours stay until something is put on it
        if (map || mt || p.recolor) x.material = mat;
        else if (o.opacity < 1) { const c = (x.material as THREE.Material).clone(); c.transparent = true; c.opacity = o.opacity; x.material = c; bin?.push(c); }
      });
    } else {
      const melt = mt?.props?.preset === 'chrome' ? (mt.props.strength ?? 1) * mt.opacity : 0;
      body = new THREE.Mesh(melt > 0 ? this.melted(o, melt, mt!.props!.tile ?? 1, mt!.props!.flow ?? 0) : this.geo(o), mat);
    }
    const shade = p.shadows !== false;
    body.traverse((x) => { if (x instanceof THREE.Mesh) { x.castShadow = shade && !lk.transparent; x.receiveShadow = shade; } });
    const g = new THREE.Group();
    g.add(body);
    this.place(g, o);
    g.userData.id = o.id;
    return g;
  }

  place(g: THREE.Object3D, o: Obj) {
    const p = o.props ?? {}, s = o.type === 'plane' ? 1 : p.size ?? 300, nz = (v: number) => Math.abs(v) < 1e-3 ? 1e-3 : v;
    g.position.set(o.x, -o.y, p.z ?? 0);
    g.rotation.set((p.rx ?? 0) * D, (p.ry ?? 0) * D, (p.rz ?? 0) * D, 'XYZ');
    g.scale.set(nz(s * (p.sx ?? 1)), nz(s * (p.sy ?? 1)), nz(s * (p.sz ?? 1)));
    g.updateMatrixWorld(true);
  }

  /** Lights for a scene. Without any Lighting object: soft light from the top left. */
  light(scene: THREE.Scene, lights: Obj[], docW: number, docH: number, shadows = true) {
    const mid = new THREE.Vector3(docW / 2, -docH / 2, 0), big = Math.max(docW, docH);
    const sun = (pos: THREE.Vector3, color: string, k: number, soft: number) => {
      const l = new THREE.DirectionalLight(color, k), dir = pos.clone().sub(mid);
      if (dir.lengthSq() < 1) dir.set(0, 0, 1);
      l.position.copy(mid).add(dir.normalize().multiplyScalar(big * 2)); l.target.position.copy(mid);
      const c = l.shadow.camera; c.left = c.bottom = -big; c.right = c.top = big; c.near = big * 0.1; c.far = big * 5;
      return finish(l, soft);
    };
    const finish = (l: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight, soft: number) => {
      l.castShadow = shadows; l.shadow.mapSize.set(2048, 2048); l.shadow.radius = 1 + soft * 9; l.shadow.bias = -0.0006; l.shadow.normalBias = big * 0.0012;
      scene.add(l); if ('target' in l) scene.add(l.target);
      return l;
    };
    if (!lights.length) {
      scene.add(new THREE.HemisphereLight('#ffffff', '#9aa0b4', 1.35));
      sun(mid.clone().add(new THREE.Vector3(-big * 0.5, big * 0.75, big * 1.3)), '#ffffff', 1.9, 0.4);
      return;
    }
    for (const o of lights) {
      const p = o.props ?? {}, col = o.children.find((c) => c.type === 'color' && c.visible)?.color ?? p.color ?? '#ffffff', k = (p.strength ?? 1) * 2.3 * o.opacity, pos = new THREE.Vector3(o.x, -o.y, p.z ?? big * 0.5), soft = p.soft ?? 0.4;
      if ((p.ambient ?? 0.35) > 0) scene.add(new THREE.AmbientLight(p.tintAmbient === false ? '#ffffff' : col, (p.ambient ?? 0.35) * 2.6));
      if (p.kind === 'point') { const l = new THREE.PointLight(col, k, 0, 0); l.position.copy(pos); l.shadow.camera.near = big * 0.01; l.shadow.camera.far = big * 5; finish(l, soft); } else if (p.kind === 'spot') {
        const l = new THREE.SpotLight(col, k * 1.4, 0, (p.angle ?? 30) * D, 0.15 + soft * 0.8, 0);
        l.position.copy(pos); l.target.position.set(p.tx ?? docW / 2, -(p.ty ?? docH / 2), 0); l.shadow.camera.near = big * 0.02; l.shadow.camera.far = big * 5; finish(l, soft);
      } else sun(pos, col, k, soft);
    }
  }

  // ---------- pictures ----------
  picture(s: Shot): OffscreenCanvas {
    const w = Math.max(1, Math.round(s.rect.w * s.px)), h = Math.max(1, Math.round(s.rect.h * s.px));
    const key = s.stamp === null ? null : JSON.stringify([s.objs, s.lights, s.rect, s.docW, s.docH, w, h, s.solid, s.stamp, s.pass, s.objs.map((o) => o.children.every((c) => c.type !== 'material' || skinReady(c.props?.preset)))], noSrc);
    const had = key && this.kept.get(key);
    if (had) { this.kept.delete(key); this.kept.set(key, had); return had; }
    const gl = this.renderer(), scene = new THREE.Scene(), bin: { dispose(): void }[] = [];
    // objects that only hide what is behind them in this pass
    const block = new THREE.MeshBasicMaterial({ colorWrite: false }), white = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    bin.push(block, white);
    for (const o of s.objs) {
      const f = !!frostOf(o);
      if (s.pass === 'rest' && f) continue;
      const n = this.node(o, s.surface(o), bin);
      if (s.pass === 'mask' || (s.pass === 'frosted' && !f)) n.traverse((x) => { if (x instanceof THREE.Mesh) x.material = f ? white : block; });
      scene.add(n);
    }
    this.light(scene, s.lights, s.docW, s.docH);
    if (s.solid) {
      const g = new THREE.PlaneGeometry(s.rect.w * 1.2, s.rect.h * 1.2), hide = new THREE.MeshBasicMaterial({ colorWrite: false }), catcher = new THREE.ShadowMaterial({ opacity: 0.32, depthWrite: false });
      const a = new THREE.Mesh(g, hide), b = new THREE.Mesh(g, catcher);
      a.position.set(s.rect.x + s.rect.w / 2, -s.rect.y - s.rect.h / 2, -0.5); a.renderOrder = -2;
      b.position.copy(a.position).setZ(0); b.receiveShadow = true; b.renderOrder = -1;
      scene.add(a); if (!s.pass || s.pass === 'rest') scene.add(b);
      bin.push(g, hide, catcher);
    }
    gl.setPixelRatio(1);
    gl.setSize(w, h, false);
    gl.render(scene, this.camera(s.docW, s.docH, s.rect));
    const out = new OffscreenCanvas(w, h);
    out.getContext('2d')!.drawImage(gl.domElement, 0, 0);
    scene.traverse((x) => { if (x instanceof THREE.Light) x.dispose(); });
    bin.forEach((b) => b.dispose());
    if (key) {
      this.kept.set(key, out);
      let sum = 0; for (const c of this.kept.values()) sum += c.width * c.height;
      for (const [k, c] of this.kept) { if (sum < 24e6 || this.kept.size < 2) break; sum -= c.width * c.height; this.kept.delete(k); }
    }
    return out;
  }

  private ray(docW: number, docH: number, x: number, y: number) {
    const from = new THREE.Vector3(docW / 2, -docH / 2, cameraDistance(docW, docH));
    return new THREE.Raycaster(from, new THREE.Vector3(x, -y, 0).sub(from).normalize());
  }

  /** What is under a point of the canvas: where on the object's own picture (0..1), how far, and which joint. */
  hit(o: Obj, docW: number, docH: number, x: number, y: number): { u: number; v: number; dist: number; joint?: string } | null {
    const bin: { dispose(): void }[] = [], n = this.node(o, null, bin);
    const q = this.ray(docW, docH, x, y).intersectObject(n, true)[0];
    bin.forEach((b) => b.dispose());
    if (!q) return null;
    let j: THREE.Object3D | null = q.object;
    while (j && !j.userData.joint) j = j.parent;
    return { u: q.uv?.x ?? 0, v: 1 - (q.uv?.y ?? 0), dist: q.distance, joint: j?.userData.joint };
  }

  /** Box of the object in the picture (canvas coordinates). */
  bounds(o: Obj, docW: number, docH: number) {
    const key = JSON.stringify([o.type, o.x, o.y, o.props, docW, docH, !!this.models.get(o.props?.src)], noSrc);
    let b = this.boxes.get(key);
    if (b === undefined) { if (this.boxes.size > 400) this.boxes.clear(); b = this.measure(o, docW, docH); this.boxes.set(key, b); }
    return b;
  }
  private boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number } | null>();

  private measure(o: Obj, docW: number, docH: number) {
    const bin: { dispose(): void }[] = [], n = this.node(o, null, bin), b = new THREE.Box3(), v = new THREE.Vector3(), dist = cameraDistance(docW, docH);
    const r = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    n.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      m.geometry.computeBoundingBox(); b.copy(m.geometry.boundingBox!);
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld);
        const k = dist / Math.max(1, dist - v.z), X = docW / 2 + (v.x - docW / 2) * k, Y = docH / 2 + (-v.y - docH / 2) * k;
        r.x0 = Math.min(r.x0, X); r.y0 = Math.min(r.y0, Y); r.x1 = Math.max(r.x1, X); r.y1 = Math.max(r.y1, Y);
      }
    });
    bin.forEach((q) => q.dispose());
    return r.x1 > r.x0 ? r : null;
  }

  /** The object after a flat move, turn or stretch of the picture. */
  apply(o: Obj, T: DOMMatrix) {
    const r = (v: number) => Math.round(v * 1000) / 1000, p = o.props ?? (o.props = {}), q = new DOMPoint(o.x, o.y).matrixTransform(T);
    o.x = r(q.x); o.y = r(q.y);
    const kx = Math.hypot(T.a, T.b), ky = Math.hypot(T.c, T.d), flip = T.a * T.d - T.b * T.c < 0;
    if (Math.abs(kx - 1) > 1e-6 || Math.abs(ky - 1) > 1e-6 || flip) {
      p.sx = r((p.sx ?? 1) * kx * (flip ? -1 : 1)); p.sy = r((p.sy ?? 1) * ky); p.sz = r((p.sz ?? 1) * Math.sqrt(kx * ky));
    }
    const deg = (flip ? Math.atan2(-T.b, -T.a) : Math.atan2(T.b, T.a)) / D;
    if (Math.abs(deg) > 1e-4) this.spin(p, deg);
  }

  /** The picture an imported model came with, when it is one picture. */
  modelPicture(src?: string): CanvasImageSource | null {
    const m = src ? this.models.get(src) : null, all = new Set<any>();
    m?.traverse((x) => { if (x instanceof THREE.Mesh) for (const k of [x.material].flat()) all.add((k as any).map ?? null); });
    const t = [...all][0];
    return all.size === 1 && t?.image ? t.image : null;
  }

  /** Turns an object in the picture, `deg` clockwise. */
  spin(p: Record<string, any>, deg: number) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -deg * D)
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((p.rx ?? 0) * D, (p.ry ?? 0) * D, (p.rz ?? 0) * D, 'XYZ')));
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'), r = (v: number) => Math.round(v / D * 10) / 10;
    p.rx = r(e.x); p.ry = r(e.y); p.rz = r(e.z);
  }
}

/** Every 3D object in a list, also the ones inside other 3D objects. */
export function flat3D(list: Obj[]): Obj[] {
  const out: Obj[] = [];
  const go = (o: Obj) => { if (is3D(o) && o.visible) out.push(o); if (is3D(o)) o.children.forEach((c) => { if (is3D(c)) go(c); }); };
  list.forEach(go);
  return out;
}
