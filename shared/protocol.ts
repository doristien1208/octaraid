import type { FoeKind } from './bosses/foes';
import type { TeleColor } from './sim/mech';
import type { EncounterId } from './encounters';
import type { JobId, Role } from './jobs';
import type { Tally } from './vote';

/** waiting: picking jobs and voting; tally: the vote result is on screen; then the fight and its results. */
export type RoomPhase = 'waiting' | 'tally' | 'playing' | 'results';

export interface RoomMember {
  id: string;
  name: string;
  job: JobId;
  /** index into VOTE_OPTIONS, null = has not voted */
  vote: number | null;
  ready: boolean;
  host: boolean;
  connected: boolean;
  ping: number;
}

export interface RoomView {
  /** the invite code */
  code: string;
  phase: RoomPhase;
  members: RoomMember[];
}

export interface GamePlayerInfo {
  id: string;
  name: string;
  job: JobId;
}

export interface GameStartInfo {
  enc: EncounterId;
  hard: boolean;
  seed: number;
  /** boss HP against the 4-player baseline, locked at departure */
  hpScale: number;
  /** 超越之力 stacks (Normal only: +10% each, from wipes on this duty in this room) */
  echo: number;
  players: GamePlayerInfo[];
  /** the enemies at the start: id, kind, name and the radius of their target ring (more can appear) */
  foes: { id: string; kind: FoeKind; name: string; r: number }[];
}

/**
 * Statuses in a snapshot: [index into STATUS_IDS, ticks left (−1 while it comes from a zone), value] and, on
 * an enemy, the place in `p` of the player who put it there.
 */
export type SnapStatus = [number, number, number, number?];

/** Player state in a snapshot. Short keys keep the 30 Hz stream small. */
export interface SnapPlayer {
  i: string; // id
  x: number;
  z: number;
  f: number; // facing: direction (sin f, cos f)
  m: 0 | 1; // moving
  dc: 0 | 1; // disconnected
  hp: number;
  mh: number; // max HP
  sh: number; // shields left
  d: 0 | 1; // down (dead)
  /** casting: [slot (5 = LB), ticks left, total ticks] */
  c?: [number, number, number];
  st?: SnapStatus[];
  /** in a dash or jump: the server moves this character, the client follows */
  fm?: 1;
  /** jumping (Space): ticks since the jump began */
  j?: number;
  /** GCD [ticks left, total ticks] */
  g: [number, number];
  /** cooldown ticks left per skill */
  cd: number[];
  /** the next step of the basic combo (0–2) */
  cb: number;
}

export interface SnapFoe {
  i: string;
  kd: FoeKind;
  x: number;
  z: number;
  f: number;
  hp: number;
  mh: number;
  /** who it is attacking: the top of its enmity list */
  t: string | null;
  /** casting: [move name, ticks left, total ticks] */
  c?: [string, number, number];
  st?: SnapStatus[];
  /** living players by enmity, highest first */
  ag: string[];
  /** cannot be targeted (a boss between phases) */
  u?: 1;
  /** dead or gone: shown going away for a moment */
  g?: 1;
}

/**
 * A boss attack's ground telegraph (or a marker over a head) while it is coming. Shapes:
 * ['c', x, z, r] circle, ['d', x, z, r0, r1] donut, ['f', x, z, facing, r, degrees] fan,
 * ['l', x, z, facing, length, width] strip, ['m'] marker only, ['k', x, z, distance] knockback,
 * ['h', x, z, facing] half of the arena, ['g', n, cells] live floor tiles ('1' row by row from the north-west),
 * ['s', x, z, pillars] line of sight from (x, z): pillars '1101' standing ones hide, ['T', x, z, r, need] tower,
 * ['b', other, distance] tether from `o` to `other`, ['B', r] timed bomb on `o`, ['n', k] number k over `o`,
 * ['x'] freeze check for everyone.
 * A circle with `o` sits on that player; a fan or strip with `o` turns from (x, z) to point at them.
 * Colours: o orange ground damage, y yellow stack or tower, p purple spread or pool, r red buster or death,
 * w white knockback, b blue tether, c cyan freeze, s green safe spot, e fire, i ice.
 */
