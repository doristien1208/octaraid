import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { TICK_MS } from '../../shared/constants';
import type { Arena } from '../../shared/encounters';
import type { FightEvent, SnapTele } from '../../shared/protocol';
import { faceTowards } from '../../shared/sim/arena';
import { spriteGeometry, spriteMaterial, type Sprite } from './atlas';
import type { Element, Vfx } from './vfx';

/**
 * Telegraph colours (section 六): orange ground damage, yellow stack or tower, purple spread or pool, red
 * buster or death, white knockback, blue tether, cyan freeze, green safe spot, the twins' fire and ice.
 */
const COLORS: Readonly<Record<SnapTele['c'], number>> = {
  o: 0xff5500,
  y: 0xffd400,
  p: 0xb04dff,
  r: 0xff2b2b,
  w: 0xffffff,
  b: 0x3c8cff,
  c: 0x4ff0ff,
  s: 0x3cff78,
  e: 0xff5a28,
  i: 0x3cc8ff,
};

/** The pattern that moves inside an area, by what its colour asks for: rings running out (get out), rings closing in (gather), spokes (keep apart), hatching (death). */
const PATTERN: Readonly<Record<SnapTele['c'], number>> = { o: 0, y: 1, p: 2, r: 3, w: 0, b: 0, c: 1, s: 0, e: 0, i: 0 };

/** how long the flash of an attack going off lasts, and the fade of one called off, ms */
const BOOM_MS = 380;
const FADE_MS = 220;
/** how tall the faint wall along an area's edge stands, m */
const WALL = 0.9;

type Where = (id: string) => { x: number; z: number } | null;
type Strike = Extract<FightEvent, { k: 'strike' }>;

interface View {
  group: THREE.Group;
  /** what goes when it does: labels, markers over heads, ornaments (the area itself stays for its flash) */
  extra: THREE.Group;
  /** sits on this player: the group follows them (or, aimed, it points at them) */
  on?: string;
  /** a fan or strip from (x, z) that turns towards `on` */
  aimed?: THREE.Group;
  /** when it hits (ms on the caller's clock) and how long it shows in all */
  endAt: number;
  total: number;
  /** anything else to redo every frame: `k` how far along it is (0–1), `left` ms until it hits */
  each?: (now: number, left: number, where: Where, k: number) => void;
  /** a marker over a head */
  over?: THREE.Object3D;
  labels: HTMLElement[];
  mats: THREE.Material[];
  geos: THREE.BufferGeometry[];
  /** the shaders of its area and walls: their clocks are wound every frame */
  shaders: THREE.ShaderMaterial[];
  /** it went off at (ms), or was called off at */
  boomAt?: number;
  fadeAt?: number;
  /** a pool: what it gives off all the while */
  pool?: { kind: 'c' | 'l'; v: number[]; c: string };
}

