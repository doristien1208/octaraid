import { describe, expect, it } from 'vitest';
import { scriptFor } from '../shared/bosses';
import { ENCOUNTERS } from '../shared/encounters';
import { Ambience } from '../client/game/ambience';
import { ASCENT, ASCENT_HIGH, METEORS, REWIND, barsAt, entranceOf, gloomAt, holdOf, isCutscene, shotOf } from '../client/game/entrance';
import type { Puff } from '../client/game/particles';
import { SHOW_NAMES, ShowFx } from '../client/game/showfx';
import type { Element, Vfx } from '../client/game/vfx';

/**
 * The big moments and the air of the arenas (v0.9.2), without a screen: every signature move has a build-up
 * and the move itself, a change of stage, a boss that falls and one that is nearly down all draw something,
 * and so do running feet and a landing.
 */
function stage(density = 1) {
  const out: Puff[] = [];
  const vfx = { emit: (p: Puff) => out.push({ ...p }), particles: { density }, bright: false } as unknown as Vfx;
  return { vfx, out };
}

const ELEMENTS: Element[] = ['rock', 'ice', 'bolt', 'fire', 'mercury', 'holy', 'void', 'arc'];
const PARTY = [
  { x: 0, z: 5 },
  { x: 6, z: 8 },
  { x: -7, z: 7 },
  { x: 2, z: 13 },
];
const BOSS = { x: 0, z: 0 };

/** Plays the show's clock on for `secs`, so that what is on its way is drawn. */
function run(fx: ShowFx, secs: number, from = 0): void {
  for (let t = 0; t <= secs; t += 1 / 60) fx.update(1 / 60, from + t);
}

describe('signature moves', () => {
  it('each has a build-up that draws during the cast', () => {
    expect(SHOW_NAMES.windup.length).toBeGreaterThan(8);
    for (const name of SHOW_NAMES.windup) {
      const { vfx, out } = stage();
      const fx = new ShowFx(vfx);
      expect(fx.windup(name, BOSS, 'rock', 4, 40), name).toBe(true);
      run(fx, 4);
      expect(out.length, name).toBeGreaterThan(5);
    }
  });

  it('each draws the move itself when it goes off', () => {
    expect(SHOW_NAMES.signature.length).toBeGreaterThan(8);
    for (const name of SHOW_NAMES.signature) {
      const { vfx, out } = stage();
      const fx = new ShowFx(vfx);
      expect(fx.signature(name, BOSS, 'ice', 40, PARTY), name).toBe(true);
      run(fx, 3);
      expect(out.length, name).toBeGreaterThan(10);
    }
  });

  it('a move without a show draws nothing and says so', () => {
    const { vfx, out } = stage();
    const fx = new ShowFx(vfx);
    expect(fx.windup('岩拳橫掃', BOSS, 'rock', 3, 40)).toBe(false);
    expect(fx.signature('岩拳橫掃', BOSS, 'rock', 40, PARTY)).toBe(false);
    run(fx, 3);
    expect(out).toHaveLength(0);
  });

  it('a build-up that is called off stops drawing', () => {
    const { vfx, out } = stage();
    const fx = new ShowFx(vfx);
    const name = SHOW_NAMES.windup[0]!;
    fx.windup(name, BOSS, 'rock', 4, 40);
    run(fx, 1);
    fx.stop();
    const before = out.length;
    run(fx, 3, 1);
    expect(out.length).toBe(before);
  });

  it('draws less on lower picture quality', () => {
    const count = (density: number) => {
      const { vfx, out } = stage(density);
      const fx = new ShowFx(vfx);
      for (const name of SHOW_NAMES.signature) fx.signature(name, BOSS, 'bolt', 40, PARTY);
      run(fx, 3);
      return out.length;
    };
    expect(count(0.35)).toBeLessThan(count(1) * 0.8);
  });
});

