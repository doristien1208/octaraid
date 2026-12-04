import type { FoeKind } from '../../shared/bosses/foes';
import type { Direction } from './foebase';

/**
 * The entrances of the ultimate's three bosses (v0.9.2), each its own: 熾核 and 凍核 crash down like two
 * meteors, 時律機神 is put together again out of its own pieces as time runs backwards, and its 終式 is a
 * cutscene: the boss of P3 turns to light, rises, shrinks to a point, and the new form bursts out of it and
 * comes down while the camera goes round it.
 *
 * This file is the script: what each boss is doing at every moment of its entrance and, for the cutscene,
 * where the camera is. Nothing here draws; view.ts holds the models to it (FoeView.direct()) and showfx.ts
 * times its particles to the same beats, so the three never drift apart.
 */
export type Entrance = 'meteors' | 'rewind' | 'ascent';

/** Whose part in an entrance: the boss of the stage before, the new stage's boss, its second boss. */
export type Part = 'old' | 'lead' | 'twin';

/** The entrance of the stage whose first boss is of this kind (null: it has none of its own). */
export function entranceOf(kind: FoeKind): Entrance | null {
  return kind === 'ember' ? 'meteors' : kind === 'prime' ? 'rewind' : kind === 'perfect' ? 'ascent' : null;
}

/** How an entrance holds a boss at one moment. */
export interface Held extends Direction {
  /** it is drawn at all */
  shown: boolean;
  /** metres out from its place, away from the middle of the arena (the meteors come in at a slant) */
  slide?: number;
  /** the old boss: how far it has drifted from where it fell (0) to where the new one arrives (1) */
  along?: number;
}

/**
 * 熾核 and 凍核: when each hits the floor (shares of the entrance), how long it falls (s), from how high and how
 * far out (m), how long it takes to stand up again (s); and `leap`: how long the 凍核 that stood through the
 * intermission takes to crouch and leap back into the sky it then falls out of (s).
 */
export const METEORS = { lead: 0.3, twin: 0.44, fall: 0.42, high: 40, out: 15, settle: 0.6, leap: 0.45 } as const;
/** 時律機神: its pieces are flung out by `burst`, hang until `hang`, and are back together at `snap` (shares of the entrance). */
export const REWIND = { burst: 0.1, hang: 0.27, snap: 0.8 } as const;
/**
 * 終式, as shares of the cutscene: the old boss is struck still until `still`, has risen and turned to light by
 * `risen`, has shrunk to a point by `gone`; the new form has burst out of it by `formed`, touches down at
 * `landed` (its name comes up), and from `back` the camera returns and the HUD comes back.
 */
export const ASCENT = { still: 0.12, risen: 0.46, gone: 0.55, formed: 0.6, landed: 0.82, back: 0.9 } as const;
/** How high the old boss rises, how high the new one appears, metres. */
export const ASCENT_HIGH = { old: 7.5, lead: 9.5 } as const;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (v: number): number => {
  const k = clamp01(v);
  return k * k * (3 - 2 * k);
};
/** 0 → 1 over [a, b], eased */
const ramp = (t: number, a: number, b: number): number => smooth((t - a) / Math.max(1e-6, b - a));
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
/** 0 → 1 with a small overshoot at the end */
const pop = (v: number): number => {
  const u = clamp01(v) - 1;
  return 1 + 2.7 * u * u * u + 1.7 * u * u;
};

const HIDDEN: Held = { shown: false };

/**
 * How the entrance `kind` holds `who` when `t` seconds of its `secs` have passed. null: the boss is itself
 * again (its ring and name are back).
 */
