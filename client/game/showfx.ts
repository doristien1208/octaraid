import { FOES } from '../../shared/bosses/foes';
import { ultimate } from '../../shared/bosses/ultimate';
import type { Sprite } from './atlas';
import { ASCENT, ASCENT_HIGH, METEORS, REWIND, entranceOf, holdOf } from './entrance';
import type { Puff } from './particles';
import { elementOf, type Element, type Vfx } from './vfx';

type Spot = { x: number; z: number };

/** What a boss's show is made of, by its element (the same colours as its attacks in vfx.ts). */
interface Look {
  /** the brightest light (pale: the only one of the three that may lie on the floor when nothing hits there) */
  hot: number;
  main: number;
  deep: number;
  /** what flies off it: the sprite, light or paint, its two colours */
  bit: Sprite;
  bitAdd: boolean;
  bits: readonly [number, number];
  /** the dust it raises (null: none) and the smoke it gives off when it is hurt */
  dust: number | null;
  smoke: number;
}

const LOOKS: Readonly<Record<Element, Look>> = {
  rock: { hot: 0xfff0c8, main: 0xe0a05a, deep: 0x7a5230, bit: 'chunk', bitAdd: false, bits: [0x8f6038, 0x5c3d24], dust: 0xcdb190, smoke: 0xa88c6c },
  ice: { hot: 0xffffff, main: 0x8fe3ff, deep: 0x3f8fd8, bit: 'shard', bitAdd: true, bits: [0x8fe3ff, 0xffffff], dust: 0xe6f8ff, smoke: 0xd6ecf8 },
  bolt: { hot: 0xffffff, main: 0xfff27a, deep: 0x6aa8ff, bit: 'spark', bitAdd: true, bits: [0xfff27a, 0xffffff], dust: null, smoke: 0x2c2f38 },
  fire: { hot: 0xfff4b8, main: 0xff7a2a, deep: 0xc22a0c, bit: 'flame', bitAdd: true, bits: [0xff7a2a, 0xfff4b8], dust: 0x2a2220, smoke: 0x2a2220 },
  mercury: { hot: 0xffffff, main: 0xc4d4ec, deep: 0x7088b0, bit: 'drop', bitAdd: false, bits: [0xe6eefc, 0x9db2d6], dust: null, smoke: 0xb8c6dc },
  holy: { hot: 0xffffff, main: 0xffe58a, deep: 0xffb03b, bit: 'mote', bitAdd: true, bits: [0xffe58a, 0xffffff], dust: null, smoke: 0xfff0c0 },
  void: { hot: 0xf4dcff, main: 0xa55cff, deep: 0x4a1a80, bit: 'shard', bitAdd: true, bits: [0xa55cff, 0xf4dcff], dust: 0x1c1028, smoke: 0x2a1840 },
  arc: { hot: 0xffffff, main: 0xd9a6ff, deep: 0xff7a2a, bit: 'spark', bitAdd: true, bits: [0xd9a6ff, 0xffb070], dust: null, smoke: 0x2c2634 },
};

/** how big a sprite must be drawn for its ring (its rim, its side) to be 1 m from its middle */
const WAVE = 2.48;
const RING = 2.67;
const RUNE = 2.37;
const GEAR = 2.56;
const SQUARE = 2.78;
const DISC = 2.29;

const WHITE = 0xffffff;
/** pale light that can lie on the floor without passing for a telegraph */
const PALE = 0xdfeaff;
const PALE_GOLD = 0xffe9a8;
const PALE_ICE = 0xcdeeff;
const PALE_VIOLET = 0xe6d2ff;
const GOLD = 0xffe08a;
/** stopped time: the colour of the freeze telegraphs, paler */
const STILL = 0xbff4ff;
const FIRE = 0xff7a2a;
const ICE = 0x8fe3ff;

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** the rotation that makes a flat sprite's top point along the facing f */
const along = (f: number) => f + Math.PI;

/** how long 時間停止 holds everyone (the `freeze` of its mechanic in shared/bosses/ultimate.ts), s */
const FREEZE = 3;

type Wind = 'quake' | 'zero' | 'storm' | 'pulse' | 'cannon' | 'vortex' | 'holy' | 'clock' | 'doom';
type Hit = 'quake' | 'zero' | 'storm' | 'pulse' | 'cannon' | 'vortex' | 'kick' | 'holy' | 'stop' | 'doom';

interface Show {
  /** the build-up while it is cast */
  wind?: Wind;
  /** what it looks like when it goes off */
  hit?: Hit;
  /** how tall the enemy that casts it is, m (what gathers above it gathers above its head) */
  tall: number;
  /** nothing says when it lands (an enrage ends the fight, time simply stops): the build-up ends in the blast by itself */
  auto?: boolean;
  /** two cores' worth: fire and ice together */
  duo?: boolean;
}

/**
 * The moves with a show of their own, by the name on the cast bar. The signature moves of the plan
 * (大地震, 絕對零度, 過載脈衝, 終焉砲, 大聖光, 時間停止) and each boss's other raid-wide; then every enrage.
 */
const SHOWS: Readonly<Record<string, Show>> = {
  // 崩岩巨像
  大地震: { wind: 'quake', hit: 'quake', tall: 6 },
  // 霜冠魔女 (零度連鎖 is the same line of sight with tethers on top)
  絕對零度: { wind: 'zero', hit: 'zero', tall: 4.5 },
  零度連鎖: { wind: 'zero', hit: 'zero', tall: 4.5 },
  冰晶風暴: { wind: 'storm', hit: 'storm', tall: 4.5 },
  // 守門機兵
  過載脈衝: { wind: 'pulse', hit: 'pulse', tall: 5.2 },
  // 雙極機神
  雙極光砲: { wind: 'cannon', hit: 'cannon', tall: 6 },
  // 時律機神殿
  漩渦: { wind: 'vortex', hit: 'vortex', tall: 5.2 },
  凍核踢擊: { hit: 'kick', tall: 3.9 },
  大聖光: { wind: 'holy', hit: 'holy', tall: 6.4 },
  時間停止: { wind: 'clock', hit: 'stop', tall: 6, auto: true },
  // the enrages
  天崩地裂: { wind: 'doom', hit: 'doom', tall: 6, auto: true },
  永凍之冬: { wind: 'doom', hit: 'doom', tall: 4.5, auto: true },
  全開火: { wind: 'doom', hit: 'doom', tall: 5.2, auto: true },
  終焉砲: { wind: 'doom', hit: 'doom', tall: 5, auto: true, duo: true },
  終焉漩渦: { wind: 'doom', hit: 'doom', tall: 5.2, auto: true },
  雙核終焉: { wind: 'doom', hit: 'doom', tall: 3.9, auto: true, duo: true },
  時律裁決: { wind: 'doom', hit: 'doom', tall: 6, auto: true },
  '時間牢獄・終焉': { wind: 'doom', hit: 'doom', tall: 6.8, auto: true },
  // one of two bosses that must fall together is down: the other's last cast (its landing has its own event)
  同歸於盡: { wind: 'doom', tall: 3.9 },
};

/** The names windup() and signature() answer to (for the effect gallery). */
export const SHOW_NAMES: { readonly windup: readonly string[]; readonly signature: readonly string[] } = {
  windup: Object.keys(SHOWS).filter((n) => SHOWS[n]!.wind),
  signature: Object.keys(SHOWS).filter((n) => SHOWS[n]!.hit),
};

/** A build-up under way. */
interface Act {
  name: string;
  wind: Wind;
  show: Show;
  /** read every frame: a boss may be dragged about while it casts */
  at: Spot;
  el: Element;
  t0: number;
  dur: number;
  size: number;
  /** particles owed, the next beat, an angle: whatever the build-up keeps */
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface Timer {
  at: number;
  run: () => void;
  /** part of a boss's fall (a change of stage takes over from it) */
  fall: boolean;
}

/** A boss that is nearly down: the smoke it owes, when it next spits sparks. */
interface Hurt {
  owed: number;
  burst: number;
  seen: number;
}

let STAGES: ReturnType<typeof ultimate>['stages'] | null = null;
/** The ultimate's stages (which are intermissions, which is the last), read once from its script. */
function stages(): NonNullable<ReturnType<typeof ultimate>['stages']> {
  STAGES ??= ultimate().stages ?? [];
  return STAGES ?? [];
}

/**
 * The big moments of a fight (v0.9.2, the last part of the effects plan): each boss's signature move with
 * its build-up while it is cast, the enrages, the ultimate going from one stage to the next, an enemy
 * falling, and a boss that is nearly down giving off smoke and sparks.
 *
 * Everything is particles of the effect engine (particles.ts), so nothing here costs a draw call or builds
 * a shader. A boss's own colours lie on the floor only in the moment its attack hits there; build-ups,
 * changes of stage and falls put only pale light on the floor and keep their colours in the air, and
 * nothing that covers the floor lasts longer than a blink unless it is thin or faint.
 */
export class ShowFx {
  /** the camera should shake: how much (0–1) and where it happened */
  onShake: (amount: number, x: number, z: number) => void = () => {};
  /** the whole screen flashes */
  onFlash: (color: number, amount: number) => void = () => {};
  private time = 0;
  private readonly scratch: Puff = { s: 'dot', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 1, size1: 1, color: WHITE, alpha: 1, mode: 'bill', add: true, rot: 0, spin: 0, g: 0, drag: 0, stretch: 1, fadeIn: 0, fadeOut: 0.5, delay: 0 };
  private readonly acts: Act[] = [];
  private readonly timers: Timer[] = [];
  /** what is drawn every frame for a while (a stage's entrance): since when, for how long */
  private readonly scenes: { t0: number; secs: number; run: (t: number, dt: number) => void }[] = [];
  /** when each show last went off (a second hit soon after is an aftershock; one that went off by itself is not drawn twice) */
  private readonly lastHit = new Map<string, number>();
  private readonly hurt = new Map<string, Hurt>();
  private sweepAt = 0;
  private readonly sweep = (h: Hurt, id: string): void => {
    if (this.time - h.seen > 3) this.hurt.delete(id);
  };
  /** when the ultimate last changed stage */
  private changedAt = -100;
  /** timers made now belong to a boss's fall */
  private falling = false;
  /** 時間停止: how the clockwork under the boss stood when it was last drawn (the freeze holds it there) */
  private gearAt = 0;
  private gearTurn = 0;
  private gearBase = 0;
  /** the dust hanging in stopped time: where each mote is, to let it fall when time starts again */
  private readonly hung = new Float32Array(96 * 3);
  private hungCount = 0;

  constructor(private readonly vfx: Vfx) {}

  // ------------------------------------------------------------------ the basics

  private p(o: Puff): void {
    this.vfx.emit(o);
  }

  /** How many of `count` particles this picture quality shows. */
  private n(count: number, min = 1): number {
    return Math.max(min, Math.round(count * this.vfx.particles.density));
  }

  /** The next particle of something drawn every frame, plain light: set what differs, then fire(). One object is used again and again. */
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
    p.add = true;
    p.rot = p.spin = p.g = p.drag = 0;
    p.stretch = 1;
    p.fadeIn = 0;
    p.fadeOut = 0.5;
    p.delay = 0;
    return p;
  }

  private fire(): void {
    this.vfx.emit(this.scratch);
  }

  /** Runs `run` in `delay` seconds. */
  private later(delay: number, run: () => void): void {
    this.timers.push({ at: this.time + delay, run, fall: this.falling });
  }

  /** The colour of a crack in this floor. */
  private get split(): number {
    return this.vfx.bright ? 0x2f6fa8 : 0x2e1c10;
  }

  /** A flash of light lying on the floor. */
  private flash(x: number, z: number, r: number, color: number, alpha = 0.9, life = 0.28, delay = 0): void {
    this.p({ s: 'glow', x, y: 0.12, z, life, size: r * 2.6, size1: r * 3.1, color, alpha, mode: 'flat', add: true, fadeOut: 0.1, delay });
  }

  /** A broad ring racing out over the floor from r0 to r1. */
  private shock(x: number, z: number, r0: number, r1: number, color: number, life = 0.5, alpha = 0.85, delay = 0): void {
    this.p({ s: 'wave', x, y: 0.1, z, life, size: r0 * WAVE, size1: r1 * WAVE, color, alpha, mode: 'flat', add: true, fadeOut: 0.35, delay });
  }

  /** A thin ring from r0 to r1, on the floor or lying level at height y. */
  private ring(x: number, z: number, r0: number, r1: number, color: number, life = 0.4, alpha = 0.9, delay = 0, y = 0.1): void {
    this.p({ s: 'ring', x, y, z, life, size: r0 * RING, size1: r1 * RING, color, alpha, mode: 'flat', add: true, fadeIn: 0.1, fadeOut: 0.3, delay });
  }

  /** A column of light standing on (x, z). */
  private column(x: number, z: number, w: number, h: number, color: number, life = 0.4, alpha = 0.85, delay = 0, fadeIn = 0.08, fadeOut = 0.25, w1 = w * 0.5): void {
    this.p({ s: 'beam', x, y: 0, z, life, size: w, size1: w1, stretch: h / w, color, alpha, mode: 'up', add: true, fadeIn, fadeOut, delay });
  }

  /** A soft ball of light in the air. */
  private glint(x: number, y: number, z: number, size: number, color: number, life = 0.2, alpha = 0.85, delay = 0): void {
    this.p({ s: 'glow', x, y, z, life, size, size1: size * 1.5, color, alpha, add: true, fadeOut: 0.15, delay });
  }

