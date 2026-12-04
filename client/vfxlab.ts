import * as THREE from 'three';
import type { FoeKind } from '../shared/bosses/foes';
import { TICK_MS } from '../shared/constants';
import { ENCOUNTERS } from '../shared/encounters';
import { JOBS, LIMIT_BREAKS, ROLE_NAMES, SPRINT, SPRINT_SLOT, jobById, skillAt, type Fx, type JobId, type Role, type SkillInfo } from '../shared/jobs';
import { faceTowards } from '../shared/sim/arena';
import type { FightEvent, SnapStatus, SnapTele, Snapshot } from '../shared/protocol';
import { STATUS, STATUS_IDS, type StatusId } from '../shared/status';
import { scriptFor } from '../shared/bosses';
import { Ambience } from './game/ambience';
import { atlasCanvas } from './game/atlas';
import { buildArena } from './game/arena';
import { CameraRig } from './game/camera';
import { SHOW_NAMES, ShowFx } from './game/showfx';
import { SkillFx, type At, type Use } from './game/skillfx';
import { StatusFx } from './game/statusfx';
import { Telegraphs } from './game/telegraphs';
import { Vfx, type Element } from './game/vfx';
import { h } from './dom';

type Strike = Extract<FightEvent, { k: 'strike' }>;
type Shape = (string | number)[];

/** A telegraph to show and then set off: its area, colour, what it is, how long it shows, whether it was done right. */
interface Demo {
  name: string;
  s: Shape;
  c: SnapTele['c'];
  v?: SnapTele['v'];
  /** seconds it shows before it goes off */
  time?: number;
  ok?: 0 | 1;
  /** sits on stand-in player k */
  on?: number;
  text?: string;
  zone?: boolean;
}

const ELEMENTS: readonly Element[] = ['rock', 'ice', 'bolt', 'fire', 'mercury', 'holy', 'void', 'arc'];

/** Where the stand-in players are (a tank by the boss, three others further out). */
const STAND: readonly [number, number][] = [
  [0, 5],
  [6, 8],
  [-7, 7],
  [2, 13],
];

/** The stand-in boss counts as this kind (for the size of what is drawn round it), by duty. */
const BOSS_KIND: readonly FoeKind[] = ['colossus', 'frostwitch', 'gatekeeper', 'frost', 'prime'];

/** The mechanic statuses that are drawn on whoever has them: on the players, then on the boss. */
const ON_PLAYER: readonly StatusId[] = ['nisiA', 'nisiB', 'decreeA', 'decreeB', 'water', 'bolt', 'sphere', 'heavy', 'throttle', 'frozen', 'vuln', 'crack', 'waterDown', 'lightPull', 'darkPush', 'red', 'blue', 'aether', 'warp', 'timeKey'];
const ON_BOSS: readonly StatusId[] = ['plasma', 'sealed', 'resonance'];
/** players' damage over time, marked on the enemy that has it */
const DOTS: readonly StatusId[] = ['bleed', 'sunBurn', 'starRot', 'venom', 'scorch'];
/** how long a status put on in the lab lasts, s */
const STATUS_TIME = 12;

const DEMOS: readonly Demo[] = [
  { name: '圓形（地面噴發）', s: ['c', 6, 8, 5], c: 'o' },
  { name: '落石', s: ['c', -7, 7, 4], c: 'o', v: 'F' },
  { name: '落點（王跳躍）', s: ['c', 2, 13, 6], c: 'o', v: 'L' },
  { name: '鋼鐵（王身邊）', s: ['c', 0, 0, 9], c: 'o', v: 'B' },
  { name: '月環', s: ['d', 0, 0, 6, 48], c: 'o' },
  { name: '扇形', s: ['f', 0, 0, 0.5, 44, 60], c: 'o' },
  { name: '直線', s: ['l', 0, 0, -0.5, 44, 6], c: 'o' },
  { name: '半場', s: ['h', 0, 0, Math.PI / 2], c: 'o' },
  { name: '地板格', s: ['g', 6, '101010010101101010010101101010010101'], c: 'o' },
  { name: '塔（踩夠）', s: ['T', 6, 8, 3, 2], c: 'y', ok: 1 },
  { name: '塔（沒踩夠）', s: ['T', -7, 7, 3, 2], c: 'y', ok: 0 },
  { name: '分攤（人夠）', s: ['c', 0, 0, 4], c: 'y', on: 1, ok: 1, text: '4' },
  { name: '分攤（不夠）', s: ['c', 0, 0, 4], c: 'y', on: 2, ok: 0, text: '4' },
  { name: '分散', s: ['c', 0, 0, 4], c: 'p', on: 3, ok: 1 },
  { name: '鑽擊（紅）', s: ['c', 0, 0, 3], c: 'r', on: 0, ok: 1 },
  { name: '時隙', s: ['c', -7, 7, 3.5], c: 'c', ok: 1, text: '1' },
  { name: '水池成形', s: ['c', 6, 8, 7], c: 'p', v: 'P' },
  { name: '擊退', s: ['k', 0, 0, 10], c: 'w' },
  { name: '視線遮蔽', s: ['s', 0, 0, '1111'], c: 's' },
  { name: '連線（太近）', s: ['b', 'p2', 20], c: 'b', on: 1, time: 4 },
  { name: '連線（夠遠）', s: ['b', 'p2', 8], c: 'b', on: 1, time: 4 },
  { name: '水池（殘留）', s: ['c', 6, 8, 6], c: 'p', zone: true, time: 6 },
  { name: '光線（殘留）', s: ['l', -12, -8, 1.2, 40, 8], c: 'r', zone: true, time: 6 },
];

