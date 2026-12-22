import { backing, LEAD_IN_STEPS } from './arrangement.ts';
import { BEAT, LANE, STEP, type GameEvent } from './engine.ts';
import type { Held } from './input.ts';
import { HIT_SOUNDS, Synth, type HitSound, type Mix } from './synth.ts';

/** Peak gains of the held-input voices: a chord tone while leaning (one direction), a growl while buzzing (both). */
export const LEAN_LEVEL = 0.06;
export const BUZZ_LEVEL = 0.15;
const LEVEL = 0.8;
/** How far ahead of the clock the backing is scheduled. */
const HORIZON = 0.12;

const requestedHit = (): HitSound => {
  const value = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('hit');
  return HIT_SOUNDS.find(name => name === value) ?? 'thud';
};
/** Hits sit where they happen on the track, gently. */
const panAt = (x: number): number => (x / LANE - 2) * 0.16;

/** Keeps the synth on the run's clock: schedules the backing ahead, and voices events and held input as they come. */
export class RhythmAudio {
  private context: AudioContext | null = null;
  private synth: Synth | null = null;
  private mix: Mix | null = null;
  /** Audio-clock time of run time zero. */
  private epoch = 0;
  /** Next backing step to schedule, counted from the first bar after the lead-in. */
  private nextStep = 0;
  private bedState = '';
  hit: HitSound = requestedHit();
  muted = false;

  async unlock(): Promise<boolean> {
    try {
      this.context ??= new AudioContext({ latencyHint: 'interactive' });
      this.synth ??= new Synth(this.context);
      this.synth.out.gain.value = this.muted ? 0 : LEVEL;
      await Promise.race([this.context.resume(), new Promise(resolve => setTimeout(resolve, 350))]);
      return this.context.state === 'running';
    } catch { return false; }
  }

  toggle(): boolean {
    this.muted = !this.muted;
    if (this.synth && this.context) this.synth.out.gain.setTargetAtTime(this.muted ? 0 : LEVEL, this.context.currentTime, 0.008);
    return this.muted;
  }

  /** Lines the track up so that run time `time` sounds `delay` seconds from now. */
  bind(time: number, delay = 0): void {
    this.stop();
    if (!this.context || !this.synth || this.context.state !== 'running') return;
    this.epoch = this.context.currentTime + delay - time;
    this.nextStep = Math.ceil(time / STEP - 1e-6) - LEAD_IN_STEPS;
    // Open on a grid line, so the buzz is chopped in time.
    this.mix = this.synth.open(this.at(this.nextStep), this.nextStep);
    this.synth.drone(this.mix, this.at(this.nextStep), this.nextStep);
    this.bedState = '';
  }

  private at(step: number): number { return this.epoch + (step + LEAD_IN_STEPS) * STEP; }

  /** Called every frame of a run, with the current run time. */
  schedule(time: number): void {
    // The browser may only allow sound some way into a run; join in from there.
    if (!this.mix) this.bind(time);
    if (!this.context || !this.synth || !this.mix) return;
    const now = this.context.currentTime;
    // The audio clock advances in blocks, so where the run started on it is only roughly known at first.
    // Settle on the average, or hits (played as they happen) would trail the backing (played on the grid).
    const error = now - time - this.epoch;
    this.epoch += Math.abs(error) > 0.1 ? error : error * 0.02;
    for (; this.at(this.nextStep) <= now + HORIZON; this.nextStep++) {
      const at = this.at(this.nextStep);
      if (at < now - 0.04) continue;
      if (this.nextStep >= 0 && this.nextStep % 2 === 0) this.synth.drone(this.mix, Math.max(now, at), this.nextStep);
      for (const note of backing(this.nextStep)) this.synth.note(this.mix, Math.max(now, at + (note.offset ?? 0) * STEP), note);
    }
  }

  /** Two clicks before a paused run picks up again. */
  countIn(): void {
    if (!this.context || !this.synth || !this.mix) return;
    for (let i = 0; i < 2; i++) this.synth.note(this.mix, this.context.currentTime + i * BEAT, { voice: 'count', level: i ? 1 : 0.7 });
  }

  /** Continuous, quiet feedback for held input, called every frame. Silent unless `active`. */
  sustain(held: Held, active: boolean): void {
    if (!this.context || !this.mix) return;
    const direction = held.left === held.right ? 0 : held.left ? -1 : 1;
    const buzzing = active && held.left && held.right;
    const state = active ? `${direction}${buzzing}` : 'off';
    if (state === this.bedState) return;
    this.bedState = state;
    const { lean, buzz } = this.mix; const now = this.context.currentTime;
    const leaning = active && direction !== 0;
    lean.gain.gain.setTargetAtTime(leaning ? LEAN_LEVEL : 0, now, leaning ? 0.03 : 0.06);
    if (direction) lean.pan.pan.setTargetAtTime(direction * 0.4, now, 0.04);
    // It opens up the longer the direction is held.
    lean.filter.frequency.setTargetAtTime(leaning ? 900 : 220, now, leaning ? 0.16 : 0.06);
    buzz.gain.setTargetAtTime(buzzing ? BUZZ_LEVEL : 0, now, buzzing ? 0.012 : 0.03);
  }

  event(event: GameEvent): void {
    if (!this.context || !this.synth || !this.mix) return;
    const now = this.context.currentTime;
    const at = Math.max(now, this.epoch + event.time);
    const pan = panAt(event.x);
    if (event.type === 'failure') { this.stop(); this.synth.crash(now, pan); }
    else if (event.type === 'entry') this.synth.entry(this.mix, at, this.hit, pan);
    else if (event.type === 'break') this.synth.shatter(this.mix, at, pan);
    else this.synth.exit(this.mix, at, this.hit, pan);
  }

  stop(): void {
    if (this.mix && this.synth && this.context) this.synth.close(this.mix, this.context.currentTime);
    this.mix = null;
  }
  dispose(): void { this.stop(); void this.context?.close().catch(() => {}); }
}
