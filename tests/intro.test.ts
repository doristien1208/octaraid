import { describe, expect, it } from 'vitest';
import { RULES, sec } from '../shared/constants';
import { encounterById } from '../shared/encounters';
import type { JobId } from '../shared/jobs';
import type { FightEvent } from '../shared/protocol';
import { scriptFor } from '../shared/bosses';
import type { BossScript } from '../shared/sim/boss';
import { Bot } from '../shared/sim/bot';
import { Fight } from '../shared/sim/fight';

/**
 * A stage's entrance (v0.9.2, the ultimate): when the stage before it ends, its boss stands there for a few
 * seconds, cannot be hit and does nothing; the stage's timeline and enrage clock start when it is over.
 */
const stage = (kind: BossScript['kind'], extra: Partial<BossScript> = {}): BossScript => ({
  kind,
  auto: 500,
  tele: 3,
  edge: 'wall',
  enrage: { name: `${kind}狂暴`, cast: 5 },
  phases: [{ name: kind, entries: [{ at: 1, name: `${kind}全場`, cast: 1, mechs: [{ k: 'raidwide', dmg: 100 }] }] }],
  ...extra,
});

function staged(start = 0, cutscene = false): Fight {
  const script: BossScript = {
    ...stage('liquid'),
    phases: [],
    stages: [
      { script: stage('liquid'), hp: 0.4, enrageAt: 60 },
      cutscene ? { script: stage('ember'), hp: 0.6, enrageAt: 30, intro: 4, cutscene: true } : { script: stage('ember'), hp: 0.6, enrageAt: 30, intro: 3 },
    ],
  };
  const jobs: JobId[] = ['guardian', 'priest', 'brawler', 'sorcerer'];
  const f = new Fight(encounterById('ultimate'), true, jobs.map((job, k) => ({ id: `p${k}`, name: `P${k}`, job })), 1, { script, hpScale: 1, stage: start });
  for (let k = 0; k < RULES.countdown; k++) f.step();
  return f;
}

function run(f: Fight, ticks: number): FightEvent[] {
  const out: FightEvent[] = [];
  for (let k = 0; k < ticks; k++) {
    f.step();
    out.push(...(f.snapshot().ev ?? []));
  }
  return out;
}

describe('a stage\'s entrance', () => {
  it('the new boss cannot be hit and does nothing until it is over; then its clock starts', () => {
    const f = staged();
    f.step();
    const b = f.brain!;
    b.foe.hp = 0;
    run(f, 2);
    expect(b.foe.kind).toBe('ember');
    expect(f.hittable(b.foe)).toBe(false);
    const sg = f.snapshot().sg!;
    expect(sg[0]).toBe(1);
    expect(sg[1]).toBe(0);
    expect(sg[3]?.[1]).toBe(sec(3));
    expect(sg[3]![0]).toBeGreaterThan(sec(3) - 5);
    // nothing at all for the rest of the three seconds: no cast, no attack, no damage
    const during = run(f, sec(3) - 6);
    expect(during.filter((e) => e.k === 'bcast' || e.k === 'boss' || e.k === 'dmg')).toHaveLength(0);
    expect(f.hittable(b.foe)).toBe(false);
    // over: it can be hit, the fourth value is gone, and its first cast comes a second into its own clock
    const after = run(f, 8);
    expect(f.hittable(b.foe)).toBe(true);
    expect(f.snapshot().sg).toHaveLength(3);
    expect(after.some((e) => e.k === 'bcast')).toBe(false);
    const cast = run(f, sec(1));
    expect(cast.some((e) => e.k === 'bcast' && e.n === 'ember全場')).toBe(true);
    // the enrage counts from the end of the entrance: 30 s after it, not 27
    expect(f.snapshot().sg![1]).toBeLessThan(sec(2));
    run(f, sec(26));
    expect(f.phase).toBe('fight');
    run(f, sec(4));
    expect(f.result?.reason).toBe('enrage');
  });

  it('is not played when the fight starts from that stage', () => {
    const f = staged(1);
    f.step();
    const b = f.brain!;
    expect(b.foe.kind).toBe('ember');
    expect(f.hittable(b.foe)).toBe(true);
    expect(f.snapshot().sg).toHaveLength(3);
  });

  it('healing during it makes no enmity on the boss that is arriving; after it, it does', () => {
    const f = staged();
    f.step();
    const b = f.brain!;
    b.foe.hp = 0;
    run(f, 2);
    expect(b.arriving).toBe(true);
    const tank = f.players.get('p0')!;
    tank.hp = 2000;
    expect(f.use('p1', 1, { target: 'p0' })).toBe('ok');
    run(f, sec(2));
    expect(tank.hp).toBeGreaterThan(4000);
    expect(b.foe.enmity.get('p1') ?? 0).toBe(0);
    // the entrance is over: the same heal now counts
    run(f, sec(1.2));
    expect(b.arriving).toBe(false);
    tank.hp = 2000;
    expect(f.use('p1', 1, { target: 'p0' })).toBe('ok');
    run(f, sec(2));
    expect(b.foe.enmity.get('p1') ?? 0).toBeGreaterThan(0);
  });

  it('a computer healer uses it to heal, though there is nothing to fight', () => {
    const f = staged();
    f.step();
    const b = f.brain!;
    b.foe.hp = 0;
    run(f, 2);
    const healer = new Bot(f, 'p1');
    const tank = f.players.get('p0')!;
    tank.hp = 2000;
    for (let k = 0; k < sec(3) - 6; k++) {
      healer.think();
      f.step();
    }
    expect(b.arriving).toBe(true);
    expect(tank.hp).toBeGreaterThan(4000);
  });

  it('the ultimate: 熾核與凍核, 時律機神 and 時律機神・終式 each arrive with one, the last a cutscene', () => {
    const stages = scriptFor('ultimate', true)!.stages!;
    expect(stages.map((s) => s.intro ?? 0)).toEqual([0, 0, 3, 0, 3, 10]);
    expect(stages.map((s) => !!s.cutscene)).toEqual([false, false, false, false, false, true]);
  });
});