  /** Sparks flying out from a point, drawn out along their way. */
  private sparks(x: number, y: number, z: number, color: number, count: number, speed = 7, life = 0.4, up = 0.5, delay = 0): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const v = rnd(0.45, 1) * speed;
      this.p({ s: 'streak', x, y, z, vx: Math.cos(a) * v, vy: rnd(-0.2, 1) * up * speed, vz: Math.sin(a) * v, life: rnd(0.6, 1.2) * life, size: rnd(0.1, 0.18), size1: 0.03, stretch: 5, color, mode: 'stretch', add: true, g: 9, drag: 2.2, fadeOut: 0.4, delay });
    }
  }

  /** What the element is made of, thrown up from somewhere in a disc of radius r round (x, y, z). */
  private bits(x: number, y: number, z: number, r: number, look: Look, count: number, power = 1, delay = 0): void {
    const flame = look.bit === 'flame';
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      const out = rnd(0.8, 3.6) * power;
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
        color: look.bits[Math.random() < 0.4 ? 1 : 0],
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

  /** Dust or smoke rolling up and thinning out, from somewhere in a disc of radius r. */
  private dust(x: number, z: number, r: number, color: number, count: number, alpha = 0.34, delay = 0, y = 0.6): void {
    for (let k = 0; k < this.n(count); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * r;
      this.p({ s: Math.random() < 0.5 ? 'smoke' : 'puff', x: x + Math.cos(a) * d, y: y + rnd(-0.3, 0.3), z: z + Math.sin(a) * d, vx: Math.cos(a) * rnd(0.3, 1.6), vy: rnd(0.5, 1.6), vz: Math.sin(a) * rnd(0.3, 1.6), life: rnd(0.9, 1.6), size: rnd(1, 1.7), size1: rnd(2.4, 3.6), color, alpha, rot: rnd(0, TAU), spin: rnd(-0.6, 0.6), drag: 1.2, fadeIn: 0.12, fadeOut: 0.3, delay });
    }
  }

  // ------------------------------------------------------------------ what the view calls

  /**
   * A boss began to cast `name` (the `bcast` event; `seconds` its length): the build-up of the moves that
   * have one. `at` is kept and read every frame, so give the boss's own position for the build-up to follow
   * it. False for a move without one.
   */
  windup(name: string, at: Spot, el: Element, seconds: number, size: number): boolean {
    const show = SHOWS[name];
    if (!show?.wind || !(seconds > 0.2)) return false;
    // one build-up per cast: the same move begun again replaces what was left of the last
    this.stop(name);
    this.acts.push({ name, wind: show.wind, show, at, el, t0: this.time, dur: seconds, size, a: 0, b: 0, c: 0, d: 0, e: rnd(0, TAU), f: 0 });
    return true;
  }

  /**
   * A boss's move went off (the `boss` event with m 'raidwide'): its own show. `party`: where the living
   * players stand. False for a move without one (draw the plain raid-wide then).
   */
  signature(name: string, at: Spot, el: Element, size: number, party: readonly Spot[]): boolean {
    const show = SHOWS[name];
    if (!show?.hit) return false;
    const last = this.lastHit.get(name) ?? -100;
    // it has just gone off by itself at the end of its build-up
    if (show.auto && this.time - last < 1.5) return true;
    this.stop(name);
    this.hit(name, show, at.x, at.z, el, size, party, this.time - last < 2.6);
    return true;
  }

  /** Ends the build-up of `name`, or all of them: a cast was cut short. What is in the air fades by itself in under a second. */
  stop(name?: string): void {
    for (let k = this.acts.length - 1; k >= 0; k--) if (name === undefined || this.acts[k]!.name === name) this.acts.splice(k, 1);
  }

  /** Drops everything under way (the effect gallery, between two pictures). */
  clear(): void {
    this.acts.length = 0;
    this.timers.length = 0;
    this.scenes.length = 0;
    this.lastHit.clear();
    this.hurt.clear();
    this.hungCount = 0;
    this.changedAt = -100;
  }

  update(dt: number, time: number): void {
    this.time = time;
    // timers a timer makes are looked at next frame
    for (let k = this.timers.length - 1; k >= 0; k--) {
      const t = this.timers[k]!;
      if (t.at > time) continue;
      this.timers.splice(k, 1);
      this.falling = t.fall;
      t.run();
      this.falling = false;
    }
    const step = Math.min(dt, 0.1);
    for (let k = this.acts.length - 1; k >= 0; k--) {
      const a = this.acts[k]!;
      const at = (time - a.t0) / a.dur;
      if (at >= 1) {
        this.acts.splice(k, 1);
        if (a.show.auto && a.show.hit) this.hit(a.name, a.show, a.at.x, a.at.z, a.el, a.size, NOBODY, false);
        continue;
      }
      this.wind(a, step, Math.max(0, at));
    }
    for (let k = this.scenes.length - 1; k >= 0; k--) {
      const sc = this.scenes[k]!;
      const t = time - sc.t0;
      if (t >= sc.secs) this.scenes.splice(k, 1);
      else sc.run(t, step);
    }
    if (time - this.sweepAt > 2) {
      this.sweepAt = time;
      this.hurt.forEach(this.sweep);
    }
  }

  dispose(): void {
    this.clear();
  }

  // ------------------------------------------------------------------ build-ups

  private wind(a: Act, dt: number, k: number): void {
    switch (a.wind) {
      case 'quake':
        return this.windQuake(a, dt, k);
      case 'zero':
        return this.windZero(a, dt, k);
      case 'storm':
        return this.windStorm(a, dt, k);
      case 'pulse':
        return this.windPulse(a, dt, k);
      case 'cannon':
        return this.windCannon(a, dt, k);
      case 'vortex':
        return this.windVortex(a, dt, k);
      case 'holy':
        return this.windHoly(a, dt, k);
      case 'clock':
        return this.windClock(a, dt, k);
      case 'doom':
        return this.windDoom(a, dt, k);
    }
  }

  /** 大地震: the floor trembles harder and harder, pebbles hop, cracks creep out from under the boss. */
  private windQuake(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    a.a += (6 + 24 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const ang = rnd(0, TAU);
      const r = rnd(2, Math.min(a.size * 0.85, 16));
      const p = this.puff('chunk', x + Math.cos(ang) * r, 0.1, z + Math.sin(ang) * r, rnd(0.35, 0.55), rnd(0.14, 0.28), look.bits[Math.random() < 0.5 ? 0 : 1]);
      p.add = false;
      p.vy = rnd(2, 4) * (0.6 + 0.6 * k);
      p.g = 14;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-8, 8);
      p.fadeOut = 0.7;
      this.fire();
    }
    a.b += (2 + 8 * k) * n;
    while (a.b >= 1) {
      a.b--;
      const ang = rnd(0, TAU);
      const r = rnd(1.5, 9);
      const p = this.puff('puff', x + Math.cos(ang) * r, 0.2, z + Math.sin(ang) * r, rnd(0.8, 1.1), 0.5, look.dust ?? 0xcdb190);
      p.add = false;
      p.size1 = rnd(1.2, 1.6);
      p.vy = rnd(0.5, 1);
      p.alpha = 0.2;
      p.fadeIn = 0.2;
      p.fadeOut = 0.4;
      this.fire();
    }
    // a beat: the cracks under it a little longer, the floor a little rougher
    a.c -= dt;
    if (a.c <= 0) {
      a.c = 0.45;
      const p = this.puff('crack', x, 0.06, z, 0.8, 3.5 + 10 * k, this.split);
      p.add = false;
      p.mode = 'flat';
      p.rot = a.e;
      p.alpha = 0.5;
      p.fadeIn = 0.3;
      p.fadeOut = 0.5;
      this.fire();
      this.onShake(0.05 + 0.22 * k, x, z);
    }
    // the last moments: dust drawn up round it as it lifts its fists
    if (k > 0.8) {
      a.d += 26 * n;
      while (a.d >= 1) {
        a.d--;
        const ang = rnd(0, TAU);
        const r = rnd(1.5, 4);
        const p = this.puff('streak', x + Math.cos(ang) * r, 0.1, z + Math.sin(ang) * r, rnd(0.3, 0.42), rnd(0.3, 0.5), look.dust ?? 0xcdb190);
        p.add = false;
        p.mode = 'up';
        p.stretch = 6;
        p.vy = rnd(5, 8);
        p.alpha = 0.55;
        p.fadeIn = 0.2;
        p.fadeOut = 0.4;
        this.fire();
      }
    }
  }

  /** 絕對零度: mist is drawn in along the floor and ice up into a cold star growing over her head. */
  private windZero(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    const top = a.show.tall + 1.6;
    a.a += (7 + 10 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const ang = rnd(0, TAU);
      const r = rnd(8, 16);
      const life = rnd(1.1, 1.6);
      const v = (r - 2) / life;
      const p = this.puff('puff', x + Math.cos(ang) * r, 0.25, z + Math.sin(ang) * r, life, rnd(1, 1.5), look.dust ?? 0xe6f8ff);
      p.add = false;
      p.size1 = 0.5;
      p.vx = -Math.cos(ang) * v;
      p.vz = -Math.sin(ang) * v;
      p.alpha = 0.17;
      p.fadeIn = 0.25;
      p.fadeOut = 0.6;
      this.fire();
    }
    a.b += (5 + 14 * k) * n;
    while (a.b >= 1) {
      a.b--;
      const ang = rnd(0, TAU);
      const r = rnd(2, 6);
      const y = rnd(0.4, 3);
      const life = rnd(0.6, 0.95);
      const p = this.puff(Math.random() < 0.6 ? 'flake' : 'shard', x + Math.cos(ang) * r, y, z + Math.sin(ang) * r, life, rnd(0.28, 0.5), Math.random() < 0.5 ? look.main : look.hot);
      p.size1 = 0.1;
      p.vx = (-Math.cos(ang) * r) / life;
      p.vy = (top - y) / life;
      p.vz = (-Math.sin(ang) * r) / life;
      p.spin = rnd(-3, 3);
      p.fadeIn = 0.15;
      p.fadeOut = 0.7;
      this.fire();
    }
    a.c -= dt;
    if (a.c <= 0) {
      a.c = 0.22;
      a.e += 0.3;
      const swell = k > 0.9 ? 1.5 : 1;
      let p = this.puff('glow', x, top, z, 0.42, (1.4 + 3.6 * k) * swell, look.main);
      p.alpha = 0.45 + 0.35 * k;
      this.fire();
      p = this.puff('glow', x, top, z, 0.42, (0.7 + 1.8 * k) * swell, look.hot);
      p.alpha = 0.8;
      this.fire();
      p = this.puff('spark', x, top, z, 0.42, (2 + 5 * k) * swell, look.hot);
      p.rot = a.e;
      p.alpha = 0.75;
      this.fire();
    }
    // a thin ring closing on her over the floor, sooner each time
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 1.3 - 0.8 * k;
      const p = this.puff('ring', x, 0.09, z, 0.55, 11 * RING, PALE_ICE);
      p.size1 = 2 * RING;
      p.mode = 'flat';
      p.alpha = 0.45;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  /** 冰晶風暴: splinters of ice circle her faster and faster. */
  private windStorm(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    a.a += (8 + 14 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const ang = rnd(0, TAU);
      const r = rnd(3.2, 5.4);
      const v = rnd(6, 9) * (0.7 + 0.6 * k);
      const p = this.puff('shard', x + Math.cos(ang) * r, rnd(0.8, 4.2), z + Math.sin(ang) * r, rnd(0.32, 0.46), rnd(0.2, 0.32), Math.random() < 0.5 ? look.main : look.hot);
      p.vx = -Math.sin(ang) * v;
      p.vz = Math.cos(ang) * v;
      p.mode = 'stretch';
      p.stretch = 3;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
    a.b += (3 + 6 * k) * n;
    while (a.b >= 1) {
      a.b--;
      const ang = rnd(0, TAU);
      const r = rnd(5, 10);
      const p = this.puff('flake', x + Math.cos(ang) * r, rnd(0.5, 3.5), z + Math.sin(ang) * r, rnd(0.7, 1), rnd(0.22, 0.36), look.hot);
      p.vx = -Math.cos(ang) * 2.5 - Math.sin(ang) * 3;
      p.vz = -Math.sin(ang) * 2.5 + Math.cos(ang) * 3;
      p.spin = rnd(-3, 3);
      p.alpha = 0.85;
      p.fadeIn = 0.2;
      p.fadeOut = 0.5;
      this.fire();
    }
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 1 - 0.55 * k;
      const p = this.puff('ring', x, 0.09, z, 0.5, 8 * RING, PALE_ICE);
      p.size1 = 2 * RING;
      p.mode = 'flat';
      p.alpha = 0.4;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  /** 過載脈衝: charge runs in along the joints of the floor, lightning plays over the machine, rings close on it ever faster. */
  private windPulse(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    const tile = a.size / 3;
    // charge along the joints, towards it (pale blue: nothing on the floor in its own yellow until it hits)
    a.a += (6 + 16 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const alongX = Math.random() < 0.5;
      const line = Math.round(rnd(-2.5, 2.5)) * tile;
      const from = rnd(5, 13) * (Math.random() < 0.5 ? -1 : 1);
      const px = alongX ? x + from : line;
      const pz = alongX ? line : z + from;
      const p = this.puff('streak', px, 0.08, pz, rnd(0.4, 0.55), 0.55, Math.random() < 0.5 ? 0xbfd8ff : 0xe4eeff);
      p.mode = 'flat';
      p.stretch = 3;
      p.rot = alongX ? Math.PI / 2 : 0;
      const v = -Math.sign(from) * rnd(7, 10);
      if (alongX) p.vx = v;
      else p.vz = v;
      p.alpha = 0.75;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
    // lightning over its body
    a.b += (3 + 14 * k) * n;
    while (a.b >= 1) {
      a.b--;
      const ang = rnd(0, TAU);
      const r = rnd(0.8, 2.8);
      const h = rnd(1.8, 3.6);
      const p = this.puff(Math.random() < 0.5 ? 'bolt' : 'fork', x + Math.cos(ang) * r, rnd(0.2, 2.5), z + Math.sin(ang) * r, rnd(0.08, 0.16), h * 0.55, Math.random() < 0.5 ? look.main : look.hot);
      p.mode = 'up';
      p.stretch = 1.8;
      p.fadeOut = 0.6;
      this.fire();
    }
    a.c += (4 + 10 * k) * n;
    while (a.c >= 1) {
      a.c--;
      const ang = rnd(0, TAU);
      const p = this.puff('streak', x + Math.cos(ang) * 1.2, rnd(1.5, a.show.tall * 0.8), z + Math.sin(ang) * 1.2, rnd(0.35, 0.5), rnd(0.09, 0.15), look.main);
      p.size1 = 0.03;
      p.vx = Math.cos(ang) * rnd(2, 5);
      p.vy = rnd(0, 3);
      p.vz = Math.sin(ang) * rnd(2, 5);
      p.mode = 'stretch';
      p.stretch = 5;
      p.g = 10;
      p.drag = 1.5;
      this.fire();
    }
    // its core glows through
    a.f -= dt;
    if (a.f <= 0) {
      a.f = 0.2;
      const p = this.puff('glow', x, a.show.tall * 0.55, z, 0.36, 1.6 + 2.8 * k, look.main);
      p.alpha = 0.35 + 0.4 * k;
      this.fire();
    }
    // rings closing on it, the beat quickening
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 0.85 - 0.6 * k;
      const p = this.puff('ring', x, 0.09, z, 0.42, 9 * RING, 0xbfd8ff);
      p.size1 = 1.5 * RING;
      p.mode = 'flat';
      p.alpha = 0.5;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  /** Light of `color` streaming into the point (x, top, z) from one side of it (`side` ±1), for what gathers there. */
  private stream(x: number, top: number, z: number, side: number, color: number, s: Sprite, k: number): void {
    const ang = (side > 0 ? 0 : Math.PI) + rnd(-1.1, 1.1);
    const r = rnd(4, 8);
    const y = rnd(0.5, top + 2);
    const life = rnd(0.5, 0.8);
    const p = this.puff(s, x + Math.cos(ang) * r, y, z + Math.sin(ang) * r, life, rnd(0.3, 0.5) * (0.8 + 0.4 * k), color);
    p.size1 = 0.12;
    p.vx = (-Math.cos(ang) * r) / life;
    p.vy = (top - y) / life;
    p.vz = (-Math.sin(ang) * r) / life;
    p.spin = rnd(-3, 3);
    p.fadeIn = 0.15;
    p.fadeOut = 0.75;
    this.fire();
  }

  /** What gathers over a boss's head, redrawn every fifth of a second: a ball of `main` with a core, bigger as k grows. */
  private orb(a: Act, dt: number, k: number, top: number, d: number, main: number, hot: number): void {
    a.f -= dt;
    if (a.f > 0) return;
    a.f = 0.2;
    const { x, z } = a.at;
    let p = this.puff('glow', x, top, z, 0.4, d * 1.9, main);
    p.alpha = 0.4 + 0.3 * k;
    this.fire();
    p = this.puff('glow', x, top, z, 0.4, d, hot);
    p.alpha = 0.85;
    this.fire();
    if (k > 0.55) {
      a.e += 0.5;
      p = this.puff('flare', x, top, z, 0.4, d * 3.2, hot);
      p.rot = a.e * 0.3;
      p.alpha = 0.5 * k;
      this.fire();
    }
  }

  /** 雙極光砲: its two cores pour fire and ice into one point over it. */
  private windCannon(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    const top = a.show.tall + 1.2;
    a.a += (7 + 16 * k) * n;
    while (a.a >= 1) {
      a.a--;
      this.stream(x, top, z, 1, Math.random() < 0.7 ? FIRE : 0xfff4b8, 'flame', k);
    }
    a.b += (7 + 16 * k) * n;
    while (a.b >= 1) {
      a.b--;
      this.stream(x, top, z, -1, Math.random() < 0.7 ? ICE : WHITE, 'flake', k);
    }
    this.orb(a, dt, k, top, 0.9 + 2.6 * k, look.main, look.hot);
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 1 - 0.6 * k;
      const p = this.puff('ring', x, 0.09, z, 0.5, 9 * RING, PALE_VIOLET);
      p.size1 = 2 * RING;
      p.mode = 'flat';
      p.alpha = 0.45;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  /** 漩渦: quicksilver spun round the core, closer and faster. */
  private windVortex(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    a.a += (14 + 26 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const ang = rnd(0, TAU);
      const r = rnd(3.5, 8.5) * (1 - 0.3 * k);
      const v = rnd(5, 8) * (0.7 + 0.7 * k);
      const p = this.puff('drop', x + Math.cos(ang) * r, rnd(0.3, 2.6), z + Math.sin(ang) * r, rnd(0.45, 0.7), rnd(0.3, 0.5), look.bits[Math.random() < 0.5 ? 0 : 1]);
      p.add = false;
      p.vx = -Math.sin(ang) * v - Math.cos(ang) * 1.5;
      p.vz = Math.cos(ang) * v - Math.sin(ang) * 1.5;
      p.mode = 'stretch';
      p.stretch = 2.4;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
    }
    // the floor's sheen turning under it
    a.c -= dt;
    if (a.c <= 0) {
      a.c = 0.24;
      a.e += 0.9 + 1.2 * k;
      for (let j = 0; j < 2; j++) {
        const p = this.puff('arc', x, 0.09, z, 0.5, 26 - 6 * k, PALE);
        p.size1 = 16 - 5 * k;
        p.mode = 'flat';
        p.rot = a.e + j * Math.PI;
        p.spin = 3 + 5 * k;
        p.alpha = 0.34 + 0.3 * k;
        p.fadeIn = 0.3;
        p.fadeOut = 0.6;
        this.fire();
      }
    }
  }

  /** 大聖光: a great circle turns in the air over it, light rises from the floor to meet it. */
  private windHoly(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    const top = a.show.tall + 2.4;
    a.c -= dt;
    if (a.c <= 0) {
      a.c = 0.3;
      const r = 3 + 1.6 * k;
      let p = this.puff('rune', x, top, z, 0.5, r * RUNE, look.main);
      p.mode = 'flat';
      p.rot = a.e;
      p.spin = 0.9;
      p.alpha = 0.45 + 0.4 * k;
      p.fadeIn = 0.35;
      p.fadeOut = 0.65;
      this.fire();
      p = this.puff('glow', x, top, z, 0.5, 1.2 + 2.6 * k, look.hot);
      p.alpha = 0.3 + 0.5 * k;
      p.fadeIn = 0.3;
      this.fire();
    }
    a.e += 0.9 * dt;
    // pale rings of light closing on the boss across the floor, quicker and quicker
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 1.15 - 0.7 * k;
      this.ring(x, z, 9.5, 2.2, a.el === 'void' ? PALE_VIOLET : PALE_GOLD, 0.85, 0.3 + 0.35 * k);
    }
    a.a += (12 + 26 * k) * n;
    while (a.a >= 1) {
      a.a--;
      const ang = rnd(0, TAU);
      const r = Math.sqrt(Math.random()) * 12;
      const p = this.puff('mote', x + Math.cos(ang) * r, rnd(0.1, 1.2), z + Math.sin(ang) * r, rnd(0.9, 1.3), rnd(0.3, 0.55), Math.random() < 0.5 ? look.main : look.hot);
      p.vy = rnd(2, 4.5);
      p.fadeIn = 0.15;
      p.fadeOut = 0.5;
      this.fire();
    }
    // shafts of light breaking through
    a.b += (1 + 5 * k) * n;
    while (a.b >= 1) {
      a.b--;
      const ang = rnd(0, TAU);
      const r = Math.sqrt(Math.random()) * 10;
      const p = this.puff('streak', x + Math.cos(ang) * r, 0, z + Math.sin(ang) * r, rnd(0.4, 0.6), rnd(0.35, 0.6), look.hot);
      p.mode = 'up';
      p.stretch = rnd(14, 22);
      p.alpha = 0.35;
      p.fadeIn = 0.25;
      p.fadeOut = 0.5;
      this.fire();
    }
  }

  /**
   * 時間停止: clockwork of light turns under the boss and a light runs round the rim of the arena, lighting
   * the twelve marks of a dial one by one; all of it slows as the cast runs out and stands still when time does.
   */
  private windClock(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    // the wheels lose their speed over the cast
    const slow = Math.pow(1 - k, 1.3);
    const turn = 2.6 * slow + 0.04;
    a.a += turn * dt;
    this.gearAt = this.time;
    this.gearTurn = a.a;
    this.gearBase = a.e;
    a.b -= dt;
    if (a.b <= 0) {
      a.b = 0.3;
      this.gears(x, z, a.e, a.a, turn, PALE_GOLD, 0.45, 0.35, 0.7, 1);
      // the marks of the dial already lit
      const lit = Math.min(12, Math.floor(k * 12.6) + 1);
      for (let j = 0; j < lit; j++) this.mark(j, a.size, PALE_GOLD, 0.45, 0.7, 0.3, 0.7);
      if (lit > a.c) {
        // a new one: it strikes
        a.c = lit;
        const ang = ((lit - 1) / 12) * TAU;
        const r = a.size - 1.5;
        const p = this.puff('spark', Math.sin(ang) * r, 0.5, -Math.cos(ang) * r, 0.3, 2.4, WHITE);
        p.rot = rnd(0, TAU);
        p.alpha = 0.9;
        this.fire();
        const q = this.puff('ring', x, 0.09, z, 0.5, 5.2 * RING, PALE_GOLD);
        q.size1 = 4.4 * RING;
        q.mode = 'flat';
        q.alpha = 0.4;
        q.fadeIn = 0.2;
        this.fire();
      }
    }
    // the light running round the rim
    a.d += ((TAU / 1.4) * slow + 0.05) * dt;
    a.f -= dt;
    if (a.f <= 0) {
      a.f = 0.034;
      const r = a.size - 1.5;
      const [px, pz] = [Math.sin(a.d) * r, -Math.cos(a.d) * r];
      let p = this.puff('glow', px, 0.1, pz, 0.32, 1.9, PALE_GOLD);
      p.mode = 'flat';
      p.alpha = 0.7;
      this.fire();
      p = this.puff('spark', px, 0.45, pz, 0.12, 1.1, WHITE);
      p.alpha = 0.8;
      this.fire();
    }
  }

  /** The clockwork under 時律機神: one great wheel and two small ones meshing with it. */
  private gears(x: number, z: number, base: number, angle: number, turn: number, color: number, life: number, fadeIn: number, fadeOut: number, alpha: number): void {
    let p = this.puff('gear', x, 0.07, z, life, 5.2 * GEAR, color);
    p.mode = 'flat';
    p.rot = angle;
    p.spin = turn;
    p.alpha = 0.2 * alpha;
    p.fadeIn = fadeIn;
    p.fadeOut = fadeOut;
    this.fire();
    for (let j = 0; j < 2; j++) {
      const at = base + (j ? 2.5 : 0);
      const r = j ? 1.9 : 2.5;
      const d = 5.2 + r - 0.5;
      p = this.puff('gear', x + Math.sin(at) * d, 0.08, z + Math.cos(at) * d, life, r * GEAR, color);
      p.mode = 'flat';
      p.rot = -angle * (5.2 / r);
      p.spin = -turn * (5.2 / r);
      p.alpha = 0.3 * alpha;
      p.fadeIn = fadeIn;
      p.fadeOut = fadeOut;
      this.fire();
    }
  }

  /** Mark j of the twelve on the dial at the rim of the arena (its middle is the arena's). */
  private mark(j: number, size: number, color: number, life: number, alpha: number, fadeIn: number, fadeOut: number): void {
    const ang = (j / 12) * TAU;
    const r = size - 1.5;
    const big = j % 3 === 0;
    const p = this.puff('dot', Math.sin(ang) * r, 0.08, -Math.cos(ang) * r, life, big ? 0.5 : 0.34, color);
    p.mode = 'flat';
    p.stretch = big ? 4.4 : 3.6;
    p.rot = -ang;
    p.alpha = alpha;
    p.fadeIn = fadeIn;
    p.fadeOut = fadeOut;
    this.fire();
  }

  /**
   * An enrage: what the boss is made of is drawn up into a ball over its head that grows for the whole
   * cast, a pale ring closes on it like a pulse, the floor begins to shake.
   */
  private windDoom(a: Act, dt: number, k: number): void {
    const { x, z } = a.at;
    const look = LOOKS[a.el];
    const n = dt * this.vfx.particles.density;
    const d = 0.9 + 4.4 * k * k;
    const top = a.show.tall + 1.5 + d * 0.5;
    this.orb(a, dt, k, top, d, a.show.duo ? 0xe2c2ff : look.main, look.hot);
    a.a += (5 + 22 * k) * n;
    while (a.a >= 1) {
      a.a--;
      if (a.show.duo) {
        const fire = Math.random() < 0.5;
        this.stream(x, top, z, fire ? 1 : -1, fire ? FIRE : ICE, fire ? 'flame' : 'flake', k);
        continue;
      }
      const ang = rnd(0, TAU);
      const r = rnd(2, 9);
      const life = rnd(0.7, 1.05);
      const p = this.puff(look.bit, x + Math.cos(ang) * r, 0.2, z + Math.sin(ang) * r, life, rnd(0.25, 0.5), look.bits[Math.random() < 0.5 ? 0 : 1]);
      p.add = look.bitAdd;
      p.size1 = 0.12;
      p.vx = (-Math.cos(ang) * r) / life;
      p.vy = (top - 0.2) / life;
      p.vz = (-Math.sin(ang) * r) / life;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-4, 4);
      p.fadeIn = 0.15;
      p.fadeOut = 0.75;
      this.fire();
    }
    // a pulse, quickening
    a.d -= dt;
    if (a.d <= 0) {
      a.d = 1.25 - 0.9 * k;
      const p = this.puff('ring', x, 0.09, z, 0.6, Math.min(a.size * 0.8, 14) * RING, look.hot);
      p.size1 = 2 * RING;
      p.mode = 'flat';
      p.alpha = 0.3 + 0.25 * k;
      p.fadeIn = 0.2;
      p.fadeOut = 0.6;
      this.fire();
      if (k > 0.3) this.onShake(0.04 + 0.18 * k, x, z);
    }
    // the last two seconds: it spills over
    if (k > 0.8) {
      a.b += 14 * n;
      while (a.b >= 1) {
        a.b--;
        const ang = rnd(0, TAU);
        const r = rnd(1, 6);
        if (look.bit === 'spark' || a.el === 'holy' || a.el === 'void') {
          const p = this.puff(Math.random() < 0.5 ? 'bolt' : 'fork', x + Math.cos(ang) * r, 0, z + Math.sin(ang) * r, rnd(0.08, 0.16), top * 0.55, Math.random() < 0.5 ? look.main : look.hot);
          p.mode = 'up';
          p.stretch = 1.8;
          p.fadeOut = 0.6;
          this.fire();
        } else {
          const p = this.puff(a.show.duo ? (Math.random() < 0.5 ? 'flame' : 'flake') : look.bit, x + Math.cos(ang) * r, top + rnd(-1, 1), z + Math.sin(ang) * r, rnd(0.5, 0.8), rnd(0.3, 0.6), a.show.duo ? (Math.random() < 0.5 ? FIRE : ICE) : look.bits[0]);
          p.add = a.show.duo ? true : look.bitAdd;
          p.vx = Math.cos(ang) * rnd(1, 3);
          p.vy = rnd(-1, 2);
          p.vz = Math.sin(ang) * rnd(1, 3);
          p.g = 8;
          p.spin = rnd(-4, 4);
          this.fire();
        }
      }
    }
  }

  // ------------------------------------------------------------------ the moves going off

  private hit(name: string, show: Show, x: number, z: number, el: Element, size: number, party: readonly Spot[], again: boolean): void {
    this.lastHit.set(name, this.time);
    const look = LOOKS[el];
    switch (show.hit) {
      case 'quake':
        return this.hitQuake(x, z, look, size, party, again);
      case 'zero':
        return this.hitZero(x, z, look, size);
      case 'storm':
        return this.hitStorm(x, z, look, size, party, again);
      case 'pulse':
        return this.hitPulse(x, z, look, size, party, again);
      case 'cannon':
        return this.hitCannon(x, z, look, size, party);
      case 'vortex':
        return this.hitVortex(x, z, look, size, party);
      case 'kick':
        return this.hitKick(x, z, look, size, party, again);
      case 'holy':
        return this.hitHoly(x, z, look, size, party, again, show.tall);
      case 'stop':
        return this.hitStop(x, z, size);
      case 'doom':
        return this.hitDoom(x, z, look, size, show);
      case undefined:
        return;
    }
  }

  /** 大地震: the floor breaks. Fissures run out from under the boss, slabs are thrown up as the waves pass, the camera is thrown about. */
  private hitQuake(x: number, z: number, look: Look, size: number, party: readonly Spot[], again: boolean): void {
    const reach = size * 1.6;
    const speed = 38;
    this.flash(x, z, 7, look.hot, 0.9, 0.3);
    this.shock(x, z, 1.5, reach, look.main, 0.75, 0.9);
    this.shock(x, z, 1, reach * 0.9, look.hot, 0.85, 0.5, 0.12);
    this.shock(x, z, 0.5, reach * 0.8, look.deep, 0.95, 0.5, 0.24);
    // fissures: each a few strokes end to end, turning a little at each joint; light in them for a moment
    const split = this.split;
    const lines = again ? 5 : 9;
    const from = rnd(0, TAU);
    for (let k = 0; k < lines; k++) {
      let ang = from + (k / lines) * TAU + rnd(-0.2, 0.2);
      let [px, pz] = [x + Math.sin(ang) * 2.2, z + Math.cos(ang) * 2.2];
      let far = 2.2;
      for (let seg = 0; seg < 3; seg++) {
        const len = rnd(4.5, 6.5);
        const w = 2.8 - seg * 0.7;
        const [mx, mz] = [px + (Math.sin(ang) * len) / 2, pz + (Math.cos(ang) * len) / 2];
        const delay = far / speed;
        this.p({ s: 'streak', x: mx, y: 0.06, z: mz, life: again ? 1.3 : 2.4, size: w, stretch: (len * 1.12) / w, color: split, alpha: 0.85, mode: 'flat', rot: along(ang), fadeIn: 0.04, fadeOut: 0.55, delay });
        this.p({ s: 'streak', x: mx, y: 0.07, z: mz, life: 0.5, size: w * 0.5, stretch: (len * 1.12) / (w * 0.5), color: look.main, alpha: 0.9, mode: 'flat', add: true, rot: along(ang), fadeOut: 0.3, delay });
        px += Math.sin(ang) * len;
        pz += Math.cos(ang) * len;
        far += len;
        ang += rnd(-0.4, 0.4);
      }
    }
    // slabs thrown up where the wave is passing
    for (let r = 5; r < size + 1; r += 5) {
      for (let k = 0; k < this.n(6 + r * 0.9, 4); k++) {
        const a = rnd(0, TAU);
        const d = r + rnd(-1.2, 1.2);
        this.p({ s: 'chunk', x: x + Math.cos(a) * d, y: 0.15, z: z + Math.sin(a) * d, vx: Math.cos(a) * rnd(0.5, 2.5), vy: rnd(5, 9.5), vz: Math.sin(a) * rnd(0.5, 2.5), life: rnd(0.6, 0.95), size: rnd(0.4, 0.95), color: look.bits[k % 2], rot: rnd(0, TAU), spin: rnd(-7, 7), g: 17, fadeOut: 0.6, delay: d / speed });
      }
    }
    this.bits(x, 0.2, z, 3, look, 16, 1.2);
    if (look.dust !== null) {
      this.dust(x, z, 5, look.dust, 8, 0.32);
      for (let k = 0; k < this.n(10, 5); k++) {
        const a = rnd(0, TAU);
        const d = rnd(9, 14);
        this.p({ s: 'puff', x: x + Math.cos(a) * d, y: 0.5, z: z + Math.sin(a) * d, vx: Math.cos(a) * 1.5, vy: rnd(0.6, 1.4), vz: Math.sin(a) * 1.5, life: rnd(0.9, 1.4), size: 1.2, size1: rnd(2.6, 3.4), color: look.dust, alpha: 0.26, rot: rnd(0, TAU), drag: 1.2, fadeIn: 0.15, fadeOut: 0.3, delay: d / speed });
      }
    }
    // everyone is thrown: the ground jumps under their feet
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / speed;
      for (let k = 0; k < this.n(3, 2); k++) {
        const a = rnd(0, TAU);
        this.p({ s: 'chunk', x: q.x + Math.cos(a) * 0.5, y: 0.15, z: q.z + Math.sin(a) * 0.5, vx: Math.cos(a) * rnd(1, 2.4), vy: rnd(3.5, 6), vz: Math.sin(a) * rnd(1, 2.4), life: rnd(0.45, 0.7), size: rnd(0.22, 0.4), color: look.bits[k % 2], rot: rnd(0, TAU), spin: rnd(-8, 8), g: 16, fadeOut: 0.6, delay });
      }
      if (look.dust !== null) this.p({ s: 'puff', x: q.x, y: 0.25, z: q.z, vy: 0.6, life: 0.6, size: 0.7, size1: 1.8, color: look.dust, alpha: 0.3, rot: rnd(0, TAU), fadeIn: 0.1, fadeOut: 0.3, delay });
    }
    if (!again) this.p({ s: 'crack', x, y: 0.065, z, life: 2.8, size: 12, color: split, alpha: 0.65, mode: 'flat', rot: rnd(0, TAU), fadeOut: 0.6 });
    this.onFlash(look.main, 0.3);
    this.onShake(0.9, x, z);
    this.later(0.28, () => this.onShake(0.45, x, z));
    this.later(0.6, () => this.onShake(0.25, x, z));
  }

  /**
   * 絕對零度: everything freezes over. Rings of ice spikes shoot up as the cold passes, rime spreads over the
   * floor and is gone, ice dust hangs glittering. (The flood of light and the screen's flash are the
   * `strike` of its line of sight, drawn by Vfx.sight().)
   */
  private hitZero(x: number, z: number, look: Look, size: number): void {
    const speed = 42;
    this.ring(x, z, 1, size * 1.5, look.hot, 0.5, 0.9);
    this.ring(x, z, 0.5, size * 1.4, look.main, 0.6, 0.6, 0.08);
    for (let r = 6; r < size + 1; r += 6) {
      const count = this.n(5 + r * 0.9, 5);
      const from = rnd(0, TAU);
      for (let k = 0; k < count; k++) {
        const a = from + (k / count) * TAU + rnd(-0.12, 0.12);
        const d = r + rnd(-0.8, 0.8);
        const w = rnd(0.5, 0.9);
        this.p({ s: 'shard', x: x + Math.cos(a) * d, y: 0, z: z + Math.sin(a) * d, life: rnd(0.6, 0.85), size: w * 0.45, size1: w, stretch: rnd(2.6, 3.6), color: k % 3 ? look.main : look.hot, alpha: 0.95, mode: 'up', add: true, fadeIn: 0.05, fadeOut: 0.55, delay: d / speed });
      }
    }
    // rime over the floor, soon gone
    for (let k = 0; k < this.n(14, 7); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * size * 0.92;
      this.p({ s: 'frost', x: x + Math.cos(a) * d, y: 0.06, z: z + Math.sin(a) * d, life: rnd(1.6, 2.2), size: rnd(4.5, 7.5), color: 0xdff7ff, alpha: 0.42, mode: 'flat', rot: rnd(0, TAU), fadeIn: 0.06, fadeOut: 0.3, delay: d / speed });
    }
    // ice dust left hanging in the air
    for (let k = 0; k < this.n(40, 16); k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * size * 0.9;
      this.p({ s: k % 3 ? 'mote' : 'flake', x: x + Math.cos(a) * d, y: rnd(0.6, 5), z: z + Math.sin(a) * d, vx: rnd(-0.2, 0.2), vy: -rnd(0.3, 0.9), vz: rnd(-0.2, 0.2), life: rnd(1.4, 2.3), size: rnd(0.2, 0.4), color: k % 2 ? look.hot : look.main, alpha: 0.9, add: true, rot: rnd(0, TAU), spin: rnd(-1.5, 1.5), fadeIn: 0.15, fadeOut: 0.5, delay: d / speed + rnd(0, 0.2) });
    }
    for (let k = 0; k < this.n(18, 8); k++) {
      const a = rnd(0, TAU);
      const v = rnd(12, 26);
      this.p({ s: 'shard', x: x + Math.cos(a) * 1.5, y: rnd(0.8, 3.5), z: z + Math.sin(a) * 1.5, vx: Math.cos(a) * v, vy: rnd(0, 3), vz: Math.sin(a) * v, life: rnd(0.45, 0.8), size: rnd(0.3, 0.55), color: look.bits[k % 2], add: true, mode: 'stretch', stretch: 2.4, g: 4, drag: 1.3, fadeOut: 0.5 });
    }
    if (look.dust !== null) this.dust(x, z, 6, look.dust, 6, 0.26);
    this.onShake(0.45, x, z);
  }

  /** 冰晶風暴: a whirl of ice sweeps round the arena. */
  private hitStorm(x: number, z: number, look: Look, size: number, party: readonly Spot[], again: boolean): void {
    const reach = size * 1.6;
    const way = Math.random() < 0.5 ? 1 : -1;
    this.flash(x, z, 6, look.hot, 0.9, 0.3);
    this.shock(x, z, 1.5, reach, look.main, 0.7, 0.9);
    this.shock(x, z, 1, reach * 0.9, look.hot, 0.8, 0.5, 0.1);
    this.column(x, z, 5, 14, look.main, 0.5, 0.6);
    // blades of wind turning round her, each further out than the last
    for (let k = 0; k < 4; k++) {
      const r = 5 + k * 4.4;
      if (r > size + 2) break;
      for (let j = 0; j < 2; j++) {
        this.p({ s: 'arc', x, y: 0.1, z, life: 0.55, size: r * 2.1, size1: r * 2.5, color: PALE_ICE, alpha: Math.max(0.3, 0.75 - k * 0.12), mode: 'flat', add: true, rot: rnd(0, TAU) + j * Math.PI, spin: way * 5.5, fadeIn: 0.12, fadeOut: 0.45, delay: k * 0.07 });
      }
    }
    // splinters flung out along the whirl
    for (let k = 0; k < this.n(again ? 36 : 56, 20); k++) {
      const a = rnd(0, TAU);
      const d = rnd(1.5, 6);
      const out = rnd(8, 20);
      const round = way * rnd(8, 16);
      this.p({ s: 'shard', x: x + Math.cos(a) * d, y: rnd(0.4, 3.4), z: z + Math.sin(a) * d, vx: Math.cos(a) * out - Math.sin(a) * round, vy: rnd(-0.5, 2.5), vz: Math.sin(a) * out + Math.cos(a) * round, life: rnd(0.5, 0.95), size: rnd(0.22, 0.42), color: look.bits[k % 2], add: true, mode: 'stretch', stretch: 3, g: 3, drag: 1.1, fadeOut: 0.5, delay: rnd(0, 0.15) });
    }
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / 40;
      this.p({ s: 'spark', x: q.x, y: 1.2, z: q.z, life: 0.24, size: 1.6, size1: 2.6, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.2, delay });
      for (let k = 0; k < this.n(3, 2); k++) {
        const a = rnd(0, TAU);
        this.p({ s: 'shard', x: q.x, y: 1.1, z: q.z, vx: Math.cos(a) * rnd(2, 4), vy: rnd(1, 4), vz: Math.sin(a) * rnd(2, 4), life: rnd(0.4, 0.6), size: rnd(0.25, 0.4), color: look.bits[k % 2], add: true, rot: rnd(0, TAU), spin: rnd(-8, 8), g: 12, fadeOut: 0.5, delay });
      }
    }
    if (!again) {
      for (let k = 0; k < this.n(22, 10); k++) {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * size * 0.85;
        this.p({ s: 'flake', x: x + Math.cos(a) * d, y: rnd(0.8, 4.5), z: z + Math.sin(a) * d, vx: -Math.sin(a) * way * 1.5, vy: -rnd(0.4, 1), vz: Math.cos(a) * way * 1.5, life: rnd(1, 1.5), size: rnd(0.25, 0.45), color: look.hot, alpha: 0.9, add: true, spin: rnd(-2, 2), fadeIn: 0.15, fadeOut: 0.5, delay: rnd(0.15, 0.5) });
      }
    }
    this.onFlash(look.main, 0.3);
    this.onShake(0.7, x, z);
  }

  /**
   * 過載脈衝: the machine dumps its charge into the floor. A square wave runs out to the walls, every joint
   * of the floor's tiles lights up, lightning stands on the crossings and jumps to everyone.
   */
  private hitPulse(x: number, z: number, look: Look, size: number, party: readonly Spot[], again: boolean): void {
    const tile = size / 3;
    this.glint(x, 2.6, z, 5, look.hot, 0.22, 0.95);
    this.flash(x, z, 7, look.hot, 0.85, 0.3);
    // the floor is square: so is the wave
    this.p({ s: 'square', x, y: 0.1, z, life: 0.55, size: 2 * SQUARE, size1: size * 1.5 * SQUARE, color: look.main, alpha: 0.95, mode: 'flat', add: true, fadeOut: 0.4 });
    this.p({ s: 'square', x, y: 0.1, z, life: 0.65, size: 1.2 * SQUARE, size1: size * 1.35 * SQUARE, color: look.hot, alpha: 0.6, mode: 'flat', add: true, fadeOut: 0.4, delay: 0.08 });
    this.p({ s: 'square', x, y: 0.1, z, life: 0.75, size: 0.6 * SQUARE, size1: size * 1.2 * SQUARE, color: look.deep, alpha: 0.6, mode: 'flat', add: true, fadeOut: 0.4, delay: 0.16 });
    // every joint between the tiles, as the wave reaches it
    for (let k = -3; k <= 3; k++) {
      const c = k * tile;
      for (const alongX of [true, false]) {
        const delay = Math.abs(c - (alongX ? z : x)) / 45;
        const [lx, lz] = alongX ? [0, c] : [c, 0];
        this.p({ s: 'streak', x: lx, y: 0.08, z: lz, life: 0.42, size: 1.5, stretch: (size * 2.2) / 1.5, color: look.main, alpha: 0.9, mode: 'flat', add: true, rot: alongX ? Math.PI / 2 : 0, fadeIn: 0.1, fadeOut: 0.35, delay });
        this.p({ s: 'streak', x: lx, y: 0.085, z: lz, life: 0.26, size: 0.7, stretch: (size * 2.2) / 0.7, color: look.hot, alpha: 0.9, mode: 'flat', add: true, rot: alongX ? Math.PI / 2 : 0, fadeOut: 0.4, delay });
      }
    }
    // lightning on the crossings
    for (let k = 0; k < this.n(again ? 8 : 14, 6); k++) {
      const cx = Math.round(rnd(-2.49, 2.49)) * tile;
      const cz = Math.round(rnd(-2.49, 2.49)) * tile;
      const h = rnd(5, 8.5);
      const delay = rnd(0.04, 0.4);
      this.p({ s: k % 2 ? 'bolt' : 'fork', x: cx, y: 0, z: cz, life: rnd(0.12, 0.2), size: h * 0.55, stretch: 1.8, color: k % 3 ? look.main : look.hot, mode: 'up', add: true, fadeOut: 0.6, delay });
      this.p({ s: 'spark', x: cx, y: 0.3, z: cz, life: 0.18, size: 1.6, size1: 2.4, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), delay });
    }
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / 45;
      this.p({ s: 'fork', x: q.x, y: 0, z: q.z, life: 0.16, size: 2.2, stretch: 1.8, color: look.main, mode: 'up', add: true, fadeOut: 0.6, delay });
      this.p({ s: 'bolt', x: q.x, y: 0, z: q.z, life: 0.12, size: 1.8, stretch: 1.8, color: look.hot, mode: 'up', add: true, fadeOut: 0.6, delay: delay + 0.09 });
      this.sparks(q.x, 1, q.z, look.main, 5, 5, 0.35, 0.6, delay);
    }
    this.sparks(x, 2, z, look.main, 26, 16, 0.5, 0.3);
    this.sparks(x, 2, z, look.hot, 12, 10, 0.45, 0.5);
    if (!again) this.p({ s: 'scorch', x, y: 0.06, z, life: 2.4, size: 9, color: 0x15151a, alpha: 0.55, mode: 'flat', rot: rnd(0, TAU), fadeOut: 0.5 });
    this.onFlash(look.main, 0.32);
    this.onShake(0.75, x, z);
  }

  /** 雙極光砲: fire and ice let go at once. Two waves, one of each, a column of both, and a wind that throws everyone back. */
  private hitCannon(x: number, z: number, look: Look, size: number, party: readonly Spot[]): void {
    const reach = size * 1.6;
    this.flash(x, z, 7, look.hot, 0.9, 0.3);
    this.shock(x, z, 1.5, reach, FIRE, 0.7, 0.9);
    this.shock(x, z, 1, reach * 0.92, ICE, 0.8, 0.8, 0.09);
    this.shock(x, z, 0.5, reach * 0.8, look.main, 0.9, 0.5, 0.2);
    this.column(x - 0.9, z, 4, 18, FIRE, 0.55, 0.7);
    this.column(x + 0.9, z, 4, 18, ICE, 0.55, 0.7);
    this.column(x, z, 2.4, 20, look.hot, 0.5, 0.9);
    this.p({ s: 'flare', x, y: 3, z, life: 0.4, size: 12, size1: 24, color: look.hot, add: true, fadeOut: 0.2 });
    // the wind of it
    for (let k = 0; k < this.n(28, 12); k++) {
      const a = (k / 28) * TAU + rnd(-0.08, 0.08);
      const d = rnd(2, 5);
      const v = rnd(26, 38);
      this.p({ s: 'streak', x: x + Math.sin(a) * d, y: 0.09, z: z + Math.cos(a) * d, vx: Math.sin(a) * v, vz: Math.cos(a) * v, life: rnd(0.35, 0.5), size: 0.8, stretch: 4.5, color: PALE, alpha: 0.7, mode: 'flat', add: true, rot: along(a), drag: 1.5, fadeOut: 0.4 });
    }
    for (let k = 0; k < this.n(36, 16); k++) {
      const a = rnd(0, TAU);
      const v = rnd(12, 28);
      const fire = k % 2 === 0;
      this.p({ s: fire ? 'flame' : 'shard', x: x + Math.cos(a) * 2, y: rnd(0.5, 3), z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vy: rnd(0, 4), vz: Math.sin(a) * v, life: rnd(0.45, 0.85), size: rnd(0.35, 0.65), size1: fire ? 0.1 : undefined, color: fire ? FIRE : ICE, add: true, rot: rnd(0, TAU), spin: fire ? 0 : rnd(-6, 6), g: fire ? -2 : 6, drag: 1.3, fadeOut: 0.5 });
    }
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / 42;
      this.sparks(q.x, 1.1, q.z, look.main, 5, 6, 0.35, 0.6, delay);
    }
    this.p({ s: 'scorch', x, y: 0.06, z, life: 2.4, size: 10, color: 0x16101c, alpha: 0.55, mode: 'flat', rot: rnd(0, TAU), fadeOut: 0.5 });
    this.onFlash(0xe8d0ff, 0.35);
    this.onShake(0.8, x, z);
  }

  /** 漩渦: quicksilver thrown out in a whirl, waves of it over the floor. */
  private hitVortex(x: number, z: number, look: Look, size: number, party: readonly Spot[]): void {
    const reach = size * 1.6;
    const way = Math.random() < 0.5 ? 1 : -1;
    this.flash(x, z, 6, look.hot, 0.85, 0.3);
    this.shock(x, z, 1.5, reach, look.main, 0.7, 0.9);
    this.shock(x, z, 1, reach * 0.9, look.hot, 0.8, 0.5, 0.1);
    this.shock(x, z, 0.5, reach * 0.8, look.deep, 0.9, 0.5, 0.2);
    this.column(x, z, 4.5, 11, look.main, 0.5, 0.6);
    for (let k = 0; k < 3; k++) {
      const r = 5 + k * 5.5;
      for (let j = 0; j < 3; j++) this.p({ s: 'arc', x, y: 0.1, z, life: 0.6, size: r * 2.1, size1: r * 2.6, color: PALE, alpha: 0.6 - k * 0.12, mode: 'flat', add: true, rot: rnd(0, TAU) + (j * TAU) / 3, spin: way * 5, fadeIn: 0.12, fadeOut: 0.45, delay: k * 0.08 });
    }
    for (let k = 0; k < this.n(52, 20); k++) {
      const a = rnd(0, TAU);
      const d = rnd(1.5, 5);
      const out = rnd(6, 16);
      const round = way * rnd(7, 14);
      this.p({ s: 'drop', x: x + Math.cos(a) * d, y: rnd(0.3, 2.6), z: z + Math.sin(a) * d, vx: Math.cos(a) * out - Math.sin(a) * round, vy: rnd(1, 5), vz: Math.sin(a) * out + Math.cos(a) * round, life: rnd(0.55, 0.95), size: rnd(0.22, 0.42), color: look.bits[k % 2], mode: 'stretch', stretch: 2.2, g: 12, drag: 0.9, fadeOut: 0.55, delay: rnd(0, 0.12) });
    }
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / 40;
      this.ring(q.x, q.z, 0.3, 1.5, look.hot, 0.4, 0.7, delay);
      for (let k = 0; k < this.n(3, 2); k++) {
        const a = rnd(0, TAU);
        this.p({ s: 'drop', x: q.x, y: 0.4, z: q.z, vx: Math.cos(a) * rnd(1, 2.5), vy: rnd(3, 5), vz: Math.sin(a) * rnd(1, 2.5), life: rnd(0.45, 0.65), size: rnd(0.18, 0.3), color: look.bits[k % 2], g: 13, fadeOut: 0.6, delay });
      }
    }
    this.onFlash(look.main, 0.3);
    this.onShake(0.7, x, z);
  }

  /** 凍核踢擊: a kick that rings through the whole floor. */
  private hitKick(x: number, z: number, look: Look, size: number, party: readonly Spot[], again: boolean): void {
    const reach = size * 2;
    this.flash(x, z, 5, look.hot, 0.9, 0.26);
    this.shock(x, z, 1, reach, look.main, 0.7, 0.9);
    this.shock(x, z, 0.5, reach * 0.9, look.hot, 0.8, 0.5, 0.1);
    // the swing of the leg: a great crescent standing in the air, the other way the second time
    this.p({ s: 'arc', x, y: 2.4, z, life: 0.26, size: 7, size1: 10.5, color: look.hot, alpha: 0.95, add: true, rot: again ? -2.2 : 2.2, fadeOut: 0.3 });
    this.p({ s: 'arc', x, y: 2.4, z, life: 0.34, size: 5.5, size1: 9, color: look.main, alpha: 0.8, add: true, rot: again ? -2.2 : 2.2, fadeOut: 0.3, delay: 0.03 });
    for (let k = 0; k < this.n(30, 14); k++) {
      const a = rnd(0, TAU);
      const v = rnd(14, 28);
      this.p({ s: 'shard', x: x + Math.cos(a) * 1.5, y: rnd(0.3, 2.2), z: z + Math.sin(a) * 1.5, vx: Math.cos(a) * v, vy: rnd(0, 3), vz: Math.sin(a) * v, life: rnd(0.45, 0.8), size: rnd(0.26, 0.5), color: look.bits[k % 2], add: true, mode: 'stretch', stretch: 2.6, g: 5, drag: 1.3, fadeOut: 0.5 });
    }
    for (const q of party) {
      const delay = Math.hypot(q.x - x, q.z - z) / 40;
      this.p({ s: 'spark', x: q.x, y: 1.2, z: q.z, life: 0.22, size: 1.5, size1: 2.4, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.2, delay });
    }
    if (look.dust !== null) this.dust(x, z, 3, look.dust, 4, 0.26);
    this.onFlash(look.main, 0.28);
    this.onShake(0.7, x, z);
  }

  /**
   * 大聖光: the circle over the boss comes down as a pillar of light, a ray falls on every player, and
   * feathers drift down after. P4's 終式 casts it in its own colours (`look`).
   */
  private hitHoly(x: number, z: number, look: Look, size: number, party: readonly Spot[], again: boolean, tall: number): void {
    const reach = size * 1.6;
    this.flash(x, z, 7, look.hot, 0.9, 0.32);
    this.shock(x, z, 1.5, reach, look.main, 0.7, 0.9);
    this.shock(x, z, 1, reach * 0.9, look.hot, 0.8, 0.55, 0.1);
    this.shock(x, z, 0.5, reach * 0.8, look.deep, 0.9, 0.45, 0.2);
    this.column(x, z, 8, 24, look.main, 0.62, 0.7);
    this.column(x, z, 4, 26, look.hot, 0.55, 0.95);
    this.p({ s: 'flare', x, y: tall * 0.6, z, life: 0.42, size: 12, size1: 22, color: look.hot, add: true, fadeOut: 0.2 });
    this.p({ s: 'spark', x, y: tall * 0.6, z, life: 0.36, size: 7, size1: 11, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.25 });
    if (!again) {
      // the circle, struck onto the floor under it for a moment
      this.p({ s: 'rune', x, y: 0.09, z, life: 0.7, size: 6 * RUNE, size1: 6.6 * RUNE, color: look.main, alpha: 0.9, mode: 'flat', add: true, spin: 0.9, fadeOut: 0.4 });
    }
    // a ray on everyone
    party.forEach((q, k) => {
      const delay = 0.06 + k * 0.03;
      this.column(q.x, q.z, 1.8, 13, look.hot, 0.42, 0.9, delay);
      this.column(q.x, q.z, 3, 11, look.main, 0.5, 0.5, delay);
      this.ring(q.x, q.z, 0.3, 1.7, look.hot, 0.35, 0.8, delay);
      this.p({ s: 'spark', x: q.x, y: 2.3, z: q.z, life: 0.3, size: 1.4, size1: 2.4, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.25, delay });
      for (let j = 0; j < this.n(4, 2); j++) {
        const a = rnd(0, TAU);
        this.p({ s: 'mote', x: q.x + Math.cos(a) * rnd(0.2, 0.8), y: rnd(0.2, 1.4), z: q.z + Math.sin(a) * rnd(0.2, 0.8), vy: rnd(2, 4), life: rnd(0.5, 0.8), size: rnd(0.22, 0.36), color: j % 2 ? look.main : look.hot, add: true, fadeIn: 0.1, fadeOut: 0.5, delay: delay + rnd(0, 0.1) });
      }
    });
    for (let k = 0; k < this.n(30, 14); k++) {
      const a = rnd(0, TAU);
      const v = rnd(12, 26);
      this.p({ s: look.bit, x: x + Math.cos(a) * 2, y: rnd(0.5, 3), z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vy: rnd(0, 4), vz: Math.sin(a) * v, life: rnd(0.5, 0.9), size: rnd(0.3, 0.55), color: look.bits[k % 2], add: look.bitAdd, rot: rnd(0, TAU), spin: rnd(-5, 5), g: 4, drag: 1.3, fadeOut: 0.5 });
    }
    if (!again) {
      // feathers coming down after the light
      for (let k = 0; k < this.n(22, 10); k++) {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * Math.min(size * 0.7, 13);
        this.p({ s: 'feather', x: x + Math.cos(a) * d, y: rnd(3, 8), z: z + Math.sin(a) * d, vx: rnd(-0.6, 0.6), vy: -rnd(0.9, 1.6), vz: rnd(-0.6, 0.6), life: rnd(1.5, 2.3), size: rnd(0.4, 0.7), color: k % 3 ? look.hot : look.main, alpha: 0.9, add: true, rot: rnd(0, TAU), spin: rnd(-1.4, 1.4), fadeIn: 0.15, fadeOut: 0.6, delay: rnd(0.15, 0.7) });
      }
    }
    this.onFlash(look.main, 0.34);
    this.onShake(0.7, x, z);
  }

  /**
   * 時間停止: time stops. A wave of it runs out to the walls; the clockwork under the boss and the twelve
   * marks of the dial stand still in the colour of the freeze, dust hangs where it was in the air, and the
   * whole floor lies under a faint light until time starts again (FREEZE seconds later).
   */
  private hitStop(x: number, z: number, size: number): void {
    // the wheels as the cast left them, when it has only just ended
    const fresh = this.time - this.gearAt < 0.6;
    const base = fresh ? this.gearBase : rnd(0, TAU);
    const turn = fresh ? this.gearTurn : rnd(0, TAU);
    this.ring(x, z, 1, size * 1.5, WHITE, 0.45, 0.95);
    this.shock(x, z, 0.5, size * 1.5, STILL, 0.55, 0.7, 0.04);
    this.flash(x, z, 6, WHITE, 0.7, 0.25);
    // the whole floor under stopped time: faint, so that what is on it still reads
    this.p({ s: 'dot', x: 0, y: 0.05, z: 0, life: FREEZE, size: size * DISC, color: STILL, alpha: 0.1, mode: 'flat', add: true, fadeIn: 0.03, fadeOut: 0.9 });
    this.gears(x, z, base, turn, 0, STILL, FREEZE, 0.02, 0.92, 1.25);
    for (let j = 0; j < 12; j++) this.mark(j, size, STILL, FREEZE, 0.8, 0.02, 0.92);
    // dust caught in the air: thrown a little way, then nothing moves
    const n = Math.min(96, this.n(90, 30));
    this.hungCount = n;
    for (let k = 0; k < n; k++) {
      const a = rnd(0, TAU);
      const d = Math.sqrt(Math.random()) * size * 0.95;
      const [px, py, pz] = [Math.cos(a) * d, rnd(0.4, 5.5), Math.sin(a) * d];
      const drag = 14;
      const [vx, vy, vz] = [rnd(-7, 7), rnd(-4, 6), rnd(-7, 7)];
      const cog = k % 7 === 0;
      this.p({ s: cog ? 'gear' : k % 3 ? 'mote' : 'dot', x: px, y: py, z: pz, vx, vy, vz, life: FREEZE - rnd(0, 0.2), size: cog ? rnd(0.3, 0.5) : k % 3 ? rnd(0.2, 0.36) : rnd(0.06, 0.1), color: k % 4 === 0 ? PALE_GOLD : k % 2 ? WHITE : STILL, alpha: 0.85, add: true, rot: rnd(0, TAU), drag, fadeIn: 0.03, fadeOut: 0.93 });
      // where it comes to rest
      this.hung[k * 3] = px + vx / drag;
      this.hung[k * 3 + 1] = py + vy / drag;
      this.hung[k * 3 + 2] = pz + vz / drag;
    }
    this.onFlash(0xd8f8ff, 0.42);
    this.later(FREEZE, () => this.resume(x, z, size, base, turn));
  }

  /** Time starts again: what hung in the air falls, the wheels turn on. */
  private resume(x: number, z: number, size: number, base: number, turn: number): void {
    for (let k = 0; k < this.hungCount; k++) {
      const p = this.puff('streak', this.hung[k * 3]!, this.hung[k * 3 + 1]!, this.hung[k * 3 + 2]!, rnd(0.4, 0.6), rnd(0.1, 0.16), k % 2 ? WHITE : PALE_GOLD);
      p.size1 = 0.03;
      p.mode = 'stretch';
      p.stretch = 4;
      p.vx = rnd(-0.6, 0.6);
      p.vy = -rnd(0.5, 2);
      p.vz = rnd(-0.6, 0.6);
      p.g = 9;
      p.alpha = 0.8;
      this.fire();
    }
    this.hungCount = 0;
    this.gears(x, z, base, turn, 2.6, PALE_GOLD, 0.7, 0.05, 0.3, 1);
    this.ring(x, z, 1, size, PALE_GOLD, 0.5, 0.5);
    this.onShake(0.12, x, z);
  }

  /** An enrage lands: everything goes white. */
  private hitDoom(x: number, z: number, look: Look, size: number, show: Show): void {
    const reach = size * 1.8;
    const top = show.tall + 1.5 + 2.6;
    this.flash(x, z, size * 0.6, look.hot, 0.95, 0.5);
    this.column(x, z, 14, 40, look.hot, 0.9, 0.95);
    this.column(x, z, 22, 34, show.duo ? 0xe2c2ff : look.main, 1, 0.6);
    this.shock(x, z, 2, reach, show.duo ? FIRE : look.main, 0.7, 0.95);
    this.shock(x, z, 1.5, reach * 0.95, show.duo ? ICE : look.hot, 0.8, 0.8, 0.1);
    this.shock(x, z, 1, reach * 0.9, look.deep, 0.9, 0.6, 0.2);
    this.shock(x, z, 0.5, reach * 0.85, look.hot, 1, 0.5, 0.32);
    this.p({ s: 'flare', x, y: top, z, life: 0.6, size: 20, size1: 44, color: look.hot, add: true, fadeOut: 0.2 });
    this.p({ s: 'glow', x, y: top, z, life: 0.5, size: 12, size1: 30, color: look.hot, alpha: 0.9, add: true, fadeOut: 0.2 });
    for (let k = 0; k < this.n(60, 24); k++) {
      const a = rnd(0, TAU);
      const v = rnd(14, 34);
      const duo = show.duo ? (k % 2 ? 'flame' : 'shard') : look.bit;
      this.p({ s: duo, x: x + Math.cos(a) * 2, y: rnd(0.4, 4), z: z + Math.sin(a) * 2, vx: Math.cos(a) * v, vy: rnd(0, 6), vz: Math.sin(a) * v, life: rnd(0.6, 1.1), size: rnd(0.4, 0.8), color: show.duo ? (k % 2 ? FIRE : ICE) : look.bits[k % 2], add: show.duo ? true : look.bitAdd, rot: rnd(0, TAU), spin: rnd(-5, 5), g: 5, drag: 1.2, fadeOut: 0.5 });
    }
    if (look.dust !== null) this.dust(x, z, 8, look.dust, 10, 0.3);
    this.onFlash(WHITE, 0.85);
    this.onShake(1, x, z);
    this.later(0.3, () => this.onShake(0.6, x, z));
  }

  // ------------------------------------------------------------------ the ultimate changes stage

  /**
   * The ultimate went from stage `from` to stage `to`. `at`: where the new boss stands; `size`: the arena's
   * half width; `seconds`: how long the new stage's entrance is (its bosses cannot be hit and do nothing for
   * that long; 0: it has none). `old`: where the boss before stood, if that is known and is not `at`.
   *
   * Without an entrance (the intermissions) it is a light sign of what is coming, about a second. Each of
   * the three bosses has an entrance of its own (entrance.ts is the script the models follow; what is drawn
   * here keeps to the same beats): 熾核 and 凍核 come down like two meteors, 時律機神 is put together again as
   * time runs backwards, and its 終式 rises out of the boss before in a cutscene.
   */
  transition(from: number, to: number, at: Spot, size: number, seconds: number, old?: Spot): void {
    if (to <= from) return;
    const all = stages();
    const next = all[to]?.script;
    const prev = all[from]?.script;
    const look = LOOKS[next ? elementOf(next.kind) : 'holy'];
    const before = LOOKS[prev ? elementOf(prev.kind) : 'holy'];
    const ring = next ? FOES[next.kind].ring : 4;
    const tall = (prev ? FOES[prev.kind].ring : 4) * 1.5;
    // whatever was being cast is over, and a boss that was falling goes with the change
    this.stop();
    this.scenes.length = 0;
    for (let k = this.timers.length - 1; k >= 0; k--) if (this.timers[k]!.fall) this.timers.splice(k, 1);
    this.changedAt = this.time;
    const [x, z] = [at.x, at.z];
    const [ox, oz] = old ? [old.x, old.z] : [x, z];
    const kind = seconds > 0 && next ? entranceOf(next.kind) : null;
    if (kind === 'meteors') {
      if (old) this.leap(ox, oz, before, tall);
      const twin = next?.twin;
      return this.enterMeteors(x, z, twin ? twin.at[0] : -x, twin ? twin.at[1] : -z, size, seconds);
    }
    if (kind === 'rewind') return this.enterRewind(x, z, ring, size, seconds);
    if (kind === 'ascent') return this.enterAscent(x, z, ox, oz, ring, size, seconds);
    this.changeLight(x, z, ox, oz, look, before, next ? elementOf(next.kind) : 'holy', ring);
  }

  /** One particle of light flying from one point to another, there as its life ends. */
  private draw(s: Sprite, x: number, y: number, z: number, tx: number, ty: number, tz: number, life: number, size: number, color: number, delay: number): void {
    this.p({ s, x, y, z, vx: (tx - x) / life, vy: (ty - y) / life, vz: (tz - z) / life, life, size, size1: size * 0.3, color, add: true, rot: rnd(0, TAU), fadeIn: 0.15, fadeOut: 0.75, delay });
  }

  /** What was left of the old boss goes up as light. */
  private remains(x: number, z: number, look: Look, tall: number, count: number): void {
    this.glint(x, tall * 0.5, z, 4.5, look.hot, 0.25, 0.8);
    for (let k = 0; k < this.n(count, 8); k++) {
      const a = rnd(0, TAU);
      const d = rnd(0.2, 1.8);
      this.p({ s: k % 3 ? 'mote' : 'glow', x: x + Math.cos(a) * d, y: rnd(0.4, tall), z: z + Math.sin(a) * d, vx: Math.cos(a) * rnd(0.5, 2), vy: rnd(3, 7), vz: Math.sin(a) * rnd(0.5, 2), life: rnd(0.7, 1.1), size: rnd(0.3, 0.6), size1: 0.12, color: k % 2 ? look.main : look.hot, add: true, drag: 0.8, fadeIn: 0.05, fadeOut: 0.5, delay: rnd(0, 0.2) });
    }
  }

  /**
   * The 凍核 of the intermission leaps back into the sky (METEORS.leap in entrance.ts: its model does the
   * same): the floor gives under it as it crouches, and where it went a streak of its light hangs for a moment.
   */
  private leap(x: number, z: number, look: Look, tall: number): void {
    const off = METEORS.leap * 0.35;
    this.ring(x, z, tall * 0.9, tall * 0.25, look.hot, off, 0.6);
    this.shock(x, z, 0.6, tall * 1.6, look.main, 0.4, 0.7, off);
    this.dust(x, z, tall * 0.4, 0xe6f8ff, 10, 0.4, off, 0.4);
    this.column(x, z, 1.6, 30, look.main, 0.45, 0.7, off + 0.05, 0.06, 0.5, 0.3);
    for (let k = 0; k < this.n(12, 6); k++) {
      const a = rnd(0, TAU);
      this.p({ s: look.bitAdd ? look.bit : 'mote', x: x + Math.cos(a) * rnd(0.2, 1), y: rnd(0.5, tall), z: z + Math.sin(a) * rnd(0.2, 1), vx: Math.cos(a) * rnd(0.5, 2), vy: rnd(10, 22), vz: Math.sin(a) * rnd(0.5, 2), life: rnd(0.4, 0.7), size: rnd(0.3, 0.55), size1: 0.1, color: k % 2 ? look.main : look.hot, add: true, rot: rnd(0, TAU), drag: 1.5, fadeOut: 0.5, delay: off + rnd(0, 0.12) });
    }
  }

  /** An intermission begins: a sign of what is coming, light and soon over; its boss takes shape between 0.6 s and 1.8 s. */
  private changeLight(x: number, z: number, ox: number, oz: number, look: Look, before: Look, el: Element, ring: number): void {
    this.remains(ox, oz, before, 4, 14);
    this.ring(x, z, ring * 0.3, ring * 2.4, look.hot, 0.55, 0.8, 0.15);
    this.glint(x, 2.5, z, 5, look.hot, 0.3, 0.7, 0.15);
    // its sign on the floor: clockwork for the machine god, a crystal of frost for 凍核
    const sign: Sprite = el === 'holy' || el === 'void' ? 'gear' : el === 'ice' ? 'flake' : 'rune';
    this.p({ s: sign, x, y: 0.09, z, life: 1.5, size: ring * 1.4 * GEAR, size1: ring * 1.6 * GEAR, color: look.hot, alpha: 0.4, mode: 'flat', add: true, spin: 1.2, fadeIn: 0.15, fadeOut: 0.6, delay: 0.15 });
    for (let k = 0; k < this.n(18, 8); k++) {
      const a = (k / 18) * TAU + rnd(-0.1, 0.1);
      this.p({ s: look.bitAdd ? look.bit : 'mote', x: x + Math.cos(a) * ring, y: rnd(0.1, 0.6), z: z + Math.sin(a) * ring, vy: rnd(2.5, 5), life: rnd(0.7, 1), size: rnd(0.28, 0.46), color: k % 2 ? look.main : look.hot, add: true, rot: rnd(0, TAU), spin: rnd(-2, 2), fadeIn: 0.1, fadeOut: 0.5, delay: 0.15 + k * 0.02 });
    }
    // it takes shape: thin rings closing on it, a little light drawn in
    const height = ring * 1.5;
    for (let k = 0; k < 4; k++) this.ring(x, z, ring * 1.1, ring * 0.3, look.hot, 0.45, 0.6, 0.6 + k * 0.26, height * (1 - k / 4) + 0.3);
    for (let k = 0; k < this.n(14, 6); k++) {
      const a = rnd(0, TAU);
      const d = rnd(3.5, 5.5);
      this.draw('mote', x + Math.cos(a) * d, rnd(0.4, height), z + Math.sin(a) * d, x, height * 0.5, z, rnd(0.45, 0.6), rnd(0.3, 0.45), k % 2 ? look.main : look.hot, rnd(0.6, 1.3));
    }
    this.p({ s: 'spark', x, y: height * 0.6, z, life: 0.3, size: 2.5, size1: 4.5, color: look.hot, alpha: 0.8, add: true, rot: rnd(0, TAU), fadeOut: 0.25, delay: 1.8 });
    this.ring(x, z, ring * 0.6, ring * 2, look.hot, 0.4, 0.6, 1.8);
    this.later(0.15, () => this.onFlash(look.hot, 0.16));
  }

  /** Something drawn every frame for `secs` from now: run(seconds since it began, seconds since the last frame). */
  private scene(secs: number, run: (t: number, dt: number) => void): void {
    this.scenes.push({ t0: this.time, secs, run });
  }

  /**
   * The two hands of a clock lying on the floor round (x, z), pointing at `minute` and `hour` (radians
   * clockwise from north), for this frame only: draw them every frame to turn them.
   */
  private hands(x: number, z: number, minute: number, hour: number, color: number, alpha: number): void {
    for (const [at, len, w] of [
      [minute, 7.6, 0.2],
      [hour, 4.8, 0.32],
    ] as const) {
      const p = this.puff('dot', x + (Math.sin(at) * len) / 2, 0.09, z - (Math.cos(at) * len) / 2, 0.07, w, color);
      p.mode = 'flat';
      p.stretch = len / w;
      p.rot = -at;
      p.alpha = alpha;
      p.fadeOut = 0.6;
      this.fire();
    }
  }

  // ---- P2: two meteors

  /**
   * 熾核 at (x, z) and 凍核 at (tx, tz) come down out of the sky one after the other (METEORS in
   * entrance.ts: the models fall along the same slanted lines). Before each: a pale mark closing on the spot
   * and a light growing in the sky. Its fall leaves a trail of what it is made of. 熾核 lands in a pillar of
   * fire, the floor cracking under it; 凍核 in a burst of ice spikes and cold mist. Where the two shock waves
   * meet between them, steam goes up along the whole line. At the end of the entrance both flare once: they
   * can be hit.
   */
  private enterMeteors(x: number, z: number, tx: number, tz: number, size: number, secs: number): void {
    const fire = LOOKS.fire;
    const ice = LOOKS.ice;
    const cores = [
      { x, z, at: METEORS.lead * secs, look: fire, hot: true, ring: FOES.ember.ring },
      { x: tx, z: tz, at: METEORS.twin * secs, look: ice, hot: false, ring: FOES.frost.ring },
    ];
    for (const c of cores) {
      const d = Math.hypot(c.x, c.z);
      const [ux, uz] = d > 0.5 ? [c.x / d, c.z / d] : [0, -1];
      const start = c.at - METEORS.fall;
      const { look } = c;
      // the spot is marked, pale: rings closing on it faster and faster, a target in the middle
      this.p({ s: 'reticle', x: c.x, y: 0.08, z: c.z, life: c.at, size: c.ring * 2.6, size1: c.ring * 1.5, color: c.hot ? PALE_GOLD : PALE_ICE, alpha: 0.55, mode: 'flat', add: true, spin: c.hot ? 1.4 : -1.4, fadeIn: 0.2, fadeOut: 0.9 });
      let gap = Math.max(0.12, start * 0.4);
      for (let t = 0.05; t < start; t += gap, gap *= 0.7) this.ring(c.x, c.z, c.ring * 2.6, c.ring * 0.5, c.hot ? PALE_GOLD : PALE_ICE, Math.max(0.14, gap * 0.9), 0.6, t);
      // its light in the sky, growing as it nears
      const [sx, sy, sz] = [c.x + ux * METEORS.out * 0.6, METEORS.high * 0.6, c.z + uz * METEORS.out * 0.6];
      this.p({ s: 'glow', x: sx, y: sy, z: sz, vx: -ux * 2, vy: -4, vz: -uz * 2, life: start + 0.1, size: 0.6, size1: 9, color: look.main, alpha: 0.85, add: true, fadeIn: 0.2, fadeOut: 0.9 });
      this.p({ s: 'spark', x: sx, y: sy, z: sz, vx: -ux * 2, vy: -4, vz: -uz * 2, life: start + 0.1, size: 0.4, size1: 6, color: look.hot, alpha: 0.9, add: true, spin: 2, fadeIn: 0.2, fadeOut: 0.9 });
      // what it sheds ahead of itself drifts down onto the spot
      for (let k = 0; k < this.n(14, 6); k++) {
        const a = rnd(0, TAU);
        const r = rnd(0.3, 2.6);
        this.p({ s: c.hot ? 'mote' : 'flake', x: c.x + Math.cos(a) * r, y: rnd(5, 11), z: c.z + Math.sin(a) * r, vy: -rnd(4, 7), life: rnd(0.7, 1.1), size: rnd(0.22, 0.4), color: k % 2 ? look.main : look.hot, add: true, rot: rnd(0, TAU), spin: rnd(-3, 3), fadeIn: 0.2, fadeOut: 0.6, delay: rnd(0, Math.max(0.05, start - 0.5)) });
      }
      // the fall: a trail hanging in the air along its way, each bit of it born as the core passes
      const steps = this.n(22, 12);
      for (let k = 0; k < steps; k++) {
        const f = (k + 0.5) / steps;
        const left = 1 - f;
        const [px, py, pz] = [c.x + ux * METEORS.out * left, METEORS.high * left + c.ring, c.z + uz * METEORS.out * left];
        const delay = start + METEORS.fall * Math.sqrt(f);
        this.p({ s: 'glow', x: px, y: py, z: pz, life: rnd(0.35, 0.5), size: c.ring * 1.5, size1: c.ring * 0.4, color: look.main, alpha: 0.8, add: true, fadeOut: 0.2, delay });
        this.p({ s: c.hot ? 'flame' : 'shard', x: px + rnd(-0.6, 0.6), y: py + rnd(-0.6, 0.6), z: pz + rnd(-0.6, 0.6), vx: ux * rnd(1, 4), vy: rnd(1, 4), vz: uz * rnd(1, 4), life: rnd(0.4, 0.8), size: rnd(0.7, 1.3), size1: 0.15, color: k % 2 ? look.hot : look.main, add: true, rot: rnd(0, TAU), spin: rnd(-4, 4), g: c.hot ? -2 : 6, drag: 1.2, fadeOut: 0.4, delay });
        if (k % 2 === 0) this.p({ s: 'smoke', x: px, y: py, z: pz, vx: ux * 1.5, vy: 1, vz: uz * 1.5, life: rnd(0.8, 1.2), size: 1.2, size1: 3.2, color: c.hot ? 0x2a2220 : 0xe6f8ff, alpha: c.hot ? 0.45 : 0.35, rot: rnd(0, TAU), spin: rnd(-0.6, 0.6), drag: 1, fadeIn: 0.1, fadeOut: 0.3, delay });
      }
      this.later(c.at, () => {
        this.flash(c.x, c.z, c.ring * 1.6, look.hot, 0.9, 0.3);
        this.shock(c.x, c.z, 1, size * 0.95, look.main, 0.6, 0.85);
        this.ring(c.x, c.z, 1, size * 0.8, look.hot, 0.5, 0.8, 0.04);
        this.bits(c.x, 0.2, c.z, c.ring * 0.8, look, 30, 1.6);
        this.sparks(c.x, 1, c.z, look.hot, 24, 14, 0.6, 0.8);
        if (c.hot) {
          // a pillar of fire, flames climbing in it, the floor cracked and smoking
          this.column(c.x, c.z, 5.6, 22, look.main, 0.9, 0.9, 0, 0.05, 0.3, 3);
          this.column(c.x, c.z, 2.4, 26, look.hot, 0.7, 0.95, 0, 0.05, 0.3, 1.2);
          for (let k = 0; k < this.n(40, 16); k++) {
            const a = rnd(0, TAU);
            const r = Math.sqrt(Math.random()) * 2.2;
            this.p({ s: 'flame', x: c.x + Math.cos(a) * r, y: rnd(0.2, 3), z: c.z + Math.sin(a) * r, vx: Math.cos(a) * rnd(0, 1.5), vy: rnd(8, 18), vz: Math.sin(a) * rnd(0, 1.5), life: rnd(0.5, 0.9), size: rnd(0.8, 1.6), size1: 0.2, color: k % 3 ? look.main : look.hot, add: true, rot: rnd(0, TAU), drag: 1.1, fadeOut: 0.4, delay: rnd(0, 0.5) });
          }
          this.p({ s: 'crack', x: c.x, y: 0.07, z: c.z, life: secs - c.at + 0.8, size: c.ring * 3.2, color: this.split, alpha: 0.55, mode: 'flat', add: false, rot: rnd(0, TAU), fadeIn: 0.03, fadeOut: 0.6 });
          this.dust(c.x, c.z, c.ring, 0x2a2220, 12, 0.42);
        } else {
          // spikes of ice burst out of the floor round it, in two rings, and cold mist rolls out
          for (let k = 0; k < this.n(20, 10); k++) {
            const outer = k % 2 === 1;
            const a = (k / 20) * TAU + rnd(-0.12, 0.12);
            const r = c.ring * (outer ? rnd(1.25, 1.6) : rnd(0.75, 1.05));
            const w = outer ? rnd(0.6, 0.9) : rnd(0.9, 1.5);
            const tall = outer ? rnd(2, 3.2) : rnd(3.6, 6.4);
            this.p({ s: 'shard', x: c.x + Math.cos(a) * r, y: 0, z: c.z + Math.sin(a) * r, life: rnd(1.1, 1.5), size: w, stretch: tall / w, color: k % 3 ? ICE : WHITE, alpha: 0.95, mode: 'up', add: true, fadeIn: 0.05, fadeOut: 0.65, delay: outer ? rnd(0.07, 0.13) : rnd(0, 0.04) });
          }
          this.column(c.x, c.z, 3, 20, look.main, 0.5, 0.7, 0, 0.05, 0.3, 1.5);
          this.p({ s: 'frost', x: c.x, y: 0.07, z: c.z, life: secs - c.at + 0.8, size: c.ring * 3.4, color: PALE_ICE, alpha: 0.5, mode: 'flat', add: true, rot: rnd(0, TAU), fadeIn: 0.03, fadeOut: 0.6 });
          this.dust(c.x, c.z, c.ring * 1.2, 0xe6f8ff, 14, 0.45, 0, 0.5);
        }
        this.onFlash(look.main, 0.3);
        this.onShake(c.hot ? 0.8 : 0.7, c.x, c.z);
      });
      // they can be hit: each flares once
      this.ring(c.x, c.z, c.ring * 0.6, c.ring * 3, look.hot, 0.5, 0.8, secs);
      this.p({ s: 'spark', x: c.x, y: c.ring, z: c.z, life: 0.3, size: 3, size1: 5.5, color: look.hot, alpha: 0.85, add: true, rot: rnd(0, TAU), fadeOut: 0.25, delay: secs });
    }
    // where fire and ice meet between them: steam, from the middle outwards along the whole line
    const [mx, mz] = [(x + tx) / 2, (z + tz) / 2];
    const span = Math.hypot(tx - x, tz - z) || 1;
    const [qx, qz] = [-(tz - z) / span, (tx - x) / span];
    const meet = METEORS.twin * secs + 0.24;
    this.ring(mx, mz, 0.5, 6, WHITE, 0.5, 0.7, meet);
    this.glint(mx, 1.4, mz, 5, WHITE, 0.25, 0.7, meet);
    const reach = Math.min(size * 0.75, 12);
    const puffs = this.n(34, 16);
    for (let k = 0; k < puffs; k++) {
      const j = rnd(-1, 1);
      const [px, pz] = [mx + qx * j * reach + rnd(-0.7, 0.7), mz + qz * j * reach + rnd(-0.7, 0.7)];
      const delay = meet + Math.abs(j) * 0.3 + rnd(0, 0.1);
      this.p({ s: k % 2 ? 'smoke' : 'puff', x: px, y: rnd(0.2, 0.8), z: pz, vx: rnd(-0.5, 0.5), vy: rnd(3.5, 7), vz: rnd(-0.5, 0.5), life: rnd(1.1, 1.7), size: rnd(1.3, 2), size1: rnd(3.6, 5), color: 0xf2f6fa, alpha: 0.5, rot: rnd(0, TAU), spin: rnd(-0.5, 0.5), drag: 1.1, fadeIn: 0.1, fadeOut: 0.35, delay });
      if (k % 3 === 0) this.p({ s: 'glow', x: px, y: 0.1, z: pz, life: 0.3, size: 2.6, size1: 3.6, color: PALE, alpha: 0.5, mode: 'flat', add: true, fadeOut: 0.2, delay });
    }
    this.later(secs, () => this.onShake(0.25, mx, mz));
  }

  // ---- P3: time runs backwards

  /**
   * 時律機神 at (x, z): the image of it that stood in stopped time flies apart, hangs in the air, and time
   * runs backwards to put it together (REWIND in entrance.ts: the model's own parts do the same). The burst
   * throws pale splinters and cogs that stop dead; a clock lies on the floor round it, its hands standing
   * still, then sweeping backwards faster and faster, a light running the wrong way round the rim of the
   * arena; everything that hung is drawn back in; and when it snaps together the clock strikes: a flash, a
   * ring over the floor, cogs skidding away.
   */
  private enterRewind(x: number, z: number, ring: number, size: number, secs: number): void {
    const hang = REWIND.hang * secs;
    const snap = REWIND.snap * secs;
    const heart = 5.2;
    // ---- it flies apart, and everything stops where it is
    this.glint(x, heart, z, 8, STILL, 0.25, 0.9);
    this.ring(x, z, 1, 10, STILL, 0.4, 0.8);
    this.onFlash(0xd8f8ff, 0.3);
    this.onShake(0.35, x, z);
    const n = this.n(54, 24);
    const drag = 9;
    for (let k = 0; k < n; k++) {
      const a = rnd(0, TAU);
      const up = rnd(-0.35, 0.9);
      const v = rnd(36, 82);
      const [vx, vy, vz] = [Math.cos(a) * v, up * v * 0.6, Math.sin(a) * v];
      const [px, py, pz] = [x + Math.cos(a) * rnd(0, 1.2), heart + rnd(-2.5, 2), z + Math.sin(a) * rnd(0, 1.2)];
      const cog = k % 5 === 0;
      const s: Sprite = cog ? 'gear' : k % 3 ? 'shard' : 'mote';
      const big = cog ? rnd(0.5, 0.9) : rnd(0.3, 0.6);
      const color = k % 4 === 0 ? PALE_GOLD : k % 2 ? WHITE : STILL;
      this.p({ s, x: px, y: py, z: pz, vx, vy, vz, life: hang + 0.3, size: big, color, alpha: 0.9, add: true, rot: rnd(0, TAU), drag, fadeIn: 0.03, fadeOut: 0.8 });
      // where it hangs; from there it is drawn back as the clock runs backwards, the far ones first
      const [hx, hy, hz] = [px + vx / drag, Math.max(0.4, py + vy / drag), pz + vz / drag];
      const life = (snap - hang) * rnd(0.55, 0.95);
      this.p({ s, x: hx, y: hy, z: hz, vx: (x - hx) / life, vy: (heart - hy) / life, vz: (z - hz) / life, life, size: big, size1: big * 0.4, color, alpha: 0.9, add: true, rot: rnd(0, TAU), spin: cog ? -9 : -4, fadeIn: 0.2, fadeOut: 0.9, delay: snap - life });
    }
    // ---- the clock on the floor: still while time is, then backwards, faster and faster
    const base = rnd(0, TAU);
    let [minute, hour, wheel, rim, beat, owed] = [rnd(0, TAU), rnd(0, TAU), 0, 0, 0, 0];
    this.scene(snap, (t, dt) => {
      const k = t <= hang ? 0 : (t - hang) / (snap - hang);
      const rate = k * k * 16 + (k > 0 ? 1 : 0);
      minute -= rate * dt;
      hour -= (rate / 12) * dt * 3;
      wheel -= rate * 0.22 * dt;
      rim -= (rate * 0.55 + (k > 0 ? 0.4 : 0)) * dt;
      const color = k > 0 ? PALE_GOLD : STILL;
      this.hands(x, z, minute, hour, color, 0.55 + 0.3 * k);
      beat -= dt;
      if (beat <= 0) {
        beat = 0.28;
        this.gears(x, z, base, wheel, -rate * 0.22, color, 0.42, 0.35, 0.7, 0.55 + 0.6 * k);
        for (let j = 0; j < 12; j++) this.mark(j, size, color, 0.42, 0.75, 0.3, 0.7);
      }
      if (k <= 0) return;
      // the light running round the rim, the wrong way
      const r = size - 1.5;
      const p = this.puff('glow', Math.sin(rim) * r, 0.1, -Math.cos(rim) * r, 0.3, 2, PALE_GOLD);
      p.mode = 'flat';
      p.alpha = 0.7;
      this.fire();
      // motes winding in towards it
      owed += (10 + 30 * k) * dt * this.vfx.particles.density;
      while (owed >= 1) {
        owed--;
        const a = rnd(0, TAU);
        const d = rnd(4, 9) * (1 - k * 0.4);
        const life = rnd(0.3, 0.5);
        const q = this.puff('mote', x + Math.cos(a) * d, heart + rnd(-3.5, 3), z + Math.sin(a) * d, life, rnd(0.25, 0.42), k > 0.5 ? WHITE : PALE_GOLD);
        q.vx = (-Math.cos(a) * d) / life + Math.sin(a) * 3;
        q.vz = (-Math.sin(a) * d) / life - Math.cos(a) * 3;
        q.size1 = 0.08;
        q.fadeIn = 0.2;
        q.fadeOut = 0.7;
        this.fire();
      }
    });
    // rings closing on it over the last second, quicker and quicker
    let gap = (snap - hang) * 0.3;
    for (let t = hang + gap; t < snap - 0.1; t += gap, gap *= 0.7) this.ring(x, z, ring * 2.8, ring * 0.5, PALE_GOLD, Math.max(0.16, gap * 0.9), 0.6, t, heart);
    // ---- it snaps together: the clock strikes
    this.later(snap, () => {
      this.flash(x, z, ring * 1.4, WHITE, 0.8, 0.25);
      this.glint(x, heart, z, 10, WHITE, 0.2, 0.95);
      this.p({ s: 'flare', x, y: heart, z, life: 0.4, size: 10, size1: 22, color: 0xfff6dc, add: true, fadeOut: 0.2 });
      this.ring(x, z, 1, size * 1.2, PALE_GOLD, 0.5, 0.9);
      this.shock(x, z, 0.5, size, WHITE, 0.55, 0.5, 0.03);
      this.sparks(x, heart, z, GOLD, 26, 13, 0.55, 0.6);
      // cogs skidding away over the floor
      for (let k = 0; k < this.n(9, 5); k++) {
        const a = (k / 9) * TAU + rnd(-0.2, 0.2);
        const v = rnd(9, 15);
        this.p({ s: 'gear', x: x + Math.cos(a) * 1.5, y: 0.08, z: z + Math.sin(a) * 1.5, vx: Math.cos(a) * v, vz: Math.sin(a) * v, life: rnd(0.7, 1), size: rnd(1.2, 2.2), color: PALE_GOLD, alpha: 0.7, mode: 'flat', add: true, rot: rnd(0, TAU), spin: k % 2 ? 7 : -7, drag: 2.2, fadeOut: 0.4 });
      }
      // the clock goes on, forwards, at its own pace
      const rest = secs - snap + 0.5;
      this.gears(x, z, base, wheel, 1.2, PALE_GOLD, rest, 0.05, 0.5, 1.2);
      for (let j = 0; j < 12; j++) this.mark(j, size, PALE_GOLD, rest, 0.8, 0.05, 0.5);
      this.onFlash(0xfff1cf, 0.35);
      this.onShake(0.6, x, z);
    });
    // gold rising off it while it settles, and a last ring when it can be hit
    for (let k = 0; k < this.n(22, 10); k++) {
      const a = rnd(0, TAU);
      const d = rnd(0.6, 1.2) * ring;
      this.p({ s: 'mote', x: x + Math.cos(a) * d, y: rnd(0.3, 6), z: z + Math.sin(a) * d, vy: rnd(1.5, 3.5), life: rnd(0.5, 0.8), size: rnd(0.26, 0.42), color: k % 2 ? GOLD : WHITE, add: true, fadeIn: 0.15, fadeOut: 0.5, delay: rnd(snap + 0.05, secs - 0.2) });
    }
    this.ring(x, z, ring * 0.6, ring * 3, WHITE, 0.5, 0.8, secs);
    this.later(secs, () => this.onShake(0.2, x, z));
  }

  // ---- P4: the cutscene

  /**
   * 終式 rises out of the boss of P3 (ASCENT in entrance.ts, which the two models and the camera follow).
   * The old boss, which fell at (ox, oz), is struck still and light breaks out of it; it rises and drifts
   * over to (x, z), its plate peeling off in splinters that fall away while it turns to light, a clock on
   * the floor under it running backwards and the light of the whole floor going up to it; it falls in on
   * itself, everything drawn into one point; the point bursts and the new form is there, high up; it comes
   * down in a column of violet light, feathers falling round it, and where it touches down a ring runs over
   * the whole floor.
   */
  private enterAscent(x: number, z: number, ox: number, oz: number, ring: number, size: number, secs: number): void {
    const A = ASCENT;
    const [still, risen, gone, formed, landed] = [A.still * secs, A.risen * secs, A.gone * secs, A.formed * secs, A.landed * secs];
    const HOVER = 0.45;
    const HEART = 4.7;
    const floor = Math.min(size * 0.85, 17);
    /** where the old boss is at t: on the floor (x, z), its feet's height, its heart's */
    const body = (t: number): [number, number, number, number] => {
      const h = holdOf('ascent', 'old', t, secs);
      const along = h?.along ?? 1;
      const lift = h?.lift ?? ASCENT_HIGH.lead;
      return [ox + (x - ox) * along, oz + (z - oz) * along, HOVER + lift, HOVER + lift + HEART];
    };
    // ---- struck still
    this.glint(ox, HOVER + HEART, oz, 7, WHITE, 0.3, 0.9);
    this.ring(ox, oz, 1, 11, PALE, 0.5, 0.75);
    this.onFlash(WHITE, 0.25);
    this.onShake(0.35, ox, oz);
    const base = rnd(0, TAU);
    let [minute, hour, wheel, beat, pulse, tremor] = [rnd(0, TAU), rnd(0, TAU), 0, 0, 0.2, 0];
    let [crack, peel, wind, rise, inward, shut] = [0, 0, 0, 0, 0, 0];
    const dens = (): number => this.vfx.particles.density;
    this.scene(gone, (t, dt) => {
      const [bx, bz, feet, heart] = body(t);
      if (t < still) {
        // light breaks through the plate here and there
        crack += 16 * dt * dens();
        while (crack >= 1) {
          crack--;
          const a = rnd(0, TAU);
          const [px, py, pz] = [bx + Math.cos(a) * rnd(0.8, 1.5), feet + rnd(1.2, 7), bz + Math.sin(a) * rnd(0.8, 1.5)];
          let p = this.puff('spark', px, py, pz, 0.16, rnd(0.6, 1.3), WHITE);
          p.rot = rnd(0, TAU);
          p.alpha = 0.9;
          this.fire();
          p = this.puff('streak', px, py, pz, rnd(0.2, 0.35), 0.12, PALE_ICE);
          p.mode = 'stretch';
          p.stretch = 5;
          p.vx = Math.cos(a) * rnd(4, 9);
          p.vy = rnd(-1, 4);
          p.vz = Math.sin(a) * rnd(4, 9);
          p.size1 = 0.03;
          this.fire();
        }
        pulse -= dt;
        if (pulse <= 0) {
          pulse = 0.42;
          this.ring(bx, bz, 1.5, 5.5, PALE_ICE, 0.5, 0.5);
        }
        return;
      }
      if (t < risen) {
        const k = (t - still) / (risen - still);
        // its plate peels off in splinters that fall away
        peel += (12 + 36 * k) * dt * dens();
        while (peel >= 1) {
          peel--;
          const a = rnd(0, TAU);
          const r = rnd(0.9, 1.7);
          const v = rnd(1.5, 4.5);
          const p = this.puff('shard', bx + Math.cos(a) * r, feet + rnd(0.8, 7.4), bz + Math.sin(a) * r, rnd(1, 1.6), rnd(0.36, 0.8), Math.random() < 0.3 ? 0xe3b43e : Math.random() < 0.5 ? 0xeef1f7 : 0xaeb8cc);
          p.add = false;
          p.vx = Math.cos(a) * v;
          p.vy = rnd(-0.5, 2.5);
          p.vz = Math.sin(a) * v;
          p.g = 7;
          p.drag = 0.6;
          p.rot = rnd(0, TAU);
          p.spin = rnd(-7, 7);
          p.fadeOut = 0.6;
          this.fire();
        }
        // light winding up round it, two strands
        wind += 26 * dt * dens();
        while (wind >= 1) {
          wind--;
          const strand = Math.random() < 0.5 ? 0 : Math.PI;
          const a = t * 4.2 + strand + rnd(-0.15, 0.15);
          const r = 2.7 - 0.9 * k;
          const p = this.puff(Math.random() < 0.5 ? 'mote' : 'glow', bx + Math.cos(a) * r, feet + rnd(0.2, 3), bz + Math.sin(a) * r, rnd(0.7, 1), rnd(0.4, 0.66), Math.random() < 0.5 ? GOLD : 0xfff3c8);
          p.vx = -Math.sin(a) * 3.4;
          p.vy = rnd(4.5, 7);
          p.vz = Math.cos(a) * 3.4;
          p.size1 = 0.14;
          p.drag = 0.5;
          p.fadeIn = 0.1;
          this.fire();
        }
        // the light of the whole floor goes up to it
        rise += (6 + 14 * k) * dt * dens();
        while (rise >= 1) {
          rise--;
          const a = rnd(0, TAU);
          const d = Math.sqrt(Math.random()) * floor;
          this.draw(Math.random() < 0.2 ? 'glow' : 'mote', x + Math.cos(a) * d, rnd(0.1, 0.6), z + Math.sin(a) * d, bx, heart, bz, rnd(0.7, 1), rnd(0.32, 0.54), Math.random() < 0.6 ? GOLD : 0xfff3c8, 0);
        }
      } else {
        // it falls in on itself: everything is drawn into the point
        const k = (t - risen) / (gone - risen);
        inward += (50 + 60 * k) * dt * dens();
        while (inward >= 1) {
          inward--;
          const a = rnd(0, TAU);
          const up = rnd(-0.7, 0.7);
          const d = rnd(8, 16);
          const life = rnd(0.24, 0.4);
          const [px, py, pz] = [bx + Math.cos(a) * Math.cos(up) * d, Math.max(0.3, heart + Math.sin(up) * d), bz + Math.sin(a) * Math.cos(up) * d];
          const p = this.puff('streak', px, py, pz, life, rnd(0.14, 0.24), Math.random() < 0.5 ? WHITE : Math.random() < 0.5 ? GOLD : PALE_VIOLET);
          p.mode = 'stretch';
          p.stretch = 7;
          p.vx = (bx - px) / life;
          p.vy = (heart - py) / life;
          p.vz = (bz - pz) / life;
          p.size1 = 0.04;
          p.fadeIn = 0.2;
          p.fadeOut = 0.8;
          this.fire();
        }
        shut -= dt;
        if (shut <= 0) {
          shut = 0.13;
          this.ring(bx, bz, 8 * (1 - k) + 2, 0.4, WHITE, 0.28, 0.8, 0, heart);
        }
        const p = this.puff('glow', bx, heart, bz, 0.09, 3 + 5 * k, WHITE);
        p.alpha = 0.6 + 0.4 * k;
        this.fire();
        tremor -= dt;
        if (tremor <= 0) {
          tremor = 0.15;
          this.onShake(0.06 + 0.12 * k, bx, bz);
        }
      }
      // the clock on the floor under it runs backwards, faster and faster
      const k = (t - still) / (gone - still);
      const rate = 0.6 + k * k * 18;
      minute -= rate * dt;
      hour -= (rate / 4) * dt;
      wheel -= rate * 0.2 * dt;
      const fade = t < risen ? 1 : 1 - (t - risen) / (gone - risen);
      this.hands(bx, bz, minute, hour, PALE_GOLD, (0.4 + 0.3 * k) * fade);
      beat -= dt;
      if (beat <= 0) {
        beat = 0.28;
        this.gears(bx, bz, base, wheel, -rate * 0.2, PALE_GOLD, 0.42, 0.35, 0.7, (0.9 + k) * fade);
        for (let j = 0; j < 12; j++) this.mark(j, size, PALE_GOLD, 0.42, 0.7 * fade, 0.3, 0.7);
        // a thin shaft of light from the floor up into it
        if (t < risen) this.column(bx, bz, 2.2, feet + 4, 0xfff3c8, 0.42, 0.22, 0, 0.3, 0.6, 1.5);
      }
    });
    // three times on the way up a whole layer of plate breaks off at once
    for (const share of [0.12, 0.42, 0.72]) {
      const at = still + (risen - still) * share;
      this.later(at, () => {
        const [bx, bz, feet, heart] = body(at);
        this.glint(bx, heart, bz, 7, WHITE, 0.2, 0.85);
        this.ring(bx, bz, 1, 6, 0xfff3c8, 0.35, 0.7, 0, heart - 1);
        for (let k = 0; k < this.n(22, 10); k++) {
          const a = rnd(0, TAU);
          const r = rnd(0.9, 1.6);
          const v = rnd(3, 8);
          this.p({ s: k % 4 === 0 ? 'chunk' : 'shard', x: bx + Math.cos(a) * r, y: feet + rnd(1, 7.2), z: bz + Math.sin(a) * r, vx: Math.cos(a) * v, vy: rnd(0, 4), vz: Math.sin(a) * v, life: rnd(1.1, 1.7), size: rnd(0.5, 1.05), color: k % 3 === 0 ? 0xe3b43e : k % 3 === 1 ? 0xeef1f7 : 0xaeb8cc, add: false, rot: rnd(0, TAU), spin: rnd(-8, 8), g: 9, drag: 0.7, fadeOut: 0.65 });
        }
        this.sparks(bx, heart, bz, 0xfff3c8, 14, 9, 0.4, 0.5);
        this.onShake(0.22, bx, bz);
      });
    }
    // ---- the point bursts: the new form is there, high over (x, z)
    const top = HOVER + ASCENT_HIGH.lead + HEART * 1.08;
    this.later(gone + 0.06, () => {
      this.p({ s: 'flare', x, y: top, z, life: 0.7, size: 22, size1: 56, color: WHITE, add: true, fadeOut: 0.2 });
      this.p({ s: 'glow', x, y: top, z, life: 0.6, size: 14, size1: 34, color: 0xb57cff, alpha: 0.9, add: true, fadeOut: 0.2 });
      this.p({ s: 'spark', x, y: top, z, life: 0.5, size: 12, size1: 24, color: WHITE, alpha: 0.9, add: true, rot: rnd(0, TAU), spin: 2, fadeOut: 0.25 });
      this.ring(x, z, 1, size * 1.3, WHITE, 0.6, 0.95, 0, top);
      this.ring(x, z, 1, size * 1.1, PALE_VIOLET, 0.8, 0.8, 0.08, top - 1.2);
      this.shock(x, z, 1, size * 1.4, PALE_VIOLET, 0.8, 0.55, 0.05);
      for (let k = 0; k < this.n(70, 30); k++) {
        const a = rnd(0, TAU);
        const up = rnd(-0.8, 0.8);
        const v = rnd(10, 30);
        this.p({ s: k % 5 === 0 ? 'feather' : k % 2 ? 'shard' : 'mote', x, y: top, z, vx: Math.cos(a) * Math.cos(up) * v, vy: Math.sin(up) * v, vz: Math.sin(a) * Math.cos(up) * v, life: rnd(0.7, 1.3), size: rnd(0.34, 0.7), color: k % 3 === 0 ? GOLD : k % 3 === 1 ? 0xb57cff : PALE_VIOLET, add: true, rot: rnd(0, TAU), spin: rnd(-5, 5), g: 3, drag: 1.6, fadeOut: 0.5 });
      }
      this.onFlash(0xe9dcff, 0.75);
      this.onShake(0.85, x, z);
    });
    // ---- it comes down in a column of its own light
    const down = landed - formed;
    this.column(x, z, 9, 40, 0xb57cff, down + 0.5, 0.26, formed - 0.2, 0.15, 0.85, 7);
    this.column(x, z, 2.8, 42, PALE_VIOLET, down + 0.4, 0.5, formed - 0.15, 0.15, 0.85, 2);
    this.p({ s: 'rune', x, y: 0.085, z, life: down + 1, size: ring * 1.2 * RUNE, size1: ring * 1.9 * RUNE, color: PALE_GOLD, alpha: 0.55, mode: 'flat', add: true, spin: -0.8, fadeIn: 0.15, fadeOut: 0.85, delay: formed });
    let [fall, trail, turn, wheel2, wave] = [0, 0, 0, 0, 0];
    this.later(formed, () =>
      this.scene(down, (t, dt) => {
        const h = holdOf('ascent', 'lead', formed + t, secs);
        const feet = HOVER + (h?.lift ?? 0);
        const k = t / down;
        // feathers and motes come down round it
        fall += 26 * dt * dens();
        while (fall >= 1) {
          fall--;
          const a = rnd(0, TAU);
          const r = rnd(1.5, 5.5);
          const p = this.puff(Math.random() < 0.4 ? 'feather' : 'mote', x + Math.cos(a) * r, feet + rnd(2, 11), z + Math.sin(a) * r, rnd(0.9, 1.3), rnd(0.3, 0.55), Math.random() < 0.5 ? GOLD : 0xb57cff);
          p.vx = rnd(-0.5, 0.5);
          p.vy = -rnd(2, 4.5);
          p.vz = rnd(-0.5, 0.5);
          p.rot = rnd(0, TAU);
          p.spin = rnd(-1.5, 1.5);
          p.fadeIn = 0.15;
          this.fire();
        }
        // the light it sheds stays behind over it
        trail += 16 * dt * dens();
        while (trail >= 1) {
          trail--;
          const a = rnd(0, TAU);
          const p = this.puff('glow', x + Math.cos(a) * rnd(0.6, 2.2), feet + rnd(1, 8.5), z + Math.sin(a) * rnd(0.6, 2.2), rnd(0.5, 0.8), rnd(0.5, 0.9), Math.random() < 0.5 ? PALE_VIOLET : 0xfff3c8);
          p.vy = rnd(2, 4);
          p.size1 = 0.12;
          p.alpha = 0.8;
          this.fire();
        }
        // its clock on the floor, forwards now, and a slow pulse running out from under it
        turn += dt;
        wheel2 += 1.4 * dt;
        if (turn >= 0.28) {
          turn = 0;
          this.gears(x, z, base, wheel2, 1.4, PALE_VIOLET, 0.42, 0.35, 0.7, 1.2);
        }
        wave -= dt;
        if (wave <= 0) {
          wave = 0.62 - 0.3 * k;
          this.ring(x, z, 2, 12, PALE_VIOLET, 0.7, 0.45);
        }
      }),
    );
    // ---- it touches down
    this.later(landed, () => {
      const mid = 4.6;
      this.ring(x, z, ring, size * 1.5, WHITE, 0.6, 0.95);
      this.shock(x, z, ring * 0.6, size * 1.5, 0xfff1cf, 0.7, 0.85, 0.03);
      this.shock(x, z, ring * 0.4, size * 1.35, PALE_VIOLET, 0.85, 0.65, 0.14);
      this.shock(x, z, ring * 0.3, size * 1.2, 0xfff1cf, 1, 0.45, 0.28);
      this.flash(x, z, ring * 2, 0xfff1cf, 0.9, 0.34);
      this.column(x, z, 12, 40, 0xfff6dc, 0.5, 0.8, 0, 0.05, 0.2, 5);
      this.p({ s: 'rune', x, y: 0.09, z, life: 0.9, size: ring * 1.9 * RUNE, size1: ring * 2.5 * RUNE, color: PALE_GOLD, alpha: 0.9, mode: 'flat', add: true, spin: -0.8, fadeOut: 0.3 });
      this.p({ s: 'flare', x, y: mid, z, life: 0.55, size: 16, size1: 34, color: 0xfff6dc, add: true, fadeOut: 0.2 });
      this.p({ s: 'spark', x, y: mid, z, life: 0.45, size: 9, size1: 15, color: WHITE, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.25 });
      for (let k = 0; k < this.n(48, 20); k++) {
        const a = rnd(0, TAU);
        const v = rnd(9, 24);
        this.p({ s: k % 2 ? 'shard' : 'mote', x, y: rnd(0.4, 3), z, vx: Math.cos(a) * v, vy: rnd(0, 6), vz: Math.sin(a) * v, life: rnd(0.55, 1), size: rnd(0.32, 0.6), color: k % 2 ? 0xb57cff : GOLD, add: true, rot: rnd(0, TAU), spin: rnd(-5, 5), g: 5, drag: 1.3, fadeOut: 0.5 });
      }
      // gold coming down over the whole floor after it
      for (let k = 0; k < this.n(46, 20); k++) {
        const a = rnd(0, TAU);
        const d = Math.sqrt(Math.random()) * floor;
        this.p({ s: k % 4 === 0 ? 'feather' : 'mote', x: x + Math.cos(a) * d, y: rnd(3, 9), z: z + Math.sin(a) * d, vx: rnd(-0.4, 0.4), vy: -rnd(1.2, 2.6), vz: rnd(-0.4, 0.4), life: rnd(1, 1.7), size: rnd(0.28, 0.5), color: k % 2 ? GOLD : 0xfff3c8, add: true, rot: rnd(0, TAU), spin: rnd(-1.2, 1.2), fadeIn: 0.15, fadeOut: 0.5, delay: rnd(0.05, 0.9) });
      }
      this.onFlash(0xfff1cf, 0.55);
      this.onShake(0.9, x, z);
      this.later(0.3, () => this.onShake(0.4, x, z));
    });
    // the fight goes on: a last ring from under it
    this.ring(x, z, ring * 0.6, ring * 3, WHITE, 0.5, 0.7, secs);
  }

  // ------------------------------------------------------------------ enemies going down

  /**
   * An enemy went down at (x, z): `ring` its size (the radius of its target ring), `el` what it is made of.
   * An add bursts; a boss comes apart over a second and a half, light breaking out of it, and goes in one
   * last burst.
   */
  defeat(x: number, z: number, ring: number, el: Element, boss: boolean): void {
    // the ultimate changing stage has its own show for the boss that goes
    if (this.time - this.changedAt < 0.6) return;
    const look = LOOKS[el];
    const tall = ring * 1.5;
    if (!boss) {
      this.glint(x, tall * 0.5, z, ring * 1.6, look.hot, 0.2, 0.85);
      this.ring(x, z, ring * 0.3, ring * 1.8, look.hot, 0.4, 0.7);
      this.bits(x, tall * 0.4, z, ring * 0.5, look, 10, 0.8);
      this.sparks(x, tall * 0.5, z, look.main, 10, 6, 0.4);
      this.dust(x, z, ring * 0.6, look.dust ?? look.smoke, 3, 0.3);
      return;
    }
    // whatever it was casting ends with it
    this.stop();
    this.falling = true;
    this.glint(x, tall * 0.55, z, ring * 1.5, look.hot, 0.25, 0.9);
    this.flash(x, z, ring * 1.5, look.hot, 0.45, 0.25);
    this.bits(x, tall * 0.4, z, ring * 0.5, look, 12, 0.9);
    this.sparks(x, tall * 0.5, z, look.hot, 14, 9, 0.45);
    this.onShake(0.4, x, z);
    // it bursts here and there
    for (let k = 0; k < 6; k++) {
      const delay = 0.15 + k * 0.19 + rnd(-0.04, 0.04);
      const a = rnd(0, TAU);
      const d = rnd(0.2, 0.55) * ring;
      const [bx, by, bz] = [x + Math.cos(a) * d, rnd(0.3, 1.15) * tall, z + Math.sin(a) * d];
      this.glint(bx, by, bz, ring * 0.9, look.hot, 0.18, 0.95, delay);
      this.p({ s: 'spark', x: bx, y: by, z: bz, life: 0.22, size: ring * 0.6, size1: ring * 1.1, color: look.hot, alpha: 0.9, add: true, rot: rnd(0, TAU), fadeOut: 0.2, delay });
      this.sparks(bx, by, bz, look.main, 7, 7, 0.4, 0.6, delay);
      this.p({ s: 'smoke', x: bx, y: by, z: bz, vy: rnd(0.8, 1.6), life: rnd(0.8, 1.1), size: ring * 0.3, size1: ring * 0.75, color: look.smoke, alpha: 0.4, rot: rnd(0, TAU), fadeIn: 0.1, fadeOut: 0.3, delay });
    }
    // light breaks out of it, ray by ray
    for (let k = 0; k < 7; k++) {
      const delay = 0.25 + k * 0.14;
      this.p({ s: 'streak', x, y: tall * 0.55, z, life: 1.45 - delay, size: ring * 0.55, size1: ring * 0.9, stretch: 1, color: k % 2 ? look.hot : look.main, alpha: 0.75, add: true, rot: (k * TAU) / 7 + rnd(-0.3, 0.3), spin: rnd(-0.3, 0.3), fadeIn: 0.25, fadeOut: 0.85, delay });
      this.p({ s: 'streak', x, y: tall * 0.55, z, life: 1.45 - delay, size: ring * 2.6, size1: ring * 4.4, color: k % 2 ? look.hot : look.main, alpha: 0.6, add: true, rot: (k * TAU) / 7 + rnd(-0.3, 0.3), fadeIn: 0.25, fadeOut: 0.85, delay });
    }
    this.later(0.75, () => this.onShake(0.25, x, z));
    this.later(1.4, () => {
      // the last of it
      // (a ball of light wider than about 2.4 times its height is cut by the floor along a hard line: the floor gets a flat one)
      this.glint(x, tall * 0.55, z, ring * 1.7, look.hot, 0.32, 0.95);
      this.flash(x, z, ring * 2.8, look.hot, 0.8, 0.4);
      this.p({ s: 'flare', x, y: tall * 0.55, z, life: 0.45, size: ring * 3.4, size1: ring * 6.5, color: look.hot, add: true, fadeOut: 0.2 });
      this.ring(x, z, ring * 0.4, ring * 4.2, look.hot, 0.5, 0.85);
      this.ring(x, z, ring * 0.3, ring * 2.6, WHITE, 0.6, 0.5, 0.08);
      this.bits(x, tall * 0.4, z, ring * 0.6, look, 34, 1.25);
      this.sparks(x, tall * 0.5, z, look.main, 26, 13, 0.6, 0.6);
      this.dust(x, z, ring * 0.9, look.dust ?? look.smoke, 8, 0.32, 0, 0.8);
      // what it was, rising away
      for (let k = 0; k < this.n(22, 10); k++) {
        const a = rnd(0, TAU);
        const d = rnd(0.1, 0.8) * ring;
        this.p({ s: 'mote', x: x + Math.cos(a) * d, y: rnd(0.3, tall), z: z + Math.sin(a) * d, vx: rnd(-0.4, 0.4), vy: rnd(1.5, 4), vz: rnd(-0.4, 0.4), life: rnd(0.9, 1.6), size: rnd(0.25, 0.5), color: k % 2 ? look.hot : look.main, add: true, fadeIn: 0.1, fadeOut: 0.5, delay: rnd(0.05, 0.5) });
      }
      this.onFlash(look.hot, 0.3);
      this.onShake(0.6, x, z);
    });
    this.falling = false;
  }

  /**
   * A boss with `hp` of its HP left (0–1), called every frame: below 30% it gives off smoke, sparks or
   * whatever it is made of; below 10% more of it, and now and then something in it gives. `tall`: how high
   * its body stands, metres. What it gives off starts at its surface (inside the body nobody would see it).
   */
  wounded(id: string, x: number, z: number, ring: number, el: Element, hp: number, dt: number, tall = ring * 1.4): void {
    if (hp <= 0 || hp >= 0.3) return;
    let h = this.hurt.get(id);
    if (!h) {
      h = { owed: 0, burst: rnd(0.4, 1.2), seen: this.time };
      this.hurt.set(id, h);
    }
    h.seen = this.time;
    const bad = hp < 0.1;
    const step = Math.min(dt, 0.1);
    h.owed += (bad ? 18 : 9) * (0.6 + ring / 6) * step * this.vfx.particles.density;
    while (h.owed >= 1) {
      h.owed--;
      this.leak(x, z, ring, tall, el, bad);
    }
    if (!bad) return;
    h.burst -= step;
    if (h.burst > 0) return;
    h.burst = rnd(0.6, 1.3);
    this.spurt(x, z, ring, tall, el);
  }

  /** One wisp, drop or spark from somewhere on a hurt boss's body. */
  private leak(x: number, z: number, ring: number, tall: number, el: Element, bad: boolean): void {
    const look = LOOKS[el];
    const a = rnd(0, TAU);
    const d = rnd(0.5, 0.72) * ring;
    const [px, py, pz] = [x + Math.cos(a) * d, rnd(0.3, 0.95) * tall, z + Math.sin(a) * d];
    const big = (0.7 + ring / 8) * (bad ? 1.5 : 1.25);
    const pick = Math.random();
    let p: Puff;
    switch (el) {
      case 'rock':
        // pale dust (its own stone is dark: dust of the same colour would not show), stones, and the fire inside showing through
        if (pick < 0.45) {
          p = this.puff('puff', px, py, pz, rnd(1.2, 1.7), 0.7 * big, 0xf0dfc2);
          p.add = false;
          p.size1 = 1.9 * big;
          p.vx = Math.cos(a) * rnd(0.2, 0.7);
          p.vy = rnd(-0.6, 0.2);
          p.vz = Math.sin(a) * rnd(0.2, 0.7);
          p.alpha = 0.6;
          p.fadeIn = 0.15;
        } else if (pick < 0.72) {
          p = this.puff('chunk', px, py, pz, rnd(0.5, 0.75), rnd(0.28, 0.5), look.bits[pick < 0.6 ? 0 : 1]);
          p.add = false;
          p.vx = Math.cos(a) * rnd(0.3, 1.2);
          p.vz = Math.sin(a) * rnd(0.3, 1.2);
          p.g = 12;
          p.spin = rnd(-6, 6);
          p.fadeOut = 0.7;
        } else {
          p = this.puff('glow', px, py, pz, rnd(0.5, 0.9), (bad ? 0.9 : 0.65) * big, pick < 0.9 ? 0xff8a3a : look.hot);
          p.size1 = 0.25 * big;
          p.alpha = 0.85;
          p.fadeIn = 0.25;
        }
        break;
      case 'ice':
        if (pick < 0.6) {
          p = this.puff('puff', px, py, pz, rnd(1.3, 1.8), 0.7 * big, look.smoke);
          p.add = false;
          p.size1 = 2 * big;
          p.vx = Math.cos(a) * rnd(0.2, 0.6);
          p.vy = -rnd(0.3, 0.8);
          p.vz = Math.sin(a) * rnd(0.2, 0.6);
          p.alpha = 0.55;
          p.fadeIn = 0.15;
        } else {
          p = this.puff(pick < 0.85 ? 'shard' : 'flake', px, py, pz, rnd(0.5, 0.8), rnd(0.3, 0.5), pick < 0.85 ? look.main : look.hot);
          p.vx = Math.cos(a) * rnd(0.2, 1);
          p.vz = Math.sin(a) * rnd(0.2, 1);
          p.g = 8;
          p.spin = rnd(-5, 5);
        }
        break;
      case 'mercury':
        p = this.puff('drop', px, py, pz, rnd(0.5, 0.8), rnd(0.26, 0.44), look.bits[pick < 0.5 ? 0 : 1]);
        p.add = false;
        p.vx = Math.cos(a) * rnd(0, 0.6);
        p.vz = Math.sin(a) * rnd(0, 0.6);
        p.g = 11;
        p.fadeOut = 0.7;
        break;
      case 'holy':
        if (pick < 0.7) {
          p = this.puff('mote', px, py, pz, rnd(0.7, 1.1), rnd(0.3, 0.5), pick < 0.35 ? look.main : look.hot);
          p.vx = Math.cos(a) * rnd(0.2, 0.8);
          p.vy = rnd(0.8, 2);
          p.vz = Math.sin(a) * rnd(0.2, 0.8);
          p.fadeIn = 0.15;
        } else {
          p = this.puff('shard', px, py, pz, rnd(0.5, 0.8), rnd(0.2, 0.34), look.main);
          p.vx = Math.cos(a) * rnd(0.3, 1);
          p.vz = Math.sin(a) * rnd(0.3, 1);
          p.g = 7;
          p.spin = rnd(-5, 5);
        }
        break;
      case 'void':
        if (pick < 0.55) {
          p = this.puff('smoke', px, py, pz, rnd(1.3, 1.8), 0.7 * big, look.smoke);
          p.add = false;
          p.size1 = 2 * big;
          p.vy = rnd(0.6, 1.4);
          p.alpha = 0.7;
          p.rot = rnd(0, TAU);
          p.fadeIn = 0.15;
        } else {
          p = this.puff('shard', px, py, pz, rnd(0.5, 0.8), rnd(0.2, 0.34), pick < 0.8 ? look.main : look.hot);
          p.vx = Math.cos(a) * rnd(0.3, 1);
          p.vz = Math.sin(a) * rnd(0.3, 1);
          p.g = 7;
          p.spin = rnd(-5, 5);
        }
        break;
      default:
        // the machines and the fire: dark smoke, and sparks or embers out of the wound
        if (pick < (bad ? 0.5 : 0.65)) {
          p = this.puff('smoke', px, py, pz, rnd(1.4, 2), 0.75 * big, look.smoke);
          p.add = false;
          p.size1 = 2.2 * big;
          p.vx = rnd(-0.2, 0.2);
          p.vy = rnd(1.1, 2);
          p.vz = rnd(-0.2, 0.2);
          p.alpha = 0.7;
          p.rot = rnd(0, TAU);
          p.spin = rnd(-0.5, 0.5);
          p.fadeIn = 0.12;
          p.fadeOut = 0.35;
        } else if (el === 'fire') {
          p = this.puff('flame', px, py, pz, rnd(0.4, 0.65), rnd(0.5, 0.8), pick < 0.85 ? look.main : look.hot);
          p.size1 = 0.08;
          p.vy = rnd(1.5, 3);
          p.fadeIn = 0.1;
        } else {
          p = this.puff('streak', px, py, pz, rnd(0.35, 0.55), rnd(0.14, 0.22), el === 'arc' && pick > 0.85 ? look.deep : look.main);
          p.size1 = 0.03;
          p.vx = Math.cos(a) * rnd(1.5, 4);
          p.vy = rnd(0.5, 3.5);
          p.vz = Math.sin(a) * rnd(1.5, 4);
          p.mode = 'stretch';
          p.stretch = 5;
          p.g = 11;
          p.drag = 1.5;
        }
        break;
    }
    this.fire();
  }

  /** Something in a boss that is nearly down gives: a flash on its body and what flies from it. */
  private spurt(x: number, z: number, ring: number, tall: number, el: Element): void {
    const look = LOOKS[el];
    const a = rnd(0, TAU);
    const d = rnd(0.5, 0.72) * ring;
    const [px, py, pz] = [x + Math.cos(a) * d, rnd(0.35, 0.9) * tall, z + Math.sin(a) * d];
    let p = this.puff('glow', px, py, pz, 0.16, ring * 0.55, look.hot);
    p.size1 = ring * 0.9;
    p.alpha = 0.9;
    this.fire();
    p = this.puff('spark', px, py, pz, 0.18, ring * 0.45, look.hot);
    p.size1 = ring * 0.8;
    p.rot = rnd(0, TAU);
    p.alpha = 0.9;
    this.fire();
    for (let k = 0; k < 6; k++) {
      const b = rnd(0, TAU);
      p = this.puff('streak', px, py, pz, rnd(0.3, 0.5), rnd(0.1, 0.16), k % 2 ? look.main : look.hot);
      p.size1 = 0.03;
      p.vx = Math.cos(b) * rnd(2, 5.5);
      p.vy = rnd(0, 4);
      p.vz = Math.sin(b) * rnd(2, 5.5);
      p.mode = 'stretch';
      p.stretch = 5;
      p.g = 10;
      p.drag = 1.8;
      this.fire();
    }
  }
}

/** nobody to draw on (a show that went off by itself) */
const NOBODY: readonly Spot[] = [];