/**
 * The effect gallery (v0.9), at ?sandbox&vfx: every telegraph with the blast it ends in, on each boss's
 * element, plus the one-off effects (raid-wide, buster, hits). It runs on its own clock, so
 * `__lab.sheet(…)` can lay several moments of one effect side by side for a picture.
 */
export function startVfxLab(app: HTMLElement): void {
  const q = new URLSearchParams(location.search);
  const enc = ENCOUNTERS[Math.max(0, Math.min(ENCOUNTERS.length - 1, Number(q.get('boss') ?? 4)))]!;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(enc.theme.sky);
  scene.add(new THREE.HemisphereLight(0xffffff, new THREE.Color(enc.theme.outside), 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-12, 30, 14);
  scene.add(sun);
  const arena = buildArena(enc);
  scene.add(arena.group);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
  const rig = new CameraRig(camera, renderer.domElement);
  rig.dist = Number(q.get('dist') ?? 26);
  rig.pitch = Number(q.get('pitch') ?? 0.78);

  // stand-ins: the boss in the middle, four players
  const grey = new THREE.MeshLambertMaterial({ color: 0x8a8f9c });
  const boss = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 6, 16), grey);
  boss.position.y = 3;
  scene.add(boss);
  const colors = [0x4b8dff, 0x4bd27a, 0xff6b6b, 0xff6b6b];
  STAND.forEach(([x, z], k) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 1, 4, 10), new THREE.MeshLambertMaterial({ color: colors[k] }));
    m.position.set(x, 0.9, z);
    scene.add(m);
  });

  // a pale floor (the frozen lake) wants paint, not light
  const bright = new THREE.Color(enc.theme.floor).getHSL({ h: 0, s: 0, l: 0 }).l > 0.75;
  let vfx = new Vfx(1);
  vfx.bright = bright;
  vfx.size = enc.arena.size;
  let teles = new Telegraphs(enc.arena, vfx);
  let statusFx = new StatusFx(vfx, enc.arena);
  let skillFx = new SkillFx(vfx);
  let showFx = new ShowFx(vfx);
  /** the air of the arena (v0.9.2), only with &air: the other pictures are of one effect alone */
  const airOn = q.has('air');
  let ambience: Ambience | null = airOn ? new Ambience(vfx, enc) : null;
  if (ambience) scene.add(ambience.group);
  scene.add(teles.group, vfx.group, statusFx.group);
  /** the statuses on each stand-in (p0–p3, boss) and when each was put on (the lab's clock, ms) */
  const worn = new Map<string, Map<StatusId, number>>();
  /** shield points on each stand-in, as a share of their max HP (the bubble) */
  const shields = new Map<string, number>();
  /** statuses put on the boss are someone else's (p1's), not mine (p0's) */
  let foreign = false;
  /** how much of other players' effects the status pictures show (kept through a reset) */
  let labOthers = 1;
  let raging = false;
  const bossKind = BOSS_KIND[ENCOUNTERS.indexOf(enc)] ?? 'colossus';
  let element: Element = (q.get('el') as Element) ?? 'rock';
  teles.element = element;
  /** the lab's own clock, ms */
  let clock = 0;
  let seq = 0;
  const live: { t: SnapTele; endAt: number; demo: Demo; n: number }[] = [];
  const where = (id: string) => {
    const p = STAND[Number(id.slice(1))];
    return p ? { x: p[0], z: p[1] } : null;
  };

  const reset = () => {
    scene.remove(teles.group, vfx.group, statusFx.group);
    teles.dispose();
    statusFx.dispose();
    vfx.dispose();
    vfx = new Vfx(1);
    vfx.bright = bright;
    vfx.size = enc.arena.size;
    teles = new Telegraphs(enc.arena, vfx);
    teles.element = element;
    statusFx = new StatusFx(vfx, enc.arena);
    statusFx.others = labOthers;
    if (raging) statusFx.enrage('boss', true);
    skillFx = new SkillFx(vfx);
    showFx.dispose();
    showFx = new ShowFx(vfx);
    if (ambience) {
      scene.remove(ambience.group);
      ambience.dispose();
      ambience = new Ambience(vfx, enc);
      scene.add(ambience.group);
    }
    play = null;
    staged = null;
    hurtHp = 0;
    if (look) rig.dist = baseDist;
    look = null;
    scene.add(teles.group, vfx.group, statusFx.group);
    live.length = 0;
    // statuses stay on through a reset: they start again with the clock
    for (const m of worn.values()) for (const id of m.keys()) m.set(id, 0);
    clock = 0;
  };

  /** What a snapshot would say of the stand-ins: where they are and the statuses put on them here. */
  const snapshot = (): Snapshot => {
    const st = (id: string): SnapStatus[] | undefined => {
      const out: SnapStatus[] = [];
      for (const [s, since] of worn.get(id) ?? []) {
        const left = STATUS_TIME * 1000 - (clock - since);
        if (left > 0) out.push(id === 'boss' ? [STATUS_IDS.indexOf(s), Math.ceil(left / TICK_MS), s === 'resonance' ? 3 : 0, foreign ? 1 : 0] : [STATUS_IDS.indexOf(s), Math.ceil(left / TICK_MS), s === 'vuln' ? 3 : 0]);
      }
      return out.length ? out : undefined;
    };
    const tick = Math.round(clock / TICK_MS);
    return {
      k: tick,
      ph: 1,
      cd: 0,
      el: tick,
      lb: 0,
      p: STAND.map(([x, z], k) => ({ i: `p${k}`, x, z, f: Math.PI, m: 0, dc: 0, hp: 9000, mh: 10000, sh: Math.round((shields.get(`p${k}`) ?? 0) * 10000), d: 0, g: [0, 75], cd: [], cb: 0, st: st(`p${k}`) })),
      e: [{ i: 'boss', kd: bossKind, x: 0, z: 0, f: 0, hp: 500_000, mh: 1_000_000, t: 'p0', ag: ['p0'], st: st('boss') }],
      tg: live.map((d) => d.t),
    };
  };
  /** Puts a status on a stand-in, or takes it off. */
  const wear = (who: string, s: StatusId, on: boolean) => {
    const m = worn.get(who) ?? new Map<StatusId, number>();
    worn.set(who, m);
    if (on) m.set(s, clock);
    else m.delete(s);
  };

  // ---------------------------------------------------------------- players' skills (v0.9.1)
  /**
   * A skill being shown: a stand-in casts it (p0 by the boss for melee, p3 from afar otherwise) on the boss
   * or on another stand-in. `flags`: c critical, d direct hit, p positional made, e 炎靈召喚 is up, o as
   * someone else's with the effects set to "simpler".
   */
  interface Play {
    what: 'skill' | 'lb' | 'pet';
    job: JobId;
    slot: number;
    step: number;
    role: Role;
    flags: string;
    /** when it goes off (the lab's clock, ms), and how long its cast is */
    at: number;
    cast: number;
    done: boolean;
  }
  let play: Play | null = null;
  /**
   * A big moment being shown (v0.9.2, showfx.ts): something that takes `lead` seconds and then goes off
   * (a signature move after its build-up; a change of stage or a fall, which start at once).
   */
  let staged: { at: number; lead: number; done: boolean; run: () => void } | null = null;
  /** the boss stand-in is this hurt (a share of its HP, 0: not): smoke and sparks every frame */
  let hurtHp = 0;
  /** where the camera looks while a skill is shown (null: where the address says) */
  let look: { x: number; z: number; dist: number } | null = null;
  const BOSS_AT = { x: 0, y: 2.6, z: 0, reach: 2.2 };
  const casterOf = (sk: SkillInfo | null) => (sk && sk.target === 'enemy' && sk.range <= 5 ? 0 : 3);
  const stand = (k: number) => ({ x: STAND[k]![0], z: STAND[k]![1] });
  const targetOf = (sk: SkillInfo, caster: number) => (sk.target === 'enemy' ? BOSS_AT : sk.target === 'self' ? null : { ...stand(caster === 1 ? 2 : 1), y: 1.1, reach: 0 });
  /** Where the caster goes while the skill plays (a leap, a dash, a blink): by seconds since it went off. */
  const motion = (fxs: readonly Fx[], x: number, z: number, f: number, t: { x: number; z: number; reach: number } | null) => {
    const to = (ex: number, ez: number, dur: number, high: number) => (s: number) => {
      const k = Math.max(0, Math.min(1, s / dur));
      return { x: x + (ex - x) * k, z: z + (ez - z) * k, y: Math.sin(k * Math.PI) * high };
    };
    for (const fx of fxs) {
      if ((fx.k === 'leap' || fx.k === 'toAlly') && t) {
        const d = Math.hypot(t.x - x, t.z - z) || 1;
        const stop = Math.max(0, d - t.reach - 0.9);
        return to(x + ((t.x - x) / d) * stop, z + ((t.z - z) / d) * stop, fx.dur, fx.k === 'leap' && !fx.ground ? 3 : 0);
      }
      if (fx.k === 'dash') {
        const dir = fx.dir === 'back' ? f + Math.PI : f + Math.PI / 2;
        return to(x + Math.sin(dir) * fx.dist, z + Math.cos(dir) * fx.dist, fx.dur, 0);
      }
      if (fx.k === 'toZone') return to(x - 5, z - 2, fx.dur, 0);
    }
    return () => ({ x, z, y: 0 });
  };
  /** The skill goes off: what the fight view would hand the effects. */
  const fire = (p: Play) => {
    const amount = p.flags.includes('o') ? 0.4 : 1;
    const crit = p.flags.includes('c');
    const party = STAND.map(([x, z]) => ({ x, z }));
    if (p.what === 'lb') {
      const c = stand(p.role === 'dps' ? 3 : 0);
      skillFx.limit(p.role, { ...c, party, size: enc.arena.size, at: p.role === 'dps' ? BOSS_AT : null, r: 8, mine: true }, amount);
      return;
    }
    if (p.what === 'pet') {
      const c = stand(3);
      skillFx.pet({ x: c.x - 1.2, y: 3.2, z: c.z + 0.8 }, () => BOSS_AT, BOSS_AT.reach, p.step > 0, amount);
      return;
    }
    const sk = skillAt(jobById(p.job), p.slot)!;
    const caster = casterOf(sk);
    const c = stand(caster);
    const t = targetOf(sk, caster);
    const f = t ? faceTowards(c.x, c.z, t.x, t.z) : Math.PI;
    const fxs = sk.combo ? sk.combo[p.step % 3]! : sk.fx;
    const move = motion(fxs, c.x, c.z, f, t);
    const t0 = clock;
    const u: Use = {
      job: p.job,
      skill: sk,
      step: p.step,
      fxs,
      x: c.x,
      z: c.z,
      f,
      me: () => {
        const m = move((clock - t0) / 1000);
        return { x: m.x, y: 1.1 + m.y, z: m.z };
      },
      to: t ? (): At => ({ x: t.x, y: t.y, z: t.z }) : null,
      reach: t?.reach ?? 0,
      party,
      amount,
      mine: amount >= 1,
      empowered: p.flags.includes('e'),
    };
    const blow = skillFx.use(u);
    blow.crit = crit;
    blow.direct = p.flags.includes('d');
    if (p.flags.includes('p')) blow.pos = 1;
    // what the heal events of the same moment would add
    for (const fx of fxs) {
      if ((fx.k === 'heal' || fx.k === 'healFull') && t) skillFx.heal(t.x, t.z, fx.k === 'heal' ? fx.amount / 10000 : 0.7, crit, amount);
      else if (fx.k === 'healSelf') skillFx.heal(c.x, c.z, fx.pct, crit, amount);
      else if (fx.k === 'partyHeal') for (const q of party) skillFx.heal(q.x, q.z, fx.amount / 10000, crit, amount);
      else if (fx.k === 'raise' && t) skillFx.raise(t.x, t.z, amount);
    }
  };
  /** Starts a skill (its cast first), a Limit Break or the dragon's breath: `what` as in the pictures' names. */
  const start = (what: string): string | null => {
    const [kind, a, b, c, d] = what.split(':');
    if (kind === 'lb') {
      const role = (a ?? 'dps') as Role;
      look = role === 'tank' ? { x: 0, z: 5, dist: 20 } : role === 'healer' ? { x: 0, z: 3, dist: 32 } : { x: 1, z: 5, dist: 26 };
      play = { what: 'lb', job: 'guardian', slot: 0, step: 0, role, flags: b ?? '', at: clock + LIMIT_BREAKS[role].cast * 1000, cast: LIMIT_BREAKS[role].cast, done: false };
      return `極限技（${ROLE_NAMES[role]}）${LIMIT_BREAKS[role].name}`;
    }
    if (kind === 'pet') {
      look = { x: 1, z: 6.5, dist: 22 };
      play = { what: 'pet', job: 'summoner', slot: 0, step: Number(a ?? 0), role: 'dps', flags: b ?? '', at: clock, cast: 0, done: false };
      return a === '1' ? '星龍焰' : '星龍吐息';
    }
    if (kind === 'wind') {
      // a signature move: its build-up for `b` seconds (4), then it goes off
      const name = a ?? '';
      const secs = Number(b ?? 4) || 4;
      if (!SHOW_NAMES.windup.includes(name) && !SHOW_NAMES.signature.includes(name)) return null;
      look = { x: 0, z: 3, dist: 34 };
      showFx.windup(name, { x: 0, z: 0 }, element, secs, enc.arena.size);
      staged = { at: clock + secs * 1000, lead: secs, done: false, run: () => void showFx.signature(name, { x: 0, z: 0 }, element, enc.arena.size, STAND.map(([x, z]) => ({ x, z }))) };
      return name;
    }
    if (kind === 'stage') {
      // the ultimate goes from stage a to stage b (its entrance as long as the script says)
      const stages = scriptFor('ultimate', true)?.stages ?? [];
      const [from, to] = [Number(a ?? 4), Number(b ?? 5)];
      const secs = stages[to]?.intro ?? 0;
      look = { x: 0, z: 3, dist: 36 };
      showFx.transition(from, to, to === 2 ? { x: -6, z: 0 } : { x: 0, z: 0 }, enc.arena.size, secs, c === 'moved' ? { x: 7, z: 5 } : undefined);
      staged = { at: clock, lead: 0, done: true, run: () => {} };
      return `階段 ${from} → ${to}${secs ? `（入場 ${secs} 秒）` : ''}`;
    }
    if (kind === 'fall') {
      look = { x: 0, z: 3, dist: 26 };
      const big = a !== 'add';
      showFx.defeat(big ? 0 : -7, big ? 0 : 7, big ? 4 : 1.6, element, big);
      staged = { at: clock, lead: 0, done: true, run: () => {} };
      return big ? '王倒下' : '小怪倒下';
    }
    if (kind === 'hurt') {
      look = { x: 0, z: 3, dist: 22 };
      hurtHp = Number(a ?? 0.2) || 0.2;
      staged = { at: clock, lead: 0, done: true, run: () => {} };
      return `王剩 ${Math.round(hurtHp * 100)}%`;
    }
    if (kind !== 'skill') return null;
    const job = JOBS.find((j) => j.id === a);
    const slot = Number(b ?? 0);
    const sk = job ? skillAt(job, slot) : null;
    if (!job || !sk) return null;
    const step = Number(c ?? 0) || 0;
    // the camera on the two it is between
    const from = stand(casterOf(sk));
    const t = targetOf(sk, casterOf(sk));
    const far = t ? Math.hypot(t.x - from.x, t.z - from.z) : 0;
    const wide = sk.fx.some((fx) => fx.k === 'partyHeal' || fx.k === 'partyShield' || (fx.k === 'buff' && fx.who === 'party'));
    look = t ? { x: (from.x + t.x) / 2, z: (from.z + t.z) / 2 + 0.6, dist: Math.max(11, 9 + far * 1.05) } : { x: from.x, z: from.z - (wide ? 3 : 0), dist: wide ? 22 : 12 };
    play = { what: 'skill', job: job.id, slot, step, role: job.role, flags: d ?? '', at: clock + sk.cast * 1000, cast: sk.cast, done: false };
    return `${sk.name}${sk.combo ? ` ${step + 1}` : ''}${d ? `（${d}）` : ''}`;
  };
  /** The cast of what is being shown, then its release. */
  const stepPlay = (ms: number) => {
    const p = play;
    if (!p || p.done) return;
    if (clock < p.at) {
      const sk = p.what === 'skill' ? skillAt(jobById(p.job), p.slot) : null;
      const caster = p.what === 'lb' ? (p.role === 'dps' ? 3 : 0) : casterOf(sk);
      const c = stand(caster);
      const t = sk ? targetOf(sk, caster) : p.role === 'dps' ? BOSS_AT : null;
      const job: JobId = p.what === 'lb' ? (p.role === 'tank' ? 'guardian' : p.role === 'healer' ? 'priest' : 'sorcerer') : p.job;
      skillFx.casting('lab', job, c.x, c.z, t ? faceTowards(c.x, c.z, t.x, t.z) : Math.PI, 1 - (p.at - clock) / (p.cast * 1000), ms / 1000, p.flags.includes('o') ? 0.4 : 1, p.what === 'lb');
      return;
    }
    p.done = true;
    fire(p);
  };

  /** Shows a telegraph, to go off after its time. */
  const show = (d: Demo) => {
    const ticks = Math.round(((d.time ?? 2.5) * 1000) / TICK_MS);
    const t: SnapTele = { i: ++seq, c: d.c, s: d.s, n: ticks, l: ticks, v: d.v, o: d.on !== undefined ? `p${d.on}` : undefined, x: d.text, z: d.zone ? 1 : undefined };
    live.push({ t, endAt: clock + ticks * TICK_MS, demo: d, n: ticks });
  };

  const oneOff: Readonly<Record<string, () => void>> = {
    '全場 AoE': () => vfx.raidwide(0, 0, element),
    死刑: () => vfx.buster(STAND[0]![0], STAND[0]![1], element),
    普攻: () => vfx.claw(STAND[0]![0], 1.2, STAND[0]![1], element),
    '命中（小）': () => vfx.hit(STAND[1]![0], 1.2, STAND[1]![1], element, false),
    '命中（大）': () => vfx.hit(STAND[2]![0], 1.2, STAND[2]![1], element, true),
    敵人出現: () => vfx.appear(-7, 7, 2.2, 0xc8b49a),
    '復活／升起': () => vfx.rise(6, 8, 0xfff3b0),
    // nothing: for pictures of the statuses alone
    '（無）': () => {},
  };

  /** One step of the lab's clock: telegraphs count down, the ones that are due go off. */
  const step = (ms: number) => {
    clock += ms;
    for (let k = live.length - 1; k >= 0; k--) {
      const d = live[k]!;
      d.t.l = Math.ceil((d.endAt - clock) / TICK_MS);
      if (d.t.l > 0) continue;
      live.splice(k, 1);
      // pools and tethers end without going off
      if (d.demo.zone || d.t.s[0] === 'b') continue;
      const s = [...d.t.s];
      // a circle on a player goes off where they stand
      if (d.demo.on !== undefined) [s[1], s[2]] = STAND[d.demo.on]!;
      const e: Strike = { k: 'strike', i: d.t.i, s, c: d.t.c, v: d.t.v, ok: d.demo.ok };
      teles.strike(e, clock);
      vfx.strike(e, element);
    }
    teles.update(
      live.map((d) => d.t),
      where,
      clock,
    );
    statusFx.sync(snapshot(), 'p0');
    statusFx.update(ms / 1000, clock / 1000, (id) => (id === 'boss' ? { x: 0, z: 0, f: 0, y: 0 } : (where(id) && { ...where(id)!, f: Math.PI, y: 0 })));
    stepPlay(ms);
    skillFx.update(ms / 1000, clock / 1000);
    if (staged && !staged.done && clock >= staged.at) {
      staged.done = true;
      staged.run();
    }
    if (hurtHp > 0) showFx.wounded('boss', 0, 0, 4, element, hurtHp, ms / 1000, 6);
    showFx.update(ms / 1000, clock / 1000);
    ambience?.update(ms / 1000, clock / 1000, { x: look?.x ?? Number(q.get('fx') ?? 0), z: look?.z ?? Number(q.get('fz') ?? 5) });
    vfx.update(clock / 1000);
  };

  const fit = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  const baseDist = rig.dist;
  const draw = () => {
    // a picture of a skill frames whoever it is between; dragging and the wheel work on the rest
    if (look) rig.dist = look.dist;
    rig.update(look?.x ?? Number(q.get('fx') ?? 0), look?.z ?? Number(q.get('fz') ?? 5), clock);
    renderer.render(scene, camera);
  };

  // ---------------------------------------------------------------- the page
  const note = h('span', { class: 'muted small' }, '');
  const elBox = h('div', { class: 'seg' });
  const paintEl = () => {
    elBox.replaceChildren(
      ...ELEMENTS.map((e) =>
        h(
          'button',
          {
            class: e === element ? 'on' : '',
            onclick: () => {
              element = e;
              teles.element = e;
              paintEl();
            },
          },
          e,
        ),
      ),
    );
  };
  paintEl();
  // the skills of one job at a time, with how the hit goes
  let labJob: JobId = 'guardian';
  let labFlags = '';
  const jobBox = h('div', { class: 'seg' });
  const skillBox = h('div', { class: 'vfxlab-list' });
  const paintSkills = () => {
    jobBox.replaceChildren(
      ...JOBS.map((j) =>
        h(
          'button',
          {
            class: j.id === labJob ? 'on' : '',
            title: j.name,
            onclick: () => {
              labJob = j.id;
              paintSkills();
            },
          },
          j.icon,
        ),
      ),
    );
    const job = jobById(labJob);
    const flag = (f: string, name: string) =>
      h(
        'button',
        {
          class: `btn small ${labFlags.includes(f) ? 'primary' : ''}`,
          onclick: () => {
            labFlags = labFlags.includes(f) ? labFlags.replace(f, '') : labFlags + f;
            paintSkills();
          },
        },
        name,
      );
    skillBox.replaceChildren(
      ...job.skills.flatMap((sk, slot) =>
        sk.combo
          ? [0, 1, 2].map((st) => h('button', { class: 'btn small', onclick: () => start(`skill:${labJob}:${slot}:${st}:${labFlags}`) }, `${sk.name} ${st + 1}`))
          : [h('button', { class: 'btn small', onclick: () => start(`skill:${labJob}:${slot}:0:${labFlags}`) }, sk.name)],
      ),
      h('button', { class: 'btn small', onclick: () => start(`skill:${labJob}:${SPRINT_SLOT}:0:${labFlags}`) }, SPRINT.name),
      h('button', { class: 'btn small', onclick: () => start(`lb:${job.role}:${labFlags}`) }, `極限技：${LIMIT_BREAKS[job.role].name}`),
      ...(labJob === 'summoner' ? [h('button', { class: 'btn small', onclick: () => start('pet:0') }, '星龍吐息'), h('button', { class: 'btn small', onclick: () => start('pet:1') }, '星龍焰')] : []),
      flag('c', '暴擊'),
      flag('d', '直擊'),
      flag('p', '身位成功'),
      flag('e', '炎靈'),
      flag('o', '別人的（簡化）'),
    );
  };
  paintSkills();
  const panel = h(
    'div',
    { class: 'vfxlab-panel' },
    h('strong', null, '特效展示'),
    elBox,
    h('div', { class: 'vfxlab-list' }, ...DEMOS.map((d) => h('button', { class: 'btn small', onclick: () => show(d) }, d.name))),
    h('div', { class: 'vfxlab-list' }, ...Object.entries(oneOff).map(([name, run]) => h('button', { class: 'btn small', onclick: run }, name))),
    h('span', { class: 'muted small' }, '大場面（v0.9.2）：招牌技先蓄力 4 秒再發動；顏色跟上面選的屬性'),
    h(
      'div',
      { class: 'vfxlab-list' },
      ...[...new Set([...SHOW_NAMES.windup, ...SHOW_NAMES.signature])].map((n) => h('button', { class: 'btn small', onclick: () => start(`wind:${n}`) }, n)),
    ),
    h(
      'div',
      { class: 'vfxlab-list' },
      h('button', { class: 'btn small', onclick: () => start('stage:0:1') }, '轉場：幕間'),
      h('button', { class: 'btn small', onclick: () => start('stage:1:2') }, '入場：P2'),
      h('button', { class: 'btn small', onclick: () => start('stage:3:4') }, '入場：P3'),
      h('button', { class: 'btn small', onclick: () => start('stage:4:5') }, '入場：P4'),
      h('button', { class: 'btn small', onclick: () => start('fall:boss') }, '王倒下'),
      h('button', { class: 'btn small', onclick: () => start('fall:add') }, '小怪倒下'),
      h('button', { class: 'btn small', onclick: () => start('hurt:0.2') }, '王剩 20%'),
      h('button', { class: 'btn small', onclick: () => start('hurt:0.05') }, '王剩 5%'),
      h('button', { class: 'btn small', onclick: () => (hurtHp = 0) }, '王不冒煙'),
    ),
    h('span', { class: 'muted small' }, '玩家技能（藍色的人打近戰，下方紅色的人放遠程與輔助）'),
    jobBox,
    skillBox,
    h('span', { class: 'muted small' }, `機制狀態（點一下掛在綠色的人身上 ${STATUS_TIME} 秒，再點拿掉）`),
    h(
      'div',
      { class: 'vfxlab-list' },
      ...ON_PLAYER.map((s) => h('button', { class: 'btn small', onclick: () => wear('p1', s, !worn.get('p1')?.has(s)) }, STATUS[s].name)),
    ),
    h(
      'div',
      { class: 'vfxlab-list' },
      ...(['rampart', 'shelter', 'ironVow', 'holmgang', 'fortress'] as const).map((s) => h('button', { class: 'btn small', onclick: () => wear('p1', s, !worn.get('p1')?.has(s)) }, STATUS[s].name)),
      h('button', { class: 'btn small', onclick: () => shields.set('p1', shields.get('p1') ? 0 : 0.3) }, '護盾'),
      h('button', { class: 'btn small', onclick: () => shields.set('p1', (shields.get('p1') ?? 0) * 0.5) }, '護盾被打'),
      ...([1, 0.4, 0] as const).map((v) => h('button', { class: 'btn small', onclick: () => (statusFx.others = v) }, `別人的：${v === 1 ? '全部' : v === 0.4 ? '簡化' : '關閉'}`)),
    ),
    h('span', { class: 'muted small' }, '王身上'),
    h(
      'div',
      { class: 'vfxlab-list' },
      ...[...ON_BOSS, ...DOTS].map((s) => h('button', { class: 'btn small', onclick: () => wear('boss', s, !worn.get('boss')?.has(s)) }, STATUS[s].name)),
      h('button', { class: 'btn small', onclick: () => (foreign = !foreign) }, '持續傷害是別人的'),
      h(
        'button',
        {
          class: 'btn small',
          onclick: () => {
            raging = !raging;
            statusFx.enrage('boss', raging);
          },
        },
        '狂暴讀條',
      ),
    ),
    note,
  );
  app.replaceChildren(renderer.domElement, panel);
  fit();
  window.addEventListener('resize', fit);

  let paused = false;
  let last = performance.now();
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(100, now - last);
    last = now;
    if (paused) return;
    step(dt);
    draw();
  };
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- pictures
  const sheetBox = h('canvas', { class: 'vfxlab-sheet' }) as HTMLCanvasElement;

  /** Draws one picture per cell: each cell starts from nothing, plays `what` and stops `at` seconds after it goes off. */
  const cells = (list: { what: string; at: number }[], cols: number): void => {
    paused = true;
    const [w, hgt] = [window.innerWidth, window.innerHeight];
    const rows = Math.ceil(list.length / cols);
    const [cw, ch] = [Math.floor(w / cols), Math.floor(hgt / rows)];
    sheetBox.width = w;
    sheetBox.height = hgt;
    const ctx = sheetBox.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, hgt);
    list.forEach(({ what, at }, k) => {
      const demo = DEMOS.find((d) => d.name === what);
      reset();
      // a telegraph's and a skill's times count from the moment it goes off, a one-off's from its start
      let lead = demo ? (demo.time ?? 2.5) : 0;
      let title = what;
      if (demo) show(demo);
      else if (oneOff[what]) oneOff[what]();
      else {
        title = start(what) ?? what;
        lead = play?.cast ?? staged?.lead ?? 0;
      }
      const until = (lead + at) * 1000;
      while (clock < until) step(Math.min(1000 / 60, until - clock));
      step(0);
      draw();
      // keep the picture's shape: a slice from the middle of the frame
      const scale = Math.max(cw / w, ch / hgt);
      const [sw, sh] = [cw / scale, ch / scale];
      const [x, y] = [(k % cols) * cw, Math.floor(k / cols) * ch];
      ctx.drawImage(renderer.domElement, (w - sw) / 2, (hgt - sh) / 2, sw, sh, x, y, cw, ch);
      const label = `${title} ${at >= 0 ? '+' : ''}${at.toFixed(2)}s`;
      ctx.font = 'bold 14px sans-serif';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
      ctx.fillRect(x, y, ctx.measureText(label).width + 14, 24);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x + 7, y + 17);
    });
    if (!sheetBox.isConnected) app.append(sheetBox);
    sheetBox.style.display = 'block';
  };

  /**
   * Lays several moments of one effect side by side: `what` a telegraph by name (the times are seconds from
   * the moment it goes off, negative before) or a one-off (seconds since it began).
   */
  const sheet = (what: string, times: number[], cols = 4): string => {
    if (!DEMOS.some((d) => d.name === what) && !oneOff[what] && !/^(skill|lb|pet|wind|stage|fall|hurt):/.test(what)) return `unknown: ${what}`;
    cells(
      times.map((at) => ({ what, at })),
      cols,
    );
    return `${what}: ${times.length} frames`;
  };

  /** One moment of each of several effects, side by side: `at` seconds from when they go off. */
  const gallery = (names: string[], at: number, cols = 4): string => {
    cells(
      names.map((what) => ({ what, at })),
      cols,
    );
    return `${names.length} cells at ${at}`;
  };

  (window as unknown as { __lab: unknown }).__lab = {
    sheet,
    gallery,
    show: (name: string) => {
      const d = DEMOS.find((x) => x.name === name);
      if (d) show(d);
      return !!d;
    },
    once: (name: string) => oneOff[name]?.(),
    setElement: (e: Element) => {
      element = e;
      teles.element = e;
      paintEl();
    },
    resume: () => {
      paused = false;
      sheetBox.style.display = 'none';
      reset();
    },
    atlas: () => {
      const c = atlasCanvas();
      c.className = 'vfxlab-atlas';
      app.append(c);
    },
    names: () => [...DEMOS.map((d) => d.name), ...Object.keys(oneOff)],
    /** The moves with a show of their own (wind:<name>). */
    shows: () => SHOW_NAMES,
    /** Dust at feet (the air needs &air): someone running from (x, z) along +x for `seconds`, then landing from a jump. */
    feet: (x = -6, z = 8, seconds = 1.2, fast = false) => {
      if (!ambience) return 'add &air to the address';
      const speed = fast ? 9 : 6;
      for (let t = 0; t < seconds; t += 1 / 60) {
        step(1000 / 60);
        ambience.step('runner', x + t * speed, z, 1 / 60, fast);
      }
      ambience.land(x + seconds * speed + 1.5, z);
      return 'ran and landed';
    },
    /**
     * Plays something now: `skill:<job>:<slot>[:<step>[:<flags>]]`, `lb:<role>`, `pet:0|1`; the big moments
     * (v0.9.2): `wind:<move>[:<seconds>]` a signature move with its build-up, `stage:<from>:<to>` the ultimate
     * changing stage, `fall:boss|add`, `hurt:<share of HP>`. The same names work in sheet() and gallery().
     */
    play: (what: string) => start(what),
    /** One moment of each of a job's ten skills (the combo's third step), `at` seconds after they go off. */
    skills: (job: JobId, at: number, cols = 5, flags = '') =>
      gallery(
        jobById(job).skills.map((sk, slot) => `skill:${job}:${slot}:${sk.combo ? 2 : 0}:${flags}`),
        at,
        cols,
      ),
    /** Statuses by stand-in for the pictures that follow, e.g. { p1: ['nisiA'], boss: ['plasma'] }; `rage`: the boss is casting its enrage. */
    wear: (on: Record<string, StatusId[]>, rage = false) => {
      worn.clear();
      for (const [who, list] of Object.entries(on)) for (const s of list) wear(who, s, true);
      raging = rage;
      statusFx.enrage('boss', rage);
      return [...worn.keys()];
    },
    /** Shield points on stand-ins as a share of max HP, e.g. { p1: 0.3 }; `others`: how much of other players' effects shows (p0 is me); `theirs`: statuses on the boss are p1's. */
    shield: (on: Record<string, number>, others = 1, theirs = false) => {
      shields.clear();
      for (const [who, v] of Object.entries(on)) shields.set(who, v);
      statusFx.others = others;
      labOthers = others;
      foreign = theirs;
      return [...shields.keys()];
    },
  };
  note.textContent = '點按鈕播放；拖曳轉鏡頭、滾輪縮放';
}
