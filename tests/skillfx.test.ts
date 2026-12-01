import { describe, expect, it } from 'vitest';
import { JOBS, SPRINT, SPRINT_SLOT, skillAt, type Role } from '../shared/jobs';
import type { Puff } from '../client/game/particles';
import { SkillFx, type At, type Use } from '../client/game/skillfx';
import type { Vfx } from '../client/game/vfx';

/**
 * The players' skill effects (v0.9.1), without a screen: every skill of every job draws something, in
 * the air or in blue on the floor, and nothing of it could pass for a boss attack.
 */
function stage(density = 1) {
  const out: Puff[] = [];
  const vfx = { emit: (p: Puff) => out.push({ ...p }), particles: { density } } as unknown as Vfx;
  return { fx: new SkillFx(vfx), out };
}

const BOSS: At = { x: 0, y: 2.6, z: 0 };
const ALLY: At = { x: 6, y: 1.1, z: 8 };
const PARTY = [
  { x: 0, z: 5 },
  { x: 6, z: 8 },
  { x: -7, z: 7 },
  { x: 2, z: 13 },
];

function use(job: (typeof JOBS)[number], slot: number, step: number, amount = 1): Use {
  const skill = skillAt(job, slot)!;
  const to = skill.target === 'enemy' ? BOSS : skill.target === 'self' ? null : ALLY;
  return {
    job: job.id,
    skill,
    step,
    fxs: skill.combo ? skill.combo[step]! : skill.fx,
    x: 0,
    z: 6,
    f: Math.PI,
    me: () => ({ x: 0, y: 1.1, z: 6 }),
    to: to ? () => to : null,
    reach: to === BOSS ? 2.2 : 0,
    party: PARTY,
    amount,
    mine: amount >= 1,
  };
}

/** Plays the effect clock on for `secs`, so that what is on its way lands. */
function run(fx: SkillFx, secs: number): void {
  for (let t = 0; t <= secs; t += 1 / 60) fx.update(1 / 60, t);
}

/**
 * Could light of this colour lying on the floor pass for a boss telegraph? Those are strong orange, yellow,
 * purple and red; pale light (a heal's ring, a buff's) and blue, green, cyan and pink cannot.
 */
function likeTelegraph(color: number): boolean {
  const [r, g, b] = [(color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  if (max === min) return false;
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = (max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (sat < 0.5 || l < 0.3 || l > 0.76) return false;
  return hue < 65 || hue > 345 || (hue > 255 && hue < 300);
}

describe('skill effects', () => {
  const every: [string, (typeof JOBS)[number], number, number][] = [];
  for (const job of JOBS) {
    job.skills.forEach((sk, slot) => {
      for (const step of sk.combo ? [0, 1, 2] : [0]) every.push([`${job.name} ${sk.name}${sk.combo ? ` ${step + 1}` : ''}`, job, slot, step]);
    });
    every.push([`${job.name} ${SPRINT.name}`, job, SPRINT_SLOT, 0]);
  }

  it.each(every)('%s draws something', (_name, job, slot, step) => {
    const { fx, out } = stage();
    fx.update(0, 0);
    const blow = fx.use(use(job, slot, step));
    blow.crit = true;
    blow.direct = true;
    blow.pos = 1;
    run(fx, 1.6);
    expect(out.length).toBeGreaterThan(2);
    for (const p of out) {
      expect(Number.isFinite(p.x + p.y + p.z + p.life + p.size)).toBe(true);
      expect(p.life).toBeGreaterThan(0);
      // no light lies on the floor in a telegraph's colour (dark marks, cracks and burns, are not light)
      if (p.mode === 'flat' && p.y < 0.3 && p.add) expect(`${p.s} ${likeTelegraph(p.color) ? p.color.toString(16) : 'ok'}`).toBe(`${p.s} ok`);
    }
  });

  it('draws less of someone else\'s skill when effects are set to simpler, and nothing when off', () => {
    const sorcerer = JOBS.find((j) => j.id === 'sorcerer')!;
    const count = (amount: number) => {
      const { fx, out } = stage();
      fx.update(0, 0);
      fx.use(use(sorcerer, 4, 0, amount));
      run(fx, 1.6);
      return out.length;
    };
    const [all, lite, off] = [count(1), count(0.4), count(0)];
    expect(off).toBe(0);
    expect(lite).toBeGreaterThan(0);
    expect(lite).toBeLessThan(all * 0.75);
  });

  it('a critical hit draws more than a plain one', () => {
    const brawler = JOBS.find((j) => j.id === 'brawler')!;
    const count = (crit: boolean) => {
      const { fx, out } = stage();
      fx.update(0, 0);
      const blow = fx.use(use(brawler, 1, 0));
      blow.crit = crit;
      run(fx, 0.6);
      return out.length;
    };
    expect(count(true)).toBeGreaterThan(count(false));
  });

  it('the three Limit Breaks, a heal, a raise, a cast and the dragon draw', () => {
    for (const role of ['tank', 'healer', 'dps'] as Role[]) {
      const { fx, out } = stage();
      fx.update(0, 0);
      fx.limit(role, { x: 0, z: 6, party: PARTY, size: 20, at: role === 'dps' ? BOSS : null, r: 8, mine: true }, 1);
      run(fx, 1);
      expect(out.length).toBeGreaterThan(20);
    }
    const { fx, out } = stage();
    fx.update(0, 0);
    fx.heal(0, 6, 0.3, true, 1);
    const healed = out.length;
    expect(healed).toBeGreaterThan(5);
    fx.raise(0, 6, 1);
    expect(out.length).toBeGreaterThan(healed);
    const before = out.length;
    for (let k = 0; k < 30; k++) fx.casting('p1', 'sorcerer', 0, 6, Math.PI, k / 30, 1 / 60, 1);
    expect(out.length).toBeGreaterThan(before + 10);
    const cast = out.length;
    fx.pet({ x: 1, y: 3, z: 7 }, () => BOSS, 2.2, true, 1);
    run(fx, 1);
    expect(out.length).toBeGreaterThan(cast + 10);
  });
});
