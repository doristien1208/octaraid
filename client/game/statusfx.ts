import * as THREE from 'three';
import { FOES } from '../../shared/bosses/foes';
import { TICK_RATE } from '../../shared/constants';
import type { Arena } from '../../shared/encounters';
import type { SnapStatus, Snapshot } from '../../shared/protocol';
import { clampToArena } from '../../shared/sim/arena';
import { CONTACT, beaconMove } from '../../shared/sim/boss';
import { STATUS, STATUS_IDS, type StatusId } from '../../shared/status';
import { spriteGeometry, spriteMaterial, spriteRect, type Sprite } from './atlas';
import type { Puff } from './particles';
import type { Vfx } from './vfx';

/** Where a player or an enemy is drawn this frame. */
export interface Place {
  x: number;
  z: number;
  f?: number;
  /** height off the ground (a jump) */
  y?: number;
}

type Where = (id: string) => Place | null;

// ---------------------------------------------------------------- colours and sizes

const ALPHA = 0x4b9dff;
const BETA = 0xff9a3c;
const GOOD = 0x5dff96;
const BAD = 0xff3030;
const WATER = 0x4aa8ff;
const BOLT = 0xffe54a;
const PLASMA = 0xb86bff;
const HEAVY = 0x8a55e0;
const FIRE = 0xff5a28;
const ICE = 0x3cc8ff;
const EMBER = 0xff8a2a;
const RIFT = 0x4ff0ff;
const GOLD = 0xffd75a;
const PULL = 0xffe9a8;
const PUSH = 0xa45cff;
const SHIELD = 0xbff4ff;
const WHITE = 0xffffff;

/**
 * The light of a ward by what it does (takes damage off: pale; cannot fall: crimson; cannot be hurt: gold)
 * and of a shield's bubble: its body and its rim on an ordinary floor, then both, deeper, on a pale one
 * (where a shell is all paint; elsewhere half paint, half light: see SHELL_FRAG).
 */
const WARD_LIGHT: readonly (readonly [number, number, number, number])[] = [
  [0x78aeff, 0xcfe4ff, 0x4a90e0, 0x1c5cb4],
  [0xff2f4a, 0xffa0aa, 0xd0102a, 0x86001a],
  [0xffc94a, 0xfff4c0, 0xc88a00, 0x8a5c00],
];
const BUBBLE_LIGHT: readonly [number, number, number, number] = [0x45c4ff, 0xd4f7ff, 0x1a94d4, 0x0a5c9c];

/** how high over the feet the pictures float: over the name plate, level with a telegraph's own marker, m */
const HEAD = 2.85;
/** rings lie this far over the floor: over the telegraphs, under the particles */
const FLOOR = 0.09;
/** the row over a head: how far apart, and how far from the middle while a telegraph's marker has it */
const GAP = 0.8;
const ASIDE = 0.8;
/**
 * The name plates (avatar.ts) are page elements drawn over the picture: they hang at 2.1 m (2.3 for one job)
 * and are about this many pixels tall from their middle. Seen from above, a picture over the head would lie
 * right under its plate, so the row is moved up the screen until it clears it (Kit.raise).
 */
const PLATE = 2.3;
const PLATE_PX = 12;
/** 最終判決's ring: wider than the mark's (which shows how near passes it on) */
const DECREE = CONTACT + 0.32;
/** 終焉之言 moves everyone this far, m */
const BEACON_DIST = 10;
/** 電漿護盾 stands this far out from the boss's ring, m */
const SHIELD_OUT = 0.8;

/** how big a sprite must be drawn for its ring to have a radius of 1: the atlas's, then the status sheet's */
const RING = 2.67;
const HALO = 3.68;
const WAVE = 2.48;
const RUNE = 2.37;
const TURN = 2.56;
const DASH = 2.46;
const SWIRL = 2.37;

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const hsl = { h: 0, s: 0, l: 0 };
const tint = new THREE.Color();
/** A colour of light as paint for a pale floor: deep and strong, the way vfx.ts turns its particles (whites become ice blue). */
function deep(color: number): number {
  tint.setHex(color).getHSL(hsl);
  if (hsl.s < 0.2) return 0x3f9fe8;
  return tint.setHSL(hsl.h, Math.max(hsl.s, 0.85), Math.min(hsl.l, 0.46)).getHex();
}

/** 0 → 1 with a little overshoot: how something appears. */
function popIn(age: number, time = 0.22): number {
  const u = age / time - 1;
  return u >= 0 ? 1 : Math.max(0.001, 1 + 2.7 * u * u * u + 1.7 * u * u);
}

// ---------------------------------------------------------------- the status sheet

/**
 * What the effect atlas has no sprite for, drawn once on a canvas of its own: the rings that say what they
 * are by their shape (white, tinted by what draws them) in cells of 256 px, and the pictures that float over
 * heads (in their own colours) in cells of 128 px. Everything is drawn in 128 px units about the cell's
 * middle and keeps inside a radius of 58.
 */
const CELLS = {
  turn: [0, 0, 256], // 判決印's ring: three thick arcs on a thin circle, so it is seen to turn
  dash: [256, 0, 256], // 最終判決's ring: hollow dashes
  swirl: [0, 256, 256], // 時隙: three arms winding in
  clamp: [256, 256, 256], // 窒息's hoop: teeth pointing in
  sealA: [512, 0, 128], // 判決印 α and β: a seal with its letter
  sealB: [640, 0, 128],
  needA: [768, 0, 128], // 最終判決 α and β: an empty, dashed place for that seal (white: tinted)
  needB: [896, 0, 128],
  tick: [512, 128, 128],
  weight: [640, 128, 128],
  water: [768, 128, 128],
  bolt: [896, 128, 128],
  sphere: [512, 256, 128],
  broken: [640, 256, 128],
} as const satisfies Record<string, readonly [number, number, number]>;
type Cell = keyof typeof CELLS;

const SHEET_W = 1024;
const SHEET_H = 512;
const LETTERS = '"Segoe UI", "Helvetica Neue", "Noto Sans", Arial, sans-serif';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];
const W = 'rgba(255,255,255,';
/** shadows are not scaled with the drawing: the cell's scale, for the glow of its strokes */
let unit = 1;

function arc(c: Ctx, r: number, w: number, style: string, glow = 0, from = 0, to = TAU, x = 0, y = 0): void {
  c.beginPath();
  c.arc(x, y, r, from, to);
  c.lineWidth = w;
  c.strokeStyle = style;
  c.shadowColor = style;
  c.shadowBlur = glow * unit;
  c.stroke();
  c.shadowBlur = 0;
}

function disc(c: Ctx, r: number, fill: string | CanvasGradient, x = 0, y = 0): void {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fillStyle = fill;
  c.fill();
}

function trace(c: Ctx, pts: readonly Pt[], close = false): void {
  c.beginPath();
  pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
}

function line(c: Ctx, pts: readonly Pt[], w: number, style: string, close = false): void {
  trace(c, pts, close);
  c.lineWidth = w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = style;
  c.stroke();
}

function shade(c: Ctx, r: number, stops: readonly [number, string][], x = 0, y = 0): CanvasGradient {
  const g = c.createRadialGradient(x, y, 1, 0, 0, r);
  for (const [at, color] of stops) g.addColorStop(at, color);
  return g;
}

/** A letter with a dark edge, its ink centred on the cell whatever the font. */
function letter(c: Ctx, text: string, px: number, fill: string, edge: string, edgeW: number): void {
  c.font = `700 ${px}px ${LETTERS}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const m = c.measureText(text);
  const x = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
  const y = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  c.lineJoin = 'round';
  c.lineWidth = edgeW;
  c.strokeStyle = edge;
  c.strokeText(text, x, y);
  c.fillStyle = fill;
  c.fillText(text, x, y);
}

function seal(c: Ctx, text: string, light: string, main: string, deep: string): void {
  disc(c, 54, 'rgba(8,10,28,0.88)');
  disc(c, 49, shade(c, 50, [[0, light], [0.5, main], [1, deep]], -15, -17));
  arc(c, 48.5, 3.2, `${W}0.95)`);
  letter(c, text, 72, '#ffffff', 'rgba(6,10,40,0.8)', 5);
}

function need(c: Ctx, text: string): void {
  disc(c, 53, 'rgba(6,6,18,0.6)');
  c.setLineDash([13.3, 8.9]); // 14 dashes round a radius of 49.5
  arc(c, 49.5, 5.5, `${W}1)`);
  c.setLineDash([]);
  letter(c, text, 64, '#ffffff', 'rgba(4,4,14,0.9)', 5);
}

/** An orb: a dark rim, a ball lit from the upper left, a light edge. */
function ball(c: Ctx, r: number, rim: string, stops: readonly [number, string][], edge: string): void {
  disc(c, r + 3.5, rim);
  disc(c, r, shade(c, r, stops, -r * 0.32, -r * 0.36));
  arc(c, r - 0.8, 2.6, edge);
}

const DRAW: Record<Cell, (c: Ctx) => void> = {
  turn: (c) => {
    arc(c, 50, 3, `${W}0.9)`, 3);
    arc(c, 42.5, 1.3, `${W}0.45)`);
    c.lineCap = 'round';
    for (let k = 0; k < 3; k++) arc(c, 50, 8.5, `${W}1)`, 4, (k * TAU) / 3, (k * TAU) / 3 + 0.95);
    c.lineCap = 'butt';
  },
  dash: (c) => {
    c.setLineDash([17, 10.23]); // 12 dashes round a radius of 52
    arc(c, 52, 6.5, `${W}1)`, 4);
    c.setLineDash([]);
  },
  swirl: (c) => {
    c.lineCap = 'round';
    c.shadowColor = `${W}0.8)`;
    c.shadowBlur = 3 * unit;
    for (let arm = 0; arm < 3; arm++) {
      const a0 = (arm * TAU) / 3;
      let [px, py] = [Math.cos(a0) * 9, Math.sin(a0) * 9];
      for (let k = 1; k <= 40; k++) {
        const t = k / 40;
        const a = a0 + t * 4.4;
        const [x, y] = [Math.cos(a) * (9 + 45 * t), Math.sin(a) * (9 + 45 * t)];
        c.beginPath();
        c.moveTo(px, py);
        c.lineTo(x, y);
        // fine where it starts and where it ends, thick between
        c.lineWidth = 1.3 + 6.2 * Math.sin(Math.PI * t) ** 0.7;
        c.strokeStyle = `${W}${0.55 + 0.45 * Math.sin(Math.PI * t)})`;
        c.stroke();
        [px, py] = [x, y];
      }
    }
    c.shadowBlur = 0;
  },
  clamp: (c) => {
    arc(c, 50, 4.5, `${W}1)`, 4);
    for (let k = 0; k < 8; k++) {
      c.save();
      c.rotate((k * TAU) / 8);
      trace(c, [[-6.5, -49], [6.5, -49], [0, -34]], true);
      c.fillStyle = `${W}1)`;
      c.fill();
      c.restore();
    }
  },
  sealA: (c) => seal(c, 'α', '#b4dcff', '#4b9dff', '#1c5bd0'),
  sealB: (c) => seal(c, 'β', '#ffd9aa', '#ff9a3c', '#cf5c0c'),
  needA: (c) => need(c, 'α'),
  needB: (c) => need(c, 'β'),
  tick: (c) => {
    disc(c, 47, 'rgba(6,34,18,0.92)');
    arc(c, 45, 4, '#4dff88');
    const pts: Pt[] = [[-21, 2], [-6, 18], [23, -17]];
    line(c, pts, 15, '#0a2e16');
    line(c, pts, 9.5, '#8dffb6');
  },
  weight: (c) => {
    // a ring to lift it by, an iron block, an arrow pressing down
    c.lineCap = 'round';
    arc(c, 13, 11, '#dcc8ff', 0, Math.PI, TAU, 0, -30);
    arc(c, 13, 5, '#3b1f6b', 0, Math.PI, TAU, 0, -30);
    const body: Pt[] = [[-23, -22], [23, -22], [43, 41], [-43, 41]];
    line(c, body, 9, '#dcc8ff', true);
    const g = c.createLinearGradient(0, -22, 0, 41);
    g.addColorStop(0, '#6f45c0');
    g.addColorStop(1, '#2a1252');
    trace(c, body, true);
    c.fillStyle = g;
    c.fill();
    line(c, [[0, -9], [0, 22]], 7, '#efe4ff');
    line(c, [[-15, 7], [0, 23], [15, 7]], 7, '#efe4ff');
  },
  water: (c) => {
    ball(c, 46, 'rgba(4,16,54,0.85)', [[0, '#f0fdff'], [0.3, '#86d4ff'], [0.72, '#2f80f5'], [1, '#1546ad']], `${W}0.9)`);
    // the water in it, under a wave
    c.save();
    c.beginPath();
    c.arc(0, 0, 44.5, 0, TAU);
    c.clip();
    const wave = () => {
      c.beginPath();
      c.moveTo(-50, 8);
      c.bezierCurveTo(-30, -8, -12, 20, 10, 5);
      c.bezierCurveTo(24, -5, 36, 8, 50, 0);
    };
    wave();
    c.lineTo(50, 50);
    c.lineTo(-50, 50);
    c.closePath();
    c.fillStyle = 'rgba(14,56,168,0.55)';
    c.fill();
    wave();
    c.lineWidth = 3;
    c.strokeStyle = `${W}0.85)`;
    c.stroke();
    c.restore();
    c.save();
    c.translate(-17, -22);
    c.rotate(-0.65);
    c.scale(1, 0.55);
    disc(c, 12, `${W}0.9)`);
    c.restore();
    arc(c, 4, 1.6, `${W}0.75)`, 0, 0, TAU, 17, -9);
    arc(c, 2.5, 1.4, `${W}0.7)`, 0, 0, TAU, 25, 6);
  },
  bolt: (c) => {
    ball(c, 46, 'rgba(50,28,0,0.85)', [[0, '#fffde8'], [0.4, '#ffe95a'], [0.8, '#ffb800'], [1, '#c67600']], `${W}0.9)`);
    const z: Pt[] = [[9, -36], [-17, 5], [-3, 5], [-11, 36], [19, -9], [5, -9]];
    line(c, z, 6.5, '#6b3d00', true);
    trace(c, z, true);
    c.fillStyle = '#fffef2';
    c.fill();
  },
  sphere: (c) => {
    ball(c, 42, 'rgba(22,6,46,0.85)', [[0, '#fff0ff'], [0.22, '#e2a2ff'], [0.62, '#9a45ee'], [1, '#3c1578']], 'rgba(240,210,255,0.95)');
    // filaments from its heart to its skin
    let s = 7;
    const r = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * TAU + r() * 0.5;
      const pts: Pt[] = [[0, 0]];
      for (let d = 12; d <= 38; d += 13) pts.push([Math.cos(a + (r() - 0.5) * 0.7) * d, Math.sin(a + (r() - 0.5) * 0.7) * d]);
      line(c, pts, 2.1, 'rgba(255,236,255,0.9)');
    }
    disc(c, 13, shade(c, 13, [[0, `${W}1)`], [1, `${W}0)`]]));
    // a ring round it, tipped over
    c.save();
    c.rotate(-0.4);
    c.scale(1, 0.3);
    arc(c, 55, 5, 'rgba(236,204,255,0.95)');
    c.restore();
  },
  broken: (c) => {
    // a shield split down the middle, its halves pulled apart
    const crack: Pt[] = [[3, -40], [-9, -14], [8, 0], [-5, 20], [0, 46]];
    for (const side of [-1, 1]) {
      c.save();
      c.translate(side * 5, side * -2);
      c.rotate(side * 0.08);
      const half = () => {
        c.beginPath();
        c.moveTo(crack[0]![0], crack[0]![1]);
        c.lineTo(side * 36, -40);
        c.lineTo(side * 36, 2);
        c.quadraticCurveTo(side * 33, 31, 0, 46);
        for (let k = 3; k >= 1; k--) c.lineTo(crack[k]![0], crack[k]![1]);
        c.closePath();
      };
      half();
      c.lineWidth = 7;
      c.lineJoin = 'round';
      c.strokeStyle = '#4a0505';
      c.stroke();
      const g = c.createLinearGradient(0, -40, 0, 46);
      g.addColorStop(0, '#ff8a76');
      g.addColorStop(1, '#d21a1a');
      half();
      c.fillStyle = g;
      c.fill();
      line(c, crack, 2.2, `${W}0.9)`);
      c.restore();
    }
  },
};

function drawSheet(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const c = canvas.getContext('2d')!;
  for (const name of Object.keys(CELLS) as Cell[]) {
    const [x, y, size] = CELLS[name];
    c.save();
    c.beginPath();
    c.rect(x + 2, y + 2, size - 4, size - 4);
    c.clip();
    c.translate(x + size / 2, y + size / 2);
    unit = size / 128;
    c.scale(unit, unit);
    DRAW[name](c);
    c.restore();
  }
  return canvas;
}

// ---------------------------------------------------------------- shaders and built shapes

/**
 * Makes a flat mesh face the camera: its origin is placed in view space and its square laid out round it
 * there (its scale and its turn about z still count). Meshes drawn this way must hang from unturned parents.
 */
const BILLBOARD = /* glsl */ `
vec4 mvPosition = viewMatrix * vec4( modelMatrix[ 3 ].xyz, 1.0 );
mvPosition.xy += modelMatrix[ 0 ].xy * transformed.x + modelMatrix[ 1 ].xy * transformed.y;
gl_Position = projectionMatrix * mvPosition;
`;
const faceCamera = (shader: { vertexShader: string }): void => {
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', BILLBOARD);
};

/** 終焉之言's arrowheads: how far apart, m, and how fast they run, m/s */
const TRAIL_STEP = 1.3;
const TRAIL_SPEED = 3.4;

const TRAIL_VERT = /* glsl */ `
varying float vAcross;
varying float vAlong;
varying float vLen;
varying float vWide;
void main() {
  // a strip 1 by 1 from its near end: its scale is its width and its length in metres
  vWide = length(modelMatrix[0].xyz);
  vLen = length(modelMatrix[1].xyz);
  vAcross = position.x;
  vAlong = position.y * vLen;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Arrowheads running along a strip the way its player will be moved: nothing between them, no edge, no fill. */
const TRAIL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uDeep;
uniform float uOpacity;
uniform float uTime;
varying float vAcross;
varying float vAlong;
varying float vLen;
varying float vWide;
void main() {
  float side = abs(vAcross) * vWide;
  // one every so far, each a band swept back from its point
  float q = fract((vAlong + side * 1.15 - uTime * ${TRAIL_SPEED.toFixed(2)}) / ${TRAIL_STEP.toFixed(2)});
  float band = smoothstep(0.0, 0.05, q) * (1.0 - smoothstep(0.31, 0.36, q));
  float core = smoothstep(0.05, 0.11, q) * (1.0 - smoothstep(0.25, 0.31, q));
  float arms = 1.0 - smoothstep(0.4, 0.5, abs(vAcross));
  float ends = smoothstep(0.0, 0.8, vAlong) * (1.0 - smoothstep(vLen - 0.8, vLen, vAlong));
  float a = band * arms * ends * uOpacity * (0.55 + 0.45 * vAlong / max(vLen, 0.001));
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(uDeep, uColor, core), a);
  #include <colorspace_fragment>
}
`;

const SHELL_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
varying vec2 vUv;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalMatrix * normal;
  vV = -mv.xyz;
  vP = position;
  vUv = uv;
  gl_Position = projectionMatrix * mv;
}
`;

