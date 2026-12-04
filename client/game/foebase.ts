import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { FOES, type FoeKind } from '../../shared/bosses/foes';
import type { SnapStatus } from '../../shared/protocol';
import { box, mesh, toonGradient } from './models';

/**
 * How a show holds an enemy for a moment instead of its own ways (a stage's entrance in the ultimate): it is
 * off the floor, another size, and, for the clockwork deities, made of light, running backwards, spread
 * wide or in pieces. While it is directed its ring and its name are not drawn, and one that is gone does not
 * sink away or fall apart.
 */
export interface Direction {
  /** metres its body is off the floor */
  lift?: number;
  /** its size, 1 as always (the deities shrink towards their heart, the others towards their feet) */
  size?: number;
  /** the deities: how much of it is light rather than plate, 0 … 1 */
  light?: number;
  /** the deities: how fast its clocks (halo, hands, gears, pendulum) run: 1 as always, 0 stopped, negative backwards */
  tempo?: number;
  /** the deities: arms and wings spread wide, the head back, 0 … 1 */
  open?: number;
  /** the deities: how far its parts are flung apart, 0 whole … 1 all over the place */
  apart?: number;
  /** the deities: grey and see-through as when it cannot be hit, 0 … 1 (0 when left out) */
  ghost?: number;
}

/**
 * What the view needs from any enemy on screen: the training dummy, the bosses (built in code, section 八)
 * and what they summon.
 */
export interface FoeView {
  readonly root: THREE.Group;
  /** what a mouse click on it hits */
  readonly hitbox: THREE.Object3D;
  /** how high its body stands, metres */
  readonly height: number;
  update(x: number, z: number, f: number, dt: number, time: number): void;
  setTargeted(on: boolean): void;
  /** the name of the move it is casting, or null */
  setCasting(name: string | null): void;
  /** its statuses from the snapshot, for a foe that shows one (時之鳥 turns gold with `gilded`) */
  setStatuses?(st: readonly SnapStatus[] | undefined): void;
  /** a small shake when something hits it */
  hit(): void;
  /** between phases (cannot be targeted) or gone (dead, broken) */
  setState(untargetable: boolean, gone: boolean): void;
  /** a one-off move: 'jump' (a leap), 'glow' (a twin's weapon burns), 'charge' (熾核 rushes) */
  act(move: string): void;
  /** a show holds it like this from now on (see Direction); null gives it back to itself */
  direct?(d: Direction | null): void;
  dispose(): void;
}

const WHITE = new THREE.Color(0xffffff);

/** The ground ring with its positional ticks, the picked ring, the name plate and the hitbox, shared by all foes. */
export abstract class FoeBase implements FoeView {
  readonly root = new THREE.Group();
  readonly hitbox: THREE.Mesh;
  protected readonly body = new THREE.Group();
  protected readonly mats: THREE.Material[] = [];
  protected readonly geos: THREE.BufferGeometry[] = [];
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly pickMat: THREE.MeshBasicMaterial;
  private readonly picked: THREE.Mesh;
  private readonly plate: HTMLElement;
  protected casting: string | null = null;
  protected shake = 0;
  /** a hit lights the whole body for a moment (v0.9.2): how much is left of it, and what each material glowed with before */
  private struck = 0;
  private struckMats: { m: THREE.MeshToonMaterial; color: THREE.Color; glow: number }[] | null = null;
  protected fade = 1;
  protected gone = false;
  protected untargetable = false;
  /** a show holds it (see Direction) */
  protected directed: Direction | null = null;

