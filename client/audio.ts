import { store } from './dom';
import { ASCENT, METEORS, REWIND, type Entrance } from './game/entrance';

export type Sfx =
  | 'click'
  | 'beep'
  | 'go'
  | 'chime'
  | 'join'
  | 'win'
  | 'lose'
  | 'error'
  // combat
  | 'hit'
  | 'shot'
  | 'cast'
  | 'spell'
  | 'heal'
  | 'buff'
  | 'hurt'
  | 'die'
  | 'raise'
  | 'lb'
  | 'lbReady'
  | 'warn'
  | 'deny'
  // boss attacks going off (v0.9)
  | 'boom'
  | 'zap'
  | 'sweep'
  | 'fail';

/** Sound effects synthesised with Web Audio (no sound files), as in 水球大亂鬥. */
export class Audio {
  sfxOn = store.get('octaraid.sfx') !== 'off';
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;

  /** Browsers only allow audio after a user gesture; call this from a click or key handler. */
  unlock(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0.4;
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggleSfx(): boolean {
    this.sfxOn = !this.sfxOn;
    store.set('octaraid.sfx', this.sfxOn ? 'on' : 'off');
    return this.sfxOn;
  }

  play(name: Sfx): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxOn || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    switch (name) {
      case 'click':
        this.tone(t, 1200, 1200, 0.03, 'square', 0.1);
        break;
      case 'beep':
        this.tone(t, 523, 523, 0.12, 'triangle', 0.35);
        break;
      case 'go':
        [523, 659, 784, 1047].forEach((f, k) => this.tone(t + k * 0.07, f, f, 0.16, 'triangle', 0.35));
        break;
      case 'chime':
        [880, 1175].forEach((f, k) => this.tone(t + k * 0.08, f, f, 0.14, 'sine', 0.25));
        break;
      case 'join':
        [392, 523].forEach((f, k) => this.tone(t + k * 0.09, f, f, 0.12, 'triangle', 0.3));
        break;
      case 'win':
        [523, 659, 784, 1047, 784, 1047].forEach((f, k) => this.tone(t + k * 0.11, f, f, 0.14, 'triangle', 0.3));
        break;
      case 'lose':
        [392, 349, 311, 262].forEach((f, k) => this.tone(t + k * 0.16, f, f, 0.18, 'triangle', 0.3));
        break;
      case 'error':
        this.tone(t, 220, 180, 0.15, 'square', 0.15);
        break;
      case 'hit':
        this.noise(t, 0.06, 0.22, 1800);
        this.tone(t, 180, 90, 0.08, 'square', 0.12);
        break;
      case 'shot':
        this.tone(t, 900, 300, 0.09, 'triangle', 0.16);
        break;
      case 'cast':
        this.tone(t, 330, 660, 0.25, 'sine', 0.1);
        break;
      case 'spell':
        [660, 990].forEach((f, k) => this.tone(t + k * 0.04, f, f * 1.2, 0.12, 'sine', 0.16));
        break;
      case 'heal':
        [784, 1047, 1319].forEach((f, k) => this.tone(t + k * 0.05, f, f, 0.12, 'sine', 0.12));
        break;
      case 'buff':
        [523, 784].forEach((f, k) => this.tone(t + k * 0.06, f, f, 0.14, 'triangle', 0.14));
        break;
      case 'hurt':
        this.noise(t, 0.18, 0.3, 600);
        this.tone(t, 120, 60, 0.2, 'sawtooth', 0.15);
        break;
      case 'die':
        [392, 330, 262, 196].forEach((f, k) => this.tone(t + k * 0.12, f, f * 0.9, 0.16, 'triangle', 0.25));
        break;
      case 'raise':
        [523, 659, 784, 1047].forEach((f, k) => this.tone(t + k * 0.08, f, f, 0.16, 'sine', 0.2));
        break;
      case 'lb':
        [392, 523, 659, 784, 1047].forEach((f, k) => this.tone(t + k * 0.06, f, f, 0.22, 'triangle', 0.3));
        this.noise(t + 0.3, 0.4, 0.25, 900);
        break;
      case 'lbReady':
        [659, 988].forEach((f, k) => this.tone(t + k * 0.1, f, f, 0.18, 'triangle', 0.2));
        break;
      case 'warn':
        [880, 880].forEach((f, k) => this.tone(t + k * 0.16, f, f, 0.1, 'square', 0.12));
        break;
      case 'deny':
        this.tone(t, 260, 220, 0.08, 'square', 0.08);
        break;
      case 'boom':
        // a blast on the floor: a low thump under a short rumble
        this.noise(t, 0.32, 0.3, 420);
        this.tone(t, 110, 42, 0.28, 'sine', 0.3);
        break;
      case 'zap':
        // electricity: a bright crackle falling in pitch
        this.noise(t, 0.12, 0.16, 5200);
        this.tone(t, 1500, 240, 0.14, 'sawtooth', 0.09);
        break;
      case 'sweep':
        // a beam or a fan sweeping by
        this.noise(t, 0.26, 0.2, 2400);
        this.tone(t, 420, 140, 0.24, 'triangle', 0.12);
        break;
      case 'fail':
        // a mechanic done wrong blowing up
        this.noise(t, 0.4, 0.32, 700);
        this.tone(t, 196, 98, 0.34, 'sawtooth', 0.14);
        this.tone(t + 0.02, 147, 73, 0.34, 'square', 0.08);
        break;
    }
  }

