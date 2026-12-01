import type { Fx, JobId, Role, SkillInfo } from '../../shared/jobs';
import type { Sprite } from './atlas';
import type { Puff } from './particles';
import type { Vfx } from './vfx';

/** A point in the air: y is the height of what is there (a player's chest, the middle of an enemy). */
export interface At {
  x: number;
  y: number;
  z: number;
}

/** What the damage events said of a skill's hit; filled in after the skill was used, read when the hit is drawn. */
export interface Blow {
  crit: boolean;
  direct: boolean;
  /** a positional: 1 made, 0 missed */
  pos?: 0 | 1;
}

/** A skill going off, as the effects need it. */
export interface Use {
  job: JobId;
  skill: SkillInfo;
  /** the step of a combo (0–2) */
  step: number;
  /** what the simulation carries out for it (the combo step's, or the skill's) */
  fxs: readonly Fx[];
  /** the caster's feet as the skill goes off, and the way they face */
  x: number;
  z: number;
  f: number;
  /** where the caster is drawn now (they dash, leap and blink): null when not on screen */
  me: () => At | null;
  /** where the target is drawn now (null: no target, or gone) */
  to: (() => At | null) | null;
  /** how far the target's body reaches from its middle (an enemy's ring; 0 for a player) */
  reach: number;
  /** the living party, me included (party heals, shields and buffs) */
  party: readonly { x: number; z: number }[];
  /** how much of it to draw: 1 mine, less for someone else's (see `Others`) */
  amount: number;
  /** I am the caster: my heavy hits shake the camera */
  mine: boolean;
  /** 靈光彈 while 炎靈召喚 lasts: 炎靈之擊 */
  empowered?: boolean;
  /** set by use(): what the damage events add */
  blow?: Blow;
}

/** What a job's effects are made of. */
interface Theme {
  /** the brightest light, the main colour, the deep one */
  hot: number;
  main: number;
  deep: number;
  /** what flies off its hits */
  bit: Sprite;
}

const THEMES: Readonly<Record<JobId, Theme>> = {
  guardian: { hot: 0xffffff, main: 0x9cc3ff, deep: 0x3d6fd8, bit: 'plus' },
  berserker: { hot: 0xffd9b8, main: 0xff5a4a, deep: 0x8a1820, bit: 'drop' },
  priest: { hot: 0xffffff, main: 0xffe08a, deep: 0xffb03b, bit: 'mote' },
  warden: { hot: 0xf0e8ff, main: 0xb9a4ff, deep: 0x5a4ad8, bit: 'spark' },
  brawler: { hot: 0xfff2d6, main: 0xffb05a, deep: 0xe06a1a, bit: 'streak' },
  lancer: { hot: 0xe8ffff, main: 0x7fe6e6, deep: 0x1f9a9a, bit: 'shard' },
  ranger: { hot: 0xf4ffd8, main: 0xb8ee7a, deep: 0x3f8f3a, bit: 'feather' },
  sorcerer: { hot: 0xfff4b8, main: 0xff7a2c, deep: 0xc22a0c, bit: 'flame' },
  summoner: { hot: 0xe8fff4, main: 0x6ff0c0, deep: 0x1f9d74, bit: 'mote' },
};

/**
 * Players' areas on the ground are blue (v0.5.3: orange, yellow, purple and red on the floor are the boss's);
 * a job's own colours stay above the floor. Heals and party buffs may ring the floor in pale green or white.
 */
const AREA = 0x4b8dff;
const AREA_HOT = 0xbcd6ff;
const HEAL = 0x7dff9a;
const PALE = 0xdfeaff;
const GOLD = 0xffe9a8;
const WHITE = 0xffffff;
const RED = 0xff3b3b;
const CURSE = 0xb06bff;
const STEEL = 0xd0d8e4;
const LEY = 0xff5ad2;
const SANCTUARY = 0x8affc0;

/** how big a sprite must be drawn for its ring to have a radius of 1 */
const RING = 2.67;
const RUNE = 2.37;
const WAVE = 2.48;
const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** the rotation that makes a flat sprite's top point along the facing f */
const along = (f: number) => f + Math.PI;

/** What a projectile looks like. */
interface Shot {
  /** its head: a sprite, how big, its colour (and a bright core) */
  head: Sprite;
  size: number;
  color: number;
  core?: number;
  /** the head is drawn out along its way (an arrow) */
  stretch?: number;
  /** the head spins (a thrown axe, a star) */
  spin?: number;
  /** what it leaves behind: sprite, colour, size, how many a metre */
  trail: Sprite;
  trailColor: number;
  trailSize: number;
  per?: number;
  /** the trail is paint (smoke), not light */
  paint?: boolean;
  /** seconds in the air for 10 m, and how high it arcs */
  time?: number;
  lob?: number;
}

interface Flight {
  amt: number;
  shot: Shot;
  from: At;
  to: () => At | null;
  /** where it was going when the target was last seen */
  end: At;
  /** where its head was a frame ago */
  px: number;
  py: number;
  pz: number;
  t: number;
  dur: number;
  owed: number;
  done: (at: At) => void;
}

/** Someone leaving a trail for a while (a dash, a leap, a blink). */
interface Wake {
  amt: number;
  me: () => At | null;
  color: number;
  sprite: Sprite;
  left: number;
  px: number;
  pz: number;
  first: boolean;
}

/**
 * The players' skills (v0.9.1): every skill of the nine jobs has its own effect, in its job's colours and
 * made of what the job is about (shields and blades of light, blood and cracks, sunlight and feathers,
 * stars, wind, lance points, arrows, fire, spirits). Each has up to four parts: the cast (light gathering
 * at the hands over a turning rune), the release (a weapon's arc, a projectile with its trail), the hit
 * (bigger for a critical or direct hit, a flash for a positional made) and what stays (the mark of an area,
 * a shield closing, a buff rising). Everything is particles of the effect engine (particles.ts), so a
 * skill costs no draw call and builds no shader.
 *
 * Nothing here may look like a boss attack: areas on the floor are blue, thin and gone in a third of a
 * second; the job's colours stay in the air.
 */
export class SkillFx {
  /** my own heavy hits shake the camera: how much (0–1) and where */
  onShake: (amount: number, x: number, z: number) => void = () => {};
  /** the whole screen flashes (a Limit Break) */
  onFlash: (color: number, amount: number) => void = () => {};
  /** how much of the effect being drawn shows (set by whatever starts one) */
  private amt = 1;
  private time = 0;
  private readonly flights: Flight[] = [];
  private readonly wakes: Wake[] = [];
  private timers: { at: number; amt: number; run: () => void }[] = [];
  /** who is casting: particles owed, when the rune under them was last drawn, when they were last seen casting */
  private readonly casts = new Map<string, { owed: number; rune: number; seen: number }>();
  private zoneOwed = 0;
  private readonly recipes: Readonly<Record<string, (u: Use) => void>>;

  constructor(private readonly vfx: Vfx) {
    this.recipes = this.build();
  }

  // ------------------------------------------------------------------ the basics

  private p(o: Puff): void {
    this.vfx.emit(o);
  }

  /** How many of `count` particles to draw: fewer on a lower picture quality and for someone else's skill. */
  private n(count: number, min = 1): number {
    return Math.max(min, Math.round(count * this.vfx.particles.density * this.amt));
  }

  /** Everything is drawn (my own skill, or other players' at "all"): the trimmings too. */
  private get whole(): boolean {
    return this.amt >= 1;
  }

  /** Runs `run` in `delay` seconds, drawing as much as now. */
  private later(delay: number, run: () => void): void {
    this.timers.push({ at: this.time + delay, amt: this.amt, run });
  }

  /** A soft flash of light in the air. */
  private glint(x: number, y: number, z: number, size: number, color: number, life = 0.2, alpha = 0.85, delay = 0): void {
    this.p({ s: 'glow', x, y, z, life, size, size1: size * 1.5, color, alpha, add: true, fadeOut: 0.15, delay });
  }

