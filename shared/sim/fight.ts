import { scriptFor } from '../bosses';
import { FOES, type FoeKind } from '../bosses/foes';
import { RULES, TICK_RATE, sec } from '../constants';
import type { Encounter } from '../encounters';
import { LB_SLOT, LIMIT_BREAKS, ROLE_HP, SPRINT_SLOT, jobById, skillAt, type Fx, type Job, type JobId, type Role, type SkillInfo } from '../jobs';
import type { DeathNote, DenyReason, EndReason, FightEvent, GameResult, PlayerStats, SnapStatus, SnapTele, Snapshot } from '../protocol';
import { Rng } from '../rng';
import { STATUS, STATUS_IDS, type StatusId } from '../status';
import { angleDiff, clampToArena, faceTowards, reach, sideOf, spawnPoints } from './arena';
import { BossBrain, type BossScript } from './boss';
import { LOOK_CODE, shapeCode } from './mech';
import { PRACTICE } from './practice';

export interface StatusInst {
  id: StatusId;
  /** who put it there */
  src: string;
  /** the tick it ends; -1: lasts the whole fight (超越之力) or while standing in a zone */
  until: number;
  /** shield left, heal or potency per second, or stacks */
  v: number;
  zone?: boolean;
}

interface Cast {
  slot: number;
  start: number;
  end: number;
  target: string | null;
  /** where the caster stood: moving away cuts the cast */
  x: number;
  z: number;
}

interface Queued {
  slot: number;
  target: string | null;
  dx: number;
  dz: number;
  at: number;
}

/** A dash or a jump: the server moves the character, its client follows. */
interface Dash {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  t0: number;
  t1: number;
  /** the effects after a jump, carried out on landing */
  then?: { slot: number; fx: Fx[]; target: string };
  /** knocked off a cliff: down on landing */
  fall?: boolean;
  /** the move that knocked them (for the record of who went down to what) */
  by?: string;
}

export interface Fighter {
  id: string;
  name: string;
  job: Job;
  role: Role;
  x: number;
  z: number;
  f: number;
  hp: number;
  dead: boolean;
  statuses: StatusInst[];
  connected: boolean;
  /** tick of the last accepted step that actually moved */
  movedAt: number;
  /** tick the last jump (Space) began */
  jumpAt: number;
  /** server time (ms) of the last position report, -1 before the first */
  reportedAt: number;
  gcdAt: number;
  gcdLen: number;
  /** the tick each skill is ready again */
  ready: number[];
  combo: number;
  comboUntil: number;
  /** no skill can be used before this tick (animation lock) */
  lockUntil: number;
  cast: Cast | null;
  queued: Queued | null;
  dash: Dash | null;
  diedAt: number;
  /** weakness when last downed: 0 none, 1 衰弱, 2 瀕死 */
  diedWeak: number;
  autoRaised: boolean;
  stats: PlayerStats;
}

export interface FoeCast {
  name: string;
  /** what the HUD makes of it: a raid-wide or a tank buster get their own colour */
  m: 'buster' | 'raidwide' | 'mech' | 'enrage';
  start: number;
  end: number;
  target: string | null;
}

export interface Foe {
  id: string;
  kind: FoeKind;
  name: string;
  boss: boolean;
  x: number;
  z: number;
  f: number;
  r: number;
  hp: number;
  maxHp: number;
  statuses: StatusInst[];
  enmity: Map<string, number>;
  target: string | null;
  cast: FoeCast | null;
  autoAt: number;
  /** auto attack damage every 3 s (0: none) */
  auto: number;
  /** metres per second towards its target (0: stays put) */
  speed: number;
  /** cannot be targeted, hurt, and does not attack (a boss between phases) */
  untargetable: boolean;
  /** does not turn before this tick (it is aiming an attack) */
  lockUntil: number;
  /** the player a 岩牢 holds */
  owner?: string;
  /** dead or removed: kept a moment so clients can show it go */
  gone?: boolean;
  goneAt?: number;
  /** leaping or charging somewhere: its script moves it, nothing else happens meanwhile */
  dash: { x0: number; z0: number; x1: number; z1: number; t0: number; t1: number } | null;
  /** takes no enmity: never targets anyone, moves only when its script says (凍核) */
  aloof?: boolean;
  /** HP cannot drop below this (a twin waiting for the other at 30%) */
  minHp?: number;
}

export interface Zone {
  s: StatusId;
  owner: string;
  x: number;
  z: number;
  r: number;
  until: number;
}

export interface FightOptions {
  /** boss HP against the 4-player baseline */
  hpScale?: number;
  /** 超越之力 stacks */
  echo?: number;
  /** the dummy does not attack (offline practice with ?calm) */
  calm?: boolean;
  /** countdown before the pull, in ticks (the tests shorten it) */
  countdown?: number;
  /** fight the training dummy even where the duty has a boss (offline practice with ?dummy) */
  practice?: boolean;
  /** a boss script instead of the duty's own (tests) */
  script?: BossScript;
  /** the ultimate: start from this stage (offline practice) */
  stage?: number;
}

export type UseResult = 'ok' | 'queued' | DenyReason;

const r2 = (v: number) => Math.round(v * 100) / 100;
const STATUS_INDEX = new Map<StatusId, number>(STATUS_IDS.map((id, k) => [id, k]));
const TIMING: ReadonlySet<UseResult> = new Set(['casting', 'busy', 'cd', 'gcd']);

/**
 * The authoritative fight, stepped TICK_RATE times a second on the server (and in the browser for the
 * offline practice mode). Movement is reported by each client and checked here against the speed limit
 * and the arena; skills arrive as requests and are checked against cooldowns, range and targets.
 * Combat rules: section 四 of the design doc. The enemy is the training dummy until the bosses (M3).
 */
export class Fight {
  tick = 0;
  phase: 'countdown' | 'fight' | 'over' = 'countdown';
  countdown: number = RULES.countdown;
  fightTicks = 0;
  /** steps left of a standstill (a cutscene: the ultimate's last entrance); see hold() */
  private holdLeft = 0;
  /** steps spent standing still so far: `tick` did not count them, so no timer saw them pass */
  private heldSteps = 0;
  result: GameResult | null = null;
  /** Limit Break gauge, 0–100 */
  lb = 0;
  readonly players = new Map<string, Fighter>();
  readonly foes: Foe[] = [];
  readonly zones: Zone[] = [];
  /** summoned creatures fighting for a player (星龍降臨) */
  private pets: { owner: string; slot: number; target: string | null; next: number; every: number; left: number; p: number; final?: { r: number; p: number } }[] = [];
  readonly echo: number;
  /** the dummy does not attack (offline practice with ?calm); the tests switch it */
  calm: boolean;
  /** the party at the start, for the missing-role rules */
  readonly roles: Readonly<Record<Role, number>>;
  /** boss and add HP against the 4-player baseline */
  readonly hpScale: number;
  /** the boss script at work, or null for the training dummy */
  readonly brain: BossBrain | null = null;
  /** the arena's pillars that have shattered (Hard 絕對零度): they no longer hide anyone */
  readonly pillarsBroken: boolean[];
  private readonly rng: Rng;
  /** what is hitting the players right now (a boss move, 攻擊), named in the damage events for the combat log */
  hitName: string | null = null;
  /** every time a player went down, in order: what did it and by how much (the results show it) */
  readonly deathLog: DeathNote[] = [];
  private foeSeq = 0;
  private events: FightEvent[] = [];
  /** who is casting the Limit Break */
  private lbBy: string | null = null;

