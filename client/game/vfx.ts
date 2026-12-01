import * as THREE from 'three';
import type { FoeKind } from '../../shared/bosses/foes';
import type { FightEvent } from '../../shared/protocol';
import type { Sprite } from './atlas';
import { Particles, type Puff } from './particles';

/** What an enemy's attacks are made of: the bits that fly, the light, the mark left on the floor. */
export type Element = 'rock' | 'ice' | 'bolt' | 'fire' | 'mercury' | 'holy' | 'void' | 'arc';

interface Look {
  /** the brightest light, the main colour, the deep one */
  hot: number;
  main: number;
  deep: number;
  /** what flies off: its sprite, whether it is light or paint, its two colours */
  bit: Sprite;
  bitAdd: boolean;
  bitColors: readonly [number, number];
  /** the dust or smoke it raises (null: none) */
  dust: number | null;
  /** what it leaves on the floor for a few seconds (null: nothing) */
  mark: Sprite | null;
  markColor: number;
  markAdd: boolean;
}

const LOOKS: Readonly<Record<Element, Look>> = {
  rock: { hot: 0xfff0c8, main: 0xe0a05a, deep: 0x7a5230, bit: 'chunk', bitAdd: false, bitColors: [0x8f6038, 0x5c3d24], dust: 0xcdb190, mark: 'crack', markColor: 0x24160c, markAdd: false },
  ice: { hot: 0xffffff, main: 0x8fe3ff, deep: 0x3f8fd8, bit: 'shard', bitAdd: true, bitColors: [0x8fe3ff, 0xffffff], dust: 0xe6f8ff, mark: 'frost', markColor: 0xdff7ff, markAdd: false },
  bolt: { hot: 0xffffff, main: 0xfff27a, deep: 0x6aa8ff, bit: 'spark', bitAdd: true, bitColors: [0xfff27a, 0xffffff], dust: null, mark: 'scorch', markColor: 0x15151a, markAdd: false },
  fire: { hot: 0xfff4b8, main: 0xff7a2a, deep: 0xc22a0c, bit: 'flame', bitAdd: true, bitColors: [0xff7a2a, 0xfff4b8], dust: 0x2a2220, mark: 'scorch', markColor: 0x140c08, markAdd: false },
  mercury: { hot: 0xffffff, main: 0xc4d4ec, deep: 0x7088b0, bit: 'drop', bitAdd: false, bitColors: [0xe6eefc, 0x9db2d6], dust: null, mark: null, markColor: 0, markAdd: false },
  holy: { hot: 0xffffff, main: 0xffe58a, deep: 0xffb03b, bit: 'mote', bitAdd: true, bitColors: [0xffe58a, 0xffffff], dust: null, mark: 'rune', markColor: 0xffe08a, markAdd: true },
  void: { hot: 0xf4dcff, main: 0xa55cff, deep: 0x4a1a80, bit: 'shard', bitAdd: true, bitColors: [0xa55cff, 0xf4dcff], dust: 0x1c1028, mark: 'rune', markColor: 0xb070ff, markAdd: true },
  arc: { hot: 0xffffff, main: 0xd9a6ff, deep: 0xff7a2a, bit: 'spark', bitAdd: true, bitColors: [0xd9a6ff, 0xffb070], dust: null, mark: 'scorch', markColor: 0x16101c, markAdd: false },
};

const ELEMENT: Readonly<Record<FoeKind, Element>> = {
  dummy: 'rock',
  colossus: 'rock',
  golem: 'rock',
  prison: 'rock',
  frostwitch: 'ice',
  mirror: 'ice',
  gatekeeper: 'bolt',
  drone: 'bolt',
  ember: 'fire',
  frost: 'ice',
  bipolar: 'arc',
  liquid: 'mercury',
  hand: 'mercury',
  doll: 'fire',
  iceblock: 'ice',
  prime: 'holy',
  perfect: 'void',
  bird: 'holy',
  crystal: 'holy',
  lightBeacon: 'holy',
  darkBeacon: 'void',
};

export function elementOf(kind: FoeKind | undefined): Element {
  return kind ? ELEMENT[kind] : 'rock';
}

/** The telegraph colours as light (section 六), for the flash of what goes off. */
export const TELE_HEX: Readonly<Record<string, number>> = {
  o: 0xff7a1e,
  y: 0xffd400,
  p: 0xb04dff,
  r: 0xff2b2b,
  w: 0xffffff,
  b: 0x3c8cff,
  c: 0x4ff0ff,
  s: 0x3cff78,
  e: 0xff5a28,
  i: 0x3cc8ff,
};

const GOOD = 0x6dff9a;
const BAD = 0xff3b3b;
const GOLD = 0xffe08a;

/** how big a sprite must be drawn for its ring to have a radius of 1 */
const WAVE = 2.48;
const RING = 2.67;
const RUNE = 2.37;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const hsl = { h: 0, s: 0, l: 0 };
const shade = new THREE.Color();
const INK = new Map<number, number>();
/** A colour of light as paint for a pale floor: deep and strong (whites and greys become ice blue). */
function ink(color: number): number {
  let out = INK.get(color);
  if (out === undefined) {
    shade.setHex(color).getHSL(hsl);
    if (hsl.s < 0.2) shade.setHex(0x3f9fe8);
    else shade.setHSL(hsl.h, Math.max(hsl.s, 0.85), Math.min(hsl.l, 0.46));
    out = shade.getHex();
    INK.set(color, out);
  }
  return out;
}
const TONE = new Map<number, number>();
/** Paint that would be lost on a pale floor (snow dust, rime, white ice): the same hue, darker. */
function tone(color: number): number {
  let out = TONE.get(color);
  if (out === undefined) {
    shade.setHex(color).getHSL(hsl);
    if (hsl.l < 0.7) out = color;
    else out = shade.setHSL(hsl.s < 0.15 ? 0.58 : hsl.h, Math.max(hsl.s, 0.5), 0.6).getHex();
    TONE.set(color, out);
  }
  return out;
}
const TAU = Math.PI * 2;
/** the rotation that makes a flat sprite's top point along the facing f */
const along = (f: number) => f + Math.PI;