export interface SnapTele {
  i: number;
  c: TeleColor;
  s: (string | number)[];
  /** sits on this player (spreads, stacks, buster markers), or what a fan or strip points at */
  o?: string;
  n: number; // ticks shown in all
  l: number; // ticks left
  /** e.g. how many people a stack wants */
  x?: string;
  /** a pool on the floor: it hurts all the while, not only when it runs out */
  z?: 1;
  /** what a circle is, for how it is drawn: L something lands there, F something falls on it, B a burst round the boss, P a pool forms */
  v?: 'L' | 'F' | 'B' | 'P';
}

/** A circle on the ground from a skill (星界領域, 魔力湧泉). */
export interface SnapZone {
  s: number; // index into STATUS_IDS
  o: string; // owner
  x: number;
  z: number;
  r: number;
  l: number; // ticks left
}

/** Something that happened this tick, for animations, numbers and sounds. */
export type FightEvent =
  /** a skill went off (an instant one, or a cast that finished); st: the combo step */
  | { k: 'use'; i: string; s: number; t?: string; st?: number }
  /** a cast started */
  | { k: 'cast'; i: string; s: number; t?: string; n: number }
  /** a cast was cut short by moving */
  | { k: 'intr'; i: string }
  /** damage: s = source (null: the boss or the fight), a = HP lost, ab = absorbed by shields, iv = invulnerable, c = critical,
   * sk = the skill slot it came from, pos = 1 positional hit / 0 missed */
  /** c: critical hit, dh: direct hit; n: the enemy move that did it (for the combat log) */
  | { k: 'dmg'; s: string | null; t: string; a: number; ab?: number; iv?: 1; c?: 1; dh?: 1; sk?: number; pos?: 0 | 1; dot?: 1; n?: string }
  | { k: 'heal'; s: string | null; t: string; a: number; c?: 1; hot?: 1; sk?: number }
  /** a summoned creature of player i (星龍) attacked t; f: its last, big attack */
  | { k: 'pet'; i: string; t: string; f?: 1 }
  /** a player went down: n what did it (the move's name), o how much more than their HP it was (none: no damage, they were simply put down), f: off the cliff */
  | { k: 'die'; i: string; n?: string; o?: number; f?: 1 }
  | { k: 'raise'; i: string; by: string | null }
  /** a Limit Break went off */
  | { k: 'lb'; i: string; r: Role }
  /**
   * an enemy move went off: auto attack, tank buster, raid-wide, a leap, a prison, adds, an add getting up,
   * a bomb, a charge, which twin goes first (glow), the colours flipping, the twins resonating or merging
   */
  | {
      k: 'boss';
      i: string;
      n: string;
      m: 'auto' | 'buster' | 'raidwide' | 'jump' | 'prison' | 'adds' | 'revive' | 'bomb' | 'charge' | 'glow' | 'swap' | 'resonance' | 'fuse' | 'key';
      t?: string;
    }
  /** a boss started casting a named move that takes d ticks */
  | { k: 'bcast'; i: string; n: string; m: 'buster' | 'raidwide' | 'mech' | 'enrage'; t?: string; d: number }
  /** a new phase (u: the boss cannot be hit during it) */
  | { k: 'phase'; i: string; n: string; u?: 1 }
  /** a mechanic went wrong for this player (the penalty follows) */
  | { k: 'fail'; i: string; n: string }
  /** a mechanic went off without a mistake: +5% Limit Break */
  | { k: 'clean'; n: string }
  /** knocked back (the server moves them) */
  | { k: 'kb'; i: string }
  /** knocked off the cliff */
  | { k: 'fell'; i: string }
  /** a new enemy appeared */
  | { k: 'spawn'; i: string }
  /**
   * a boss attack went off (v0.9, for the effects): i the telegraph it was (shown or not), s its area as in
   * SnapTele.s with where it really was, c its colour, f the enemy it came from, v as SnapTele.v;
   * ok: 1 a tower, stack, spread, rift or cage was done right, 0 it was not
   */
  | { k: 'strike'; i: number; s: (string | number)[]; c: TeleColor; f?: string; v?: 'L' | 'F' | 'B' | 'P'; ok?: 0 | 1 };