  constructor(
    readonly enc: Encounter,
    readonly hard: boolean,
    roster: readonly { id: string; name: string; job: JobId }[],
    readonly seed: number,
    opts: FightOptions = {},
  ) {
    this.rng = new Rng(seed);
    this.pillarsBroken = (enc.arena.pillars ?? []).map(() => false);
    if (opts.countdown !== undefined) this.countdown = Math.max(1, Math.round(opts.countdown));
    this.echo = hard ? 0 : Math.max(0, Math.min(RULES.echoMax, Math.floor(opts.echo ?? 0)));
    this.calm = !!opts.calm;
    const roles: Record<Role, number> = { tank: 0, healer: 0, dps: 0 };
    const spots = spawnPoints(enc.arena, roster.length);
    roster.forEach((p, k) => {
      const job = jobById(p.job);
      roles[job.role]++;
      const [x, z] = spots[k]!;
      const fighter: Fighter = {
        id: p.id,
        name: p.name,
        job,
        role: job.role,
        x,
        z,
        f: Math.PI,
        hp: 0,
        dead: false,
        statuses: [],
        connected: true,
        movedAt: -999,
        jumpAt: -999,
        reportedAt: -1,
        gcdAt: -999,
        gcdLen: RULES.gcd,
        ready: new Array<number>(SPRINT_SLOT + 1).fill(0),
        combo: 0,
        comboUntil: -1,
        lockUntil: 0,
        cast: null,
        queued: null,
        dash: null,
        diedAt: -1,
        diedWeak: 0,
        autoRaised: false,
        stats: { id: p.id, dmg: 0, heal: 0, taken: 0, deaths: 0, mistakes: 0 },
      };
      if (this.echo) fighter.statuses.push({ id: 'echo', src: p.id, until: -1, v: this.echo });
      fighter.hp = this.maxHp(fighter);
      this.players.set(p.id, fighter);
    });
    this.roles = roles;
    this.hpScale = opts.hpScale ?? 1;
    const script = opts.practice ? null : (opts.script ?? scriptFor(enc.id, hard));
    const boss = this.spawnFoe(script?.kind ?? 'dummy', 0, 0, Math.round((hard ? enc.hp.hard : enc.hp.normal) * this.hpScale), {
      id: 'boss',
      auto: script?.auto ?? 0,
    });
    if (script) this.brain = new BossBrain(this, boss, script, opts.stage ?? 0);
  }

  get enrageTicks(): number {
    return Math.round((this.hard ? this.enc.times.hard : this.enc.times.normal).enrage * TICK_RATE);
  }

  // ================================================================ input

  /**
   * A client reported where its character is. Steps longer than the speed allows are cut short and
   * positions outside the arena pulled back in; then the corrected position is returned so the client
   * can snap to it. Returns null when the report was accepted as is. Moving cuts a cast short.
   */
  move(id: string, x: number, z: number, f: number, nowMs: number): [number, number] | null {
    const p = this.players.get(id);
    if (!p || this.phase === 'over') return null;
    if (this.holdLeft > 0) {
      // a standstill: nobody walks; a client that did is put back
      p.reportedAt = nowMs;
      return Math.hypot(x - p.x, z - p.z) > 0.05 ? [p.x, p.z] : null;
    }
    if (p.dash) return null; // the server moves it for now; the client follows the snapshots
    const gap = p.reportedAt < 0 ? RULES.moveGap : Math.min(RULES.moveGap, Math.max(0, (nowMs - p.reportedAt) / 1000));
    p.reportedAt = nowMs;
    if (p.dead || this.stunned(p)) return Math.hypot(x - p.x, z - p.z) > 0.05 ? [p.x, p.z] : null;
    const allowed = this.speed(p) * gap * RULES.moveSlack + RULES.moveSlackM;
    let dx = x - p.x;
    let dz = z - p.z;
    const d = Math.hypot(dx, dz);
    let corrected = false;
    if (d > allowed) {
      dx *= allowed / d;
      dz *= allowed / d;
      corrected = true;
    }
    const [nx, nz] = clampToArena(this.enc.arena, p.x + dx, p.z + dz);
    if (Math.hypot(nx - p.x - dx, nz - p.z - dz) > 0.05) corrected = true;
    if (Math.hypot(nx - p.x, nz - p.z) > 0.001) p.movedAt = this.tick;
    p.x = nx;
    p.z = nz;
    if (Number.isFinite(f)) p.f = f;
    const c = p.cast;
    if (c && Math.hypot(p.x - c.x, p.z - c.z) > RULES.castMove && c.end - this.tick > RULES.slidecast) this.interrupt(p);
    return corrected ? [p.x, p.z] : null;
  }

  /**
   * A jump (Space). It only shows: it dodges nothing. As in FF14 it counts as moving: it cuts a cast short
   * (unless the cast is almost done) and fails a freeze check.
   */
  jump(id: string): void {
    const p = this.players.get(id);
    if (!p || this.phase === 'over' || this.holdLeft > 0 || p.dead || p.dash || this.stunned(p)) return;
    if (this.tick - p.jumpAt < RULES.jump) return;
    p.jumpAt = this.tick;
    const c = p.cast;
    if (c && c.end - this.tick > RULES.slidecast) this.interrupt(p);
  }

  /**
   * A skill (slot 0–4) or the Limit Break (slot 5). `target` is what the player has selected; when it does
   * not fit the skill, one is picked (the nearest enemy, the lowest ally in range, the nearest fallen ally).
   * (dx, dz): where the player is moving, for the dash. Pressing a skill just before it is ready queues it.
   */
  use(id: string, slot: number, req: { target?: string | null; dx?: number; dz?: number } = {}): UseResult {
    const p = this.players.get(id);
    if (!p || !Number.isInteger(slot) || slot < 0 || slot > SPRINT_SLOT) return 'target';
    if (this.phase !== 'fight' || this.holdLeft > 0) return 'phase';
    if (p.dead) return 'dead';
    if (this.stunned(p)) return 'busy';
    return this.tryUse(p, slot, req.target ?? null, req.dx ?? 0, req.dz ?? 0, true);
  }

  setConnected(id: string, on: boolean): void {
    const p = this.players.get(id);
    if (p) p.connected = on;
  }

  remove(id: string): void {
    const p = this.players.get(id);
    if (p && this.lbBy === id) this.lbBy = null;
    this.players.delete(id);
    for (const foe of this.foes) foe.enmity.delete(id);
  }

  end(reason: EndReason): void {
    if (this.phase === 'over') return;
    this.phase = 'over';
    // the twins count together until they merge
    const bosses = this.foes.filter((f) => f.boss && !f.gone);
    const max = bosses.reduce((n, f) => n + f.maxHp, 0);
    this.result = {
      reason,
      time: Math.round(this.fightTicks / TICK_RATE),
      bossHp: max ? Math.round((bosses.reduce((n, f) => n + f.hp, 0) / max) * 1000) / 1000 : 0,
      stage: this.brain?.staged ? this.brain.stageIndex : undefined,
      stats: [...this.players.values()].map((p) => ({ ...p.stats, dmg: Math.round(p.stats.dmg), heal: Math.round(p.stats.heal), taken: Math.round(p.stats.taken) })),
      deaths: this.deathLog.length ? this.deathLog.slice() : undefined,
    };
  }

  // ================================================================ the clock

  /**
   * The fight stands still for this many steps (a cutscene): `tick` and the fight's time do not advance, so
   * every cast, cooldown, status, pool and clock is exactly where it was when it goes on, and nobody can
   * move, jump or use a skill meanwhile. Snapshots keep counting (`k`), so the clients keep playing them.
   */
  hold(ticks: number): void {
    if (this.phase === 'over' || ticks <= 0) return;
    this.holdLeft = Math.max(this.holdLeft, Math.round(ticks));
    // a jump or a run in progress would otherwise show for the whole standstill
    for (const p of this.players.values()) {
      p.jumpAt = Math.min(p.jumpAt, this.tick - RULES.jump);
      p.movedAt = Math.min(p.movedAt, this.tick - 5);
    }
  }

  /** Steps left of a standstill (0: the fight is going on). */
  get holding(): number {
    return this.holdLeft;
  }

  step(): void {
    if (this.phase === 'over') return;
    if (this.holdLeft > 0) {
      this.holdLeft--;
      this.heldSteps++;
      return;
    }
    this.tick++;
    if (this.phase === 'countdown') {
      if (--this.countdown <= 0) this.pull();
      return;
    }
    this.fightTicks++;
    this.lb += RULES.lbPerSec / TICK_RATE;
    if (this.lb > 100 - 1e-6) this.lb = 100; // sums of 1/60 drift: snap to exactly full

    for (const p of this.players.values()) {
      if (p.dash) this.dashStep(p);
      if (p.cast && this.tick >= p.cast.end) this.finishCast(p);
    }
    for (const p of this.players.values()) this.runQueue(p);
    this.expire();
    this.petsStep();
    if (this.fightTicks % RULES.dotTick === 0) this.overTime();
    this.autoRaise();
    for (const foe of [...this.foes]) this.foeStep(foe);
    for (let k = this.foes.length - 1; k >= 0; k--) {
      const foe = this.foes[k]!;
      if (foe.gone && this.tick >= (foe.goneAt ?? 0)) this.foes.splice(k, 1);
    }

    // a boss that has fallen (or gone) no longer steps its script: the script still has to see it
    const b = this.brain;
    if (b && b.stepped !== this.tick) b.step();
    const boss = b?.foe ?? this.foes.find((f) => f.boss);
    if (b ? b.cleared() : boss && boss.hp <= 0) this.end('clear');
    else if (this.players.size && [...this.players.values()].every((p) => p.dead)) this.end('wipe');
    // the ultimate: each stage has its own enrage
    else if (b?.staged ? b.enraged() : this.fightTicks >= this.enrageTicks) this.end('enrage');
  }