describe('the ultimate changing stage', () => {
  /** What a change of stage draws over `secs` (and a second more), frame by frame. */
  const drawn = (from: number, to: number, secs: number, old?: { x: number; z: number }) => {
    const { vfx, out } = stage();
    const fx = new ShowFx(vfx);
    fx.transition(from, to, to === 2 ? { x: -6, z: 0 } : BOSS, 22, secs, old);
    run(fx, Math.max(2, secs) + 1);
    return out;
  };

  it('every change draws something, an entrance more than an intermission, the cutscene the most', () => {
    const counts = [drawn(0, 1, 0), drawn(1, 2, 3), drawn(2, 3, 0), drawn(3, 4, 3), drawn(4, 5, 10, { x: 5, z: -3 })].map((o) => o.length);
    for (const n of counts) expect(n).toBeGreaterThan(10);
    expect(counts[1]!).toBeGreaterThan(counts[0]! * 2);
    expect(counts[3]!).toBeGreaterThan(counts[2]! * 2);
    expect(counts[4]!).toBeGreaterThan(Math.max(counts[1]!, counts[3]!));
  });

  it('the three entrances are not each other in other colours: each has what only it has', () => {
    const sprites = (o: Puff[]) => new Set(o.map((p) => `${p.s}/${p.mode ?? 'bill'}`));
    const [meteors, rewind, ascent] = [sprites(drawn(1, 2, 3)), sprites(drawn(3, 4, 3)), sprites(drawn(4, 5, 10))];
    // the meteors: ice standing up out of the floor, a cracked floor, steam; the clock on the floor is the other two's
    expect(meteors.has('shard/up')).toBe(true);
    expect(meteors.has('crack/flat')).toBe(true);
    expect(meteors.has('smoke/bill')).toBe(true);
    expect(meteors.has('gear/flat')).toBe(false);
    expect(rewind.has('gear/flat')).toBe(true);
    expect(rewind.has('shard/up')).toBe(false);
    expect(rewind.has('beam/up')).toBe(false);
    // the cutscene: plate falling away (painted, not light), feathers, its column
    expect(ascent.has('feather/bill')).toBe(true);
    expect(ascent.has('beam/up')).toBe(true);
    expect(rewind.has('feather/bill')).toBe(false);
  });

  it('the cutscene follows the old boss from where it fell to where the new one lands, and up', () => {
    const { vfx, out } = stage();
    const fx = new ShowFx(vfx);
    fx.transition(4, 5, { x: 0, z: 0 }, 22, 10, { x: 8, z: -6 });
    // while it is struck still, the light breaks out of it where it fell
    run(fx, 1);
    const early = out.filter((p) => p.s === 'spark');
    expect(early.length).toBeGreaterThan(3);
    for (const p of early) expect(Math.hypot(p.x - 8, p.z + 6)).toBeLessThan(2.5);
    // as it falls in on itself everything flies to one point high over the middle
    run(fx, 3.9, 1);
    out.length = 0;
    for (let t = 5.0; t < 5.4; t += 1 / 60) fx.update(1 / 60, t);
    const inward = out.filter((p) => p.s === 'streak' && p.mode === 'stretch');
    expect(inward.length).toBeGreaterThan(10);
    for (const p of inward) {
      const [ex, ey, ez] = [p.x + (p.vx ?? 0) * p.life, p.y + (p.vy ?? 0) * p.life, p.z + (p.vz ?? 0) * p.life];
      expect(Math.hypot(ex, ez)).toBeLessThan(0.5);
      expect(ey).toBeGreaterThan(10);
    }
  });

  it('a new change of stage ends what the last one was still drawing', () => {
    const { vfx, out } = stage();
    const fx = new ShowFx(vfx);
    fx.transition(3, 4, BOSS, 22, 3);
    run(fx, 1);
    fx.clear();
    out.length = 0;
    run(fx, 3, 1);
    expect(out).toHaveLength(0);
  });
});