type Strike = Extract<FightEvent, { k: 'strike' }>;

/**
 * The effects of v0.9, made of particles (particles.ts): what a boss attack looks like the moment it goes
 * off, by its shape and by what the boss is made of; hits on players; landings, raid-wides, busters.
 * Everything is fire-and-forget: a recipe emits its particles (some born a little later, to sweep or to
 * follow one another) and returns.
 */
export class Vfx {
  readonly particles: Particles;
  /** the camera should shake: how much (0–1) and where it happened */
  onShake: (amount: number, x: number, z: number) => void = () => {};
  /** the whole screen flashes (a raid-wide, a line of sight attack) */
  onFlash: (color: number, amount: number) => void = () => {};
  /** a pale floor (the frozen lake): light would be lost on it, so everything is painted in deep colours instead */
  bright = false;
  /** how far the floor reaches from its middle, m (for what covers all of it) */
  size = 20;

  constructor(density = 1) {
    this.particles = new Particles(density);
  }

  get group(): THREE.Group {
    return this.particles.group;
  }

  update(clock: number): void {
    this.particles.update(clock);
  }

  dispose(): void {
    this.particles.dispose();
  }

  /**
   * One particle, as the floor needs it: on a pale floor light becomes deep paint and pale paint gets darker.
   * Everything outside this file that adds its own particles goes through here too.
   */
  emit(o: Puff): void {
    if (!this.bright) this.particles.emit(o);
    else if (o.add) this.particles.emit({ ...o, add: false, color: ink(o.color), alpha: (o.alpha ?? 1) * 0.9 });
    else this.particles.emit({ ...o, color: tone(o.color) });
  }

  private p(o: Puff): void {
    this.emit(o);
  }

  /** The colour of a crack in this floor. */
  private get split(): number {
    return this.bright ? 0x2f6fa8 : 0x2e1c10;
  }

  private n(count: number, min = 1): number {
    return this.particles.count(count, min);
  }

  // ------------------------------------------------------------------ building blocks

  /** A flash of light lying on the floor. */
  flash(x: number, z: number, r: number, color: number, alpha = 0.9, life = 0.28, delay = 0): void {
    this.p({ s: 'glow', x, y: 0.12, z, life, size: r * 2.6, size1: r * 3.1, color, alpha, mode: 'flat', add: true, fadeOut: 0.1, delay });
  }

  /** A ring racing out over the floor from r0 to r1. */
  shock(x: number, z: number, r0: number, r1: number, color: number, life = 0.5, alpha = 0.85, delay = 0): void {
    this.p({ s: 'wave', x, y: 0.1, z, life, size: r0 * WAVE, size1: r1 * WAVE, color, alpha, mode: 'flat', add: true, fadeOut: 0.35, delay });
  }

  /** A thin bright ring (the edge of something). */
  ring(x: number, z: number, r0: number, r1: number, color: number, life = 0.4, alpha = 0.9, delay = 0): void {
    this.p({ s: 'ring', x, y: 0.1, z, life, size: r0 * RING, size1: r1 * RING, color, alpha, mode: 'flat', add: true, fadeOut: 0.3, delay });
  }

  /** A column of light standing on (x, z). */
  column(x: number, z: number, w: number, h: number, color: number, life = 0.4, alpha = 0.85, delay = 0): void {
    this.p({ s: 'beam', x, y: 0, z, life, size: w, size1: w * 0.45, stretch: h / w, color, alpha, mode: 'up', add: true, fadeIn: 0.08, fadeOut: 0.25, delay });
  }