const AREA_VERT = /* glsl */ `
varying vec2 vP;
varying vec2 vUv;
void main() {
  vP = position.xy;
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * One shader for every area on the floor. The geometry bounds the shape; the shader draws its bright edge,
 * the fill that grows until the hit (the fill reaching the edge is when positions count), a moving pattern
 * that says what kind of area it is, the flashing of the last moments and the flash of it going off.
 */
const AREA_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uK;
uniform float uLeft;
uniform float uTime;
uniform float uBoom;
uniform float uFade;
uniform float uR;
uniform float uR0;
uniform float uHalf;
uniform vec2 uSize;
uniform int uMode;
uniform int uPat;
uniform float uFlow;
uniform float uZone;
uniform float uPeak;
uniform float uPale;
varying vec2 vP;
varying vec2 vUv;

float band(float x, float c, float w) {
  return 1.0 - smoothstep(0.0, w, abs(x - c));
}

void main() {
  float rim = 0.0;
  float fill = 0.0;
  float front = 0.0;
  float pat = 0.0;
  float live = step(0.02, uK) * (1.0 - step(0.995, uK));
  if (uMode == 0) {
    // a disc, or a fan about +y
    float d = length(vP);
    float ang = atan(vP.x, vP.y);
    rim = smoothstep(uR - 0.38, uR - 0.2, d);
    if (uHalf < 3.1) {
      float e = (uHalf - abs(ang)) * max(d, 0.001);
      rim = max(rim, 1.0 - smoothstep(0.1, 0.28, e));
    }
    float fr = uR * uK;
    fill = 1.0 - smoothstep(fr - 0.06, fr + 0.06, d);
    front = band(d, fr, 0.4) * live;
    if (uZone > 0.5) pat = 0.5 + 0.5 * sin(d * 2.2 + ang * 3.0 - uTime * 1.6);
    else if (uPat == 1) pat = 0.5 + 0.5 * sin(d * 3.2 + uTime * 5.0);
    else if (uPat == 2) pat = 0.5 + 0.5 * sin(ang * 8.0 + uTime * 2.2);
    else if (uPat == 3) pat = step(0.5, fract((vP.x + vP.y) * 0.9 + uTime * 0.9));
    else pat = 0.5 + 0.5 * sin(d * 2.6 - uTime * 4.5 * uFlow);
  } else if (uMode == 1) {
    // everything but the middle: the safe inner edge is the one that matters, the fill closes in on it
    float d = length(vP);
    rim = 1.0 - smoothstep(uR0 + 0.2, uR0 + 0.38, d);
    float fr = uR - (uR - uR0) * uK;
    fill = smoothstep(fr - 0.06, fr + 0.06, d);
    front = band(d, fr, 0.4) * live;
    pat = 0.5 + 0.5 * sin(d * 2.6 + uTime * 4.5);
  } else if (uMode == 2) {
    // a strip: it starts at the top of the plane and runs down it, arrowheads going the way it will
    float x = abs(vP.x);
    float y = uSize.y * 0.5 - vP.y;
    rim = smoothstep(uSize.x * 0.5 - 0.32, uSize.x * 0.5 - 0.14, x);
    float fr = uSize.y * uK;
    fill = 1.0 - smoothstep(fr - 0.06, fr + 0.06, y);
    front = band(y, fr, 0.45) * live;
    if (uZone > 0.5) pat = 0.5 + 0.5 * sin(y * 1.4 - uTime * 9.0);
    else pat = step(0.55, fract((y + x * 0.8) / 2.4 - uTime * 1.5 * uFlow));
  } else if (uMode == 3) {
    // floor tiles: each square fills from its middle
    vec2 q = abs(vUv - 0.5) * 2.0;
    float m = max(q.x, q.y);
    rim = smoothstep(0.88, 0.94, m);
    fill = 1.0 - smoothstep(uK - 0.02, uK + 0.02, m);
    front = band(m, uK, 0.07) * live;
    pat = step(0.5, fract((vUv.x + vUv.y) * 3.0 - uTime * 1.3));
  } else {
    // half of the floor: the line it starts from is bright
    float y = uSize.y * 0.5 - vP.y;
    rim = 1.0 - smoothstep(0.15, 0.42, y);
    float fr = uSize.y * uK;
    fill = 1.0 - smoothstep(fr - 0.06, fr + 0.06, y);
    front = band(y, fr, 0.5) * live;
    pat = step(0.55, fract(y / 2.6 - uTime * 1.2));
  }
  // the pattern shows all the way (stronger where the fill has reached), so a full area is never a flat sheet
  float a = uZone > 0.5 ? 0.34 + pat * 0.14 + rim * 0.55 : 0.15 + fill * 0.19 + pat * (0.09 + 0.13 * fill) + front * 0.32 + rim * 0.72;
  vec3 col = uColor + vec3(front * 0.25 + rim * 0.1);
  // the last moments: it flashes
  float urgent = (uZone < 0.5 && uLeft < 0.6 && uBoom <= 0.0) ? 0.5 + 0.5 * sin(uTime * 38.0) : 0.0;
  a += urgent * 0.12;
  col *= 1.0 + urgent * 0.4;
  if (uBoom > 0.0) {
    // going off: a blaze of its own colour (white-hot only for an instant: white is lost on a pale floor), then gone
    float f = 1.0 - smoothstep(0.0, 1.0, uBoom);
    // a blink of light that is gone at once (not a flat sheet: its edge and its pattern still show through)
    a = pow(f, 2.3 - uPale) * min(0.92, uPeak + 0.2 * uPale) * (0.7 + 0.3 * rim + 0.14 * pat);
    col = mix(uColor * 1.25, vec3(1.0), (0.3 + 0.5 * f * f) * (1.0 - uPale));
  }
  gl_FragColor = vec4(col, clamp(a * uFade, 0.0, 1.0));
  #include <colorspace_fragment>
}
`;

const WALL_VERT = /* glsl */ `
uniform float uH;
varying float vT;
varying float vS;
void main() {
  vT = position.y / uH + 0.5;
  vS = uv.x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** The faint wall standing on an area's edge, so its reach still reads when the camera is low. */
const WALL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uLeft;
uniform float uBoom;
uniform float uFade;
varying float vT;
varying float vS;
void main() {
  float a = pow(1.0 - clamp(vT, 0.0, 1.0), 2.2) * 0.5;
  a *= 0.8 + 0.2 * sin(vS * 90.0 + uTime * 2.5);
  float urgent = (uLeft < 0.6 && uBoom <= 0.0) ? 0.5 + 0.5 * sin(uTime * 38.0) : 0.0;
  a *= 1.0 + urgent * 0.7;
  if (uBoom > 0.0) {
    float f = 1.0 - smoothstep(0.0, 1.0, uBoom);
    a *= (1.0 + 3.0 * f) * f;
  }
  gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.25), clamp(a * uFade, 0.0, 1.0));
  #include <colorspace_fragment>
}
`;

/**
 * Draws the boss's telegraphs from the snapshots: areas on the floor that fill up until the moment they
 * hit, with a pattern that moves the way the danger does and a faint wall on their edge; pools that hurt
 * all the while; markers over the heads of the players a stack, a spread, a bomb, a number or a tank buster
 * is on; tethers; towers; the safe shadows behind pillars; fans and strips that turn to follow the player
 * they are aimed at. Since v0.9 an area flashes white as it goes off (the `strike` event), also one that
 * was never shown, and one that is called off fades out instead.
 */
export class Telegraphs {
  readonly group = new THREE.Group();
  /** what the fight's boss is made of: what pools give off, what falls on a circle */
  element: Element = 'rock';
  private readonly views = new Map<number, View>();
  /** going off or fading out */
  private readonly leaving: View[] = [];
  private lastNow = 0;
  /** how many went off in the same moment (and when that was) */
  private struck = 0;
  private struckAt = -1;

  /** what keeps the shaders alive (see the constructor) */
  private readonly keep: View = { group: new THREE.Group(), extra: new THREE.Group(), endAt: 0, total: 1, mats: [], geos: [], labels: [], shaders: [] };