describe("the entrances' script", () => {
  const FRAME = 1 / 60;

  it('each boss of the ultimate that has an entrance has one of its own, only the last a cutscene', () => {
    const stages = scriptFor('ultimate', true)!.stages!;
    const kinds = stages.filter((s) => (s.intro ?? 0) > 0).map((s) => entranceOf(s.script.kind));
    expect(kinds).toEqual(['meteors', 'rewind', 'ascent']);
    expect(kinds.map((k) => isCutscene(k!))).toEqual([false, false, true]);
    expect(stages.map((s) => !!s.cutscene)).toEqual(stages.map((s) => (s.intro ?? 0) > 0 && isCutscene(entranceOf(s.script.kind)!)));
    expect(entranceOf('liquid')).toBeNull();
  });

  it('the meteors: unseen, then down a slanted line faster and faster, the second after the first, and both stand before the end', () => {
    const secs = 3;
    for (const who of ['lead', 'twin'] as const) {
      const land = (who === 'lead' ? METEORS.lead : METEORS.twin) * secs;
      expect(holdOf('meteors', who, land - METEORS.fall - 0.05, secs)).toEqual({ shown: false });
      let last = holdOf('meteors', who, land - METEORS.fall + 0.001, secs)!;
      expect(last.lift).toBeGreaterThan(METEORS.high - 1);
      expect(last.slide).toBeGreaterThan(METEORS.out - 1);
      let step = 0;
      for (let t = land - METEORS.fall + FRAME; t < land; t += FRAME) {
        const h = holdOf('meteors', who, t, secs)!;
        expect(h.shown).toBe(true);
        expect(last.lift! - h.lift!).toBeGreaterThan(step - 1e-9);
        step = last.lift! - h.lift!;
        // a straight line: out and up in the same proportion
        expect(h.slide! / h.lift!).toBeCloseTo(METEORS.out / METEORS.high, 6);
        last = h;
      }
      expect(holdOf('meteors', who, land + 0.01, secs)!.lift).toBe(0);
      expect(holdOf('meteors', who, land + METEORS.settle + 0.01, secs)).toBeNull();
      expect(land + METEORS.settle).toBeLessThan(secs);
    }
    expect(METEORS.twin).toBeGreaterThan(METEORS.lead);
    // 凍核, which stood through the intermission, crouches and leaps into the sky, gone before the first one falls
    expect(holdOf('meteors', 'old', 0.1, secs)).toMatchObject({ shown: true, lift: 0 });
    expect(holdOf('meteors', 'old', 0.1, secs)!.size).toBeLessThan(1);
    let high = 0;
    for (let t = METEORS.leap * 0.35; t < METEORS.leap; t += FRAME) {
      const h = holdOf('meteors', 'old', t, secs)!;
      expect(h.lift!).toBeGreaterThanOrEqual(high);
      high = h.lift!;
    }
    expect(high).toBeGreaterThan(METEORS.high * 0.8);
    expect(holdOf('meteors', 'old', METEORS.leap + 0.01, secs)).toEqual({ shown: false });
    expect(holdOf('meteors', 'old', secs + 1, secs)).toEqual({ shown: false });
    expect(METEORS.leap).toBeLessThan(METEORS.lead * secs - METEORS.fall);
  });

  it('the rewind: it flies apart, hangs, and comes together backwards, slowly at first; the image before it is not shown', () => {
    const secs = 3;
    const at = (u: number) => holdOf('rewind', 'lead', u * secs, secs)!;
    expect(at(0).apart).toBe(0);
    expect(at(REWIND.burst * 0.5).apart).toBeGreaterThan(0.8);
    for (const u of [REWIND.burst + 0.01, REWIND.hang - 0.01]) {
      expect(at(u).apart).toBe(1);
      expect(at(u).tempo).toBe(0);
    }
    let last = 1;
    for (let u = REWIND.hang; u < REWIND.snap; u += 0.01) {
      const h = at(u);
      expect(h.apart).toBeLessThanOrEqual(last + 1e-9);
      expect(h.tempo).toBeLessThan(0);
      last = h.apart!;
    }
    // more than half of the way is still to go when two thirds of the time are gone
    expect(at(REWIND.hang + (REWIND.snap - REWIND.hang) * 0.66).apart).toBeGreaterThan(0.5);
    expect(at(REWIND.snap + 0.001).apart).toBe(0);
    expect(at(0.99).ghost).toBeLessThan(0.05);
    expect(holdOf('rewind', 'lead', secs, secs)).toBeNull();
    for (const t of [0, 1, 2.9, 5]) expect(holdOf('rewind', 'old', t, secs)).toEqual({ shown: false });
  });

  it('the ascent: the old boss rises, turns to light and shrinks to a point; the new form appears there and comes down', () => {
    const secs = 10;
    const old = (u: number) => holdOf('ascent', 'old', u * secs, secs)!;
    const lead = (u: number) => holdOf('ascent', 'lead', u * secs, secs);
    expect(old(0).lift).toBe(0);
    expect(old(0).along).toBe(0);
    expect(old(ASCENT.still * 0.5).tempo).toBeLessThan(1);
    expect(old(ASCENT.risen - 0.001).lift).toBeCloseTo(ASCENT_HIGH.old, 1);
    expect(old(ASCENT.risen - 0.001).light).toBeGreaterThan(0.98);
    expect(old(ASCENT.risen - 0.001).along).toBeGreaterThan(0.99);
    expect(old(ASCENT.risen - 0.001).tempo).toBeLessThan(-5);
    expect(old(ASCENT.gone - 0.001).size).toBeLessThan(0.05);
    expect(old(ASCENT.gone + 0.001)).toEqual({ shown: false });
    expect(old(2)).toEqual({ shown: false });
    expect(lead(ASCENT.gone - 0.001)).toEqual({ shown: false });
    // it appears where the other ended, all light
    const born = lead(ASCENT.gone + 0.001)!;
    expect(born.lift).toBeCloseTo(old(ASCENT.gone - 0.001).lift!, 1);
    expect(born.size).toBeLessThan(0.1);
    expect(born.light).toBe(1);
    expect(lead(ASCENT.formed)!.size ?? 1).toBeCloseTo(1, 2);
    expect(lead(ASCENT.landed)!.lift).toBeCloseTo(0, 5);
    expect(lead(ASCENT.landed)!.light).toBeCloseTo(0, 5);
    expect(lead(ASCENT.landed)!.tempo).toBeCloseTo(1, 5);
    // held (not grey and see-through) until the very end
    expect(lead(0.999)).not.toBeNull();
    expect(lead(1)).toBeNull();
    // nothing jumps from one frame to the next
    for (const who of ['old', 'lead'] as const) {
      let last: ReturnType<typeof holdOf> = null;
      for (let t = 0; t < secs; t += FRAME) {
        const h = holdOf('ascent', who, t, secs);
        if (h?.shown && last?.shown) {
          expect(Math.abs((h.lift ?? 0) - (last.lift ?? 0)), `${who} lift at ${t}`).toBeLessThan(0.25);
          expect(Math.abs((h.light ?? 0) - (last.light ?? 0)), `${who} light at ${t}`).toBeLessThan(0.12);
          expect(Math.abs((h.open ?? 0) - (last.open ?? 0)), `${who} open at ${t}`).toBeLessThan(0.1);
          expect((h.along ?? 1) - (last.along ?? 1), `${who} along at ${t}`).toBeGreaterThanOrEqual(0);
        }
        last = h;
      }
    }
  });

  it("the cutscene's camera glides from the player's own and back, never jumps, and stays over the floor", () => {
    const secs = 10;
    expect(shotOf(0, secs).w).toBe(0);
    expect(shotOf(secs, secs).w).toBe(0);
    expect(shotOf(secs * 0.5, secs).w).toBe(1);
    let last = shotOf(0, secs);
    for (let t = FRAME; t <= secs; t += FRAME) {
      const s = shotOf(t, secs);
      expect(s.eye, `eye at ${t}`).toBeGreaterThanOrEqual(0.8);
      expect(s.dist, `dist at ${t}`).toBeGreaterThan(8);
      expect(s.dist, `dist at ${t}`).toBeLessThan(20);
      expect(Math.abs(s.turn - last.turn), `turn at ${t}`).toBeLessThan(0.03);
      expect(Math.abs(s.front - last.front), `front at ${t}`).toBeLessThan(0.012);
      expect(Math.abs(s.dist - last.dist), `dist at ${t}`).toBeLessThan(0.6);
      expect(Math.abs(s.look - last.look), `look at ${t}`).toBeLessThan(0.5);
      expect(Math.abs(s.w - last.w), `w at ${t}`).toBeLessThan(0.05);
      last = s;
    }
    // it looks up at the boss as it rises, and it is low under the new form when that lands
    expect(shotOf(secs * ASCENT.risen, secs).look).toBeGreaterThan(shotOf(secs * ASCENT.still, secs).look + 5);
    expect(shotOf(secs * ASCENT.landed, secs).eye).toBeLessThan(2);
    // it has come round to the front of the new form by the time that lands, whichever side the player stood on
    expect(shotOf(secs * ASCENT.risen, secs).front).toBe(0);
    expect(shotOf(secs * ASCENT.landed, secs).front).toBe(1);
    // and it goes up before it is given back: the way to the player's own camera leads over the boss
    expect(shotOf(secs * 0.99, secs).eye).toBeGreaterThan(9);
    // the bars and the dark are there for the middle of it and gone by its end
    expect(barsAt(0.1, secs)).toBe(true);
    expect(barsAt(secs * ASCENT.landed, secs)).toBe(true);
    expect(barsAt(secs * 0.95, secs)).toBe(false);
    expect(gloomAt(0, secs)).toBe(0);
    expect(gloomAt(secs * ASCENT.risen, secs)).toBeGreaterThan(0.95);
    expect(gloomAt(secs * 0.9, secs)).toBe(0);
  });
});

