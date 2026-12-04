import * as THREE from 'three';
import type { Encounter, EncounterId } from '../../shared/encounters';
import type { Sprite } from './atlas';
import type { Puff } from './particles';
import type { Vfx } from './vfx';

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** how big a ring sprite must be drawn for a radius of 1 */
const RING = 2.67;

/** the wind over the canyon and the frozen lake (a unit vector over the floor: from the west, a little from the north) */
const WIND_X = 0.94;
const WIND_Z = 0.34;

/** What an arena is made of, for what feet kick up and for the mist round it. */
interface Place {
  /** the mist lying round the platform: its colour and how thick it is at its thickest */
  haze: number;
  hazeAlpha: number;
  /** the wisps drifting over it */
  wisp: number;
  wispAlpha: number;
  /** what running feet and a landing raise */
  dust: number;
  dustAlpha: number;
  /** small bits thrown up with it (the lake: chips of ice) */
  chip: Sprite | null;
}

const PLACES: Readonly<Record<EncounterId, Place>> = {
  colossus: { haze: 0xf2d3a8, hazeAlpha: 0.5, wisp: 0xf6dcb6, wispAlpha: 0.15, dust: 0xf8ead0, dustAlpha: 0.62, chip: null },
  frostwitch: { haze: 0x9fc8e8, hazeAlpha: 0.5, wisp: 0xffffff, wispAlpha: 0.17, dust: 0xa9cfee, dustAlpha: 0.55, chip: 'debris' },
  gatekeeper: { haze: 0x8894b4, hazeAlpha: 0.4, wisp: 0xaab4cc, wispAlpha: 0.13, dust: 0xe2e8f4, dustAlpha: 0.5, chip: null },
  twins: { haze: 0x6a5ea4, hazeAlpha: 0.42, wisp: 0x8a7fc0, wispAlpha: 0.13, dust: 0xdcd4f6, dustAlpha: 0.5, chip: null },
  ultimate: { haze: 0x6a5a86, hazeAlpha: 0.44, wisp: 0x9484b4, wispAlpha: 0.12, dust: 0xeee2c8, dustAlpha: 0.5, chip: null },
};

/** Someone running: where they were last frame and how far they have come since their last puff of dust. */
interface Runner {
  x: number;
  z: number;
  owed: number;
  seen: number;
}

/** the longest anything in the air lasts, s: the air is filled as if it had been there this long when the fight is first seen */
const FILL = 9;

/** a puff of dust every this many metres run (疾走: more often, and bigger) */
const STRIDE = 0.95;
const STRIDE_FAST = 0.7;

/**
 * The mist round the platform: a flat band just below the floor's level, thickest a little way out and
 * thinning to nothing, uneven round the edge. `size` is the arena's half width.
 */