  constructor(
    readonly kind: FoeKind,
    readonly height: number,
    ticks: boolean,
  ) {
    const r = FOES[kind].ring;
    this.ringMat = this.basic(0xff6b6b, 0.7);
    this.pickMat = this.basic(0xff3b3b, 0.55);
    const flat = (m: THREE.Mesh, y: number) => {
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      this.root.add(m);
      return m;
    };
    flat(new THREE.Mesh(this.geo(new THREE.RingGeometry(r - 0.1, r + 0.05, 64, 1, Math.PI * 0.6, Math.PI * 1.8)), this.ringMat), 0.03);
    if (ticks) {
      for (const a of [Math.PI / 4, (Math.PI * 3) / 4, (Math.PI * 5) / 4, (Math.PI * 7) / 4]) {
        const tick = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(0.14, 0.8)), this.ringMat);
        tick.rotation.x = -Math.PI / 2;
        tick.rotation.z = a;
        tick.position.set(Math.sin(a) * (r + 0.35), 0.035, Math.cos(a) * (r + 0.35));
        this.root.add(tick);
      }
      const arrow = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.35, 0.6, 3)), this.ringMat);
      arrow.rotation.x = Math.PI / 2;
      arrow.position.set(0, 0.04, r + 0.4);
      this.root.add(arrow);
    }
    this.picked = flat(new THREE.Mesh(this.geo(new THREE.RingGeometry(r + 0.15, r + 0.5, 64)), this.pickMat), 0.025);
    this.picked.visible = false;
    this.hitbox = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(Math.max(0.8, r * 0.7), Math.max(0.8, r * 0.7), height, 12)), new THREE.MeshBasicMaterial({ visible: false }));
    this.mats.push(this.hitbox.material as THREE.Material);
    this.hitbox.position.y = height / 2;
    this.root.add(this.hitbox, this.body);
    this.plate = document.createElement('div');
    this.plate.className = `nameplate ${FOES[kind].boss ? 'boss' : 'add'}`;
    this.plate.textContent = FOES[kind].name;
    const tag = new CSS2DObject(this.plate);
    tag.position.set(0, height + 0.6, 0);
    this.root.add(tag);
  }

  protected basic(color: number, opacity: number): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    this.mats.push(m);
    return m;
  }

  /** A cartoon material of its own (so this foe can darken or glow without touching others). */
  protected toonOwn(color: string, glow = 0): THREE.MeshToonMaterial {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: toonGradient() });
    if (glow) {
      m.emissive = new THREE.Color(color);
      m.emissiveIntensity = glow;
    }
    this.mats.push(m);
    return m;
  }

  protected geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  setTargeted(on: boolean): void {
    this.picked.visible = on && !this.gone;
  }

  setCasting(name: string | null): void {
    this.casting = name;
  }

  hit(): void {
    this.shake = 1;
    this.struck = 1;
  }

  /**
   * The white flash of a hit: every cartoon material of the body glows towards white and back in about a
   * tenth of a second. Only colours change (no shader is built); a part whose glow the model animates itself
   * keeps its own (animate() runs after this and has the last word).
   */
  private struckGlow(dt: number): void {
    if (this.struck <= 0) return;
    this.struck = Math.max(0, this.struck - dt * 9);
    this.struckMats ??= this.mats.filter((m): m is THREE.MeshToonMaterial => m instanceof THREE.MeshToonMaterial).map((m) => ({ m, color: m.emissive.clone(), glow: m.emissiveIntensity }));
    const k = this.struck * this.struck;
    for (const l of this.struckMats) {
      l.m.emissive.copy(l.color).lerp(WHITE, k * 0.6);
      l.m.emissiveIntensity = l.glow + (0.55 - l.glow * 0.5) * k;
    }
    if (this.struck <= 0) this.struckMats = null;
  }

  setState(untargetable: boolean, gone: boolean): void {
    this.untargetable = untargetable;
    if (gone !== this.gone) {
      this.gone = gone;
      // an add that stands up again (Hard 岩巨兵) comes back whole
      if (!gone) {
        this.fade = 1;
        this.body.position.y = 0;
        this.body.scale.setScalar(1);
        this.ringMat.opacity = 0.7;
        this.plate.style.opacity = '1';
      }
    }
    this.plate.classList.toggle('dim', untargetable);
    this.picked.visible = this.picked.visible && !gone;
  }

  act(move: string): void {
    void move;
  }

  direct(d: Direction | null): void {
    if (!d && this.directed) {
      // back to itself: on the floor, its ring and its name as they were (one that is gone goes on sinking)
      this.body.position.y = 0;
      this.body.scale.setScalar(1);
      this.ringMat.opacity = 0.7 * this.fade;
      this.plate.style.opacity = String(this.fade);
    }
    this.directed = d;
  }

  /** Where a show has its body: off the floor, another size. A model that carries itself (the deities) does it its own way. */
  protected stage(d: Direction): void {
    this.body.position.y = d.lift ?? 0;
    this.body.scale.setScalar(Math.max(0.001, d.size ?? 1));
  }

  update(x: number, z: number, f: number, dt: number, time: number): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = f;
    this.shake = Math.max(0, this.shake - dt * 6);
    this.struckGlow(dt);
    if (this.directed) {
      this.ringMat.opacity = 0;
      this.plate.style.opacity = '0';
      this.stage(this.directed);
    } else if (this.gone) {
      // sinks into the ground
      this.fade = Math.max(0, this.fade - dt * 0.9);
      this.body.position.y = -(1 - this.fade) * 2.5;
      this.body.scale.setScalar(0.6 + this.fade * 0.4);
      this.ringMat.opacity = 0.7 * this.fade;
      this.plate.style.opacity = String(this.fade);
    }
    this.animate(dt, time);
  }

  protected abstract animate(dt: number, time: number): void;

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.plate.remove();
  }
}

/** A rough block of rock, turned a little so the silhouette is not too tidy. */
export function rock(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, tilt = 0.12): THREE.Mesh {
  const m = mesh(box(w, h, d), mat, x, y, z);
  m.rotation.set((Math.sin(x * 7 + y) * tilt) / 2, Math.sin(y * 3 + z) * tilt, (Math.cos(x + z * 5) * tilt) / 2);
  return m;
}
