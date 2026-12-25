/**
 * Procedural Web Audio SFX + adaptive datacenter pulse ambience.
 * Zero audio asset files; autoplay-compliant unlock; defensive against storage/audio restrictions.
 */

export type SfxId =
  | 'move' | 'hit' | 'pickup' | 'ui' | 'explosion' | 'win' | 'lose'
  | 'doorbell' | 'cnp' | 'pfc' | 'error' | 'sm';

const MUTE_KEY = 'game.muted';

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}
function writeMuted(v: boolean): void {
  try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* non-persistent session fallback */ }
}

const MIN_GAP_MS: Record<SfxId, number> = {
  move: 60, hit: 90, pickup: 80, ui: 35, explosion: 200, win: 400, lose: 400,
  doorbell: 90, cnp: 120, pfc: 1400, error: 600, sm: 140,
};

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicOsc: OscillatorNode | null = null;
  private musicFifth: OscillatorNode | null = null;
  private musicLfo: OscillatorNode | null = null;
  private disposed = false;
  private lastPlayed = new Map<SfxId, number>();
  muted = false;

  private readonly unlock = () => {
    try { this.ensureCtx(); } catch { /* audio unavailable */ }
    this.detachUnlock();
  };

  constructor() {
    this.muted = readMuted();
    window.addEventListener('pointerdown', this.unlock);
    window.addEventListener('keydown', this.unlock);
  }

  private detachUnlock(): void {
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachUnlock();
    this.stopMusic();
    this.master?.disconnect();
    this.master = null;
    this.musicBus = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') { try { void ctx.close(); } catch { /* ignore */ } }
  }

  private ensureCtx(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMuted(this.muted);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  /** Adaptive ambient gain follows congestion intensity (0 calm .. 1 congested). */
  setIntensity(level: number): void {
    if (!this.ctx || !this.musicBus || this.muted) return;
    const target = 0.035 + Math.max(0, Math.min(1, level)) * 0.035;
    this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.4);
  }

  sfx(id: SfxId): void {
    if (this.disposed || this.muted) return;
    const nowMs = performance.now();
    const last = this.lastPlayed.get(id) ?? -Infinity;
    if (nowMs - last < MIN_GAP_MS[id]) return;
    this.lastPlayed.set(id, nowMs);
    try {
      const ctx = this.ensureCtx();
      if (!ctx || !this.master) return;
      const t = ctx.currentTime;
      const spec: Record<SfxId, [OscillatorType, number, number, number, number]> = {
        move: ['triangle', 220, 180, 0.08, 0.14],
        hit: ['square', 160, 60, 0.12, 0.22],
        pickup: ['sine', 660, 990, 0.12, 0.2],
        ui: ['sine', 440, 560, 0.045, 0.1],
        explosion: ['sawtooth', 120, 30, 0.35, 0.3],
        win: ['sine', 523, 1046, 0.5, 0.26],
        lose: ['sawtooth', 220, 55, 0.55, 0.24],
        doorbell: ['sine', 1320, 880, 0.09, 0.13],
        cnp: ['triangle', 980, 1480, 0.11, 0.12],
        pfc: ['sawtooth', 320, 210, 0.24, 0.09],
        error: ['square', 180, 110, 0.18, 0.13],
        sm: ['sine', 520, 780, 0.14, 0.1],
      };
      const [type, f0, f1, dur, g] = spec[id];
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(g, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(env).connect(this.master);
      osc.start(t);
      osc.stop(t + dur + 0.02);

      if (id === 'win') {
        for (const [delay, freq] of [[0.09, 659.25], [0.18, 783.99], [0.28, 1046.5]] as const) {
          const o2 = ctx.createOscillator();
          const g2 = ctx.createGain();
          o2.type = 'sine';
          o2.frequency.value = freq;
          g2.gain.setValueAtTime(0.0001, t + delay);
          g2.gain.linearRampToValueAtTime(0.16, t + delay + 0.02);
          g2.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.35);
          o2.connect(g2).connect(this.master);
          o2.start(t + delay);
          o2.stop(t + delay + 0.38);
        }
      }
    } catch { /* never break simulation on audio failure */ }
  }

  startMusic(): void {
    if (this.disposed || this.muted) return;
    try {
      const ctx = this.ensureCtx();
      if (!ctx || !this.master || this.musicOsc) return;
      const bus = ctx.createGain();
      bus.gain.value = 0.04;
      bus.connect(this.master);
      this.musicBus = bus;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 55; // A1 hum
      osc.connect(bus);
      osc.start();
      this.musicOsc = osc;

      const fifth = ctx.createOscillator();
      fifth.type = 'triangle';
      fifth.frequency.value = 82.41; // E2 fifth
      const fifthGain = ctx.createGain();
      fifthGain.gain.value = 0.22;
      fifth.connect(fifthGain).connect(bus);
      fifth.start();
      this.musicFifth = fifth;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.18;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 4;
      lfo.connect(lfoGain).connect(fifth.frequency);
      lfo.start();
      this.musicLfo = lfo;
    } catch { /* ignore */ }
  }

  stopMusic(): void {
    for (const o of [this.musicOsc, this.musicFifth, this.musicLfo]) {
      try { o?.stop(); } catch { /* already stopped */ }
      o?.disconnect();
    }
    this.musicOsc = null;
    this.musicFifth = null;
    this.musicLfo = null;
    this.musicBus?.disconnect();
    this.musicBus = null;
  }
}