/**
 * A shell of light round a character, on a unit ball stretched to fit: bright where it is seen edge on,
 * all but clear where it is looked through, so the character and the floor stay in sight. uHex 0 is a
 * ward's cover (a broad soft rim, light climbing it in bands), 1 a shield's bubble (a thin bright rim, a
 * honeycomb drifting round it, a glint). uTime runs 0–1 in 64 s and everything that moves turns a whole
 * number of times in it. uAdd is how much of it is light rather than paint (none on a pale floor).
 */
const SHELL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uEdge;
uniform float uPower;
uniform float uHex;
uniform float uDetail;
uniform float uFlash;
uniform float uTime;
uniform float uAdd;
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
varying vec2 vUv;
const float TAU = 6.2831853;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vV);
  float edge = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float rim = pow(edge, mix(1.8, 3.0, uHex));
  // its rim, and the whole of it faintly: a shell, not a ring
  float a = rim * mix(0.85, 1.0, uHex) + mix(0.035, 0.02, uHex);
  // a cover: light climbing it in soft bands, mostly towards its rim
  float climb = 0.5 + 0.5 * sin(TAU * (vP.y * 1.3 - uTime * 40.0) + 1.6 * sin(vP.x * 3.0 + vP.z * 2.0));
  a += (1.0 - uHex) * uDetail * 0.12 * climb * (0.1 + edge);
  // a bubble: its honeycomb (14 cells round it, clearest towards the rim, none at the poles) and a glint
  vec2 q = vec2(vUv.x * 14.0 + uTime * 6.0, vUv.y * 7.0);
  vec2 r = vec2(1.0, 1.7320508);
  vec2 g1 = mod(q, r) - r * 0.5;
  vec2 g2 = mod(q - r * 0.5, r) - r * 0.5;
  vec2 g = dot(g1, g1) < dot(g2, g2) ? g1 : g2;
  float cell = max(abs(g.x), dot(abs(g), vec2(0.5, 0.8660254)));
  float comb = smoothstep(0.445, 0.495, cell) * smoothstep(0.05, 0.3, vUv.y) * (1.0 - smoothstep(0.7, 0.95, vUv.y));
  float glint = pow(max(dot(n, normalize(v + vec3(-0.5, 0.75, 0.4))), 0.0), 36.0);
  a += uHex * (comb * (uDetail * (0.035 + 0.3 * edge) + 0.5 * uFlash) + glint * 0.7 * uDetail);
  // a blow taken, or a change: all of it lights up for a moment
  a += uFlash * (0.1 + 0.5 * rim);
  a = min(a * uPower, 1.0);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uColor, uEdge, clamp(rim + uHex * glint + 0.5 * uFlash, 0.0, 1.0)), a);
  #include <colorspace_fragment>
  // Part paint, part light (the material blends one · this + (1 − alpha) · what is behind): all of its colour
  // is laid on, but only the share that is paint covers the floor. As light alone it would turn white on a
  // sandy floor, as paint alone it would be dull on a dark one, and its colour says what it is.
  gl_FragColor.rgb *= a;
  gl_FragColor.a = a * (1.0 - uAdd);
}
`;

/** A block of ice: a six-sided crystal with a bevelled top, each face its own shade (it needs no light). */
function iceGeometry(): THREE.BufferGeometry {
  const rings: Pt[] = [[0.8, 0], [0.7, 1.74], [0.36, 2.2]]; // radius, height
  const pos: number[] = [];
  const col: number[] = [];
  const light = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const at = (v: THREE.Vector3, ring: number, k: number) => {
    const ang = (k * TAU) / 6 + Math.PI / 6;
    return v.set(Math.sin(ang) * rings[ring]![0], rings[ring]![1], Math.cos(ang) * rings[ring]![0]);
  };
  const face = (alpha: number) => {
    n.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    const lit = Math.max(0, n.dot(light));
    for (const v of [a, b, c]) {
      pos.push(v.x, v.y, v.z);
      col.push(0.42 + 0.44 * lit, 0.68 + 0.28 * lit, 0.88 + 0.12 * lit, alpha);
    }
  };
  for (let k = 0; k < 6; k++) {
    for (let ring = 0; ring < 2; ring++) {
      const alpha = ring ? 0.66 : 0.44;
      at(a, ring, k);
      at(b, ring, k + 1);
      at(c, ring + 1, k + 1);
      face(alpha);
      at(a, ring, k);
      at(b, ring + 1, k + 1);
      at(c, ring + 1, k);
      face(alpha);
    }
    at(a, 2, k);
    at(b, 2, k + 1);
    c.set(0, rings[2]![1], 0);
    face(0.8);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return g;
}

/**
 * Quads showing one atlas sprite each, in one geometry: every corner as [x, y, z], four to a quad (top left,
 * top right, bottom left, bottom right). `both`: each quad is also there the other way round, to be seen
 * from behind with a one-faced material (12 indices to a quad then, not 6).
 */
function quads(s: Sprite, corners: readonly number[], both = false): THREE.BufferGeometry {
  const [u0, v0, u1, v1] = spriteRect(s);
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < corners.length / 12; k++) {
    uv.push(u0, v1, u1, v1, u0, v0, u1, v0);
    idx.push(k * 4, k * 4 + 2, k * 4 + 1, k * 4 + 2, k * 4 + 3, k * 4 + 1);
    if (both) idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4 + 2, k * 4 + 1, k * 4 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  // Nothing here is lit, but the renderer builds another shader for a geometry without normals: with them
  // these share the one the plane geometries were warmed up with, and nothing is compiled when 電漿護盾 first shows.
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(corners.length).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * 電漿護盾's wall: hexagons in a honeycomb on half a cylinder of radius r about +z, in a shuffled order, so
 * that drawing fewer of them leaves holes all over it.
 */
function shieldWall(r: number): THREE.BufferGeometry {
  const s = 1.3; // each hexagon's square; the atlas's hexagon stands on a point
  const across = s * 0.677;
  const up = s * 0.586;
  const half = (Math.PI / 2) * r;
  const cells: Pt[] = []; // how far round, how high
  for (let row = 0; row < 5; row++) {
    const off = row % 2 ? across / 2 : 0;
    for (let k = -Math.ceil(half / across); k * across + off <= half - across * 0.3; k++) {
      if (k * across + off >= -half + across * 0.3) cells.push([(k * across + off) / r, 0.53 + row * up]);
    }
  }
  for (let k = cells.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [cells[k], cells[j]] = [cells[j]!, cells[k]!];
  }
  const corners: number[] = [];
  for (const [a, y] of cells) {
    const [cx, cz] = [Math.sin(a) * r, Math.cos(a) * r];
    const [tx, tz] = [(Math.cos(a) * s) / 2, (-Math.sin(a) * s) / 2];
    corners.push(cx - tx, y + s / 2, cz - tz, cx + tx, y + s / 2, cz + tz, cx - tx, y - s / 2, cz - tz, cx + tx, y - s / 2, cz + tz);
  }
  return quads('hex', corners, true);
}

/**
 * Where the shield stands on the floor: a bright line along its arc, soft on both sides, and a stroke out
 * from each end along the line between the boss's front and its back.
 */
function shieldFoot(r: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const rings: Pt[] = [[r - 0.26, 0], [r - 0.06, 1], [r + 0.06, 1], [r + 0.26, 0]]; // radius, how bright
  const seg = 48;
  for (let i = 0; i <= seg; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / seg;
    for (const [rr, alpha] of rings) {
      pos.push(Math.sin(a) * rr, 0, Math.cos(a) * rr);
      col.push(1, 1, 1, alpha);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < 3; j++) {
      const p = i * 4 + j;
      idx.push(p, p + 1, p + 4, p + 1, p + 5, p + 4);
    }
  }
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    pos.push(side * (r - 0.9), 0, -0.07, side * (r - 0.9), 0, 0.07, side * (r + 2.6), 0, -0.07, side * (r + 2.6), 0, 0.07);
    col.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0);
    if (side > 0) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    else idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}

/** Arrowheads on the floor in front of the shield, pointing in at it: this is the side to strike from. */
function shieldHeads(r: number): THREE.BufferGeometry {
  const corners: number[] = [];
  const s = 0.95;
  for (const deg of [-64, -32, 0, 32, 64]) {
    const a = (deg * Math.PI) / 180;
    const [cx, cz] = [Math.sin(a) * (r + 1.3), Math.cos(a) * (r + 1.3)];
    // its top points in at the boss
    const [ix, iz] = [(-Math.sin(a) * s) / 2, (-Math.cos(a) * s) / 2];
    const [sx, sz] = [(Math.cos(a) * s) / 2, (-Math.sin(a) * s) / 2];
    corners.push(cx - sx + ix, 0, cz - sz + iz, cx + sx + ix, 0, cz + sz + iz, cx - sx - ix, 0, cz - sz - iz, cx + sx - ix, 0, cz + sz - iz);
  }
  return quads('chevron', corners);
}

// ---------------------------------------------------------------- what every status shares

/** Someone who can carry statuses: a player or an enemy. */
interface Holder {
  id: string;
  foe: boolean;
  /** the snapshot that last listed it */
  seen: number;
  /** what is drawn on it: by status, and the same in a row to go through every frame */
  fx: Map<Key, Fx>;
  list: Fx[];
  /** where the snapshot had it (the view may not draw it) */
  sx: number;
  sz: number;
  sf: number;
  /** an enemy's ring, m */
  ring: number;
  /** 共鳴 stacks on an enemy */
  res: number;
  mine: boolean;
  /** a telegraph's own marker floats over this head: the row leaves the middle to it */
  crowded: boolean;
  /** this frame: drawn or not, where, how much bigger its pictures are (mine; seen from far) */
  on: boolean;
  x: number;
  y: number;
  z: number;
  f: number;
  big: number;
  /** the row over the head this frame: its height, and how far it is moved over the ground to clear the name plate */
  top: number;
  ox: number;
  oz: number;
  /** so that not everyone bobs together */
  phase: number;
}

/**
 * What all statuses draw with: the status sheet, the materials (one per look, shared by everyone who has
 * it), the particles, and where the camera is (taken from whatever of ours was last drawn: update() is not
 * given the camera, and the row over a head is laid out across its view).
 */
class Kit {
  readonly group = new THREE.Group();
  /** the camera's right on the ground, and where it is; as the game opens until something has been drawn */
  rx = 1;
  rz = 0;
  camX = 0;
  camY = 0;
  camZ = 0;
  seen = false;
  /** up the screen: the way over the ground (a unit, or nothing), how much of it lies along the ground, how much points up */
  private awayX = 0;
  private awayZ = 0;
  private upFlat = 0;
  private upY = 1;
  /** pixels a metre takes up one metre from the camera */
  private zoom = 900;
  /** how much of a trickle of particles this picture quality shows */
  thin = 1;
  light: Holder | null = null;
  dark: Holder | null = null;
  readonly lightAt: [number, number] = [0, 0];
  readonly darkAt: [number, number] = [0, 0];

  private camera: THREE.Camera | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly view = new THREE.Vector2();
  private readonly sheet: THREE.CanvasTexture;
  private readonly cells = new Map<Cell, THREE.PlaneGeometry>();
  private readonly trash: { dispose(): void }[] = [];
  /** every material whose colour and blending follow the floor: light on a dark one, deep paint on a pale one */
  private readonly looks: { m: THREE.MeshBasicMaterial | THREE.LineBasicMaterial; dark: number; pale: number; add: boolean }[] = [];
  /** drawn with the first frame only (see the constructor) */
  private readonly warm: THREE.Object3D[] = [];
  private readonly scratch: Puff = { s: 'glow', x: 0, y: 0, z: 0, life: 1, size: 1, color: WHITE };
  private readonly see = (renderer: THREE.WebGLRenderer, _s: unknown, camera: THREE.Camera): void => {
    this.renderer = renderer;
    this.camera = camera;
  };
  /** the floor is pale (Vfx.bright): as the materials were last set */
  pale = false;

  // every picture over a head that has its own colours
  readonly icon: THREE.MeshBasicMaterial;
  // 判決印 and 最終判決, α then β: the dim ring and place, the right ones, the wrong one (red, beating)
  readonly turn: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly dash: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly dashRight: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly dashWrong: THREE.MeshBasicMaterial;
  readonly need: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly needRight: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly needWrong: THREE.MeshBasicMaterial;
  readonly rightGlow: THREE.MeshBasicMaterial;
  // the light behind an orb: 壓縮水, 壓縮雷, 電漿球, 加重
  readonly glow: THREE.MeshBasicMaterial[];
  readonly hoop: THREE.MeshBasicMaterial;
  readonly hoopUrgent: THREE.MeshBasicMaterial;
  readonly hoopGlow: THREE.MeshBasicMaterial;
  readonly ice: THREE.MeshBasicMaterial;
  readonly iceEdge: THREE.LineBasicMaterial;
  // 易傷, 裂盾, 水抗降低: one, two, three or more stacks
  readonly fragile: THREE.MeshBasicMaterial[];
  // 終焉之言: the pull then the push; mine, then everyone else's
  readonly trail: THREE.ShaderMaterial[];
  readonly landing: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly aura: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  readonly swirl: THREE.MeshBasicMaterial;
  readonly swirlInner: THREE.MeshBasicMaterial;
  readonly mote: THREE.MeshBasicMaterial;
  readonly sealRune: THREE.MeshBasicMaterial;
  readonly bubble: THREE.MeshBasicMaterial;
  readonly rageRune: THREE.MeshBasicMaterial;

  readonly iceGeo: THREE.BufferGeometry;
  readonly iceEdgeGeo: THREE.BufferGeometry;
  readonly strip: THREE.PlaneGeometry;
  /** a unit ball: every ward and shield bubble is one of these, stretched to fit */
  readonly ball: THREE.SphereGeometry;
  /** WARD_LIGHT and BUBBLE_LIGHT as colours */
  readonly wardLight = WARD_LIGHT.map((row) => row.map((c) => new THREE.Color(c)));
  readonly bubbleLight = BUBBLE_LIGHT.map((c) => new THREE.Color(c));
  /** the shells' clock and how much of them is light (see SHELL_FRAG), one of each for all of them */
  private readonly shellClock = { value: 0 };
  private readonly shellAdd = { value: 0.5 };
  /** statuses are being taken off because the player turned others' effects down, not because they ended: nothing marks their going */
  hush = false;

  constructor(
    readonly vfx: Vfx,
    readonly arena: Arena | null,
  ) {
    this.pale = vfx.bright;
    this.sheet = this.own(new THREE.CanvasTexture(drawSheet()));
    this.sheet.colorSpace = THREE.SRGBColorSpace;
    this.sheet.generateMipmaps = true;
    this.sheet.minFilter = THREE.LinearMipmapLinearFilter;
    this.sheet.anisotropy = 4;

    this.icon = this.facing(this.paint(WHITE, 1, false, WHITE));
    this.turn = [this.paint(ALPHA, 0.95), this.paint(BETA, 0.95)];
    this.dash = [this.paint(ALPHA, 0.6), this.paint(BETA, 0.6)];
    this.dashRight = [this.paint(0x9cc9ff), this.paint(0xffc58a)];
    this.dashWrong = this.paint(BAD);
    this.need = [this.facing(this.paint(0x9ccaff, 0.92)), this.facing(this.paint(0xffc488, 0.92))];
    this.needRight = [this.facing(this.paint(0xcfe6ff, 1, false, 0x8fc2ff)), this.facing(this.paint(0xffe2c2, 1, false, 0xffbb78))];
    this.needWrong = this.facing(this.paint(0xff5a5a));
    this.rightGlow = this.atlas(GOOD, 0.95, false, 0x12a852);
    this.glow = [WATER, BOLT, PLASMA, HEAVY].map((color) => this.facing(this.atlas(color, 0.5, true)));
    this.hoop = this.paint(0xff4040, 0.95);
    this.hoopUrgent = this.paint(0xffb0a0);
    this.hoopGlow = this.atlas(0xff5a4a, 0.5, true);
    // each face of the ice has its own shade (the geometry's colours): a pale floor wants it bluer
    this.ice = this.follow(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), WHITE, 0x7ab6ee, false);
    this.iceEdge = this.follow(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false }), 0xf4fcff, 0x2f6fa8, false);
    this.fragile = [this.atlas(BAD, 0.6), this.atlas(BAD, 0.8), this.atlas(0xff5040, 1)];
    this.trail = [
      this.trailMaterial(PULL, 0x5c4612, 1),
      this.trailMaterial(PULL, 0x5c4612, 0.5),
      this.trailMaterial(PUSH, 0x2a1058, 1),
      this.trailMaterial(PUSH, 0x2a1058, 0.5),
    ];
    this.landing = [this.atlas(PULL, 0.95, false, 0xb87a00), this.atlas(PUSH, 0.95)];
    this.aura = [this.atlas(FIRE, 0.8), this.atlas(ICE, 0.8)];
    this.swirl = this.paint(RIFT, 0.9);
    this.swirlInner = this.paint(0xd8ffff, 0.6, true, 0x067a9a);
    this.mote = this.facing(this.atlas(GOLD, 0.95, true));
    this.sealRune = this.atlas(0xffe7a6, 0.75, false, 0xb88a1a);
    this.bubble = this.facing(this.atlas(0xffe9a0, 0.3, true));
    this.rageRune = this.atlas(0xff2418, 0.9);

    this.iceGeo = this.own(iceGeometry());
    this.iceEdgeGeo = this.own(new THREE.EdgesGeometry(this.iceGeo, 12));
    this.strip = this.own(new THREE.PlaneGeometry(1, 1));
    this.strip.translate(0, 0.5, 0);
    this.ball = this.own(new THREE.SphereGeometry(1, 32, 20));
    this.tone(vfx.bright);

    // One of every kind of shader this file draws with, too small to see, for the first frame only: the
    // programs are compiled and the sheet is uploaded while the fight loads rather than when a status first
    // appears (a compile in the middle of a fight drops frames), and the camera is known from the start.
    this.warm.push(
      new THREE.Mesh(spriteGeometry('dot'), this.turn[0]),
      new THREE.Mesh(spriteGeometry('dot'), this.icon),
      new THREE.Mesh(this.iceGeo, this.ice),
      new THREE.LineSegments(this.iceEdgeGeo, this.iceEdge),
      new THREE.Mesh(this.strip, this.trail[0]),
      new THREE.Mesh(this.ball, this.shell()),
    );
    for (const o of this.warm) {
      o.scale.setScalar(1e-4);
      o.position.y = -3;
      o.frustumCulled = false;
      o.onBeforeRender = this.see;
      this.group.add(o);
    }
  }

  own<T extends { dispose(): void }>(x: T): T {
    this.trash.push(x);
    return x;
  }

  /**
   * A material that follows the floor: `dark` its colour on an ordinary floor (as light, when `add`), `pale`
   * its colour as paint on a pale one, where light would be lost.
   */
  follow<T extends THREE.MeshBasicMaterial | THREE.LineBasicMaterial>(m: T, dark: number, pale: number, add: boolean): T {
    this.looks.push({ m, dark, pale, add });
    // as the floor is now (a pooled status makes its own materials long after the others)
    m.color.setHex(this.pale ? pale : dark);
    m.blending = add && !this.pale ? THREE.AdditiveBlending : THREE.NormalBlending;
    return this.own(m);
  }

  /**
   * A material on the status sheet. Like every material here it shows one face only: the renderer draws a
   * see-through two-sided mesh twice, and everything of ours is seen from above or faces the camera.
   */
  paint(color: number, opacity = 1, additive = false, pale = deep(color)): THREE.MeshBasicMaterial {
    return this.follow(new THREE.MeshBasicMaterial({ map: this.sheet, color, transparent: true, opacity, depthWrite: false }), color, pale, additive);
  }

  /** A material on the effect atlas. */
  atlas(color: number, opacity = 1, additive = false, pale = deep(color)): THREE.MeshBasicMaterial {
    const m = spriteMaterial(color, opacity);
    m.side = THREE.FrontSide;
    return this.follow(m, color, pale, additive);
  }

  /** Whatever is drawn with this material faces the camera (see BILLBOARD). */
  facing<T extends THREE.Material>(m: T): T {
    m.onBeforeCompile = faceCamera;
    return m;
  }

  private trailMaterial(color: number, deep: number, opacity: number): THREE.ShaderMaterial {
    return this.own(
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(color) }, uDeep: { value: new THREE.Color(deep) }, uOpacity: { value: opacity }, uTime: { value: 0 } },
        vertexShader: TRAIL_VERT,
        fragmentShader: TRAIL_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    );
  }

  /**
   * One more material of the shell shader, for one ward or bubble (each has its own strength and colour).
   * They are made with the pooled status that wears them and kept to the end like every other material; the
   * shader itself was built with the first frame (the warm-up has one of these).
   */
  shell(): THREE.ShaderMaterial {
    return this.own(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(WHITE) },
          uEdge: { value: new THREE.Color(WHITE) },
          uPower: { value: 0 },
          uHex: { value: 0 },
          uDetail: { value: 1 },
          uFlash: { value: 0 },
          uTime: this.shellClock,
          uAdd: this.shellAdd,
        },
        vertexShader: SHELL_VERT,
        fragmentShader: SHELL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
  }

  /** Sets every material for the floor the fight is on. Nothing is made or thrown away: only colours and blending change. */
  private tone(pale: boolean): void {
    this.pale = pale;
    for (const l of this.looks) {
      l.m.color.setHex(pale ? l.pale : l.dark);
      l.m.blending = l.add && !pale ? THREE.AdditiveBlending : THREE.NormalBlending;
    }
    this.trail.forEach((m, j) => {
      (m.uniforms.uColor!.value as THREE.Color).setHex(j < 2 ? (pale ? 0xd8960c : PULL) : pale ? 0x7a35e0 : PUSH);
      // everyone else's arrowheads are fainter than mine; less so on a pale floor
      if (j % 2) m.uniforms.uOpacity!.value = pale ? 0.75 : 0.5;
    });
    this.shellAdd.value = pale ? 0 : 0.5;
  }

  /** A unit square showing one cell of the status sheet. */
  cell(name: Cell): THREE.PlaneGeometry {
    let g = this.cells.get(name);
    if (g) return g;
    g = this.own(new THREE.PlaneGeometry(1, 1));
    const [x, y, size] = CELLS[name];
    const [u0, u1, v0, v1] = [x / SHEET_W, (x + size) / SHEET_W, 1 - (y + size) / SHEET_H, 1 - y / SHEET_H];
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * (u1 - u0), v0 + uv.getY(k) * (v1 - v0));
    this.cells.set(name, g);
    return g;
  }

  private add<T extends THREE.Object3D>(o: T, order: number): T {
    o.renderOrder = order;
    o.visible = false;
    o.onBeforeRender = this.see;
    this.group.add(o);
    return o;
  }

  /** Something lying on the floor (or level, higher up); it turns about the vertical with rotation.z. */
  flat(geo: THREE.BufferGeometry, mat: THREE.Material, order = 4): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    return this.add(m, order);
  }

  /** Something that faces the camera: its material must be a `facing` one. */
  bill(geo: THREE.BufferGeometry, mat: THREE.Material, order = 5): THREE.Mesh {
    return this.add(new THREE.Mesh(geo, mat), order);
  }

  /** Anything else, standing where it is put. */
  solid<T extends THREE.Object3D>(o: T, order = 5): T {
    return this.add(o, order);
  }

  /**
   * Where the row over this head is this frame: how big its pictures are drawn (mine a little bigger; from far
   * away, as in the top-down view, bigger again), its height, and how far it must move up the screen to
   * clear the name plate (nothing at the usual angle; most of a metre from straight above).
   */
  raise(h: Holder, time: number): void {
    h.big = h.mine ? 1.15 : 1;
    h.top = h.y + HEAD + 0.035 * Math.sin(time * 2.1 + h.phase);
    h.ox = h.oz = 0;
    if (!this.seen) return;
    const far = Math.hypot(this.camX - h.x, this.camY - h.y - HEAD, this.camZ - h.z);
    h.big *= Math.min(1.6, Math.max(1, far / 19));
    // up the screen the plate's middle and the row's are (HEAD − PLATE) · upY apart; they must be the plate's
    // half height and the picture's apart
    const need = (PLATE_PX * far) / this.zoom + 0.33 * h.big;
    const more = need - (HEAD - PLATE) * this.upY;
    if (more <= 0) return;
    const shift = Math.min(1.6, more / Math.max(0.3, this.upFlat));
    h.ox = this.awayX * shift;
    h.oz = this.awayZ * shift;
  }

  /** Puts a picture in the row over a head: `dx` m to the right of its middle as the camera sees it, `dy` up. */
  over(m: THREE.Object3D, h: Holder, dx: number, dy: number, size: number): void {
    m.position.set(h.x + h.ox + this.rx * dx * h.big, h.top + dy * h.big, h.z + h.oz + this.rz * dx * h.big);
    m.scale.setScalar(size * h.big);
  }

  /** The next particle, plain: set what differs, then fire(). One object is used again and again. */
  puff(s: Sprite, x: number, y: number, z: number, life: number, size: number, color: number): Puff {
    const p = this.scratch;
    p.s = s;
    p.x = x;
    p.y = y;
    p.z = z;
    p.life = life;
    p.size = size;
    p.size1 = size;
    p.color = color;
    p.vx = p.vy = p.vz = 0;
    p.alpha = 1;
    p.mode = 'bill';
    p.add = true;
    p.rot = p.spin = p.g = p.drag = 0;
    p.stretch = 1;
    p.fadeIn = 0;
    p.fadeOut = 0.5;
    p.delay = 0;
    return p;
  }

  /** Through Vfx, which turns light into deep paint on a pale floor. */
  fire(): void {
    this.vfx.emit(this.scratch);
  }

  /** A ring on the floor that opens and fades: something began or ended here. */
  ripple(x: number, z: number, r0: number, r1: number, color: number, life = 0.4): void {
    const p = this.puff('ring', x, FLOOR + 0.02, z, life, r0 * RING, color);
    p.size1 = r1 * RING;
    p.mode = 'flat';
    p.fadeOut = 0.3;
    this.fire();
  }

  /** Every frame, before anything is drawn: where the camera was, and the looks that beat. */
  tick(time: number): void {
    const cam = this.camera;
    if (cam) {
      const e = cam.matrixWorld.elements;
      const n = Math.hypot(e[0], e[2]);
      if (n > 1e-4) {
        this.rx = e[0] / n;
        this.rz = e[2] / n;
      }
      this.camX = e[12];
      this.camY = e[13];
      this.camZ = e[14];
      this.seen = true;
      // its up, for moving a row up the screen
      this.upFlat = Math.hypot(e[4], e[6]);
      this.awayX = this.upFlat > 1e-3 ? e[4] / this.upFlat : 0;
      this.awayZ = this.upFlat > 1e-3 ? e[6] / this.upFlat : 0;
      this.upY = e[5];
      if (this.renderer) this.zoom = (this.renderer.getSize(this.view).y / 2) * cam.projectionMatrix.elements[5];
      // the warm-up has been drawn: it has done its work
      if (this.warm.length) {
        for (const o of this.warm) this.group.remove(o);
        this.warm.length = 0;
      }
    }
    if (this.vfx.bright !== this.pale) this.tone(this.vfx.bright);
    this.thin = 0.5 + 0.5 * Math.min(1, this.vfx.particles.density);
    const fast = 0.5 + 0.5 * Math.sin(time * 13);
    const slow = 0.5 + 0.5 * Math.sin(time * 5);
    this.dashWrong.opacity = 0.4 + 0.6 * fast;
    this.needWrong.opacity = 0.55 + 0.45 * fast;
    this.fragile[0]!.opacity = 0.42 + 0.3 * slow;
    this.fragile[1]!.opacity = 0.6 + 0.35 * slow;
    this.fragile[2]!.opacity = 0.7 + 0.3 * fast;
    this.hoopUrgent.opacity = 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(time * 24));
    this.rageRune.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin(time * 6.5));
    // wound round one arrowhead's turn: a clock of hours would lose its fine steps in the shader's floats
    const turn = time % (TRAIL_STEP / TRAIL_SPEED);
    for (let j = 0; j < this.trail.length; j++) this.trail[j]!.uniforms.uTime!.value = turn;
    this.shellClock.value = (time % 64) / 64;
  }

  dispose(): void {
    this.group.clear();
    for (const x of this.trash) x.dispose();
    this.trash.length = 0;
    this.cells.clear();
    this.looks.length = 0;
    this.warm.length = 0;
    this.camera = null;
    this.renderer = null;
    this.light = this.dark = null;
  }
}

/** One status drawn on one character. They are made once and used again: statuses come and go all the time. */
abstract class Fx {
  /** the status it draws */
  key!: Key;
  /** from the snapshot: ticks left (−1: no end), its value, the most ticks left ever seen, the snapshot that last listed it */
  left = 0;
  v = 0;
  most = 0;
  seen = 0;
  /** seconds it has been drawn */
  age = 0;
  /** in the row over the head: its place (−1: not in it), where that is (m right of the middle) and where it is now */
  slot = -1;
  tx = 0;
  dx = 0;
  /** particles owed */
  protected owed = 0;
  abstract readonly parts: readonly THREE.Object3D[];

  constructor(protected readonly k: Kit) {}

  /** Taken up for a holder (new, or after someone else). */
  begin(_h: Holder): void {}

  /** Every frame while its holder is on screen; its parts have just been made visible. */
  abstract frame(h: Holder, dt: number, time: number): void;

  /** The status is gone. */
  end(_h: Holder): void {}

  show(on: boolean): void {
    for (let j = 0; j < this.parts.length; j++) this.parts[j]!.visible = on;
  }

  /** How many particles are due this frame at `rate` a second. */
  protected due(rate: number, dt: number): number {
    this.owed = Math.min(4, this.owed + rate * dt * this.k.thin);
    const n = Math.floor(this.owed);
    this.owed -= n;
    return n;
  }

  dispose(): void {}
}

// ---------------------------------------------------------------- on players

/**
 * 判決印 α / β: a ring turning at the feet, as wide as the touch that passes it on, and its seal over the head.
 */
class MarkFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly ring: THREE.Mesh;
  private readonly seal: THREE.Mesh;

  constructor(
    k: Kit,
    readonly beta: boolean,
  ) {
    super(k);
    this.ring = k.flat(k.cell('turn'), k.turn[beta ? 1 : 0]);
    this.seal = k.bill(k.cell(beta ? 'sealB' : 'sealA'), k.icon, 5.2);
    this.parts = [this.ring, this.seal];
  }

  frame(h: Holder, _dt: number, time: number): void {
    const pop = popIn(this.age);
    this.ring.position.set(h.x, FLOOR + 0.01, h.z);
    this.ring.rotation.z = -time * 0.9;
    this.ring.scale.setScalar(CONTACT * TURN * pop);
    this.k.over(this.seal, h, this.dx, 0, 0.72 * pop);
  }
}

/**
 * 最終判決 α / β: a hollow dashed ring, wider than the mark's, and an empty place for the seal over the head.
 * With the right seal in it the two rings lie one inside the other and burn steadily, a green ring between
 * them and a tick at the seal's shoulder; with the other seal the dashed ring and the place beat red.
 */
class DecreeFx extends Fx {
  readonly parts: THREE.Mesh[];
  /** 0: this player holds no mark, 1: the right one, 2: the other one */
  state = 0;
  private readonly ring: THREE.Mesh;
  private readonly place: THREE.Mesh;
  private readonly tick: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  private turned = 0;

  constructor(
    k: Kit,
    readonly beta: boolean,
  ) {
    super(k);
    this.glow = k.flat(spriteGeometry('ring'), k.rightGlow, 3.9);
    this.ring = k.flat(k.cell('dash'), k.dash[beta ? 1 : 0]);
    this.place = k.bill(k.cell(beta ? 'needB' : 'needA'), k.need[beta ? 1 : 0], 5.1);
    this.tick = k.bill(k.cell('tick'), k.icon, 5.3);
    this.parts = [this.glow, this.ring, this.place, this.tick];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    const b = this.beta ? 1 : 0;
    const st = this.state;
    const pop = popIn(this.age);
    this.ring.material = st === 2 ? k.dashWrong : st === 1 ? k.dashRight[b] : k.dash[b];
    this.place.material = st === 2 ? k.needWrong : st === 1 ? k.needRight[b] : k.need[b];
    // it stops turning once the right seal sits in it
    if (st !== 1) this.turned += dt * 0.35;
    this.ring.position.set(h.x, FLOOR, h.z);
    this.ring.rotation.z = this.turned;
    this.ring.scale.setScalar(DECREE * DASH * pop * (st === 2 ? 1 + 0.03 * Math.sin(time * 13) : 1));
    // round the seal when it is the right one, by its side otherwise
    k.over(this.place, h, this.dx, 0, (st === 1 ? 0.92 : 0.72) * pop);
    this.tick.visible = this.glow.visible = st === 1;
    if (st !== 1) return;
    k.over(this.tick, h, this.dx + 0.36, 0.3, 0.42);
    this.glow.position.set(h.x, FLOOR - 0.01, h.z);
    this.glow.scale.setScalar((CONTACT + DECREE) * 0.5 * RING);
  }
}

/** 壓縮水, 壓縮雷, 電漿球: an orb over the head. */
class OrbFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly glow: THREE.Mesh;
  private readonly orb: THREE.Mesh;

  constructor(
    k: Kit,
    /** 0 water, 1 lightning, 2 plasma */
    private readonly what: number,
  ) {
    super(k);
    this.glow = k.bill(spriteGeometry('glow'), k.glow[what]!, 5);
    this.orb = k.bill(k.cell(what === 0 ? 'water' : what === 1 ? 'bolt' : 'sphere'), k.icon, 5.2);
    this.parts = [this.glow, this.orb];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    const pop = popIn(this.age);
    const t = time + h.phase;
    const o = this.orb;
    if (this.what === 0) {
      // water wobbles; now and then a drop falls from it
      k.over(this.glow, h, this.dx, 0, 1.25);
      k.over(o, h, this.dx, 0, 0.78 * pop);
      const wob = 0.05 * Math.sin(t * 5.2);
      o.scale.x *= 1 + wob;
      o.scale.y *= 1 - wob;
      for (let n = this.due(2.4, dt); n > 0; n--) {
        const p = k.puff('drop', o.position.x + rnd(-0.14, 0.14) * h.big, o.position.y - 0.34 * h.big, o.position.z, 0.62, 0.2 * h.big, Math.random() < 0.5 ? 0x9fdcff : WATER);
        p.add = false;
        p.vy = -0.2;
        p.g = 6;
        p.size1 = 0.13 * h.big;
        p.fadeOut = 0.75;
        k.fire();
      }
    } else if (this.what === 1) {
      // lightning crackles: the orb jitters, forks leap off it
      const jit = 1 + 0.07 * Math.sin(t * 41) * Math.sin(t * 17);
      k.over(this.glow, h, this.dx, 0, 1.3 * jit);
      k.over(o, h, this.dx, 0, 0.78 * pop * jit);
      for (let n = this.due(12, dt); n > 0; n--) {
        const a = rnd(0, TAU);
        const d = rnd(0.2, 0.42) * h.big;
        const p = k.puff(Math.random() < 0.5 ? 'bolt' : 'fork', o.position.x + k.rx * Math.cos(a) * d, o.position.y + Math.sin(a) * d, o.position.z + k.rz * Math.cos(a) * d, rnd(0.06, 0.13), rnd(0.3, 0.52) * h.big, Math.random() < 0.4 ? WHITE : BOLT);
        // pointing out from the orb
        p.rot = a - Math.PI / 2;
        p.fadeOut = 0.4;
        k.fire();
      }
    } else {
      // plasma swells and sinks; motes are drawn into it
      const swell = 1 + 0.06 * Math.sin(t * 2.6);
      k.over(this.glow, h, this.dx, 0, 1.35 * swell);
      k.over(o, h, this.dx, 0, 0.86 * pop * swell);
      for (let n = this.due(5, dt); n > 0; n--) {
        const a = rnd(0, TAU);
        const d = 0.55 * h.big;
        const p = k.puff('mote', o.position.x + k.rx * Math.cos(a) * d, o.position.y + Math.sin(a) * d, o.position.z + k.rz * Math.cos(a) * d, 0.42, 0.16 * h.big, Math.random() < 0.5 ? 0xe8c8ff : PLASMA);
        p.vx = (-k.rx * Math.cos(a) * d) / 0.42;
        p.vy = (-Math.sin(a) * d) / 0.42;
        p.vz = (-k.rz * Math.cos(a) * d) / 0.42;
        p.size1 = 0.05;
        p.fadeIn = 0.25;
        p.fadeOut = 0.8;
        k.fire();
      }
    }
  }
}

/** 加重: a dark weight bearing down over the head, thin streaks falling from it. */
class HeavyFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly glow: THREE.Mesh;
  private readonly weight: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.glow = k.bill(spriteGeometry('glow'), k.glow[3]!, 5);
    this.weight = k.bill(k.cell('weight'), k.icon, 5.2);
    this.parts = [this.glow, this.weight];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    // it sinks slowly and is heaved up again
    const sink = -0.14 * (0.5 - 0.5 * Math.cos((time + h.phase) * 2.4));
    k.over(this.glow, h, this.dx, sink, 1.35);
    k.over(this.weight, h, this.dx, sink, 0.82 * popIn(this.age));
    for (let n = this.due(16, dt); n > 0; n--) {
      const a = rnd(0, TAU);
      const d = rnd(0.25, 0.55);
      // the atlas's streak is a fine line down the middle of its square: a square 0.4 m wide draws one of 5 cm
      const p = k.puff('streak', h.x + Math.cos(a) * d, h.y + rnd(1.2, 1.8), h.z + Math.sin(a) * d, rnd(0.3, 0.42), rnd(0.3, 0.44), Math.random() < 0.5 ? 0xe2d0ff : 0xb48cff);
      p.mode = 'up';
      p.stretch = 2;
      p.vy = -rnd(3.6, 5);
      p.fadeIn = 0.15;
      p.fadeOut = 0.6;
      k.fire();
    }
  }
}

/** 窒息: a toothed red hoop round the chest that closes in until the check; it beats faster at the end. */
class ThrottleFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly hoop: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  private r = 0;

  constructor(k: Kit) {
    super(k);
    this.glow = k.flat(spriteGeometry('ring'), k.hoopGlow, 5);
    this.hoop = k.flat(k.cell('clamp'), k.hoop, 5.1);
    this.parts = [this.glow, this.hoop];
  }

  begin(): void {
    this.r = 0;
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    // the status outlives its check by a second (shared/sim/boss.ts): the hoop is shut at the check
    const left = Math.max(0, this.left - TICK_RATE);
    const want = 0.46 + 0.8 * (this.left < 0 ? 1 : clamp01(left / Math.max(1, this.most - TICK_RATE)));
    this.r = this.r ? this.r + (want - this.r) * Math.min(1, dt * 8) : want;
    const urgent = this.left >= 0 && left < 3 * TICK_RATE;
    const beat = 1 + (urgent ? 0.07 : 0.03) * Math.sin(time * (urgent ? 22 : 7));
    this.hoop.material = urgent ? k.hoopUrgent : k.hoop;
    this.hoop.position.set(h.x, h.y + 1.25, h.z);
    this.hoop.rotation.z = time * 0.6;
    this.hoop.scale.setScalar(this.r * TURN * beat);
    this.glow.position.set(h.x, h.y + 1.24, h.z);
    this.glow.scale.setScalar(this.r * 1.1 * RING * beat);
  }
}

/** 凍結: a pale block of ice round the character; it bursts into shards when it ends. */
class FrozenFx extends Fx {
  readonly parts: THREE.Object3D[];
  private readonly ice: THREE.Mesh;
  private readonly edge: THREE.LineSegments;
  private turn = 0;
  private fresh = false;

  constructor(k: Kit) {
    super(k);
    this.ice = k.solid(new THREE.Mesh(k.iceGeo, k.ice), 5);
    this.edge = k.solid(new THREE.LineSegments(k.iceEdgeGeo, k.iceEdge), 5.1);
    this.parts = [this.ice, this.edge];
  }

  begin(): void {
    this.turn = rnd(0, Math.PI / 3);
    this.fresh = true;
  }

  frame(h: Holder, dt: number): void {
    const k = this.k;
    if (this.fresh) {
      // it closes round them: frost flies
      this.fresh = false;
      k.ripple(h.x, h.z, 0.4, 1.5, 0xdff6ff);
      this.shards(h, 5, 2.2);
    }
    const pop = popIn(this.age, 0.18);
    for (let j = 0; j < this.parts.length; j++) {
      const o = this.parts[j]!;
      o.position.set(h.x, h.y, h.z);
      o.rotation.y = this.turn;
      o.scale.set(pop, 0.85 + 0.15 * pop, pop);
    }
    // a glint on it now and then
    for (let n = this.due(1.6, dt); n > 0; n--) {
      const a = rnd(0, TAU);
      const p = k.puff('mote', h.x + Math.sin(a) * 0.68, h.y + rnd(0.5, 2.1), h.z + Math.cos(a) * 0.68, 0.5, 0.26, WHITE);
      p.fadeIn = 0.3;
      k.fire();
    }
  }

  end(h: Holder): void {
    if (!h.on) return;
    this.k.ripple(h.x, h.z, 0.5, 1.7, 0xdff6ff, 0.35);
    this.shards(h, 9, 4.5);
  }

  private shards(h: Holder, count: number, speed: number): void {
    const k = this.k;
    for (let j = 0; j < count; j++) {
      const a = rnd(0, TAU);
      const p = k.puff(j % 3 ? 'shard' : 'flake', h.x + Math.sin(a) * 0.5, h.y + rnd(0.5, 1.9), h.z + Math.cos(a) * 0.5, rnd(0.45, 0.75), rnd(0.22, 0.4), j % 2 ? 0xcfefff : WHITE);
      p.add = j % 3 === 0;
      p.vx = Math.sin(a) * rnd(0.5, 1) * speed;
      p.vy = rnd(0.5, 2.5);
      p.vz = Math.cos(a) * rnd(0.5, 1) * speed;
      p.g = 9;
      p.drag = 1.2;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-7, 7);
      k.fire();
    }
  }
}

/** 易傷, 裂盾, 水抗降低: a thin red ring beating at the feet and a small broken shield by them; more stacks, brighter. */
class FragileFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly ring: THREE.Mesh;
  private readonly badge: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.ring = k.flat(spriteGeometry('ring'), k.fragile[0]!);
    this.badge = k.bill(k.cell('broken'), k.icon, 5.2);
    this.parts = [this.ring, this.badge];
  }

  frame(h: Holder, _dt: number, time: number): void {
    const k = this.k;
    const level = Math.max(1, Math.min(3, Math.round(this.v)));
    this.ring.material = k.fragile[level - 1]!;
    this.ring.position.set(h.x, FLOOR + 0.02, h.z);
    this.ring.scale.setScalar(0.76 * RING * (1 + 0.04 * Math.sin(time * 5)));
    // by the feet, to the right as the camera sees it and a little towards it, clear of the body
    const out = 0.74;
    const near = 0.2;
    this.badge.position.set(h.x + k.rx * out - k.rz * near, h.y + 0.4, h.z + k.rz * out + k.rx * near);
    this.badge.scale.setScalar((0.34 + 0.07 * level) * h.big * popIn(this.age));
  }
}

/**
 * 光之引導 / 暗之驅逐: arrowheads running over the floor from the player to where the pull or the push will
 * leave them, and a ring there; redone every frame as they move.
 */
class BeaconFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly trail: THREE.Mesh;
  private readonly ring: THREE.Mesh;

  constructor(
    k: Kit,
    private readonly pull: boolean,
  ) {
    super(k);
    this.trail = k.flat(k.strip, k.trail[pull ? 0 : 2]!);
    this.ring = k.flat(spriteGeometry('ring'), k.landing[pull ? 0 : 1], 4.1);
    this.parts = [this.trail, this.ring];
  }

  frame(h: Holder, _dt: number, time: number): void {
    const k = this.k;
    const from = this.pull ? k.light : k.dark;
    if (!from) {
      this.show(false);
      return;
    }
    let [x, z] = beaconMove(h.x, h.z, this.pull, k.lightAt, k.darkAt, BEACON_DIST);
    if (k.arena) [x, z] = clampToArena(k.arena, x, z);
    const d = Math.hypot(x - h.x, z - h.z);
    this.trail.material = k.trail[(this.pull ? 0 : 2) + (h.mine ? 0 : 1)]!;
    const r = h.mine ? 0.62 : 0.5;
    this.ring.position.set(x, FLOOR + 0.01, z);
    this.ring.scale.setScalar(r * RING * (1 + 0.1 * Math.sin(time * 6)));
    // from just outside the feet to just short of the ring
    const len = d - 0.7 - r;
    this.trail.visible = len > 0.6;
    if (!this.trail.visible) return;
    const ux = (x - h.x) / d;
    const uz = (z - h.z) / d;
    this.trail.position.set(h.x + ux * 0.7, FLOOR, h.z + uz * 0.7);
    this.trail.rotation.z = Math.atan2(ux, uz) + Math.PI;
    this.trail.scale.set(h.mine ? 1.05 : 0.8, len, 1);
  }
}

/** The twins' colour marks: a soft ring at the feet in the colour, and now and then a flame or a snowflake. */
class ColourFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly ring: THREE.Mesh;

  constructor(
    k: Kit,
    private readonly blue: boolean,
  ) {
    super(k);
    this.ring = k.flat(spriteGeometry('halo'), k.aura[blue ? 1 : 0]);
    this.parts = [this.ring];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    this.ring.position.set(h.x, FLOOR, h.z);
    this.ring.scale.setScalar(0.72 * HALO * popIn(this.age) * (1 + 0.04 * Math.sin(time * 3 + h.phase)));
    for (let n = this.due(1.7, dt); n > 0; n--) {
      const a = rnd(0, TAU);
      const d = rnd(0.5, 0.85);
      if (this.blue) {
        const p = k.puff('flake', h.x + Math.sin(a) * d, 0.3, h.z + Math.cos(a) * d, rnd(0.8, 1.1), rnd(0.22, 0.32), Math.random() < 0.5 ? WHITE : 0x9fe6ff);
        p.vy = rnd(0.5, 0.9);
        p.spin = rnd(-2.5, 2.5);
        p.fadeIn = 0.2;
        k.fire();
      } else {
        const p = k.puff('flame', h.x + Math.sin(a) * d, 0.2, h.z + Math.cos(a) * d, rnd(0.5, 0.7), rnd(0.3, 0.42), Math.random() < 0.5 ? 0xffb060 : FIRE);
        p.vy = rnd(1.2, 2);
        p.size1 = 0.1;
        p.fadeIn = 0.15;
        k.fire();
      }
    }
  }
}

/** 以太: three orange embers circling the body, each trailing sparks. */
class AetherFx extends Fx {
  readonly parts: THREE.Mesh[] = [];
  private odd = false;

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    for (let n = this.due(26, dt); n > 0; n--) {
      this.odd = !this.odd;
      for (let j = 0; j < 3; j++) {
        const a = time * 2.7 + (j * TAU) / 3 + h.phase;
        const y = h.y + 1 + 0.5 * Math.sin(time * 1.5 + j * 2.1);
        // a hot dot that shrinks behind it, in a soft light
        const p = k.puff(this.odd ? 'dot' : 'glow', h.x + Math.sin(a) * 0.64, y, h.z + Math.cos(a) * 0.64, this.odd ? 0.5 : 0.3, this.odd ? 0.17 : 0.5, this.odd ? 0xffb24a : EMBER);
        p.size1 = this.odd ? 0.02 : 0.2;
        p.vy = 0.3;
        p.alpha = this.odd ? 1 : 0.6;
        p.fadeOut = 0.2;
        k.fire();
      }
    }
  }
}

/** 時隙: a cyan swirl turning at the feet, a brighter one winding the other way inside it. */
class WarpFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly outer: THREE.Mesh;
  private readonly inner: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.outer = k.flat(k.cell('swirl'), k.swirl);
    this.inner = k.flat(k.cell('swirl'), k.swirlInner, 4.1);
    this.parts = [this.outer, this.inner];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    const pop = popIn(this.age);
    this.outer.position.set(h.x, FLOOR, h.z);
    this.outer.rotation.z = time * 2.4;
    this.outer.scale.setScalar(0.92 * SWIRL * pop);
    this.inner.position.set(h.x, FLOOR + 0.01, h.z);
    this.inner.rotation.z = -time * 3.3;
    // mirrored, so that it winds the other way
    this.inner.scale.set(-0.55 * SWIRL * pop, 0.55 * SWIRL * pop, 1);
    for (let n = this.due(1.4, dt); n > 0; n--) {
      const a = rnd(0, TAU);
      const p = k.puff('mote', h.x + Math.sin(a) * 0.7, 0.15, h.z + Math.cos(a) * 0.7, 0.8, 0.2, RIFT);
      p.vy = 1.1;
      p.fadeIn = 0.2;
      k.fire();
    }
  }
}

/** 時之鑰: one tiny golden mote going round the head, all fight long. */
class KeyFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly mote: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.mote = k.bill(spriteGeometry('mote'), k.mote, 5.2);
    this.parts = [this.mote];
  }

  frame(h: Holder, _dt: number, time: number): void {
    const a = time * 1.7 + h.phase;
    this.mote.position.set(h.x + Math.sin(a) * 0.46, h.y + 1.72 + Math.sin(a * 2) * 0.05, h.z + Math.cos(a) * 0.46);
    this.mote.rotation.z = time * 0.8;
    this.mote.scale.setScalar((h.mine ? 0.34 : 0.27) * (1 + 0.18 * Math.sin(time * 9 + h.phase)));
  }
}

/** What WardFx and BubbleFx share: one ball with its own material of the shell shader. */
abstract class ShellFx extends Fx {
  readonly parts: THREE.Mesh[];
  /** how much of it shows: 1, or less when it is someone else's and those are turned down (from the snapshot) */
  dim = 1;
  protected readonly ball: THREE.Mesh;
  protected readonly mat: THREE.ShaderMaterial;
  protected readonly body: THREE.Color;
  protected readonly edge: THREE.Color;
  protected power = 0;
  protected flash = 0;
  protected fresh = true;

  constructor(k: Kit, order: number, hex: number) {
    super(k);
    this.mat = k.shell();
    this.mat.uniforms.uHex!.value = hex;
    this.body = this.mat.uniforms.uColor!.value as THREE.Color;
    this.edge = this.mat.uniforms.uEdge!.value as THREE.Color;
    this.ball = k.solid(new THREE.Mesh(k.ball, this.mat), order);
    this.parts = [this.ball];
  }

  begin(): void {
    this.power = 0;
    this.flash = 0.8;
    this.fresh = true;
  }

  /**
   * This frame's light: `light` its body and rim on an ordinary floor, then on a pale one; `want` how strong it
   * should be (it eases there); `flicker` what that is multiplied by this very frame.
   */
  protected shine(light: readonly THREE.Color[], want: number, dt: number, flicker = 1): void {
    const k = this.k;
    const u = this.mat.uniforms;
    const at = k.pale ? 2 : 0;
    // its colour at once when it appears, quickly when it changes (a gold ward taking over from a pale one)
    const ease = this.fresh ? 1 : Math.min(1, dt * 9);
    this.fresh = false;
    this.body.lerp(light[at]!, ease);
    this.edge.lerp(light[at + 1]!, ease);
    this.flash = Math.max(0, this.flash - dt * 4.5);
    // someone else's, turned down: fainter and plainer
    this.power += (want * (0.45 + 0.55 * this.dim) - this.power) * Math.min(1, dt * 7);
    u.uPower!.value = this.power * flicker;
    u.uDetail!.value = this.dim;
    u.uFlash!.value = this.flash;
  }
}

/**
 * A ward: a cover of light close round someone whose statuses protect them (what each status does is read
 * from shared/status.ts). Pale when they take less damage, fainter or stronger by how much less (10% to
 * 60%); crimson and beating when they cannot fall below 1 HP; gold, with motes rising, when nothing can hurt
 * them. Only the strongest of these shows. It flutters through its last second and a half.
 */
class WardFx extends ShellFx {
  /** from the snapshot: 1 takes less damage (its value: how much less, summed), 2 cannot fall, 3 cannot be hurt */
  kind = 1;
  private drawn = 0;

  constructor(k: Kit) {
    super(k, 4.6, 0);
  }

  begin(): void {
    super.begin();
    this.drawn = 0;
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    const kind = this.kind;
    // a stronger kind takes over (不動要塞 over 堅盾), or gives way again: a flash marks it
    if (this.drawn && kind !== this.drawn) this.flash = 1;
    this.drawn = kind;
    let want = 1;
    let swell = 1;
    if (kind === 1) want = 0.34 + 0.6 * clamp01((this.v - 0.1) / 0.5);
    else if (kind === 2) {
      // a heart beating: a beat and its echo
      const at = (time * 0.9) % 1;
      const beat = Math.max(Math.exp(-at * 10), at > 0.2 ? 0.7 * Math.exp(-(at - 0.2) * 10) : 0);
      want = 0.7 + 0.36 * beat;
      swell = 1 + 0.035 * beat;
    } else {
      want = 0.92 + 0.08 * Math.sin(time * 2.6);
      swell = 1.05;
      for (let n = this.due(2.2 * this.dim, dt); n > 0; n--) {
        const a = rnd(0, TAU);
        const p = k.puff('mote', h.x + Math.sin(a) * 0.52, h.y + rnd(0.2, 1.2), h.z + Math.cos(a) * 0.52, rnd(0.7, 1), rnd(0.16, 0.24), 0xffe9a0);
        p.vy = rnd(0.9, 1.5);
        p.fadeIn = 0.2;
        k.fire();
      }
    }
    // its last second and a half: it flutters
    const ending = this.left >= 0 && this.left < 1.5 * TICK_RATE;
    this.shine(k.wardLight[kind - 1]!, want, dt, ending ? 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(time * 21)) : 1);
    const pop = popIn(this.age, 0.25) * swell;
    this.ball.position.set(h.x, h.y + 0.98, h.z);
    this.ball.scale.set(0.6 * pop, 1.06 * (0.75 + 0.25 * pop), 0.6 * pop);
  }

  end(h: Holder): void {
    const k = this.k;
    if (!h.on || k.hush || !this.drawn) return;
    // it lets go: a breath of its light widening and gone
    const p = k.puff('wave', h.x, h.y + 0.98, h.z, 0.3, 1.5, WARD_LIGHT[this.drawn - 1]![0]);
    p.size1 = 2.3;
    p.alpha = 0.4 * this.dim;
    p.fadeOut = 0.2;
    k.fire();
  }
}

/**
 * Shield points (SnapPlayer.sh): a bubble round the character, a thin bright rim with a honeycomb drifting
 * over it and a glint. Stronger the more of their HP it is worth (a quarter and up: full); it lights up when
 * it takes a blow and goes with a soft pop.
 */
class BubbleFx extends ShellFx {
  private last = 0;

  constructor(k: Kit) {
    super(k, 4.7, 1);
  }

  begin(): void {
    super.begin();
    this.last = this.v;
  }

  frame(h: Holder, dt: number, time: number): void {
    // some of it was used up: it took a blow
    if (this.v < this.last - 0.003) this.flash = 1;
    this.last = this.v;
    this.shine(this.k.bubbleLight, 0.4 + 0.6 * clamp01(this.v / 0.25), dt);
    const pop = popIn(this.age, 0.25) * (1 + 0.012 * Math.sin(time * 2.3 + h.phase) + 0.03 * this.flash);
    this.ball.position.set(h.x, h.y + 0.96, h.z);
    this.ball.scale.set(0.95 * pop, 1.08 * pop, 0.95 * pop);
  }

  end(h: Holder): void {
    const k = this.k;
    if (!h.on || k.hush) return;
    const y = h.y + 0.96;
    let p = k.puff('wave', h.x, y, h.z, 0.32, 1.9, BUBBLE_LIGHT[0]);
    p.size1 = 2.9;
    p.alpha = 0.5 * this.dim;
    p.fadeOut = 0.15;
    k.fire();
    // and, for mine or with everything shown, a few of its cells drifting off
    for (let j = this.dim >= 1 ? 7 : 0; j > 0; j--) {
      const a = rnd(0, TAU);
      const up = rnd(-0.5, 0.9);
      const flat = Math.sqrt(1 - up * up);
      p = k.puff('hex', h.x + Math.sin(a) * flat, y + up, h.z + Math.cos(a) * flat, rnd(0.4, 0.6), rnd(0.24, 0.38), j % 2 ? BUBBLE_LIGHT[0] : BUBBLE_LIGHT[1]);
      p.vx = Math.sin(a) * flat * rnd(1.2, 2.6);
      p.vy = up * rnd(1.2, 2.6);
      p.vz = Math.cos(a) * flat * rnd(1.2, 2.6);
      p.size1 = 0.08;
      p.alpha = 0.85;
      p.drag = 2.5;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-4, 4);
      k.fire();
    }
  }
}

// ---------------------------------------------------------------- on enemies

/**
 * 電漿護盾: half a wall of hexagons standing in front of the boss, a bright line under it with a stroke out
 * from each end along the line between front and back, and arrowheads on the floor pointing in at it. It
 * thins out and loses hexagons as it is worn down, and flashes at every blow.
 */
class ShieldFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly wall: THREE.Mesh;
  private readonly foot: THREE.Mesh;
  private readonly heads: THREE.Mesh;
  private readonly wallMat: THREE.MeshBasicMaterial;
  private readonly footMat: THREE.MeshBasicMaterial;
  private readonly headMat: THREE.MeshBasicMaterial;
  /** the wall's colour at rest and under a blow, on a dark floor and on a pale one */
  private readonly cold = [new THREE.Color(SHIELD), new THREE.Color(0x35a8d8)];
  private readonly hot = [new THREE.Color(WHITE), new THREE.Color(0x00508c)];
  private geos: THREE.BufferGeometry[] = [];
  private r = 0;
  private count = 0;
  /** the most it has had, what it had a frame ago, how bright the last blow still is */
  private full = 1;
  private last = 0;
  private flash = 0;

  constructor(k: Kit) {
    super(k);
    // its own three (made once with it, kept for when the next shield comes): each shield fades by itself
    this.wallMat = k.atlas(SHIELD, 0.8, true);
    this.footMat = k.follow(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), 0xe8fdff, 0x1590c8, false);
    this.headMat = k.atlas(SHIELD, 0.9);
    const none = new THREE.BufferGeometry();
    this.wall = k.solid(new THREE.Mesh(none, this.wallMat), 5);
    this.foot = k.solid(new THREE.Mesh(none, this.footMat), 4.1);
    this.heads = k.solid(new THREE.Mesh(none, this.headMat), 4);
    this.geos.push(none);
    this.parts = [this.wall, this.foot, this.heads];
  }

  begin(h: Holder): void {
    const r = h.ring + SHIELD_OUT;
    if (r !== this.r) {
      this.dispose();
      this.r = r;
      this.geos = [shieldWall(r), shieldFoot(r), shieldHeads(r)];
      [this.wall.geometry, this.foot.geometry, this.heads.geometry] = this.geos as [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
      this.count = this.wall.geometry.index!.count / 12;
    }
    this.full = Math.max(1, this.v);
    this.last = this.v;
    this.flash = 1;
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    if (this.v > this.full) this.full = this.v;
    if (this.v < this.last) {
      this.flash = 1;
      this.chips(h, 4);
    }
    this.last = this.v;
    this.flash = Math.max(0, this.flash - dt * 4.5);
    const part = clamp01(this.v / this.full);
    for (let j = 0; j < this.parts.length; j++) {
      const m = this.parts[j]!;
      m.position.set(h.x, FLOOR, h.z);
      m.rotation.y = h.f;
    }
    // worn down: fainter, and with holes
    this.wall.geometry.setDrawRange(0, Math.ceil(this.count * (0.4 + 0.6 * part)) * 12);
    const base = (0.3 + 0.55 * part) * (0.9 + 0.1 * Math.sin(time * 3.1));
    this.wallMat.opacity = Math.min(1, (base + this.flash * 0.8) * popIn(this.age, 0.3));
    const floor = k.pale ? 1 : 0;
    this.wallMat.color.copy(this.cold[floor]!).lerp(this.hot[floor]!, this.flash);
    this.footMat.opacity = 0.75 + 0.25 * part + 0.2 * Math.sin(time * 4);
    // the arrowheads press in at it, again and again
    const pulse = (time * 0.9) % 1;
    this.heads.scale.setScalar(1 - 0.1 * pulse);
    this.headMat.opacity = 0.4 + 0.6 * Math.sin(Math.PI * pulse) ** 0.6;
  }

  end(h: Holder): void {
    if (!h.on) return;
    this.chips(h, 16);
    this.k.ripple(h.x, h.z, this.r * 0.8, this.r * 1.5, SHIELD, 0.45);
  }

  /** Hexagons knocked off the wall. */
  private chips(h: Holder, count: number): void {
    const k = this.k;
    for (let j = 0; j < count; j++) {
      const a = h.f + rnd(-1.4, 1.4);
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      const p = k.puff('hex', h.x + dx * this.r, rnd(0.5, 3.6), h.z + dz * this.r, rnd(0.35, 0.6), rnd(0.5, 0.9), j % 2 ? SHIELD : WHITE);
      p.vx = dx * rnd(1.5, 4.5);
      p.vy = rnd(-0.5, 2.5);
      p.vz = dz * rnd(1.5, 4.5);
      p.size1 = 0.15;
      p.drag = 2;
      p.rot = rnd(0, TAU);
      p.spin = rnd(-5, 5);
      k.fire();
    }
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    this.geos = [];
    this.r = 0;
  }
}

/** 待合體: a gold rune ring turning slowly round the boss, and a faint bubble over it. */
class SealedFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly rune: THREE.Mesh;
  private readonly bubble: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.rune = k.flat(spriteGeometry('rune'), k.sealRune);
    this.bubble = k.bill(spriteGeometry('wave'), k.bubble, 5);
    this.parts = [this.rune, this.bubble];
  }

  frame(h: Holder, _dt: number, time: number): void {
    const pop = popIn(this.age, 0.4);
    this.rune.position.set(h.x, FLOOR, h.z);
    this.rune.rotation.z = time * 0.25;
    this.rune.scale.setScalar((h.ring + 0.7) * RUNE * pop);
    const r = h.ring * 1.3;
    this.bubble.position.set(h.x, r * 0.9, h.z);
    this.bubble.scale.setScalar(r * WAVE * pop * (1 + 0.02 * Math.sin(time * 2)));
  }
}

/** The enrage cast: a red rune ring beating under the boss, dark red flames rising all round it. */
class EnrageFx extends Fx {
  readonly parts: THREE.Mesh[];
  private readonly rune: THREE.Mesh;

  constructor(k: Kit) {
    super(k);
    this.rune = k.flat(spriteGeometry('rune'), k.rageRune);
    this.parts = [this.rune];
  }

  frame(h: Holder, dt: number, time: number): void {
    const k = this.k;
    const r = h.ring + 1;
    const beat = 1 + 0.05 * Math.sin(time * 6.5);
    this.rune.position.set(h.x, FLOOR, h.z);
    this.rune.rotation.z = -time * 0.6;
    this.rune.scale.setScalar(r * RUNE * beat * popIn(this.age, 0.4));
    for (let n = this.due(54, dt); n > 0; n--) {
      const a = rnd(0, TAU);
      const d = h.ring * rnd(0.8, 1.12);
      // mostly dark red paint, with tongues of light among it: dark fire on any floor
      const dark = Math.random() < 0.8;
      const p = k.puff('flame', h.x + Math.sin(a) * d, rnd(0.1, 0.6), h.z + Math.cos(a) * d, dark ? rnd(0.7, 1.15) : rnd(0.45, 0.7), dark ? rnd(1.3, 2.5) : rnd(0.8, 1.4), dark ? (Math.random() < 0.5 ? 0x8a0606 : 0xb01208) : 0xff2a10);
      p.add = !dark;
      p.alpha = dark ? 0.92 : 0.55;
      p.vy = rnd(2.4, 5);
      p.size1 = 0.35;
      p.fadeIn = 0.12;
      p.fadeOut = 0.4;
      k.fire();
    }
  }
}

/**
 * A player's damage over time on an enemy: now and then something small on its body, sized to it, on the
 * side the camera sees. 裂鱗刺 drops of blood, 烈日灼燒 gold embers rising, 星蝕 violet stars twinkling, 毒牙箭
 * green drips, 灼燒咒 little flames; anything else that wears an enemy down, pale motes. Particles only. Its
 * value is how much of it shows: 1 when it is mine, less when it is someone else's and those are turned down.
 */
class DotFx extends Fx {
  readonly parts: THREE.Mesh[] = [];

  frame(h: Holder, dt: number): void {
    const k = this.k;
    const share = this.v;
    const key = this.key;
    let n = this.due(1.7 * share, dt);
    if (!n) return;
    // sized to the enemy: about twice as big on a boss as on one of its little helpers
    const big = 0.8 + 0.34 * h.ring;
    // about as tall as its ring is wide and half as much again
    const tall = Math.min(6.5, Math.max(1.4, h.ring * 1.5));
    // on the side of it the camera sees (any side, until the camera is known), not far from its middle: a
    // slim enemy in a wide ring has nothing out by its sides
    const towards = k.seen ? Math.atan2(k.camX - h.x, k.camZ - h.z) : rnd(0, TAU);
    const sx = Math.cos(towards);
    const sz = -Math.sin(towards);
    for (; n > 0; n--) {
      // a few together at one spot of its body: a spurt, a lick of fire, a cluster of stars
      const out = h.ring * 0.55;
      const across = h.ring * rnd(-0.3, 0.3);
      const x0 = h.x + Math.sin(towards) * out + sx * across;
      const y0 = tall * rnd(0.25, 0.72);
      const z0 = h.z + Math.cos(towards) * out + sz * across;
      // three of them; two when it is someone else's, turned down
      for (let j = share < 1 ? 1 : 0; j < 3; j++) {
        const off = (j - 1) * rnd(0.2, 0.38) * big;
        const x = x0 + sx * off;
        const z = z0 + sz * off;
        const pick = j === 1;
        let p: Puff;
        switch (key) {
          case 'bleed':
            // drops, one after another from the same wound
            p = k.puff('drop', x0 + sx * off * 0.3, y0, z0 + sz * off * 0.3, rnd(0.6, 0.85), rnd(0.3, 0.42) * big, pick ? 0xff3048 : 0xa80a18);
            p.add = false;
            p.delay = j * 0.09;
            p.vy = -0.2;
            p.g = 5.5;
            p.size1 = 0.2 * big;
            p.fadeIn = 0.08;
            p.fadeOut = 0.75;
            break;
          case 'sunBurn':
            p = k.puff(pick ? 'spark' : 'mote', x, y0 + rnd(-0.2, 0.2) * big, z, rnd(0.7, 1), rnd(0.3, 0.46) * big, pick ? 0xfff2b0 : 0xffd75a);
            p.delay = j * 0.07;
            p.vy = rnd(0.7, 1.5);
            p.spin = rnd(-3, 3);
            p.size1 = 0.08;
            p.fadeIn = 0.15;
            break;
          case 'starRot':
            p = k.puff('spark', x, y0 + rnd(-0.35, 0.35) * big, z, rnd(0.5, 0.8), rnd(0.3, 0.5) * big, pick ? 0xe9e0ff : 0xb9a4ff);
            p.delay = j * 0.13;
            p.rot = rnd(0, TAU);
            p.spin = rnd(-1.5, 1.5);
            p.size1 = p.size * 0.6;
            p.fadeIn = 0.35;
            p.fadeOut = 0.45;
            break;
          case 'venom':
            p = k.puff('drop', x, y0 + rnd(-0.15, 0.15) * big, z, rnd(0.8, 1.05), rnd(0.26, 0.38) * big, pick ? 0xa8f070 : 0x4fd838);
            p.add = false;
            p.delay = j * 0.12;
            p.vy = -0.1;
            p.g = 3;
            p.size1 = 0.17 * big;
            p.fadeIn = 0.1;
            p.fadeOut = 0.75;
            break;
          case 'scorch':
            p = k.puff('flame', x, y0, z, rnd(0.45, 0.65), (pick ? 0.62 : 0.44) * big, pick ? 0xffd070 : 0xff7a2a);
            p.delay = j * 0.04;
            p.vy = rnd(1.1, 1.9);
            p.size1 = 0.14;
            p.fadeIn = 0.12;
            p.fadeOut = 0.45;
            break;
          default:
            p = k.puff('mote', x, y0 + rnd(-0.3, 0.3) * big, z, rnd(0.6, 0.9), rnd(0.28, 0.4) * big, pick ? WHITE : 0xe0b8ff);
            p.delay = j * 0.1;
            p.vy = 0.4;
            p.fadeIn = 0.25;
        }
        p.alpha = 0.55 + 0.45 * share;
        k.fire();
      }
    }
  }
}

// ---------------------------------------------------------------- which status draws what

type Key =
  | 'nisiA'
  | 'nisiB'
  | 'decreeA'
  | 'decreeB'
  | 'water'
  | 'bolt'
  | 'sphere'
  | 'heavy'
  | 'throttle'
  | 'frozen'
  | 'fragile'
  | 'lightPull'
  | 'darkPush'
  | 'red'
  | 'blue'
  | 'aether'
  | 'warp'
  | 'timeKey'
  | 'plasma'
  | 'sealed'
  | 'enrage'
  // the players' own (v0.9.1): what protects them, and what of theirs wears an enemy down
  | 'ward'
  | 'bubble'
  | 'bleed'
  | 'sunBurn'
  | 'starRot'
  | 'venom'
  | 'scorch'
  | 'dot';

/** What a player's status is drawn as (everything else is left to the HUD). */
const ON_PLAYERS: Partial<Record<StatusId, Key>> = {
  nisiA: 'nisiA',
  nisiB: 'nisiB',
  decreeA: 'decreeA',
  decreeB: 'decreeB',
  water: 'water',
  bolt: 'bolt',
  sphere: 'sphere',
  heavy: 'heavy',
  throttle: 'throttle',
  frozen: 'frozen',
  vuln: 'fragile',
  crack: 'fragile',
  waterDown: 'fragile',
  lightPull: 'lightPull',
  darkPush: 'darkPush',
  red: 'red',
  blue: 'blue',
  aether: 'aether',
  warp: 'warp',
  timeKey: 'timeKey',
};
/** On an enemy: the mechanics', and the players' damage over time (those with a look of their own; any other gets the plain one). */
const ON_FOES: Partial<Record<StatusId, Key>> = { plasma: 'plasma', sealed: 'sealed', bleed: 'bleed', sunBurn: 'sunBurn', starRot: 'starRot', venom: 'venom', scorch: 'scorch' };
/** by the status's index in a snapshot */
const PLAYER_KEY: (Key | undefined)[] = STATUS_IDS.map((id) => ON_PLAYERS[id]);
const FOE_KEY: (Key | undefined)[] = STATUS_IDS.map((id) => ON_FOES[id] ?? (STATUS[id].dot ? 'dot' : undefined));
/** damage over time (on an enemy it is a player's: the snapshot says whose) */
const IS_DOT: boolean[] = STATUS_IDS.map((id) => !!STATUS[id].dot);
/**
 * What a good status does for whoever wears it, read from shared/status.ts so that new ones are picked up:
 * 3 nothing can hurt them, 2 they cannot fall below 1 HP, 1 they take less damage (WARD_MIT: how much less).
 * Something that holds them fast and happens to shield them (岩牢) is no ward.
 */
const WARD_KIND: number[] = STATUS_IDS.map((id) => (!STATUS[id].good ? 0 : STATUS[id].invuln ? 3 : STATUS[id].floor ? 2 : STATUS[id].mit ? 1 : 0));
const WARD_MIT: number[] = STATUS_IDS.map((id) => (STATUS[id].good ? (STATUS[id].mit ?? 0) : 0));
const VULN = STATUS_IDS.indexOf('vuln');
const RESONANCE = STATUS_IDS.indexOf('resonance');
/** the pictures over a head, in the order they stand in their row */
const ROW: readonly Key[] = ['nisiA', 'nisiB', 'decreeA', 'decreeB', 'water', 'bolt', 'sphere', 'heavy'];

/**
 * The boss mechanics' statuses drawn on the characters and bosses themselves (v0.9: as HUD icons only,
 * players could not judge what was on them). Small things on or round one character: rings at the feet,
 * pictures over the head, a hoop, a block of ice, arrowheads to where a pull will leave them; on bosses a
 * shield, a seal, lightning between two that resonate, the fire of an enrage. Never an area on the floor:
 * those are the boss's attacks (telegraphs.ts).
 *
 * sync() takes every snapshot, update() draws every frame. `where` must give a foe's facing (`f`) for
 * 電漿護盾 to stand on the right side (the snapshot's is used when it is left out) and may give a player's
 * height off the ground (`y`). With `arena`, where 終焉之言 will leave a player is kept on the floor as the
 * simulation keeps it. The group must hang straight from the scene (unturned, unscaled).
 *
 * Every material is made once (in the Kit, or with a pooled status) and lives until dispose(): a status
 * coming and going makes and throws away nothing, so no shader is ever built in the middle of a fight.
 *
 * v0.9.1 adds the players' own: a ward on whoever is protected by a status (WardFx), a bubble on whoever
 * has shield points (BubbleFx), marks on an enemy for each damage over time on it (DotFx). `others` turns
 * down those that are not mine.
 */
export class StatusFx {
  readonly group: THREE.Group;
  /**
   * How much is drawn of the wards, bubbles and damage-over-time marks that belong to players other than me (a
   * ward or a bubble to who wears it, a mark to who put it on the enemy): 1 everything, 0.4 simpler (fainter,
   * plainer, fewer particles), 0 nothing. Mine always show in full, and the mechanics' statuses are never
   * touched by it. Read at every sync().
   */
  others = 1;
  private readonly kit: Kit;
  /** everyone the last snapshot listed: by id, and in a row to go through every frame */
  private readonly holders = new Map<string, Holder>();
  private readonly everyone: Holder[] = [];
  /** statuses not in use, by what they draw, and every one ever made */
  private readonly spare = new Map<Key, Fx[]>();
  private readonly all: Fx[] = [];
  private readonly raging = new Set<string>();
  /** who holds 判決印 α and β, as of the last snapshot and of this one */
  private readonly held: [string | null, string | null] = [null, null];
  private readonly holds: [string | null, string | null] = [null, null];
  /** marks that changed hands, waiting for the next frame to flash */
  private readonly passes: { from: string; to: string; beta: boolean }[] = [];
  /** the enemies that resonate, this frame */
  private readonly linked: Holder[] = [];
  private gen = 0;
  private strokes = 0;
  /** `others` as the last snapshot was read with, and my place in that snapshot's list of players */
  private shared = 1;
  private me = -1;

  constructor(vfx: Vfx, arena: Arena | null = null) {
    this.kit = new Kit(vfx, arena);
    this.group = this.kit.group;
  }

  // ------------------------------------------------------------------ every snapshot

  /** Who has what now (players and enemies). */
  sync(s: Snapshot, meId: string): void {
    const gen = ++this.gen;
    const k = this.kit;
    const others = clamp01(this.others);
    // turned down since the last snapshot: what goes for that goes quietly
    k.hush = others !== this.shared;
    this.shared = others;
    this.me = -1;
    for (let j = 0; j < s.p.length; j++) if (s.p[j]!.i === meId) this.me = j;
    this.holds[0] = this.holds[1] = null;
    for (const p of s.p) {
      const h = this.holder(p.i, false, gen);
      h.sx = p.x;
      h.sz = p.z;
      h.sf = p.f;
      h.mine = p.i === meId;
      h.crowded = false;
      // the fallen carry nothing (the simulation takes their marks off)
      if (p.d !== 1) {
        // what protects them: the strongest kind, how much damage the lesser ones take off, how long it lasts
        let kind = 0;
        let less = 0;
        let left = 0;
        if (p.st) {
          for (const st of p.st) {
            this.note(h, st, gen);
            const w = WARD_KIND[st[0]];
            if (!w) continue;
            less += WARD_MIT[st[0]]!;
            // as long as the last of its kind (−1: no end)
            if (w > kind) {
              kind = w;
              left = st[1];
            } else if (w === kind && left >= 0) left = st[1] < 0 ? -1 : Math.max(left, st[1]);
          }
        }
        const share = h.mine ? 1 : others;
        if (share > 0) {
          if (kind) {
            const ward = this.keep(h, 'ward', left, less, gen) as WardFx;
            ward.kind = kind;
            ward.dim = share;
          }
          if (p.sh > 0) (this.keep(h, 'bubble', -1, p.sh / Math.max(1, p.mh), gen) as BubbleFx).dim = share;
        }
      }
      this.sweep(h, gen);
    }
    k.light = k.dark = null;
    for (const e of s.e) {
      const h = this.holder(e.i, true, gen);
      h.sx = e.x;
      h.sz = e.z;
      h.sf = e.f;
      h.ring = FOES[e.kd].ring;
      h.res = 0;
      if (e.g === 1 || e.hp <= 0) this.raging.delete(e.i);
      else {
        if (e.st) for (const st of e.st) this.note(h, st, gen);
        if (this.raging.has(e.i)) this.keep(h, 'enrage', -1, 0, gen);
        if (e.kd === 'lightBeacon') k.light = h;
        else if (e.kd === 'darkBeacon') k.dark = h;
      }
      this.sweep(h, gen);
    }
    // whoever the snapshot no longer lists
    for (let j = this.everyone.length - 1; j >= 0; j--) {
      const h = this.everyone[j]!;
      if (h.seen === gen) continue;
      this.sweep(h, gen);
      this.everyone.splice(j, 1);
      this.holders.delete(h.id);
      this.raging.delete(h.id);
    }
    // a telegraph's own marker over a head (a stack's arrow, a bomb, a buster's shield): the row makes room
    if (s.tg) {
      for (const t of s.tg) {
        const kind = t.s[0];
        if (!t.o || t.z || kind === 'f' || kind === 'b' || kind === 'n') continue;
        const h = this.holders.get(t.o);
        if (h) h.crowded = true;
      }
    }
    for (let j = 0; j < this.everyone.length; j++) {
      const h = this.everyone[j]!;
      if (!h.foe && h.list.length) this.arrange(h);
    }
    // a mark that changed hands: a flash from the one to the other, at the next frame
    for (let b = 0; b < 2; b++) {
      const was = this.held[b]!;
      const now = this.holds[b]!;
      if (was && now && was !== now && this.passes.length < 4) this.passes.push({ from: was, to: now, beta: b === 1 });
      this.held[b] = now;
    }
    k.hush = false;
  }

  /** An enemy began (or stopped) casting its enrage. */
  enrage(id: string, on: boolean): void {
    if (on) this.raging.add(id);
    else this.raging.delete(id);
    const h = this.holders.get(id);
    if (!h) return;
    if (on) this.keep(h, 'enrage', -1, 0, this.gen);
    else this.drop(h, 'enrage');
  }

  private holder(id: string, foe: boolean, gen: number): Holder {
    let h = this.holders.get(id);
    if (!h) {
      h = { id, foe, seen: gen, fx: new Map(), list: [], sx: 0, sz: 0, sf: 0, ring: 0, res: 0, mine: false, crowded: false, on: false, x: 0, y: 0, z: 0, f: 0, big: 1, top: HEAD, ox: 0, oz: 0, phase: Math.random() * TAU };
      this.holders.set(id, h);
      this.everyone.push(h);
    }
    h.seen = gen;
    return h;
  }

  /** One status of a snapshot. */
  private note(h: Holder, st: SnapStatus, gen: number): void {
    const key = (h.foe ? FOE_KEY : PLAYER_KEY)[st[0]];
    if (!key) {
      if (h.foe && st[0] === RESONANCE) h.res = Math.max(1, st[2]);
      return;
    }
    if (h.foe && IS_DOT[st[0]]) {
      // a player's damage over time: whose it is says how much of it shows (several of one kind: the most)
      const share = st[3] === undefined || st[3] === this.me ? 1 : this.shared;
      if (share > 0) this.keep(h, key, st[1], share, gen);
      return;
    }
    // 易傷 counts its stacks; 裂盾 and 水抗降低 are one
    this.keep(h, key, st[1], key === 'fragile' ? (st[0] === VULN ? Math.max(1, st[2]) : 1) : st[2], gen);
    if (key === 'nisiA') this.holds[0] = h.id;
    else if (key === 'nisiB') this.holds[1] = h.id;
  }

  private keep(h: Holder, key: Key, left: number, v: number, gen: number): Fx {
    let fx = h.fx.get(key);
    if (!fx) {
      fx = this.spare.get(key)?.pop() ?? this.make(key);
      fx.age = 0;
      fx.left = fx.most = left;
      fx.v = v;
      fx.seen = gen;
      h.fx.set(key, fx);
      h.list.push(fx);
      fx.begin(h);
      return fx;
    }
    if (fx.seen === gen) {
      // twice in one snapshot (易傷 and 裂盾 together): the stronger counts
      fx.v = Math.max(fx.v, v);
      fx.left = Math.max(fx.left, left);
    } else {
      fx.v = v;
      fx.left = left;
      fx.seen = gen;
    }
    fx.most = Math.max(fx.most, fx.left);
    return fx;
  }

  /** Takes off what the snapshot no longer lists. */
  private sweep(h: Holder, gen: number): void {
    for (let j = h.list.length - 1; j >= 0; j--) if (h.list[j]!.seen !== gen) this.drop(h, h.list[j]!.key);
  }

  private drop(h: Holder, key: Key): void {
    const fx = h.fx.get(key);
    if (!fx) return;
    h.fx.delete(key);
    h.list.splice(h.list.indexOf(fx), 1);
    fx.end(h);
    fx.show(false);
    let list = this.spare.get(key);
    if (!list) this.spare.set(key, (list = []));
    list.push(fx);
  }

  private make(key: Key): Fx {
    const k = this.kit;
    let fx: Fx;
    switch (key) {
      case 'nisiA':
      case 'nisiB':
        fx = new MarkFx(k, key === 'nisiB');
        break;
      case 'decreeA':
      case 'decreeB':
        fx = new DecreeFx(k, key === 'decreeB');
        break;
      case 'water':
      case 'bolt':
      case 'sphere':
        fx = new OrbFx(k, key === 'water' ? 0 : key === 'bolt' ? 1 : 2);
        break;
      case 'heavy':
        fx = new HeavyFx(k);
        break;
      case 'throttle':
        fx = new ThrottleFx(k);
        break;
      case 'frozen':
        fx = new FrozenFx(k);
        break;
      case 'fragile':
        fx = new FragileFx(k);
        break;
      case 'lightPull':
      case 'darkPush':
        fx = new BeaconFx(k, key === 'lightPull');
        break;
      case 'red':
      case 'blue':
        fx = new ColourFx(k, key === 'blue');
        break;
      case 'aether':
        fx = new AetherFx(k);
        break;
      case 'warp':
        fx = new WarpFx(k);
        break;
      case 'timeKey':
        fx = new KeyFx(k);
        break;
      case 'plasma':
        fx = new ShieldFx(k);
        break;
      case 'sealed':
        fx = new SealedFx(k);
        break;
      case 'enrage':
        fx = new EnrageFx(k);
        break;
      case 'ward':
        fx = new WardFx(k);
        break;
      case 'bubble':
        fx = new BubbleFx(k);
        break;
      case 'bleed':
      case 'sunBurn':
      case 'starRot':
      case 'venom':
      case 'scorch':
      case 'dot':
        fx = new DotFx(k);
        break;
    }
    fx.key = key;
    this.all.push(fx);
    return fx;
  }

  /**
   * The row over a head: the mark's seal, the judgement's place, an orb, the weight, side by side; the
   * judgement's place goes round the seal when it is the right one. Whether a judgement is met is decided
   * here too.
   */
  private arrange(h: Holder): void {
    const mark = (h.fx.get('nisiA') ?? h.fx.get('nisiB')) as MarkFx | undefined;
    let n = 0;
    for (const key of ROW) {
      const fx = h.fx.get(key);
      if (!fx) continue;
      if (fx instanceof DecreeFx) {
        fx.state = !mark ? 0 : mark.beta === fx.beta ? 1 : 2;
        if (mark && fx.state === 1) {
          fx.slot = mark.slot;
          continue;
        }
      }
      fx.slot = n++;
    }
    for (const key of ROW) {
      const fx = h.fx.get(key);
      if (!fx) continue;
      const i = fx.slot;
      // a telegraph's marker in the middle: to its right, to its left, further right, further left
      fx.tx = h.crowded ? (i % 2 ? -1 : 1) * (ASIDE + Math.floor(i / 2) * GAP) : (i - (n - 1) / 2) * GAP;
      if (fx.age === 0) fx.dx = fx.tx;
    }
  }

  // ------------------------------------------------------------------ every frame

  /** `where(id)`: where a player or an enemy is drawn now (null: not on screen); dt and time in seconds. */
  update(dt: number, time: number, where: Where): void {
    const k = this.kit;
    k.tick(time);
    // the beacons first: the pulled and the pushed are drawn against them
    if (k.light) this.spot(k.light, k.lightAt, where);
    if (k.dark) this.spot(k.dark, k.darkAt, where);
    this.linked.length = 0;
    const ease = Math.min(1, dt * 10);
    for (let j = 0; j < this.everyone.length; j++) {
      const h = this.everyone[j]!;
      const list = h.list;
      if (!list.length && !h.res) continue;
      if (!this.place(h, where)) {
        for (let i = 0; i < list.length; i++) list[i]!.show(false);
        continue;
      }
      if (h.res) this.linked.push(h);
      if (!list.length) continue;
      k.raise(h, time);
      for (let i = 0; i < list.length; i++) {
        const fx = list[i]!;
        fx.dx += (fx.tx - fx.dx) * ease;
        fx.show(true);
        fx.frame(h, dt, time);
        fx.age += dt;
      }
    }
    // 共鳴: lightning between the two that carry it
    for (let j = 0; j + 1 < this.linked.length; j += 2) this.lightning(this.linked[j]!, this.linked[j + 1]!, dt);
    for (let j = 0; j < this.passes.length; j++) this.handOver(this.passes[j]!, where, time);
    this.passes.length = 0;
  }

  private place(h: Holder, where: Where): boolean {
    const p = where(h.id);
    h.on = p !== null;
    if (!p) return false;
    h.x = p.x;
    h.z = p.z;
    h.y = p.y ?? 0;
    h.f = p.f ?? h.sf;
    return true;
  }

  /** Where a beacon stands (as drawn, or as the snapshot had it). */
  private spot(b: Holder, at: [number, number], where: Where): void {
    const p = where(b.id);
    at[0] = p ? p.x : b.sx;
    at[1] = p ? p.z : b.sz;
  }

  /** Jagged lightning from one boss to the other, struck anew many times a second: more stacks, more of it. */
  private lightning(a: Holder, b: Holder, dt: number): void {
    const k = this.kit;
    const stacks = Math.min(8, Math.max(a.res, b.res));
    const gap = Math.hypot(b.x - a.x, b.z - a.z);
    const from = a.ring * 0.5;
    const span = gap - from - b.ring * 0.5;
    this.strokes = Math.min(3, this.strokes + (6 + stacks * 2) * dt * k.thin);
    if (span < 0.5) return;
    const ux = (b.x - a.x) / gap;
    const uz = (b.z - a.z) / gap;
    // the atlas's bolt is a fine stroke in its square: a broad square makes it thick and shows its zigzag
    const wide = 0.95 + 0.2 * stacks;
    for (; this.strokes >= 1; this.strokes--) {
      const pieces = Math.max(2, Math.min(8, Math.round(span / 2.6)));
      const life = rnd(0.06, 0.13);
      const height = rnd(1.6, 2.8);
      let px = a.x + ux * from;
      let py = height;
      let pz = a.z + uz * from;
      for (let j = 1; j <= pieces; j++) {
        // from knee to knee: each knee a little off the straight line, the last one on it
        const along = from + (span * j) / pieces;
        const side = j === pieces ? 0 : rnd(-1, 1) * (0.5 + 0.06 * stacks);
        const qx = a.x + ux * along - uz * side;
        const qy = j === pieces ? height : height + rnd(-0.7, 0.7);
        const qz = a.z + uz * along + ux * side;
        const len = Math.hypot(qx - px, qy - py, qz - pz);
        for (let layer = 0; layer < 2; layer++) {
          // a violet stroke, and a white one in it
          const w = layer ? wide * 0.55 : wide;
          const p = k.puff(layer && j % 2 ? 'fork' : 'bolt', (px + qx) / 2, (py + qy) / 2, (pz + qz) / 2, life, w, layer ? WHITE : 0xd9a6ff);
          p.mode = 'stretch';
          p.stretch = Math.max(0.6, (len * 1.14) / w);
          p.vx = ((qx - px) / len) * 0.5;
          p.vy = ((qy - py) / len) * 0.5;
          p.vz = ((qz - pz) / len) * 0.5;
          p.alpha = layer ? 0.9 : 0.8;
          p.fadeOut = 0.4;
          k.fire();
        }
        px = qx;
        py = qy;
        pz = qz;
      }
      // it bites into both of them
      for (let end = 0; end < 2; end++) {
        const d = end ? gap - b.ring * 0.5 : from;
        const p = k.puff('spark', a.x + ux * d, height, a.z + uz * d, life + 0.05, 1 + 0.15 * stacks, end ? 0xe9c8ff : WHITE);
        p.rot = rnd(0, TAU);
        k.fire();
      }
    }
  }

  /**
   * 判決印 changed hands: a line of light from the one to the other, on the floor from ring to ring and over
   * their heads from seal to seal (between two who touch, their bodies would hide one at chest height), the
   * seal flying over, a flash where it lands.
   */
  private handOver(pass: { from: string; to: string; beta: boolean }, where: Where, time: number): void {
    const k = this.kit;
    const a = this.holders.get(pass.from);
    const b = this.holders.get(pass.to);
    if (!a || !b) return;
    // where the two are (as drawn, or as the snapshot had them) and where the rows over their heads are
    for (let j = 0; j < 2; j++) {
      const h = j ? b : a;
      if (!this.place(h, where)) {
        h.x = h.sx;
        h.z = h.sz;
        h.y = 0;
      }
      k.raise(h, time);
    }
    const color = pass.beta ? BETA : ALPHA;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.max(0.3, Math.hypot(dx, dz));
    const hx0 = a.x + a.ox;
    const hz0 = a.z + a.oz;
    const hx1 = b.x + b.ox;
    const hz1 = b.z + b.oz;
    for (let layer = 0; layer < 2; layer++) {
      const w = layer ? 0.22 : 0.6;
      let p = k.puff('streak', (a.x + b.x) / 2, FLOOR + 0.03 + layer * 0.01, (a.z + b.z) / 2, layer ? 0.3 : 0.45, w, layer ? WHITE : color);
      p.mode = 'flat';
      p.stretch = Math.max(2.5, (len * 1.6) / w);
      p.rot = Math.atan2(dx, dz) + Math.PI;
      p.fadeOut = 0.2;
      k.fire();
      p = k.puff('streak', (hx0 + hx1) / 2, (a.top + b.top) / 2, (hz0 + hz1) / 2, layer ? 0.26 : 0.38, w * 0.8, layer ? WHITE : color);
      p.mode = 'stretch';
      p.stretch = Math.max(2.5, (len * 1.5) / (w * 0.8));
      p.vx = (dx / len) * 0.5;
      p.vz = (dz / len) * 0.5;
      p.fadeOut = 0.2;
      k.fire();
    }
    // the seal flies over: a bright head and its tail
    const t = 0.16;
    for (let j = 0; j < 10; j++) {
      const p = k.puff(j ? 'glow' : 'spark', hx0, a.top, hz0, t, j ? 0.55 - j * 0.035 : 1, j % 2 ? color : WHITE);
      p.delay = j * 0.014;
      p.vx = (hx1 - hx0) / t;
      p.vy = (b.top - a.top) / t;
      p.vz = (hz1 - hz0) / t;
      p.size1 = 0.15;
      p.fadeOut = 0.8;
      k.fire();
    }
    // and lands
    let p = k.puff('flare', hx1, b.top, hz1, 0.3, 1.2, WHITE);
    p.delay = t;
    p.size1 = 2.4;
    p.fadeOut = 0.2;
    k.fire();
    p = k.puff('ring', hx1, b.top, hz1, 0.35, 0.5, color);
    p.delay = t;
    p.size1 = 2;
    p.fadeOut = 0.3;
    k.fire();
    k.ripple(a.x, a.z, CONTACT, CONTACT * 0.5, color, 0.3);
    k.ripple(b.x, b.z, 0.3, CONTACT * 1.5, color, 0.45);
    k.ripple(b.x, b.z, 0.2, CONTACT * 1.1, WHITE, 0.3);
  }

  dispose(): void {
    for (const fx of this.all) fx.dispose();
    this.all.length = 0;
    this.holders.clear();
    this.everyone.length = 0;
    this.spare.clear();
    this.raging.clear();
    this.passes.length = 0;
    this.linked.length = 0;
    this.kit.dispose();
  }
}
