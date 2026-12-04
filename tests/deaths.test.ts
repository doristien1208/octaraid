import { describe, expect, it } from 'vitest';
import { RULES, sec } from '../shared/constants';
import { encounterById } from '../shared/encounters';
import type { FightEvent } from '../shared/protocol';
import type { BossScript, Entry, MechDef } from '../shared/sim/boss';
import { Fight } from '../shared/sim/fight';

/**
 * The record of who went down to what (v0.9.2): the move's name and how far past their HP the hit went,
 * in the `die` event and in the results. Players p0 (tank), p1 (healer), p2, p3 (DPS).
 */
function fight(entries: Entry[], edge: BossScript['edge'] = 'wall'): Fight {
  const script: BossScript = { kind: 'colossus', auto: 0, tele: 3, edge, enrage: { name: '測試狂暴', cast: 10 }, phases: [{ name: '測試', entries }] };
  const jobs = ['guardian', 'priest', 'brawler', 'sorcerer'] as const;
  const f = new Fight(encounterById('colossus'), true, jobs.map((job, k) => ({ id: `p${k}`, name: `P${k}`, job })), 42, { script, hpScale: 1 });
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

const one = (m: MechDef, name = '測試招', cast = 2): Entry[] => [{ at: 1, name, cast, mechs: [m] }];
const put = (f: Fight, id: string, x: number, z: number) => {
  const p = f.players.get(id)!;
  p.x = x;
  p.z = z;
};

describe('who went down to what', () => {
  it('notes the move and the overkill of the hit that did it', () => {
    const f = fight(one({ k: 'raidwide', dmg: 3000 }, '大地震'));
    // p2 has 1,000 HP left, p3 exactly what the hit takes, the others plenty
    f.players.get('p2')!.hp = 1000;
    f.players.get('p3')!.hp = 3000;
    const ev = run(f, sec(3) + 4);
    const died = ev.filter((e) => e.k === 'die');
    expect(died.map((e) => e.k === 'die' && e.i).sort()).toEqual(['p2', 'p3']);
    const d2 = died.find((e) => e.k === 'die' && e.i === 'p2')!;
    expect(d2.k === 'die' && d2.n).toBe('大地震');
    expect(d2.k === 'die' && d2.o).toBe(2000);
    const d3 = died.find((e) => e.k === 'die' && e.i === 'p3')!;
    expect(d3.k === 'die' && d3.o).toBe(0);
    expect(f.deathLog).toHaveLength(2);
    expect(f.deathLog.every((d) => d.n === '大地震' && d.t === 3)).toBe(true);
  });

  it('counts the overkill after mitigation and shields', () => {
    const f = fight(one({ k: 'raidwide', dmg: 4000 }, '大地震'));
    const p = f.players.get('p2')!;
    p.hp = 500;
    // 20% less, then a shield takes 1,000: 4,000 → 3,200 → 2,200 on 500 HP
    f.addStatus(p, { id: 'ironBody', src: 'p2', until: f.tick + sec(30), v: 0 }, false);
    f.addStatus(p, { id: 'starShield', src: 'p1', until: f.tick + sec(30), v: 1000 }, false);
    run(f, sec(3) + 4);
    expect(f.deathLog).toEqual([{ i: 'p2', t: 3, n: '大地震', o: 1700 }]);
  });

  it('a player put down outright has no overkill, only the move', () => {
    // line of sight with nothing to hide behind in this arena, set to kill
    const f = fight(one({ k: 'los', dmg: 0, kill: true }, '螺旋槳風'));
    run(f, sec(3) + 4);
    expect(f.deathLog).toHaveLength(4);
    for (const d of f.deathLog) {
      expect(d.n).toBe('螺旋槳風');
      expect(d.o).toBeUndefined();
    }
    // everyone down: a wipe, and the results carry the record in order
    run(f, 2);
    expect(f.result?.reason).toBe('wipe');
    expect(f.result?.deaths).toEqual(f.deathLog);
    expect(f.result?.stats.every((s) => s.deaths === 1)).toBe(true);
  });

  it('a fall off the cliff is noted with the move that pushed', () => {
    const f = fight(one({ k: 'knockback', dist: 12 }, '岩牢震擊'), 'cliff');
    run(f, sec(1) + 2);
    // p2 at the edge, the others near the boss where 12 m does not reach it
    put(f, 'p2', 0, 18);
    put(f, 'p0', 0, 3);
    put(f, 'p1', 3, 0);
    put(f, 'p3', -3, 0);
    const ev = run(f, sec(4));
    const fell = f.deathLog.filter((d) => d.f === 1);
    expect(fell).toEqual([{ i: 'p2', t: fell[0]!.t, n: '岩牢震擊', f: 1 }]);
    expect(ev.some((e) => e.k === 'die' && e.i === 'p2' && e.f === 1 && e.n === '岩牢震擊')).toBe(true);
  });

  it('leaves the record out of the results when nobody went down', () => {
    const f = fight(one({ k: 'raidwide', dmg: 100 }));
    run(f, sec(4));
    f.end('test');
    expect(f.result?.deaths).toBeUndefined();
  });
});