  /**
   * The entrance of a stage of the ultimate (v0.9.2), `seconds` long, each with its own sound, timed to the
   * same beats as the picture (entrance.ts). The meteors: 凍核 leaps up with a thump and a rising whistle,
   * then a whistle coming down and a crash for each (fire dull, ice glassy), a hiss of steam, a chord when
   * they can be hit. The rewind: glass breaking, silence,
   * a tone climbing with ticks that come faster and faster, and a bell when it snaps together. The ascent
   * (the cutscene): a blow, a long climb with the ticking, a whine cut off at its top, the burst, tones
   * coming down with the new form, and the fullest chord there is when it touches down.
   */
  entrance(kind: Entrance, seconds: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxOn || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    /** ticks from t0 to t1, the gap between them shrinking from `gap` by `by` each time */
    const ticks = (t0: number, t1: number, gap: number, by: number, vol: number): void => {
      for (let at = t0, k = 0; at < t1 && k < 60; at += gap, gap = Math.max(0.035, gap * by), k++) this.tone(at, k % 2 ? 1700 : 2200, 1400, 0.03, 'square', vol);
    };
    if (kind === 'meteors') {
      // 凍核 leaps into the sky: a thump and a whistle going up
      this.noise(t + METEORS.leap * 0.35, 0.25, 0.22, 1800);
      this.swell(t + METEORS.leap * 0.35, 500, 2600, METEORS.leap * 0.65, 'sawtooth', 0.05);
      [METEORS.lead, METEORS.twin].forEach((share, k) => {
        const land = t + share * seconds;
        this.swell(land - METEORS.fall - 0.25, k ? 2400 : 1500, k ? 420 : 170, METEORS.fall + 0.25, 'sawtooth', 0.09);
        this.noise(land, k ? 0.6 : 0.9, k ? 0.3 : 0.42, k ? 2600 : 420);
        this.tone(land, k ? 110 : 82, 36, 0.7, 'sine', 0.42);
        // ice rings like glass
        if (k) [1319, 1760, 2349].forEach((f, j) => this.tone(land + j * 0.03, f, f * 0.98, 0.5, 'sine', 0.06));
      });
      this.noise(t + METEORS.twin * seconds + 0.24, 1.1, 0.14, 5200);
      [294, 370, 440, 587].forEach((f, k) => this.tone(t + seconds + k * 0.012, f, f, 0.9, 'triangle', 0.11));
      return;
    }
    if (kind === 'rewind') {
      const hang = t + REWIND.hang * seconds;
      const snap = t + REWIND.snap * seconds;
      this.noise(t, 0.3, 0.3, 6000);
      [2093, 1568, 2637].forEach((f, k) => this.tone(t + k * 0.02, f, f * 0.6, 0.25, 'sine', 0.07));
      this.swell(hang, 196, 1568, snap - hang, 'sine', 0.13);
      this.swell(hang, 294, 2349, snap - hang, 'sine', 0.07);
      ticks(hang, snap - 0.05, 0.26, 0.84, 0.05);
      this.noise(snap, 0.5, 0.3, 900);
      this.tone(snap, 98, 40, 0.6, 'sine', 0.4);
      [392, 494, 587, 784, 1175].forEach((f, k) => this.tone(snap + k * 0.01, f, f, 1.3, 'triangle', 0.12));
      return;
    }
    const A = ASCENT;
    const [still, risen, gone, formed, landed] = [t + A.still * seconds, t + A.risen * seconds, t + A.gone * seconds, t + A.formed * seconds, t + A.landed * seconds];
    // struck still
    this.noise(t, 0.4, 0.3, 700);
    this.tone(t, 82, 41, 0.9, 'sine', 0.4);
    // it rises: a long climb, the clock ticking backwards faster and faster
    this.swell(still, 55, 110, risen - still + 0.2, 'triangle', 0.28);
    this.swell(still, 165, 660, risen - still + 0.2, 'sine', 0.12);
    this.swell(still + (risen - still) * 0.4, 247, 988, (risen - still) * 0.6 + 0.2, 'sine', 0.07);
    ticks(still, risen, 0.5, 0.9, 0.045);
    // it falls in on itself: a whine, cut off
    this.swell(risen, 660, 2800, gone - risen, 'sine', 0.16);
    this.swell(risen, 110, 440, gone - risen, 'sawtooth', 0.07);
    ticks(risen, gone - 0.05, 0.07, 0.96, 0.04);
    // the burst
    const burst = gone + 0.06;
    this.noise(burst, 1.1, 0.42, 520);
    this.tone(burst, 98, 30, 1.1, 'sine', 0.48);
    [220, 262, 330, 440, 523].forEach((f, k) => this.tone(burst + k * 0.012, f, f, 1.6, 'triangle', 0.1));
    // it comes down
    this.tone(formed, 880, 220, landed - formed, 'sine', 0.07);
    [196, 247, 294].forEach((f) => this.swell(formed, f, f * 1.005, landed - formed, 'triangle', 0.09));
    // it touches down
    this.noise(landed, 0.9, 0.4, 480);
    this.tone(landed, 98, 38, 0.9, 'sine', 0.45);
    [262, 330, 392, 523, 659, 784, 1047].forEach((f, k) => this.tone(landed + k * 0.012, f, f, 1.8, 'triangle', 0.13));
    [1568, 2093].forEach((f, k) => this.tone(landed + 0.1 + k * 0.09, f, f, 0.9, 'sine', 0.06));
  }

  /** A tone that grows over `dur` seconds and is cut off at its end: something gathering. */
  private swell(t: number, f0: number, f1: number, dur: number, type: OscillatorType, vol: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.gain) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.gain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** A burst of filtered noise: hits and explosions. */
  private noise(t: number, dur: number, vol: number, cutoff: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.gain) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(filter).connect(g).connect(this.gain);
    src.start(t);
  }

  private tone(t: number, f0: number, f1: number, dur: number, type: OscillatorType, vol: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.gain) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.gain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}