  /** The countdown is over: enemies start with the tanks on top of their lists. */
  private pull(): void {
    this.phase = 'fight';
    for (const foe of this.foes) {
      for (const p of this.players.values()) foe.enmity.set(p.id, p.role === 'tank' ? RULES.enmityTankStart : 0);
      foe.autoAt = this.tick + sec(PRACTICE.autoEvery);
    }
  }

  // ================================================================ skills

  private tryUse(p: Fighter, slot: number, want: string | null, dx: number, dz: number, mayQueue: boolean): UseResult {
    const lb = slot === LB_SLOT;
    const skill = lb ? null : skillAt(p.job, slot);
    if (!lb && !skill) return 'target';
    const t = this.tick;
    // what can never work right now is refused at once, so the player hears why
    if (lb && (this.lb < 100 || (this.lbBy !== null && this.lbBy !== p.id))) return 'lb';
    if (skill?.needsZone && !this.zones.some((z) => z.owner === p.id && z.s === skill.needsZone)) return 'zone';
    const kind = lb ? (p.role === 'dps' ? 'enemy' : 'self') : skill!.target;
    const range = lb ? Infinity : skill!.range;
    const target = this.pickTarget(p, kind, want, range);
    if (typeof target === 'string') return target;
    if (target && target !== p && reach(p.x, p.z, this.body(target)) > range + 1e-6) return 'range';
    // what still blocks it, and for how long: close enough to ready, it waits in the queue
    const waits: [DenyReason, number][] = [
      ['casting', p.cast ? p.cast.end - t : 0],
      ['busy', p.dash ? p.dash.t1 - t : 0],
      ['gcd', skill?.kind === 'gcd' ? p.gcdAt + p.gcdLen - t : 0],
      ['cd', skill?.cd ? p.ready[slot]! - t : 0],
    ];
    const lock = p.lockUntil - t;
    const blocked = waits.filter(([, w]) => w > 0);
    if (blocked.length || lock > 0) {
      const longest = Math.max(0, ...blocked.map(([, w]) => w));
      if (mayQueue && longest <= RULES.queue && lock <= RULES.lock) {
        p.queued = { slot, target: want, dx, dz, at: t };
        return 'queued';
      }
      return blocked.sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'casting';
    }
    this.begin(p, slot, skill, target, dx, dz);
    return 'ok';
  }

  /** Finds who a skill is aimed at, or why there is nobody. */
  private pickTarget(p: Fighter, kind: SkillInfo['target'], want: string | null, range: number): Fighter | Foe | null | DenyReason {
    if (kind === 'self') return null;
    const wanted = want ? (this.players.get(want) ?? this.foes.find((f) => f.id === want)) : undefined;
    if (kind === 'enemy') {
      if (wanted && 'enmity' in wanted && this.hittable(wanted)) return wanted;
      return this.nearestFoe(p) ?? 'target';
    }
    if (kind === 'other') {
      if (wanted && 'job' in wanted) return wanted.dead || wanted === p ? 'target' : wanted;
      // nobody chosen: the nearest living ally in reach
      let best: Fighter | null = null;
      for (const q of this.players.values()) {
        if (q === p || q.dead || reach(p.x, p.z, this.body(q)) > range) continue;
        if (!best || reach(p.x, p.z, this.body(q)) < reach(p.x, p.z, this.body(best))) best = q;
      }
      return best ?? 'target';
    }
    if (kind === 'ally') {
      if (wanted && 'job' in wanted) return wanted.dead ? 'target' : wanted;
      // nobody chosen: the lowest share of HP in range, myself included
      let best: Fighter = p;
      for (const q of this.players.values()) {
        if (q.dead || reach(p.x, p.z, this.body(q)) > range) continue;
        if (q.hp / this.maxHp(q) < best.hp / this.maxHp(best)) best = q;
      }
      return best;
    }
    // a fallen ally
    if (wanted && 'job' in wanted) return wanted.dead ? wanted : 'target';
    let best: Fighter | null = null;
    for (const q of this.players.values())
      if (q.dead && (!best || reach(p.x, p.z, this.body(q)) < reach(p.x, p.z, this.body(best)))) best = q;
    return best ?? 'target';
  }

  /** Starts a skill: a cast, or at once. */
  private begin(p: Fighter, slot: number, skill: SkillInfo | null, target: Fighter | Foe | null, dx: number, dz: number): void {
    p.statuses = p.statuses.filter((s) => !STATUS[s.id].breakOnAction);
    if (target && target !== p) p.f = faceTowards(p.x, p.z, target.x, target.z);
    let castTicks: number;
    if (!skill) {
      castTicks = sec(LIMIT_BREAKS[p.role].cast);
      this.lbBy = p.id;
    } else castTicks = this.castTicks(p, skill);
    if (skill?.kind === 'gcd') {
      p.gcdAt = this.tick;
      p.gcdLen = Math.max(this.gcdTicks(p), castTicks);
    }
    if (castTicks > 0) {
      p.cast = { slot, start: this.tick, end: this.tick + castTicks, target: target?.id ?? null, x: p.x, z: p.z };
      this.emit({ k: 'cast', i: p.id, s: slot, t: target?.id, n: castTicks });
      return;
    }
    this.execute(p, slot, target, dx, dz, false);
  }

  /** Summoned creatures attack the enemy they were sent at, or the nearest one once it is gone. */
  private petsStep(): void {
    if (!this.pets.length) return;
    for (const pet of this.pets) {
      if (this.tick < pet.next) continue;
      const p = this.players.get(pet.owner);
      if (!p || p.dead) {
        pet.left = 0;
        continue;
      }
      pet.next = this.tick + pet.every;
      pet.left--;
      const target = this.foes.find((e) => e.id === pet.target && this.hittable(e)) ?? this.nearestFoe(p);
      if (!target) continue;
      pet.target = target.id;
      this.damageFoe(p, target, pet.p, pet.slot, {});
      const last = pet.left <= 0 && !!pet.final;
      this.emit({ k: 'pet', i: p.id, t: target.id, f: last ? 1 : undefined });
      if (last) for (const e of this.foes) if (this.hittable(e) && reach(target.x, target.z, e) <= pet.final!.r) this.damageFoe(p, e, pet.final!.p, pet.slot, {});
    }
    this.pets = this.pets.filter((x) => x.left > 0);
  }

  private castTicks(p: Fighter, skill: SkillInfo): number {
    if (!skill.cast) return 0;
    if (skill.spell) {
      // 岩靈召喚 first (it runs out by itself), then 迅唱
      const stone = p.statuses.find((s) => STATUS[s.id].instants && s.v > 0);
      if (stone) {
        if (--stone.v <= 0) p.statuses = p.statuses.filter((s) => s !== stone);
        return 0;
      }
      const swift = p.statuses.findIndex((s) => STATUS[s.id].swift);
      if (swift >= 0) {
        p.statuses.splice(swift, 1);
        return 0;
      }
    }
    let cut = 0;
    if (skill.spell) for (const s of p.statuses) cut = Math.max(cut, STATUS[s.id].castCut ?? 0);
    return sec(skill.cast * (1 - cut));
  }

  private gcdTicks(p: Fighter): number {
    let g = RULES.gcd;
    for (const s of p.statuses) {
      const v = STATUS[s.id].gcd;
      if (v) g = Math.min(g, sec(v));
    }
    return g;
  }

  private finishCast(p: Fighter): void {
    const c = p.cast!;
    p.cast = null;
    const lb = c.slot === LB_SLOT;
    const skill = lb ? null : skillAt(p.job, c.slot)!;
    const target = c.target ? (this.players.get(c.target) ?? this.foes.find((f) => f.id === c.target) ?? null) : null;
    // the target may have changed while the cast ran: a dead enemy or ally, or a raised one
    const kind = lb ? (p.role === 'dps' ? 'enemy' : 'self') : skill!.target;
    const ok =
      kind === 'self' ||
      (target !== null &&
        (kind === 'enemy'
          ? 'enmity' in target && this.hittable(target)
          : kind === 'ally' || kind === 'other'
            ? 'job' in target && !target.dead
            : 'job' in target && target.dead));
    if (!ok) {
      if (lb) this.lbBy = null;
      this.emit({ k: 'intr', i: p.id });
      p.lockUntil = this.tick + RULES.castLock;
      return;
    }
    this.execute(p, c.slot, target, 0, 0, true);
  }

