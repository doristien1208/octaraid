import * as THREE from 'three';

/**
 * The effect sprites (v0.9), drawn in code on one canvas: white shapes on nothing, tinted by whatever draws
 * them (section 八: effects are made in code; nothing is downloaded). 8 × 4 cells of 128 px; every shape
 * keeps inside a 56 px radius so neighbours do not bleed into each other when the texture is seen small.
 * A sprite's "up" is the top of its cell.
 */
export const SPRITES = [
  'glow', // a soft ball of light
  'dot', // a disc with a soft rim
  'spark', // a four-point star
  'streak', // a tapered line, upright
  'smoke', // a lumpy cloud
  'ring', // a thin ring
  'wave', // a thick ring, soft inside: a shock wave
  'shard', // a splinter (ice, glass, light)
  'flame', // a tongue of fire
  'drop', // a droplet
  'chunk', // a lump of rock
  'flake', // a six-armed crystal
  'bolt', // a jagged stroke of lightning, upright
  'fork', // lightning that splits
  'mote', // a tiny twinkle
  'plus', // a cross (healing)
  'feather',
  'rune', // a magic circle
  'crack', // cracks running out from the middle (a mark left on the floor)
  'scorch', // a burnt patch
  'frost', // a patch of rime
  'reticle', // a target: something lands here
  'chevron', // an arrowhead, pointing up
  'puff', // a low cloud of dust
  'hex', // a hexagon (shields)
  'arc', // a crescent (a slash)
  'gear', // a cog (the clockwork bosses)
  'square', // a square outline (the electrified floor)
  'halo', // a broad soft ring
  'beam', // a column of light, bright at its foot
  'flare', // a lens flare
  'debris', // a scatter of small bits
] as const;
export type Sprite = (typeof SPRITES)[number];

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
const CELL = 128;
const INDEX = new Map<Sprite, number>(SPRITES.map((s, k) => [s, k]));

export function spriteIndex(s: Sprite): number {
  return INDEX.get(s) ?? 0;
}

/** Where a sprite sits in the texture: [u0, v0, u1, v1] with v up (the canvas is flipped on upload). */
export function spriteRect(s: Sprite): [number, number, number, number] {
  const k = spriteIndex(s);
  const col = k % ATLAS_COLS;
  const row = Math.floor(k / ATLAS_COLS);
  return [col / ATLAS_COLS, 1 - (row + 1) / ATLAS_ROWS, (col + 1) / ATLAS_COLS, 1 - row / ATLAS_ROWS];
}

/** A small seeded generator, so the hand-made shapes come out the same every time. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;
const W = 'rgba(255,255,255,';

function radial(c: Ctx, r: number, stops: [number, number][], x = 0, y = 0): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  for (const [at, a] of stops) g.addColorStop(at, `${W}${a})`);
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function poly(c: Ctx, pts: [number, number][], fill: string): void {
  c.beginPath();
  pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

function stroke(c: Ctx, pts: [number, number][], w: number, a = 1, blur = 0): void {
  c.beginPath();
  pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.lineWidth = w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = `${W}${a})`;
  c.shadowColor = `${W}0.9)`;
  c.shadowBlur = blur;
  c.stroke();
  c.shadowBlur = 0;
}

function circle(c: Ctx, r: number, w: number, a = 1, blur = 0): void {
  c.beginPath();
  c.arc(0, 0, r, 0, Math.PI * 2);
  c.lineWidth = w;
  c.strokeStyle = `${W}${a})`;
  c.shadowColor = `${W}0.9)`;
  c.shadowBlur = blur;
  c.stroke();
  c.shadowBlur = 0;
}

/** A zigzag from the top of the cell to the bottom. */
function zigzag(r: () => number, sway: number, steps = 7): [number, number][] {
  const pts: [number, number][] = [[(r() - 0.5) * 10, -56]];
  for (let k = 1; k < steps; k++) pts.push([(r() - 0.5) * sway * 2, -56 + (112 * k) / steps + (r() - 0.5) * 6]);
  pts.push([(r() - 0.5) * 10, 56]);
  return pts;
}

