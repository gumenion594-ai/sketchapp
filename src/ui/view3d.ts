// The 3D view: the canvas as a sheet standing in space, with every 3D object and light around it.
// For arranging only. What gets exported is always the 2D view.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Obj, cloneObj, findObj } from '../model/types';
import { Engine3D, flat3D, type Rooms } from '../engine/three3d';
import { is3D, JOINTS } from '../engine/bridge3d';
import { h, toast } from './dom';

export interface View3DHost {
  root: Obj; selectedId: string;
  meta: { width: number; height: number };
  /** The flat picture without anything 3D. */
  flatPicture(scale: number): OffscreenCanvas;
  surfacePicture(o: Obj): OffscreenCanvas | null;
  pick(id: string): void;
  isLocked(o: Obj): boolean;
  commit(before: Obj, label: string): void;
  joint: string | null;
}

export class View3D {
  el: HTMLElement;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private gizmo: TransformControls;
  private world = new THREE.Group();
  private bin: { dispose(): void }[] = [];
  private raf = 0;
  private stale = 0;
  private before: Obj | null = null;
  private ro: ResizeObserver;
  private btns: Record<string, HTMLElement> = {};
  private alive = true;
  private env: Rooms;

  constructor(private host: View3DHost, private engine: Engine3D, parent: HTMLElement) {
    const { width: W, height: H } = host.meta, big = Math.max(W, H);
    this.gl = new THREE.WebGLRenderer({ antialias: true });
    this.gl.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.gl.setClearColor('#3a3d46');
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.env = engine.environment(this.gl);
    this.cam = new THREE.PerspectiveCamera(40, 1, big * 0.01, big * 40);
    const mode = (m: 'translate' | 'rotate' | 'scale', t: string) => (this.btns[m] = h('button', { class: 'btn small', onclick: () => { this.gizmo.setMode(m); this.sync(); } }, t));
    const go = (t: string, x: number, y: number, z: number) => h('button', { class: 'btn small', onclick: () => this.look(x, y, z) }, t);
    this.el = h('div', { class: 'view3d' }, this.gl.domElement,
      h('div', { class: 'v3-bar' }, mode('translate', 'Move'), mode('rotate', 'Turn'), mode('scale', 'Size'), h('span', { class: 'tb-sep' }), go('Front', 0, 0, 1), go('Side', 1, 0.15, 0.25), go('Top', 0, 1, 0.12)),
      h('div', { class: 'v3-note' }, 'Drag to look around · two fingers to zoom · tap an object to select it'));
    parent.append(this.el);
    this.orbit = new OrbitControls(this.cam, this.gl.domElement);
    this.orbit.enableDamping = false;
    this.orbit.maxDistance = big * 12; this.orbit.minDistance = big * 0.05;
    this.orbit.addEventListener('change', () => this.draw());
    this.gizmo = new TransformControls(this.cam, this.gl.domElement);
    this.gizmo.setSize(0.9);
    this.gizmo.addEventListener('change', () => this.draw());
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value;
      if (e.value) this.before = cloneObj(this.host.root);
      else if (this.before) { const b = this.before; this.before = null; this.host.commit(b, this.gizmo.mode === 'rotate' ? 'Turn in 3D' : this.gizmo.mode === 'scale' ? 'Size in 3D' : 'Move in 3D'); }
    });
    this.gizmo.addEventListener('objectChange', () => this.write());
    this.scene.add(this.world, this.gizmo.getHelper());
    this.taps();
    this.look(0.45, 0.25, 1);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.el);
    this.resize();
    this.sync();
  }

  private look(x: number, y: number, z: number) {
    const { width: W, height: H } = this.host.meta, mid = new THREE.Vector3(W / 2, -H / 2, 0);
    this.orbit.target.copy(mid);
    this.cam.position.copy(mid).add(new THREE.Vector3(x, y, z).normalize().multiplyScalar(Math.max(W, H) * 2));
    this.orbit.update();
    this.draw();
  }

  private resize() {
    const w = this.el.clientWidth || 1, hh = this.el.clientHeight || 1;
    this.gl.setSize(w, hh);
    this.cam.aspect = w / hh; this.cam.updateProjectionMatrix();
    this.draw();
  }

  /** Something in the document changed. */
  refresh() {
    if (this.before) return; // being dragged here
    clearTimeout(this.stale);
    this.stale = window.setTimeout(() => this.sync(), 60);
  }

  private draw() { if (!this.raf && this.alive) this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.alive) this.gl.render(this.scene, this.cam); }); }

  private sync() {
    if (!this.alive) return;
    this.gizmo.detach();
    this.world.clear();
    this.bin.forEach((b) => b.dispose()); this.bin = [];
    const { width: W, height: H } = this.host.meta, big = Math.max(W, H), root = this.host.root;
    // the sheet
    const pic = this.host.flatPicture(Math.min(1, 2048 / big));
    const tex = new THREE.CanvasTexture(pic as unknown as HTMLCanvasElement); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const g = new THREE.PlaneGeometry(W, H), m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
    const sheet = new THREE.Mesh(g, m), shade = new THREE.ShadowMaterial({ opacity: 0.3, side: THREE.DoubleSide }), catcher = new THREE.Mesh(g, shade);
    sheet.position.set(W / 2, -H / 2, -0.5); catcher.position.set(W / 2, -H / 2, 0.5); catcher.receiveShadow = true;
    const eg = new THREE.EdgesGeometry(g), lm = new THREE.LineBasicMaterial({ color: '#ff4b4b' }), frame = new THREE.LineSegments(eg, lm);
    frame.position.copy(sheet.position);
    this.world.add(sheet, catcher, frame);
    this.bin.push(tex, g, m, shade, eg, lm);
    // objects and lights
    const lights: Obj[] = [], tops: Obj[] = [];
    const go = (o: Obj) => { if (!o.visible) return; if (o.type === 'lighting') lights.push(o); if (is3D(o)) tops.push(o); else o.children.forEach(go); };
    go(root);
    const nodes = new Map<string, THREE.Object3D>();
    for (const o of flat3D(tops)) { const n = this.engine.node(o, this.host.surfacePicture(o), this.bin, this.env); nodes.set(o.id, n); this.world.add(n); }
    const rig = new THREE.Scene();
    this.engine.light(rig, lights, W, H);
    this.world.add(...rig.children.slice());
    this.bin.push({ dispose: () => rig.traverse((x) => { if (x instanceof THREE.Light) x.dispose(); }) });
    for (const o of lights) {
      const p = o.props ?? {}, col = o.children.find((c) => c.type === 'color' && c.visible)?.color ?? p.color ?? '#fff3c4', r = big * 0.022;
      const mk = new THREE.Group(), bg = new THREE.SphereGeometry(r, 20, 14), bm = new THREE.MeshBasicMaterial({ color: col }), rg = new THREE.CylinderGeometry(r * 0.12, r * 0.12, r * 0.8, 6);
      mk.add(new THREE.Mesh(bg, bm));
      for (let i = 0; i < 8; i++) { const s = new THREE.Mesh(rg, bm); const a = i / 8 * Math.PI * 2; s.position.set(Math.cos(a) * r * 1.8, Math.sin(a) * r * 1.8, 0); s.rotation.z = a - Math.PI / 2; mk.add(s); }
      mk.position.set(o.x, -o.y, p.z ?? big * 0.5); mk.userData.id = o.id;
      this.world.add(mk); nodes.set(o.id, mk); this.bin.push(bg, bm, rg);
    }
    // handles on the selected object, or on the joint picked on a Dummy
    const sel = findObj(root, this.host.selectedId), n = sel && nodes.get(sel.id);
    if (sel && n && !this.host.isLocked(sel)) {
      let at: THREE.Object3D = n;
      if (sel.type === 'dummy' && this.host.joint && this.gizmo.mode === 'rotate') n.traverse((x) => { if (x.userData.joint === this.host.joint) at = x; });
      this.gizmo.setSpace(at === n && this.gizmo.mode !== 'scale' ? 'world' : 'local');
      this.gizmo.attach(at);
    }
    for (const k in this.btns) this.btns[k].classList.toggle('primary', k === this.gizmo.mode);
    this.draw();
  }

  /** Handles moved: puts the numbers back into the object. */
  private write() {
    const at = this.gizmo.object, o = findObj(this.host.root, this.host.selectedId);
    if (!at || !o) return;
    const p = o.props ?? (o.props = {}), r1 = (v: number) => Math.round(v * 10) / 10, deg = (v: number) => r1(v * 180 / Math.PI);
    if (at.userData.joint) { p['j_' + at.userData.joint] = [deg(at.rotation.x), deg(at.rotation.y), deg(at.rotation.z)]; return; }
    if (this.gizmo.mode === 'translate') {
      const dx = Math.round(at.position.x) - o.x, dy = Math.round(-at.position.y) - o.y, dz = Math.round(at.position.z) - (p.z ?? 0);
      // 3D objects inside it come along
      const go = (c: Obj) => { c.x += dx; c.y += dy; (c.props ??= {}).z = (c.props.z ?? 0) + dz; if (is3D(c)) c.children.filter((k) => is3D(k)).forEach(go); };
      go(o);
    } else if (o.type === 'lighting') return;
    else if (this.gizmo.mode === 'rotate') { p.rx = deg(at.rotation.x); p.ry = deg(at.rotation.y); p.rz = deg(at.rotation.z); } else {
      const s = o.type === 'plane' ? 1 : p.size ?? 300, f = (v: number) => Math.round(v / s * 1000) / 1000 || 0.001;
      p.sx = f(at.scale.x); p.sy = f(at.scale.y); p.sz = f(at.scale.z);
    }
  }

  private taps() {
    const c = this.gl.domElement;
    let at: { x: number; y: number; t: number } | null = null;
    c.addEventListener('pointerdown', (e) => { at = this.gizmo.dragging || this.gizmo.axis ? null : { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
    c.addEventListener('pointerup', (e) => {
      if (!at || Math.hypot(e.clientX - at.x, e.clientY - at.y) > 6 || e.timeStamp - at.t > 500) return;
      const r = c.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.cam);
      for (const hit of ray.intersectObjects(this.world.children, true)) {
        let x: THREE.Object3D | null = hit.object, joint: string | null = null;
        while (x && !x.userData.id) { joint ??= x.userData.joint ?? null; x = x.parent; }
        if (!x) continue;
        const o = findObj(this.host.root, x.userData.id);
        if (o?.type === 'dummy' && this.host.selectedId === o.id && this.gizmo.mode === 'rotate') {
          this.host.joint = joint;
          toast(joint ? `${JOINTS.find((j) => j[0] === joint)?.[1]}: turn it with the rings` : 'Whole figure');
        } else this.host.joint = null;
        this.host.pick(x.userData.id);
        this.sync();
        return;
      }
    });
  }

  destroy() {
    this.alive = false;
    clearTimeout(this.stale); cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.gizmo.detach(); this.gizmo.dispose(); this.orbit.dispose();
    this.bin.forEach((b) => b.dispose());
    this.gl.dispose(); this.gl.forceContextLoss();
    this.el.remove();
  }
}