export interface Snapshot {
  k: number; // tick
  ph: 0 | 1 | 2; // countdown, fight, over
  cd: number; // countdown ticks left
  el: number; // fight ticks since the countdown ended
  lb: number; // Limit Break gauge, 0–1000 (tenths of a percent)
  p: SnapPlayer[];
  e: SnapFoe[];
  zn?: SnapZone[];
  tg?: SnapTele[];
  /** the arena's pillars that have shattered */
  pb?: number[];
  /**
   * the ultimate: [stage, ticks into it, its enrage in seconds (0: an intermission)]; while the stage's
   * bosses are still arriving (v0.9.2) a fourth: [ticks left of the entrance, its length in ticks], and a 1
   * after them when the entrance is a cutscene: the fight stands still, only `k` goes on
   */
  sg?: [number, number, number] | [number, number, number, [number, number] | [number, number, 1]];
  ev?: FightEvent[];
}

/** test: the host ended a test fight (before bosses exist) */
export type EndReason = 'test' | 'clear' | 'wipe' | 'enrage';
export const END_NAMES: Readonly<Record<EndReason, string>> = { test: '測試結束', clear: '通關', wipe: '滅團', enrage: '狂暴' };

export interface PlayerStats {
  id: string;
  /** damage dealt, healing done (without overheal), damage taken */
  dmg: number;
  heal: number;
  taken: number;
  deaths: number;
  /** mechanics gone wrong */
  mistakes: number;
}

/** One time a player went down (v0.9.2): when, what did it and by how much it overshot their HP. */
export interface DeathNote {
  /** who */
  i: string;
  /** seconds into the fight */
  t: number;
  /** the name of the move (or of the status that burnt them down) */
  n: string;
  /** overkill: the damage beyond the HP they had left; undefined when it was not damage (put down outright) */
  o?: number;
  /** knocked off the cliff */
  f?: 1;
}

export interface GameResult {
  reason: EndReason;
  /** seconds of fighting */
  time: number;
  /** boss HP left, 0–1 (the ultimate: of the stage it ended in) */
  bossHp: number;
  /** the ultimate: the stage it ended in */
  stage?: number;
  stats: PlayerStats[];
  /** every time someone went down, in order (left out when nobody did) */
  deaths?: DeathNote[];
}

/** Why a skill did not go off. */
export type DenyReason = 'phase' | 'dead' | 'busy' | 'casting' | 'cd' | 'gcd' | 'target' | 'range' | 'lb' | 'zone';
export const DENY_TEXT: Readonly<Record<DenyReason, string>> = {
  phase: '戰鬥還沒開始',
  dead: '倒地中無法行動',
  busy: '動作中',
  casting: '正在詠唱',
  cd: '技能冷卻中',
  gcd: '還在 GCD 中',
  target: '沒有可用的目標',
  range: '距離太遠',
  lb: '極限技量表未滿',
  zone: '魔力湧泉不在場上',
};

export type C2S =
  | { t: 'hello'; name: string; token?: string }
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string }
  | { t: 'leave' }
  | { t: 'job'; job: JobId }
  | { t: 'vote'; opt: number | null }
  | { t: 'ready'; ready: boolean }
  | { t: 'start' }
  | { t: 'chat'; text: string }
  /** where my character is; the client moves itself and the server checks it */
  | { t: 'mv'; x: number; z: number; f: number }
  /** a skill (0–9), the Limit Break (10) or 疾走 (11); tg: the chosen target; dx, dz: the direction I am moving */
  | { t: 'use'; s: number; tg?: string | null; dx?: number; dz?: number }
  /** a jump (Space): only a motion, but it cuts a cast like moving does */
  | { t: 'jump' }
  | { t: 'endtest' }
  /** the host, on the results: the same duty again with the same party, or back to the waiting room */
  | { t: 'again' }
  | { t: 'back' }
  | { t: 'ping'; c: number; r?: number };

export type S2C =
  | { t: 'welcome'; id: string; token: string; name: string }
  /** not in a room (any more): show the entry screen */
  | { t: 'entry' }
  | { t: 'room'; room: RoomView }
  | { t: 'chat'; from: string | null; name: string; text: string }
  | { t: 'tally'; result: Tally }
  | { t: 'start'; game: GameStartInfo }
  | { t: 'snap'; s: Snapshot }
  /** the server put my character somewhere else (a step it did not accept) */
  | { t: 'pos'; x: number; z: number }
  /** my skill did not go off */
  | { t: 'deny'; s: number; why: DenyReason }
  | { t: 'end'; result: GameResult }
  | { t: 'pong'; c: number }
  | { t: 'error'; code: string; msg: string }
  /** something everyone should know, e.g. the server is about to restart */
  | { t: 'notice'; text: string };