export function holdOf(kind: Entrance, who: Part, t: number, secs: number): Held | null {
  const u = t / Math.max(0.1, secs);
  if (kind === 'meteors') {
    if (who === 'old') {
      // 凍核 stood here through the intermission: it crouches and leaps back into the sky it will fall out of
      const k = t / METEORS.leap;
      if (k >= 1) return HIDDEN;
      if (k < 0.35) return { shown: true, lift: 0, size: 1 - 0.18 * smooth(k / 0.35) };
      const j = (k - 0.35) / 0.65;
      return { shown: true, lift: METEORS.high * j * j, size: 0.82 + 0.18 * Math.min(1, j * 5) };
    }
    const land = (who === 'lead' ? METEORS.lead : METEORS.twin) * secs;
    if (t < land - METEORS.fall) return HIDDEN;
    if (t < land) {
      // it falls faster and faster along a straight slanted line
      const k = (t - (land - METEORS.fall)) / METEORS.fall;
      const left = 1 - k * k;
      return { shown: true, lift: METEORS.high * left, slide: METEORS.out * left };
    }
    const v = (t - land) / METEORS.settle;
    if (v >= 1) return null;
    // it sinks into its knees and comes up again
    return { shown: true, lift: 0, size: 1 - 0.14 * Math.sin(Math.PI * Math.min(1, v * 1.6)) * (1 - v) };
  }
  if (kind === 'rewind') {
    if (who !== 'lead') return HIDDEN;
    if (u >= 1) return null;
    if (u < REWIND.burst) {
      // the image that stood in stopped time flies apart
      const k = u / REWIND.burst;
      return { shown: true, apart: 1 - (1 - k) ** 3, ghost: 1, tempo: 0 };
    }
    if (u < REWIND.hang) return { shown: true, apart: 1, ghost: 1, tempo: 0 };
    if (u < REWIND.snap) {
      // and time runs backwards: slowly at first, then all at once
      const k = (u - REWIND.hang) / (REWIND.snap - REWIND.hang);
      return { shown: true, apart: 1 - k ** 3, ghost: 1 - 0.55 * k, tempo: -(2 + 12 * k), open: 0.7 * k };
    }
    const k = (u - REWIND.snap) / (1 - REWIND.snap);
    return { shown: true, apart: 0, ghost: 0.45 * (1 - ramp(k, 0, 0.35)), tempo: mix(-6, 1, ramp(k, 0, 0.5)), open: 0.7 * (1 - ramp(k, 0.15, 1)) };
  }
  // ascent
  if (who === 'twin') return null;
  const A = ASCENT;
  if (who === 'old') {
    if (u >= A.gone) return HIDDEN;
    if (u < A.still) {
      // struck still: its clocks run down, light breaks through the plate here and there
      const k = u / A.still;
      return { shown: true, lift: 0, along: 0, tempo: 1 - smooth(k), light: 0.22 * k + 0.07 * k * Math.sin(t * 43), open: 0.12 * smooth(k) };
    }
    if (u < A.risen) {
      // it rises, opens its arms, and turns to light while its clocks run backwards
      const k = (u - A.still) / (A.risen - A.still);
      const e = smooth(k);
      return { shown: true, lift: ASCENT_HIGH.old * e, along: e, tempo: -10 * k * k, light: mix(0.22, 1, k ** 1.4), open: mix(0.12, 1, smooth(k * 1.3)) };
    }
    // and falls in on itself, to a point
    const k = (u - A.risen) / (A.gone - A.risen);
    return { shown: true, lift: ASCENT_HIGH.old + (ASCENT_HIGH.lead - ASCENT_HIGH.old) * k, along: 1, tempo: -10 - 14 * k, light: 1, open: 1 - 0.5 * k, size: Math.max(0.02, 1 - 0.98 * k * k) };
  }
  if (u < A.gone) return HIDDEN;
  if (u >= 1) return null;
  if (u < A.formed) {
    // the new form bursts out of the point, all light
    const k = (u - A.gone) / (A.formed - A.gone);
    return { shown: true, lift: ASCENT_HIGH.lead, size: Math.max(0.02, pop(k)), light: 1, open: 1, tempo: -6 };
  }
  if (u < A.landed) {
    // it comes down, cooling into its own colours, its clocks turning forwards again
    const k = (u - A.formed) / (A.landed - A.formed);
    return { shown: true, lift: ASCENT_HIGH.lead * (1 - smooth(k)), light: 1 - ramp(k, 0.12, 0.8), open: mix(1, 0.5, smooth(k)), tempo: mix(-6, 1, ramp(k, 0.1, 0.9)) };
  }
  // it stands there
  return { shown: true, lift: 0, light: 0, open: 0.5 * (1 - ramp(u, A.landed, A.landed + 0.07)), tempo: 1 };
}

