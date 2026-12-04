import type { DeathNote } from '../shared/protocol';
import { h } from './dom';

/** What a combat log line is about, for its colour. */
export type LogKind = 'taken' | 'dealt' | 'heal' | 'cast' | 'death' | 'fail' | 'info';

/** One line of the 戰鬥紀錄 channel: k its kind, t its text, m it happened to me (stands out). */
export interface LogLine {
  k: LogKind;
  t: string;
  m?: 1;
}

/** The combat log of one fight, kept for looking back at it from the waiting room. */
export interface FightLog {
  /** which fight and how it ended, e.g. 崩岩巨像 Hard：滅團 4:12 */
  title: string;
  lines: LogLine[];
}

const KEY = 'octaraid.lastlog';
let last: FightLog | null = null;
let seq = 0;

/** Keeps the log of the fight that just ended (in this tab: a reload of the page still has it). */
export function saveLastLog(log: FightLog): void {
  last = log;
  seq++;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* no storage: it is kept until the page goes */
  }
}

/** The log of the last fight in this tab, or null. */
export function lastLog(): FightLog | null {
  if (last) return last;
  try {
    const raw = sessionStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === 'object' && Array.isArray((v as FightLog).lines)) last = v as FightLog;
  } catch {
    /* nothing kept */
  }
  return last;
}

/** Goes up with every fight saved: whoever shows the log can tell a new one from the one already seen. */
export function lastLogSeq(): number {
  return seq;
}

/** Log lines as elements for a log box (`.log-view`, or the HUD's). */
export function logLines(lines: readonly LogLine[]): HTMLElement[] {
  return lines.map((l) => h('div', { class: `cl ${l.k}${l.m ? ' mine' : ''}` }, l.t));
}

/** How a player went down, after the move's name: the overkill, a fall, or put down outright. */
export function deathHow(d: Pick<DeathNote, 'o' | 'f'>): string {
  if (d.f) return '墜落';
  if (d.o === undefined || d.o >= 90_000) return '即死';
  return `超殺 ${d.o.toLocaleString()}`;
}
