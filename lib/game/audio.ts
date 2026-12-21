import { BEAT } from './engine.ts';
import type { GameEvent } from './engine.ts';
import type { Held } from './input.ts';
import { BUZZ_RATE } from './motion.ts';

/** Peak gains of the held-input beds: a soft hiss while drifting (one direction), a rattle while buzzing (both). */
export const DRIFT_LEVEL = 0.15;
export const BUZZ_LEVEL = 0.12;
type Bed = { gain: GainNode; level: number };

/**
 * Deflector hit sounds, from pitched to untuned; thud is the default. Audition another with `?hit=<name>` in the URL.
 * - tone: the original pitched sine drop with a triangle click.
 * - tick: a dry 12 ms click of high-passed noise, like a clock or a rim tap.
 * - thud: a muffled low-passed noise thump, like a palm on a desk.
 * - snap: a broad band of noise, like a finger snap or a single clap.
 * - knock: a low noise body plus a short bright edge, like knuckles on wood.
 * Exits use the same sound, quieter and a little brighter.
 */
export const HIT_SOUNDS = ['tone', 'tick', 'thud', 'snap', 'knock'] as const;
export type HitSound = typeof HIT_SOUNDS[number];
const requestedHit = (): HitSound => {
  const value = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('hit');
  return HIT_SOUNDS.find(name => name === value) ?? 'thud';
};