describe('a boss going down', () => {
  it('falls apart, an add with less of it', () => {
    const drawn = (boss: boolean) => {
      const { vfx, out } = stage();
      const fx = new ShowFx(vfx);
      fx.defeat(0, 0, boss ? 4 : 1.6, 'rock', boss);
      run(fx, 3);
      return out.length;
    };
    expect(drawn(false)).toBeGreaterThan(5);
    expect(drawn(true)).toBeGreaterThan(drawn(false));
  });

  it('gives off something below 30% HP, more below 10%, nothing above', () => {
    for (const el of ELEMENTS) {
      const drawn = (hp: number) => {
        const { vfx, out } = stage();
        const fx = new ShowFx(vfx);
        for (let t = 0; t < 3; t += 1 / 60) {
          fx.wounded('boss', 0, 0, 4, el, hp, 1 / 60, 6);
          fx.update(1 / 60, t);
        }
        return out;
      };
      expect(drawn(0.5), el).toHaveLength(0);
      expect(drawn(0), el).toHaveLength(0);
      const hurt = drawn(0.2);
      expect(hurt.length, el).toBeGreaterThan(15);
      expect(drawn(0.05).length, el).toBeGreaterThan(hurt.length * 1.3);
      // it starts at the body's surface: inside the body nobody would see it
      for (const p of hurt) expect(Math.hypot(p.x, p.z), el).toBeGreaterThanOrEqual(4 * 0.5 - 1e-6);
    }
  });
});

