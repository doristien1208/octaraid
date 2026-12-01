import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, atlas, spriteIndex, type Sprite } from './atlas';

/**
 * How a particle's square is turned: `bill` faces the camera, `flat` lies on the ground (rings, marks left
 * on the floor), `stretch` is drawn out along the way it flies (sparks, streaks), `up` stands upright and
 * turns about the vertical to face the camera (columns of light, lightning).
 */
export type Mode = 'bill' | 'flat' | 'stretch' | 'up';
const MODE: Readonly<Record<Mode, number>> = { bill: 0, flat: 1, stretch: 2, up: 3 };

/** One particle. Metres and seconds; angles in radians. */
export interface Puff {
  s: Sprite;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** how long it lasts */
  life: number;
  /** its size at birth, and at the end (the same when left out) */
  size: number;
  size1?: number;
  color: number;
  alpha?: number;
  mode?: Mode;
  /** added light (fire, sparks, glows) rather than paint (smoke, rock, marks on the floor) */
  add?: boolean;
  rot?: number;
  spin?: number;
  /** downward pull, m/s² */
  g?: number;
  /** how fast it slows down (1/s) */
  drag?: number;
  /** `stretch`: how long against how wide; `flat` and `up`: its length against its width */
  stretch?: number;
  /** the share of its life it takes to appear, and the point from which it fades (0–1) */
  fadeIn?: number;
  fadeOut?: number;
  /** born this many seconds from now */
  delay?: number;
}

/** floats per particle */
const STRIDE = 24;

const VERT = /* glsl */ `
attribute vec4 iA; // where it was born (xyz), when (w)
attribute vec4 iB; // its velocity (xyz), its life (w)
attribute vec4 iC; // colour, alpha
attribute vec4 iD; // size at birth, size at the end, rotation, spin
attribute vec4 iE; // sprite, mode, gravity, drag
attribute vec4 iF; // stretch, fade in, fade out from
uniform float uTime;
uniform vec2 uGrid;
varying vec2 vUv;
varying vec4 vColor;

vec2 turn(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void main() {
  float age = uTime - iA.w;
  float life = iB.w;
  float k = life > 0.0 ? age / life : 2.0;
  if (age < 0.0 || k >= 1.0) {
    // not born yet, or gone: outside the view
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    vUv = vec2(0.0);
    vColor = vec4(0.0);
    return;
  }
  float drag = iE.w;
  float tt = drag > 0.0001 ? (1.0 - exp(-drag * age)) / drag : age;
  vec3 p = iA.xyz + iB.xyz * tt;
  p.y -= 0.5 * iE.z * age * age;
  float size = mix(iD.x, iD.y, k);
  float ang = iD.z + iD.w * age;
  float mode = iE.y;
  float longer = max(iF.x, 0.0001);
  vec2 q = position.xy;
  vec4 mv;
  if (mode < 0.5) {
    mv = viewMatrix * vec4(p, 1.0);
    mv.xy += turn(q, ang) * size;
  } else if (mode < 1.5) {
    vec2 r = turn(vec2(q.x, q.y * longer), ang) * size;
    mv = viewMatrix * vec4(p + vec3(r.x, 0.0, -r.y), 1.0);
  } else if (mode < 2.5) {
    mv = viewMatrix * vec4(p, 1.0);
    vec3 vel = iB.xyz * exp(-drag * age);
    vel.y -= iE.z * age;
    vec3 vv = (viewMatrix * vec4(vel, 0.0)).xyz;
    vec2 dir = length(vv.xy) > 0.0001 ? normalize(vv.xy) : vec2(0.0, 1.0);
    mv.xy += dir * q.y * size * longer + vec2(-dir.y, dir.x) * q.x * size;
  } else {
    vec3 toCam = cameraPosition - p;
    toCam.y = 0.0;
    vec3 right = length(toCam) > 0.0001 ? normalize(cross(vec3(0.0, 1.0, 0.0), toCam)) : vec3(1.0, 0.0, 0.0);
    mv = viewMatrix * vec4(p + right * q.x * size + vec3(0.0, (q.y + 0.5) * size * longer, 0.0), 1.0);
  }
  gl_Position = projectionMatrix * mv;
  float fin = iF.y > 0.0 ? smoothstep(0.0, iF.y, k) : 1.0;
  float fout = 1.0 - smoothstep(iF.z, 1.0, k);
  vColor = vec4(iC.rgb, iC.a * fin * fout);
  float cell = floor(iE.x + 0.5);
  vec2 c = vec2(mod(cell, uGrid.x), floor(cell / uGrid.x));
  vUv = vec2((c.x + uv.x) / uGrid.x, 1.0 - (c.y + 1.0 - uv.y) / uGrid.y);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float a = t.a * vColor.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb * t.rgb, a);
  #include <colorspace_fragment>
}
`;

type Uniforms = { uTime: { value: number }; uMap: { value: THREE.Texture }; uGrid: { value: THREE.Vector2 } };

/** One blending mode's particles: a ring of instances, the oldest overwritten when it is full. */
class Layer {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private next = 0;
  /** instances written since the last upload: [from, to) in ring order, or the whole ring */
  private dirtyFrom = -1;
  private dirtyCount = 0;

