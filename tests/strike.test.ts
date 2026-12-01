import { describe, expect, it } from 'vitest';
import { RULES, sec } from '../shared/constants';
import { encounterById } from '../shared/encounters';
import type { JobId } from '../shared/jobs';
import type { FightEvent, SnapTele } from '../shared/protocol';
import type { BossScript, Entry, MechDef } from '../shared/sim/boss';
import { Fight } from '../shared/sim/fight';

/**
 * The `strike` event (v0.9): the moment a boss attack goes off the client is told its area where it really
 * was, its colour, what kind of circle it is and whether the party did it right, so the effect can be drawn
 * there. Players p0 (tank), p1 (healer), p2, p3 (DPS); the boss stands in the middle.
 */
type Strike = Extract<FightEvent, { k: 'strike' }>;

function fight(entries: Entry[], opts: { hidden?: BossScript['hidden']; jobs?: JobId[] } = {}): Fight {
  const script: BossScript = { kind: 'colossus', auto: 0, tele: 3, edge: 'wall', enrage: { name: '測試狂暴', cast: 10 }, phases: [{ name: '測試', entries }], hidden: opts.hidden };
  const jobs = opts.jobs ?? ['guardian', 'priest', 'brawler', 'sorcerer'];
  const f = new Fight(encounterById('colossus'), true, jobs.map((job, k) => ({ id: `p${k}`, name: `P${k}`, job })), 42, { script, hpScale: 1 });
  for (let k = 0; k < RULES.countdown; k++) f.step();
  return f;
}

/** Steps the fight, collecting its events and every telegraph that was ever shown (by id). */
function run(f: Fight, ticks: number, seen = new Map<number, SnapTele>()): { ev: FightEvent[]; seen: Map<number, SnapTele> } {
  const ev: FightEvent[] = [];
  for (let k = 0; k < ticks; k++) {
    f.step();
    const s = f.snapshot();
    ev.push(...(s.ev ?? []));
    for (const t of s.tg ?? []) seen.set(t.i, t);
  }
  return { ev, seen };
}

const strikes = (ev: FightEvent[]): Strike[] => ev.filter((e): e is Strike => e.k === 'strike');
const put = (f: Fight, id: string, x: number, z: number) => {
  const p = f.players.get(id)!;
  p.x = x;
  p.z = z;
};
const one = (m: MechDef, cast = 2): Entry[] => [{ at: 1, name: '測試招', cast, mechs: [m] }];
const whole = (cast = 2, extra = 0) => sec(1 + cast + extra) + 4;