export class RhythmAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private voices = new Set<AudioScheduledSourceNode>();
  hit: HitSound = requestedHit();
  private drift: (Bed & { pan: StereoPannerNode }) | null = null;
  private buzz: Bed | null = null;
  private epoch = 0;
  private nextBeat = 0;
  muted = false;

  async unlock(): Promise<boolean> {
    try {
      this.context ??= new AudioContext({ latencyHint: 'interactive' });
      if (!this.master) { this.master = this.context.createGain(); this.master.connect(this.context.destination); }
      if (!this.noiseBuffer) {
        const length = Math.floor(this.context.sampleRate * 0.25);
        this.noiseBuffer = this.context.createBuffer(1, length, this.context.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      }
      this.master.gain.value = this.muted ? 0 : 0.65;
      await Promise.race([this.context.resume(), new Promise(resolve => setTimeout(resolve, 350))]);
      return this.context.state === 'running';
    } catch { return false; }
  }

  toggle(): boolean {
    this.muted = !this.muted;
    if (this.master && this.context) this.master.gain.setValueAtTime(this.muted ? 0 : 0.65, this.context.currentTime);
    return this.muted;
  }

  bind(time: number, delay = 0): void {
    this.stop();
    if (!this.context) return;
    this.epoch = this.context.currentTime + delay - time;
    this.nextBeat = Math.ceil((time - 1e-8) / BEAT);
  }

  private tone(at: number, frequency: number, duration: number, volume: number, type: OscillatorType = 'sine', endFrequency = frequency): void {
    const ctx = this.context;
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const start = Math.max(ctx.currentTime, at);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain); gain.connect(this.master);
    this.voices.add(osc);
    osc.onended = () => { this.voices.delete(osc); osc.disconnect(); gain.disconnect(); };
    osc.start(start); osc.stop(start + duration + 0.02);
  }

  /** A filtered white-noise burst: no pitch, so the colour comes only from the filter. */
  private noise(at: number, duration: number, volume: number, filter: BiquadFilterType, frequency: number, q = 0.7): void {
    const ctx = this.context;
    if (!ctx || !this.master || !this.noiseBuffer || ctx.state !== 'running') return;
    const start = Math.max(ctx.currentTime, at);
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const shape = ctx.createBiquadFilter();
    shape.type = filter; shape.frequency.value = frequency; shape.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.001);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(shape); shape.connect(gain); gain.connect(this.master);
    this.voices.add(source);
    source.onended = () => { this.voices.delete(source); source.disconnect(); shape.disconnect(); gain.disconnect(); };
    source.start(start, Math.random() * 0.1); source.stop(start + duration + 0.02);
  }

  /** A deflector contact. `bright` > 1 lifts the filters (exits), `level` scales volume. */
  private deflectorHit(at: number, bright: number, level: number): void {
    switch (this.hit) {
      case 'tick':
        this.noise(at, 0.012, 0.5 * level, 'highpass', 3200 * bright);
        break;
      case 'thud':
        this.noise(at, 0.07, 0.9 * level, 'lowpass', 300 * bright, 0.9);
        this.noise(at, 0.004, 0.12 * level, 'highpass', 4000);
        break;
      case 'snap':
        this.noise(at, 0.03, 0.6 * level, 'bandpass', 1500 * bright, 0.6);
        break;
      case 'knock':
        this.noise(at, 0.05, 0.7 * level, 'lowpass', 520 * bright, 1.2);
        this.noise(at, 0.008, 0.25 * level, 'highpass', 2600 * bright);
        break;
      default:
        if (bright > 1) {
          this.tone(at, 680, 0.07, 0.065, 'sine', 420);
          this.tone(at, 130, 0.075, 0.055, 'sine', 65);
        } else {
          this.tone(at, 180, 0.11, 0.12, 'sine', 48);
          this.tone(at, 1200, 0.032, 0.035, 'triangle', 310);
        }
    }
  }

  /** A looped noise source through a band-pass, into a gain that starts silent. */
  private bed(frequency: number, q: number): { source: AudioBufferSourceNode; gain: GainNode; out: AudioNode } {
    const ctx = this.context!;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer; source.loop = true;
    const shape = ctx.createBiquadFilter();
    shape.type = 'bandpass'; shape.frequency.value = frequency; shape.Q.value = q;
    const gain = ctx.createGain(); gain.gain.value = 0;
    source.connect(shape); shape.connect(gain); source.start();
    return { source, gain, out: gain };
  }

  /**
   * Continuous, faint feedback for held input, called every frame. Drifting (one
   * direction) is a soft mid hiss leaning toward the held side; buzzing (both) is a
   * higher noise band chopped on 32nd notes, like a buzz roll. Silent unless `active`.
   */
  sustain(held: Held, active: boolean): void {
    const ctx = this.context;
    if (!ctx || !this.master || !this.noiseBuffer || ctx.state !== 'running') return;
    if (!this.drift) {
      const drift = this.bed(1100, 0.8);
      const pan = ctx.createStereoPanner();
      drift.out.connect(pan); pan.connect(this.master);
      this.drift = { gain: drift.gain, level: 0, pan };
      const buzz = this.bed(2400, 1.5);
      // Square-wave tremolo: the gain swings between 0 and 1 at the buzz rate.
      const chop = ctx.createGain(); chop.gain.value = 0.5;
      const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = BUZZ_RATE;
      const depth = ctx.createGain(); depth.gain.value = 0.5;
      lfo.connect(depth); depth.connect(chop.gain); lfo.start();
      buzz.out.connect(chop); chop.connect(this.master);
      this.buzz = { gain: buzz.gain, level: 0 };
    }
    const direction = held.left === held.right ? 0 : held.left ? -1 : 1;
    this.fade(this.drift, active && direction !== 0 ? DRIFT_LEVEL : 0);
    if (direction !== 0) this.drift.pan.pan.setTargetAtTime(direction * 0.45, ctx.currentTime, 0.05);
    this.fade(this.buzz!, active && held.left && held.right ? BUZZ_LEVEL : 0);
  }

  private fade(bed: Bed, level: number): void {
    if (bed.level === level || !this.context) return;
    bed.level = level;
    bed.gain.gain.setTargetAtTime(level, this.context.currentTime, level ? 0.03 : 0.05);
  }

  schedulePulse(): void {
    if (!this.context) return;
    const horizon = this.context.currentTime + 0.10;
    while (this.epoch + this.nextBeat * BEAT <= horizon) {
      const at = this.epoch + this.nextBeat * BEAT;
      if (at >= this.context.currentTime - 0.04) {
        const strong = this.nextBeat % 4 === 0;
        this.tone(at, strong ? 110 : 82, 0.12, strong ? 0.24 : 0.15, 'sine', 42);
        this.tone(at, 1700, 0.026, strong ? 0.025 : 0.015, 'triangle', 900);
      }
      this.nextBeat++;
    }
  }

  countIn(): void {
    if (!this.context) return;
    for (let i = 0; i < 2; i++) this.tone(this.context.currentTime + i * BEAT, 440, 0.04, 0.05);
  }

  event(event: GameEvent): void {
    if (!this.context) return;
    const at = this.epoch + event.time;
    if (event.type === 'failure') { this.stop(); this.tone(this.context.currentTime, 150, 0.22, 0.09, 'triangle', 35); }
    else if (event.type === 'entry') this.deflectorHit(at, 1, 1);
    else if (event.type === 'break') {
      // A snare-like crack: a bright falling square over a short low thump.
      this.tone(at, 2600, 0.06, 0.04, 'square', 700);
      this.tone(at, 1900, 0.09, 0.03, 'triangle', 380);
      this.tone(at, 210, 0.08, 0.09, 'sine', 70);
    } else this.deflectorHit(at, 1.5, 0.6);
  }

  stop(): void {
    for (const voice of this.voices) { try { voice.stop(); } catch { /* Already ended. */ } }
    this.voices.clear();
    for (const bed of [this.drift, this.buzz]) if (bed && this.context) { bed.level = 0; bed.gain.gain.cancelScheduledValues(this.context.currentTime); bed.gain.gain.setValueAtTime(0, this.context.currentTime); }
  }
  dispose(): void { this.stop(); void this.context?.close().catch(() => {}); }
}