  /** Moving cut a cast short: nothing happens, the GCD comes back, a Limit Break keeps its gauge. */
  private interrupt(p: Fighter): void {
    const c = p.cast;
    if (!c) return;
    p.cast = null;
    if (c.slot === LB_SLOT) this.lbBy = null;
    else if (skillAt(p.job, c.slot)?.kind === 'gcd') p.gcdAt = -999;
    this.emit({ k: 'intr', i: p.id });
  }

  private execute(p: Fighter, slot: number, target: Fighter | Foe | null, dx: number, dz: number, afterCast: boolean): void {
    p.lockUntil = this.tick + (afterCast ? RULES.castLock : RULES.lock);
    if (slot === LB_SLOT) {
      this.limitBreak(p, target);
      return;
    }
    const skill = skillAt(p.job, slot)!;
    let fx = skill.fx;
    let step: number | undefined;
    if (skill.combo) {
      if (this.tick > p.comboUntil) p.combo = 0;
      step = p.combo;
      fx = skill.combo[step]!;
      p.combo = (p.combo + 1) % 3;
      p.comboUntil = this.tick + RULES.comboWindow;
    }
    if (skill.cd) p.ready[slot] = this.tick + sec(skill.cd);
    this.emit({ k: 'use', i: p.id, s: slot, t: target?.id, st: step });
    this.runFx(p, slot, fx, target, dx, dz);
  }

  private runFx(p: Fighter, slot: number, list: readonly Fx[], target: Fighter | Foe | null, dx: number, dz: number): void {
    const foe = target && 'enmity' in target ? target : null;
    const ally = target && 'job' in target ? target : null;
    for (let i = 0; i < list.length; i++) {
      const fx = list[i]!;
      switch (fx.k) {
        case 'hit': {
          if (!foe || !this.hittable(foe)) break;
          let p0 = fx.p;
          // 炎靈召喚: the basic skill hits harder while it lasts, one stack a hit
          const emp = slot === 0 ? p.statuses.find((s) => STATUS[s.id].empower && s.v > 0) : undefined;
          if (emp) {
            p0 = STATUS[emp.id].empower!;
            if (--emp.v <= 0) p.statuses = p.statuses.filter((s) => s !== emp);
          }
          let pos: 0 | 1 | undefined;
          if (fx.rear || fx.flank) {
            // 八方步: the bonus counts from any side
            const side = p.statuses.some((s) => STATUS[s.id].trueNorth) ? (fx.rear ? 'rear' : 'flank') : sideOf(foe, p.x, p.z);
            const bonus = side === 'rear' ? fx.rear : side === 'flank' ? fx.flank : undefined;
            pos = bonus ? 1 : 0;
            p0 += bonus ?? 0;
          }
          this.damageFoe(p, foe, p0, slot, { pos, enmity: fx.enmity });
          break;
        }
        case 'circle': {
          const cx = fx.at === 'me' ? p.x : foe?.x;
          const cz = fx.at === 'me' ? p.z : foe?.z;
          if (cx === undefined || cz === undefined) break;
          for (const e of this.foes) if (this.hittable(e) && reach(cx, cz, e) <= fx.r) this.damageFoe(p, e, fx.p, slot, { enmity: fx.enmity });
          break;
        }
        case 'cone': {
          for (const e of this.foes) {
            if (!this.hittable(e) || reach(p.x, p.z, e) > fx.r) continue;
            const off = Math.abs(angleDiff(p.f, faceTowards(p.x, p.z, e.x, e.z)));
            const d = Math.hypot(e.x - p.x, e.z - p.z);
            // the ring counts: an enemy whose ring reaches into the fan is hit
            if (d <= e.r || off <= (fx.deg * Math.PI) / 360 + Math.asin(Math.min(1, e.r / d))) this.damageFoe(p, e, fx.p, slot, {});
          }
          break;
        }
        case 'line': {
          const ux = Math.sin(p.f);
          const uz = Math.cos(p.f);
          for (const e of this.foes) {
            if (!this.hittable(e)) continue;
            const vx = e.x - p.x;
            const vz = e.z - p.z;
            const along = vx * ux + vz * uz;
            const across = Math.abs(vx * uz - vz * ux);
            if (along >= -e.r && along <= fx.len + e.r && across <= fx.w / 2 + e.r) this.damageFoe(p, e, fx.p, slot, {});
          }
          break;
        }
        case 'dot':
          if (foe && this.hittable(foe)) this.addStatus(foe, { id: fx.s, src: p.id, until: this.tick + sec(fx.dur), v: fx.p }, true);
          break;
        case 'heal':
          if (ally) this.heal(p, ally, fx.amount, true, false, slot);
          break;
        case 'healFull':
          if (ally) this.heal(p, ally, this.maxHp(ally), false, false, slot);
          break;
        case 'healSelf':
          this.heal(p, p, this.maxHp(p) * fx.pct, false, false, slot);
          break;
        case 'partyHeal':
          for (const q of this.near(p, fx.r)) this.heal(p, q, fx.amount, true, false, slot);
          break;
        case 'shield':
          if (ally) this.addShield(p, ally, fx.s, fx.amount, fx.dur);
          break;
        case 'partyShield':
          for (const q of this.near(p, fx.r)) this.addShield(p, q, fx.s, fx.amount, fx.dur);
          break;
        case 'buff': {
          const who = fx.who === 'me' ? [p] : fx.who === 'target' ? (ally ? [ally] : []) : fx.r ? this.near(p, fx.r) : this.living();
          for (const q of who) this.addStatus(q, { id: fx.s, src: p.id, until: this.tick + sec(fx.dur), v: fx.v ?? 0 }, false);
          break;
        }
        case 'zone': {
          const old = this.zones.findIndex((z) => z.owner === p.id && z.s === fx.s);
          if (old >= 0) this.zones.splice(old, 1);
          this.zones.push({ s: fx.s, owner: p.id, x: p.x, z: p.z, r: fx.r, until: this.tick + sec(fx.dur) });
          this.applyZones();
          break;
        }
        case 'provoke':
          if (foe) this.provoke(p, foe);
          break;
        case 'raise':
          if (ally) this.raise(ally, p.id, 'skill');
          break;
        case 'pet': {
          // a new one replaces mine that is still out
          this.pets = this.pets.filter((x) => x.owner !== p.id);
          this.pets.push({ owner: p.id, slot, target: foe?.id ?? null, next: this.tick + sec(fx.every), every: sec(fx.every), left: fx.count, p: fx.p, final: fx.final });
          this.addStatus(p, { id: fx.s, src: p.id, until: this.tick + sec(fx.every * fx.count + 0.5), v: 0 }, false);
          break;
        }
        case 'dash': {
          let ux: number;
          let uz: number;
          if (fx.dir === 'move') {
            const len = Math.hypot(dx, dz);
            [ux, uz] = len > 0.01 ? [dx / len, dz / len] : [Math.sin(p.f), Math.cos(p.f)];
          } else {
            // towards the character's back, wherever it faces: a skill used on a target has just turned it
            // to face that target (後空翻射擊), 後躍 keeps the way it was facing
            [ux, uz] = [-Math.sin(p.f), -Math.cos(p.f)];
          }
          const [x1, z1] = clampToArena(this.enc.arena, p.x + ux * fx.dist, p.z + uz * fx.dist);
          this.startDash(p, x1, z1, fx.dur);
          if (fx.dir === 'move') p.f = Math.atan2(ux, uz);
          break;
        }
        case 'leap': {
          if (!foe) return;
          // land at the edge of the target's ring, on my side of it (a rush stops just outside it)
          const d = Math.hypot(p.x - foe.x, p.z - foe.z) || 1;
          const edge = fx.ground ? foe.r + 1 : Math.max(0, foe.r - 0.2);
          const [x1, z1] = clampToArena(this.enc.arena, foe.x + ((p.x - foe.x) / d) * edge, foe.z + ((p.z - foe.z) / d) * edge);
          this.startDash(p, x1, z1, fx.dur);
          p.dash!.then = { slot, fx: list.slice(i + 1), target: foe.id };
          if (!fx.ground) this.addStatus(p, { id: 'airborne', src: p.id, until: this.tick + sec(fx.dur), v: 0 }, false);
          return;
        }
        case 'debuff':
          if (foe && this.hittable(foe)) this.addStatus(foe, { id: fx.s, src: p.id, until: this.tick + sec(fx.dur), v: 0 }, false);
          break;
        case 'selfShield':
          this.addShield(p, p, fx.s, this.maxHp(p) * fx.pct, fx.dur);
          break;
        case 'toAlly': {
          if (!ally || ally === p) break;
          // next to them, on my side
          const d = Math.hypot(p.x - ally.x, p.z - ally.z) || 1;
          const [x1, z1] = clampToArena(this.enc.arena, ally.x + ((p.x - ally.x) / d) * 1, ally.z + ((p.z - ally.z) / d) * 1);
          this.startDash(p, x1, z1, fx.dur);
          break;
        }
        case 'toZone': {
          const z = this.zones.find((zone) => zone.owner === p.id && zone.s === fx.s);
          if (z) this.startDash(p, z.x, z.z, fx.dur);
          break;
        }
      }
    }
  }

