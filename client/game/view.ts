import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { RULES, TICK_MS, TICK_RATE } from '../../shared/constants';
import { clock, difficultyName, encounterById, type Encounter } from '../../shared/encounters';
import { LB_SLOT, LIMIT_BREAKS, SPRINT_SLOT, jobById, skillAt, type Fx, type Job, type SkillInfo } from '../../shared/jobs';
import { FOES, type FoeKind } from '../../shared/bosses/foes';
import { DENY_TEXT, END_NAMES, type C2S, type DenyReason, type FightEvent, type GameResult, type GameStartInfo, type SnapFoe, type SnapPlayer, type Snapshot } from '../../shared/protocol';
import { angleDiff, clampToArena, faceTowards, reach } from '../../shared/sim/arena';
import { STATUS, STATUS_IDS } from '../../shared/status';
import type { Audio, Sfx } from '../audio';
import { deathHow, saveLastLog } from '../combatlog';
import { h, store, toast } from '../dom';
import { loadLayout, type Layout } from '../hotbar';
import { BAR_ACTIONS, MOVE_KEYS, actionOf, loadBindings, type Bindings, type MoveKey } from '../keys';
import { hotbarEditor } from '../ui/hotbar-editor';
import { AUTO_HEAL_KEY, effectDensity, loadOthers, loadQuality, pixelRatioFor, settingsModal, shakeOn } from '../ui/common';
import { Ambience } from './ambience';
import { buildArena, type ArenaView } from './arena';
import { loadModels, loadedModels } from './assets';
import { Avatar } from './avatar';
import { makeFoe, type FoeView } from './bosses';
import { CameraRig } from './camera';
import { Effects } from './effects';
import { ASCENT, barsAt, entranceOf, gloomAt, holdOf, isCutscene, shotOf, type Entrance, type Part } from './entrance';
import { Hud, type ResultAction, type SlotState } from './hud';
import { JUMP } from './look';
import { Playback } from './playback';
import { ShowFx } from './showfx';
import { OTHERS_AMOUNT, SkillFx, type At, type Blow, type Use } from './skillfx';
import { Telegraphs } from './telegraphs';
import { StatusFx, type Place } from './statusfx';
import { Vfx, elementOf, type Element } from './vfx';

/** The puff an enemy appears in: rock dust by default, frost for ice, quicksilver for 水銀之手, brass for the dolls. */
const SPAWN_DUST: Partial<Record<FoeKind, number>> = {
  prison: 0xe8c48a,
  iceblock: 0xcfefff,
  hand: 0xd8e4ee,
  liquid: 0xd8e4ee,
  doll: 0xe0b070,
  crystal: 0xd8c8ff,
  lightBeacon: 0xfff0c0,
  darkBeacon: 0x8a5ad8,
  bird: 0xe0b070,
};

/** Where the view sends its messages: the server, or the in-browser fight of the practice mode. */
export interface GameLink {
  send(m: C2S): void;
  leave(): void;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** How high a jump (Space) is `t` seconds after it began: a parabola between take-off and landing. */
function jumpLift(t: number): number {
  const k = (t - JUMP.rise) / (JUMP.land - JUMP.rise);
  return k > 0 && k < 1 ? 4 * k * (1 - k) * JUMP.height : 0;
}
const hittable = (e: SnapFoe) => e.hp > 0 && !e.u && !e.g;

/**
 * A boss that comes with a new stage of the ultimate forms this long after the change, over this long (ms);
 * with an entrance (`Stage.intro`), from 45% to 75% of it. The show (showfx.ts) is timed to the same.
 */
const FORM_DELAY = 600;
const FORM_TIME = 1200;

/** After a clear the results wait this long (ms) for the boss's fall to be seen. */
const RESULTS_AFTER_FALL = 2600;

/** The jobs whose attacks fly to the target (the sound of a skill used). */
const SHOOTS: ReadonlySet<string> = new Set(['priest', 'warden', 'ranger', 'sorcerer', 'summoner']);


/**
 * The 3D fight screen. My character moves locally at once (and reports its position); everyone else is
 * drawn from the server snapshots, a little in the past, smoothed by the playback clock. Skills are
 * requests the server checks; their animations, effects and numbers follow the events in the snapshots.
 */
export class GameView {
  readonly root: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly labels = new CSS2DRenderer();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
  private readonly rig: CameraRig;
  private readonly hud: Hud;
  private readonly arena: ArenaView;
  /** every enemy on screen by id: the boss, its adds, a prison */
  private readonly foes = new Map<string, { view: FoeView; kind: SnapFoe['kd'] }>();
  /** the ultimate's stage as of the last snapshot, and whether this snapshot moved on to the next */
  private stage: number | undefined;
  private staging = false;
  /** bosses that came with a new stage and are still forming: when each starts to (ms) and how long it takes */
  private readonly forming = new Map<string, { at: number; time: number }>();
  /**
   * A stage's entrance being played (entrance.ts has the script): which, since when (ms) and for how long
   * (s), each boss's part in it, where the old boss fell and where the new one arrives, the camera's own
   * angle when it began, and the stage's name for the card a cutscene shows late.
   */
  private entering: {
    kind: Entrance;
    t0: number;
    secs: number;
    parts: Map<string, Part>;
    from: { x: number; z: number };
    at: { x: number; z: number };
    yaw: number;
    /** the way the new boss faces: a cutscene's camera ends in front of it */
    face: number;
    title: [string, string] | null;
    bars: boolean;
  } | null = null;
  /** where a cutscene has the camera this frame, and how much of the picture is its: who stands right in front of it is not drawn */
  private cutEye: { x: number; z: number; w: number } | null = null;
  /** the arena's lights and sky as built: a cutscene darkens them and gives them back */
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Color;
  private gloom = 0;
  /** the entrance of the stage this snapshot moved on to, in seconds (0: none) */
  private entrance = 0;
  /** a stage's name stands on the screen until about then (ms): no banner for its first phase */
  private titledUntil = 0;
  /** one of every enemy kind that is not on the floor at the start, never shown (see warmUp()) */
  private readonly spare: FoeView[] = [];
  private readonly teles: Telegraphs;
  private readonly effects = new Effects();
  /** the particle effects of v0.9: boss attacks going off, hits, landings */
  private readonly vfx = new Vfx(effectDensity(loadQuality()));
  private readonly enc: Encounter;
  private readonly myJob: Job;
  /** which skill sits on which hotbar slot (the player's own layout for this job) */
  private layout: Layout;
  private readonly avatars = new Map<string, Avatar>();
  private readonly names = new Map<string, string>();
  /** the last thing that hit each player, for 倒下了（…）in the combat log */
  private readonly lastHit = new Map<string, string>();
  private readonly snaps: Snapshot[] = [];
  private readonly playback = new Playback();
  private readonly held = new Set<MoveKey>();
  private readonly resize: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private bindings: Bindings = loadBindings();
  private me: { x: number; z: number; f: number; moving: boolean } | null = null;
  private sent = { x: NaN, z: NaN, f: NaN, at: 0 };
  /** the server is moving me (a dash or a leap) */
  private carried = false;
  /** when my last jump (Space) began, performance.now() ms; others' jumps come in the snapshots */
  private myJumpAt = -Infinity;
  /** the tick each other player's last jump began, so its clip starts once */
  private readonly jumpSeen = new Map<string, number>();
  private dead = false;
  private target: string | null = null;
  private last: Snapshot | null = null;
  private over = false;
  private raf = 0;
  private lastFrame = 0;
  private frames = 0;
  /** when each of the boss attacks' sounds last played, ms */
  private readonly soundAt = new Map<Sfx, number>();
  /** mechanic statuses drawn on whoever has them (v0.9) */
  private readonly statusFx: StatusFx;
  /** the players' skills (v0.9.1) */
  private readonly skillFx: SkillFx;
  /** the last skill each player used and how its hit went (the damage events say), for the effect of the hit */
  private readonly blows = new Map<string, { slot: number; blow: Blow }>();
  /** how much of other players' skill effects to draw (the setting): 1, 0.4 or 0 */
  private others = OTHERS_AMOUNT[loadOthers()];
  /** the air of the arena, the mist round it, dust at running feet (v0.9.2) */
  private readonly ambience: Ambience;
  /** the big moments (v0.9.2): signature moves, the ultimate changing stage, a boss falling or nearly down */
  private readonly show: ShowFx;
  /** enemies seen with HP left: the show of one's fall is played when it has none any more */
  private readonly alive = new Set<string>();
  /** how high each character was drawn last frame, to tell when it comes down */
  private readonly lifted = new Map<string, number>();
  /** the results wait for the last boss to fall */
  private resultsTimer = 0;
  /** where everyone on screen is drawn this frame (players and enemies), for what is drawn on them */
  private readonly places = new Map<string, Place>();
  private fpsFrom = 0;
  private lastCount = -1;
  private lbFull = false;
  /** a fixed point for the camera instead of my character (the gallery) */
  private focusAt: { x: number; z: number } | null = null;