  /** Sparks flying out from a point, drawn out along their way. */
  private sparks(x: number, y: number, z: number, color: number, count: number, speed = 6, life = 0.35, up = 0.5, delay = 0): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const v = rnd(0.45, 1) * speed;
      this.p({ s: 'streak', x, y, z, vx: Math.cos(a) * v, vy: rnd(-0.2, 1) * up * speed, vz: Math.sin(a) * v, life: rnd(0.6, 1.2) * life, size: rnd(0.09, 0.16), size1: 0.03, stretch: 5, color, mode: 'stretch', add: true, g: 9, drag: 2.2, fadeOut: 0.4, delay });
    }
  }

  /** Bits of something thrown out from a point and falling. */
  private bits(x: number, y: number, z: number, s: Sprite, color: number, alt: number, count: number, o: { speed?: number; up?: number; g?: number; life?: number; size?: number; paint?: boolean; spread?: number; delay?: number; shrink?: boolean } = {}): void {
    const speed = o.speed ?? 3.5;
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const v = rnd(0.35, 1) * speed;
      const d = rnd(0, o.spread ?? 0.2);
      const size = rnd(0.7, 1.25) * (o.size ?? 0.3);
      this.p({ s, x: x + Math.cos(a) * d, y: y + rnd(-0.15, 0.15), z: z + Math.sin(a) * d, vx: Math.cos(a) * v, vy: rnd(0.3, 1) * (o.up ?? speed), vz: Math.sin(a) * v, life: rnd(0.7, 1.2) * (o.life ?? 0.55), size, size1: o.shrink ? size * 0.2 : size, color: k % 2 ? color : alt, add: !o.paint, rot: rnd(0, TAU), spin: rnd(-6, 6), g: o.g ?? 9, drag: 1.2, fadeOut: 0.5, delay: o.delay });
    }
  }

  /** A ring of light in the air, facing the camera, opening from r0 to r1. */
  private pop(x: number, y: number, z: number, r0: number, r1: number, color: number, life = 0.28, alpha = 0.9, delay = 0): void {
    this.p({ s: 'ring', x, y, z, life, size: r0 * RING, size1: r1 * RING, color, alpha, add: true, fadeOut: 0.3, delay });
  }

  /** A thin ring on the floor from r0 to r1. */
  private ground(x: number, z: number, r0: number, r1: number, color: number, life = 0.4, alpha = 0.8, delay = 0): void {
    this.p({ s: 'ring', x, y: 0.09, z, life, size: r0 * RING, size1: r1 * RING, color, alpha, mode: 'flat', add: true, fadeOut: 0.3, delay });
  }

  /** A weapon's arc in the air at (x, y, z), turned by `rot` (0: a level cut, a quarter turn: straight down). */
  private arc(x: number, y: number, z: number, size: number, color: number, rot: number, life = 0.2, delay = 0, alpha = 0.95): void {
    // the crescent sits in the top of its square: drawn bigger than asked, and moved so that it crosses (x, y, z)
    const s = size * 1.5;
    this.p({ s: 'arc', x: x + Math.sin(rot) * s * 0.3, y: y - Math.cos(rot) * s * 0.3, z, life, size: s * 0.8, size1: s * 1.2, color, alpha, add: true, rot, fadeOut: 0.3, delay });
  }

  /** A level arc turning round (x, z) at height y: a spinning cut, a kick, wind. */
  private whirl(x: number, y: number, z: number, r: number, color: number, count = 3, life = 0.34, turns = 1, delay = 0): void {
    const from = rnd(0, TAU);
    // a wide one is a broad band of light: fainter, so that it does not hide what is under it, and pale
    // blue whatever the job (seen from above a wide band of red or purple reads as an area on the floor)
    const alpha = Math.max(0.3, Math.min(0.85, 1.5 / r));
    if (r > 2.6) color = AREA_HOT;
    for (let k = 0; k < count; k++) {
      this.p({ s: 'arc', x, y, z, life, size: r * 2.1, size1: r * 2.5, color, alpha, mode: 'flat', add: true, rot: from + (k * TAU) / count, spin: (turns * TAU) / life, fadeIn: 0.1, fadeOut: 0.45, delay: delay + k * 0.02 });
    }
  }

  /** Arrowheads rising round someone (a buff takes hold) or sinking (a weakening). */
  private arrows(x: number, y: number, z: number, color: number, up: boolean, count = 4, r = 0.55, delay = 0): void {
    const from = rnd(0, TAU);
    for (let k = 0; k < this.n(count, 2); k++) {
      const a = from + (k * TAU) / count;
      this.p({ s: 'chevron', x: x + Math.cos(a) * r, y: y + (up ? rnd(-0.5, 0.2) : rnd(0.5, 1)), z: z + Math.sin(a) * r, vy: up ? rnd(1.4, 2.1) : -rnd(1.2, 1.8), life: rnd(0.5, 0.75), size: rnd(0.3, 0.4), color, add: true, rot: up ? 0 : Math.PI, fadeIn: 0.15, fadeOut: 0.55, delay: delay + k * 0.04 });
    }
  }

  /** A buff taking hold of someone standing at (x, z): arrowheads up, a thin pale ring at the feet, bits of what it is. */
  private lift(x: number, z: number, color: number, s: Sprite | null = null, count = 4): void {
    this.arrows(x, 1, z, color, true, count);
    this.ground(x, z, 0.4, 1.05, PALE, 0.4, 0.6);
    if (s && this.whole) {
      for (let k = 0; k < this.n(5, 2); k++) {
        const a = rnd(0, TAU);
        this.p({ s, x: x + Math.cos(a) * rnd(0.3, 0.8), y: rnd(0.2, 1), z: z + Math.sin(a) * rnd(0.3, 0.8), vy: rnd(1.2, 2.4), life: rnd(0.5, 0.9), size: rnd(0.22, 0.36), color: k % 2 ? color : WHITE, add: true, rot: rnd(0, TAU), spin: rnd(-2, 2), fadeIn: 0.15, fadeOut: 0.5, delay: rnd(0, 0.15) });
      }
    }
  }

  /** A shield closing round someone: a hexagon of light swelling and gone. */
  private shell(x: number, z: number, color: number, size = 1, delay = 0): void {
    this.p({ s: 'hex', x, y: 1.1, z, life: 0.42, size: 1.2 * size, size1: 2.25 * size, color, alpha: 0.95, add: true, fadeIn: 0.1, fadeOut: 0.35, delay });
    this.p({ s: 'hex', x, y: 1.1, z, life: 0.5, size: 0.8 * size, size1: 1.8 * size, color: WHITE, alpha: 0.5, add: true, fadeIn: 0.1, fadeOut: 0.3, delay: delay + 0.06 });
    this.pop(x, 1.1, z, 0.5 * size, 1.25 * size, color, 0.35, 0.6, delay);
    if (this.whole) this.sparks(x, 1.1, z, color, 6, 3.5, 0.4, 0.8, delay);
  }

  /** Healing light on someone: `power` 1 an ordinary heal. */
  mend(x: number, z: number, power: number, crit: boolean, color = HEAL): void {
    const s = Math.min(1.8, power);
    this.glint(x, 1.1, z, 1.3 * s, color, 0.4, 0.5);
    // on the floor only green or pale light: another colour there could pass for one of the boss's
    this.ground(x, z, 0.4, 0.95 + 0.25 * s, color === HEAL ? HEAL : PALE, 0.45, 0.7);
    for (let k = 0; k < this.n(2 + 2 * s, 2); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'plus', x: x + Math.cos(a) * rnd(0.2, 0.6), y: rnd(0.5, 1.3), z: z + Math.sin(a) * rnd(0.2, 0.6), vy: rnd(0.9, 1.6), life: rnd(0.6, 0.9), size: rnd(0.2, 0.3) * (0.8 + 0.2 * s), color: k % 2 ? color : WHITE, add: true, fadeIn: 0.15, fadeOut: 0.5, delay: rnd(0, 0.12) });
    }
    // light sprinkling down on them
    for (let k = 0; k < this.n(5 * s, 2); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'mote', x: x + Math.cos(a) * rnd(0.1, 0.7), y: rnd(2.5, 3.2), z: z + Math.sin(a) * rnd(0.1, 0.7), vy: -rnd(2.2, 3.2), life: rnd(0.55, 0.8), size: rnd(0.2, 0.32), color, add: true, fadeIn: 0.2, fadeOut: 0.6, delay: rnd(0, 0.15) });
    }
    if (crit) {
      this.p({ s: 'spark', x, y: 1.7, z, life: 0.35, size: 1.1, size1: 1.9, color: WHITE, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.3 });
      this.pop(x, 1.2, z, 0.4, 1.3, color, 0.35, 0.7);
    }
  }

  /** Light running from one point to another: a heal or a guard given, a soul called back. */
  private link(a: At, b: At, color: number, count = 8, time = 0.24): void {
    const [vx, vy, vz] = [(b.x - a.x) / time, (b.y - a.y) / time, (b.z - a.z) / time];
    for (let k = 0; k < this.n(count, 3); k++) {
      this.p({ s: k % 3 ? 'mote' : 'glow', x: a.x + rnd(-0.12, 0.12), y: a.y + rnd(-0.12, 0.12), z: a.z + rnd(-0.12, 0.12), vx, vy, vz, life: time, size: rnd(0.22, 0.4), color: k % 2 ? color : WHITE, add: true, fadeIn: 0.1, fadeOut: 0.75, delay: k * 0.022 });
    }
    this.p({ s: 'streak', x: a.x, y: a.y, z: a.z, vx, vy, vz, life: time, size: 0.16, stretch: 14, color, alpha: 0.8, mode: 'stretch', add: true, fadeOut: 0.7 });
  }

  /** Streaks along a dash from (x0, z0) to (x1, z1), and the dust of setting off. */
  private rush(x0: number, z0: number, x1: number, z1: number, color: number): void {
    const d = Math.hypot(x1 - x0, z1 - z0) || 1;
    const [ux, uz] = [(x1 - x0) / d, (z1 - z0) / d];
    for (let k = 0; k < this.n(9, 4); k++) {
      const t = rnd(0, 0.85) * d;
      const side = rnd(-0.4, 0.4);
      this.p({ s: 'streak', x: x0 + ux * t - uz * side, y: rnd(0.4, 1.6), z: z0 + uz * t + ux * side, vx: ux * 7, vz: uz * 7, life: rnd(0.2, 0.32), size: rnd(0.12, 0.2), stretch: 10, color: k % 3 ? color : WHITE, alpha: 0.8, mode: 'stretch', add: true, fadeOut: 0.4, delay: (t / d) * 0.12 });
    }
    this.dust(x0, z0, 3);
  }

  /** A puff or two of dust at someone's feet. */
  private dust(x: number, z: number, count: number, color = 0xcfc6b8): void {
    if (!this.whole) return;
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'puff', x: x + Math.cos(a) * 0.3, y: 0.25, z: z + Math.sin(a) * 0.3, vx: Math.cos(a) * rnd(0.6, 1.6), vy: rnd(0.2, 0.7), vz: Math.sin(a) * rnd(0.6, 1.6), life: rnd(0.45, 0.7), size: 0.5, size1: rnd(1.1, 1.6), color, alpha: 0.3, drag: 2, rot: rnd(0, TAU), fadeIn: 0.1, fadeOut: 0.3 });
    }
  }

  // ------------------------------------------------------------------ players' areas on the floor (blue)

  /** A circle: a thin edge racing out to its rim over a faint fill. */
  private areaCircle(x: number, z: number, r: number, delay = 0): void {
    this.p({ s: 'ring', x, y: 0.08, z, life: 0.36, size: r * 0.5 * RING, size1: r * RING, color: AREA, alpha: 0.95, mode: 'flat', fadeOut: 0.45, delay });
    this.p({ s: 'ring', x, y: 0.085, z, life: 0.5, size: r * RING, size1: r * RING, color: AREA_HOT, alpha: 0.7, mode: 'flat', add: true, fadeIn: 0.3, fadeOut: 0.5, delay });
    this.p({ s: 'glow', x, y: 0.07, z, life: 0.34, size: r * 2.3, size1: r * 2.5, color: AREA, alpha: 0.2, mode: 'flat', fadeOut: 0.2, delay });
  }

  /** A fan from (x, z) towards f: its two edges and fronts sweeping out to its rim. */
  private areaFan(x: number, z: number, f: number, r: number, deg: number, delay = 0): void {
    const half = (deg * Math.PI) / 360;
    for (const side of [-1, 1]) {
      const a = f + side * half;
      this.p({ s: 'streak', x: x + (Math.sin(a) * r) / 2, y: 0.08, z: z + (Math.cos(a) * r) / 2, life: 0.36, size: 0.9, stretch: r / 0.9, color: AREA, alpha: 0.9, mode: 'flat', rot: along(a), fadeOut: 0.4, delay });
    }
    for (let k = 0; k < 3; k++) {
      const d = r * (0.42 + k * 0.27);
      this.p({ s: 'arc', x: x + Math.sin(f) * d * 0.55, y: 0.08, z: z + Math.cos(f) * d * 0.55, life: 0.3, size: d * 1.7 * Math.sin(Math.min(half, 1.3)), size1: d * 2.1 * Math.sin(Math.min(half, 1.3)), color: k === 2 ? AREA_HOT : AREA, alpha: 0.8, mode: 'flat', add: k === 2, rot: along(f), fadeOut: 0.35, delay: delay + k * 0.05 });
    }
  }

  /** A strip from (x, z) along f. */
  private areaLine(x: number, z: number, f: number, len: number, w: number, delay = 0): void {
    const [dx, dz] = [Math.sin(f), Math.cos(f)];
    for (const side of [-1, 1]) {
      this.p({ s: 'streak', x: x + (dx * len) / 2 + (dz * side * w) / 2, y: 0.08, z: z + (dz * len) / 2 - (dx * side * w) / 2, life: 0.36, size: 0.7, stretch: len / 0.7, color: AREA, alpha: 0.9, mode: 'flat', rot: along(f), fadeOut: 0.4, delay });
    }
    this.p({ s: 'beam', x: x + (dx * len) / 2, y: 0.07, z: z + (dz * len) / 2, life: 0.32, size: w, stretch: len / w, color: AREA, alpha: 0.28, mode: 'flat', rot: along(f), fadeOut: 0.25, delay });
  }

  // ------------------------------------------------------------------ hits

  /** Where a hit lands: on the target's edge where it faces the caster (not inside its body), at a height an arm can reach. */
  private hitAt(u: Use, high = 1.5): At | null {
    const t = u.to?.();
    if (!t) return null;
    const [dx, dz] = [u.x - t.x, u.z - t.z];
    const d = Math.hypot(dx, dz) || 1;
    const back = Math.min(d * 0.7, u.reach);
    return { x: t.x + (dx / d) * back, y: Math.min(t.y, high), z: t.z + (dz / d) * back };
  }

  /** The caster's hands: a little ahead of them. */
  private hand(u: Use, y = 1.25, out = 0.45): At {
    return { x: u.x + Math.sin(u.f) * out, y, z: u.z + Math.cos(u.f) * out };
  }

  /**
   * A hit landing: a flash, sparks and bits of the job. A critical hit is bigger with a star, a direct hit
   * rings twice, a positional made flares gold. `power` 1 is a weapon skill; 2 a heavy one.
   */
  private hit(u: Use, at: At, th: Theme, power = 1): void {
    const b = u.blow;
    const s = Math.min(2.4, power) * (b?.crit ? 1.35 : 1);
    this.glint(at.x, at.y, at.z, 1.5 * s, th.hot, 0.16, 0.9);
    this.sparks(at.x, at.y, at.z, th.main, 8 * s, 5.5 + s, 0.36);
    if (this.whole) this.bits(at.x, at.y, at.z, th.bit, th.main, th.hot, 4 * s, { size: 0.34, speed: 3.2, shrink: th.bit === 'flame' });
    this.pop(at.x, at.y, at.z, 0.15, 0.55 * s, th.main, 0.22, s >= 1.5 ? 0.85 : 0.55);
    if (b?.crit) {
      this.p({ s: 'spark', x: at.x, y: at.y, z: at.z, life: 0.26, size: 1.5 * s, size1: 2.3 * s, color: WHITE, alpha: 0.95, add: true, rot: rnd(0, TAU), fadeOut: 0.25 });
      this.sparks(at.x, at.y, at.z, WHITE, 6, 8, 0.35);
    }
    if (b?.direct) this.pop(at.x, at.y, at.z, 0.3, 1.1 * s, WHITE, 0.3, 0.7, 0.04);
    if (b?.pos === 1) {
      this.p({ s: 'flare', x: at.x, y: at.y, z: at.z, life: 0.3, size: 2.2, size1: 3.2, color: GOLD, alpha: 0.9, add: true, fadeOut: 0.3 });
      this.pop(at.x, at.y, at.z, 0.2, 0.9, GOLD, 0.25, 0.8);
    }
  }

  /** The hit of a melee skill, drawn a moment after the swing (and after the damage events said how it went). */
  private blow(u: Use, th: Theme, power: number, delay = 0.05): void {
    this.later(delay, () => {
      const at = this.hitAt(u);
      if (at) this.hit(u, at, th, power);
    });
  }

  /** A blade's cut across the target: `rot` its slant. */
  private slash(at: At, th: Theme, size: number, rot: number, delay = 0): void {
    this.arc(at.x, at.y, at.z, size, th.main, rot, 0.2, delay);
    if (this.whole) this.arc(at.x, at.y, at.z, size * 0.75, th.hot, rot, 0.14, delay + 0.02, 0.8);
  }

  /** A lance's thrust from the caster's hands into the target. */
  private thrust(u: Use, at: At, th: Theme, y = 1.2, delay = 0): void {
    const from = this.hand(u, y, 0.3);
    const [dx, dy, dz] = [at.x - from.x, at.y - from.y, at.z - from.z];
    const d = Math.hypot(dx, dy, dz) || 1;
    const time = 0.1;
    const len = Math.min(3.2, d + 1);
    this.p({ s: 'streak', x: from.x, y: from.y, z: from.z, vx: dx / time, vy: dy / time, vz: dz / time, life: time * 1.6, size: 0.24, stretch: len / 0.24, color: th.main, mode: 'stretch', add: true, fadeOut: 0.5, delay });
    this.p({ s: 'streak', x: from.x, y: from.y, z: from.z, vx: dx / time, vy: dy / time, vz: dz / time, life: time * 1.3, size: 0.1, stretch: len / 0.1, color: th.hot, mode: 'stretch', add: true, fadeOut: 0.5, delay });
  }

  /** A fist landing: a star, a ring, a breath of wind. */
  private jab(at: At, th: Theme, size = 1, delay = 0): void {
    this.p({ s: 'spark', x: at.x, y: at.y, z: at.z, life: 0.16, size: 0.9 * size, size1: 1.5 * size, color: th.hot, alpha: 0.95, add: true, rot: rnd(0, TAU), fadeOut: 0.3, delay });
    this.pop(at.x, at.y, at.z, 0.12 * size, 0.6 * size, th.main, 0.2, 0.85, delay);
  }

  /** A level sweep of the job's colour through a fan, at waist height. */
  private sweep(x: number, z: number, f: number, r: number, deg: number, th: Theme, y = 1): void {
    const half = (deg * Math.PI) / 360;
    const w = 2 * Math.sin(Math.min(half, 1.3));
    for (let k = 0; k < 2; k++) {
      const d0 = r * 0.25;
      const time = 0.2;
      this.p({ s: 'arc', x: x + Math.sin(f) * d0 * 0.5, y: y + k * 0.25, z: z + Math.cos(f) * d0 * 0.5, vx: (Math.sin(f) * r * 0.35) / time, vz: (Math.cos(f) * r * 0.35) / time, life: time, size: d0 * w * 1.6, size1: r * w * 0.95, color: k ? th.hot : th.main, alpha: 0.9, mode: 'flat', add: true, rot: along(f), fadeOut: 0.4, delay: k * 0.03 });
    }
    if (this.whole) {
      for (let k = 0; k < this.n(8, 3); k++) {
        const a = f + rnd(-half, half);
        const d = rnd(0.4, 1) * r;
        this.sparks(x + Math.sin(a) * d, y, z + Math.cos(a) * d, th.main, 1, 4, 0.3, 0.6, (d / r) * 0.15);
      }
    }
  }

  /** A lance of the job's colour down a strip, with what it throws off along the way. */
  private pierce(x: number, z: number, f: number, len: number, th: Theme, y = 1.15, s: Sprite = th.bit): void {
    const [dx, dz] = [Math.sin(f), Math.cos(f)];
    const time = 0.14;
    this.p({ s: 'streak', x, y, z, vx: (dx * len) / time, vz: (dz * len) / time, life: time * 1.5, size: 0.42, stretch: Math.min(len, 9) / 0.42, color: th.main, mode: 'stretch', add: true, fadeOut: 0.5 });
    this.p({ s: 'streak', x, y, z, vx: (dx * len) / time, vz: (dz * len) / time, life: time * 1.3, size: 0.16, stretch: Math.min(len, 9) / 0.16, color: WHITE, mode: 'stretch', add: true, fadeOut: 0.5 });
    for (let k = 0; k < this.n(len * 0.7, 3); k++) {
      const d = rnd(0.1, 1) * len;
      this.bits(x + dx * d, y, z + dz * d, s, th.main, th.hot, 1, { speed: 2, size: 0.26, delay: (d / len) * time });
    }
    if (this.whole) for (let k = 1; k <= 3; k++) this.pop(x + (dx * len * k) / 4, y, z + (dz * len * k) / 4, 0.2, 0.75, th.hot, 0.24, 0.6, (k / 4) * time);
  }

  // ------------------------------------------------------------------ projectiles

  /** Sends a projectile from `from` to wherever the target is; `done` runs where it lands. */
  private fly(u: Use, shot: Shot, done: (at: At) => void, from: At = this.hand(u), delay = 0): void {
    if (!u.to) return;
    const start = () => {
      const to = u.to!;
      const end = this.aim(u, to()) ?? { x: from.x + Math.sin(u.f) * 8, y: from.y, z: from.z + Math.cos(u.f) * 8 };
      const d = Math.hypot(end.x - from.x, end.y - from.y, end.z - from.z);
      const dur = Math.max(0.1, (d / 10) * (shot.time ?? 0.24));
      this.flights.push({ amt: this.amt, shot, from, to: () => this.aim(u, to()), end, px: from.x, py: from.y, pz: from.z, t: 0, dur, owed: 0, done });
    };
    if (delay > 0) this.later(delay, start);
    else start();
  }

  /** Where a projectile from (x, z) hits its target: the near side of its body, not its middle. */
  private aim(u: { x: number; z: number; reach: number }, t: At | null): At | null {
    if (!t) return null;
    const [dx, dz] = [u.x - t.x, u.z - t.z];
    const d = Math.hypot(dx, dz) || 1;
    const back = Math.min(d * 0.6, u.reach * 0.95);
    return { x: t.x + (dx / d) * back, y: Math.min(t.y, 2.2), z: t.z + (dz / d) * back };
  }

  private stepFlights(dt: number): void {
    for (let k = this.flights.length - 1; k >= 0; k--) {
      const fl = this.flights[k]!;
      this.amt = fl.amt;
      fl.t += dt;
      const u = Math.min(1, fl.t / fl.dur);
      fl.end = fl.to() ?? fl.end;
      const s = fl.shot;
      const x = fl.from.x + (fl.end.x - fl.from.x) * u;
      const y = fl.from.y + (fl.end.y - fl.from.y) * u + Math.sin(u * Math.PI) * (s.lob ?? 0.25);
      const z = fl.from.z + (fl.end.z - fl.from.z) * u;
      const [vx, vy, vz] = dt > 0 ? [(x - fl.px) / dt, (y - fl.py) / dt, (z - fl.pz) / dt] : [0, 0, 0];
      // the head, for the blink of a frame or two, carried on by its speed
      const life = Math.max(0.05, dt * 2.2);
      if (s.stretch) this.p({ s: s.head, x, y, z, vx, vy, vz, life, size: s.size, stretch: s.stretch, color: s.color, mode: 'stretch', add: true, fadeOut: 0.6 });
      else this.p({ s: s.head, x, y, z, vx, vy, vz, life, size: s.size, color: s.color, add: true, rot: s.spin ? this.time * s.spin : 0, fadeOut: 0.6 });
      if (s.core !== undefined) this.p({ s: 'glow', x, y, z, vx, vy, vz, life, size: s.size * (s.stretch ? 1.6 : 0.55), color: s.core, add: true, fadeOut: 0.6 });
      // what it leaves behind, so many a metre whatever the frame rate
      const gone = Math.hypot(x - fl.px, y - fl.py, z - fl.pz);
      fl.owed += gone * (s.per ?? 3) * this.vfx.particles.density * (fl.amt >= 1 ? 1 : 0.35);
      while (fl.owed >= 1) {
        fl.owed--;
        const w = Math.random();
        this.p({ s: s.trail, x: fl.px + (x - fl.px) * w + rnd(-0.08, 0.08), y: fl.py + (y - fl.py) * w + rnd(-0.08, 0.08), z: fl.pz + (z - fl.pz) * w + rnd(-0.08, 0.08), vy: s.paint ? rnd(0.3, 0.8) : rnd(-0.2, 0.3), life: rnd(0.25, 0.45), size: s.trailSize * rnd(0.7, 1.2), size1: s.paint ? s.trailSize * 2 : s.trailSize * 0.25, color: s.trailColor, alpha: s.paint ? 0.35 : 0.9, add: !s.paint, rot: rnd(0, TAU), spin: rnd(-3, 3), fadeOut: 0.3 });
      }
      fl.px = x;
      fl.py = y;
      fl.pz = z;
      if (u >= 1) {
        this.flights.splice(k, 1);
        fl.done(fl.end);
      }
    }
  }

  /** The caster leaves a trail for `time` seconds (a dash, a leap, a blink). */
  private wake(u: Use, time: number, color: number, sprite: Sprite = 'streak'): void {
    this.wakes.push({ amt: this.amt, me: u.me, color, sprite, left: time, px: u.x, pz: u.z, first: true });
  }

  private stepWakes(dt: number): void {
    for (let k = this.wakes.length - 1; k >= 0; k--) {
      const w = this.wakes[k]!;
      this.amt = w.amt;
      w.left -= dt;
      const at = w.me();
      if (at) {
        const [dx, dz] = [at.x - w.px, at.z - w.pz];
        const gone = Math.hypot(dx, dz);
        if (gone > 0.02 && !w.first) {
          for (let j = 0; j < this.n(Math.min(6, 1 + gone * 2.2)); j++) {
            const t = Math.random();
            const y = at.y - 1.1 + rnd(0.3, 1.7);
            if (w.sprite === 'streak') this.p({ s: 'streak', x: w.px + dx * t, y, z: w.pz + dz * t, vx: (dx / gone) * 3, vz: (dz / gone) * 3, life: rnd(0.2, 0.3), size: rnd(0.12, 0.2), stretch: 9, color: j % 3 ? w.color : WHITE, alpha: 0.75, mode: 'stretch', add: true, fadeOut: 0.3 });
            else this.p({ s: w.sprite, x: w.px + dx * t + rnd(-0.2, 0.2), y, z: w.pz + dz * t + rnd(-0.2, 0.2), vy: rnd(0.3, 1.2), life: rnd(0.3, 0.5), size: rnd(0.3, 0.5), size1: 0.08, color: j % 3 ? w.color : WHITE, add: true, rot: rnd(0, TAU), fadeOut: 0.3 });
          }
        }
        w.px = at.x;
        w.pz = at.z;
        w.first = false;
      }
      if (w.left <= 0) this.wakes.splice(k, 1);
    }
  }

  // ------------------------------------------------------------------ what skills are made of

  /** Flames and smoke rising from a circle: a spell of fire going off. */
  private blaze(x: number, z: number, r: number, hot: number, main: number, smoke = true, delay = 0): void {
    // the ball of fire in its middle, then tongues of it all over the circle: bigger for a bigger one
    const big = 0.7 + r * 0.16;
    this.glint(x, 0.9, z, r * 1.7, hot, 0.26, 0.85, delay);
    this.p({ s: 'glow', x, y: 1 + big * 0.5, z, vy: 2, life: 0.4, size: r * 0.9, size1: r * 1.5, color: main, alpha: 0.75, add: true, fadeOut: 0.3, delay });
    for (let k = 0; k < this.n(8 + r * 3.2, 5); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r * 0.88;
      this.p({ s: 'flame', x: x + Math.cos(a) * d, y: 0.3, z: z + Math.sin(a) * d, vy: rnd(2, 4.5) * big, life: rnd(0.45, 0.8), size: rnd(0.9, 1.6) * big, size1: 0.25, color: k % 3 ? main : hot, add: true, fadeIn: 0.1, fadeOut: 0.4, delay: delay + rnd(0, 0.14) });
    }
    if (smoke && this.whole) {
      for (let k = 0; k < this.n(2 + r * 0.6, 2); k++) {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * r * 0.6;
        this.p({ s: 'smoke', x: x + Math.cos(a) * d, y: 0.9, z: z + Math.sin(a) * d, vy: rnd(1, 2), life: rnd(0.9, 1.4), size: 1.2 * big, size1: rnd(2.4, 3.6) * big, color: 0x2a2220, alpha: 0.3, rot: rnd(0, TAU), spin: rnd(-0.6, 0.6), fadeIn: 0.15, fadeOut: 0.3, delay: delay + 0.1 });
      }
    }
  }

  /** A column of light standing on (x, z). */
  private column(x: number, z: number, w: number, h: number, color: number, life = 0.45, alpha = 0.8, delay = 0): void {
    this.p({ s: 'beam', x, y: 0, z, life, size: w, size1: w * 0.5, stretch: h / w, color, alpha, mode: 'up', add: true, fadeIn: 0.1, fadeOut: 0.3, delay });
  }

  /** Something small falling from above onto someone (a star, a feather). */
  private fall(x: number, z: number, s: Sprite, color: number, count: number, o: { from?: number; time?: number; size?: number; spread?: number; delay?: number; sway?: boolean } = {}): void {
    const from = o.from ?? 3.6;
    const time = o.time ?? 0.3;
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const d = rnd(0, o.spread ?? 0.4);
      this.p({ s, x: x + Math.cos(a) * d, y: from + rnd(-0.3, 0.3), z: z + Math.sin(a) * d, vx: o.sway ? rnd(-0.5, 0.5) : 0, vy: -(from - 1.1) / time, vz: o.sway ? rnd(-0.5, 0.5) : 0, life: time * rnd(0.9, 1.15), size: rnd(0.75, 1.2) * (o.size ?? 0.34), color, add: true, rot: rnd(0, TAU), spin: o.sway ? rnd(-3, 3) : rnd(-8, 8), fadeIn: 0.2, fadeOut: 0.75, delay: (o.delay ?? 0) + rnd(0, 0.1) });
    }
  }

  /** A party skill: a thin pale ring from the caster out to `r`, then `each` on every party member in reach. */
  private rally(u: Use, r: number, color: number, each: (x: number, z: number) => void): void {
    const reach = Math.min(r, 26);
    // a wide ring is a broad band of light: fainter
    const alpha = Math.max(0.25, Math.min(0.6, 9 / reach));
    this.ground(u.x, u.z, 0.8, reach, color, 0.55, alpha);
    if (this.whole) this.ground(u.x, u.z, 0.5, reach * 0.7, WHITE, 0.6, alpha * 0.55, 0.08);
    for (const p of u.party) {
      const d = Math.hypot(p.x - u.x, p.z - u.z);
      if (d > r + 0.5) continue;
      this.later(Math.min(0.3, d / 40), () => each(p.x, p.z));
    }
  }

  /** A mark over an enemy for a moment: it is made to look at me. */
  private provoke(u: Use): void {
    // on the side of it that faces me, so that its body does not hide the mark
    const t = this.hitAt(u, 9);
    if (!t) return;
    const y = Math.min(t.y + 0.9, 3.4);
    this.p({ s: 'reticle', x: t.x, y, z: t.z, life: 0.6, size: 2.6, size1: 1.3, color: RED, alpha: 0.95, add: true, spin: 3, fadeIn: 0.1, fadeOut: 0.6 });
    this.glint(t.x, y, t.z, 1.4, RED, 0.3, 0.6);
    this.link({ x: u.x, y: 1.5, z: u.z }, { x: t.x, y, z: t.z }, RED, 6, 0.18);
  }

  /** An enemy weakened: arrowheads sinking round it. */
  private weaken(u: Use, color: number): void {
    const t = u.to?.();
    if (!t) return;
    const r = Math.max(0.7, u.reach * 0.7);
    this.arrows(t.x, Math.min(t.y, 2.2), t.z, color, false, 5, r);
    this.pop(t.x, Math.min(t.y, 2), t.z, r * 1.3, r * 0.5, color, 0.4, 0.7);
    if (this.whole) this.bits(t.x, Math.min(t.y, 2), t.z, 'puff', 0x3a2a4a, 0x2a2030, 3, { paint: true, speed: 1, up: 0.5, g: 0, size: 0.9, life: 0.7 });
  }

  /** A blink: gone from here in a flash, a trail on the way, a flash on arriving. */
  private blink(u: Use, color: number, time: number): void {
    this.pop(u.x, 1.1, u.z, 1, 0.15, color, 0.22, 0.9);
    this.bits(u.x, 1, u.z, 'flame', color, WHITE, 6, { speed: 1.5, up: 3, g: -2, size: 0.5, shrink: true });
    this.wake(u, time + 0.05, color, 'flame');
    this.later(time + 0.03, () => {
      const at = u.me();
      if (!at) return;
      this.pop(at.x, 1.1, at.z, 0.15, 1.1, color, 0.28, 0.9);
      this.glint(at.x, 1.1, at.z, 1.6, color, 0.25, 0.7);
      this.bits(at.x, 0.6, at.z, 'flame', color, WHITE, 6, { speed: 2, up: 3.5, g: -2, size: 0.5, shrink: true });
    });
  }

  /** A circle laid on the floor (星界領域, 魔力湧泉): the moment it opens. */
  private zoneUp(x: number, z: number, r: number, color: number, s: Sprite): void {
    this.ground(x, z, 0.5, r, color, 0.5, 0.9);
    this.p({ s: 'rune', x, y: 0.1, z, life: 0.9, size: r * RUNE * 0.6, size1: r * RUNE * 0.8, color: PALE, alpha: Math.min(0.6, 1.6 / r), mode: 'flat', add: true, spin: 1.4, fadeIn: 0.15, fadeOut: 0.4 });
    for (let k = 0; k < this.n(6 + r * 1.5, 4); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      this.p({ s, x: x + Math.cos(a) * d, y: 0.2, z: z + Math.sin(a) * d, vy: rnd(1.5, 3.2), life: rnd(0.6, 1), size: rnd(0.25, 0.4), color: k % 2 ? color : WHITE, add: true, rot: rnd(0, TAU), fadeIn: 0.15, fadeOut: 0.5, delay: rnd(0, 0.25) });
    }
  }

  /** 迅唱: the next spell is ready at once. */
  private quicken(u: Use): void {
    const h = this.hand(u, 1.3);
    this.pop(h.x, h.y, h.z, 0.15, 0.8, 0x9ff0ff, 0.22, 0.9);
    this.pop(h.x, h.y, h.z, 0.1, 0.55, WHITE, 0.22, 0.8, 0.08);
    for (let k = 0; k < this.n(8, 4); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'streak', x: u.x + Math.cos(a) * 0.6, y: rnd(0.2, 0.8), z: u.z + Math.sin(a) * 0.6, vy: rnd(5, 8), life: rnd(0.22, 0.34), size: 0.12, stretch: 9, color: k % 2 ? 0x9ff0ff : WHITE, mode: 'stretch', add: true, fadeOut: 0.4, delay: rnd(0, 0.1) });
    }
  }

  /** 回氣: a second wind. */
  private secondWind(u: Use): void {
    for (let k = 0; k < this.n(5, 3); k++) {
      const a = rnd(0, TAU);
      this.p({ s: 'puff', x: u.x + Math.cos(a) * 0.7, y: rnd(0.3, 0.9), z: u.z + Math.sin(a) * 0.7, vx: -Math.cos(a) * 1.2, vy: rnd(1.2, 2.2), vz: -Math.sin(a) * 1.2, life: rnd(0.45, 0.65), size: 0.7, size1: 0.25, color: 0xdfffe8, alpha: 0.4, rot: rnd(0, TAU), fadeIn: 0.15, fadeOut: 0.4 });
    }
    this.arrows(u.x, 0.9, u.z, HEAL, true, 3);
  }

  /** 卸力: a blow turned aside. */
  private feint(u: Use): void {
    const at = this.hitAt(u);
    if (at) {
      this.arc(at.x, at.y, at.z, 1.4, STEEL, rnd(-0.4, 0.4), 0.2);
      this.sparks(at.x, at.y, at.z, STEEL, 5, 4, 0.3);
    }
    this.weaken(u, 0xb8a8d8);
  }

  /** 八方步: any side will do. */
  private trueNorth(u: Use): void {
    this.p({ s: 'reticle', x: u.x, y: 0.1, z: u.z, life: 0.6, size: 2.6, size1: 2.2, color: PALE, alpha: 0.8, mode: 'flat', add: true, spin: 2.5, fadeIn: 0.1, fadeOut: 0.5 });
    for (let k = 0; k < 4; k++) {
      const a = u.f + (k * Math.PI) / 2;
      this.p({ s: 'chevron', x: u.x + Math.sin(a) * 0.7, y: 0.12, z: u.z + Math.cos(a) * 0.7, vx: Math.sin(a) * 2.2, vz: Math.cos(a) * 2.2, life: 0.45, size: 0.5, color: AREA_HOT, alpha: 0.9, mode: 'flat', add: true, rot: along(a), fadeOut: 0.4, delay: k * 0.03 });
    }
    this.arrows(u.x, 1, u.z, WHITE, true, 3);
  }

  /** 蝕力咒: a curse thrown at an enemy. */
  private addle(u: Use): void {
    this.fly(u, { head: 'glow', size: 0.5, color: CURSE, core: 0x2a1040, trail: 'smoke', trailColor: 0x4a2a6a, trailSize: 0.4, paint: true, per: 2.5 }, () => this.weaken(u, CURSE));
  }

  // ------------------------------------------------------------------ the skills

  private build(): Record<string, (u: Use) => void> {
    const T = THEMES;
    /** A plain shot of the job, ending in a hit. */
    const shoot = (u: Use, shot: Shot, th: Theme, power = 1, also?: (at: At) => void, delay = 0) =>
      this.fly(
        u,
        shot,
        (at) => {
          this.hit(u, at, th, power);
          also?.(at);
        },
        this.hand(u),
        delay,
      );
    const arrow = (color: number, hot: number): Shot => ({ head: 'streak', size: 0.2, stretch: 11, color: hot, core: color, trail: 'mote', trailColor: color, trailSize: 0.22, per: 2.5, time: 0.13, lob: 0.5 });
    const orb = (th: Theme, trail: Sprite = 'mote', size = 0.7): Shot => ({ head: 'glow', size, color: th.main, core: th.hot, trail, trailColor: th.main, trailSize: 0.32, per: 5, time: 0.26 });
    const selfShield = (u: Use, color: number, size = 1) => this.shell(u.x, u.z, color, size);
    const give = (u: Use, color: number, then: (x: number, z: number) => void) => {
      const t = u.to?.();
      if (!t) return then(u.x, u.z);
      if (Math.hypot(t.x - u.x, t.z - u.z) > 0.5) this.link(this.hand(u, 1.3), { x: t.x, y: 1.2, z: t.z }, color);
      this.later(0.2, () => {
        const now = u.to?.() ?? t;
        then(now.x, now.z);
      });
    };
    /** a leap onto the target: the trail in the air, then `land` where it comes down */
    const leap = (u: Use, time: number, th: Theme, land: (at: At) => void) => {
      this.dust(u.x, u.z, 3);
      this.wake(u, time, th.main);
      this.later(time + 0.06, () => {
        const at = this.hitAt(u) ?? u.me();
        if (at) land(at);
      });
    };
    const raise = (u: Use, th: Theme) => {
      const t = u.to?.();
      if (!t) return;
      const h = this.hand(u, 1.4);
      this.link(h, { x: t.x, y: 0.5, z: t.z }, th.main, 12, 0.35);
      this.glint(h.x, h.y, h.z, 1.2, th.hot, 0.3);
      this.later(0.3, () => this.ground(t.x, t.z, 1.4, 0.3, PALE, 0.5, 0.8));
    };

    return {
      // ---------------------------------------------------------------- 鐵壁衛士: blue and silver, shields and blades of light
      三連斬: (u) => {
        const at = this.hitAt(u);
        if (!at) return;
        if (u.step === 0) this.slash(at, T.guardian, 1.7, -0.6);
        else if (u.step === 1) {
          this.slash(at, T.guardian, 1.9, 0.7);
          this.slash(at, T.guardian, 1.4, 2.5, 0.07);
        } else {
          this.areaFan(u.x, u.z, u.f, 5, 90);
          this.sweep(u.x, u.z, u.f, 5, 90, T.guardian);
        }
        this.blow(u, T.guardian, 0.8 + u.step * 0.3);
      },
      挑釁: (u) => this.provoke(u),
      堅盾: (u) => {
        selfShield(u, T.guardian.main);
        this.lift(u.x, u.z, T.guardian.main);
      },
      不動要塞: (u) => {
        selfShield(u, GOLD, 1.35);
        selfShield(u, WHITE, 0.9);
        this.column(u.x, u.z, 2.4, 6, GOLD, 0.6, 0.6);
        this.ground(u.x, u.z, 0.5, 1.8, PALE, 0.5, 0.8);
        this.lift(u.x, u.z, GOLD, 'plus', 5);
      },
      守護結界: (u) => {
        selfShield(u, T.guardian.main, 1.2);
        this.rally(u, 15, PALE, (x, z) => this.shell(x, z, T.guardian.main, 0.75));
      },
      聖盾迴旋: (u) => {
        this.areaCircle(u.x, u.z, 5);
        this.whirl(u.x, 1, u.z, 4.4, T.guardian.main, 3, 0.36, 1);
        this.whirl(u.x, 1.3, u.z, 3, WHITE, 2, 0.3, 1.2, 0.04);
        this.bits(u.x, 1, u.z, 'plus', T.guardian.main, WHITE, 8, { speed: 6, up: 1.5, spread: 1.5, size: 0.28 });
      },
      盾衝: (u) => {
        const t = u.to?.();
        if (t) this.rush(u.x, u.z, t.x, t.z, T.guardian.main);
        this.wake(u, 0.3, T.guardian.main);
        this.later(0.34, () => {
          const at = this.hitAt(u);
          if (!at) return;
          this.p({ s: 'hex', x: at.x, y: at.y, z: at.z, life: 0.26, size: 1, size1: 2, color: T.guardian.main, alpha: 0.9, add: true, fadeOut: 0.3 });
          this.hit(u, at, T.guardian, 1.5);
        });
      },
      守護之誓: (u) => give(u, T.guardian.main, (x, z) => this.shell(x, z, T.guardian.main)),
      誓約之刃: (u) => {
        const h = this.hand(u, 1.2, 0.3);
        this.column(h.x, h.z, 0.7, 3.4, T.guardian.main, 0.55, 0.9);
        this.column(h.x, h.z, 0.3, 3.8, WHITE, 0.45, 0.9, 0.05);
        this.glint(h.x, 2.6, h.z, 1.2, WHITE, 0.4, 0.7, 0.1);
        this.lift(u.x, u.z, T.guardian.main, 'plus');
      },
      破邪之光: (u) =>
        shoot(u, { head: 'flare', size: 1.1, color: T.guardian.main, core: WHITE, trail: 'plus', trailColor: T.guardian.main, trailSize: 0.2, per: 3, time: 0.22 }, T.guardian, 1.1, (at) => {
          this.p({ s: 'plus', x: at.x, y: at.y, z: at.z, life: 0.3, size: 0.7, size1: 1.7, color: WHITE, alpha: 0.9, add: true, fadeOut: 0.3 });
        }),

      // ---------------------------------------------------------------- 裂地狂斧: crimson, cracks and blood
      劈砍連擊: (u) => {
        const at = this.hitAt(u);
        if (!at) return;
        const th = T.berserker;
        if (u.step === 0) this.slash(at, th, 2.1, -0.45);
        else if (u.step === 1) this.slash(at, th, 2.2, 0.95);
        else {
          // straight down: it splits the floor a little, and what it draws comes back to me
          this.slash(at, th, 2.6, Math.PI / 2);
          this.later(0.08, () => {
            this.p({ s: 'crack', x: at.x, y: 0.07, z: at.z, life: 1.1, size: 2.6, color: 0x2e1410, alpha: 0.5, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.04, fadeOut: 0.5 });
            this.link(at, { x: u.x, y: 1.2, z: u.z }, th.main, 6, 0.3);
          });
        }
        this.bits(at.x, at.y, at.z, 'drop', th.main, th.deep, 3 + u.step * 2, { size: 0.24, speed: 3, delay: 0.05 });
        this.blow(u, th, 0.9 + u.step * 0.35);
      },
      戰吼: (u) => {
        for (let k = 0; k < 3; k++) this.pop(u.x, 1.5, u.z, 0.3, 1.6 + k * 0.6, T.berserker.main, 0.3, 0.8, k * 0.06);
        this.provoke(u);
      },
      嗜血: (u) => {
        this.p({ s: 'flare', x: u.x, y: 1.2, z: u.z, life: 0.4, size: 2, size1: 3, color: T.berserker.main, alpha: 0.8, add: true, fadeOut: 0.3 });
        this.bits(u.x, 0.4, u.z, 'drop', T.berserker.main, T.berserker.deep, 10, { speed: 1.2, up: 4, g: 2, spread: 0.8, size: 0.26, life: 0.8 });
        this.lift(u.x, u.z, T.berserker.main);
      },
      死戰: (u) => {
        selfShield(u, 0xff2a2a, 1.25);
        this.p({ s: 'flare', x: u.x, y: 1.2, z: u.z, life: 0.5, size: 2.6, size1: 4.2, color: 0xff2a2a, alpha: 0.9, add: true, fadeOut: 0.3 });
        this.sparks(u.x, 1.1, u.z, T.berserker.main, 16, 7, 0.5);
        this.ground(u.x, u.z, 0.4, 1.9, PALE, 0.45, 0.7);
      },
      裂地斬: (u) => {
        const th = T.berserker;
        this.areaCircle(u.x, u.z, 8);
        this.whirl(u.x, 0.7, u.z, 5.5, th.main, 3, 0.36, 0.8);
        this.p({ s: 'crack', x: u.x, y: 0.07, z: u.z, life: 1.7, size: 9, color: 0x2e1410, alpha: 0.5, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.03, fadeOut: 0.5 });
        for (let k = 0; k < this.n(14, 6); k++) {
          const a = rnd(0, TAU);
          const d = rnd(1.5, 7);
          this.bits(u.x + Math.cos(a) * d, 0.2, u.z + Math.sin(a) * d, 'chunk', 0x7a4a3a, 0x4a2a22, 1, { paint: true, speed: 1.5, up: 6, g: 15, size: 0.42, life: 0.8, delay: (d / 8) * 0.14 });
        }
        this.dust(u.x, u.z, 5, 0xc8a898);
        if (u.mine) this.onShake(0.3, u.x, u.z);
      },
      擲斧: (u) => shoot(u, { head: 'arc', size: 1.1, spin: 26, color: T.berserker.main, trail: 'spark', trailColor: T.berserker.main, trailSize: 0.22, per: 2.5, time: 0.24, lob: 0.6 }, T.berserker, 1.1),
      猛衝: (u) => {
        const t = u.to?.();
        if (t) this.rush(u.x, u.z, t.x, t.z, T.berserker.main);
        this.wake(u, 0.3, T.berserker.main);
        this.later(0.34, () => {
          const at = this.hitAt(u);
          if (!at) return;
          this.hit(u, at, T.berserker, 1.6);
          this.dust(at.x, at.z, 4);
        });
      },
      熱血庇護: (u) => give(u, T.berserker.main, (x, z) => this.shell(x, z, 0xff8a6a)),
      戰嚎: (u) => {
        for (let k = 0; k < 2; k++) this.pop(u.x, 1.5, u.z, 0.3, 1.8 + k * 0.7, 0xffa040, 0.3, 0.85, k * 0.07);
        for (let k = 0; k < this.n(8, 4); k++) {
          const a = (k / 8) * TAU;
          this.p({ s: 'spark', x: u.x + Math.cos(a) * 0.9, y: rnd(0.8, 1.9), z: u.z + Math.sin(a) * 0.9, vx: Math.cos(a) * 2.5, vz: Math.sin(a) * 2.5, life: 0.4, size: 0.7, size1: 0.2, color: k % 2 ? 0xffa040 : T.berserker.main, add: true, rot: rnd(0, TAU), fadeOut: 0.4 });
        }
        this.lift(u.x, u.z, 0xffa040);
      },
      狂血: (u) => {
        this.mend(u.x, u.z, 1.1, false, 0xff8a7a);
        this.pop(u.x, 1.2, u.z, 0.4, 1.5, T.berserker.main, 0.35, 0.8);
        this.lift(u.x, u.z, T.berserker.main, 'drop');
      },

      // ---------------------------------------------------------------- 晨曦祭司: gold sunlight and feathers
      聖光彈: (u) => shoot(u, orb(T.priest, 'mote', 0.75), T.priest, 1, (at) => this.p({ s: 'flare', x: at.x, y: at.y, z: at.z, life: 0.26, size: 1.6, size1: 2.6, color: T.priest.hot, alpha: 0.85, add: true, fadeOut: 0.3 })),
      治癒術: (u) =>
        give(u, T.priest.main, (x, z) => {
          this.fall(x, z, 'feather', T.priest.hot, 4, { sway: true, time: 0.7, size: 0.4 });
          this.column(x, z, 1.5, 4, T.priest.main, 0.5, 0.45);
        }),
      光環禱言: (u) => {
        this.p({ s: 'halo', x: u.x, y: 2.6, z: u.z, life: 0.7, size: 1.2, size1: 2.4, color: T.priest.main, alpha: 0.9, add: true, fadeIn: 0.15, fadeOut: 0.4 });
        this.rally(u, 15, HEAL, (x, z) => this.fall(x, z, 'feather', T.priest.hot, 2, { sway: true, time: 0.7, size: 0.36 }));
      },
      神恩: (u) =>
        give(u, T.priest.hot, (x, z) => {
          this.column(x, z, 2.6, 8, T.priest.main, 0.8, 0.8);
          this.column(x, z, 1.1, 9, WHITE, 0.6, 0.8, 0.05);
          this.p({ s: 'flare', x, y: 1.4, z, life: 0.5, size: 2.4, size1: 4, color: WHITE, alpha: 0.9, add: true, fadeOut: 0.3 });
          this.fall(x, z, 'feather', T.priest.hot, 8, { sway: true, time: 0.9, size: 0.42, spread: 0.9 });
        }),
      復甦之光: (u) => raise(u, T.priest),
      迅唱: (u) => this.quicken(u),
      烈日灼燒: (u) =>
        shoot(u, { head: 'flare', size: 0.9, color: 0xffb03b, core: WHITE, trail: 'mote', trailColor: T.priest.main, trailSize: 0.22, per: 3, time: 0.2 }, T.priest, 0.8, (at) => {
          // a small sun over it for a moment
          this.p({ s: 'halo', x: at.x, y: at.y + 0.2, z: at.z, life: 0.6, size: 0.8, size1: 1.8, color: 0xffa030, alpha: 0.9, add: true, fadeIn: 0.1, fadeOut: 0.4 });
          this.bits(at.x, at.y, at.z, 'flame', 0xffb03b, T.priest.hot, 5, { speed: 1, up: 2.5, g: -1, size: 0.4, shrink: true });
        }),
      晨光恩典: (u) => {
        this.column(u.x, u.z, 3, 7, T.priest.main, 0.8, 0.55);
        this.p({ s: 'flare', x: u.x, y: 2.4, z: u.z, life: 0.6, size: 2.5, size1: 4.5, color: T.priest.hot, alpha: 0.85, add: true, fadeOut: 0.3 });
        this.lift(u.x, u.z, T.priest.main, 'feather', 5);
      },
      群體治癒: (u) => {
        this.ground(u.x, u.z, 0.5, 2.2, HEAL, 0.4, 0.8);
        this.rally(u, 15, HEAL, () => undefined);
      },
      祈福: (u) =>
        give(u, T.priest.main, (x, z) => {
          this.pop(x, 1.2, z, 0.3, 1.1, T.priest.main, 0.3, 0.8);
          this.bits(x, 1.2, z, 'plus', T.priest.main, WHITE, 5, { speed: 1.5, up: 2.5, g: 0, size: 0.24, life: 0.6 });
        }),

      // ---------------------------------------------------------------- 星盾術士: violet and blue stars, shields of stars
      星屑彈: (u) => shoot(u, { head: 'spark', size: 1.1, spin: 12, color: T.warden.hot, core: T.warden.main, trail: 'mote', trailColor: T.warden.main, trailSize: 0.32, per: 5, time: 0.26 }, T.warden, 1),
      星盾術: (u) =>
        give(u, T.warden.main, (x, z) => {
          this.fall(x, z, 'spark', T.warden.hot, 1, { size: 0.9, time: 0.2, spread: 0 });
          this.shell(x, z, T.warden.main, 1, 0.16);
        }),
      群星庇護: (u) =>
        this.rally(u, 15, PALE, (x, z) => {
          this.fall(x, z, 'spark', T.warden.hot, 1, { size: 0.75, time: 0.22, spread: 0.1 });
          this.shell(x, z, T.warden.main, 0.8, 0.18);
        }),
      星界領域: (u) => this.zoneUp(u.x, u.z, 8, SANCTUARY, 'spark'),
      星還術: (u) => raise(u, T.warden),
      星蝕: (u) =>
        shoot(u, { head: 'dot', size: 0.36, color: 0x2a1a5a, core: T.warden.main, trail: 'smoke', trailColor: 0x4a3a8a, trailSize: 0.36, paint: true, per: 3, time: 0.22 }, T.warden, 0.8, (at) => {
          // an eclipse: a dark disc with a rim of light
          this.p({ s: 'dot', x: at.x, y: at.y + 0.2, z: at.z, life: 0.55, size: 0.7, size1: 1, color: 0x1a1030, alpha: 0.9, fadeIn: 0.15, fadeOut: 0.5 });
          this.p({ s: 'ring', x: at.x, y: at.y + 0.2, z: at.z, life: 0.55, size: 0.36 * RING, size1: 0.52 * RING, color: T.warden.main, alpha: 0.95, add: true, fadeIn: 0.15, fadeOut: 0.5 });
        }),
      星輝: (u) => {
        for (let k = 0; k < this.n(8, 4); k++) {
          const a = (k / 8) * TAU;
          this.p({ s: 'spark', x: u.x + Math.cos(a) * 0.4, y: 1.2, z: u.z + Math.sin(a) * 0.4, vx: Math.cos(a) * 3, vy: rnd(0.5, 2.5), vz: Math.sin(a) * 3, life: 0.55, size: 0.5, size1: 0.15, color: k % 2 ? T.warden.main : WHITE, add: true, rot: rnd(0, TAU), spin: 5, drag: 2.5, fadeOut: 0.5 });
        }
        this.p({ s: 'flare', x: u.x, y: 1.3, z: u.z, life: 0.45, size: 1.8, size1: 3, color: T.warden.hot, alpha: 0.8, add: true, fadeOut: 0.3 });
        this.lift(u.x, u.z, T.warden.main);
      },
      星辰守護: (u) =>
        give(u, T.warden.main, (x, z) => {
          this.shell(x, z, T.warden.main, 1.25);
          this.fall(x, z, 'spark', T.warden.hot, 3, { size: 0.5, time: 0.3, spread: 0.7 });
        }),
      星環結界: (u) => {
        this.p({ s: 'rune', x: u.x, y: 0.1, z: u.z, life: 0.9, size: 4 * RUNE, size1: 5 * RUNE, color: PALE, alpha: 0.36, mode: 'flat', add: true, spin: 1.2, fadeIn: 0.15, fadeOut: 0.45 });
        this.whirl(u.x, 1.6, u.z, 2.2, T.warden.hot, 3, 0.5, 0.7);
        this.rally(u, 15, PALE, (x, z) => this.shell(x, z, T.warden.main, 0.75));
      },

      // ---------------------------------------------------------------- 疾風拳士: orange force and wind
      疾風連拳: (u) => {
        const at = this.hitAt(u, 1.3);
        if (!at) return;
        const th = T.brawler;
        if (u.step === 0) this.jab(at, th, 0.9);
        else if (u.step === 1) {
          this.jab({ x: at.x, y: at.y + 0.25, z: at.z }, th, 0.85);
          this.jab({ x: at.x, y: at.y - 0.2, z: at.z }, th, 1, 0.09);
        } else {
          // an uppercut: the star, and wind thrown up with it
          this.jab(at, th, 1.5);
          this.bits(at.x, at.y, at.z, 'streak', th.main, WHITE, 6, { speed: 1.5, up: 7, g: 6, size: 0.14 });
          this.p({ s: 'puff', x: at.x, y: at.y, z: at.z, vy: 3, life: 0.4, size: 0.6, size1: 1.5, color: 0xfff2e0, alpha: 0.35, fadeOut: 0.3 });
        }
        this.blow(u, th, 0.8 + u.step * 0.35);
      },
      旋風踢: (u) => {
        const at = this.hitAt(u, 1.2);
        if (!at) return;
        this.whirl(at.x, at.y, at.z, 1.5, T.brawler.main, 2, 0.26, 1);
        this.whirl(at.x, at.y + 0.15, at.z, 1.1, WHITE, 1, 0.22, 1.2, 0.03);
        this.blow(u, T.brawler, 1.3);
      },
      崩山拳: (u) => {
        const at = this.hitAt(u, 1.3);
        if (!at) return;
        const th = T.brawler;
        this.jab(at, th, 2);
        this.pop(at.x, at.y, at.z, 0.3, 2, th.main, 0.3, 0.8, 0.04);
        this.pop(at.x, at.y, at.z, 0.2, 2.8, WHITE, 0.36, 0.5, 0.08);
        this.bits(at.x, at.y, at.z, 'chunk', 0x8a6a4a, 0x5a4634, 6, { paint: true, speed: 5, up: 4, size: 0.3, delay: 0.05 });
        this.blow(u, th, 2);
        if (u.mine) this.onShake(0.25, at.x, at.z);
      },
      疾風之心: (u) => {
        for (let k = 0; k < this.n(10, 5); k++) {
          const a = rnd(0, TAU);
          this.p({ s: 'streak', x: u.x + Math.cos(a) * 0.7, y: rnd(0.1, 0.6), z: u.z + Math.sin(a) * 0.7, vx: -Math.sin(a) * 2, vy: rnd(4, 7), vz: Math.cos(a) * 2, life: rnd(0.3, 0.45), size: 0.13, stretch: 9, color: k % 2 ? T.brawler.main : WHITE, mode: 'stretch', add: true, fadeOut: 0.4, delay: rnd(0, 0.15) });
        }
        this.whirl(u.x, 0.6, u.z, 1.2, T.brawler.main, 2, 0.4, 1.5);
        this.lift(u.x, u.z, T.brawler.main);
      },
      縮地: (u) => {
        this.dust(u.x, u.z, 4);
        this.pop(u.x, 1, u.z, 0.9, 0.2, T.brawler.main, 0.2, 0.8);
        this.wake(u, 0.3, T.brawler.main);
      },
      裂空拳: (u) => {
        const th = T.brawler;
        this.areaCircle(u.x, u.z, 5);
        for (let k = 0; k < 6; k++) {
          const a = u.f + (k / 6) * TAU;
          this.jab({ x: u.x + Math.sin(a) * 3.2, y: 1.2, z: u.z + Math.cos(a) * 3.2 }, th, 0.9, k * 0.025);
        }
        this.sparks(u.x, 1.1, u.z, th.main, 14, 11, 0.3, 0.2);
        this.pop(u.x, 1.1, u.z, 0.4, 2.4, th.hot, 0.26, 0.6);
      },
      鐵身: (u) => {
        selfShield(u, STEEL, 1.05);
        this.lift(u.x, u.z, STEEL);
      },
      卸力: (u) => this.feint(u),
      八方步: (u) => this.trueNorth(u),
      回氣: (u) => this.secondWind(u),

      // ---------------------------------------------------------------- 天槍騎兵: cyan lance points
      穿雲連槍: (u) => {
        const at = this.hitAt(u, 1.3);
        if (!at) return;
        const th = T.lancer;
        if (u.step === 0) this.thrust(u, at, th);
        else if (u.step === 1) {
          this.thrust(u, { x: at.x, y: at.y + 0.3, z: at.z }, th, 1.4);
          this.thrust(u, { x: at.x, y: at.y - 0.25, z: at.z }, th, 1, 0.08);
        } else {
          this.areaLine(u.x, u.z, u.f, 10, 2);
          this.pierce(u.x, u.z, u.f, 10, th);
        }
        this.blow(u, th, 0.8 + u.step * 0.35);
      },
      裂鱗刺: (u) => {
        const at = this.hitAt(u, 1.3);
        if (!at) return;
        this.thrust(u, at, T.lancer);
        this.bits(at.x, at.y, at.z, 'drop', 0xe03030, 0x8a1820, 7, { speed: 3.5, up: 3, size: 0.24, delay: 0.06 });
        this.blow(u, T.lancer, 1.1);
      },
      天降擊: (u) =>
        leap(u, 0.8, T.lancer, (at) => {
          this.column(at.x, at.z, 1.3, 9, T.lancer.main, 0.3, 0.9);
          this.column(at.x, at.z, 0.5, 10, WHITE, 0.24, 0.9);
          this.hit(u, at, T.lancer, 2.2);
          this.ground(at.x, at.z, 0.3, 2.2, PALE, 0.35, 0.8);
          this.dust(at.x, at.z, 4);
          if (u.mine) this.onShake(0.25, at.x, at.z);
        }),
      戰意昂揚: (u) => {
        this.column(u.x, u.z, 1.6, 6, T.lancer.main, 0.6, 0.7);
        this.p({ s: 'flare', x: u.x, y: 2.8, z: u.z, life: 0.5, size: 2.4, size1: 4, color: GOLD, alpha: 0.85, add: true, fadeOut: 0.3 });
        this.rally(u, 99, PALE, (x, z) => this.arrows(x, 1, z, T.lancer.main, true, 4));
      },
      後躍: (u) => {
        this.dust(u.x, u.z, 4);
        this.wake(u, 0.5, T.lancer.main);
      },
      天槍墜擊: (u) =>
        leap(u, 0.8, T.lancer, (at) => {
          const th = T.lancer;
          this.areaCircle(at.x, at.z, 5);
          this.column(at.x, at.z, 2.2, 11, th.main, 0.36, 0.9);
          this.column(at.x, at.z, 0.8, 12, WHITE, 0.28, 0.9);
          this.bits(at.x, 0.4, at.z, 'shard', th.main, th.hot, 14, { speed: 7, up: 5, size: 0.4, spread: 1 });
          this.hit(u, at, th, 2);
          this.dust(at.x, at.z, 6);
          if (u.mine) this.onShake(0.3, at.x, at.z);
        }),
      龍鱗: (u) => {
        selfShield(u, T.lancer.main, 1.1);
        for (let k = 0; k < this.n(8, 4); k++) {
          const a = (k / 8) * TAU;
          this.p({ s: 'shard', x: u.x + Math.cos(a) * 0.9, y: 1.1 + Math.sin(k * 1.7) * 0.5, z: u.z + Math.sin(a) * 0.9, vx: Math.cos(a) * 0.8, vz: Math.sin(a) * 0.8, life: 0.5, size: 0.4, size1: 0.15, color: k % 2 ? T.lancer.main : WHITE, add: true, rot: a, fadeIn: 0.1, fadeOut: 0.5 });
        }
      },

      // ---------------------------------------------------------------- 鷹眼射手: green arrows and cutting wind
      速射: (u) => shoot(u, arrow(T.ranger.main, T.ranger.hot), T.ranger, 0.8),
      穿透箭: (u) => {
        this.areaLine(u.x, u.z, u.f, 25, 2);
        this.pierce(u.x, u.z, u.f, 25, T.ranger, 1.25, 'feather');
      },
      箭雨: (u) => {
        const t = u.to?.();
        if (!t) return;
        const th = T.ranger;
        this.areaCircle(t.x, t.z, 6);
        // loosed upwards, then they come down all over the circle
        const h = this.hand(u, 1.5);
        for (let k = 0; k < this.n(5, 2); k++) this.p({ s: 'streak', x: h.x, y: h.y, z: h.z, vx: rnd(-1, 1), vy: 26, vz: rnd(-1, 1), life: 0.25, size: 0.12, stretch: 11, color: th.hot, mode: 'stretch', add: true, fadeOut: 0.5, delay: k * 0.02 });
        for (let k = 0; k < this.n(16, 6); k++) {
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * 5.6;
          const [x, z] = [t.x + Math.cos(a) * d, t.z + Math.sin(a) * d];
          const delay = 0.12 + rnd(0, 0.3);
          const time = 0.16;
          this.p({ s: 'streak', x: x + 0.8, y: 9, z: z + 0.8, vx: -0.8 / time, vy: -9 / time, vz: -0.8 / time, life: time, size: 0.14, stretch: 12, color: k % 3 ? th.main : th.hot, mode: 'stretch', add: true, fadeOut: 0.8, delay });
          this.p({ s: 'spark', x, y: 0.15, z, life: 0.2, size: 0.5, size1: 0.9, color: th.hot, alpha: 0.9, mode: 'flat', add: true, fadeOut: 0.3, delay: delay + time });
        }
      },
      守護之歌: (u) => {
        for (let k = 0; k < 3; k++) this.pop(u.x, 1.6, u.z, 0.3, 1.2 + k * 0.5, T.ranger.main, 0.4, 0.7, k * 0.1);
        this.rally(u, 99, PALE, (x, z) => {
          this.shell(x, z, T.ranger.main, 0.7);
          this.fall(x, z, 'feather', T.ranger.hot, 1, { sway: true, time: 0.6, size: 0.36 });
        });
      },
      後空翻射擊: (u) => {
        shoot(u, arrow(T.ranger.main, T.ranger.hot), T.ranger, 0.8);
        this.wake(u, 0.45, T.ranger.main);
      },
      戰歌: (u) => {
        for (let k = 0; k < 3; k++) this.pop(u.x, 1.6, u.z, 0.3, 1.2 + k * 0.5, GOLD, 0.4, 0.7, k * 0.1);
        this.rally(u, 99, PALE, (x, z) => this.arrows(x, 1, z, GOLD, true, 4));
      },
      毒牙箭: (u) =>
        shoot(u, { ...arrow(0x9be04a, 0xe4ffb0), trail: 'drop', trailColor: 0x9a5ad8, trailSize: 0.16, per: 2 }, T.ranger, 0.7, (at) => {
          this.bits(at.x, at.y, at.z, 'drop', 0x9be04a, 0x9a5ad8, 7, { speed: 2.5, up: 2.5, size: 0.22 });
          this.glint(at.x, at.y, at.z, 0.9, 0x9a5ad8, 0.3, 0.6);
        }),
      連珠箭: (u) => {
        for (let k = 0; k < 3; k++) shoot(u, { ...arrow(T.ranger.main, T.ranger.hot), lob: 0.3 + k * 0.3 }, T.ranger, 0.55, undefined, k * 0.07);
      },
      鷹眼凝神: (u) => {
        this.p({ s: 'reticle', x: u.x, y: 1.9, z: u.z, life: 0.5, size: 1.6, size1: 0.7, color: T.ranger.main, alpha: 0.95, add: true, spin: -3, fadeIn: 0.1, fadeOut: 0.6 });
        this.glint(u.x, 1.9, u.z, 0.8, T.ranger.hot, 0.3, 0.8, 0.25);
        this.lift(u.x, u.z, T.ranger.main);
      },

      // ---------------------------------------------------------------- 焰咒法師: fire (the circle on the floor stays blue)
      火球術: (u) =>
        shoot(u, { head: 'glow', size: 1, color: T.sorcerer.main, core: T.sorcerer.hot, trail: 'flame', trailColor: T.sorcerer.main, trailSize: 0.55, per: 6, time: 0.28 }, T.sorcerer, 1.3, (at) => {
          this.bits(at.x, at.y, at.z, 'flame', T.sorcerer.main, T.sorcerer.hot, 6, { speed: 2.5, up: 3, g: -1, size: 0.5, shrink: true });
          if (this.whole) this.p({ s: 'smoke', x: at.x, y: at.y, z: at.z, vy: 1.2, life: 0.8, size: 0.8, size1: 1.8, color: 0x2a2220, alpha: 0.3, fadeIn: 0.15, fadeOut: 0.3 });
        }),
      爆炎術: (u) => {
        const t = u.to?.();
        if (!t) return;
        this.areaCircle(t.x, t.z, 5);
        this.blaze(t.x, t.z, 5, T.sorcerer.hot, T.sorcerer.main);
        this.column(t.x, t.z, 3.4, 6, T.sorcerer.main, 0.4, 0.55);
        this.pop(t.x, 1.2, t.z, 0.5, 4, T.sorcerer.main, 0.3, 0.7);
      },
      魔力湧泉: (u) => this.zoneUp(u.x, u.z, 4, LEY, 'mote'),
      隕星: (u) => {
        const t = u.to?.();
        if (!t) return;
        const th = T.sorcerer;
        const time = 0.45;
        const [sx, sy, sz] = [t.x - 6, 18, t.z - 6];
        this.p({ s: 'chunk', x: sx, y: sy, z: sz, vx: 6 / time, vy: -17.6 / time, vz: 6 / time, life: time, size: 2.2, color: 0x5a2a1a, rot: rnd(0, TAU), spin: 6, fadeIn: 0.1, fadeOut: 0.95 });
        this.p({ s: 'glow', x: sx, y: sy, z: sz, vx: 6 / time, vy: -17.6 / time, vz: 6 / time, life: time, size: 3.4, color: th.main, alpha: 0.9, add: true, fadeIn: 0.1, fadeOut: 0.95 });
        for (let k = 0; k < this.n(18, 8); k++) {
          const w = k / 18;
          this.p({ s: 'flame', x: sx + 6 * w + rnd(-0.3, 0.3), y: sy - 17.6 * w, z: sz + 6 * w + rnd(-0.3, 0.3), vy: 1, life: rnd(0.3, 0.5), size: rnd(1, 1.6), size1: 0.2, color: k % 3 ? th.main : th.hot, add: true, fadeOut: 0.3, delay: w * time });
        }
        this.later(time, () => {
          this.areaCircle(t.x, t.z, 8);
          this.blaze(t.x, t.z, 8, th.hot, th.main);
          this.column(t.x, t.z, 5, 9, th.main, 0.4, 0.6);
          this.pop(t.x, 1.5, t.z, 1, 6, th.hot, 0.36, 0.7);
          this.bits(t.x, 0.4, t.z, 'chunk', 0x5a2a1a, 0x3a1a10, 12, { paint: true, speed: 8, up: 8, g: 15, size: 0.45, spread: 2, life: 0.9 });
          this.p({ s: 'scorch', x: t.x, y: 0.07, z: t.z, life: 2, size: 9, color: 0x1a0e08, alpha: 0.4, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.05, fadeOut: 0.45 });
          if (u.mine) this.onShake(0.45, t.x, t.z);
        });
      },
      焰影步: (u) => this.blink(u, T.sorcerer.main, 0.25),
      歸泉: (u) => this.blink(u, LEY, 0.25),
      灼燒咒: (u) =>
        shoot(u, { head: 'flame', size: 0.5, color: T.sorcerer.main, core: T.sorcerer.hot, trail: 'flame', trailColor: T.sorcerer.deep, trailSize: 0.26, per: 3, time: 0.18 }, T.sorcerer, 0.7, (at) => {
          for (let k = 0; k < this.n(5, 2); k++) this.p({ s: 'flame', x: at.x + rnd(-0.4, 0.4), y: at.y + rnd(-0.3, 0.3), z: at.z + rnd(-0.4, 0.4), vy: rnd(1, 2), life: rnd(0.5, 0.8), size: rnd(0.4, 0.6), size1: 0.1, color: T.sorcerer.main, add: true, fadeIn: 0.1, fadeOut: 0.4, delay: rnd(0, 0.3) });
        }),
      焰幕: (u) => {
        const th = T.sorcerer;
        for (let k = 0; k < this.n(12, 6); k++) {
          const a = (k / 12) * TAU;
          this.p({ s: 'flame', x: u.x + Math.cos(a) * 0.95, y: 0.2, z: u.z + Math.sin(a) * 0.95, vy: rnd(2.2, 3.4), life: rnd(0.5, 0.7), size: rnd(0.6, 0.9), size1: 0.15, color: k % 2 ? th.main : th.hot, add: true, fadeIn: 0.1, fadeOut: 0.4, delay: k * 0.015 });
        }
        selfShield(u, th.main, 1.1);
      },
      蝕力咒: (u) => this.addle(u),

      // ---------------------------------------------------------------- 喚靈術士: emerald spirits; rock, flame and the star dragon
      靈光彈: (u) => {
        const th = T.summoner;
        if (!u.empowered) return shoot(u, orb(th, 'mote', 0.75), th, 1);
        // 炎靈之擊: the flame spirit goes in its place
        const fire = T.sorcerer;
        shoot(u, { head: 'flare', size: 1.5, color: fire.main, core: fire.hot, trail: 'flame', trailColor: fire.main, trailSize: 0.55, per: 5, time: 0.22, lob: 0.8 }, fire, 2, (at) => {
          this.blaze(at.x, at.z, 1.6, fire.hot, fire.main, false);
          this.pop(at.x, at.y, at.z, 0.3, 1.8, fire.main, 0.3, 0.8);
        });
      },
      靈光爆: (u) => {
        const t = u.to?.();
        if (!t) return;
        const th = T.summoner;
        this.areaCircle(t.x, t.z, 5);
        this.glint(t.x, 1, t.z, 5, th.main, 0.26, 0.6);
        this.bits(t.x, 0.8, t.z, 'mote', th.main, th.hot, 16, { speed: 7, up: 3, g: 2, size: 0.3, spread: 1 });
        this.pop(t.x, 1.1, t.z, 0.5, 3.6, th.main, 0.3, 0.7);
        this.p({ s: 'rune', x: t.x, y: 1.4, z: t.z, life: 0.5, size: 2.4 * RUNE, size1: 3.2 * RUNE, color: th.hot, alpha: 0.6, mode: 'flat', add: true, spin: 3, fadeIn: 0.1, fadeOut: 0.4 });
      },
      岩靈召喚: (u) => {
        for (let k = 0; k < this.n(7, 4); k++) {
          const a = (k / 7) * TAU;
          this.p({ s: 'chunk', x: u.x + Math.cos(a) * 1, y: 0.1, z: u.z + Math.sin(a) * 1, vy: rnd(3.5, 5), life: 0.8, size: rnd(0.35, 0.55), color: k % 2 ? 0xb08a5a : 0x8a6a48, rot: rnd(0, TAU), spin: rnd(-4, 4), g: 6, fadeIn: 0.1, fadeOut: 0.6, delay: k * 0.03 });
        }
        this.dust(u.x, u.z, 4, 0xcdb190);
        selfShield(u, 0xd9b48a, 1.05);
        this.lift(u.x, u.z, 0xd9b48a);
      },
      炎靈召喚: (u) => {
        const fire = T.sorcerer;
        for (let k = 0; k < this.n(10, 5); k++) {
          const a = (k / 10) * TAU;
          this.p({ s: 'flame', x: u.x + Math.cos(a) * 0.8, y: 0.3 + k * 0.12, z: u.z + Math.sin(a) * 0.8, vx: -Math.sin(a) * 1.5, vy: rnd(1.8, 2.8), vz: Math.cos(a) * 1.5, life: 0.6, size: rnd(0.6, 0.9), size1: 0.15, color: k % 2 ? fire.main : fire.hot, add: true, fadeIn: 0.1, fadeOut: 0.4, delay: k * 0.03 });
        }
        this.p({ s: 'flare', x: u.x, y: 1.5, z: u.z, life: 0.45, size: 2, size1: 3.4, color: fire.main, alpha: 0.85, add: true, fadeOut: 0.3, delay: 0.1 });
        this.lift(u.x, u.z, fire.main);
      },
      星龍降臨: (u) => {
        const th = T.summoner;
        const [bx, bz] = [u.x - Math.sin(u.f) * 1.2, u.z - Math.cos(u.f) * 1.2];
        // a circle of summoning in the air behind the caster, and light pouring up through it
        this.p({ s: 'rune', x: bx, y: 2.6, z: bz, life: 1, size: 1.6 * RUNE, size1: 2.4 * RUNE, color: GOLD, alpha: 0.85, mode: 'flat', add: true, spin: 2.2, fadeIn: 0.15, fadeOut: 0.5 });
        this.column(bx, bz, 2.4, 8, th.main, 0.9, 0.6);
        this.column(bx, bz, 1, 9, GOLD, 0.7, 0.7, 0.1);
        this.bits(bx, 2.6, bz, 'mote', GOLD, th.main, 12, { speed: 3, up: 3, g: 0, size: 0.3, life: 0.8, spread: 0.8 });
        this.pop(bx, 3, bz, 0.4, 2.4, GOLD, 0.45, 0.8, 0.15);
      },
      靈光閃耀: (u) => {
        const th = T.summoner;
        this.p({ s: 'flare', x: u.x, y: 2.2, z: u.z, life: 0.5, size: 2.6, size1: 4.5, color: th.hot, alpha: 0.85, add: true, fadeOut: 0.3 });
        this.rally(u, 20, PALE, (x, z) => this.arrows(x, 1, z, th.main, true, 4));
      },
      喚魂術: (u) => raise(u, T.summoner),
      靈盾: (u) => selfShield(u, T.summoner.main, 1.1),

      // ---------------------------------------------------------------- everyone
      疾走: (u) => {
        this.dust(u.x, u.z, 4);
        for (let k = 0; k < this.n(8, 4); k++) {
          const a = rnd(0, TAU);
          this.p({ s: 'streak', x: u.x + Math.cos(a) * 0.5, y: rnd(0.1, 0.5), z: u.z + Math.sin(a) * 0.5, vx: -Math.sin(u.f) * 5, vy: rnd(0.5, 1.5), vz: -Math.cos(u.f) * 5, life: rnd(0.2, 0.32), size: 0.12, stretch: 9, color: WHITE, alpha: 0.8, mode: 'stretch', add: true, fadeOut: 0.4 });
        }
        this.arrows(u.x, 0.7, u.z, WHITE, true, 3, 0.45);
        this.wake(u, 0.6, PALE);
      },
    };
  }

  /** A skill without a recipe of its own (a new one): each of its steps in the job's colours. */
  private plain(u: Use): void {
    const th = THEMES[u.job];
    for (const fx of u.fxs) {
      switch (fx.k) {
        case 'hit': {
          if (u.skill.range > 5) this.fly(u, { head: 'glow', size: 0.5, color: th.main, core: th.hot, trail: 'mote', trailColor: th.main, trailSize: 0.24 }, (at) => this.hit(u, at, th, 1));
          else {
            const at = this.hitAt(u);
            if (at) this.slash(at, th, 1.7, rnd(-0.8, 0.8));
            this.blow(u, th, 1);
          }
          break;
        }
        case 'circle': {
          const t = fx.at === 'me' ? { x: u.x, z: u.z } : u.to?.();
          if (!t) break;
          this.areaCircle(t.x, t.z, fx.r);
          this.bits(t.x, 0.8, t.z, th.bit, th.main, th.hot, 8 + fx.r, { speed: fx.r, up: 3, spread: fx.r * 0.3 });
          break;
        }
        case 'cone':
          this.areaFan(u.x, u.z, u.f, fx.r, fx.deg);
          this.sweep(u.x, u.z, u.f, fx.r, fx.deg, th);
          break;
        case 'line':
          this.areaLine(u.x, u.z, u.f, fx.len, fx.w);
          this.pierce(u.x, u.z, u.f, fx.len, th);
          break;
        case 'buff':
          if (fx.who === 'party') this.rally(u, fx.r ?? 99, PALE, (x, z) => this.arrows(x, 1, z, th.main, true, 4));
          else if (fx.who === 'target') {
            const t = u.to?.();
            if (t) this.lift(t.x, t.z, th.main);
          } else this.lift(u.x, u.z, th.main);
          break;
        case 'partyHeal':
          this.rally(u, fx.r, HEAL, () => undefined);
          break;
        case 'partyShield':
          this.rally(u, fx.r, PALE, (x, z) => this.shell(x, z, th.main, 0.75));
          break;
        case 'shield': {
          const t = u.to?.();
          if (t) this.shell(t.x, t.z, th.main);
          break;
        }
        case 'selfShield':
          this.shell(u.x, u.z, th.main);
          break;
        case 'provoke':
          this.provoke(u);
          break;
        case 'debuff':
          this.weaken(u, CURSE);
          break;
        case 'dash':
        case 'leap':
          this.dust(u.x, u.z, 3);
          this.wake(u, fx.dur + 0.1, th.main);
          break;
        case 'toAlly':
        case 'toZone':
          this.blink(u, th.main, fx.dur);
          break;
        case 'zone':
          this.zoneUp(u.x, u.z, fx.r, th.main, th.bit);
          break;
        case 'raise': {
          const t = u.to?.();
          if (t) this.link(this.hand(u, 1.4), { x: t.x, y: 0.5, z: t.z }, th.main, 12, 0.35);
          break;
        }
        default:
          break;
      }
    }
  }

  // ------------------------------------------------------------------ from the fight

  /**
   * A skill went off. Returns what its hit will be drawn from: the caller fills it in from the damage
   * events of the same moment (critical, direct, positional).
   */
  use(u: Use): Blow {
    const blow: Blow = { crit: false, direct: false };
    u.blow = blow;
    if (u.amount <= 0) return blow;
    this.amt = u.amount;
    const recipe = this.recipes[u.skill.name];
    if (recipe) recipe(u);
    else this.plain(u);
    return blow;
  }

  /** Someone was healed (not the ticks of a heal over time): `share` of their max HP. */
  heal(x: number, z: number, share: number, crit: boolean, amount: number): void {
    if (amount <= 0) return;
    this.amt = amount;
    if (share < 0.03) {
      // a trickle (blood drawn by 嗜血): a mote or two
      this.bits(x, 1.2, z, 'plus', HEAL, WHITE, 1, { speed: 0.6, up: 1.5, g: 0, size: 0.2, life: 0.6 });
      return;
    }
    this.mend(x, z, 0.6 + share * 2.2, crit);
  }

  /** Someone was raised: feathers come down round the light they stand up in. */
  raise(x: number, z: number, amount: number): void {
    if (amount <= 0) return;
    this.amt = amount;
    this.fall(x, z, 'feather', WHITE, 7, { sway: true, time: 1, size: 0.42, spread: 1 });
    this.ground(x, z, 0.3, 1.6, GOLD, 0.6, 0.8);
    this.arrows(x, 0.8, z, GOLD, true, 4);
  }

  /** 星龍's breath from its mouth to the target; the last one is the blast of 星龍焰 (8 m). */
  pet(from: At, to: () => At | null, reach: number, last: boolean, amount: number): void {
    if (amount <= 0) return;
    this.amt = amount;
    const th = THEMES.summoner;
    const u = { x: from.x, z: from.z, reach };
    const end = () => this.aim(u, to());
    const first = end();
    if (!first) return;
    const d = Math.hypot(first.x - from.x, first.y - from.y, first.z - from.z);
    this.flights.push({
      amt: amount,
      shot: { head: 'flare', size: last ? 1.8 : 1.1, color: GOLD, core: th.main, trail: 'flame', trailColor: last ? GOLD : th.main, trailSize: last ? 0.6 : 0.4, per: 5 },
      from,
      to: end,
      end: first,
      px: from.x,
      py: from.y,
      pz: from.z,
      t: 0,
      dur: Math.max(0.12, (d / 10) * 0.28),
      owed: 0,
      done: (at) => {
        this.glint(at.x, at.y, at.z, last ? 3 : 1.4, GOLD, 0.24, 0.9);
        this.sparks(at.x, at.y, at.z, th.main, last ? 16 : 8, 7, 0.4);
        if (!last) return;
        const t = to() ?? at;
        this.areaCircle(t.x, t.z, 8);
        this.blaze(t.x, t.z, 8, GOLD, th.main, false);
        this.pop(t.x, 1.5, t.z, 1, 6, GOLD, 0.36, 0.7);
      },
    });
  }

  /**
   * A player is casting: called every frame for each one. Light gathers at their hands over a turning rune;
   * `k` how far the cast is (0–1). `lb`: a Limit Break being readied, bigger.
   */
  casting(id: string, job: JobId, x: number, z: number, f: number, k: number, dt: number, amount: number, lb = false): void {
    if (amount <= 0) return;
    this.amt = amount;
    const th = THEMES[job];
    let c = this.casts.get(id);
    if (!c) this.casts.set(id, (c = { owed: 0, rune: -9, seen: 0 }));
    c.seen = this.time;
    const big = lb ? 1.9 : 1;
    const [hx, hy, hz] = [x + Math.sin(f) * 0.45, 1.3, z + Math.cos(f) * 0.45];
    // the rune: a new one fades in as the last fades out
    if (this.time - c.rune > 0.42) {
      c.rune = this.time;
      this.p({ s: 'rune', x, y: 0.1, z, life: 0.85, size: 1.05 * big * RUNE, color: PALE, alpha: lb ? 0.75 : 0.5, mode: 'flat', add: true, rot: this.time * 1.3, spin: 1.3, fadeIn: 0.45, fadeOut: 0.55 });
      // (pale: a job's own colour on the floor could pass for one of the boss's)
      if (lb) this.ground(x, z, 2.6, 0.4, PALE, 0.42, 0.7);
    }
    // light drawn in to the hands, faster as the cast nears its end
    c.owed = Math.min(6, c.owed + (7 + 10 * k) * big * dt * this.vfx.particles.density * amount);
    while (c.owed >= 1) {
      c.owed--;
      const a = rnd(0, TAU);
      const d = rnd(0.8, 1.3) * big;
      const [sx, sy, sz] = [hx + Math.cos(a) * d, hy + rnd(-0.9, 0.9), hz + Math.sin(a) * d];
      const time = rnd(0.3, 0.45);
      this.p({ s: lb && Math.random() < 0.4 ? 'streak' : 'mote', x: sx, y: sy, z: sz, vx: (hx - sx) / time, vy: (hy - sy) / time, vz: (hz - sz) / time, life: time, size: rnd(0.2, 0.32), size1: 0.08, stretch: 6, color: Math.random() < 0.5 ? th.main : th.hot, mode: lb ? 'stretch' : 'bill', add: true, fadeIn: 0.3, fadeOut: 0.8 });
    }
    this.p({ s: 'glow', x: hx, y: hy, z: hz, life: Math.max(0.05, dt * 2), size: (0.35 + 0.5 * k) * big, color: th.main, alpha: 0.5 + 0.3 * k, add: true, fadeOut: 0.5 });
  }

  /** The circles players stand in (星界領域, 魔力湧泉): what rises in them, every frame. */
  zones(list: readonly { x: number; z: number; r: number; ley: boolean }[], dt: number, amount: number): void {
    if (!list.length || amount <= 0) return;
    this.amt = amount;
    this.zoneOwed = Math.min(8, this.zoneOwed + list.length * 5 * dt * this.vfx.particles.density * amount);
    while (this.zoneOwed >= 1) {
      this.zoneOwed--;
      const zn = list[Math.floor(Math.random() * list.length)]!;
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * zn.r * 0.95;
      const color = zn.ley ? LEY : SANCTUARY;
      this.p({ s: zn.ley ? 'mote' : Math.random() < 0.5 ? 'plus' : 'spark', x: zn.x + Math.cos(a) * d, y: 0.15, z: zn.z + Math.sin(a) * d, vy: rnd(0.7, 1.5), life: rnd(0.8, 1.3), size: rnd(0.16, 0.28), color: Math.random() < 0.6 ? color : WHITE, alpha: 0.85, add: true, rot: rnd(0, TAU), fadeIn: 0.2, fadeOut: 0.5 });
    }
  }

  /**
   * A Limit Break went off. tank 鋼鐵誓約: a wall of shields round the caster and one on everybody; healer
   * 黎明讚歌: dawn over the whole floor, light on everybody; dps 破軍一擊: a blade of light from the sky on
   * `at` (8 m).
   */
  limit(role: Role, o: { x: number; z: number; party: readonly { x: number; z: number }[]; size: number; at?: { x: number; z: number } | null; r?: number; mine: boolean }, amount: number): void {
    // a Limit Break is the whole party's: never hidden, only thinner
    this.amt = Math.max(0.5, amount);
    if (role === 'tank') {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU;
        this.p({ s: 'hex', x: o.x + Math.cos(a) * 4.5, y: 1.4 + (k % 2) * 1.5, z: o.z + Math.sin(a) * 4.5, life: 1.1, size: 1.4, size1: 2.6, color: k % 3 ? GOLD : WHITE, alpha: 0.9, add: true, fadeIn: 0.12, fadeOut: 0.5, delay: k * 0.03 });
      }
      for (let k = 0; k < 3; k++) this.p({ s: 'ring', x: o.x, y: 1 + k * 1.1, z: o.z, life: 0.9, size: 1 * RING, size1: (9 - k * 1.5) * RING, color: k ? GOLD : WHITE, alpha: 0.8, mode: 'flat', add: true, fadeOut: 0.4, delay: k * 0.08 });
      this.column(o.x, o.z, 3.5, 10, GOLD, 0.9, 0.6);
      this.sparks(o.x, 1.5, o.z, GOLD, 30, 10, 0.7, 0.8);
      for (const p of o.party) this.later(0.25, () => this.shell(p.x, p.z, GOLD, 1.3));
      this.onFlash(GOLD, 0.28);
      this.onShake(0.3, o.x, o.z);
      return;
    }
    if (role === 'healer') {
      // dawn: light spreading over the floor, feathers coming down everywhere
      this.p({ s: 'halo', x: o.x, y: 0.1, z: o.z, life: 1.3, size: 4, size1: o.size * 4.2, color: 0xfff3c0, alpha: 0.4, mode: 'flat', add: true, fadeIn: 0.1, fadeOut: 0.4 });
      this.p({ s: 'wave', x: o.x, y: 0.11, z: o.z, life: 1, size: 2 * WAVE, size1: o.size * 1.6 * WAVE, color: GOLD, alpha: 0.5, mode: 'flat', add: true, fadeOut: 0.4 });
      this.column(o.x, o.z, 4, 14, 0xfff3c0, 1.2, 0.6);
      this.p({ s: 'flare', x: o.x, y: 4, z: o.z, life: 1, size: 5, size1: 10, color: WHITE, alpha: 0.85, add: true, fadeOut: 0.3 });
      for (let k = 0; k < this.n(46, 18); k++) {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * o.size;
        this.p({ s: 'feather', x: Math.cos(a) * d, y: rnd(5, 9), z: Math.sin(a) * d, vx: rnd(-0.5, 0.5), vy: -rnd(1.8, 3), vz: rnd(-0.5, 0.5), life: rnd(1.8, 2.6), size: rnd(0.35, 0.55), color: k % 3 ? WHITE : GOLD, add: true, rot: rnd(0, TAU), spin: rnd(-2, 2), fadeIn: 0.1, fadeOut: 0.7, delay: rnd(0, 0.6) });
      }
      for (const p of o.party) {
        this.later(0.2 + Math.random() * 0.2, () => {
          this.column(p.x, p.z, 1.8, 9, GOLD, 1.1, 0.7);
          this.mend(p.x, p.z, 1.6, true);
        });
      }
      this.onFlash(0xfff3c0, 0.3);
      return;
    }
    const at = o.at;
    if (!at) return;
    const r = o.r ?? 8;
    // 破軍一擊: a blade of light comes down, the floor bursts under it
    this.column(at.x, at.z, 1.2, 22, WHITE, 0.22, 1);
    this.later(0.12, () => {
      this.column(at.x, at.z, 4.5, 20, AREA_HOT, 0.6, 0.95);
      this.column(at.x, at.z, 8, 16, AREA, 0.75, 0.5);
      this.areaCircle(at.x, at.z, r);
      for (let k = 0; k < 3; k++) this.ground(at.x, at.z, 1, r * (1.1 + k * 0.45), k ? AREA_HOT : WHITE, 0.5 + k * 0.12, 0.8, k * 0.07);
      this.p({ s: 'flare', x: at.x, y: 2.5, z: at.z, life: 0.5, size: 8, size1: 16, color: WHITE, alpha: 0.95, add: true, fadeOut: 0.25 });
      this.sparks(at.x, 1.2, at.z, AREA_HOT, 44, 16, 0.7, 0.7);
      this.bits(at.x, 0.4, at.z, 'chunk', 0x6a7488, 0x3a4050, 16, { paint: true, speed: 9, up: 9, g: 15, size: 0.5, spread: 2.5, life: 1 });
      this.pop(at.x, 2, at.z, 1, r, WHITE, 0.4, 0.7);
      for (let k = 0; k < this.n(5, 3); k++) {
        const a = rnd(0, TAU);
        this.p({ s: 'smoke', x: at.x + Math.cos(a) * rnd(1, 4), y: 1, z: at.z + Math.sin(a) * rnd(1, 4), vy: rnd(1, 2), life: rnd(1, 1.6), size: 1.5, size1: rnd(3, 4.5), color: 0x8a94a8, alpha: 0.28, rot: rnd(0, TAU), fadeIn: 0.15, fadeOut: 0.3, delay: 0.15 });
      }
      this.p({ s: 'scorch', x: at.x, y: 0.07, z: at.z, life: 2.4, size: r * 1.3, color: 0x10141c, alpha: 0.4, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.05, fadeOut: 0.45 });
      this.onFlash(AREA_HOT, 0.4);
      this.onShake(0.8, at.x, at.z);
    });
  }

  /** Every frame: `time` the effect clock in seconds (the one Vfx.update gets). */
  update(dt: number, time: number): void {
    this.time = time;
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= time);
      if (due.length) {
        this.timers = this.timers.filter((t) => t.at > time);
        for (const t of due) {
          this.amt = t.amt;
          t.run();
        }
      }
    }
    this.stepFlights(dt);
    this.stepWakes(dt);
    if (this.casts.size) for (const [id, c] of this.casts) if (time - c.seen > 1) this.casts.delete(id);
  }

  /** Drops what is under way (the effect gallery, between two pictures). */
  clear(): void {
    this.flights.length = 0;
    this.wakes.length = 0;
    this.timers = [];
    this.casts.clear();
    this.zoneOwed = 0;
  }
}

/** How much of other players' skill effects to draw: the setting 其他人的技能特效. */
export type Others = 'all' | 'lite' | 'off';
export const OTHERS_AMOUNT: Readonly<Record<Others, number>> = { all: 1, lite: 0.4, off: 0 };