  private startDash(p: Fighter, x1: number, z1: number, dur: number): void {
    p.cast = null;
    p.dash = { x0: p.x, z0: p.z, x1, z1, t0: this.tick, t1: this.tick + Math.max(1, sec(dur)) };
    p.movedAt = this.tick;
  }

  private dashStep(p: Fighter): void {
    const d = p.dash!;
    const k = Math.min(1, (this.tick - d.t0) / (d.t1 - d.t0));
    p.x = d.x0 + (d.x1 - d.x0) * k;
    p.z = d.z0 + (d.z1 - d.z0) * k;
    p.movedAt = this.tick;
    if (k < 1) return;
    p.dash = null;
    p.reportedAt = -1; // the client restarts its reports from here
    if (d.fall) {
      // the body lies at the edge it went over, where a healer can reach it
      [p.x, p.z] = clampToArena(this.enc.arena, p.x, p.z);
      this.emit({ k: 'fell', i: p.id });
      this.die(p, d.by ?? '掉下懸崖', undefined, true);
      return;
    }
    if (d.then) {
      const foe = this.foes.find((f) => f.id === d.then!.target);
      if (foe && this.hittable(foe)) {
        p.f = faceTowards(p.x, p.z, foe.x, foe.z);
        this.runFx(p, d.then.slot, d.then.fx, foe, 0, 0);
      }
    }
  }

  private runQueue(p: Fighter): void {
    const q = p.queued;
    if (!q) return;
    if (p.dead || this.tick - q.at > RULES.queue + RULES.lock) {
      p.queued = null;
      return;
    }
    const r = this.tryUse(p, q.slot, q.target, q.dx, q.dz, false);
    if (r === 'ok' || !TIMING.has(r)) p.queued = null;
  }

  // ================================================================ the Limit Break

  private limitBreak(p: Fighter, target: Fighter | Foe | null): void {
    this.lb = 0;
    this.lbBy = null;
    this.emit({ k: 'lb', i: p.id, r: p.role });
    if (p.role === 'tank') {
      for (const q of this.living()) this.addStatus(q, { id: 'ironVow', src: p.id, until: this.tick + RULES.lbTank, v: 0 }, false);
    } else if (p.role === 'healer') {
      for (const q of this.players.values()) {
        if (q.dead) this.raise(q, p.id, 'lb');
        else this.heal(p, q, this.maxHp(q), false);
      }
    } else {
      const at = target && 'enmity' in target ? target : this.nearestFoe(p);
      if (!at) return;
      for (const e of this.foes) {
        if (!this.hittable(e) || reach(at.x, at.z, e) > RULES.lbDpsRadius) continue;
        const dmg = Math.round(e.maxHp * (e.boss ? RULES.lbDpsBoss : RULES.lbDpsAdd));
        this.dealFoe(p, e, dmg, LB_SLOT, {});
      }
    }
  }

  // ================================================================ damage, healing, statuses

  private damageFoe(p: Fighter, e: Foe, potency: number, slot: number, opts: { enmity?: number; pos?: 0 | 1; dot?: boolean }): void {
    let amount = potency * RULES.potency * (1 + RULES.det) * (1 + (this.rng.next() * 2 - 1) * RULES.variance);
    // 戰嚎: every hit is a critical and a direct hit (the draws still happen, so the random stream stays the same)
    const sure = p.statuses.some((s) => STATUS[s.id].sureHit);
    const crit = this.rng.next() < RULES.critRate || sure;
    if (crit) amount *= RULES.critMul;
    const dh = this.rng.next() < RULES.dhRate || sure;
    if (dh) amount *= RULES.dhMul;
    amount *= this.damageMul(p);
    this.dealFoe(p, e, Math.max(1, Math.round(amount)), slot, { ...opts, crit, dh });
  }

  private dealFoe(p: Fighter, e: Foe, amount: number, slot: number, opts: { enmity?: number; pos?: 0 | 1; dot?: boolean; crit?: boolean; dh?: boolean }): void {
    if (!this.hittable(e)) return;
    const shield = e.statuses.find((s) => s.id === 'plasma');
    if (shield) {
      // 電漿護盾: only what comes from in front of it wears the shield down; nothing gets through while it holds
      const front = Math.abs(angleDiff(e.f, faceTowards(e.x, e.z, p.x, p.z))) <= Math.PI / 2;
      const taken = front ? Math.min(shield.v, amount) : 0;
      shield.v -= taken;
      if (shield.v <= 0) e.statuses = e.statuses.filter((s) => s !== shield);
      if (!p.dead) e.enmity.set(p.id, (e.enmity.get(p.id) ?? 0) + taken);
      this.emit({ k: 'dmg', s: p.id, t: e.id, a: 0, ab: taken || undefined, iv: taken ? undefined : 1, sk: slot });
      return;
    }
    if (e.minHp !== undefined && e.hp <= e.minHp) {
      this.emit({ k: 'dmg', s: p.id, t: e.id, a: 0, iv: 1, sk: slot });
      return;
    }
    const dealt = Math.min(e.hp - (e.minHp ?? 0), amount);
    e.hp -= dealt;
    p.stats.dmg += dealt;
    if (!p.dead) e.enmity.set(p.id, (e.enmity.get(p.id) ?? 0) + dealt * (p.role === 'tank' ? RULES.enmityTank : 1) * (opts.enmity ?? 1));
    this.emit({ k: 'dmg', s: p.id, t: e.id, a: amount, c: opts.crit ? 1 : undefined, dh: opts.dh ? 1 : undefined, sk: slot, pos: opts.pos, dot: opts.dot ? 1 : undefined });
    const steal = this.statusSum(p, 'lifesteal');
    if (steal > 0 && !p.dead) this.heal(p, p, dealt * steal, false);
    // 熱血庇護: my damage heals whoever holds mine
    for (const q of this.players.values()) {
      if (q.dead) continue;
      for (const s of q.statuses) if (s.src === p.id && STATUS[s.id].link) this.heal(p, q, dealt * STATUS[s.id].link!, false);
    }
  }

  /**
   * An enemy (or the fight itself, src null) hurts a player: invulnerability, mitigation (multiplied),
   * 易傷 and 裂盾, shields, then HP. Returns the HP lost. The boss engine (boss.ts) calls this too.
   */
  hurt(q: Fighter, raw: number, src: Foe | null): number {
    if (q.dead) return 0;
    // 共鳴: a twin standing too close to the other hits harder, 10% a stack
    const res = src?.statuses.find((s) => s.id === 'resonance');
    if (res) raw *= 1 + 0.1 * res.v;
    // 卸力, 蝕力咒: the enemy hits softer
    for (const s of src?.statuses ?? []) if (STATUS[s.id].outMit) raw *= 1 - STATUS[s.id].outMit!;
    const n = this.hitName ?? undefined;
    if (q.statuses.some((s) => STATUS[s.id].invuln)) {
      this.emit({ k: 'dmg', s: src?.id ?? null, t: q.id, a: 0, iv: 1, n });
      return 0;
    }
    let amount = raw;
    let taken = 1;
    for (const s of q.statuses) {
      const info = STATUS[s.id];
      if (info.mit) amount *= 1 - info.mit;
      if (info.taken) taken += info.taken * (s.id === 'vuln' ? Math.max(1, s.v) : 1);
    }
    amount = Math.round(amount * taken);
    let absorbed = 0;
    for (const s of q.statuses) {
      if (!STATUS[s.id].shield || amount <= 0) continue;
      const take = Math.min(s.v, amount);
      s.v -= take;
      amount -= take;
      absorbed += take;
    }
    q.statuses = q.statuses.filter((s) => !STATUS[s.id].shield || s.v > 0);
    if (q.statuses.some((s) => STATUS[s.id].floor) && q.hp - amount < 1) amount = Math.max(0, q.hp - 1);
    const before = q.hp;
    q.hp -= amount;
    q.stats.taken += amount + absorbed;
    this.emit({ k: 'dmg', s: src?.id ?? null, t: q.id, a: amount, ab: absorbed || undefined, n });
    // an ordinary attack is named after whoever dealt it (the record of who went down to what shows only this name)
    if (q.hp <= 0) this.die(q, n && n !== '攻擊' ? n : src ? `${src.name}的攻擊` : (n ?? '傷害'), amount - before);
    return amount;
  }