  constructor(
    readonly info: GameStartInfo,
    private readonly meId: string,
    private readonly link: GameLink,
    private readonly audio: Audio,
  ) {
    this.enc = encounterById(info.enc);
    const mine = info.players.find((p) => p.id === meId);
    this.myJob = jobById(mine?.job ?? 'guardian');
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(pixelRatioFor(loadQuality()));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = this.renderer.domElement;
    canvas.className = 'game-canvas';
    this.labels.domElement.className = 'game-labels';

    this.hud = new Hud(info, meId, {
      chat: (text) => link.send({ t: 'chat', text }),
      leave: () => link.leave(),
      endTest: () => link.send({ t: 'endtest' }),
      settings: () => settingsModal(audio, () => this.reloadKeys(), this.myJob.id),
      target: (id) => this.pick(id),
      use: (slot) => this.useSkill(slot),
      editBar: () =>
        hotbarEditor(this.myJob.id, (layout) => {
          this.layout = layout;
          this.hud.setLayout(layout);
        }),
    });
    this.layout = loadLayout(this.myJob.id);
    this.hud.setLayout(this.layout);
    this.hud.setBindings(this.bindings);
    // (the two black bars of a cutscene lie over the picture and under the HUD)
    this.root = h('div', { class: 'game' }, canvas, this.labels.domElement, h('div', { class: 'cine-bar top' }), h('div', { class: 'cine-bar bottom' }), this.hud.el);

    const theme = this.enc.theme;
    this.sky = new THREE.Color(theme.sky);
    this.scene.background = this.sky.clone();
    this.scene.fog = new THREE.Fog(theme.sky, 70, 170);
    this.hemi = new THREE.HemisphereLight(0xffffff, new THREE.Color(theme.outside), 1.6);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(-12, 30, 14);
    this.sun = sun;
    this.scene.add(sun);

    this.arena = buildArena(this.enc);
    this.teles = new Telegraphs(this.enc.arena, this.vfx);
    this.scene.add(this.arena.group);
    for (const f of info.foes) this.addFoe(f.id, f.kind);
    this.scene.add(this.teles.group);
    this.scene.add(this.effects.group);
    this.scene.add(this.vfx.group);
    // on a pale floor (the frozen lake) light is lost: the effects are painted instead
    this.vfx.bright = new THREE.Color(theme.floor).getHSL({ h: 0, s: 0, l: 0 }).l > 0.75;
    this.vfx.size = this.enc.arena.size;
    this.statusFx = new StatusFx(this.vfx, this.enc.arena);
    this.statusFx.others = this.others;
    this.scene.add(this.statusFx.group);
    this.skillFx = new SkillFx(this.vfx);
    this.ambience = new Ambience(this.vfx, this.enc);
    this.scene.add(this.ambience.group);
    this.show = new ShowFx(this.vfx);
    for (const fx of [this.vfx, this.skillFx, this.show]) {
      fx.onShake = (amount, x, z) => this.shake(amount, x, z);
      fx.onFlash = (color, amount) => {
        if (shakeOn()) this.hud.flash(`#${color.toString(16).padStart(6, '0')}`, amount);
      };
    }
    for (const p of info.players) this.names.set(p.id, p.name);
    this.buildAvatars();
    // the KayKit models normally arrive while the room is waiting; if not, swap them in when they do
    if (!loadedModels())
      void loadModels().then((m) => {
        if (m && this.raf) this.buildAvatars();
      });

    this.rig = new CameraRig(this.camera, canvas);
    this.rig.onClick = (x, y) => this.clickPick(x, y);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('octaraid:quality', this.onQuality);
    window.addEventListener('octaraid:others', this.onOthers);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(this.root);
    this.warmUp();
    this.raf = requestAnimationFrame(this.frame);
  }

  private buildAvatars(): void {
    const models = loadedModels();
    for (const p of this.info.players) {
      const old = this.avatars.get(p.id);
      if (old) {
        this.scene.remove(old.root);
        old.dispose();
      }
      const a = new Avatar(jobById(p.job), p.name, p.id === this.meId, models);
      a.root.visible = !!old?.root.visible;
      this.avatars.set(p.id, a);
      this.scene.add(a.root);
    }
    if (this.target) this.pick(this.target);
    if (this.focusAt) this.avatars.get(this.meId)?.hideMarker();
    // models that arrived after the fight began: their shaders now, not at their first skill
    if (this.raf) for (const a of this.avatars.values()) this.compileAll(a.root);
  }