function hazeGeometry(round: boolean, size: number): THREE.BufferGeometry {
  const SEG = 72;
  // [metres out from the floor's edge, how thick the mist is there]
  const BANDS: readonly (readonly [number, number])[] = [
    [0.85, 0],
    [2.6, 1],
    [6.5, 0.6],
    [15, 0],
  ];
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (const [out, a] of BANDS) {
    for (let k = 0; k <= SEG; k++) {
      const t = (k / SEG) * TAU;
      const [c, s] = [Math.cos(t), Math.sin(t)];
      // a square floor: the same angle, out to the square's side
      const r = (size + out) / (round ? 1 : Math.max(Math.abs(c), Math.abs(s)));
      const lump = 0.66 + 0.2 * Math.sin(3 * t + 1.3) + 0.1 * Math.sin(7 * t + 4.1) + 0.04 * Math.sin(13 * t + 2.2);
      pos.push(c * r, 0, s * r);
      nor.push(0, 1, 0);
      col.push(1, 1, 1, a * lump);
    }
  }
  const row = SEG + 1;
  for (let j = 0; j < BANDS.length - 1; j++) {
    for (let k = 0; k < SEG; k++) {
      const a = j * row + k;
      // wound so that the band faces up
      idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  return geo;
}

/**
 * What an arena feels like when nothing is happening (v0.9.2, section D of the effects plan): sand blowing
 * through the canyon, snow over the frozen lake, steam and sparks in the fortress, embers and frost on its
 * top floor, gold dust in the temple; a mist lying round the platform; dust at running feet and where
 * someone lands.
 *
 * It is the background of a fight in which the floor must stay readable, so all of it is small, thin and
 * in the air or outside the floor; nothing of it is light lying on the floor. The air is made of particles
 * of the effect engine (no draw call, no shader), at most about 80 alive at full quality and fewer on a
 * lower one, born where the camera looks. The mist is one flat mesh (one draw call), drawn from the first
 * frame so that its shader is built with the arena's.
 */
export class Ambience {
  readonly group = new THREE.Group();
  private readonly id: EncounterId;
  private readonly round: boolean;
  private readonly size: number;
  /** the fortress's floor: metres between two joints of its tiles */
  private readonly tile: number;
  private readonly place: Place;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly haze: THREE.Mesh;
  private readonly scratch: Puff = { s: 'dot', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, size1: 1, color: 0xffffff, alpha: 1, mode: 'bill', add: false, rot: 0, spin: 0, g: 0, drag: 0, stretch: 1, fadeIn: 0, fadeOut: 0.5, delay: 0 };
  private time = 0;
  private started = false;
  /** filling the air at the start: what is born then is already part of the way through its life */
  private aged = false;
  /** where the camera was when the mist was last drawn (unknown until then) */
  private camSeen = false;
  private camX = 0;
  private camY = 0;
  private camZ = 0;
  /** the part of the air that is on screen: its middle, how far it reaches, which way the camera looks over the floor */
  private cx = 0;
  private cz = 0;
  private reach = 14;
  private ux = 0;
  private uz = 0;
  private flat = 0;
  /** the point spot() last chose */
  private sx = 0;
  private sz = 0;
  /** particles owed by each kind of thing in the air, and by the wisps over the mist */
  private a = 0;
  private b = 0;
  private w = 0;
  /** the fortress: seconds until the next jet of steam and the next sparks */
  private jetIn = 0.6;
  private sparkIn = 1.2;
  private readonly runners = new Map<string, Runner>();
  private sweepAt = 0;
  private readonly sweep = (r: Runner, id: string): void => {
    if (this.time - r.seen > 4) this.runners.delete(id);
  };

  constructor(
    private readonly vfx: Vfx,
    enc: Encounter,
  ) {
    this.id = enc.id;
    this.round = enc.arena.shape === 'circle';
    this.size = enc.arena.size;
    this.tile = (enc.arena.size * 2) / (enc.arena.grid ?? 6);
    this.place = PLACES[enc.id];
    this.geo = hazeGeometry(this.round, this.size);
    this.mat = new THREE.MeshBasicMaterial({ color: this.place.haze, vertexColors: true, transparent: true, opacity: this.place.hazeAlpha, depthWrite: false, fog: false });
    this.haze = new THREE.Mesh(this.geo, this.mat);
    this.haze.position.y = -0.3;
    // behind everything else that is see-through
    this.haze.renderOrder = -1;
    this.haze.onBeforeRender = (_renderer, _scene, camera) => {
      const e = camera.matrixWorld.elements;
      this.camX = e[12]!;
      this.camY = e[13]!;
      this.camZ = e[14]!;
      this.camSeen = true;
    };
    this.group.add(this.haze);
  }

  // ------------------------------------------------------------------ the basics

  /** The next particle, plain paint: set what differs, then fire(). One object is used again and again. */
  private puff(s: Sprite, x: number, y: number, z: number, life: number, size: number, color: number): Puff {
    const p = this.scratch;
    p.s = s;
    p.x = x;
    p.y = y;
    p.z = z;
    p.life = life;
    p.size = size;
    p.size1 = size;
    p.color = color;
    p.vx = p.vy = p.vz = 0;
    p.alpha = 1;
    p.mode = 'bill';
    p.add = false;
    p.rot = p.spin = p.g = p.drag = 0;
    p.stretch = 1;
    p.fadeIn = 0;
    p.fadeOut = 0.5;
    p.delay = 0;
    return p;
  }

  /** Through Vfx, which turns light into deep paint and tones pale paint down on a pale floor. */
  private fire(): void {
    const p = this.scratch;
    if (this.aged) {
      // filling the air at the start: born some time in the last FILL seconds, if it would still be there
      const age = Math.random() * FILL;
      if (age >= p.life * 0.9) return;
      p.delay = -age;
    }
    this.vfx.emit(p);
  }

  /** Chooses a point of the air that is on screen (sx, sz). */
  private spot(): void {
    const a = rnd(0, TAU);
    const d = Math.sqrt(Math.random()) * this.reach;
    this.sx = this.cx + Math.cos(a) * d;
    this.sz = this.cz + Math.sin(a) * d;
  }

  /** Where the air is filled this frame: round what the camera looks at, further out the further the camera is. */
  private aim(focus: { x: number; z: number }): void {
    this.cx = focus.x;
    this.cz = focus.z;
    this.reach = 14;
    this.ux = this.uz = this.flat = 0;
    if (!this.camSeen) return;
    const dx = focus.x - this.camX;
    const dz = focus.z - this.camZ;
    const flat = Math.hypot(dx, dz);
    this.reach = Math.max(9, Math.min(24, Math.hypot(flat, this.camY - 1) * 0.85));
    if (flat < 0.5) return;
    this.flat = flat;
    this.ux = dx / flat;
    this.uz = dz / flat;
    // more of the floor shows beyond the point looked at than before it
    const ahead = Math.min(flat, this.reach) * 0.3;
    this.cx += this.ux * ahead;
    this.cz += this.uz * ahead;
  }

  // ------------------------------------------------------------------ every frame

  /**
   * `focus`: the point on the floor the camera looks at. Call it every frame; a frame in which the fight is
   * not drawn can be left out.
   */
  update(dt: number, time: number, focus: { x: number; z: number }): void {
    this.time = time;
    this.aim(focus);
    if (this.round) this.haze.rotation.y = time * 0.012;
    if (!this.started) {
      // the air is already full when the fight is first seen
      this.started = true;
      this.aged = true;
      for (let t = 0; t < FILL; t += 0.1) this.air(0.1 * this.vfx.particles.density, time);
      this.aged = false;
    }
    // a long frame (the tab was hidden) does not come back as a cloud
    this.air(Math.min(dt, 0.1) * this.vfx.particles.density, time);
    if (time - this.sweepAt > 2) {
      this.sweepAt = time;
      this.runners.forEach(this.sweep);
    }
  }

  /** `n`: seconds of air to add, less on a lower picture quality. */
  private air(n: number, time: number): void {
    switch (this.id) {
      case 'colossus':
        this.canyon(n, time);
        break;
      case 'frostwitch':
        this.lake(n);
        break;
      case 'gatekeeper':
        this.fortress(n);
        break;
      case 'twins':
        this.cores(n);
        break;
      case 'ultimate':
        this.temple(n);
        break;
    }
    this.mist(n);
  }

  /** 峽谷: sand blowing over the floor in gusts, thin dust drifting after it. */
  private canyon(n: number, time: number): void {
    const gust = 0.75 + 0.55 * Math.sin(time * 0.45) * Math.sin(time * 0.19 + 1.3);
    this.a += 22 * n * gust;
    while (this.a >= 1) {
      this.a--;
      this.spot();
      const v = rnd(6, 9) * (0.7 + 0.3 * gust);
      const life = rnd(1.5, 2.3);
      // born upwind, so that it crosses the place chosen
      const p = this.puff('dot', this.sx - WIND_X * v * life * 0.5, 0.12 + Math.random() ** 2 * 2.6, this.sz - WIND_Z * v * life * 0.5, life, rnd(0.05, 0.09), Math.random() < 0.7 ? 0xf7e6c2 : 0xb88a5c);
      p.vx = WIND_X * v + rnd(-0.6, 0.6);
      p.vy = rnd(-0.15, 0.45);
      p.vz = WIND_Z * v + rnd(-0.6, 0.6);
      p.mode = 'stretch';
      p.stretch = rnd(4, 7);
      p.alpha = 0.8;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
    this.b += 2.4 * n * gust;
    while (this.b >= 1) {
      this.b--;
      this.spot();
      const p = this.puff('smoke', this.sx, rnd(0.4, 1), this.sz, rnd(3.4, 4.4), rnd(1.6, 2.2), 0xf0d6aa);
      p.size1 = rnd(3, 3.8);
      p.vx = WIND_X * rnd(1.8, 2.8);
      p.vz = WIND_Z * rnd(1.8, 2.8);
      p.alpha = 0.11;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-0.2, 0.2);
      p.fadeIn = 0.3;
      p.fadeOut = 0.55;
      this.fire();
    }
  }

  /** 冰湖: snow coming down on a light wind, and now and then snow blown along the ice. */
  private lake(n: number): void {
    this.a += 13 * n;
    while (this.a >= 1) {
      this.a--;
      this.spot();
      const big = Math.random() < 0.35;
      const fall = rnd(0.9, 1.5);
      const life = rnd(3.2, 4.6);
      // it reaches the ice as its life ends
      const p = this.puff(big ? 'flake' : 'dot', this.sx, 0.25 + fall * life * rnd(0.75, 1), this.sz, life, big ? rnd(0.18, 0.3) : rnd(0.07, 0.13), Math.random() < 0.5 ? 0xffffff : 0xdcefff);
      p.vx = WIND_X * 0.8 + rnd(-0.3, 0.3);
      p.vy = -fall;
      p.vz = WIND_Z * 0.8 + rnd(-0.3, 0.3);
      p.alpha = 0.9;
      p.rot = rnd(0, TAU);
      p.spin = big ? rnd(-1.6, 1.6) : 0;
      p.fadeIn = 0.12;
      p.fadeOut = 0.8;
      this.fire();
    }
    this.b += 2 * n;
    while (this.b >= 1) {
      this.b--;
      this.spot();
      const p = this.puff('puff', this.sx, rnd(0.2, 0.35), this.sz, rnd(2.6, 3.4), rnd(1.2, 1.6), 0xffffff);
      p.size1 = rnd(2.2, 2.8);
      p.vx = WIND_X * rnd(2, 3);
      p.vz = WIND_Z * rnd(2, 3);
      p.alpha = 0.12;
      p.fadeIn = 0.3;
      p.fadeOut = 0.5;
      this.fire();
    }
  }

  /** 發條城塞 1F: dust in the lamplight, steam let off through the joints of the floor, sparks at the rails. */
  private fortress(n: number): void {
    this.a += 9 * n;
    while (this.a >= 1) {
      this.a--;
      this.spot();
      const p = this.puff('dot', this.sx, rnd(0.4, 5), this.sz, rnd(2.8, 3.6), rnd(0.06, 0.11), 0xcbd4e6);
      p.vx = rnd(-0.25, 0.25);
      p.vy = rnd(0.05, 0.3);
      p.vz = rnd(-0.25, 0.25);
      p.alpha = 0.6;
      p.fadeIn = 0.25;
      p.fadeOut = 0.6;
      this.fire();
    }
    // a jet of steam from a joint between four tiles: a few puffs one after another
    this.jetIn -= n;
    if (this.jetIn <= 0) {
      this.jetIn = rnd(0.7, 1.3);
      this.spot();
      const most = this.size - this.tile;
      const x = Math.max(-most, Math.min(most, Math.round(this.sx / this.tile) * this.tile));
      const z = Math.max(-most, Math.min(most, Math.round(this.sz / this.tile) * this.tile));
      for (let k = 0; k < 5; k++) {
        const p = this.puff('smoke', x + rnd(-0.1, 0.1), 0.15, z + rnd(-0.1, 0.1), rnd(1.4, 1.9), rnd(0.35, 0.5), 0xdfe6f2);
        p.size1 = rnd(1.3, 1.8);
        p.vx = rnd(-0.25, 0.25);
        p.vy = rnd(1.8, 2.6);
        p.vz = rnd(-0.25, 0.25);
        p.drag = 0.9;
        p.alpha = 0.2;
        p.rot = rnd(0, TAU);
        p.spin = rnd(-0.5, 0.5);
        p.fadeIn = 0.12;
        p.fadeOut = 0.35;
        p.delay = k * 0.09;
        this.fire();
      }
    }
    // sparks jumping off the rail round the floor
    this.sparkIn -= n;
    if (this.sparkIn <= 0) {
      this.sparkIn = rnd(1.2, 2.2);
      if (this.rim(0.25, 0.25) && !this.aged) {
        const [x, z] = [this.sx, this.sz];
        const p = this.puff('glow', x, 0.45, z, 0.14, 0.7, 0xfff0c0);
        p.add = true;
        p.alpha = 0.8;
        this.fire();
        for (let k = 0; k < 5; k++) {
          const a = rnd(0, TAU);
          const s = this.puff('streak', x, 0.45, z, rnd(0.45, 0.75), rnd(0.09, 0.14), k % 2 ? 0xffd27a : 0xfff4d8);
          s.size1 = 0.03;
          s.vx = Math.cos(a) * rnd(0.6, 2.2);
          s.vy = rnd(2.5, 5);
          s.vz = Math.sin(a) * rnd(0.6, 2.2);
          s.mode = 'stretch';
          s.stretch = 5;
          s.add = true;
          s.g = 12;
          s.drag = 1;
          s.fadeOut = 0.5;
          this.fire();
        }
      }
    }
  }

  /** 發條城塞 2F: the two cores' fire and frost in the air, embers rising and rime sinking. */
  private cores(n: number): void {
    this.a += 8 * n;
    while (this.a >= 1) {
      this.a--;
      this.spot();
      const p = this.puff('dot', this.sx, rnd(0.2, 3), this.sz, rnd(3, 4.2), rnd(0.07, 0.13), Math.random() < 0.5 ? 0xff8a3c : 0xffb060);
      p.size1 = 0.04;
      p.vx = rnd(-0.3, 0.3);
      p.vy = rnd(0.5, 1.1);
      p.vz = rnd(-0.3, 0.3);
      p.add = true;
      p.alpha = 0.65;
      p.fadeIn = 0.2;
      p.fadeOut = 0.5;
      this.fire();
    }
    this.b += 8 * n;
    while (this.b >= 1) {
      this.b--;
      this.spot();
      const p = this.puff('mote', this.sx, rnd(2, 6), this.sz, rnd(3, 4.2), rnd(0.12, 0.22), Math.random() < 0.5 ? 0x9fdcff : 0xdff4ff);
      p.vx = rnd(-0.3, 0.3);
      p.vy = -rnd(0.4, 0.9);
      p.vz = rnd(-0.3, 0.3);
      p.add = true;
      p.alpha = 0.7;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-1, 1);
      p.fadeIn = 0.2;
      p.fadeOut = 0.5;
      this.fire();
    }
  }

  /** 時律機神殿: gold dust hanging in the light, slowly rising. */
  private temple(n: number): void {
    this.a += 13 * n;
    while (this.a >= 1) {
      this.a--;
      this.spot();
      const k = Math.random();
      const p = this.puff('mote', this.sx, rnd(0.3, 5.5), this.sz, rnd(3.4, 4.8), rnd(0.14, 0.3), k < 0.5 ? 0xffe2a0 : k < 0.8 ? 0xfff3d0 : 0xffc76a);
      p.vx = rnd(-0.25, 0.25);
      p.vy = rnd(0.12, 0.45);
      p.vz = rnd(-0.25, 0.25);
      p.add = true;
      p.alpha = 0.75;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-0.8, 0.8);
      p.fadeIn = 0.3;
      p.fadeOut = 0.6;
      this.fire();
    }
    this.b += 1.4 * n;
    while (this.b >= 1) {
      this.b--;
      this.spot();
      const p = this.puff('glow', this.sx, rnd(1, 5), this.sz, rnd(3.5, 5), rnd(0.5, 1), 0xffd98a);
      p.vx = rnd(-0.2, 0.2);
      p.vy = rnd(0.05, 0.25);
      p.vz = rnd(-0.2, 0.2);
      p.add = true;
      p.alpha = 0.1;
      p.fadeIn = 0.3;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  /**
   * Chooses a point `out0` to `out1` metres outside the floor's edge (sx, sz), on the far side of what the
   * camera looks at when that is known: mist between the camera and the floor would lie over the floor.
   * False when none was found this time.
   */
  private rim(out0: number, out1: number): boolean {
    for (let tries = 0; tries < 4; tries++) {
      const t = rnd(0, TAU);
      const [c, s] = [Math.cos(t), Math.sin(t)];
      const r = (this.size + rnd(out0, out1)) / (this.round ? 1 : Math.max(Math.abs(c), Math.abs(s)));
      const [x, z] = [c * r, s * r];
      // too far from what is looked at to be worth a particle
      if (Math.hypot(x - this.cx, z - this.cz) > this.reach + 22) continue;
      if (this.flat > 0 && (x - this.camX) * this.ux + (z - this.camZ) * this.uz < this.flat * 0.7) continue;
      this.sx = x;
      this.sz = z;
      return true;
    }
    return false;
  }

  /** Wisps drifting along the mist round the platform. */
  private mist(n: number): void {
    this.w += 1.5 * n;
    while (this.w >= 1) {
      this.w--;
      if (!this.rim(2.5, 8)) continue;
      const along = Math.random() < 0.5 ? 1 : -1;
      const d = Math.hypot(this.sx, this.sz) || 1;
      const v = rnd(0.25, 0.55) * along;
      const p = this.puff('smoke', this.sx, rnd(-0.5, 0.3), this.sz, rnd(7, 9), rnd(4, 5), this.place.wisp);
      p.size1 = rnd(6, 7.5);
      p.vx = (-this.sz / d) * v;
      p.vz = (this.sx / d) * v;
      p.alpha = this.place.wispAlpha;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-0.06, 0.06);
      p.fadeIn = 0.3;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  // ------------------------------------------------------------------ feet

  /**
   * Someone is running: call it every frame for each character that is (`fast`: 疾走 is on), with where
   * they are now. A puff of dust is left at their feet every stride or so; being carried (a dash, a
   * knockback) raises none.
   */
  step(id: string, x: number, z: number, dt: number, fast: boolean): void {
    let r = this.runners.get(id);
    if (!r) {
      r = { x, z, owed: rnd(0, STRIDE), seen: this.time };
      this.runners.set(id, r);
      return;
    }
    const gap = this.time - r.seen;
    const [dx, dz] = [x - r.x, z - r.z];
    const d = Math.hypot(dx, dz);
    r.x = x;
    r.z = z;
    r.seen = this.time;
    // stood still for a while (the first step raises nothing), or moved faster than feet can
    if (gap > 0.3 || d > Math.max(0.4, 16 * dt) || d < 1e-4) return;
    r.owed += d;
    const density = this.vfx.particles.density;
    const stride = (fast ? STRIDE_FAST : STRIDE) / (0.5 + 0.5 * density);
    if (r.owed < stride) return;
    r.owed = 0;
    this.kick(x, z, dx / d, dz / d, fast);
  }

  /** Dust thrown back by a foot at (x, z), running along (ux, uz). */
  private kick(x: number, z: number, ux: number, uz: number, fast: boolean): void {
    const pl = this.place;
    const big = fast ? 1.35 : 1;
    for (let k = 0; k < (fast ? 2 : 1); k++) {
      const side = rnd(-0.18, 0.18);
      const p = this.puff('puff', x - ux * 0.3 - uz * side, 0.2, z - uz * 0.3 + ux * side, rnd(0.5, 0.7) * big, rnd(0.45, 0.6) * big, pl.dust);
      p.size1 = rnd(1.05, 1.4) * big;
      p.vx = -ux * rnd(0.5, 1.1) + rnd(-0.2, 0.2);
      p.vy = rnd(0.3, 0.7);
      p.vz = -uz * rnd(0.5, 1.1) + rnd(-0.2, 0.2);
      p.drag = 2;
      p.alpha = pl.dustAlpha;
      p.rot = rnd(0, TAU);
      p.fadeIn = 0.1;
      p.fadeOut = 0.3;
      this.fire();
    }
    if (pl.chip && (fast || Math.random() < 0.5)) {
      const p = this.puff(pl.chip, x - ux * 0.2, 0.15, z - uz * 0.2, rnd(0.3, 0.42), rnd(0.3, 0.42), pl.dust);
      p.vx = -ux * rnd(1, 2);
      p.vy = rnd(1.4, 2.2);
      p.vz = -uz * rnd(1, 2);
      p.g = 9;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-5, 5);
      p.alpha = 0.9;
      p.fadeOut = 0.5;
      this.fire();
    }
  }

  /** Someone came down at (x, z) from a jump or a leap: dust rolling out from under them. */
  land(x: number, z: number): void {
    const pl = this.place;
    const n = Math.max(3, Math.round(7 * this.vfx.particles.density));
    const from = rnd(0, TAU);
    for (let k = 0; k < n; k++) {
      const a = from + (k / n) * TAU + rnd(-0.25, 0.25);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const p = this.puff('puff', x + c * 0.25, 0.2, z + s * 0.25, rnd(0.55, 0.8), rnd(0.5, 0.65), pl.dust);
      p.size1 = rnd(1.2, 1.6);
      p.vx = c * rnd(1.6, 2.6);
      p.vy = rnd(0.2, 0.6);
      p.vz = s * rnd(1.6, 2.6);
      p.drag = 3.4;
      p.alpha = pl.dustAlpha * 1.1;
      p.rot = rnd(0, TAU);
      p.fadeIn = 0.08;
      p.fadeOut = 0.3;
      this.fire();
    }
    // the ground answers: a thin ring of the same dust (paint, not light: it is nobody's area)
    const ring = this.puff('ring', x, 0.07, z, 0.3, 0.3 * RING, pl.dust);
    ring.size1 = 1.05 * RING;
    ring.mode = 'flat';
    ring.alpha = 0.6;
    ring.fadeOut = 0.2;
    this.fire();
    if (pl.chip) {
      for (let k = 0; k < 3; k++) {
        const a = rnd(0, TAU);
        const p = this.puff(pl.chip, x, 0.15, z, rnd(0.35, 0.5), rnd(0.32, 0.46), pl.dust);
        p.vx = Math.cos(a) * rnd(1, 2.2);
        p.vy = rnd(1.6, 2.6);
        p.vz = Math.sin(a) * rnd(1, 2.2);
        p.g = 9;
        p.rot = rnd(0, TAU);
        p.spin = rnd(-5, 5);
        p.alpha = 0.9;
        this.fire();
      }
    }
  }

  dispose(): void {
    this.group.remove(this.haze);
    this.geo.dispose();
    this.mat.dispose();
    this.runners.clear();
  }
}