  /**
   * A mechanic went wrong for this player (section 四): Normal gives 傷害降低 for 15 s, Hard another stack
   * of 易傷 for 30 s. Counted in the results.
   */
  fail(q: Fighter, mech: string): void {
    q.stats.mistakes++;
    this.emit({ k: 'fail', i: q.id, n: mech });
    if (q.dead) return; // the hit already took them down: no penalty to carry
    if (this.hard) {
      const old = q.statuses.find((s) => s.id === 'vuln');
      const stacks = Math.min(RULES.vulnMax, (old?.v ?? 0) + 1);
      this.addStatus(q, { id: 'vuln', src: 'boss', until: this.tick + RULES.vulnTime, v: stacks }, false);
    } else this.addStatus(q, { id: 'dmgDown', src: 'boss', until: this.tick + RULES.dmgDownTime, v: 0 }, false);
  }

  /** Something knocks a player to (x1, z1); off a cliff, they go down when they land. */
  knock(q: Fighter, x1: number, z1: number, ticks: number, fall: boolean): void {
    if (q.dead) return;
    if (q.cast) this.interrupt(q);
    q.queued = null;
    q.dash = { x0: q.x, z0: q.z, x1, z1, t0: this.tick, t1: this.tick + Math.max(1, ticks), fall, by: this.hitName ?? undefined };
    q.movedAt = this.tick;
    this.emit({ k: 'kb', i: q.id });
  }

  /** Down at once (crushed in a prison, a mark that met its opposite): `by` the move's name when it is not the one going off. */
  kill(q: Fighter, by?: string): void {
    if (!q.dead) this.die(q, by ?? this.hitName ?? '即死');
  }

  /** The fight's seeded random number, for the boss engine. */
  random(): number {
    return this.rng.next();
  }

  /** Where the random sequence stands, and back to it: the boss engine draws a foreseen mechanic twice the same. */
  rngState(): number {
    return this.rng.state;
  }

  setRngState(s: number): void {
    this.rng.state = s;
  }

  /** Adds a new enemy; it starts with the tanks on top of its list. */
  spawnFoe(kind: FoeKind, x: number, z: number, hp: number, opts: { id?: string; auto?: number; owner?: string } = {}): Foe {
    const info = FOES[kind];
    const foe: Foe = {
      id: opts.id ?? `${kind}${++this.foeSeq}`,
      kind,
      name: info.name,
      boss: info.boss,
      x,
      z,
      f: 0,
      r: info.ring,
      hp,
      maxHp: hp,
      statuses: [],
      enmity: new Map(),
      target: null,
      cast: null,
      autoAt: this.tick + sec(3),
      auto: opts.auto ?? 0,
      speed: info.speed,
      untargetable: false,
      lockUntil: 0,
      owner: opts.owner,
      dash: null,
    };
    if (this.phase === 'fight') for (const p of this.players.values()) if (!p.dead) foe.enmity.set(p.id, p.role === 'tank' ? RULES.enmityTankStart : 0);
    this.foes.push(foe);
    this.emit({ k: 'spawn', i: foe.id });
    return foe;
  }

  /** Takes an enemy away (clients see it go for a moment). A prison set free lets its player go. */
  despawn(foe: Foe): void {
    if (foe.gone) return;
    foe.gone = true;
    foe.goneAt = this.tick + sec(1.5);
    foe.cast = null;
    if (foe.owner) {
      const q = this.players.get(foe.owner);
      if (q) q.statuses = q.statuses.filter((s) => s.id !== 'stun');
    }
  }

  /** Can it be attacked: alive, here, and not between phases. */
  hittable(foe: Foe): boolean {
    return foe.hp > 0 && !foe.gone && !foe.untargetable;
  }

  private stunned(p: Fighter): boolean {
    return p.statuses.some((s) => STATUS[s.id].stun);
  }

  /**
   * Heals a player; returns the HP actually restored. Healing makes enmity on every enemy, except while a
   * stage's bosses are arriving (their entrance): the tank cannot hit them yet to hold them.
   */
  private heal(src: Fighter | null, q: Fighter, raw: number, varies: boolean, hot = false, sk?: number): number {
    if (q.dead) return 0;
    let amount = raw * (src ? this.echoMul(src) * (1 + RULES.det) * (1 + this.statusSum(src, 'healMul')) : 1);
    let crit = false;
    if (varies) {
      amount *= 1 + (this.rng.next() * 2 - 1) * RULES.variance;
      crit = this.rng.next() < RULES.critRate;
      if (crit) amount *= RULES.critMul;
    }
    amount = Math.round(amount);
    const eff = Math.max(0, Math.min(amount, this.maxHp(q) - q.hp));
    q.hp += eff;
    if (src) {
      src.stats.heal += eff;
      const foes = this.brain?.arriving ? [] : this.foes.filter((f) => f.hp > 0);
      if (!src.dead) for (const f of foes) f.enmity.set(src.id, (f.enmity.get(src.id) ?? 0) + (eff * RULES.enmityHeal) / foes.length);
    }
    if (amount > 0) this.emit({ k: 'heal', s: src?.id ?? null, t: q.id, a: amount, c: crit ? 1 : undefined, hot: hot ? 1 : undefined, sk });
    return eff;
  }

  private addShield(src: Fighter, q: Fighter, id: StatusId, amount: number, dur: number): void {
    if (q.dead) return;
    const mul = this.echoMul(src) * (1 + RULES.det) * (1 + this.statusSum(src, 'shieldMul'));
    this.addStatus(q, { id, src: src.id, until: this.tick + sec(dur), v: Math.round(amount * mul) }, false);
  }

  /**
   * Puts a status on a player or an enemy. The same status refreshes rather than stacks; damage over time
   * is kept per source, so two lancers both bleed the boss.
   */
  addStatus(on: Fighter | Foe, s: StatusInst, perSource: boolean): void {
    const k = on.statuses.findIndex((x) => x.id === s.id && (!perSource || x.src === s.src));
    if (k >= 0) on.statuses.splice(k, 1);
    on.statuses.push(s);
    if ('job' in on && STATUS[s.id].maxHp) on.hp = Math.min(on.hp, this.maxHp(on));
  }

  private provoke(p: Fighter, foe: Foe): void {
    let top = 0;
    for (const [id, v] of foe.enmity) if (id !== p.id) top = Math.max(top, v);
    foe.enmity.set(p.id, top * (1 + RULES.provokeLead) + 10);
  }

  /** `by`: what did it; `over`: the damage beyond their HP (none when they were put down outright); `fell`: off the cliff. */
  private die(q: Fighter, by: string, over?: number, fell = false): void {
    q.hp = 0;
    q.dead = true;
    q.diedAt = this.tick;
    q.stats.deaths++;
    const note: DeathNote = { i: q.id, t: Math.round(this.fightTicks / TICK_RATE), n: by };
    if (over !== undefined) note.o = Math.max(0, Math.round(over));
    if (fell) note.f = 1;
    this.deathLog.push(note);
    q.diedWeak = q.statuses.some((s) => s.id === 'weak' || s.id === 'brink') ? 1 : 0;
    q.statuses = q.statuses.filter((s) => s.id === 'echo' || s.id === 'timeKey');
    if (this.lbBy === q.id) this.lbBy = null;
    q.cast = null;
    q.queued = null;
    q.dash = null;
    for (const foe of this.foes) foe.enmity.delete(q.id);
    this.emit({ k: 'die', i: q.id, n: note.n, o: note.o, f: note.f });
  }