/**
 * An entrance that is a cutscene (the ultimate's last stage): the whole fight stands still for its length,
 * as if the game were paused: nothing runs, nobody can do anything, and it goes on exactly where it was.
 */
describe('an entrance that is a cutscene', () => {
  /** The fight with the first boss just fallen: the standstill has begun (one step of it has passed). */
  function held(): Fight {
    const f = staged(0, true);
    f.step();
    // something under way on every clock there is: a cast, the global cooldown, a jump
    expect(f.use('p1', 1, { target: 'p0' })).toBe('ok');
    f.jump('p3');
    run(f, 4);
    f.brain!.foe.hp = 0;
    run(f, 2);
    expect(f.brain!.foe.kind).toBe('ember');
    expect(f.holding).toBe(sec(4) - 1);
    return f;
  }
  /** What a snapshot says apart from its own count, the entrance's clock and the events. */
  const still = (f: Fight) => ({ ...f.snapshot(), k: 0, sg: undefined, ev: undefined });

  it('nothing runs: casts, cooldowns, statuses, HP and the clocks stand still, only the snapshots count on', () => {
    const f = held();
    const tank = f.players.get('p0')!;
    tank.hp = 2000;
    const a = f.snapshot();
    const before = still(f);
    const healer = before.p.find((p) => p.i === 'p1')!;
    expect(healer.c).toBeDefined();
    expect(healer.g[0]).toBeGreaterThan(0);
    expect(a.sg![3]).toEqual([sec(4) - 1, sec(4), 1]);
    const events = run(f, sec(4) - 2);
    expect(events).toHaveLength(0);
    const b = f.snapshot();
    expect(still(f)).toEqual(before);
    expect(b.k - a.k).toBe(sec(4) - 2);
    expect(b.el).toBe(a.el);
    expect(b.sg![3]).toEqual([1, sec(4), 1]);
    expect(f.hittable(f.brain!.foe)).toBe(false);
    // it is over: the boss can be hit, the heal that was half cast lands, the clocks run again
    run(f, 3);
    expect(f.holding).toBe(0);
    expect(f.hittable(f.brain!.foe)).toBe(true);
    expect(f.snapshot().sg).toHaveLength(3);
    run(f, sec(2));
    expect(tank.hp).toBeGreaterThan(4000);
    expect(f.snapshot().el).toBeGreaterThan(a.el);
  });

  it('nobody can move, jump or use a skill during it', () => {
    const f = held();
    const p = f.players.get('p3')!;
    const [x, z] = [p.x, p.z];
    expect(f.move('p3', x + 0.5, z, 0, 1000)).toEqual([x, z]);
    expect(f.move('p3', x, z, 0, 1033)).toBeNull();
    expect([p.x, p.z]).toEqual([x, z]);
    expect(f.use('p3', 0, { target: f.brain!.foe.id })).toBe('phase');
    expect(f.use('p1', 1, { target: 'p0' })).toBe('phase');
    f.jump('p3');
    run(f, 1);
    const row = f.snapshot().p.find((q) => q.i === 'p3')!;
    // the jump that was in the air when it began is over too: it would hang there for the whole cutscene
    expect(row.j).toBeUndefined();
    expect(row.m).toBe(0);
    // afterwards all of it works again
    run(f, sec(4));
    expect(f.move('p3', x + 0.1, z, 0, 9000)).toBeNull();
    expect(p.x).toBeCloseTo(x + 0.1, 5);
    f.jump('p3');
    expect(f.snapshot().p.find((q) => q.i === 'p3')!.j).toBe(0);
  });

  it('is not fighting time: the stage\'s enrage and the duty\'s time count from where they were', () => {
    const f = held();
    const at = f.snapshot().el;
    run(f, sec(4));
    expect(f.snapshot().el).toBeLessThanOrEqual(at + 2);
    run(f, sec(26));
    expect(f.phase).toBe('fight');
    run(f, sec(4));
    expect(f.result?.reason).toBe('enrage');
    // 30 s of the second stage and the moment before it: the 4 s of the cutscene are not in it
    expect(f.result!.time).toBeLessThanOrEqual(31);
  });

  it('computer players wait it out', () => {
    const f = held();
    const bots = ['p0', 'p1', 'p2', 'p3'].map((id) => new Bot(f, id));
    const tank = f.players.get('p0')!;
    tank.hp = 2000;
    const before = still(f);
    for (let k = 0; k < sec(4) - 2; k++) {
      for (const b of bots) b.think(1000 + k * 33);
      f.step();
    }
    expect(still(f)).toEqual(before);
  });

  it('is not played when the fight starts from that stage', () => {
    const f = staged(1, true);
    f.step();
    expect(f.holding).toBe(0);
    expect(f.hittable(f.brain!.foe)).toBe(true);
  });
});