  /** Sparks flying out from a point, drawn out along their way. */
  sparks(x: number, y: number, z: number, color: number, count: number, speed = 7, life = 0.4, up = 0.5): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const lift = rnd(-0.2, 1) * up;
      const v = rnd(0.45, 1) * speed;
      this.p({
        s: 'streak',
        x,
        y,
        z,
        vx: Math.cos(a) * v,
        vy: lift * speed,
        vz: Math.sin(a) * v,
        life: rnd(0.6, 1.2) * life,
        size: rnd(0.1, 0.18),
        size1: 0.03,
        stretch: 5,
        color,
        mode: 'stretch',
        add: true,
        g: 9,
        drag: 2.2,
        fadeOut: 0.4,
      });
    }
  }

  /** What the element is made of, thrown up from somewhere in a disc of radius r: `power` 1 is a fair blast. */
  private bits(x: number, z: number, r: number, look: Look, count: number, power = 1, delay = 0, y = 0.2): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      const out = rnd(0.6, 3.2) * power;
      const flame = look.bit === 'flame';
      this.p({
        s: look.bit,
        x: x + Math.cos(a) * d,
        y: y + rnd(0, 0.3),
        z: z + Math.sin(a) * d,
        vx: Math.cos(a) * out,
        vy: (flame ? rnd(2.5, 6) : rnd(4.5, 10)) * power,
        vz: Math.sin(a) * out,
        life: flame ? rnd(0.35, 0.7) : rnd(0.55, 1.05),
        size: rnd(0.28, 0.62) * (look.bit === 'mote' || look.bit === 'spark' ? 0.8 : look.bit === 'chunk' ? 1.5 : 1),
        size1: flame ? 0.08 : undefined,
        color: look.bitColors[Math.random() < 0.4 ? 1 : 0],
        alpha: look.bitAdd ? 0.95 : 1,
        add: look.bitAdd,
        rot: rnd(0, TAU),
        spin: flame ? 0 : rnd(-7, 7),
        g: flame ? -3 : 15,
        drag: flame ? 1.4 : 0.3,
        fadeOut: 0.55,
        delay: delay + rnd(0, 0.05),
      });
    }
  }

  /** Dust or smoke rolling up and thinning out. */
  private dust(x: number, z: number, r: number, color: number, count: number, alpha = 0.34, delay = 0): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      this.p({
        s: Math.random() < 0.5 ? 'smoke' : 'puff',
        x: x + Math.cos(a) * d,
        y: rnd(0.3, 0.9),
        z: z + Math.sin(a) * d,
        vx: Math.cos(a) * rnd(0.3, 1.6),
        vy: rnd(0.5, 1.6),
        vz: Math.sin(a) * rnd(0.3, 1.6),
        life: rnd(0.9, 1.6),
        size: rnd(1, 1.7),
        size1: rnd(2.4, 3.6),
        color,
        alpha,
        rot: rnd(0, TAU),
        spin: rnd(-0.6, 0.6),
        drag: 1.2,
        fadeIn: 0.12,
        fadeOut: 0.3,
        delay,
      });
    }
  }

  /** What stays on the floor for a few seconds: cracks, a burn, rime, a fading circle of light. */
  private mark(x: number, z: number, r: number, look: Look, life = 2.4): void {
    if (!look.mark) return;
    const crack = look.mark === 'crack';
    this.p({
      s: look.mark,
      x,
      y: 0.07,
      z,
      life,
      // a big blast does not crack the whole floor
      size: Math.min(r, 6) * (look.mark === 'rune' ? RUNE : crack ? 1.7 : 2.1),
      color: crack ? this.split : look.markColor,
      alpha: look.markAdd ? 0.7 : 0.5,
      mode: 'flat',
      add: look.markAdd,
      rot: rnd(0, TAU),
      spin: look.mark === 'rune' ? 0.5 : 0,
      fadeIn: 0.03,
      fadeOut: 0.45,
    });
  }

  /** The extra touch each element has: forks of lightning, glints of ice, licks of flame, ripples, rays. */
  private flourish(x: number, z: number, r: number, el: Element, look: Look): void {
    switch (el) {
      case 'bolt':
      case 'arc':
        for (let k = 0; k < this.n(3 + r * 0.6, 2); k++) {
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * r * 0.9;
          const h = rnd(2.5, 5);
          this.p({ s: Math.random() < 0.5 ? 'bolt' : 'fork', x: x + Math.cos(a) * d, y: 0, z: z + Math.sin(a) * d, life: rnd(0.1, 0.2), size: h * 0.55, stretch: 1.8, color: k % 2 ? look.main : look.hot, mode: 'up', add: true, delay: rnd(0, 0.16), fadeOut: 0.6 });
        }
        break;
      case 'ice':
        for (let k = 0; k < this.n(5 + r, 3); k++) {
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * r;
          this.p({ s: 'flake', x: x + Math.cos(a) * d, y: rnd(0.4, 2.2), z: z + Math.sin(a) * d, vy: rnd(0.2, 0.9), life: rnd(0.5, 0.9), size: rnd(0.3, 0.6), color: look.hot, add: true, spin: rnd(-2, 2), fadeIn: 0.1, fadeOut: 0.5, delay: rnd(0, 0.2) });
        }
        break;
      case 'fire':
        for (let k = 0; k < this.n(6 + r * 1.5, 3); k++) {
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * r * 0.85;
          this.p({ s: 'flame', x: x + Math.cos(a) * d, y: 0.4, z: z + Math.sin(a) * d, vy: rnd(1.5, 3.5), life: rnd(0.4, 0.8), size: rnd(0.9, 1.6), size1: 0.3, color: k % 3 ? look.main : look.hot, add: true, fadeIn: 0.1, fadeOut: 0.4, delay: rnd(0.02, 0.25) });
        }
        break;
      case 'mercury':
        this.ring(x, z, r * 0.3, r * 1.05, look.hot, 0.5, 0.7, 0.08);
        this.ring(x, z, r * 0.2, r * 0.8, look.main, 0.55, 0.6, 0.2);
        break;
      case 'holy':
      case 'void':
        this.p({ s: 'flare', x, y: 1.2, z, life: 0.32, size: r * 2.4, size1: r * 3.4, color: look.hot, alpha: 0.85, add: true, fadeOut: 0.2 });
        for (let k = 0; k < this.n(4 + r * 0.5, 3); k++) {
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * r * 0.8;
          this.p({ s: 'streak', x: x + Math.cos(a) * d, y: 0, z: z + Math.sin(a) * d, life: rnd(0.3, 0.5), size: rnd(0.25, 0.45), stretch: rnd(9, 16), color: look.main, alpha: 0.7, mode: 'up', add: true, fadeIn: 0.15, fadeOut: 0.4, delay: rnd(0, 0.12) });
        }
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ attacks going off, by shape

  /** A circle erupting from the ground. */
  erupt(x: number, z: number, r: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    this.flash(x, z, r, look.hot);
    this.shock(x, z, r * 0.35, r * 1.12, tint, 0.42);
    if (r >= 2.5) this.column(x, z, r * 1.1, Math.min(9, 2.5 + r * 0.9), look.main, 0.36, 0.7);
    this.bits(x, z, r * 0.8, look, 6 + r * 4);
    if (look.dust !== null) this.dust(x, z, r * 0.7, look.dust, 2 + r * 0.8, el === 'fire' ? 0.5 : 0.32, 0.05);
    this.mark(x, z, r, look);
    this.flourish(x, z, r, el, look);
    this.onShake(Math.min(0.5, 0.1 + r * 0.035), x, z);
  }

  /** Something that fell on the circle: a hard knock, bits scattering low and wide, a big cloud. */
  fall(x: number, z: number, r: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    this.flash(x, z, r * 0.8, look.hot, 0.8, 0.2);
    this.shock(x, z, r * 0.2, r * 1.2, tint, 0.38);
    this.bits(x, z, r * 0.5, look, 8 + r * 4, 1.25);
    this.dust(x, z, r * 0.9, look.dust ?? 0xb8b8b8, 3 + r, 0.4);
    this.p({ s: 'debris', x, y: 0.5, z, vy: 3, life: 0.5, size: r * 1.4, size1: r * 2.6, color: look.deep, alpha: 0.9, g: 8, rot: rnd(0, TAU), fadeOut: 0.5 });
    this.mark(x, z, r, look);
    this.flourish(x, z, r, el, look);
    this.onShake(Math.min(0.55, 0.14 + r * 0.04), x, z);
  }

  /** The boss coming down on the circle: the floor cracks, dust rolls out all round. */
  land(x: number, z: number, r: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    this.flash(x, z, r, look.hot, 0.85, 0.22);
    this.shock(x, z, r * 0.3, r * 1.25, tint, 0.45);
    this.shock(x, z, r * 0.2, r * 1.9, 0xffffff, 0.6, 0.35, 0.05);
    const n = this.n(14 + r * 2, 8);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + rnd(-0.1, 0.1);
      this.p({ s: 'puff', x: x + Math.cos(a) * r * 0.5, y: 0.5, z: z + Math.sin(a) * r * 0.5, vx: Math.cos(a) * rnd(5, 9), vy: rnd(0.4, 1.4), vz: Math.sin(a) * rnd(5, 9), life: rnd(0.7, 1.1), size: 1.4, size1: rnd(3, 4.2), color: look.dust ?? 0xc8c0b4, alpha: 0.42, drag: 3, fadeIn: 0.08, fadeOut: 0.3 });
    }
    this.bits(x, z, r * 0.7, look, 10 + r * 3, 1.15);
    this.p({ s: 'crack', x, y: 0.07, z, life: 3.2, size: r * 2.1, color: this.split, alpha: 0.6, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.02, fadeOut: 0.5 });
    this.flourish(x, z, r, el, look);
    this.onShake(0.7, x, z);
  }

  /** A burst round the boss itself (鋼鐵): a wave running out from it to the edge of the circle. */
  body(x: number, z: number, r: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    this.flash(x, z, r * 0.7, look.hot, 0.85, 0.22);
    this.shock(x, z, r * 0.15, r * 1.05, tint, 0.34, 0.95);
    this.shock(x, z, r * 0.1, r * 1.0, look.hot, 0.42, 0.6, 0.06);
    const n = this.n(12 + r * 3, 8);
    for (let k = 0; k < n; k++) {
      const a = rnd(0, TAU);
      const v = r / rnd(0.28, 0.4);
      this.p({ s: look.bit, x: x + Math.cos(a) * r * 0.2, y: rnd(0.3, 1.4), z: z + Math.sin(a) * r * 0.2, vx: Math.cos(a) * v, vy: rnd(0, 2.5), vz: Math.sin(a) * v, life: rnd(0.3, 0.5), size: rnd(0.3, 0.6), color: look.bitColors[k % 2], add: look.bitAdd, rot: rnd(0, TAU), spin: rnd(-6, 6), g: 6, drag: 1.2, fadeOut: 0.5 });
    }
    if (look.dust !== null) this.dust(x, z, r * 0.8, look.dust, 2 + r * 0.6, 0.3, 0.1);
    this.mark(x, z, r * 0.9, look);
    this.flourish(x, z, r * 0.9, el, look);
    this.onShake(Math.min(0.6, 0.2 + r * 0.03), x, z);
  }

  /** Everything but the middle (月環): the blast closes in from the outside and stops at the safe ring. */
  donut(x: number, z: number, r0: number, reach: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    this.shock(x, z, reach, r0, tint, 0.36, 0.9);
    this.ring(x, z, r0, r0, GOOD, 0.6, 0.55);
    const n = this.n(20 + reach * 1.2, 10);
    for (let k = 0; k < n; k++) {
      const a = rnd(0, TAU);
      const d = rnd(r0 + 0.5, reach);
      this.bits(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.4, look, 1, 0.9, ((reach - d) / Math.max(1, reach - r0)) * 0.22);
    }
    if (look.dust !== null) {
      for (let k = 0; k < this.n(6, 3); k++) {
        const a = rnd(0, TAU);
        const d = rnd(r0 + 1, reach * 0.8);
        this.dust(x + Math.cos(a) * d, z + Math.sin(a) * d, 1, look.dust, 1, 0.3, 0.1);
      }
    }
    this.onShake(0.4, x, z);
  }

  /** A fan from (x, z) towards f: a front sweeping from its point to its rim. */
  fan(x: number, z: number, f: number, r: number, deg: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    const half = (deg * Math.PI) / 360;
    const reach = Math.min(r, 34);
    const sweep = 0.22;
    const n = this.n(10 + reach * half * 3.2, 8);
    for (let k = 0; k < n; k++) {
      const a = f + rnd(-half, half) * 0.96;
      const d = rnd(0.12, 1) * reach;
      const [dx, dz] = [Math.sin(a), Math.cos(a)];
      const delay = (d / reach) * sweep;
      // the front itself: streaks flying out
      if (k % 2 === 0) {
        const v = reach / sweep;
        this.p({ s: 'streak', x: x + dx * 0.5, y: rnd(0.3, 1.5), z: z + dz * 0.5, vx: dx * v, vz: dz * v, life: sweep * rnd(0.8, 1.1), size: rnd(0.16, 0.3), stretch: 9, color: k % 4 ? look.main : look.hot, alpha: 0.85, mode: 'stretch', add: true, fadeOut: 0.6 });
      }
      this.bits(x + dx * d, z + dz * d, 0.3, look, 1, 0.8, delay);
    }
    // a bright arc running out with the front
    for (let k = 0; k < 3; k++) {
      const d0 = reach * (0.1 + k * 0.12);
      this.p({ s: 'arc', x: x + Math.sin(f) * d0, y: 0.15, z: z + Math.cos(f) * d0, vx: (Math.sin(f) * reach * 0.8) / sweep / 2.2, vz: (Math.cos(f) * reach * 0.8) / sweep / 2.2, life: sweep * 2.2, size: Math.max(1.5, half * 2 * d0), size1: Math.max(2, half * 2 * reach), color: k ? tint : look.hot, alpha: 0.8, mode: 'flat', add: true, rot: along(f), fadeOut: 0.4, delay: k * 0.03 });
    }
    if (look.dust !== null) this.dust(x + Math.sin(f) * reach * 0.5, z + Math.cos(f) * reach * 0.5, reach * 0.3, look.dust, 3, 0.28, 0.12);
    this.onShake(0.3, x + Math.sin(f) * reach * 0.4, z + Math.cos(f) * reach * 0.4);
  }

  /** A strip from (x, z) along f: a beam down its length. */
  beam(x: number, z: number, f: number, len: number, w: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    const reach = Math.min(len, 60);
    const [dx, dz] = [Math.sin(f), Math.cos(f)];
    const [mx, mz] = [x + (dx * reach) / 2, z + (dz * reach) / 2];
    // its white-hot core and the glow round it
    this.p({ s: 'streak', x: mx, y: 0.14, z: mz, life: 0.3, size: w * 0.9, size1: w * 0.25, stretch: reach / (w * 0.9), color: look.hot, alpha: 0.95, mode: 'flat', add: true, rot: along(f), fadeOut: 0.25 });
    this.p({ s: 'streak', x: mx, y: 0.12, z: mz, life: 0.42, size: w * 1.9, size1: w * 1.2, stretch: reach / (w * 1.9), color: tint, alpha: 0.7, mode: 'flat', add: true, rot: along(f), fadeOut: 0.2 });
    const n = this.n(8 + reach * 0.9, 8);
    for (let k = 0; k < n; k++) {
      const d = rnd(0, reach);
      const side = rnd(-0.5, 0.5) * w;
      const px = x + dx * d + dz * side;
      const pz = z + dz * d - dx * side;
      if (k % 2) this.p({ s: 'streak', x: px, y: rnd(0.2, 1.6), z: pz, vx: dx * rnd(18, 34), vz: dz * rnd(18, 34), life: rnd(0.16, 0.3), size: rnd(0.14, 0.26), stretch: 10, color: k % 4 === 1 ? look.hot : look.main, mode: 'stretch', add: true, fadeOut: 0.5 });
      else this.bits(px, pz, 0.3, look, 1, 0.75, (d / reach) * 0.08);
    }
    if (el === 'bolt' || el === 'arc') {
      for (let k = 0; k < this.n(4, 2); k++) {
        const d = rnd(0.1, 0.9) * reach;
        this.p({ s: 'bolt', x: x + dx * d, y: 0, z: z + dz * d, life: 0.16, size: 1.8, stretch: 1.8, color: look.main, mode: 'up', add: true, delay: rnd(0, 0.12) });
      }
    }
    this.onShake(0.3, mx, mz);
  }

  /** Half of the arena (炎冰交錯): the side of the line through (x, z) that f points to. */
  half(x: number, z: number, f: number, el: Element, tint: number): void {
    const look = LOOKS[el];
    const size = this.size;
    const [dx, dz] = [Math.sin(f), Math.cos(f)];
    const sweep = 0.3;
    for (let k = 0; k < this.n(46, 18); k++) {
      const off = rnd(-1, 1) * size;
      const d = rnd(0.5, size * 1.1);
      const [px, pz] = [x + dz * off + dx * d, z - dx * off + dz * d];
      if (Math.hypot(px, pz) > size * 1.05) continue;
      this.bits(px, pz, 0.4, look, 1, 0.95, (d / size) * sweep);
      if (k % 3 === 0) this.column(px, pz, 1.6, rnd(3, 5.5), k % 2 ? tint : look.main, 0.3, 0.6, (d / size) * sweep);
    }
    // broad fronts racing away from the line, bright at their leading edge
    const wide = size * 2.6;
    for (let k = 0; k < 3; k++) {
      this.p({ s: 'beam', x: x + dx * 1.5, y: 0.13, z: z + dz * 1.5, vx: (dx * size * 1.1) / sweep, vz: (dz * size * 1.1) / sweep, life: sweep * 1.15, size: wide, stretch: (5 + k * 2) / wide, color: k === 1 ? look.hot : tint, alpha: 0.75, mode: 'flat', add: true, rot: f, fadeIn: 0.05, fadeOut: 0.35, delay: k * 0.07 });
    }
    if (look.dust !== null) {
      for (let k = 0; k < this.n(5, 3); k++) {
        const off = rnd(-0.7, 0.7) * size;
        const d = rnd(0.2, 0.8) * size;
        this.dust(x + dz * off + dx * d, z - dx * off + dz * d, 1.5, look.dust, 1, 0.3, 0.12);
      }
    }
    this.onShake(0.5, x, z);
  }

  /** The live squares of the floor (`cells` row by row from the north-west, n to a side). */
  tiles(n: number, cells: string, el: Element, tint: number): void {
    const look = LOOKS[el];
    const size = this.size;
    const cell = (size * 2) / n;
    let live = 0;
    for (let k = 0; k < cells.length; k++) if (cells[k] === '1') live++;
    const per = Math.max(1, Math.round(this.n(54, 18) / Math.max(1, live)));
    for (let k = 0; k < cells.length; k++) {
      if (cells[k] !== '1') continue;
      const cx = -size + cell * ((k % n) + 0.5);
      const cz = -size + cell * (Math.floor(k / n) + 0.5);
      for (let j = 0; j < per; j++) {
        const [px, pz] = [cx + rnd(-0.45, 0.45) * cell, cz + rnd(-0.45, 0.45) * cell];
        if (j === 0) this.p({ s: Math.random() < 0.5 ? 'bolt' : 'fork', x: px, y: 0, z: pz, life: rnd(0.12, 0.22), size: rnd(1.4, 2.4), stretch: 1.9, color: look.hot, mode: 'up', add: true, delay: rnd(0, 0.12) });
        else this.sparks(px, 0.3, pz, j % 2 ? look.main : tint, 1, 5, 0.35, 0.9);
      }
      this.p({ s: 'square', x: cx, y: 0.1, z: cz, life: 0.35, size: cell * 0.9, size1: cell * 1.05, color: look.hot, alpha: 0.8, mode: 'flat', add: true, fadeOut: 0.2 });
    }
    this.onShake(0.35, 0, 0);
  }

  /** A mechanic done wrong blowing up: red, whatever the boss is made of. */
  fail(x: number, z: number, r: number): void {
    this.flash(x, z, r, BAD, 0.9, 0.3);
    this.shock(x, z, r * 0.3, r * 1.3, BAD, 0.45);
    this.shock(x, z, r * 0.2, r * 1.6, 0xffffff, 0.55, 0.35, 0.06);
    this.column(x, z, r * 1.3, 8, BAD, 0.4, 0.8);
    this.sparks(x, 1, z, BAD, 16 + r * 3, 8 + r, 0.5);
    this.dust(x, z, r * 0.7, 0x2a1818, 3 + r * 0.6, 0.45, 0.05);
    this.p({ s: 'scorch', x, y: 0.07, z, life: 3, size: r * 2.2, color: 0x1a0c0c, alpha: 0.55, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.03, fadeOut: 0.45 });
    this.onShake(Math.min(0.6, 0.3 + r * 0.03), x, z);
  }

  /** A tower, a ring for exactly so many, a cage: done right, light rises; wrong, it blows up. */
  tower(x: number, z: number, r: number, ok: boolean): void {
    if (!ok) {
      this.fail(x, z, r * 1.6);
      return;
    }
    this.column(x, z, r * 1.8, 9, GOOD, 0.7, 0.7);
    this.ring(x, z, r * 0.4, r * 1.3, GOOD, 0.5);
    for (let k = 0; k < this.n(12, 6); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'mote', x: x + Math.cos(a) * r * rnd(0.2, 1), y: rnd(0.2, 1), z: z + Math.sin(a) * r * rnd(0.2, 1), vy: rnd(2.5, 5), life: rnd(0.6, 1), size: rnd(0.25, 0.5), color: k % 2 ? GOOD : 0xffffff, add: true, fadeOut: 0.5 });
    }
  }

  /** A stack on someone: shared by enough, a golden shell breaks into light; too few, it bursts red. */
  stack(x: number, z: number, r: number, ok: boolean): void {
    if (!ok) {
      this.fail(x, z, r);
      return;
    }
    this.flash(x, z, r * 0.8, GOLD, 0.7, 0.25);
    this.ring(x, z, r * 0.9, r * 1.25, GOLD, 0.4);
    this.p({ s: 'hex', x, y: 1.3, z, life: 0.35, size: r * 1.5, size1: r * 2.3, color: GOLD, alpha: 0.8, add: true, fadeOut: 0.2 });
    for (let k = 0; k < this.n(14, 6); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'shard', x: x + Math.cos(a) * r * 0.7, y: rnd(0.6, 2), z: z + Math.sin(a) * r * 0.7, vx: Math.cos(a) * rnd(3, 6), vy: rnd(1, 4), vz: Math.sin(a) * rnd(3, 6), life: rnd(0.4, 0.7), size: rnd(0.25, 0.45), color: k % 2 ? GOLD : 0xffffff, add: true, rot: rnd(0, TAU), spin: rnd(-8, 8), g: 7, drag: 1, fadeOut: 0.5 });
    }
    this.onShake(0.2, x, z);
  }

  /** A circle on one player (分散, 鑽擊, 炸彈): it bursts where they stand; red when it caught someone else. */
  spread(x: number, z: number, r: number, ok: boolean, tint: number, el: Element): void {
    const look = LOOKS[el];
    const color = ok ? tint : BAD;
    this.flash(x, z, r * 0.85, ok ? look.hot : BAD, 0.8, 0.24);
    this.shock(x, z, r * 0.25, r * 1.1, color, 0.38);
    this.sparks(x, 0.8, z, color, 8 + r * 2, 6 + r, 0.45);
    this.bits(x, z, r * 0.6, look, 4 + r * 2, 0.9);
    this.onShake(0.25, x, z);
  }

  /** A rift stepped into (時隙陣). */
  rift(x: number, z: number, r: number, ok: boolean): void {
    const color = ok ? 0x4ff0ff : BAD;
    this.flash(x, z, r, color, 0.7, 0.3);
    this.ring(x, z, r * 1.2, r * 0.2, color, 0.45);
    this.ring(x, z, r * 1.5, r * 0.3, 0xffffff, 0.5, 0.5, 0.08);
    this.column(x, z, r * 0.9, 6, color, 0.4, 0.6);
  }

  /** A pool forming on the floor (漩渦, a bomb's ice): a splash where it lands. */
  splash(x: number, z: number, r: number, tint: number, el: Element): void {
    const look = LOOKS[el];
    this.shock(x, z, r * 0.2, r * 1.05, tint, 0.5, 0.7);
    this.ring(x, z, r * 0.1, r * 0.8, look.hot, 0.6, 0.5, 0.1);
    for (let k = 0; k < this.n(8 + r * 1.5, 6); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      this.p({ s: 'drop', x: x + Math.cos(a) * d, y: 0.2, z: z + Math.sin(a) * d, vx: Math.cos(a) * rnd(0.5, 2), vy: rnd(3, 6.5), vz: Math.sin(a) * rnd(0.5, 2), life: rnd(0.5, 0.8), size: rnd(0.22, 0.4), color: k % 2 ? look.main : tint, g: 14, fadeOut: 0.6 });
    }
  }

  /** A knockback: a gust racing out from the boss. */
  push(x: number, z: number, dist: number): void {
    this.shock(x, z, 1, dist * 1.6, 0xffffff, 0.45, 0.6);
    this.shock(x, z, 0.5, dist * 1.1, 0xdff4ff, 0.5, 0.4, 0.08);
    for (let k = 0; k < this.n(26, 12); k++) {
      const a = rnd(0, TAU);
      const v = rnd(18, 30);
      this.p({ s: 'streak', x: x + Math.cos(a) * 2, y: rnd(0.3, 2), z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vz: Math.sin(a) * v, life: rnd(0.3, 0.5), size: rnd(0.12, 0.22), stretch: 12, color: 0xffffff, alpha: 0.6, mode: 'stretch', add: true, drag: 1.5, fadeOut: 0.4 });
    }
    this.onShake(0.35, x, z);
  }

  /** A line of sight attack: light floods out from the caster. */
  sight(x: number, z: number, el: Element): void {
    const look = LOOKS[el];
    const size = this.size;
    this.shock(x, z, 1, size * 2.2, look.hot, 0.5, 0.9);
    this.shock(x, z, 0.5, size * 2, look.main, 0.6, 0.6, 0.08);
    this.p({ s: 'flare', x, y: 3, z, life: 0.5, size: 10, size1: 26, color: look.hot, add: true, fadeOut: 0.2 });
    this.onFlash(look.main, 0.5);
    this.onShake(0.6, x, z);
  }

  /** A `strike` event: the right recipe for its shape, its colour and what it was. */
  strike(e: Strike, el: Element): void {
    const s = e.s;
    const n = (k: number) => Number(s[k]);
    const tint = TELE_HEX[e.c] ?? TELE_HEX.o!;
    // the twins' own colours say which of them it is
    const of: Element = e.c === 'e' ? 'fire' : e.c === 'i' ? 'ice' : el;
    switch (s[0]) {
      case 'c': {
        const [x, z, r] = [n(1), n(2), n(3)];
        if (e.c === 'y') this.stack(x, z, r, e.ok !== 0);
        else if (e.c === 'c') this.rift(x, z, r, e.ok !== 0);
        else if (e.v === 'P') this.splash(x, z, r, tint, of);
        else if (e.c === 'p' || e.c === 'r') this.spread(x, z, r, e.ok !== 0, tint, of);
        else if (e.v === 'L') this.land(x, z, r, of, tint);
        else if (e.v === 'F') this.fall(x, z, r, of, tint);
        else if (e.v === 'B') this.body(x, z, r, of, tint);
        else this.erupt(x, z, r, of, tint);
        break;
      }
      case 'd':
        this.donut(n(1), n(2), n(3), Math.min(n(4), 30), of, tint);
        break;
      case 'f':
        this.fan(n(1), n(2), n(3), n(4), n(5), of, tint);
        break;
      case 'l':
        this.beam(n(1), n(2), n(3), n(4), n(5), of, tint);
        break;
      case 'h':
        this.half(n(1), n(2), n(3), of, tint);
        break;
      case 'g':
        this.tiles(n(1), String(s[2]), of, tint);
        break;
      case 'T':
        this.tower(n(1), n(2), n(3), e.ok !== 0);
        break;
      case 'k':
        this.push(n(1), n(2), n(3));
        break;
      case 's':
        this.sight(n(1), n(2), of);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ other boss moves

  /** A raid-wide: waves racing out from the boss over the whole floor, and the screen flashes. */
  raidwide(x: number, z: number, el: Element): void {
    const look = LOOKS[el];
    const size = this.size;
    this.flash(x, z, 6, look.hot, 0.9, 0.35);
    this.shock(x, z, 1.5, size * 1.7, look.main, 0.7, 0.9);
    this.shock(x, z, 1, size * 1.5, look.hot, 0.8, 0.55, 0.1);
    this.shock(x, z, 0.5, size * 1.3, look.deep, 0.9, 0.5, 0.2);
    this.column(x, z, 5, 14, look.main, 0.5, 0.6);
    for (let k = 0; k < this.n(40, 16); k++) {
      const a = rnd(0, TAU);
      const v = rnd(14, 30);
      this.p({ s: look.bit, x: x + Math.cos(a) * 2, y: rnd(0.4, 2.4), z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vy: rnd(0, 3), vz: Math.sin(a) * v, life: rnd(0.5, 0.9), size: rnd(0.3, 0.6), color: look.bitColors[k % 2], add: look.bitAdd, rot: rnd(0, TAU), spin: rnd(-5, 5), g: 5, drag: 1.3, fadeOut: 0.5 });
    }
    this.flourish(x, z, 6, el, look);
    this.onFlash(look.main, 0.32);
    this.onShake(0.75, x, z);
  }

  /** A tank buster landing on someone. */
  buster(x: number, z: number, el: Element): void {
    const look = LOOKS[el];
    this.column(x, z, 3.4, 11, BAD, 0.4, 0.9);
    this.flash(x, z, 3, look.hot, 0.95, 0.24);
    this.shock(x, z, 0.5, 4.6, BAD, 0.42, 0.95);
    this.shock(x, z, 0.3, 6, 0xffffff, 0.5, 0.4, 0.05);
    this.sparks(x, 1.2, z, look.hot, 20, 11, 0.5);
    this.bits(x, z, 1, look, 8, 1);
    this.p({ s: 'crack', x, y: 0.07, z, life: 2.5, size: 5, color: this.split, alpha: 0.55, mode: 'flat', rot: rnd(0, TAU), fadeOut: 0.5 });
    this.onShake(0.55, x, z);
  }

  /** An ordinary blow: a slash across whoever it hits. */
  claw(x: number, y: number, z: number, el: Element): void {
    const look = LOOKS[el];
    this.p({ s: 'arc', x, y, z, life: 0.2, size: 1.6, size1: 2.6, color: look.main, alpha: 0.95, add: true, rot: rnd(-0.9, 0.9), fadeOut: 0.3 });
    this.sparks(x, y, z, look.hot, 5, 5, 0.3);
  }

  /** A boss attack hit this player: a knock of the boss's element where they stand; `big` for a heavy one. */
  hit(x: number, y: number, z: number, el: Element, big: boolean): void {
    const look = LOOKS[el];
    this.p({ s: 'spark', x, y, z, life: 0.24, size: big ? 2.8 : 1.9, size1: big ? 4.2 : 2.8, color: look.hot, alpha: 0.95, add: true, rot: rnd(0, TAU), fadeOut: 0.2 });
    this.sparks(x, y, z, look.main, big ? 12 : 7, big ? 8 : 5.5, 0.38);
    if (big) this.p({ s: 'ring', x, y, z, life: 0.3, size: 1, size1: 4, color: look.main, alpha: 0.8, add: true, fadeOut: 0.3 });
  }

  /** An enemy appearing: a puff where it rises. */
  appear(x: number, z: number, r: number, color: number): void {
    this.ring(x, z, r * 0.3, r * 1.4, color, 0.45, 0.7);
    this.dust(x, z, r * 0.8, color, 4, 0.35);
    this.sparks(x, 0.6, z, color, 8, 5, 0.4);
  }

  /** Light rising where something good happens (a raise, a key earned). */
  rise(x: number, z: number, color: number, r = 1): void {
    this.column(x, z, r * 2.2, 10, color, 1.1, 0.7);
    this.ring(x, z, r * 0.3, r * 2, color, 0.6, 0.7);
    for (let k = 0; k < this.n(16, 8); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'mote', x: x + Math.cos(a) * r * rnd(0.2, 1.1), y: rnd(0, 1.5), z: z + Math.sin(a) * r * rnd(0.2, 1.1), vy: rnd(2, 5), life: rnd(0.7, 1.3), size: rnd(0.25, 0.5), color: k % 2 ? color : 0xffffff, add: true, fadeIn: 0.1, fadeOut: 0.5, delay: rnd(0, 0.3) });
    }
  }

  // ------------------------------------------------------------------ things that last

  /**
   * What a pool on the floor gives off, called every frame with the time since the last one: `kind` c a
   * circle [x, z, r], l a strip [x, z, f, len, w]. Purple pools bubble, red ones burn.
   */
  seethe(kind: 'c' | 'l', v: readonly number[], color: string, el: Element, dt: number): void {
    const look = LOOKS[el];
    const tint = TELE_HEX[color] ?? TELE_HEX.p!;
    const area = kind === 'c' ? Math.PI * v[2]! * v[2]! : v[3]! * v[4]!;
    // about one particle a second for every 9 m², spread over the frames
    let n = (area / 9) * dt * this.particles.density * (kind === 'l' ? 3 : 1);
    while (n > 0) {
      if (n < 1 && Math.random() > n) break;
      n--;
      let x: number;
      let z: number;
      if (kind === 'c') {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * v[2]!;
        [x, z] = [v[0]! + Math.cos(a) * d, v[1]! + Math.sin(a) * d];
      } else {
        const d = rnd(0, v[3]!);
        const side = rnd(-0.5, 0.5) * v[4]!;
        [x, z] = [v[0]! + Math.sin(v[2]!) * d + Math.cos(v[2]!) * side, v[1]! + Math.cos(v[2]!) * d - Math.sin(v[2]!) * side];
      }
      if (kind === 'l' || color === 'r') {
        // burning: light streaming up
        this.p({ s: Math.random() < 0.5 ? 'streak' : look.bit, x, y: 0.1, z, vy: rnd(3, 7), life: rnd(0.4, 0.8), size: rnd(0.25, 0.5), stretch: 4, color: Math.random() < 0.5 ? tint : look.hot, alpha: 0.8, mode: Math.random() < 0.5 ? 'up' : 'bill', add: true, fadeIn: 0.1, fadeOut: 0.4 });
      } else if (el === 'ice') {
        this.p({ s: 'flake', x, y: 0.3, z, vy: rnd(0.4, 1.2), life: rnd(0.8, 1.4), size: rnd(0.25, 0.5), color: look.hot, alpha: 0.9, add: true, spin: rnd(-2, 2), fadeIn: 0.2, fadeOut: 0.5 });
      } else {
        // bubbling: a ring spreading on the surface, now and then a drop jumping
        this.p({ s: 'ring', x, y: 0.09, z, life: rnd(0.7, 1.1), size: 0.3, size1: rnd(1.6, 2.6), color: look.hot, alpha: 0.55, mode: 'flat', add: true, fadeOut: 0.3 });
        if (Math.random() < 0.4) this.p({ s: 'drop', x, y: 0.1, z, vy: rnd(2.5, 4.5), life: rnd(0.45, 0.7), size: rnd(0.18, 0.3), color: tint, g: 13, fadeOut: 0.6 });
      }
    }
  }
}