  /** skill: 25% HP and weakness; lb: full HP, no weakness; auto: the no-healer rule, like a skill. */
  private raise(q: Fighter, by: string | null, how: 'skill' | 'lb' | 'auto'): void {
    if (!q.dead) return;
    q.dead = false;
    q.statuses = q.statuses.filter((s) => s.id === 'echo' || s.id === 'timeKey');
    if (how !== 'lb') q.statuses.push({ id: q.diedWeak ? 'brink' : 'weak', src: by ?? q.id, until: this.tick + RULES.weakness, v: 0 });
    q.statuses.push({ id: 'risen', src: by ?? q.id, until: this.tick + RULES.risen, v: 0 });
    q.hp = how === 'lb' ? this.maxHp(q) : Math.round(this.maxHp(q) * RULES.raiseHp);
    q.lockUntil = this.tick + RULES.lock;
    q.reportedAt = -1;
    for (const foe of this.foes) foe.enmity.set(q.id, 0);
    this.emit({ k: 'raise', i: q.id, by });
  }

  /** Statuses and zones that ran out; zone statuses follow who stands where. */
  private expire(): void {
    const t = this.tick;
    for (let k = this.zones.length - 1; k >= 0; k--) if (this.zones[k]!.until <= t) this.zones.splice(k, 1);
    for (const p of this.players.values()) {
      const before = p.statuses.length;
      p.statuses = p.statuses.filter((s) => s.until < 0 || s.until > t);
      if (p.statuses.length !== before) p.hp = Math.min(p.hp, this.maxHp(p));
    }
    for (const foe of this.foes) foe.statuses = foe.statuses.filter((s) => s.until < 0 || s.until > t);
    this.applyZones();
  }

  private applyZones(): void {
    for (const p of this.players.values()) {
      p.statuses = p.statuses.filter((s) => !s.zone);
      if (p.dead) continue;
      for (const z of this.zones) {
        if (z.s === 'ley' && z.owner !== p.id) continue; // 魔力湧泉 only helps its caster
        if (Math.hypot(p.x - z.x, p.z - z.z) > z.r || p.statuses.some((s) => s.id === z.s)) continue;
        p.statuses.push({ id: z.s, src: z.owner, until: -1, v: 0, zone: true });
      }
    }
  }

  /** Every 3 seconds: damage and healing over time, and the no-healer regeneration. */
  private overTime(): void {
    const n = RULES.dotTick / TICK_RATE;
    for (const foe of this.foes) {
      for (const s of foe.statuses) {
        if (!STATUS[s.id].dot) continue;
        const src = this.players.get(s.src);
        if (src && this.hittable(foe)) this.damageFoe(src, foe, s.v * n, 1, { dot: true });
      }
    }
    for (const p of this.players.values()) {
      if (p.dead) continue;
      for (const s of [...p.statuses]) {
        if (STATUS[s.id].hot) this.heal(this.players.get(s.src) ?? null, p, s.v * n, false, true);
        else if (STATUS[s.id].dot && s.v > 0 && !p.dead) {
          // an enemy's mark that burns (判決印)
          this.hitName = STATUS[s.id].name;
          this.hurt(p, s.v * n, this.foes.find((e) => e.id === s.src) ?? null);
          this.hitName = null;
        }
      }
      for (const z of this.zones) {
        const zoneHot = STATUS[z.s].zoneHot;
        if (zoneHot && Math.hypot(p.x - z.x, p.z - z.z) <= z.r) this.heal(this.players.get(z.owner) ?? null, p, zoneHot * n, false, true);
      }
      if (!this.roles.healer) this.heal(null, p, this.maxHp(p) * RULES.noHealerRegen * n, false, true);
    }
  }

  /** Without a healer, a fallen player gets up by themselves after 20 seconds, once per fight. */
  private autoRaise(): void {
    if (this.roles.healer) return;
    for (const p of this.players.values()) {
      if (p.dead && !p.autoRaised && this.tick - p.diedAt >= RULES.autoRaise) {
        p.autoRaised = true;
        this.raise(p, null, 'auto');
      }
    }
  }

  // ================================================================ the enemy

  private foeStep(foe: Foe): void {
    if (foe.gone) return;
    if (foe.hp <= 0) {
      // the boss falling ends the fight (step); a broken prison frees its player; adds lie there until
      // their phase is over (the Hard rule may stand them up again)
      if (foe.kind === 'prison') this.despawn(foe);
      return;
    }
    const top = foe.untargetable || foe.aloof ? null : this.topOf(foe);
    foe.target = top?.id ?? null;
    if (foe.dash) this.foeDash(foe);
    else {
      if (top && this.tick >= foe.lockUntil) {
        const turn = angleDiff(foe.f, faceTowards(foe.x, foe.z, top.x, top.z));
        const max = 6 / TICK_RATE;
        foe.f += Math.max(-max, Math.min(max, turn));
      }
      // walk after its target when it is out of reach (not while casting or aiming): this is how a
      // tank drags a boss where the party wants it
      if (top && foe.speed > 0 && !foe.cast && this.tick >= foe.lockUntil) {
        const dist = Math.hypot(top.x - foe.x, top.z - foe.z);
        if (dist - foe.r > RULES.bossReach) {
          const step = Math.min(dist - foe.r - RULES.bossStop, foe.speed / TICK_RATE);
          [foe.x, foe.z] = clampToArena(this.enc.arena, foe.x + ((top.x - foe.x) / dist) * step, foe.z + ((top.z - foe.z) / dist) * step, 1);
        }
      }
    }
    if (this.brain?.foe === foe) this.brain.step();
    else if (foe.kind === 'dummy') {
      this.practiceStep(foe, top);
      return;
    }
    if (foe.cast && this.tick >= foe.cast.end) foe.cast = null;
    // a walking enemy only hits what it reaches; one that stays put reaches anywhere
    const reaches = !!top && (foe.speed === 0 || Math.hypot(top.x - foe.x, top.z - foe.z) - foe.r <= RULES.bossReach + 1);
    if (top && reaches && foe.auto > 0 && !foe.cast && !foe.dash && this.tick >= foe.autoAt) {
      foe.autoAt = this.tick + sec(3);
      this.emit({ k: 'boss', i: foe.id, n: '攻擊', m: 'auto', t: top.id });
      this.hitName = '攻擊';
      this.hurt(top, foe.auto * (this.roles.tank ? 1 : RULES.noTankDamage), foe);
      this.hitName = null;
    }
  }

  private foeDash(foe: Foe): void {
    const d = foe.dash!;
    const k = Math.min(1, (this.tick - d.t0) / Math.max(1, d.t1 - d.t0));
    foe.x = d.x0 + (d.x1 - d.x0) * k;
    foe.z = d.z0 + (d.z1 - d.z0) * k;
    if (k >= 1) foe.dash = null;
  }

  /** An enemy leaps or charges to (x, z) over `ticks` (its script decides; clients see it travel). */
  leapFoe(foe: Foe, x: number, z: number, ticks: number): void {
    foe.dash = { x0: foe.x, z0: foe.z, x1: x, z1: z, t0: this.tick, t1: this.tick + Math.max(1, ticks) };
    if (Math.hypot(x - foe.x, z - foe.z) > 0.1) foe.f = faceTowards(foe.x, foe.z, x, z);
  }

  /** The training dummy (M2): autos, a tank buster and a raid-wide on a loop (practice.ts). */
  private practiceStep(foe: Foe, top: Fighter | null): void {
    if (this.calm) return;
    const diff = this.hard ? 'hard' : 'normal';
    const scale = this.roles.tank ? 1 : RULES.noTankDamage;
    if (foe.cast) {
      if (this.tick < foe.cast.end) return;
      const c = foe.cast;
      foe.cast = null;
      foe.autoAt = this.tick + sec(PRACTICE.autoEvery);
      const move = PRACTICE.moves.find((m) => m.name === c.name)!;
      this.emit({ k: 'boss', i: foe.id, n: c.name, m: c.m === 'buster' ? 'buster' : 'raidwide', t: c.target ?? undefined });
      this.hitName = c.name;
      if (c.m === 'buster') {
        const victim = c.target ? this.players.get(c.target) : undefined;
        if (victim) this.hurt(victim, move.dmg[diff] * scale, foe);
      } else for (const q of this.living()) this.hurt(q, move.dmg[diff], foe);
      this.hitName = null;
      return;
    }
    for (const m of PRACTICE.moves) {
      const first = sec(m.first);
      if (this.fightTicks >= first && (this.fightTicks - first) % sec(m.every) === 0) {
        const n = sec(m.cast);
        foe.cast = { name: m.name, m: m.m, start: this.tick, end: this.tick + n, target: m.m === 'buster' ? (top?.id ?? null) : null };
        this.emit({ k: 'bcast', i: foe.id, n: m.name, m: m.m, t: foe.cast.target ?? undefined, d: n });
        return;
      }
    }
    if (top && this.tick >= foe.autoAt) {
      foe.autoAt = this.tick + sec(PRACTICE.autoEvery);
      this.emit({ k: 'boss', i: foe.id, n: '攻擊', m: 'auto', t: top.id });
      this.hitName = '攻擊';
      this.hurt(top, PRACTICE.auto[diff] * scale, foe);
      this.hitName = null;
    }
  }

