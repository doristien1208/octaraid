import type * as THREE from 'three';

const MIN_PITCH = 0.2;
const MAX_PITCH = 1.48;
const MIN_DIST = 7;
const MAX_DIST = 32;

/** What a show turns the camera towards: a point, how far of the way (0–1) and how many metres at most. */
export interface Look {
  x: number;
  y: number;
  z: number;
  w: number;
  reach: number;
}

/** Where a cutscene has the camera: the eye, what it looks at, and how much of the picture is the cutscene's (0–1). */
export interface CutShot {
  ex: number;
  ey: number;
  ez: number;
  tx: number;
  ty: number;
  tz: number;
  w: number;
}

/**
 * Third-person orbit camera. Dragging with either mouse button turns it, the wheel zooms, and the
 * top-down view (V) looks almost straight down so ground markers are easy to read. yaw 0 looks north.
 * A left click that does not drag is passed on (choosing a target).
 */
export class CameraRig {
  yaw = 0;
  pitch = 0.78;
  dist = 16;
  /** a left click without dragging, in client pixels */
  onClick: ((x: number, y: number) => void) | null = null;
  private top: { pitch: number; dist: number } | null = null;
  /** how hard the camera is being shaken, 0–1 (it wears off by itself) */
  private trauma = 0;
  private shookAt = 0;
  /** drawn back for a show (a stage's entrance): from when, for how long (ms), how far, how much steeper, towards what */
  private pulled: { t0: number; dur: number; dist: number; pitch: number; look: Look | null } | null = null;
  /** a cutscene has the camera (see direct()) */
  private cut: CutShot | null = null;
  private drag: { id: number; x: number; y: number; button: number; moved: number; at: number } | null = null;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly el: HTMLElement,
  ) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', this.onMenu);
  }

  get topDown(): boolean {
    return this.top !== null;
  }

  toggleTop(): void {
    if (this.top) {
      this.pitch = this.top.pitch;
      this.dist = this.top.dist;
      this.top = null;
    } else {
      this.top = { pitch: this.pitch, dist: this.dist };
      this.pitch = 1.45;
      this.dist = 30;
    }
  }

  /** Ground direction W moves towards. */
  forward(): [number, number] {
    return [-Math.sin(this.yaw), -Math.cos(this.yaw)];
  }

  /** Ground direction D moves towards. */
  right(): [number, number] {
    return [Math.cos(this.yaw), -Math.sin(this.yaw)];
  }

  /** A knock: `amount` 0–1 (a raid-wide is about 0.7). Knocks add up, to 1 at most. */
  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /**
   * For `seconds` the camera draws back by `dist` m and looks from `pitch` rad higher, easing out and back:
   * a stage's entrance (v0.9.2). With `look` it also turns from the player towards that point (the boss that
   * is arriving), `look.w` of the way and `look.reach` m at most, so the player stays in the picture. The
   * player's own angle and zoom are left as they are (dragging, the wheel and the movement keys still work
   * as before), this only adds to them.
   */
  pull(dist: number, pitch: number, seconds: number, look: Look | null = null, now = performance.now()): void {
    this.pulled = { t0: now, dur: seconds * 1000, dist, pitch, look };
  }

  /**
   * A cutscene places the camera (the ultimate's last entrance): call it every frame with where the camera
   * is and what it looks at; `w` blends from the player's own camera (0) to the cutscene's (1), so it can
   * glide over and back. null: the player's own again. While a cutscene has it, dragging and the wheel do
   * nothing, and the player's angle and zoom are as they were when it gives the camera back.
   */
  direct(shot: CutShot | null): void {
    this.cut = shot;
    if (shot) this.drag = null;
  }

  /** `now`: ms, for the shake to wear off (about half a second from a full knock). */
  update(x: number, z: number, now = performance.now()): void {
    let [dist, pitch] = [this.dist, this.pitch];
    let [fx, fy, fz] = [x, 1, z];
    if (this.pulled) {
      const u = (now - this.pulled.t0) / this.pulled.dur;
      if (u >= 1) this.pulled = null;
      else {
        // out over the first fifth, back over the last third
        const ease = (v: number) => v * v * (3 - 2 * v);
        const w = ease(Math.min(1, u / 0.2)) * ease(Math.min(1, (1 - u) / 0.33));
        dist += this.pulled.dist * w;
        pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch + this.pulled.pitch * w));
        const look = this.pulled.look;
        if (look) {
          const far = Math.hypot(look.x - x, look.z - z);
          const k = far > 0.01 ? (w * Math.min(far * look.w, look.reach)) / far : 0;
          fx += (look.x - x) * k;
          fz += (look.z - z) * k;
          fy += (look.y - 1) * w * look.w;
        }
      }
    }
    const c = Math.cos(pitch) * dist;
    let [px, py, pz] = [fx + Math.sin(this.yaw) * c, fy + Math.sin(pitch) * dist, fz + Math.cos(this.yaw) * c];
    const cut = this.cut;
    if (cut && cut.w > 0) {
      const w = Math.min(1, cut.w);
      [px, py, pz] = [px + (cut.ex - px) * w, py + (cut.ey - py) * w, pz + (cut.ez - pz) * w];
      [fx, fy, fz] = [fx + (cut.tx - fx) * w, fy + (cut.ty - fy) * w, fz + (cut.tz - fz) * w];
    }
    this.camera.position.set(px, py, pz);
    this.camera.lookAt(fx, fy, fz);
    const dt = this.shookAt ? Math.min(0.1, (now - this.shookAt) / 1000) : 0;
    this.shookAt = now;
    if (this.trauma <= 0) return;
    // the square of it: small knocks barely show, big ones do
    const s = this.trauma * this.trauma;
    const t = now / 1000;
    this.camera.position.x += s * 0.42 * Math.sin(t * 61) * Math.cos(t * 23);
    this.camera.position.y += s * 0.3 * Math.sin(t * 53 + 1.7);
    this.camera.position.z += s * 0.42 * Math.cos(t * 47 + 0.6) * Math.sin(t * 29);
    this.camera.rotation.z += s * 0.018 * Math.sin(t * 43);
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
  }

  dispose(): void {
    const el = this.el;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointercancel', this.onUp);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('contextmenu', this.onMenu);
  }

  private onDown = (e: PointerEvent) => {
    if (this.cut || (e.button !== 0 && e.button !== 2)) return;
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button, moved: 0, at: performance.now() };
    this.el.setPointerCapture(e.pointerId);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const dx = e.clientX - this.drag.x;
    const dy = e.clientY - this.drag.y;
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    this.drag.moved += Math.abs(dx) + Math.abs(dy);
    if (this.drag.moved < 5) return; // a click wobbles a little before it lets go
    this.yaw -= dx * 0.006;
    this.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, this.pitch + dy * 0.005));
    this.top = null; // turning by hand leaves the top-down view
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (d?.id !== e.pointerId) return;
    this.drag = null;
    if (d.button === 0 && d.moved < 5 && performance.now() - d.at < 500) this.onClick?.(e.clientX, e.clientY);
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.cut) return;
    this.dist = Math.max(MIN_DIST, Math.min(MAX_DIST, this.dist * Math.exp(e.deltaY * 0.001)));
  };

  private onMenu = (e: Event) => e.preventDefault();
}
