import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

/** Something on screen for a moment: k runs from 0 to 1 over its life. */
interface Item {
  obj: THREE.Object3D;
  t: number;
  dur: number;
  step(k: number, dt: number): void;
  mats: THREE.Material[];
  geos: THREE.BufferGeometry[];
  /** a CSS label (combat text) to remove at the end */
  el?: HTMLElement;
}

type P = { x: number; y: number; z: number };

const UP = new THREE.Vector3(0, 1, 0);

/**
 * What is left of the first effects (v0.9 moved the boss's to vfx.ts, v0.9.1 the players' skills to
 * skillfx.ts): the combat numbers, the lasting circles of 星界領域 and 魔力湧泉, and the marker over the
 * head of whoever the training dummy aims its buster at.
 */
export class Effects {
  readonly group = new THREE.Group();
  private items: Item[] = [];
  private readonly zones = new Map<
    string,
    { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; dashes: THREE.Group; geos: THREE.BufferGeometry[]; mats: THREE.Material[]; seen: boolean }
  >();

  private mat(color: string | number, opacity = 0.6, additive = true): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
  }

  private add(item: Omit<Item, 't'>): void {
    this.group.add(item.obj);
    this.items.push({ ...item, t: 0 });
  }

  /** A marker over a head while a boss charges a tank buster at it. */
  mark(at: () => P, color: string, dur: number): void {
    const geo = new THREE.TorusGeometry(0.45, 0.07, 6, 6);
    const m = this.mat(color, 0.95, false);
    const mesh = new THREE.Mesh(geo, m);
    this.add({
      obj: mesh,
      dur,
      mats: [m],
      geos: [geo],
      step: (_k, dt) => {
        const p = at();
        mesh.position.set(p.x, p.y + 2.6, p.z);
        mesh.rotateOnAxis(UP, dt * 3);
      },
    });
  }

  // ------------------------------------------------------------------ combat text

  /** A number (or word) rising from (x, y, z). */
  text(x: number, y: number, z: number, text: string, cls: string): void {
    // the renderer positions the outer box with a transform; the rise and fade animate the inner one
    const el = document.createElement('div');
    const inner = document.createElement('div');
    inner.className = `float ${cls}`;
    inner.textContent = text;
    el.append(inner);
    const obj = new CSS2DObject(el);
    obj.position.set(x + (Math.random() - 0.5) * 0.6, y, z);
    this.add({ obj, dur: 1.1, mats: [], geos: [], el, step: () => {} });
  }

  // ------------------------------------------------------------------ zones

  /** The lasting circles from the snapshot; key = owner + status. */
  /**
   * Circles players put on the ground (星界領域, 魔力湧泉). They are drawn as magic circles — a faint fill
   * inside a turning ring of dashes — so they never read as a boss attack (a full, filling shape).
   */
  setZones(list: readonly { key: string; x: number; z: number; r: number; color: string }[]): void {
    for (const z of this.zones.values()) z.seen = false;
    for (const s of list) {
      let z = this.zones.get(s.key);
      if (!z) {
        const geos: THREE.BufferGeometry[] = [];
        const mats: THREE.Material[] = [];
        const own = <T extends THREE.BufferGeometry>(g: T) => (geos.push(g), g);
        const mat = this.mat(s.color, 0.1, false);
        mats.push(mat);
        const mesh = new THREE.Mesh(own(new THREE.CircleGeometry(1, 48)), mat);
        mesh.rotation.x = -Math.PI / 2;
        const rimMat = this.mat(s.color, 0.85, false);
        mats.push(rimMat);
        const dashes = new THREE.Group();
        const dash = own(new THREE.RingGeometry(0.93, 1, 6, 1, 0, (Math.PI * 2) / 24));
        for (let k = 0; k < 12; k++) {
          const d = new THREE.Mesh(dash, rimMat);
          d.rotation.z = (k * Math.PI * 2) / 12;
          dashes.add(d);
        }
        mesh.add(dashes);
        const inner = new THREE.Mesh(own(new THREE.RingGeometry(0.62, 0.65, 48)), rimMat);
        mesh.add(inner);
        this.group.add(mesh);
        z = { mesh, mat, dashes, geos, mats, seen: true };
        this.zones.set(s.key, z);
      }
      z.seen = true;
      z.mesh.position.set(s.x, 0.04, s.z);
      z.mesh.scale.setScalar(s.r);
    }
    for (const [key, z] of this.zones) {
      if (z.seen) continue;
      this.group.remove(z.mesh);
      for (const g of z.geos) g.dispose();
      for (const m of z.mats) m.dispose();
      this.zones.delete(key);
    }
  }

  update(dt: number, time: number): void {
    for (const z of this.zones.values()) {
      z.mat.opacity = 0.1 + Math.sin(time * 3) * 0.04;
      z.dashes.rotation.z = time * 0.6;
    }
    const keep: Item[] = [];
    for (const it of this.items) {
      it.t += dt;
      const k = Math.min(1, it.t / it.dur);
      it.step(k, dt);
      if (k < 1) keep.push(it);
      else this.drop(it);
    }
    this.items = keep;
  }

  private drop(it: Item): void {
    this.group.remove(it.obj);
    it.el?.remove();
    for (const m of it.mats) m.dispose();
    for (const g of it.geos) g.dispose();
  }

  dispose(): void {
    for (const it of this.items) this.drop(it);
    this.items = [];
    this.setZones([]);
  }
}