const DRAW: Record<Sprite, (c: Ctx) => void> = {
  glow: (c) => radial(c, 60, [[0, 1], [0.18, 0.75], [0.45, 0.28], [0.75, 0.07], [1, 0]]),
  dot: (c) => radial(c, 56, [[0, 1], [0.6, 1], [0.82, 0.35], [1, 0]]),
  spark: (c) => {
    c.globalCompositeOperation = 'lighter';
    for (const a of [0, Math.PI / 2]) {
      c.save();
      c.rotate(a);
      c.scale(0.1, 1);
      radial(c, 56, [[0, 1], [0.3, 0.85], [1, 0]]);
      c.restore();
    }
    radial(c, 22, [[0, 1], [0.4, 0.6], [1, 0]]);
  },
  streak: (c) => {
    c.save();
    c.scale(0.13, 1);
    radial(c, 57, [[0, 1], [0.35, 0.8], [1, 0]]);
    c.restore();
  },
  smoke: (c) => {
    const r = rng(11);
    for (let k = 0; k < 9; k++) {
      const a = r() * Math.PI * 2;
      const d = r() * 24;
      radial(c, 20 + r() * 14, [[0, 0.42], [0.55, 0.26], [1, 0]], Math.cos(a) * d, Math.sin(a) * d);
    }
  },
  ring: (c) => circle(c, 48, 5, 1, 5),
  wave: (c) => radial(c, 60, [[0, 0], [0.5, 0.0], [0.72, 0.35], [0.86, 1], [0.93, 0.6], [1, 0]]),
  shard: (c) => {
    poly(c, [[2, -56], [13, -6], [5, 56], [-10, -2]], `${W}1)`);
    poly(c, [[2, -56], [13, -6], [5, 56], [3, 0]], `${W}0.62)`);
  },
  flame: (c) => {
    c.beginPath();
    c.moveTo(0, -56);
    c.bezierCurveTo(26, -18, 34, 16, 0, 54);
    c.bezierCurveTo(-34, 16, -20, -14, 0, -56);
    const g = c.createRadialGradient(0, 22, 2, 0, 12, 52);
    g.addColorStop(0, `${W}1)`);
    g.addColorStop(0.45, `${W}0.8)`);
    g.addColorStop(1, `${W}0.12)`);
    c.fillStyle = g;
    c.fill();
  },
  drop: (c) => {
    c.beginPath();
    c.moveTo(0, -50);
    c.bezierCurveTo(10, -18, 30, 2, 30, 20);
    c.arc(0, 20, 30, 0, Math.PI);
    c.bezierCurveTo(-30, 2, -10, -18, 0, -50);
    c.fillStyle = `${W}0.9)`;
    c.fill();
    radial(c, 10, [[0, 1], [1, 0.9]], -10, 22);
    c.globalCompositeOperation = 'destination-out';
    radial(c, 16, [[0, 0.35], [1, 0]], 10, 28);
    c.globalCompositeOperation = 'source-over';
  },
  chunk: (c) => {
    poly(c, [[-30, -40], [18, -48], [46, -10], [34, 36], [-12, 48], [-46, 12]], `${W}0.95)`);
    poly(c, [[18, -48], [46, -10], [34, 36], [6, 2]], `${W}0.6)`);
    poly(c, [[-12, 48], [34, 36], [6, 2], [-46, 12]], `${W}0.78)`);
  },
  flake: (c) => {
    for (let k = 0; k < 6; k++) {
      c.save();
      c.rotate((k * Math.PI) / 3);
      stroke(c, [[0, 0], [0, -50]], 5, 1, 4);
      stroke(c, [[0, -28], [12, -40]], 3.5);
      stroke(c, [[0, -28], [-12, -40]], 3.5);
      stroke(c, [[0, -14], [8, -22]], 3);
      stroke(c, [[0, -14], [-8, -22]], 3);
      c.restore();
    }
    radial(c, 9, [[0, 1], [1, 0.6]]);
  },
  bolt: (c) => {
    const pts = zigzag(rng(5), 22);
    stroke(c, pts, 12, 0.25, 10);
    stroke(c, pts, 4.5, 1, 6);
  },
  fork: (c) => {
    const r = rng(23);
    const pts = zigzag(r, 18);
    const from = pts[3]!;
    const branch: [number, number][] = [from, [from[0] + 20, from[1] + 16], [from[0] + 16, from[1] + 34], [from[0] + 34, from[1] + 50]];
    stroke(c, pts, 11, 0.25, 10);
    stroke(c, branch, 8, 0.2, 8);
    stroke(c, pts, 4.5, 1, 6);
    stroke(c, branch, 3, 0.9, 4);
  },
  mote: (c) => {
    radial(c, 26, [[0, 1], [0.3, 0.6], [1, 0]]);
    stroke(c, [[0, -44], [0, 44]], 2.5, 0.8);
    stroke(c, [[-44, 0], [44, 0]], 2.5, 0.8);
  },
  plus: (c) => {
    c.shadowColor = `${W}0.9)`;
    c.shadowBlur = 8;
    c.fillStyle = `${W}1)`;
    c.fillRect(-11, -42, 22, 84);
    c.fillRect(-42, -11, 84, 22);
    c.shadowBlur = 0;
  },
  feather: (c) => {
    c.beginPath();
    c.moveTo(0, -54);
    c.bezierCurveTo(26, -30, 22, 22, 2, 44);
    c.bezierCurveTo(-22, 22, -26, -30, 0, -54);
    c.fillStyle = `${W}0.85)`;
    c.fill();
    c.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < 6; k++) {
      const y = -34 + k * 13;
      stroke(c, [[0, y + 10], [20, y - 2]], 1.6, 0.55);
      stroke(c, [[0, y + 10], [-20, y - 2]], 1.6, 0.55);
    }
    c.globalCompositeOperation = 'source-over';
    stroke(c, [[0, -50], [1, 56]], 2.6, 1);
  },
  rune: (c) => {
    circle(c, 54, 3, 1, 3);
    circle(c, 44, 1.6, 0.9);
    circle(c, 22, 1.6, 0.8);
    for (let k = 0; k < 24; k++) {
      c.save();
      c.rotate((k * Math.PI) / 12);
      stroke(c, [[0, -44], [0, k % 2 ? -48 : -53]], 1.8, 0.9);
      c.restore();
    }
    // two triangles: a six-pointed star between the rings
    for (const turn of [0, Math.PI]) {
      const pts: [number, number][] = [0, 1, 2].map((k) => {
        const a = turn + (k * Math.PI * 2) / 3 - Math.PI / 2;
        return [Math.cos(a) * 43, Math.sin(a) * 43];
      });
      c.beginPath();
      pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.lineWidth = 2;
      c.strokeStyle = `${W}0.9)`;
      c.stroke();
    }
    radial(c, 54, [[0, 0.16], [1, 0.03]]);
  },
  crack: (c) => {
    const r = rng(37);
    // each crack runs out from the middle, thinner as it goes, now and then splitting
    const run = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
      const pts: [number, number][] = [[x, y]];
      let d = 0;
      while (d < len) {
        const step = 5 + r() * 5;
        a += (r() - 0.5) * 0.85;
        x += Math.cos(a) * step;
        y += Math.sin(a) * step;
        if (Math.hypot(x, y) > 60) break;
        pts.push([x, y]);
        d += step;
        if (depth < 2 && r() < 0.3) run(x, y, a + (r() < 0.5 ? 0.8 : -0.8), (len - d) * 0.75, w * 0.6, depth + 1);
      }
      for (let k = 1; k < pts.length; k++) stroke(c, [pts[k - 1]!, pts[k]!], Math.max(0.7, w * (1 - (k / pts.length) * 0.75)), 1);
    };
    for (let k = 0; k < 9; k++) run(0, 0, (k / 9) * Math.PI * 2 + (r() - 0.5) * 0.4, 38 + r() * 22, 2.7, 0);
    radial(c, 8, [[0, 0.9], [1, 0]]);
  },
  scorch: (c) => {
    const r = rng(53);
    radial(c, 40, [[0, 0.85], [0.6, 0.6], [1, 0]]);
    for (let k = 0; k < 16; k++) {
      const a = r() * Math.PI * 2;
      const d = 20 + r() * 24;
      radial(c, 8 + r() * 12, [[0, 0.5], [1, 0]], Math.cos(a) * d, Math.sin(a) * d);
    }
  },
  frost: (c) => {
    const r = rng(71);
    radial(c, 34, [[0, 0.7], [0.7, 0.45], [1, 0]]);
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2 + (r() - 0.5) * 0.2;
      const len = 30 + r() * 26;
      c.save();
      c.rotate(a);
      poly(c, [[-4, -18], [0, -len], [4, -18]], `${W}${0.55 + r() * 0.4})`);
      c.restore();
    }
  },
  reticle: (c) => {
    circle(c, 50, 3.5, 1, 3);
    circle(c, 30, 2.2, 0.9);
    for (let k = 0; k < 4; k++) {
      c.save();
      c.rotate((k * Math.PI) / 2);
      stroke(c, [[0, -56], [0, -38]], 4, 1);
      stroke(c, [[0, -22], [0, -10]], 3, 0.9);
      c.beginPath();
      c.arc(0, 0, 41, -Math.PI / 2 + 0.5, -Math.PI / 2 + 1.07);
      c.lineWidth = 6;
      c.strokeStyle = `${W}0.9)`;
      c.stroke();
      c.restore();
    }
    radial(c, 5, [[0, 1], [1, 0.8]]);
  },
  chevron: (c) => {
    c.shadowColor = `${W}0.8)`;
    c.shadowBlur = 5;
    poly(c, [[0, -44], [44, 8], [44, 34], [0, -16], [-44, 34], [-44, 8]], `${W}1)`);
    c.shadowBlur = 0;
  },
  puff: (c) => {
    const r = rng(89);
    for (let k = 0; k < 7; k++) radial(c, 16 + r() * 12, [[0, 0.5], [0.5, 0.3], [1, 0]], (r() - 0.5) * 60, (r() - 0.5) * 22 + 8);
  },
  hex: (c) => {
    const pts: [number, number][] = [0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3 + Math.PI / 6) * 50, Math.sin((k * Math.PI) / 3 + Math.PI / 6) * 50]);
    poly(c, pts, `${W}0.14)`);
    c.beginPath();
    pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.lineWidth = 5;
    c.lineJoin = 'round';
    c.strokeStyle = `${W}1)`;
    c.shadowColor = `${W}0.9)`;
    c.shadowBlur = 5;
    c.stroke();
    c.shadowBlur = 0;
  },
  arc: (c) => {
    // a crescent: thick in the middle, tapering to both ends
    c.beginPath();
    c.arc(0, 26, 62, -Math.PI * 0.86, -Math.PI * 0.14);
    c.arc(0, 44, 66, -Math.PI * 0.2, -Math.PI * 0.8, true);
    c.closePath();
    const g = c.createLinearGradient(-56, 0, 56, 0);
    g.addColorStop(0, `${W}0)`);
    g.addColorStop(0.35, `${W}0.95)`);
    g.addColorStop(0.65, `${W}1)`);
    g.addColorStop(1, `${W}0)`);
    c.fillStyle = g;
    c.shadowColor = `${W}0.8)`;
    c.shadowBlur = 6;
    c.fill();
    c.shadowBlur = 0;
  },
  gear: (c) => {
    c.beginPath();
    const teeth = 8;
    for (let k = 0; k < teeth * 4; k++) {
      const a = (k / (teeth * 4)) * Math.PI * 2;
      const rr = k % 4 < 2 ? 50 : 38;
      const [x, y] = [Math.cos(a) * rr, Math.sin(a) * rr];
      if (k) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.closePath();
    c.fillStyle = `${W}0.95)`;
    c.fill();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath();
    c.arc(0, 0, 17, 0, Math.PI * 2);
    c.fillStyle = `${W}1)`;
    c.fill();
    c.globalCompositeOperation = 'source-over';
  },
  square: (c) => {
    c.fillStyle = `${W}0.12)`;
    c.fillRect(-46, -46, 92, 92);
    c.lineWidth = 6;
    c.strokeStyle = `${W}1)`;
    c.shadowColor = `${W}0.9)`;
    c.shadowBlur = 5;
    c.strokeRect(-46, -46, 92, 92);
    c.shadowBlur = 0;
  },
  halo: (c) => radial(c, 60, [[0, 0], [0.28, 0.02], [0.58, 0.85], [0.72, 0.6], [0.95, 0]]),
  beam: (c) => {
    // bright down the middle, strong at its foot, gone at the top
    const across = c.createLinearGradient(-56, 0, 56, 0);
    across.addColorStop(0, `${W}0)`);
    across.addColorStop(0.3, `${W}0.35)`);
    across.addColorStop(0.5, `${W}1)`);
    across.addColorStop(0.7, `${W}0.35)`);
    across.addColorStop(1, `${W}0)`);
    c.fillStyle = across;
    c.fillRect(-56, -56, 112, 112);
    c.globalCompositeOperation = 'destination-in';
    const up = c.createLinearGradient(0, 56, 0, -56);
    up.addColorStop(0, `${W}1)`);
    up.addColorStop(0.5, `${W}0.6)`);
    up.addColorStop(1, `${W}0)`);
    c.fillStyle = up;
    c.fillRect(-56, -56, 112, 112);
    c.globalCompositeOperation = 'source-over';
  },
  flare: (c) => {
    c.globalCompositeOperation = 'lighter';
    c.save();
    c.scale(1, 0.07);
    radial(c, 57, [[0, 1], [0.4, 0.7], [1, 0]]);
    c.restore();
    c.save();
    c.scale(0.05, 0.6);
    radial(c, 57, [[0, 0.9], [1, 0]]);
    c.restore();
    radial(c, 24, [[0, 1], [0.35, 0.55], [1, 0]]);
  },
  debris: (c) => {
    const r = rng(97);
    for (let k = 0; k < 6; k++) {
      const [x, y] = [(r() - 0.5) * 84, (r() - 0.5) * 84];
      const s = 6 + r() * 9;
      const a = r() * Math.PI;
      const pts: [number, number][] = [0, 1, 2, 3].map((j) => [x + Math.cos(a + j * 1.6) * s * (0.7 + r() * 0.5), y + Math.sin(a + j * 1.6) * s * (0.7 + r() * 0.5)]);
      poly(c, pts, `${W}${0.7 + r() * 0.3})`);
    }
  },
};