describe("the arenas' air", () => {
  it('every arena has its own air, and dust at running feet and under a landing', () => {
    for (const enc of ENCOUNTERS) {
      const { vfx, out } = stage();
      const air = new Ambience(vfx, enc);
      for (let t = 0; t < 2; t += 1 / 60) air.update(1 / 60, t, { x: 0, z: 0 });
      expect(out.length, enc.id).toBeGreaterThan(5);

      // someone runs 6 m east at 6 m/s
      let before = out.length;
      for (let k = 0; k <= 60; k++) {
        air.update(1 / 60, 2 + k / 60, { x: 0, z: 0 });
        air.step('p0', -3 + k * 0.1, 4, 1 / 60, false);
      }
      const ran = out.slice(before).filter((p) => p.y < 0.5 && Math.abs(p.z - 4) < 1);
      expect(ran.length, enc.id).toBeGreaterThanOrEqual(4);

      before = out.length;
      air.land(5, 5);
      expect(out.length - before, enc.id).toBeGreaterThanOrEqual(4);
      air.dispose();
    }
  });

  it('standing still, or being moved further than feet can run, raises no dust', () => {
    const { vfx, out } = stage();
    const air = new Ambience(vfx, ENCOUNTERS[0]!);
    air.update(1 / 60, 0, { x: 0, z: 0 });
    const before = out.length;
    for (let k = 0; k < 30; k++) air.step('p0', 2, 2, 1 / 60, false);
    air.step('p0', 14, 2, 1 / 60, false);
    expect(out.length).toBe(before);
    air.dispose();
  });
});