  constructor(
    private readonly arena: Arena,
    private readonly vfx: Vfx | null = null,
  ) {
    // One mesh of each material stays in the scene, drawing nothing (a triangle with no area). Without it the
    // renderer throws a shader away when the last telegraph using it goes and builds it again for the next
    // one, which can take long enough to drop frames in the middle of a mechanic; this way they are built
    // once, in the first frame. The renderer builds a different shader for a geometry without normals, so
    // this triangle has them, like every geometry a telegraph is drawn with.
    const nothing = this.geo(new THREE.BufferGeometry(), this.keep);
    nothing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    nothing.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    nothing.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
    const sprite = spriteMaterial(0xffffff, 0);
    this.keep.mats.push(sprite);
    for (const m of [this.area('o', 0, this.keep), this.wallMat('o', 1, this.keep), this.mat('o', 0, this.keep), sprite]) {
      const mesh = new THREE.Mesh(nothing, m);
      mesh.frustumCulled = false;
      this.keep.group.add(mesh);
    }
    this.group.add(this.keep.group);
  }

  /**
   * `where(id)` gives where a player is drawn this frame. Called with every snapshot's list (or undefined),
   * and with `null` each frame just to animate. `now` is the caller's clock in ms.
   */
  update(list: SnapTele[] | undefined | null, where: Where, now: number): void {
    if (list !== null) {
      const seen = new Set<number>();
      for (const t of list ?? []) {
        seen.add(t.i);
        let v = this.views.get(t.i);
        if (!v) {
          v = this.build(t, false);
          this.views.set(t.i, v);
          this.group.add(v.group);
        }
        v.endAt = now + t.l * TICK_MS;
        v.total = Math.max(1, t.n * TICK_MS);
        // a tank buster on whoever is top of the list moves with the enmity
        if (v.on && t.o) v.on = t.o;
        // a fan or strip from a moving enemy: its origin moves with it
        if (v.aimed) v.group.position.set(Number(t.s[1]), 0, Number(t.s[2]));
      }
      for (const [id, v] of this.views) {
        if (seen.has(id)) continue;
        // gone without a strike: called off (the boss fell, the phase changed), or it had no area to flash
        this.views.delete(id);
        this.leave(v, now, false);
      }
    }
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    const time = now / 1000;
    for (const v of this.views.values()) {
      const left = v.endAt - now;
      const k = Math.max(0, Math.min(1, 1 - left / v.total));
      for (const m of v.shaders) {
        const u = m.uniforms;
        if (u.uK) u.uK.value = k;
        u.uLeft!.value = left / 1000;
        u.uTime!.value = time;
      }
      if (v.on) {
        const p = where(v.on);
        if (v.aimed) {
          if (p) v.aimed.rotation.y = faceTowards(v.group.position.x, v.group.position.z, p.x, p.z);
        } else {
          v.group.visible = !!p;
          if (p) v.group.position.set(p.x, 0, p.z);
        }
      }
      v.each?.(now, left, where, k);
      if (v.over) {
        v.over.position.y = 2.9 + Math.sin(now / 160) * 0.12;
        v.over.rotation.y = now / 400;
      }
      if (v.pool && this.vfx && dt > 0) this.vfx.seethe(v.pool.kind, v.pool.v, v.pool.c, this.element, dt);
    }
    for (let k = this.leaving.length - 1; k >= 0; k--) {
      const v = this.leaving[k]!;
      const b = v.boomAt !== undefined ? (now - v.boomAt) / BOOM_MS : 0;
      const f = v.fadeAt !== undefined ? 1 - (now - v.fadeAt) / FADE_MS : 1;
      if (b >= 1 || f <= 0) {
        this.drop(v);
        this.leaving.splice(k, 1);
        continue;
      }
      for (const m of v.shaders) {
        m.uniforms.uBoom!.value = v.boomAt !== undefined ? Math.max(0.001, b) : 0;
        m.uniforms.uFade!.value = f;
        m.uniforms.uTime!.value = time;
      }
    }
  }

  /**
   * An attack went off (call this before update() with the same snapshot's list): the telegraph that showed
   * it flashes where it is; one that was never shown (Hard's unmarked attacks, what 未來視 foresaw) flashes
   * its area all the same.
   */
  strike(e: Strike, now: number): void {
    let v = this.views.get(e.i);
    if (v) this.views.delete(e.i);
    else {
      // only plain areas have something to flash
      if (!['c', 'd', 'f', 'l', 'h', 'g', 'T'].includes(String(e.s[0]))) return;
      v = this.build({ i: e.i, c: e.c, s: e.s, n: 1, l: 0, v: e.v }, true);
      this.group.add(v.group);
    }
    // where it really went off (a circle on a player stops following them)
    if (e.s[0] === 'c' || e.s[0] === 'T') v.group.position.set(Number(e.s[1]), 0, Number(e.s[2]));
    v.group.visible = true;
    // several going off in the same moment (a spread on all eight): only the first two flash at full strength
    if (now !== this.struckAt) this.struck = 0;
    this.struckAt = now;
    if (++this.struck > 2) for (const m of v.shaders) if (m.uniforms.uPeak) m.uniforms.uPeak.value *= 0.5;
    this.leave(v, now, true);
  }