  /** Top of an enemy's enmity list among the living; with nobody on it, the nearest player. */
  topOf(foe: Foe): Fighter | null {
    let best: Fighter | null = null;
    let bestV = -1;
    for (const [id, v] of foe.enmity) {
      const p = this.players.get(id);
      if (p && !p.dead && v > bestV) {
        best = p;
        bestV = v;
      }
    }
    if (best) return best;
    for (const p of this.players.values())
      if (!p.dead && (!best || Math.hypot(p.x - foe.x, p.z - foe.z) < Math.hypot(best.x - foe.x, best.z - foe.z))) best = p;
    return best;
  }

  // ================================================================ helpers

  maxHp(p: Fighter): number {
    let mul = 1 + this.echo * RULES.echoStep;
    for (const s of p.statuses) mul += STATUS[s.id].maxHp ?? 0;
    return Math.round(ROLE_HP[p.role] * mul);
  }

  private damageMul(p: Fighter): number {
    let mul = this.echoMul(p);
    for (const s of p.statuses) {
      const d = STATUS[s.id].dmg;
      if (d) mul *= 1 + d;
    }
    return mul;
  }

  private echoMul(p: Fighter): number {
    return p.statuses.some((s) => s.id === 'echo') ? 1 + this.echo * RULES.echoStep : 1;
  }

  /** How fast a player may walk now (疾走). */
  speed(p: Fighter): number {
    let mul = 1;
    for (const s of p.statuses) mul = Math.max(mul, STATUS[s.id].speed ?? 1);
    return RULES.moveSpeed * mul;
  }

  private statusSum(p: Fighter, key: 'lifesteal' | 'healMul' | 'shieldMul'): number {
    let v = 0;
    for (const s of p.statuses) v += STATUS[s.id][key] ?? 0;
    return v;
  }

  private body(t: Fighter | Foe): { x: number; z: number; r: number } {
    return 'enmity' in t ? t : { x: t.x, z: t.z, r: RULES.playerRadius };
  }

  living(): Fighter[] {
    return [...this.players.values()].filter((p) => !p.dead);
  }

  private near(p: Fighter, r: number): Fighter[] {
    return this.living().filter((q) => Math.hypot(q.x - p.x, q.z - p.z) <= r);
  }

  private nearestFoe(p: Fighter): Foe | null {
    let best: Foe | null = null;
    for (const f of this.foes) if (this.hittable(f) && (!best || reach(p.x, p.z, f) < reach(p.x, p.z, best))) best = f;
    return best;
  }

  emit(e: FightEvent): void {
    this.events.push(e);
  }

  // ================================================================ snapshot

  private telegraphs(): SnapTele[] | undefined {
    const b = this.brain;
    if (!b) return undefined;
    const list = b.visible();
    if (!list.length) return undefined;
    const pillars = this.enc.arena.pillars ?? [];
    return list.map((t) => {
      const s = t.shape;
      let shape: (string | number)[];
      switch (s.k) {
        case 'circle':
        case 'donut':
        case 'cone':
        case 'rect':
        case 'push':
        case 'half':
        case 'tiles':
        case 'tower':
          shape = shapeCode(s)!;
          break;
        case 'los':
          // the arena's pillars as a bit string, then any others standing (冰塊) as x, z, r
          shape = [
            's',
            r2(s.x),
            r2(s.z),
            pillars.map((p) => (s.pillars.includes(p) && !this.pillarsBroken[pillars.indexOf(p)] ? '1' : '0')).join(''),
            ...s.pillars.filter((p) => !pillars.includes(p)).flatMap((p) => [r2(p.x), r2(p.z), p.r]),
          ];
          break;
        case 'tether':
          shape = ['b', s.b, s.dist];
          break;
        case 'bomb':
          shape = ['B', s.r];
          break;
        case 'num':
          shape = ['n', s.n];
          break;
        case 'stop':
          shape = ['x'];
          break;
        case 'go':
          shape = ['v'];
          break;
        case 'path':
          shape = ['a', r2(s.x0), r2(s.z0), r2(s.x1), r2(s.z1)];
          break;
        case 'mark':
          shape = ['m'];
          break;
      }
      const o = t.aim ?? b.holder(t)?.id;
      return { i: t.id, c: t.color, s: shape, o, n: t.end - t.start, l: t.end - this.tick, x: t.text, z: t.zone ? 1 : undefined, v: t.look ? LOOK_CODE[t.look] : undefined };
    });
  }

  snapshot(): Snapshot {
    const t = this.tick;
    // on an enemy, what a player put there says who (their place in `p`), so each one can find their own DoTs
    const order = new Map([...this.players.keys()].map((id, k) => [id, k]));
    const st = (list: StatusInst[], bySource = false): SnapStatus[] | undefined =>
      list.length
        ? list.map((s): SnapStatus => {
            const row: SnapStatus = [STATUS_INDEX.get(s.id)!, s.until < 0 ? -1 : s.until - t, Math.round(s.v)];
            const from = bySource ? order.get(s.src) : undefined;
            if (from !== undefined) row.push(from);
            return row;
          })
        : undefined;
    const ev = this.events;
    this.events = [];
    return {
      // a standstill does not stop the snapshots' own count
      k: t + this.heldSteps,
      ph: this.phase === 'countdown' ? 0 : this.phase === 'fight' ? 1 : 2,
      cd: this.countdown,
      el: this.fightTicks,
      lb: Math.floor(this.lb * 10),
      p: [...this.players.values()].map((p) => ({
        i: p.id,
        x: r2(p.x),
        z: r2(p.z),
        f: r2(p.f),
        m: t - p.movedAt <= 4 ? 1 : 0,
        dc: p.connected ? 0 : 1,
        hp: Math.round(p.hp),
        mh: this.maxHp(p),
        sh: p.statuses.reduce((n, s) => n + (STATUS[s.id].shield ? s.v : 0), 0),
        d: p.dead ? 1 : 0,
        c: p.cast ? [p.cast.slot, p.cast.end - t, p.cast.end - p.cast.start] : undefined,
        st: st(p.statuses),
        fm: p.dash ? 1 : undefined,
        j: t - p.jumpAt < RULES.jump ? t - p.jumpAt : undefined,
        g: [Math.max(0, p.gcdAt + p.gcdLen - t), p.gcdLen],
        cd: p.ready.map((r) => Math.max(0, r - t)),
        cb: t > p.comboUntil ? 0 : p.combo,
      })),
      e: this.foes.map((f) => ({
        i: f.id,
        kd: f.kind,
        x: r2(f.x),
        z: r2(f.z),
        f: r2(f.f),
        hp: Math.round(f.hp),
        mh: f.maxHp,
        t: f.target,
        c: f.cast ? [f.cast.name, f.cast.end - t, f.cast.end - f.cast.start] : undefined,
        st: st(f.statuses, true),
        ag: [...f.enmity.entries()]
          .filter(([id]) => this.players.get(id)?.dead === false)
          .sort((a, b) => b[1] - a[1])
          .map(([id]) => id),
        u: f.untargetable ? 1 : undefined,
        g: f.gone || f.hp <= 0 ? 1 : undefined,
      })),
      zn: this.zones.length
        ? this.zones.map((z) => ({ s: STATUS_INDEX.get(z.s)!, o: z.owner, x: r2(z.x), z: r2(z.z), r: z.r, l: z.until - t }))
        : undefined,
      tg: this.telegraphs(),
      pb: this.pillarsBroken.some((x) => x) ? this.pillarsBroken.flatMap((x, k) => (x ? [k] : [])) : undefined,
      sg: this.brain?.staged ? this.brain.stageClock() : undefined,
      ev: ev.length ? ev : undefined,
    };
  }
}