  constructor(
    private readonly capacity: number,
    additive: boolean,
    uniforms: Uniforms,
  ) {
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.attributes.position!);
    this.geo.setAttribute('uv', quad.attributes.uv!);
    ['iA', 'iB', 'iC', 'iD', 'iE', 'iF'].forEach((name, k) => this.geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, k * 4)));
    this.geo.instanceCount = capacity;
    this.mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    // paint first, light over it; both over the telegraphs on the floor
    this.mesh.renderOrder = additive ? 7 : 6;
  }

  /** The 24 numbers of the next instance are written at the offset this returns. */
  slot(): [Float32Array, number] {
    const k = this.next;
    this.next = (this.next + 1) % this.capacity;
    if (this.dirtyFrom < 0) this.dirtyFrom = k;
    this.dirtyCount = Math.min(this.capacity, this.dirtyCount + 1);
    return [this.data, k * STRIDE];
  }

  /** Sends what was written since the last frame. */
  flush(): void {
    if (this.dirtyFrom < 0) return;
    this.buffer.clearUpdateRanges();
    if (this.dirtyCount < this.capacity) {
      const end = this.dirtyFrom + this.dirtyCount;
      if (end <= this.capacity) this.buffer.addUpdateRange(this.dirtyFrom * STRIDE, this.dirtyCount * STRIDE);
      else {
        this.buffer.addUpdateRange(this.dirtyFrom * STRIDE, (this.capacity - this.dirtyFrom) * STRIDE);
        this.buffer.addUpdateRange(0, (end - this.capacity) * STRIDE);
      }
    }
    this.buffer.needsUpdate = true;
    this.dirtyFrom = -1;
    this.dirtyCount = 0;
  }

  clear(): void {
    this.data.fill(0);
    this.next = 0;
    this.dirtyFrom = 0;
    this.dirtyCount = this.capacity;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

const tmp = new THREE.Color();
const RGB = new Map<number, [number, number, number]>();
/** A colour in the renderer's working space (sRGB hex in, linear out), remembered. */
function rgb(hex: number): [number, number, number] {
  let c = RGB.get(hex);
  if (!c) {
    tmp.setHex(hex);
    c = [tmp.r, tmp.g, tmp.b];
    RGB.set(hex, c);
  }
  return c;
}

/**
 * Every particle of the fight in two draw calls (one for light, one for paint): squares showing a sprite of
 * the atlas, moved, turned, grown and faded on the graphics card from what each was born with, so nothing
 * is updated per particle per frame. `time` is the effect clock in seconds; give update() the same clock
 * every frame.
 */
export class Particles {
  readonly group = new THREE.Group();
  /** the clock, seconds (from the first update) */
  time = 0;
  private t0: number | null = null;
  private readonly uniforms: Uniforms = { uTime: { value: 0 }, uMap: { value: atlas() }, uGrid: { value: new THREE.Vector2(ATLAS_COLS, ATLAS_ROWS) } };
  private readonly light: Layer;
  private readonly paint: Layer;

  /** `density`: 1 for the full effects, less on lower picture quality (it can change during a fight). */
  constructor(public density = 1) {
    this.light = new Layer(2600, true, this.uniforms);
    this.paint = new Layer(1200, false, this.uniforms);
    this.group.add(this.paint.mesh, this.light.mesh);
  }

  /** How many of `n` particles this picture quality shows (at least `min`). */
  count(n: number, min = 1): number {
    return Math.max(min, Math.round(n * this.density));
  }

  emit(p: Puff): void {
    const [d, o] = (p.add ? this.light : this.paint).slot();
    const [r, g, b] = rgb(p.color);
    d[o] = p.x;
    d[o + 1] = p.y;
    d[o + 2] = p.z;
    d[o + 3] = this.time + (p.delay ?? 0);
    d[o + 4] = p.vx ?? 0;
    d[o + 5] = p.vy ?? 0;
    d[o + 6] = p.vz ?? 0;
    d[o + 7] = p.life;
    d[o + 8] = r;
    d[o + 9] = g;
    d[o + 10] = b;
    d[o + 11] = p.alpha ?? 1;
    d[o + 12] = p.size;
    d[o + 13] = p.size1 ?? p.size;
    d[o + 14] = p.rot ?? 0;
    d[o + 15] = p.spin ?? 0;
    d[o + 16] = spriteIndex(p.s);
    d[o + 17] = MODE[p.mode ?? 'bill'];
    d[o + 18] = p.g ?? 0;
    d[o + 19] = p.drag ?? 0;
    d[o + 20] = p.stretch ?? 1;
    d[o + 21] = p.fadeIn ?? 0;
    d[o + 22] = p.fadeOut ?? 0.5;
    d[o + 23] = 0;
  }

  /** `clock`: any clock in seconds that only goes forward (performance.now() / 1000, or the gallery's own). */
  update(clock: number): void {
    if (this.t0 === null) this.t0 = clock - this.time;
    this.time = clock - this.t0;
    this.uniforms.uTime.value = this.time;
    this.light.flush();
    this.paint.flush();
  }

  /** Drops everything on screen (the effect gallery, between two effects). */
  clear(): void {
    this.light.clear();
    this.paint.clear();
  }

  dispose(): void {
    this.light.dispose();
    this.paint.dispose();
  }
}