let canvas: HTMLCanvasElement | null = null;
let texture: THREE.CanvasTexture | null = null;

/** The canvas itself (the effect gallery shows it). */
export function atlasCanvas(): HTMLCanvasElement {
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.width = CELL * ATLAS_COLS;
  canvas.height = CELL * ATLAS_ROWS;
  const c = canvas.getContext('2d')!;
  SPRITES.forEach((s, k) => {
    c.save();
    const x = (k % ATLAS_COLS) * CELL;
    const y = Math.floor(k / ATLAS_COLS) * CELL;
    c.beginPath();
    c.rect(x + 2, y + 2, CELL - 4, CELL - 4);
    c.clip();
    c.translate(x + CELL / 2, y + CELL / 2);
    DRAW[s](c);
    c.restore();
  });
  return canvas;
}

/** The one texture every effect shares. Never dispose of it from a view: it lives as long as the page. */
export function atlas(): THREE.CanvasTexture {
  if (texture) return texture;
  texture = new THREE.CanvasTexture(atlasCanvas());
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  return texture;
}

const GEOS = new Map<Sprite, THREE.PlaneGeometry>();

/** A unit square showing one sprite (shared: do not dispose of it). */
export function spriteGeometry(s: Sprite): THREE.PlaneGeometry {
  let g = GEOS.get(s);
  if (g) return g;
  g = new THREE.PlaneGeometry(1, 1);
  const [u0, v0, u1, v1] = spriteRect(s);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * (u1 - u0), v0 + uv.getY(k) * (v1 - v0));
  uv.needsUpdate = true;
  GEOS.set(s, g);
  return g;
}

/** A material for a single sprite on its own mesh (telegraph ornaments, markers over heads). */
export function spriteMaterial(color: THREE.ColorRepresentation, opacity = 1, additive = false): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map: atlas(),
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}