  private leave(v: View, now: number, struck: boolean): void {
    v.extra.visible = false;
    for (const el of v.labels) el.style.display = 'none';
    if (!v.shaders.length || (struck && v.pool)) {
      this.drop(v);
      return;
    }
    if (struck) v.boomAt = now;
    else v.fadeAt = now;
    for (const m of v.shaders) if (m.uniforms.uK) m.uniforms.uK.value = 1;
    this.leaving.push(v);
  }

  private mat(c: SnapTele['c'], opacity: number, v: View): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({ color: COLORS[c], transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    v.mats.push(m);
    return m;
  }

  /** The shader of an area: `mode` 0 disc or fan, 1 donut, 2 strip, 3 tiles, 4 half. */
  private area(c: SnapTele['c'], mode: number, v: View, set: { r?: number; r0?: number; half?: number; w?: number; len?: number; flow?: number; zone?: boolean } = {}): THREE.ShaderMaterial {
    // how much of the floor it covers, 0–1: the more, the gentler its flash as it goes off
    const big = mode === 1 || mode === 4 ? 1 : mode === 3 ? 0.6 : mode === 2 ? Math.min(1, (set.w ?? 1) / 12) : Math.min(1, Math.max(0, ((set.r ?? 1) - 4) / 10)) * Math.min(1, (set.half ?? Math.PI) / (Math.PI / 2) + 0.25);
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(COLORS[c]) },
        uK: { value: 0 },
        uLeft: { value: 9 },
        uTime: { value: 0 },
        uBoom: { value: 0 },
        uFade: { value: 1 },
        uR: { value: set.r ?? 1 },
        uR0: { value: set.r0 ?? 0 },
        uHalf: { value: set.half ?? Math.PI },
        uSize: { value: new THREE.Vector2(set.w ?? 1, set.len ?? 1) },
        uMode: { value: mode },
        uPat: { value: PATTERN[c] },
        uFlow: { value: set.flow ?? 0.7 },
        uZone: { value: set.zone ? 1 : 0 },
        uPeak: { value: 0.9 - 0.4 * big },
        // on a pale floor white would be lost: the flash keeps its colour
        uPale: { value: this.vfx?.bright ? 1 : 0 },
      },
      vertexShader: AREA_VERT,
      fragmentShader: AREA_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    v.mats.push(m);
    v.shaders.push(m);
    return m;
  }

  /** The shader of a wall `h` tall on an area's edge. */
  private wallMat(c: SnapTele['c'], h: number, v: View): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(COLORS[c]) }, uH: { value: h }, uTime: { value: 0 }, uLeft: { value: 9 }, uBoom: { value: 0 }, uFade: { value: 1 } },
      vertexShader: WALL_VERT,
      fragmentShader: WALL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    v.mats.push(m);
    v.shaders.push(m);
    return m;
  }

  /** A wall round a circle (or along the arc of a fan, about +z). */
  private ringWall(c: SnapTele['c'], r: number, v: View, h = WALL, from = 0, sweep = Math.PI * 2): THREE.Mesh {
    const m = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(r, r, h, Math.max(12, Math.round((48 * sweep) / (Math.PI * 2))), 1, true, from, sweep), v), this.wallMat(c, h, v));
    m.position.y = h / 2;
    m.renderOrder = 3;
    return m;
  }

  /** A straight wall `len` long from (x, z) along the angle a (0: +z). */
  private lineWall(c: SnapTele['c'], x: number, z: number, a: number, len: number, v: View, h = WALL): THREE.Mesh {
    const m = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(len, h), v), this.wallMat(c, h, v));
    m.position.set(x + (Math.sin(a) * len) / 2, h / 2, z + (Math.cos(a) * len) / 2);
    m.rotation.y = a - Math.PI / 2;
    m.renderOrder = 3;
    return m;
  }

  private geo<T extends THREE.BufferGeometry>(g: T, v: View): T {
    v.geos.push(g);
    return g;
  }

  private flat(m: THREE.Mesh, y = 0.05): THREE.Mesh {
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.renderOrder = 2;
    return m;
  }

  /** One sprite of the atlas lying on the floor, `size` across (an ornament of a telegraph). */
  private ornament(s: Sprite, size: number, color: number, opacity: number, v: View, additive = false): THREE.Mesh {
    const mat = spriteMaterial(color, opacity, additive);
    v.mats.push(mat);
    const m = this.flat(new THREE.Mesh(spriteGeometry(s), mat), 0.065);
    m.scale.setScalar(size);
    m.renderOrder = 3;
    v.extra.add(m);
    return m;
  }

  private label(v: View, text: string, cls: string, y: number, parent: THREE.Object3D = v.extra): { el: HTMLElement; tag: CSS2DObject } {
    const el = document.createElement('div');
    el.className = `tele-label ${cls}`;
    el.textContent = text;
    const tag = new CSS2DObject(el);
    tag.position.set(0, y, 0);
    parent.add(tag);
    v.labels.push(el);
    return { el, tag };
  }

  /** `bare`: only the area, for the flash of an attack that was never shown. */
  private build(t: SnapTele, bare: boolean): View {
    const v: View = { group: new THREE.Group(), extra: new THREE.Group(), endAt: 0, total: 1, mats: [], geos: [], labels: [], shaders: [] };
    v.group.add(v.extra);
    const s = t.s;
    const n = (k: number) => Number(s[k]);
    const size = this.arena.size;
    switch (s[0]) {
      case 'c': {
        const r = n(3);
        if (t.z) {
          // a pool: it hurts all the while, so it shows steadily, swirls, and gives off what it is made of
          v.group.add(this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(r, 48), v), this.area(t.c, 0, v, { r, zone: true }))));
          v.group.add(this.ringWall(t.c, r, v, 0.5));
          v.group.position.set(n(1), 0, n(2));
          v.pool = { kind: 'c', v: [n(1), n(2), r], c: t.c };
          break;
        }
        // what it is decides how it moves: a burst round the boss runs outwards fast, the rest more gently
        v.group.add(this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(r, 48), v), this.area(t.c, 0, v, { r, flow: t.v === 'B' ? 1.7 : 0.7 }))));
        v.group.add(this.ringWall(t.c, r, v));
        if (t.o && !bare) {
          v.on = t.o;
          v.over = this.overhead(t, v);
        } else v.group.position.set(n(1), 0, n(2));
        if (!bare) this.dress(t, r, v);
        break;
      }
      case 'd': {
        const r0 = n(3);
        const r1 = n(4);
        const outer = Math.min(r1, size * 1.6);
        v.group.add(this.flat(new THREE.Mesh(this.geo(new THREE.RingGeometry(r0, r1, 64), v), this.area(t.c, 1, v, { r: outer, r0 }))));
        // the wall stands on the safe inner edge
        v.group.add(this.ringWall(t.c, r0, v));
        v.group.position.set(n(1), 0, n(2));
        break;
      }
      case 'f': {
        const r = n(4);
        const rad = (n(5) * Math.PI) / 180;
        const start = Math.PI / 2 - rad / 2;
        const holder = new THREE.Group();
        holder.add(this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(r, 48, start, rad), v), this.area(t.c, 0, v, { r, half: rad / 2, flow: 1.2 }))));
        // the fan's middle points along (sin f, cos f): the holder's local −z turns there
        const turn = new THREE.Group();
        turn.add(holder);
        holder.rotation.y = Math.PI;
        // its walls, in the turning frame (the middle along +z); only as far as the arena reaches
        const reach = Math.min(r, size * 2.2);
        if (r <= size * 1.2) turn.add(this.ringWall(t.c, r, v, WALL, -rad / 2, rad));
        if (rad < Math.PI * 2 - 0.01) for (const side of [-1, 1]) turn.add(this.lineWall(t.c, 0, 0, (side * rad) / 2, reach, v));
        turn.rotation.y = n(3);
        v.group.add(turn);
        v.group.position.set(n(1), 0, n(2));
        if (t.o && !bare) {
          v.on = t.o;
          v.aimed = turn;
        }
        break;
      }
      case 'l': {
        const len = n(4);
        const w = n(5);
        const holder = new THREE.Group();
        const zone = !!t.z;
        const area = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(w, len), v), this.area(t.c, 2, v, { w, len, flow: 1, zone }));
        area.rotation.x = -Math.PI / 2;
        area.position.set(0, 0.05, len / 2);
        area.renderOrder = 2;
        holder.add(area);
        const reach = Math.min(len, size * 2.9);
        for (const side of [-1, 1]) holder.add(this.lineWall(t.c, (side * w) / 2, 0, 0, reach, v, zone ? 1.4 : WALL));
        holder.rotation.y = n(3);
        v.group.add(holder);
        v.group.position.set(n(1), 0, n(2));
        if (zone) v.pool = { kind: 'l', v: [n(1), n(2), n(3), reach, w], c: t.c };
        if (t.o && !bare) {
          v.on = t.o;
          v.aimed = holder;
          // a small diamond over whoever it is aimed at
          const mark = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(0.3), v), this.mat(t.c, 0.95, v));
          v.extra.add(mark);
          const target = t.o;
          v.each = (now, _left, where) => {
            const p = where(target);
            mark.visible = !!p;
            if (p) mark.position.set(p.x - v.group.position.x, 3.1 + Math.sin(now / 160) * 0.12, p.z - v.group.position.z);
            mark.rotation.y = now / 400;
          };
        }
        break;
      }
      case 'k': {
        // arrows pointing out from the boss: where everyone will be thrown
        const dist = n(3);
        const ring = this.flat(new THREE.Mesh(this.geo(new THREE.RingGeometry(1.6, 1.8, 48), v), this.mat(t.c, 0.8, v)), 0.07);
        v.extra.add(ring);
        const arrows: THREE.Mesh[] = [];
        const m = spriteMaterial(COLORS[t.c], 0.9);
        v.mats.push(m);
        for (let a = 0; a < 16; a++) {
          const arrow = this.flat(new THREE.Mesh(spriteGeometry('chevron'), m), 0.08);
          arrow.scale.setScalar(a % 2 ? 1.1 : 1.5);
          arrows.push(arrow);
          v.extra.add(arrow);
        }
        v.each = (_now, _left, _where, k) => {
          arrows.forEach((arrow, a) => {
            const ang = (Math.floor(a / 2) * Math.PI) / 4;
            const r = 2.6 + ((k * dist * 2.5 + (a % 2) * dist * 0.5) % dist);
            arrow.position.set(Math.sin(ang) * r, 0.08, Math.cos(ang) * r);
            // the chevron's top points away from the middle
            arrow.rotation.z = ang + Math.PI;
          });
        };
        v.group.position.set(n(1), 0, n(2));
        break;
      }
      case 'h': {
        // half of the arena: a broad sheet on one side of the line through (x, z), the line itself bright
        const len = size * 2.6;
        const depth = size * 1.3;
        const holder = new THREE.Group();
        const sheet = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(len, depth), v), this.area(t.c, 4, v, { w: len, len: depth }));
        sheet.rotation.x = -Math.PI / 2;
        sheet.position.set(0, 0.05, depth / 2);
        sheet.renderOrder = 2;
        holder.add(sheet);
        holder.add(this.lineWall(t.c, -len / 2, 0, Math.PI / 2, len, v, 1.3));
        holder.rotation.y = n(3);
        v.group.add(holder);
        v.group.position.set(n(1), 0, n(2));
        break;
      }
      case 'g': {
        // live floor tiles, all in one mesh: each lit square fills from its middle up to the shock
        const cells = String(s[2]);
        const grid = n(1);
        const cell = (size * 2) / grid;
        const half = cell / 2 - 0.15;
        const pos: number[] = [];
        const up: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        let count = 0;
        for (let k = 0; k < cells.length; k++) {
          if (cells[k] !== '1') continue;
          const x = -size + cell * ((k % grid) + 0.5);
          const z = -size + cell * (Math.floor(k / grid) + 0.5);
          pos.push(x - half, 0, z - half, x + half, 0, z - half, x + half, 0, z + half, x - half, 0, z + half);
          up.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
          uv.push(0, 0, 1, 0, 1, 1, 0, 1);
          idx.push(count, count + 2, count + 1, count, count + 3, count + 2);
          count += 4;
        }
        const g = this.geo(new THREE.BufferGeometry(), v);
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        // normals only so that it shares the other areas' shader (see the constructor)
        g.setAttribute('normal', new THREE.Float32BufferAttribute(up, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        const mesh = new THREE.Mesh(g, this.area(t.c, 3, v));
        mesh.position.y = 0.05;
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        v.group.add(mesh);
        break;
      }
      case 's': {
        // line of sight: the shadows behind the standing pillars are safe (green), out from the caster
        const [sx, sz] = [n(1), n(2)];
        const standing = String(s[3]);
        // the arena's pillars still standing, then any others that hide players too (冰塊: x, z, r after the bits)
        const pillars = (this.arena.pillars ?? []).filter((_, k) => standing[k] === '1');
        for (let k = 4; k + 2 < s.length; k += 3) pillars.push({ x: n(k), z: n(k + 1), r: n(k + 2) });
        const mat = this.mat('s', 0.3, v);
        const edge = this.mat('s', 0.9, v);
        pillars.forEach((p) => {
          const d = Math.hypot(p.x - sx, p.z - sz);
          if (d < 0.5) return;
          const half = Math.asin(Math.min(0.95, p.r / d));
          const a = Math.atan2(p.x - sx, p.z - sz);
          // ring sector from just behind the pillar to the edge, centred on the line from the caster
          const sector = this.geo(new THREE.RingGeometry(d + p.r * 0.6, size * 1.25, 16, 1, Math.PI / 2 - half, half * 2), v);
          const holder = new THREE.Group();
          holder.add(this.flat(new THREE.Mesh(sector, mat)));
          const rim = this.geo(new THREE.RingGeometry(d + p.r * 0.6, d + p.r * 0.6 + 0.2, 16, 1, Math.PI / 2 - half, half * 2), v);
          holder.add(this.flat(new THREE.Mesh(rim, edge), 0.06));
          // the sector's middle points along local −z after the flat turn: face it along a
          holder.rotation.y = a + Math.PI;
          holder.position.set(sx, 0, sz);
          v.extra.add(holder);
        });
        // its gaze sweeping out from the caster again and again: whatever it reaches outside a shadow is hit
        const warn = this.ornament('wave', size * 5, COLORS.r, 0.5, v, true);
        warn.position.set(sx, 0.07, sz);
        v.each = (_now, _left, _where, k) => {
          const pulse = (k * 3) % 1;
          warn.scale.setScalar(size * 5 * (0.08 + pulse * 0.92));
          (warn.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - pulse);
        };
        this.label(v, s.length > 4 && !(this.arena.pillars ?? []).length ? '躲到冰塊後面' : '躲到柱子後面', 's', 5);
        break;
      }
      case 'T': {
        // a tower: a glowing column to stand in, with the number of people it needs
        const r = n(3);
        v.group.add(this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(r, 40), v), this.area(t.c, 0, v, { r }))));
        v.group.add(this.ringWall(t.c, r, v, 7));
        if (!bare) {
          const rune = this.ornament('rune', r * 2.3, COLORS[t.c], 0.7, v, true);
          v.each = (now) => {
            rune.rotation.z = now / 900;
          };
          this.label(v, `${n(4)} 人`, 'y tower', 7.6);
        }
        v.group.position.set(n(1), 0, n(2));
        break;
      }
      case 'b': {
        // a tether between `o` and another player: blue while wrong, green once right
        const other = String(s[1]);
        const dist = n(2);
        // a negative distance: they must end up within it (拘束)
        const close = dist < 0;
        const need = Math.abs(dist);
        const beamMat = this.mat('b', 0.85, v);
        const beam = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.09, 0.09, 1, 6, 1, true), v), beamMat);
        beam.rotation.x = Math.PI / 2; // along z before it is aimed
        const glowMat = this.mat('b', 0.25, v);
        const glow = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.24, 0.24, 1, 8, 1, true), v), glowMat);
        glow.rotation.x = Math.PI / 2;
        const pivot = new THREE.Group();
        pivot.add(beam, glow);
        v.extra.add(pivot);
        const text = this.label(v, close ? `靠近 ${need} m 內` : `拉開 ${dist} m`, 'b', 0.5, pivot);
        const a = t.o ?? '';
        let sent = 0;
        v.each = (now, _left, where) => {
          const p = where(a);
          const q = where(other);
          v.group.visible = !!p && !!q;
          if (!p || !q) return;
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          v.group.position.set(p.x, 1.2, p.z);
          pivot.rotation.y = faceTowards(p.x, p.z, q.x, q.z);
          for (const m of [beam, glow]) {
            m.scale.y = Math.max(0.01, d);
            m.position.z = d / 2;
          }
          const ok = close ? d <= need : d >= dist;
          text.el.textContent = close ? (ok ? '夠近了' : `靠近 ${need} m 內（${d.toFixed(0)}）`) : ok ? '夠遠了' : `拉開 ${dist} m（${d.toFixed(0)}）`;
          text.tag.position.set(0, 0.5, d / 2);
          beamMat.color.setHex(ok ? COLORS.s : COLORS.b);
          glowMat.color.setHex(ok ? COLORS.s : COLORS.b);
          beamMat.opacity = 0.65 + Math.sin(now / 90) * 0.2;
          // light running along it from one to the other: quicker while it is still wrong
          if (this.vfx && now - sent > (ok ? 220 : 110) && d > 0.5) {
            sent = now;
            const back = Math.random() < 0.5;
            const [from, to] = back ? [q, p] : [p, q];
            const time = Math.max(0.25, d / 22);
            this.vfx.emit({ s: 'mote', x: from.x, y: 1.2, z: from.z, vx: (to.x - from.x) / time, vz: (to.z - from.z) / time, life: time, size: 0.8, color: ok ? COLORS.s : COLORS.b, alpha: 0.9, add: true, fadeIn: 0.15, fadeOut: 0.8 });
          }
        };
        break;
      }
      case 'B': {
        // a timed bomb over a head, counting down; its blast circle shows for the last 3 seconds
        const r = n(1);
        v.on = t.o;
        const disc = this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(r, 48), v), this.area('p', 0, v, { r })));
        const wall = this.ringWall('p', r, v);
        v.extra.add(disc, wall);
        const icon = new THREE.Group();
        icon.add(new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.32, 14, 10), v), this.mat('p', 0.95, v)));
        const halo = new THREE.Mesh(spriteGeometry('glow'), spriteMaterial(COLORS.p, 0.7, true));
        v.mats.push(halo.material as THREE.Material);
        halo.scale.setScalar(1.6);
        icon.add(halo);
        v.extra.add(icon);
        v.over = icon;
        const count = this.label(v, '', 'p bomb', 4.4).el;
        // the blast is not the telegraph's own time: its shader fills over the last 3 seconds
        const sh = v.shaders.splice(0);
        v.each = (now, left) => {
          const secs = Math.max(0, left / 1000);
          count.textContent = secs < 10 ? secs.toFixed(1) : String(Math.ceil(secs));
          disc.visible = wall.visible = secs <= 3;
          halo.scale.setScalar(1.4 + Math.sin(now / (secs < 3 ? 60 : 160)) * 0.3);
          for (const m of sh) {
            if (m.uniforms.uK) m.uniforms.uK.value = Math.max(0, 1 - secs / 3);
            m.uniforms.uLeft!.value = secs;
            m.uniforms.uTime!.value = now / 1000;
          }
        };
        break;
      }
      case 'n': {
        // a number over a head: the order of attacks (red: a charge comes at you)
        v.on = t.o;
        this.label(v, String(n(1)), `${t.c} num`, 3.4);
        break;
      }
      case 'x':
      case 'v': {
        // the freeze check (and 行動命令, its opposite) is shown on the HUD (see the view); nothing on the ground
        break;
      }
      case 'a': {
        // 時之鳥's way: a dashed line with arrowheads from where it sets off to where it lands
        const [x0, z0, x1, z1] = [n(1), n(2), n(3), n(4)];
        const len = Math.hypot(x1 - x0, z1 - z0);
        const holder = new THREE.Group();
        const mat = this.mat('w', 0.75, v);
        for (let d = 0.6; d < len - 0.6; d += 1.6) {
          const dash = this.flat(new THREE.Mesh(this.geo(new THREE.PlaneGeometry(0.35, 0.9), v), mat), 0.05);
          dash.position.z = d;
          holder.add(dash);
        }
        for (const d of [len * 0.33, len * 0.66, len - 0.4]) {
          const head = this.flat(new THREE.Mesh(this.geo(new THREE.CircleGeometry(0.75, 3), v), mat), 0.06);
          head.position.z = d;
          head.rotation.z = Math.PI / 2;
          holder.add(head);
        }
        holder.position.set(x0, 0, z0);
        holder.rotation.y = faceTowards(x0, z0, x1, z1);
        v.extra.add(holder);
        this.label(v, '時之鳥的路線：把晶石放在線上', 'w', 1.2);
        break;
      }
      default: {
        // a marker only: the tank buster's cracked red shield over a head
        if (t.o) {
          v.on = t.o;
          v.over = this.overhead(t, v);
        }
      }
    }
    if (!bare && t.x && t.o && s[0] !== 'b') this.label(v, t.c === 'y' ? `分攤 ${t.x} 人` : t.x, t.c, 3.6);
    return v;
  }

  /**
   * What a circle is (v0.9: they all looked alike): where something lands, a target and its shadow closing
   * in; where something falls, a shadow growing and the thing itself in the last half second; a stack
   * shows arrowheads closing in on its holder.
   */
  private dress(t: SnapTele, r: number, v: View): void {
    if (t.v === 'L') {
      const target = this.ornament('reticle', r * 2.56, 0xffe2c4, 0.6, v);
      const shadow = this.ornament('glow', r, 0x000000, 0.0, v);
      const prev = v.each;
      v.each = (now, left, where, k) => {
        prev?.(now, left, where, k);
        target.rotation.z = now / 700;
        // closing in on the circle as the landing nears
        target.scale.setScalar(r * 2.56 * (1.2 - 0.2 * k));
        shadow.scale.setScalar(r * (1 + 1.8 * k));
        (shadow.material as THREE.MeshBasicMaterial).opacity = 0.15 + 0.5 * k;
      };
    } else if (t.v === 'F') {
      const shadow = this.ornament('dot', r * 0.4, 0x000000, 0.0, v);
      let dropped = false;
      const prev = v.each;
      v.each = (now, left, where, k) => {
        prev?.(now, left, where, k);
        shadow.scale.setScalar(r * (0.5 + 1.5 * k));
        (shadow.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.4 * k;
        // the thing itself, falling through the last half second
        if (!dropped && left <= 500 && left > 200 && this.vfx) {
          dropped = true;
          const fall = left / 1000;
          const h = 16;
          const ice = this.element === 'ice';
          this.vfx.emit({ s: ice ? 'shard' : 'chunk', x: v.group.position.x, y: h, z: v.group.position.z, vy: -h / fall, life: fall, size: Math.min(3.2, r * 0.9), color: ice ? 0xbfefff : this.element === 'rock' ? 0x8a6a48 : 0xdddddd, rot: Math.random() * 6, spin: ice ? 0 : 5, fadeIn: 0.15, fadeOut: 0.97 });
        }
      };
    } else if (t.c === 'y' && !t.z) {
      // gather here: four arrowheads closing in
      const m = spriteMaterial(COLORS.y, 0.9);
      v.mats.push(m);
      const heads: THREE.Mesh[] = [];
      for (let a = 0; a < 4; a++) {
        const head = this.flat(new THREE.Mesh(spriteGeometry('chevron'), m), 0.07);
        head.scale.setScalar(Math.min(1.3, r * 0.4));
        heads.push(head);
        v.extra.add(head);
      }
      const prev = v.each;
      v.each = (now, left, where, k) => {
        prev?.(now, left, where, k);
        const pulse = (now / 700) % 1;
        heads.forEach((head, a) => {
          const ang = (a * Math.PI) / 2 + Math.PI / 4;
          const d = r * (1.45 - 0.5 * pulse);
          head.position.set(Math.sin(ang) * d, 0.07, Math.cos(ang) * d);
          // the chevron's top points at the middle
          head.rotation.z = ang;
        });
        m.opacity = 0.9 * (1 - pulse * 0.6);
      };
    }
  }

  /** Over a head: an arrow for a stack (yellow, or the twins' colours), a purple ring for a spread, a red cracked shield for a buster. */
  private overhead(t: SnapTele, v: View): THREE.Object3D {
    const g = new THREE.Group();
    const m = this.mat(t.c, 0.95, v);
    if (t.c === 'y' || t.c === 'e' || t.c === 'i') {
      const arrow = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.35, 0.7, 4), v), m);
      arrow.rotation.x = Math.PI; // pointing down
      g.add(arrow);
    } else if (t.c === 'p') {
      g.add(new THREE.Mesh(this.geo(new THREE.TorusGeometry(0.4, 0.07, 6, 24), v), m));
      g.children[0]!.rotation.x = Math.PI / 2;
    } else {
      const shield = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.42, 0.28, 0.08, 6), v), m);
      shield.rotation.x = Math.PI / 2;
      g.add(shield);
      const crack = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.08, 0.6, 0.1), v), this.mat('w', 0.95, v));
      crack.rotation.z = 0.5;
      g.add(crack);
    }
    // a soft light behind it, so it stands out against any floor
    const halo = new THREE.Mesh(spriteGeometry('glow'), spriteMaterial(COLORS[t.c], 0.55, true));
    v.mats.push(halo.material as THREE.Material);
    halo.scale.setScalar(1.9);
    g.add(halo);
    v.extra.add(g);
    return g;
  }

  private drop(v: View): void {
    this.group.remove(v.group);
    for (const el of v.labels) el.remove();
    for (const m of v.mats) m.dispose();
    for (const g of v.geos) g.dispose();
  }

  dispose(): void {
    this.drop(this.keep);
    for (const v of this.views.values()) this.drop(v);
    for (const v of this.leaving) this.drop(v);
    this.views.clear();
    this.leaving.length = 0;
  }

  /** Is a freeze check (or 行動命令) on its way (the HUD warns), and how long until it ends (ms)? */
  freezeLeft(list: SnapTele[] | undefined): { left: number; move: boolean } | null {
    // the nearest one: 靜止命令 and 行動命令 can both be up, one after the other
    const t = list?.filter((x) => x.s[0] === 'x' || x.s[0] === 'v').sort((a, b) => a.l - b.l)[0];
    return t ? { left: t.l * TICK_MS, move: t.s[0] === 'v' } : null;
  }
}