describe('strike events', () => {
  it('a circle round the boss says so, with its area and the boss as its source', () => {
    const f = fight(one({ k: 'chariot', r: 10, dmg: 100 }));
    const { ev, seen } = run(f, whole());
    const [s, ...rest] = strikes(ev);
    expect(rest).toHaveLength(0);
    expect(s!.s).toEqual(['c', 0, 0, 10]);
    expect(s!.c).toBe('o');
    expect(s!.v).toBe('B');
    expect(s!.f).toBe(f.brain!.foe.id);
    // the telegraph it belongs to was shown with the same look
    expect(seen.get(s!.i)?.v).toBe('B');
  });

  it('carries the shape of a donut, a fan and strips', () => {
    const donut = strikes(run(fight(one({ k: 'donut', r0: 8, dmg: 100 })), whole()).ev);
    expect(donut).toHaveLength(1);
    expect(donut[0]!.s.slice(0, 4)).toEqual(['d', 0, 0, 8]);

    const cone = strikes(run(fight(one({ k: 'cone', deg: 120, dmg: 100 })), whole()).ev);
    expect(cone).toHaveLength(1);
    expect(cone[0]!.s[0]).toBe('f');
    expect(cone[0]!.s[5]).toBe(120);

    const lines = strikes(run(fight(one({ k: 'lines', w: 6, dmg: 100, gap: 2, waves: [[-12, 0, 12]] })), whole()).ev);
    expect(lines).toHaveLength(3);
    for (const l of lines) {
      expect(l.s[0]).toBe('l');
      expect(l.s[5]).toBe(6);
    }
  });

  it('falling rocks are marked as falling, one event each', () => {
    const { ev, seen } = run(fight(one({ k: 'rocks', r: 5, dmg: 100, count: 3, waves: 2, gap: 2 })), whole(2, 4));
    const all = strikes(ev);
    expect(all).toHaveLength(6);
    for (const s of all) {
      expect(s.v).toBe('F');
      expect(s.s[0]).toBe('c');
      expect(s.s[3]).toBe(5);
      // it went off where it was shown
      expect(seen.get(s.i)?.s.slice(0, 4)).toEqual(s.s.slice(0, 4));
    }
  });

  it('a landing is marked as one', () => {
    const { ev } = run(fight(one({ k: 'jump', to: [6, 6], land: { r: 7, dmg: 100 } })), whole(2, 2));
    const land = strikes(ev).filter((s) => s.v === 'L');
    expect(land).toHaveLength(1);
    expect(land[0]!.s).toEqual(['c', 6, 6, 7]);
  });

  it('a spread goes off where its holder stands then, and says whether it caught someone else', () => {
    const f = fight(one({ k: 'spread', r: 5, dmg: 100, count: 'all' }, 3));
    run(f, sec(1) + 2);
    // p0 and p1 on top of each other, the others far away
    put(f, 'p0', 10, 10);
    put(f, 'p1', 10, 11);
    put(f, 'p2', -12, 0);
    put(f, 'p3', 0, -14);
    const all = strikes(run(f, sec(3) + 4).ev);
    expect(all).toHaveLength(4);
    const at = (x: number, z: number) => all.find((s) => s.s[1] === x && s.s[2] === z)!;
    expect(at(10, 10).ok).toBe(0);
    expect(at(10, 11).ok).toBe(0);
    expect(at(-12, 0).ok).toBe(1);
    expect(at(0, -14).ok).toBe(1);
    for (const s of all) expect(s.c).toBe('p');
  });

  it('a stack says whether enough shared it', () => {
    const alone = fight(one({ k: 'stack', r: 4, dmg: 400, groups: 1 }, 3));
    run(alone, sec(1) + 2);
    // everyone apart: whoever holds it stands alone
    put(alone, 'p0', 12, 12);
    put(alone, 'p1', -12, 12);
    put(alone, 'p2', 12, -12);
    put(alone, 'p3', -12, -12);
    const bad = strikes(run(alone, sec(3) + 4).ev);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.c).toBe('y');
    expect(bad[0]!.ok).toBe(0);

    const together = fight(one({ k: 'stack', r: 4, dmg: 400, groups: 1 }, 3));
    run(together, sec(1) + 2);
    for (const id of ['p0', 'p1', 'p2', 'p3']) put(together, id, 8, 8);
    const good = strikes(run(together, sec(3) + 4).ev);
    expect(good).toHaveLength(1);
    expect(good[0]!.ok).toBe(1);
    expect(good[0]!.s.slice(0, 3)).toEqual(['c', 8, 8]);
  });

  it('a tower says whether it was soaked', () => {
    const tower: MechDef = { k: 'tower', count: 1, need: 2, r: 3, dmg: 100, fail: 500 };
    const empty = fight(one(tower, 3));
    const shown = run(empty, sec(1) + 2).seen;
    const t = [...shown.values()].find((x) => x.s[0] === 'T')!;
    for (const id of ['p0', 'p1', 'p2', 'p3']) put(empty, id, Number(t.s[1]) + 12, Number(t.s[2]));
    const bad = strikes(run(empty, sec(3) + 4).ev);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.s[0]).toBe('T');
    expect(bad[0]!.ok).toBe(0);

    const full = fight(one(tower, 3));
    const t2 = [...run(full, sec(1) + 2).seen.values()].find((x) => x.s[0] === 'T')!;
    put(full, 'p0', Number(t2.s[1]), Number(t2.s[2]));
    put(full, 'p1', Number(t2.s[1]), Number(t2.s[2]));
    put(full, 'p2', Number(t2.s[1]) + 12, Number(t2.s[2]));
    put(full, 'p3', Number(t2.s[1]) + 12, Number(t2.s[2]));
    const good = strikes(run(full, sec(3) + 4).ev);
    expect(good).toHaveLength(1);
    expect(good[0]!.ok).toBe(1);
  });

  it('an attack that is never shown still strikes', () => {
    const f = fight(one({ k: 'cone', deg: 120, dmg: 100 }), { hidden: ['cone'] });
    const { ev, seen } = run(f, whole());
    const all = strikes(ev);
    expect(all).toHaveLength(1);
    expect(all[0]!.s[0]).toBe('f');
    expect(seen.has(all[0]!.i)).toBe(false);
  });

  it('a knockback strikes too, with no ground area of its own', () => {
    const push = strikes(run(fight(one({ k: 'knockback', dist: 8 })), whole()).ev);
    expect(push).toHaveLength(1);
    expect(push[0]!.s).toEqual(['k', 0, 0, 8]);
  });
});