  /**
   * Builds every shader `root` can need, also those of the parts that are hidden for now (a character's
   * other weapon, what only shows during one skill): each would otherwise be built the first time it shows.
   */
  private compileAll(root: THREE.Object3D): void {
    const hidden: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.visible) return;
      hidden.push(o);
      o.visible = true;
    });
    this.renderer.compile(root, this.camera, this.scene);
    for (const o of hidden) o.visible = false;
  }

  /**
   * Builds the shaders of every enemy that may come later (adds, a prison rock, an ice block) while the
   * fight loads: the first of a kind to appear would otherwise stop the picture for a moment while its
   * shader is built (v0.9: measured at 25–50 ms on a fast machine). One of each kind is made, never added
   * to the scene, and kept until the fight is over, or the renderer would throw the shaders away again.
   */
  private warmUp(): void {
    const holder = new THREE.Group();
    const here = new Set([...this.foes.values()].map((f) => f.kind));
    for (const kind of Object.keys(FOES) as FoeKind[]) {
      if (here.has(kind)) continue;
      const view = makeFoe(kind);
      this.spare.push(view);
      holder.add(view.root);
    }
    this.compileAll(holder);
    for (const f of this.foes.values()) this.compileAll(f.view.root);
    for (const a of this.avatars.values()) this.compileAll(a.root);
  }

  private addFoe(id: string, kind: SnapFoe['kd']): void {
    if (this.foes.has(id)) return;
    const view = makeFoe(kind);
    this.foes.set(id, { view, kind });
    if (this.staging && FOES[kind].boss) {
      // hidden until the show of the new stage has it form (see the frame loop): later and slower in a long entrance
      const secs = this.entrance;
      this.forming.set(id, secs > 0 ? { at: performance.now() + secs * 450, time: secs * 300 } : { at: performance.now() + FORM_DELAY, time: FORM_TIME });
      view.root.visible = false;
    }
    this.names.set(id, FOES[kind].name);
    this.scene.add(view.root);
  }

  /**
   * The ultimate went from stage `from` to stage `to`: the show of it (showfx.ts). A stage with an entrance
   * (`Stage.intro`) has its bosses arrive in their own way (entrance.ts: the models are held to its script in
   * the frame loop), the stage's name stands across the screen and a sound goes with it. For the two short
   * ones the camera draws back and turns towards where they arrive; the last one is a cutscene: the fight
   * stands still, the HUD goes, two black bars come in and the camera is the script's (see cutscene()).
   */
  private onStage(from: number, to: number, s: Snapshot): void {
    const bosses = s.e.filter((e) => FOES[e.kd].boss && e.g !== 1 && e.hp > 0);
    const lead = bosses[0] ?? s.e[0];
    if (!lead) return;
    // the boss of the stage before, as long as it is still there to see (not what it had summoned: 熾核 and 凍核
    // come back as adds in P3), and where it is drawn
    const gone = s.e.filter((e) => FOES[e.kd].boss && (e.g === 1 || e.hp <= 0));
    const fallen = gone.find((e) => e.i === `boss${from}`) ?? gone.find((e) => e.hp <= 0 && !bosses.some((b) => b.kd === e.kd)) ?? gone.find((e) => e.hp <= 0);
    const old = fallen ? (this.foes.get(fallen.i)?.view.root.position ?? fallen) : undefined;
    const secs = this.entrance;
    const kind = secs > 0 ? entranceOf(lead.kd) : null;
    this.endEntrance();
    this.show.transition(from, to, { x: lead.x, z: lead.z }, this.enc.arena.size, secs, old ? { x: old.x, z: old.z } : undefined);
    if (secs <= 0) return;
    const [over, name] = (this.enc.stages?.[to] ?? '').split('：');
    const title: [string, string] = [name ?? over ?? '', name ? (over ?? '') : ''];
    // the stage's first phase would announce the same name again right after
    this.titledUntil = performance.now() + secs * 1000 + 1500;
    if (kind) {
      // its bosses arrive as the script says, not by growing in
      const parts = new Map<string, Part>();
      if (fallen) parts.set(fallen.i, 'old');
      bosses.forEach((e, k) => parts.set(e.i, k ? 'twin' : 'lead'));
      for (const id of parts.keys()) this.forming.delete(id);
      const cut = isCutscene(kind);
      this.entering = { kind, t0: performance.now(), secs, parts, from: old ? { x: old.x, z: old.z } : { x: lead.x, z: lead.z }, at: { x: lead.x, z: lead.z }, yaw: this.rig.yaw, face: lead.f, title: cut ? title : null, bars: false };
      this.audio.entrance(kind, secs);
      if (cut) {
        this.held.clear();
        return;
      }
    }
    // the camera takes in all the bosses that arrive
    const n = Math.max(1, bosses.length);
    const at = { x: bosses.reduce((v, e) => v + e.x, 0) / n, z: bosses.reduce((v, e) => v + e.z, 0) / n };
    // (two that come down from the sky: further back and higher up than for one that is put together on the spot)
    if (kind === 'meteors') this.rig.pull(7, -0.16, secs, { x: at.x, y: 3.2, z: at.z, w: 0.75, reach: 11 });
    else this.rig.pull(3, -0.08, secs, { x: at.x, y: 3.4, z: at.z, w: 0.7, reach: 10 });
    this.hud.title(title[0], title[1], secs, false);
  }

  /**
   * Holds an enemy that has a part in the entrance being played to its script for this frame: whether it is
   * drawn, how (FoeView.direct()), and where: (x, z) is where the snapshots have it, what comes back is where
   * it is drawn. Once the script lets go of it, it is itself again.
   */
  private directFoe(id: string, view: FoeView, x: number, z: number, now: number): [number, number] {
    const en = this.entering;
    const part = en?.parts.get(id);
    if (!en || !part) return [x, z];
    const hold = holdOf(en.kind, part, (now - en.t0) / 1000, en.secs);
    if (!hold) {
      en.parts.delete(id);
      view.direct?.(null);
      view.root.visible = true;
      return [x, z];
    }
    view.root.visible = hold.shown;
    view.direct?.(hold);
    if (hold.along !== undefined) {
      // the old boss drifts to where the new one arrives while it rises
      return [en.from.x + (en.at.x - en.from.x) * hold.along, en.from.z + (en.at.z - en.from.z) * hold.along];
    }
    if (hold.slide) {
      // a meteor: in from outside the arena, on the line from the middle through its place
      const d = Math.hypot(x, z);
      const [ux, uz] = d > 0.5 ? [x / d, z / d] : [0, -1];
      return [x + ux * hold.slide, z + uz * hold.slide];
    }
    return [x, z];
  }

  /**
   * The cutscene of an entrance, every frame: the camera where the script has it (round the boss, wherever
   * it is between where the old one fell and where the new one lands; never outside the walls), the black
   * bars and the HUD (what is drawn on the party for its statuses goes with the HUD), the arena's light, and
   * the stage's name when the new form touches down. Also ends an entrance whose time is up.
   */
  private cutscene(now: number): void {
    const en = this.entering;
    if (!en) return;
    const t = (now - en.t0) / 1000;
    if (t >= en.secs + 0.3) return this.endEntrance();
    if (!isCutscene(en.kind)) return;
    const shot = shotOf(t, en.secs);
    const old = holdOf(en.kind, 'old', t, en.secs);
    const along = old?.shown ? (old.along ?? 0) : 1;
    const [cx, cz] = [en.from.x + (en.at.x - en.from.x) * along, en.from.z + (en.at.z - en.from.z) * along];
    // from the player's side round to the front of the new form, swinging out to the side that is on the way
    const round = angleDiff(en.yaw, en.face);
    const a = en.yaw + (round < 0 ? -1 : 1) * shot.turn + round * shot.front;
    const [ex, ez] = clampToArena(this.enc.arena, cx + Math.sin(a) * shot.dist, cz + Math.cos(a) * shot.dist, 1.5);
    this.rig.direct({ ex, ey: shot.eye, ez, tx: cx, ty: shot.look, tz: cz, w: shot.w });
    this.cutEye = { x: ex, z: ez, w: shot.w };
    const bars = barsAt(t, en.secs);
    if (bars !== en.bars) {
      en.bars = bars;
      this.root.classList.toggle('cine', bars);
      // (the party's shield bubbles and the like would hang in front of the lens, their owners not drawn)
      this.statusFx.group.visible = !bars;
    }
    this.setGloom(gloomAt(t, en.secs));
    if (en.title && t >= en.secs * ASCENT.landed) {
      // its name, as it stands there: on past the end of the cutscene, while the HUD comes back
      this.hud.title(en.title[0], en.title[1], en.secs * (1 - ASCENT.landed) + 1.2, true);
      en.title = null;
    }
  }

  /** Someone at (x, z) stands right in front of a cutscene's camera: they would fill the picture, so they are not drawn. */
  private inShot(x: number, z: number): boolean {
    const eye = this.cutEye;
    return !!eye && eye.w > 0.35 && Math.hypot(x - eye.x, z - eye.z) < 9.5;
  }

  /** The entrance is over (or another change of stage cut it short): everything it held is itself again. */
  private endEntrance(): void {
    const en = this.entering;
    if (!en) return;
    this.entering = null;
    for (const [id, part] of en.parts) {
      const f = this.foes.get(id);
      // (the old boss stays as the script left it, hidden, until it is gone from the snapshots)
      if (!f || part === 'old') continue;
      f.view.direct?.(null);
      f.view.root.visible = true;
    }
    this.rig.direct(null);
    this.cutEye = null;
    this.root.classList.remove('cine');
    this.statusFx.group.visible = true;
    this.setGloom(0);
  }

  /** How dark a cutscene has the arena, 0 … 1: its lights and its sky go down together (colours only: no shader is built). */
  private setGloom(g: number): void {
    if (g === this.gloom) return;
    this.gloom = g;
    this.hemi.intensity = 1.6 * (1 - 0.62 * g);
    this.sun.intensity = 1.8 * (1 - 0.72 * g);
    (this.scene.background as THREE.Color).copy(this.sky).multiplyScalar(1 - 0.6 * g);
    this.scene.fog?.color.copy(this.sky).multiplyScalar(1 - 0.6 * g);
  }

  /** A cutscene is on: the fight stands still (the snapshots say so), so nothing the player does goes anywhere. */
  private get locked(): boolean {
    const arriving: readonly number[] | undefined = this.last?.sg?.[3];
    return arriving?.[2] === 1;
  }

  /** Enemies come (adds, a prison) and go (gone from the snapshot after they sank away). */
  private syncFoes(s: Snapshot): void {
    for (const e of s.e) {
      if (!this.foes.has(e.i)) {
        this.addFoe(e.i, e.kd);
        if (s.ph === 1) this.vfx.appear(e.x, e.z, FOES[e.kd].ring + 0.6, SPAWN_DUST[e.kd] ?? 0xc8b49a);
      }
      const f = this.foes.get(e.i)!;
      if (e.hp > 0) this.alive.add(e.i);
      else if (this.alive.delete(e.i) && !this.staging) {
        // it went down (a change of stage has its own show for the boss that goes)
        const at = f.view.root.visible ? f.view.root.position : e;
        this.show.defeat(at.x, at.z, FOES[e.kd].ring, elementOf(e.kd), FOES[e.kd].boss);
      }
      f.view.setState(e.u === 1, e.g === 1);
      f.view.setCasting(e.c ? e.c[0] : null);
      f.view.setStatuses?.(e.st);
    }
    for (const [id, f] of this.foes) {
      if (s.e.some((e) => e.i === id)) continue;
      this.scene.remove(f.view.root);
      f.view.dispose();
      this.foes.delete(id);
      this.places.delete(id);
      this.forming.delete(id);
      this.alive.delete(id);
    }
  }

  // ------------------------------------------------------------- from the server

  onSnap(s: Snapshot): void {
    this.snaps.push(s);
    if (this.snaps.length > 90) this.snaps.shift();
    this.playback.observe(s.k, performance.now());
    this.last = s;
    const mine = s.p.find((x) => x.i === this.meId);
    if (mine) {
      if (!this.me) this.me = { x: mine.x, z: mine.z, f: mine.f, moving: false };
      // a dash or a jump: follow the server; when it ends, carry on from where it put me
      if (mine.fm || this.carried) {
        this.me.x = mine.x;
        this.me.z = mine.z;
        this.me.f = mine.f;
        this.sent = { x: mine.x, z: mine.z, f: mine.f, at: performance.now() };
      }
      this.carried = mine.fm === 1;
      if (mine.d !== (this.dead ? 1 : 0)) {
        this.dead = mine.d === 1;
        if (this.dead) this.held.clear();
      }
    }
    // the ultimate moved on to its next stage: the bosses that come with it form over a moment
    const stage = s.sg?.[0];
    const from = this.stage;
    this.staging = stage !== undefined && from !== undefined && stage !== from;
    this.entrance = this.staging && s.sg?.[3] ? s.sg[3][1] / TICK_RATE : 0;
    this.stage = stage;
    this.syncFoes(s);
    if (this.staging) this.onStage(from!, stage!, s);
    this.staging = false;
    // what went off this tick flashes where it is, before the list drops it
    this.teles.element = this.mainElement();
    // one moment for the whole snapshot: the telegraphs count what goes off together
    const at = performance.now();
    for (const e of s.ev ?? []) if (e.k === 'strike') this.teles.strike(e, at);
    this.teles.update(s.tg, (id) => this.drawnAt(id), at);
    this.statusFx.sync(s, this.meId);
    this.hud.freeze(this.teles.freezeLeft(s.tg));
    this.arena.setBroken(s.pb ?? []);
    for (const e of s.ev ?? []) this.onEvent(e, s);
    const count = this.hud.onSnap(s, this.target, this.slotStates(s));
    if (count !== this.lastCount) {
      if (count > 0 && count <= 5) this.audio.play('beep');
      if (count === 0 && this.lastCount > 0) this.audio.play('go');
      this.lastCount = count;
    }
    const full = s.lb >= 1000;
    if (full && !this.lbFull) this.audio.play('lbReady');
    this.lbFull = full;
    this.effects.setZones(
      (s.zn ?? []).map((z) => ({ key: `${z.o}/${z.s}`, x: z.x, z: z.z, r: z.r, color: STATUS_IDS[z.s] === 'ley' ? '#ff5ad2' : '#8affc0' })),
    );
    // a target that is gone (a dead enemy, a boss between phases) is dropped
    if (this.isFoe(this.target) && !s.e.some((e) => e.i === this.target && hittable(e))) this.pick(null);
    if (s.ph === 2) this.over = true;
  }

  /** The server did not accept a step: go where it says. */
  onCorrection(x: number, z: number): void {
    if (!this.me) return;
    this.me.x = x;
    this.me.z = z;
    this.sent.x = x;
    this.sent.z = z;
  }

  onDeny(slot: number, why: DenyReason): void {
    if (why === 'gcd') return; // pressing early is normal: the hotbar's sweep already says when
    this.hud.deny(slot === LB_SLOT && why === 'lb' ? '極限技量表未滿' : DENY_TEXT[why]);
    this.audio.play('deny');
  }

  onEnd(result: GameResult, actions?: readonly ResultAction[]): void {
    this.over = true;
    this.held.clear();
    // (a fight that ends in the middle of a cutscene: the HUD has to be there for the results)
    this.endEntrance();
    this.closeLog(result);
    const clear = result.reason === 'clear';
    this.audio.play(clear ? 'win' : result.reason === 'test' ? 'chime' : 'lose');
    if (clear) for (const [id, a] of this.avatars) if (!this.last?.p.find((p) => p.i === id)?.d) a.cheer();
    // a clear: the last boss is still falling (showfx.ts, about a second and a half); the results come after it
    window.clearTimeout(this.resultsTimer);
    if (clear) this.resultsTimer = window.setTimeout(() => this.hud.showResults(result, actions), RESULTS_AFTER_FALL);
    else this.hud.showResults(result, actions);
  }

  /**
   * The fight is over: the combat log ends with how it went and who went down to what, and is kept for
   * looking back at it from the waiting room (v0.9.2).
   */
  private closeLog(result: GameResult): void {
    const name = `${this.enc.name} ${difficultyName(this.info.hard, this.enc.id)}`;
    const how = `${END_NAMES[result.reason]}，戰鬥時間 ${clock(result.time)}`;
    this.hud.logCombat('info', `—— ${name}：${how} ——`);
    for (const d of result.deaths ?? []) this.hud.logCombat('death', `${clock(d.t)} ${this.who(d.i)} 倒地：${d.n}（${deathHow(d)}）`, d.i === this.meId);
    saveLastLog({ title: `${name}：${how}`, lines: [...this.hud.combatLines()] });
  }

  addChat(name: string, text: string): void {
    this.hud.addChat(name, text);
  }

  setHost(host: boolean): void {
    this.hud.setHost(host);
  }

  /** A group picture: no HUD, no name plates, no marker under me, the camera on (x, z). */
  showcase(x: number, z: number): void {
    this.focusAt = { x, z };
    this.hud.el.style.display = 'none';
    this.labels.domElement.style.display = 'none';
    this.avatars.get(this.meId)?.hideMarker();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('octaraid:quality', this.onQuality);
    window.removeEventListener('octaraid:others', this.onOthers);
    this.resize.disconnect();
    window.clearTimeout(this.resultsTimer);
    this.rig.dispose();
    this.arena.dispose();
    for (const f of this.foes.values()) f.view.dispose();
    for (const v of this.spare) v.dispose();
    this.teles.dispose();
    this.effects.dispose();
    this.statusFx.dispose();
    this.ambience.dispose();
    this.show.dispose();
    this.vfx.dispose();
    for (const a of this.avatars.values()) a.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // browsers allow only a few WebGL contexts per page
    this.root.remove();
  }

  // ------------------------------------------------------------- events: animations, effects, numbers

  private where(id: string): { x: number; y: number; z: number } {
    if (id === this.meId && this.me) return { x: this.me.x, y: 1.1, z: this.me.z };
    const a = this.avatars.get(id);
    if (a) return { x: a.root.position.x, y: 1.1, z: a.root.position.z };
    const f = this.foes.get(id);
    if (f) return { x: f.view.root.position.x, y: FOES[f.kind].boss ? 2.6 : 1.4, z: f.view.root.position.z };
    return { x: 0, y: 1, z: 0 };
  }

  /** What the fight's boss is made of (the first boss on the floor): what pools give off, what unmarked hits look like. */
  private mainElement(): Element {
    for (const f of this.foes.values()) if (FOES[f.kind].boss) return elementOf(f.kind);
    return 'rock';
  }

  /** What this enemy's attacks are made of (the fight's boss when it is not on the floor any more). */
  private elementOfFoe(id: string | undefined): Element {
    const f = id ? this.foes.get(id) : undefined;
    return f ? elementOf(f.kind) : this.mainElement();
  }

  /** The circles players stand in, for what rises in them. */
  private zoneList(s: Snapshot): { x: number; z: number; r: number; ley: boolean }[] {
    return (s.zn ?? []).map((z) => ({ x: z.x, z: z.z, r: z.r, ley: STATUS_IDS[z.s] === 'ley' }));
  }

  /** Notes where someone is drawn this frame. */
  private place(id: string, x: number, z: number, f: number, y: number): void {
    const p = this.places.get(id);
    if (p) [p.x, p.z, p.f, p.y] = [x, z, f, y];
    else this.places.set(id, { x, z, f, y });
  }

  /** A sound that many things can ask for in the same moment (eight circles going off): once is enough. */
  private sound(name: Sfx): void {
    const now = performance.now();
    if (now - (this.soundAt.get(name) ?? -1e9) < 90) return;
    this.soundAt.set(name, now);
    this.audio.play(name);
  }

  /** Something heavy happened at (x, z): the camera shakes, less the further from me it was. */
  private shake(amount: number, x: number, z: number): void {
    if (!shakeOn()) return;
    const me = this.me ?? { x: 0, z: 0 };
    const d = Math.hypot(x - me.x, z - me.z);
    this.rig.shake(amount * Math.max(0.25, 1 - d / 40));
  }

  /** Where a player is drawn this frame (null when they are not on screen). */
  private drawnAt(id: string): { x: number; z: number } | null {
    if (id === this.meId && this.me) return this.me;
    const a = this.avatars.get(id);
    return a?.root.visible ? { x: a.root.position.x, z: a.root.position.z } : null;
  }

  private isFoe(id: string | null | undefined): boolean {
    return !!id && (this.foes.has(id) || this.info.foes.some((f) => f.id === id));
  }

  /** My character cannot move: shut in a 岩牢, or frozen by 深度凍結. */
  private stunned(): boolean {
    const mine = this.last?.p.find((p) => p.i === this.meId);
    return !!mine?.st?.some((x) => STATUS[STATUS_IDS[x[0]]!]?.stun);
  }

  /** My walking speed now, as the server allows it (疾走). */
  private mySpeed(): number {
    const mine = this.last?.p.find((p) => p.i === this.meId);
    let mul = 1;
    for (const x of mine?.st ?? []) mul = Math.max(mul, STATUS[STATUS_IDS[x[0]]!]?.speed ?? 1);
    return RULES.moveSpeed * mul;
  }

  private jobOf(id: string): Job | null {
    const p = this.info.players.find((x) => x.id === id);
    return p ? jobById(p.job) : null;
  }

  private onEvent(e: FightEvent, s: Snapshot): void {
    switch (e.k) {
      case 'cast': {
        this.avatars.get(e.i)?.setCasting(true);
        if (e.i === this.meId) this.audio.play('cast');
        return;
      }
      case 'intr':
        this.avatars.get(e.i)?.setCasting(false);
        if (e.i === this.meId) this.hud.deny('詠唱中斷');
        return;
      case 'use':
        return this.onUse(e.i, e.s, e.st ?? 0, e.t);
      case 'dmg':
        return this.onDamage(e);
      case 'pet': {
        // 星龍: a breath from its mouth to the target; the last one ends in a blast on the ground
        const mouth = this.avatars.get(e.i)?.dragonMouth();
        const from = mouth ? { x: mouth.x, y: mouth.y, z: mouth.z } : this.where(e.i);
        const target = e.t;
        this.skillFx.pet(from, () => this.spot(target), this.reachOf(target), e.f === 1, this.amountOf(e.i));
        return;
      }
      case 'heal': {
        const at = this.where(e.t);
        if (!e.hot) {
          const max = this.last?.p.find((p) => p.i === e.t)?.mh ?? 10_000;
          this.skillFx.heal(at.x, at.z, e.a / Math.max(1, max), e.c === 1, this.amountOf(e.s, e.t));
        }
        if (e.t === this.meId || e.s === this.meId) this.effects.text(at.x, 2.1, at.z, `+${e.a.toLocaleString()}${e.c ? '!' : ''}`, `heal ${e.c ? 'crit' : ''} ${e.hot ? 'small' : ''}`);
        if (e.s === this.meId && !e.hot) this.audio.play('heal');
        // heals I give or get, not the ticks of heal-over-time (too many lines)
        if (!e.hot && e.s && (e.t === this.meId || e.s === this.meId)) {
          const skill = this.skillName(e.s, e.sk);
          this.hud.logCombat('heal', `${this.who(e.s)}${skill ? `的「${skill}」` : ''} → ${this.who(e.t)} +${e.a.toLocaleString()}${e.c ? '（暴擊）' : ''}`);
        }
        return;
      }
      case 'die': {
        this.avatars.get(e.i)?.setDead(true);
        if (e.i === this.meId) {
          this.audio.play('die');
          // falling has its own line (the fell event comes first)
          if (!s.ev?.some((x) => x.k === 'fell' && x.i === e.i)) this.hud.announce('你倒下了：等待補師復活', 'bad');
        }
        const name = this.names.get(e.i);
        if (name) this.hud.addChat('', `${name} 倒地`);
        // what did it and by how much it overshot their HP (the results list the same)
        const cause = e.n ? `${e.n}，${deathHow(e)}` : this.lastHit.get(e.i);
        this.hud.logCombat('death', `${this.who(e.i)} 倒下了${cause ? `（${cause}）` : ''}`, e.i === this.meId);
        return;
      }
      case 'raise': {
        this.avatars.get(e.i)?.setDead(false);
        const at = this.where(e.i);
        this.vfx.rise(at.x, at.z, 0xfff3b0);
        this.skillFx.raise(at.x, at.z, this.amountOf(e.by, e.i));
        if (e.i === this.meId) this.audio.play('raise');
        const name = this.names.get(e.i);
        if (name) this.hud.addChat('', e.by ? `${name} 被 ${this.names.get(e.by) ?? ''} 復活` : `${name} 自己站了起來`);
        this.hud.logCombat('info', e.by ? `${this.who(e.i)} 被 ${this.who(e.by)} 復活` : `${this.who(e.i)} 自己站了起來`);
        return;
      }
      case 'lb':
        return this.onLimitBreak(e.i, e.r, s);
      case 'bcast': {
        this.hud.castKind(e.i, e.m);
        this.hud.logCombat('cast', `${this.who(e.i)} 開始詠唱「${e.n}」`);
        this.audio.play('warn');
        // the moves with a show of their own build up while they are cast (the boss's place is read every frame)
        const caster = this.foes.get(e.i);
        if (caster) this.show.windup(e.n, caster.view.root.position, elementOf(caster.kind), e.d / TICK_RATE, this.enc.arena.size);
        // the boss scripts mark their busters with a telegraph; the training dummy has none
        if (e.m === 'buster' && e.t && this.foes.get(e.i)?.kind === 'dummy') {
          const t = e.t;
          this.effects.mark(() => this.where(t), '#ff3b3b', e.d / TICK_RATE);
        }
        if (e.m === 'enrage') {
          this.hud.announce(`${e.n}：快打倒它！`, 'bad');
          this.statusFx.enrage(e.i, true);
        }
        return;
      }
      case 'boss':
        return this.onBossMove(e);
      case 'phase': {
        // the first phase starts with the fight, and a stage with an entrance has shown its name: no banner for those
        if (s.el > TICK_RATE && performance.now() > this.titledUntil) this.hud.announce(e.u ? `${e.n}：先打倒小怪` : e.n, 'phase');
        this.hud.logCombat('info', `── ${e.n} ──`);
        if (e.u) this.audio.play('warn');
        // a new phase cuts off whatever was being cast
        this.show.stop();
        return;
      }
      case 'fail': {
        const at = this.where(e.i);
        this.effects.text(at.x, 2.9, at.z, `失誤：${e.n}`, 'fail');
        this.hud.logCombat('fail', `${this.who(e.i)} 失誤：${e.n}`);
        if (e.i === this.meId) this.audio.play('deny');
        return;
      }
      case 'clean':
        this.hud.flashLb(`${e.n} 零失誤：極限技 +${RULES.lbClean}%`);
        return;
      case 'kb': {
        const at = this.where(e.i);
        this.vfx.sparks(at.x, 0.8, at.z, 0xffffff, 6, 5, 0.3);
        return;
      }
      case 'strike': {
        // a boss attack went off: its blast, by its shape and by what that enemy is made of
        const el = this.elementOfFoe(e.f);
        this.vfx.strike(e, el);
        const shape = e.s[0];
        if (e.ok === 0) this.sound('fail');
        else if (e.ok === 1 && (shape === 'T' || e.c === 'y' || e.c === 'c')) this.sound('chime');
        else if (shape === 'g' || el === 'bolt' || el === 'arc') this.sound('zap');
        else if (shape === 'l' || shape === 'f' || shape === 'k') this.sound('sweep');
        else this.sound('boom');
        return;
      }
      case 'fell': {
        this.hud.logCombat('death', `${this.who(e.i)} 掉下懸崖`);
        const name = this.names.get(e.i);
        if (name) this.hud.addChat('', `${name} 掉下懸崖`);
        if (e.i === this.meId) this.hud.announce('掉下懸崖了：等待補師復活', 'bad');
        return;
      }
      case 'spawn':
        return;
    }
  }

  /** An enemy move went off. */
  private onBossMove(e: Extract<FightEvent, { k: 'boss' }>): void {
    const f = this.foes.get(e.i);
    const b = f?.view.root.position ?? new THREE.Vector3();
    const el = f ? elementOf(f.kind) : this.mainElement();
    switch (e.m) {
      case 'auto':
        if (e.t) {
          const at = this.where(e.t);
          this.vfx.claw(at.x, 1.2, at.z, el);
        }
        break;
      case 'buster':
        if (e.t) {
          const at = this.where(e.t);
          this.vfx.buster(at.x, at.z, el);
          this.avatars.get(e.t)?.hurt();
        }
        break;
      case 'raidwide':
        // a signature move has its own show; the others the plain blast
        if (!this.show.signature(e.n, b, el, this.enc.arena.size, this.party())) this.vfx.raidwide(b.x, b.z, el);
        break;
      case 'jump':
        f?.view.act('jump');
        this.vfx.appear(b.x, b.z, f ? FOES[f.kind].ring + 1.5 : 4, 0xc8b49a);
        break;
      case 'prison':
        if (e.t) {
          const at = this.where(e.t);
          this.vfx.appear(at.x, at.z, 1.8, 0xe8c48a);
          const name = this.names.get(e.t);
          if (e.t === this.meId) this.hud.announce('被困在岩牢裡：等隊友打破', 'bad');
          else if (name) this.hud.addChat('', `${name} 被困在岩牢裡：快打破它`);
        }
        break;
      case 'adds':
        this.hud.addChat(
          '',
          e.n === '獵殺人偶'
            ? '獵殺人偶出現了：被盯上的人帶著它遠離王，大家把它打到 25% 以下，再帶進核心或手的圈裡回收（血太多就帶進去會滅團）'
            : '小怪出現了：坦克接住，其他人集火',
        );
        break;
      case 'key':
        // 時之鳥 and the crystals (起源陣)
        if (e.n === '時之鑰') {
          this.vfx.rise(b.x, b.z, 0xffd75a, 1.4);
          this.hud.addChat('', '時之鳥碰到了所有審判晶石，變成金色：全隊得到時之鑰，P4 的未來視看得到');
        } else if (e.n === '晶石碎裂') {
          this.vfx.sparks(b.x, 1, b.z, 0xc9a8ff, 14, 7, 0.5);
          this.hud.addChat('', '審判晶石放得太靠近王或另一顆晶石，碎掉了');
        } else this.hud.addChat('', '時之鳥沒碰到全部審判晶石：P4 會看不到未來視');
        break;
      case 'revive':
        this.vfx.rise(b.x, b.z, 0xff7a2c);
        this.hud.addChat('', `${this.names.get(e.i) ?? '小怪'}又站起來了：要一起打倒`);
        break;
      case 'bomb':
        // its blast is the `strike` of its circle
        break;
      case 'charge':
        f?.view.act('charge');
        // a charge's strip has its own `strike`; an image striking from where it stands (時間停止) has not
        if (e.t && this.last?.e.find((x) => x.i === e.i)?.u === 1) {
          const at = this.where(e.t);
          const d = Math.hypot(at.x - b.x, at.z - b.z);
          this.vfx.beam(b.x, b.z, faceTowards(b.x, b.z, at.x, at.z), d, 1.6, el, el === 'ice' ? 0x3cc8ff : 0xff5a28);
          this.vfx.hit(at.x, 1.2, at.z, el, true);
        }
        break;
      case 'glow':
        // Hard 炎冰交錯 has no telegraph: the weapon of the one that strikes first lights up
        f?.view.act('glow');
        break;
      case 'swap':
        this.hud.announce('顏色互換！', 'bad');
        this.audio.play('warn');
        break;
      case 'resonance':
        this.hud.addChat('', '兩王靠得太近：共鳴，傷害提高');
        for (const v of this.foes.values()) if (FOES[v.kind].boss) this.vfx.shock(v.view.root.position.x, v.view.root.position.z, 1, 6, 0xffffff, 0.5);
        break;
      case 'fuse':
        this.hud.announce('合體：雙極機神', 'phase');
        this.vfx.rise(b.x, b.z, 0xffffff, 2);
        this.vfx.shock(b.x, b.z, 2, 22, 0xc86bff, 1);
        break;
    }
    if (e.m === 'raidwide' && e.n === '失衡') this.hud.addChat('', '兩王血量差太多：失衡，要平均打');
    if (['buster', 'raidwide', 'prison', 'bomb', 'charge'].includes(e.m) && (e.t === this.meId || e.m === 'raidwide')) this.audio.play('hurt');
  }

  /** A skill went off: the caster's animation and its effect. */
  private onUse(id: string, slot: number, step: number, tid: string | undefined): void {
    const a = this.avatars.get(id);
    a?.setCasting(false);
    a?.playSkill(slot, step);
    const job = this.jobOf(id);
    const skill = job ? skillAt(job, slot) : null;
    if (!job || !skill) return;
    const fxs: readonly Fx[] = skill.combo ? skill.combo[step % 3]! : skill.fx;
    const from = this.where(id);
    const to = tid ? this.where(tid) : null;
    const facing = to && tid !== id ? faceTowards(from.x, from.z, to.x, to.z) : (a?.facing ?? 0);
    if (id === this.meId) this.audio.play(skill.cast ? 'spell' : skill.target === 'enemy' ? (SHOOTS.has(job.id) ? 'shot' : 'hit') : 'buff');
    const use: Use = {
      job: job.id,
      skill,
      step,
      fxs,
      x: from.x,
      z: from.z,
      f: facing,
      me: () => this.spot(id),
      to: tid ? () => this.spot(tid) : null,
      reach: tid ? this.reachOf(tid) : 0,
      party: this.party(),
      amount: this.amountOf(id, skill.target === 'enemy' ? undefined : tid),
      mine: id === this.meId,
      // 炎靈召喚 was still on them a tick ago: this 靈光彈 is 炎靈之擊
      empowered: job.id === 'summoner' && slot === 0 && !!this.snaps[this.snaps.length - 2]?.p.find((p) => p.i === id)?.st?.some((x) => STATUS_IDS[x[0]] === 'flameSpirit'),
    };
    this.blows.set(id, { slot, blow: this.skillFx.use(use) });
  }

  /** Where someone is drawn now, for an effect: a player's chest, the middle of an enemy (null: not on screen). */
  private spot(id: string): At | null {
    const p = this.places.get(id);
    if (!p) return null;
    const f = this.foes.get(id);
    return { x: p.x, y: f ? (FOES[f.kind].boss ? 2.6 : 1.4) : 1.1 + (p.y ?? 0), z: p.z };
  }

  /** How far an enemy's body reaches from its middle (0 for a player). */
  private reachOf(id: string): number {
    const f = this.foes.get(id);
    return f ? FOES[f.kind].ring : 0;
  }

  /** The living party, where they are drawn. */
  private party(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (const p of this.last?.p ?? []) {
      if (p.d === 1) continue;
      const at = this.places.get(p.i);
      out.push(at ? { x: at.x, z: at.z } : { x: p.x, z: p.z });
    }
    return out;
  }

  /**
   * How much of a skill's effect to draw: all of mine; other players' by the setting, but a heal, a shield
   * or a raise given to me always shows at least a little.
   */
  private amountOf(by: string | null | undefined, on?: string): number {
    if (by === this.meId) return 1;
    return on === this.meId ? Math.max(0.4, this.others) : this.others;
  }

  private onDamage(e: Extract<FightEvent, { k: 'dmg' }>): void {
    const at = this.where(e.t);
    if (this.isFoe(e.t)) {
      if (e.s) this.hud.addDealt(e.s, e.a);
      if (!e.dot) this.foes.get(e.t)?.view.hit();
      // how the hit of the skill just used went: its effect is drawn a moment later
      const used = e.s && !e.dot ? this.blows.get(e.s) : undefined;
      if (used && used.slot === e.sk) {
        if (e.c) used.blow.crit = true;
        if (e.dh) used.blow.direct = true;
        if (e.pos !== undefined) used.blow.pos = e.pos;
      }
      if (e.iv) {
        // a twin waiting at 30% for the other: hit the other one
        if (e.s === this.meId) this.effects.text(at.x, 3.2, at.z, '無敵：先打另一隻', 'dealt small');
        return;
      }
      if (e.s === this.meId) {
        // a critical hit ends in !, a direct hit says so, both: !!
        const text = `${e.dh ? '直擊 ' : ''}${e.a.toLocaleString()}${e.c ? (e.dh ? '!!' : '!') : ''}`;
        this.effects.text(at.x, 3.2, at.z, text, `dealt ${e.c ? 'crit' : ''} ${e.dh ? 'dh' : ''} ${e.dot ? 'small' : ''}`);
        if (e.pos !== undefined) this.effects.text(at.x, 3.9, at.z, e.pos ? '身位成功' : '身位失敗', e.pos ? 'pos' : 'pos miss');
        const how = [e.c ? '暴擊' : '', e.dh ? '直擊' : ''].filter(Boolean).join('、');
        const skill = e.dot ? '持續傷害' : `「${this.skillName(this.meId, e.sk)}」`;
        this.hud.logCombat('dealt', `你的${skill} → ${this.who(e.t)} ${e.a.toLocaleString()}${how ? `（${how}）` : ''}`);
      }
      return;
    }
    if (e.t === this.meId || this.isFoe(e.s)) {
      const text = e.iv ? '無敵' : e.a === 0 && e.ab ? `吸收 ${e.ab.toLocaleString()}` : `-${e.a.toLocaleString()}`;
      if (e.t === this.meId) this.effects.text(at.x, 2.2, at.z, text, 'taken');
    }
    // an enemy's hit shows on whoever took it (not the burn of a mark, tick after tick); mine reddens the screen
    const share = e.a / Math.max(1, this.last?.p.find((p) => p.i === e.t)?.mh ?? 10_000);
    if (e.a > 0 && (this.isFoe(e.s) || e.s === null) && share >= 0.04) this.vfx.hit(at.x, 1.2, at.z, this.elementOfFoe(e.s ?? undefined), share >= 0.3);
    if (e.t === this.meId && e.a > 0 && share >= 0.08) {
      this.hud.hurt(share * 1.5);
      if (share >= 0.3) this.shake(0.25, at.x, at.z);
    }
    // the combat log: who took what from which move
    const src = e.s ? this.who(e.s) : '';
    const what = e.n ? `${src}「${e.n}」` : src ? `${src}的攻擊` : '傷害';
    this.lastHit.set(e.t, what);
    const line = e.iv
      ? `${this.who(e.t)} 受到 ${what}：無敵，沒有受傷`
      : `${this.who(e.t)} 受到 ${what} ${e.a.toLocaleString()} 點傷害${e.ab ? `（護盾吸收 ${e.ab.toLocaleString()}）` : ''}`;
    this.hud.logCombat('taken', line, e.t === this.meId);
    if (e.a >= 3000) this.avatars.get(e.t)?.hurt();
  }

  /** Who it is, for the combat log: 你 for me. */
  private who(id: string | null | undefined): string {
    if (!id) return '';
    return id === this.meId ? '你' : (this.names.get(id) ?? '?');
  }

  /** A player's skill by hotbar slot (the Limit Break by their role). */
  private skillName(id: string, sk: number | undefined): string {
    const p = this.info.players.find((x) => x.id === id);
    if (!p || sk === undefined) return '';
    const job = jobById(p.job);
    return sk === LB_SLOT ? LIMIT_BREAKS[job.role].name : (skillAt(job, sk)?.name ?? '');
  }

  private onLimitBreak(id: string, role: 'tank' | 'healer' | 'dps', s: Snapshot): void {
    this.avatars.get(id)?.playLimitBreak(role);
    this.hud.logCombat('info', `${this.who(id)} 發動極限技「${LIMIT_BREAKS[role].name}」`);
    const name = this.names.get(id) ?? '';
    this.hud.announce(`${name}：${LIMIT_BREAKS[role].name}`, `lb ${role}`);
    this.audio.play('lb');
    const from = this.where(id);
    // 破軍一擊 lands where its damage does
    const struck = role === 'dps' ? s.ev?.find((e) => e.k === 'dmg' && e.s === id && e.sk === LB_SLOT) : undefined;
    const at = struck && struck.k === 'dmg' ? this.where(struck.t) : null;
    this.skillFx.limit(role, { x: from.x, z: from.z, party: this.party(), size: this.enc.arena.size, at, r: RULES.lbDpsRadius, mine: id === this.meId }, this.amountOf(id));
  }

  // ------------------------------------------------------------- targets

  /** Selects an enemy or a party member (null clears it). */
  private pick(id: string | null): void {
    this.target = id;
    for (const [fid, f] of this.foes) f.view.setTargeted(fid === id);
    for (const [pid, a] of this.avatars) a.setPicked(pid === id ? 'ally' : null);
  }

  private clickPick(x: number, y: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const boxes: [THREE.Object3D, string][] = [];
    for (const e of this.last?.e ?? []) {
      const f = this.foes.get(e.i);
      if (f && hittable(e)) boxes.push([f.view.hitbox, e.i]);
    }
    for (const [id, a] of this.avatars) if (a.root.visible) boxes.push([a.hitbox, id]);
    const hits = this.raycaster.intersectObjects(boxes.map((b) => b[0]), false);
    const first = hits[0];
    if (!first) return;
    const id = boxes.find((b) => b[0] === first.object)?.[1];
    if (id) this.pick(id);
  }

  /** The enemies that can be attacked, nearest first. */
  private foesByDistance(s: Snapshot): SnapFoe[] {
    const me = this.me;
    const d = (e: SnapFoe) => (me ? Math.hypot(e.x - me.x, e.z - me.z) - FOES[e.kd].ring : 0);
    return s.e.filter(hittable).sort((a, b) => d(a) - d(b));
  }

  private nearestFoe(s: Snapshot): string | null {
    return this.foesByDistance(s)[0]?.i ?? null;
  }

  /** Tab: the next enemy, nearest first, round again after the last. */
  private cycleFoe(s: Snapshot): string | null {
    const list = this.foesByDistance(s);
    if (!list.length) return null;
    const k = list.findIndex((e) => e.i === this.target);
    return list[(k + 1) % list.length]!.i;
  }

  /** For the hotbar, one per slot (0–9, the Limit Break, 疾走): is there something in range for each skill. */
  private slotStates(s: Snapshot): SlotState[] {
    const me = this.me;
    return Array.from({ length: SPRINT_SLOT + 1 }, (_, slot): SlotState => {
      const sk = skillAt(this.myJob, slot);
      if (!me || !sk) return 'ok';
      // 歸泉 needs my 魔力湧泉 on the floor
      if (sk.needsZone && !s.zn?.some((z) => z.o === this.meId && STATUS_IDS[z.s] === sk.needsZone)) return 'target';
      if (sk.target === 'self') return 'ok';
      if (sk.target === 'other') {
        const t = s.p.find((p) => p.i === this.target && p.i !== this.meId && p.d !== 1);
        const near = (p: SnapPlayer) => reach(me.x, me.z, { x: p.x, z: p.z, r: RULES.playerRadius }) <= sk.range;
        if (t) return near(t) ? 'ok' : 'range';
        return s.p.some((p) => p.i !== this.meId && p.d !== 1 && near(p)) ? 'ok' : 'target';
      }
      if (sk.target === 'enemy') {
        const id = this.isFoe(this.target) ? this.target : this.nearestFoe(s);
        const e = s.e.find((x) => x.i === id);
        if (!e) return 'target';
        return reach(me.x, me.z, { x: e.x, z: e.z, r: FOES[e.kd].ring }) > sk.range ? 'range' : 'ok';
      }
      if (sk.target === 'dead') {
        const any = s.p.some((p) => p.d === 1 && reach(me.x, me.z, { x: p.x, z: p.z, r: RULES.playerRadius }) <= sk.range);
        return any ? 'ok' : 'target';
      }
      const t = s.p.find((p) => p.i === this.target);
      if (t && t.i !== this.meId && reach(me.x, me.z, { x: t.x, z: t.z, r: RULES.playerRadius }) > sk.range) return 'range';
      return 'ok';
    });
  }

  // ------------------------------------------------------------- input

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.hud.chatting || document.querySelector('.modal-back')) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    const mv = MOVE_KEYS[e.code];
    if (mv) {
      e.preventDefault();
      this.held.add(mv);
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      if (this.last) this.pick(this.cycleFoe(this.last));
      return;
    }
    const fkey = /^F([1-8])$/.exec(e.code);
    if (fkey) {
      e.preventDefault();
      const id = this.hud.partyOrder[Number(fkey[1]) - 1];
      if (id) this.pick(id);
      return;
    }
    if (e.code === 'Escape') {
      this.pick(null);
      return;
    }
    const action = actionOf(this.bindings, e.code);
    if (!action) return;
    e.preventDefault();
    // a hotbar key uses whatever skill the player put on that slot
    const pos = BAR_ACTIONS.indexOf(action);
    const skill = pos >= 0 ? (this.layout[pos] ?? null) : null;
    if (e.repeat && skill !== 0) return; // holding the basic skill keeps it going (see useSkill)
    switch (action) {
      case 'chat':
        // (not while a cutscene has the HUD away: the box would open unseen and swallow the keys)
        if (this.entering?.bars) return;
        this.held.clear();
        this.hud.openChat();
        return;
      case 'view':
        this.rig.toggleTop();
        return;
      case 'mute':
        toast(this.audio.toggleSfx() ? '音效：開' : '音效：關');
        return;
      case 'lb':
        this.useSkill(LB_SLOT);
        return;
      case 'jump':
        this.jump();
        return;
      default:
        if (skill !== null) this.useSkill(skill, e.repeat);
    }
  };

  /** Space: my character hops at once; the server tells everyone else (and cuts my cast, as moving does). */
  private jump(): void {
    const now = performance.now();
    if (this.over || this.dead || this.carried || this.locked || this.stunned() || now - this.myJumpAt < RULES.jump * TICK_MS) return;
    // a focused button would take the Space as a click
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    this.myJumpAt = now;
    this.avatars.get(this.meId)?.playJump();
    this.link.send({ t: 'jump' });
  }

  /** Sends a skill to the server with the target it should go to; the server has the last word. */
  private useSkill(slot: number, repeat = false): void {
    const s = this.last;
    if (!s || this.over || this.locked) return;
    if (repeat) {
      // a held key repeats ~30 times a second: only ask once the GCD is about to come back
      const mine = s.p.find((p) => p.i === this.meId);
      if (!mine || mine.g[0] > RULES.queue || mine.c) return;
    }
    this.hud.pressSlot(slot);
    if (s.ph !== 1) return this.onDeny(slot, 'phase');
    if (this.dead) return this.onDeny(slot, 'dead');
    const sk: SkillInfo | null = slot === LB_SLOT ? null : skillAt(this.myJob, slot);
    const kind = sk ? sk.target : this.myJob.role === 'dps' ? 'enemy' : 'self';
    let tg: string | null = this.target;
    const targetIsAlly = !!this.target && !this.isFoe(this.target);
    const targetSnap: SnapPlayer | undefined = s.p.find((p) => p.i === this.target);
    if (kind === 'enemy') {
      if (!this.isFoe(this.target)) {
        tg = this.nearestFoe(s);
        if (tg) this.pick(tg); // attacking without a target picks the nearest enemy
      }
    } else if (kind === 'ally') {
      if (!targetIsAlly || targetSnap?.d) tg = store.get(AUTO_HEAL_KEY) === 'off' ? this.meId : null;
    } else if (kind === 'other') {
      // a chosen ally other than me, or the server picks the nearest
      if (!targetIsAlly || targetSnap?.d || this.target === this.meId) tg = null;
    } else if (kind === 'dead') {
      if (!targetIsAlly || !targetSnap?.d) tg = null;
    }
    // face what I attack or heal, as the server does
    const me = this.me;
    if (me && tg && tg !== this.meId && kind !== 'self') {
      const at = this.where(tg);
      me.f = faceTowards(me.x, me.z, at.x, at.z);
    }
    const [dx, dz] = this.inputDir();
    this.link.send({ t: 'use', s: slot, tg, dx: round2(dx), dz: round2(dz) });
  }

  private onKeyUp = (e: KeyboardEvent) => {
    const mv = MOVE_KEYS[e.code];
    if (mv) this.held.delete(mv);
  };

  private onBlur = () => this.held.clear();

  private onOthers = () => {
    this.others = OTHERS_AMOUNT[loadOthers()];
    this.statusFx.others = this.others;
  };

  private onQuality = () => {
    this.renderer.setPixelRatio(pixelRatioFor(loadQuality()));
    this.vfx.particles.density = effectDensity(loadQuality());
    this.fit();
  };

  private reloadKeys(): void {
    this.bindings = loadBindings();
    this.layout = loadLayout(this.myJob.id);
    this.hud.setLayout(this.layout);
    this.hud.setBindings(this.bindings);
  }

  private fit(): void {
    const w = this.root.clientWidth || window.innerWidth;
    const hgt = this.root.clientHeight || window.innerHeight;
    this.renderer.setSize(w, hgt);
    this.labels.setSize(w, hgt);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------- per frame

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
    this.lastFrame = now;
    const time = now / 1000;
    this.moveMe(dt, now);

    // everyone else, one tick behind my own character (their snapshots are the newest only for the server)
    const t = this.snaps.length ? this.playback.at(now) - 1 : 0;
    const [a, b, k] = this.bracket(t);
    for (const [id, av] of this.avatars) {
      const pa = a?.p.find((p) => p.i === id);
      const pb = b?.p.find((p) => p.i === id);
      const p0 = pa ?? pb;
      const p1 = pb ?? pa;
      const latest = this.last?.p.find((p) => p.i === id);
      if (latest) {
        av.setDead(latest.d === 1);
        av.setDragon(!!latest.st?.some((x) => STATUS_IDS[x[0]] === 'starDragon'));
        av.setCasting(!!latest.c);
      }
      if (id === this.meId && this.me) {
        av.root.visible = !this.inShot(this.me.x, this.me.z);
        const up = Math.max(this.lift(latest), jumpLift((now - this.myJumpAt) / 1000));
        av.update(this.me.x, this.me.z, this.me.f, this.me.moving || this.carried, dt, time, up);
        this.place(id, this.me.x, this.me.z, this.me.f, up);
        this.feet(id, this.me.x, this.me.z, up, this.me.moving && !this.carried, this.mySpeed() > RULES.moveSpeed, dt);
        continue;
      }
      if (!p0 || !p1) {
        av.root.visible = false;
        this.places.delete(id);
        continue;
      }
      av.root.visible = !this.inShot(p1.x, p1.z);
      const s1 = pb ? b : a;
      if (s1 && p1.j !== undefined && this.jumpSeen.get(id) !== s1.k - p1.j) {
        this.jumpSeen.set(id, s1.k - p1.j);
        av.playJump();
      }
      const l0 = this.lift(p0);
      const [x, z, f, up] = [p0.x + (p1.x - p0.x) * k, p0.z + (p1.z - p0.z) * k, p0.f + angleDiff(p0.f, p1.f) * k, l0 + (this.lift(p1) - l0) * k];
      av.update(x, z, f, p0.m === 1 || p1.m === 1, dt, time, up);
      this.place(id, x, z, f, up);
      this.feet(id, x, z, up, (p0.m === 1 || p1.m === 1) && p1.d !== 1 && p1.fm !== 1, this.sprinting(p1), dt);
      av.setOffline(p1.dc === 1);
    }
    for (const [id, f] of this.foes) {
      const ea = a?.e.find((e) => e.i === id);
      const eb = b?.e.find((e) => e.i === id);
      const e0 = ea ?? eb ?? this.last?.e.find((e) => e.i === id);
      const e1 = eb ?? e0;
      if (e0 && e1) {
        const facing = e0.f + angleDiff(e0.f, e1.f) * k;
        // (an entrance may have it somewhere else for the moment)
        const [x, z] = this.directFoe(id, f.view, e0.x + (e1.x - e0.x) * k, e0.z + (e1.z - e0.z) * k, now);
        f.view.update(x, z, facing, dt, time);
        this.place(id, x, z, facing, 0);
        const born = this.forming.get(id);
        if (born !== undefined) {
          // a boss arriving with a new stage: nothing for a moment, then it grows to its size with a little overshoot
          const u = (now - born.at) / born.time;
          f.view.root.visible = u > 0;
          const back = u - 1;
          f.view.root.scale.setScalar(u >= 1 ? 1 : Math.max(0.001, 1 + 2.7 * back * back * back + 1.7 * back * back));
          if (u >= 1) this.forming.delete(id);
        } else if (FOES[f.kind].boss && e1.hp > 0 && !e1.g && !e1.u) {
          // a boss that is nearly down gives off smoke and sparks
          this.show.wounded(id, x, z, FOES[f.kind].ring, elementOf(f.kind), e1.hp / Math.max(1, e1.mh), dt, f.view.height);
        }
      } else this.places.delete(id);
    }
    this.teles.update(null, (id) => this.drawnAt(id), now);
    this.effects.update(dt, time);
    this.statusFx.update(dt, time, (id) => this.places.get(id) ?? null);
    for (const p of this.last?.p ?? []) {
      if (!p.c || p.d === 1) continue;
      const at = this.places.get(p.i);
      const job = this.jobOf(p.i);
      if (at && job) this.skillFx.casting(p.i, job.id, at.x, at.z, at.f ?? 0, 1 - p.c[1] / Math.max(1, p.c[2]), dt, this.amountOf(p.i), p.c[0] === LB_SLOT);
    }
    if (this.last?.zn?.length) this.skillFx.zones(this.zoneList(this.last), dt, 1);
    this.skillFx.update(dt, time);
    const focus = this.focusAt ?? this.me ?? { x: 0, z: this.enc.arena.size * 0.55 };
    this.ambience.update(dt, time, focus);
    this.show.update(dt, time);
    this.vfx.update(time);

    this.cutscene(now);
    this.rig.update(focus.x, focus.z, now);
    for (const m of this.arena.waymarks) m.rotation.z = this.rig.yaw;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);

    this.frames++;
    if (now - this.fpsFrom >= 1000) {
      this.hud.setFps(Math.round((this.frames * 1000) / (now - this.fpsFrom)));
      this.frames = 0;
      this.fpsFrom = now;
    }
  };

  /** Dust at a character's feet (ambience.ts): where it runs, and where it comes down from a jump or a leap. */
  private feet(id: string, x: number, z: number, up: number, running: boolean, fast: boolean, dt: number): void {
    const was = this.lifted.get(id) ?? 0;
    this.lifted.set(id, up);
    if (was > 0.12 && up <= 0.12) this.ambience.land(x, z);
    else if (running && up <= 0.02) this.ambience.step(id, x, z, dt, fast);
  }

  /** This player runs faster than on foot alone (疾走). */
  private sprinting(p: SnapPlayer | undefined): boolean {
    return !!p?.st?.some((x) => (STATUS[STATUS_IDS[x[0]]!]?.speed ?? 1) > 1);
  }

  /** Height off the ground: the arc of a leap (天降擊, while 滯空 runs) or of a jump (Space). */
  private lift(p: SnapPlayer | undefined): number {
    const hop = p?.j !== undefined ? jumpLift(p.j / TICK_RATE) : 0;
    const st = p?.st?.find((x) => STATUS_IDS[x[0]] === 'airborne');
    if (!st) return hop;
    const total = Math.round(0.8 * TICK_RATE);
    const k = 1 - Math.max(0, st[1]) / total;
    return Math.max(hop, Math.sin(Math.PI * Math.min(1, Math.max(0, k))) * 3);
  }

  /** The camera-relative direction the movement keys point to (zero when none are held). */
  private inputDir(): [number, number] {
    if (this.over || this.hud.chatting || this.dead) return [0, 0];
    let ix = 0;
    let iz = 0;
    const [fx, fz] = this.rig.forward();
    const [rx, rz] = this.rig.right();
    if (this.held.has('f')) [ix, iz] = [ix + fx, iz + fz];
    if (this.held.has('b')) [ix, iz] = [ix - fx, iz - fz];
    if (this.held.has('r')) [ix, iz] = [ix + rx, iz + rz];
    if (this.held.has('l')) [ix, iz] = [ix - rx, iz - rz];
    const len = Math.hypot(ix, iz);
    return len > 0.001 ? [ix / len, iz / len] : [0, 0];
  }

  /** WASD relative to the camera; the character turns towards where it walks. Reports go out at the tick rate. */
  private moveMe(dt: number, now: number): void {
    const me = this.me;
    if (!me) return;
    if (this.carried || this.dead || this.locked || this.stunned()) {
      me.moving = false;
      return;
    }
    const [ix, iz] = this.inputDir();
    me.moving = ix !== 0 || iz !== 0;
    if (me.moving) {
      const step = this.mySpeed() * dt;
      [me.x, me.z] = clampToArena(this.enc.arena, me.x + ix * step, me.z + iz * step);
      me.f += angleDiff(me.f, Math.atan2(ix, iz)) * Math.min(1, dt * 14);
    }
    if (this.over || now - this.sent.at < TICK_MS) return;
    const same =
      Math.abs(me.x - this.sent.x) <= 0.005 && Math.abs(me.z - this.sent.z) <= 0.005 && Math.abs(angleDiff(this.sent.f, me.f)) <= 0.02;
    if (same) return;
    this.sent = { x: me.x, z: me.z, f: me.f, at: now };
    this.link.send({ t: 'mv', x: round2(me.x), z: round2(me.z), f: round2(me.f) });
  }

  /** The two snapshots around tick `t`, and how far between them `t` is. */
  private bracket(t: number): [Snapshot | undefined, Snapshot | undefined, number] {
    const s = this.snaps;
    if (!s.length) return [undefined, undefined, 0];
    for (let i = s.length - 1; i >= 0; i--) {
      const a = s[i]!;
      if (a.k <= t) {
        const b = s[i + 1] ?? a;
        const span = b.k - a.k;
        return [a, b, span > 0 ? Math.min(1, (t - a.k) / span) : 0];
      }
    }
    return [s[0], s[0], 0];
  }
}