/** The entrance is a cutscene (the fight stands still, the HUD goes, the camera is scripted). */
export const isCutscene = (kind: Entrance): boolean => kind === 'ascent';

/**
 * Where the cutscene's camera is: it circles the boss at `dist` m and `eye` m off the floor, looking at a
 * point `look` m up. Its angle round the boss starts where the player's own camera was and swings `turn`
 * rad to one side; `front` (0 … 1) then takes it the rest of the way round to the front of the new form, so
 * that every player sees it land face on, wherever they stood; `w`: how much of the picture is the
 * cutscene's (0: the player's own camera, at both ends).
 */
export interface Shot {
  turn: number;
  front: number;
  dist: number;
  eye: number;
  look: number;
  w: number;
}

/**
 * [share of the cutscene, turn, dist, eye]: low and close as it rises, in on the point, back for the burst,
 * under it as it lands, and up and away at the end: the player's own camera is high over their character,
 * and gliding back to it from up there goes over the boss, not through it, wherever the player stands.
 */
const KEYS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 15, 3.2],
  [ASCENT.still, 0.2, 13, 2.2],
  [ASCENT.risen, 1.25, 14.5, 2.4],
  [ASCENT.gone - 0.01, 1.45, 10.5, 3.6],
  [ASCENT.gone + 0.03, 1.4, 18, 1.9],
  [ASCENT.formed + 0.08, 0.6, 17, 1.5],
  [ASCENT.landed, 0.32, 15.5, 1.3],
  [ASCENT.back, 0.3, 14.5, 1.8],
  [1, 0.3, 17, 11],
];

/** A smooth curve through column `c` of KEYS at share `u` (a Catmull-Rom spline over uneven keys). */
function curve(u: number, c: 1 | 2 | 3): number {
  const n = KEYS.length;
  let i = 0;
  while (i < n - 2 && u > KEYS[i + 1]![0]) i++;
  const [k0, k1] = [KEYS[i]!, KEYS[i + 1]!];
  const before = KEYS[Math.max(0, i - 1)]!;
  const after = KEYS[Math.min(n - 1, i + 2)]!;
  const span = k1[0] - k0[0];
  const m0 = ((k1[c] - before[c]) / Math.max(1e-6, k1[0] - before[0])) * span;
  const m1 = ((after[c] - k0[c]) / Math.max(1e-6, after[0] - k0[0])) * span;
  const s = clamp01((u - k0[0]) / Math.max(1e-6, span));
  const [s2, s3] = [s * s, s * s * s];
  return (2 * s3 - 3 * s2 + 1) * k0[c] + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * k1[c] + (s3 - s2) * m1;
}

export function shotOf(t: number, secs: number): Shot {
  const u = clamp01(t / Math.max(0.1, secs));
  // it follows whichever of the two is there to see, up and down
  const body = holdOf('ascent', u < ASCENT.gone ? 'old' : 'lead', t, secs);
  const lift = body?.shown ? (body.lift ?? 0) : 0;
  return {
    turn: curve(u, 1),
    // round to its front while it bursts out and comes down
    front: ramp(u, ASCENT.gone - 0.04, ASCENT.formed + 0.16),
    dist: curve(u, 2),
    eye: Math.max(0.8, curve(u, 3)),
    look: 4.6 + lift * 0.86,
    w: ramp(u, 0, 0.11) * (1 - ramp(u, ASCENT.back, 0.995)),
  };
}

/** The cutscene's black bars are in (and the HUD is out) at this moment. */
export const barsAt = (t: number, secs: number): boolean => t >= 0 && t < secs * (ASCENT.back + 0.02);

/** How dark the arena is during the cutscene, 0 … 1: it darkens as the boss turns to light and clears as the new form comes down. */
export function gloomAt(t: number, secs: number): number {
  const u = t / Math.max(0.1, secs);
  if (u <= 0 || u >= 1) return 0;
  return ramp(u, 0.02, ASCENT.still + 0.08) * (1 - ramp(u, ASCENT.formed + 0.04, ASCENT.landed + 0.04));
}
