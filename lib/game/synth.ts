/**
 * Every sound in the game, synthesized: no samples, and no scheduling decisions.
 * It works on any BaseAudioContext, so a run can also be rendered offline and measured.
 *
 * Contacts are drums, not notes. Each is a short body (a falling sine), a surface
 * (filtered noise) and a little of a small dark room. Only the backing is pitched.
 */
import { opennessAt, rootAt, TONIC, type Note } from './arrangement.ts';
import { STEP } from './engine.ts';
import { BUZZ_RATE } from './motion.ts';

/**
 * Surface of a deflector hit; thud is the default. Audition another with `?hit=<name>` in the URL.
 * - thud: muffled low noise with a hard edge, like a palm on a steel door.
 * - tick: a dry click of high-passed noise, like a rim tap.
 * - snap: a broad band of noise, like a single clap.
 * - knock: a low noise body plus a short bright edge, like knuckles on wood.
 * - tone: a pitched triangle click, the most tonal of the five.
 */
export const HIT_SOUNDS = ['tone', 'tick', 'thud', 'snap', 'knock'] as const;
export type HitSound = typeof HIT_SOUNDS[number];

type Shared = { vol: number; dur: number; attack?: number; pan?: number; room?: number; to?: AudioNode };
type Tone = Shared & { wave?: OscillatorType; from: number; end?: number; sweep?: number };
type Burst = Shared & { filter: BiquadFilterType; from: number; end?: number; q?: number };

const hertz = (semitone: number) => TONIC * 2 ** (semitone / 12);

/** One run's worth of sound, on its own fader so it can be cut without a click. */
export type Mix = {
  fader: GainNode;
  /** Drone and bass, pushed down by every kick and contact. */
  bed: GainNode;
  sources: AudioScheduledSourceNode[];
  drone: { voices: OscillatorNode[]; filter: BiquadFilterNode };
  lean: { gain: GainNode; pan: StereoPannerNode; filter: BiquadFilterNode };
  buzz: GainNode;
};

export class Synth {
  readonly ctx: BaseAudioContext;
  /** Final level; everything reaches the output through here. */
  readonly out: GainNode;
  private bus: GainNode;
  private room: ConvolverNode;
  private noise: AudioBuffer;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    const rate = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, rate, rate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < rate; i++) data[i] = Math.random() * 2 - 1;

    this.out = ctx.createGain();
    this.out.connect(ctx.destination);
    // A soft ceiling: transparent when quiet, rounding off stacked hits instead of clipping them.
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 1.6) / Math.tanh(1.6) * 0.92);
    ceiling.oversample = '2x';
    ceiling.connect(this.out);
    this.bus = ctx.createGain();
    this.bus.connect(ceiling);

    // A small, dark room: noise that loses its top as it dies away.
    const length = Math.floor(rate * 0.9);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel++) {
      const tail = impulse.getChannelData(channel);
      let smooth = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        smooth += (Math.random() * 2 - 1 - smooth) * (0.5 * (1 - t) ** 2 + 0.03);
        tail[i] = smooth * Math.exp(-5.5 * t);
      }
    }
    this.room = ctx.createConvolver();
    this.room.buffer = impulse;
    this.room.connect(this.bus);
  }

  private envelope(at: number, { vol, dur, attack = 0.0015, pan = 0, room = 0, to }: Shared): GainNode {
    const gain = this.ctx.createGain();
    // Closed from the outset: a new gain is 1 until its first event, which would leak a sample of noise as a click.
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(vol, at + attack);
    gain.gain.exponentialRampToValueAtTime(vol * 0.001, at + Math.max(attack + 0.002, dur));
    let tail: AudioNode = gain;
    if (pan) { const panner = this.ctx.createStereoPanner(); panner.pan.value = pan; gain.connect(panner); tail = panner; }
    tail.connect(to ?? this.bus);
    if (room) { const send = this.ctx.createGain(); send.gain.value = room; tail.connect(send); send.connect(this.room); }
    return gain;
  }

  private tone(at: number, options: Tone): void {
    const { wave = 'sine', from, end = from, sweep = options.dur, dur } = options;
    const osc = this.ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, at);
    if (end !== from) osc.frequency.exponentialRampToValueAtTime(end, at + sweep);
    osc.connect(this.envelope(at, options));
    osc.start(at); osc.stop(at + dur + 0.02);
  }

  private burst(at: number, options: Burst): void {
    const { filter, from, end = from, q = 0.7, dur } = options;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise; source.loop = true;
    const shape = this.ctx.createBiquadFilter();
    shape.type = filter; shape.Q.value = q;
    shape.frequency.setValueAtTime(from, at);
    if (end !== from) shape.frequency.exponentialRampToValueAtTime(end, at + dur);
    source.connect(shape); shape.connect(this.envelope(at, options));
    source.start(at, Math.random() * 0.9); source.stop(at + dur + 0.02);
  }

  /** Opens a run's mix at `at`, with the drone already on the right root. */
  open(at: number, step: number): Mix {
    const { ctx } = this;
    const gain = (value: number, to: AudioNode | AudioParam) => { const node = ctx.createGain(); node.gain.value = value; node.connect(to as AudioNode); return node; };
    const fader = gain(1, this.bus);
    const bed = gain(1, fader);
    const sources: AudioScheduledSourceNode[] = [];

    const swell = gain(0, bed);
    swell.gain.setValueAtTime(0, at); swell.gain.linearRampToValueAtTime(0.1, at + 1.2);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.Q.value = 3; filter.frequency.value = 170; filter.connect(swell);
    const voices: OscillatorNode[] = ([[12, 'sawtooth', -6, 0.6], [12, 'sawtooth', 7, 0.6], [19, 'sawtooth', 2, 0.3], [0, 'sine', 0, 0.35]] as const).map(([semitone, wave, detune, level]) => {
      const osc = ctx.createOscillator();
      osc.type = wave; osc.detune.value = detune + semitone * 100; osc.frequency.value = hertz(rootAt(step));
      osc.connect(gain(level, filter)); osc.start(at); sources.push(osc);
      return osc;
    });

    const hiss = (frequency: number, q: number) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noise; source.loop = true;
      const shape = ctx.createBiquadFilter();
      shape.type = 'bandpass'; shape.frequency.value = frequency; shape.Q.value = q;
      source.connect(shape); source.start(at); sources.push(source);
      return shape;
    };
    // Leaning into a turn adds an octave and a fifth to the drone's own chord. It follows the root and is
    // ducked with the bed, so holding a direction sounds like the track tightening rather than a separate effect.
    const pan = ctx.createStereoPanner(); pan.connect(bed);
    const lean = gain(0, pan);
    const leanFilter = ctx.createBiquadFilter();
    leanFilter.type = 'lowpass'; leanFilter.Q.value = 1.5; leanFilter.frequency.value = 220; leanFilter.connect(lean);
    for (const [semitone, detune, level] of [[24, -5, 0.6], [24, 6, 0.6], [31, 3, 0.4]] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth'; osc.detune.value = detune + semitone * 100; osc.frequency.value = hertz(rootAt(step));
      osc.connect(gain(level, leanFilter)); osc.start(at); sources.push(osc); voices.push(osc);
    }

    // The buzz is chopped on 32nd notes, starting on the grid so it rolls in time with the track.
    const buzz = gain(0, fader);
    const chop = gain(0.5, buzz);
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = BUZZ_RATE;
    lfo.connect(gain(0.5, chop.gain)); lfo.start(at); sources.push(lfo);
    hiss(2300, 1.2).connect(gain(0.7, chop));
    const growl = ctx.createOscillator(); growl.type = 'sawtooth'; growl.frequency.value = hertz(24);
    const throat = ctx.createBiquadFilter(); throat.type = 'bandpass'; throat.frequency.value = 480; throat.Q.value = 1.1;
    growl.connect(throat); throat.connect(gain(0.55, chop)); growl.start(at); sources.push(growl);

    return { fader, bed, sources, drone: { voices, filter }, lean: { gain: lean, pan, filter: leanFilter }, buzz };
  }

  /** Fades a run out over a few milliseconds and frees it. */
  close(mix: Mix, at: number, fade = 0.018): void {
    mix.fader.gain.cancelScheduledValues(at);
    mix.fader.gain.setValueAtTime(1, at);
    mix.fader.gain.linearRampToValueAtTime(0, at + fade);
    for (const source of mix.sources) source.stop(at + fade + 0.01);
    if (mix.sources[0]) mix.sources[0].onended = () => mix.fader.disconnect();
  }

  private duck(mix: Mix, at: number, depth: number, release: number): void {
    mix.bed.gain.setTargetAtTime(1 - depth, at, 0.004);
    mix.bed.gain.setTargetAtTime(1, at + 0.045, release);
  }

  /** Moves the drone to a step's root and brightness. */
  drone(mix: Mix, at: number, step: number): void {
    for (const voice of mix.drone.voices) voice.frequency.setTargetAtTime(hertz(rootAt(step)), at, 0.012);
    mix.drone.filter.frequency.setTargetAtTime(170 * 2 ** (opennessAt(step) * 2.4), at, STEP);
  }

  note(mix: Mix, at: number, note: Note): void {
    const { voice, level } = note;
    const to = mix.fader;
    switch (voice) {
      case 'count':
        this.burst(at, { to, filter: 'bandpass', from: 1900, q: 3, dur: 0.045, vol: 0.55 * level, room: 0.3 });
        this.tone(at, { to, wave: 'triangle', from: 820, end: 610, dur: 0.035, vol: 0.12 * level });
        break;
      case 'pulse':
        // Timekeeping, not a drum: low and soft, so it never passes for a hit.
        this.tone(at, { to, from: 88, end: 44, sweep: 0.05, dur: 0.14, vol: 0.2 * level, attack: 0.003 });
        this.burst(at, { to, filter: 'highpass', from: 6500, dur: 0.018, vol: 0.05 * level });
        this.duck(mix, at, 0.35 * level, 0.07);
        break;
      case 'bass': {
        const frequency = hertz(note.semitone ?? 0);
        const gain = this.envelope(at, { to: mix.bed, vol: 0.15 * level, dur: STEP * 0.85, attack: 0.004 });
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass'; filter.Q.value = 4;
        filter.frequency.setValueAtTime(130 + 620 * level, at);
        filter.frequency.exponentialRampToValueAtTime(120, at + STEP * 0.7);
        filter.connect(gain);
        for (const [wave, octave] of [['sawtooth', 2], ['square', 1]] as const) {
          const osc = this.ctx.createOscillator();
          osc.type = wave; osc.frequency.value = frequency * octave;
          osc.connect(filter); osc.start(at); osc.stop(at + STEP);
        }
        break;
      }
      case 'hat': this.burst(at, { to, filter: 'highpass', from: 7800, dur: 0.04, vol: 0.1 * level, pan: 0.15 }); break;
      case 'shaker': this.burst(at, { to, filter: 'bandpass', from: 5200, q: 1.2, dur: 0.05, attack: 0.012, vol: 0.09 * level, pan: -0.2 }); break;
      case 'ride':
        // Clashing square partials, high-passed: a struck bar rather than a cymbal.
        for (const ratio of [1, 1.483, 1.932, 2.546]) this.tone(at, { to, wave: 'square', from: 2140 * ratio, dur: 0.11, vol: 0.011 * level, pan: 0.25, room: 0.3 });
        break;
      case 'riser':
        this.burst(at, { to, filter: 'bandpass', from: 260, end: 4200, q: 1.6, dur: STEP * 8 - 0.02, attack: STEP * 7.6, vol: 0.22 * level, room: 0.2 });
        break;
      case 'drop':
        this.tone(at, { to, from: 82, end: 27, sweep: 0.5, dur: 1.3, vol: 0.34 * level, attack: 0.004 });
        this.burst(at, { to, filter: 'highpass', from: 3400, dur: 1.1, vol: 0.16 * level, room: 0.5 });
        this.duck(mix, at, 0.8, 0.3);
        break;
    }
  }

  /** The surface layer of a deflector contact. `bright` lifts the filters, `level` scales volume. */
  private surface(sound: HitSound, at: number, bright: number, level: number, pan: number, to: AudioNode): void {
    const shared = { pan, to, room: 0.35 };
    switch (sound) {
      case 'tick': this.burst(at, { ...shared, filter: 'highpass', from: 3200 * bright, dur: 0.014, vol: 0.55 * level }); break;
      case 'snap': this.burst(at, { ...shared, filter: 'bandpass', from: 1500 * bright, q: 0.6, dur: 0.05, vol: 0.75 * level }); break;
      case 'knock':
        this.burst(at, { ...shared, filter: 'lowpass', from: 520 * bright, q: 1.2, dur: 0.06, vol: 0.8 * level });
        this.burst(at, { ...shared, filter: 'highpass', from: 2600 * bright, dur: 0.01, vol: 0.3 * level });
        break;
      case 'tone': this.tone(at, { ...shared, wave: 'triangle', from: 1200 * bright, end: 310, dur: 0.04, vol: 0.2 * level }); break;
      default:
        this.burst(at, { ...shared, filter: 'lowpass', from: 1500 * bright, end: 180, q: 0.9, dur: 0.085, vol: 0.85 * level });
        this.burst(at, { ...shared, filter: 'highpass', from: 3200, dur: 0.009, vol: 0.55 * level });
        // Steel, not a pitch: two narrow bands of noise that ring for a moment.
        this.burst(at, { ...shared, filter: 'bandpass', from: 1730 * bright, q: 9, dur: 0.12, vol: 1.3 * level });
        this.burst(at, { ...shared, filter: 'bandpass', from: 2890 * bright, q: 11, dur: 0.09, vol: 1.0 * level });
    }
  }

  /** Into a turn: the kick the backing leaves out. */
  entry(mix: Mix, at: number, sound: HitSound, pan: number): void {
    this.tone(at, { to: mix.fader, from: 210, end: 47, sweep: 0.055, dur: 0.24, vol: 0.72 });
    this.tone(at, { to: mix.fader, wave: 'triangle', from: 320, end: 90, sweep: 0.03, dur: 0.05, vol: 0.25 });
    this.surface(sound, at, 1, 0.8, pan, mix.fader);
    this.duck(mix, at, 0.75, 0.09);
  }

  /** Out of a turn: the same strike, smaller and higher. */
  exit(mix: Mix, at: number, sound: HitSound, pan: number): void {
    this.tone(at, { to: mix.fader, from: 260, end: 105, sweep: 0.035, dur: 0.09, vol: 0.28 });
    this.surface(sound, at, 1.45, 0.36, pan, mix.fader);
  }

  /** Through a pane: the snare, then what is left of the pane. */
  shatter(mix: Mix, at: number, pan: number): void {
    const to = mix.fader;
    this.tone(at, { to, from: 330, end: 168, sweep: 0.03, dur: 0.12, vol: 0.5 });
    this.burst(at, { to, pan, filter: 'bandpass', from: 2100, end: 1300, q: 0.5, dur: 0.17, vol: 0.85, room: 0.5 });
    this.burst(at, { to, pan, filter: 'highpass', from: 5200, dur: 0.07, vol: 0.32, room: 0.4 });
    for (let i = 0; i < 9; i++) {
      const later = 0.018 + 0.24 * (i / 9) ** 1.4 + Math.random() * 0.018;
      this.burst(at + later, { to, pan: Math.max(-1, Math.min(1, pan + Math.random() - 0.5)), filter: 'bandpass', from: 3300 + Math.random() * 5200, q: 24, dur: 0.05 + Math.random() * 0.05, vol: 0.55 * (1 - i / 11), room: 0.35 });
    }
    this.duck(mix, at, 0.55, 0.08);
  }

  /** The run stops dead: one heavy blow, a sub that falls away, and debris. Outlives the mix. */
  crash(at: number, pan: number): void {
    this.tone(at, { from: 150, end: 26, sweep: 0.5, dur: 1.25, vol: 0.55 });
    this.tone(at, { wave: 'sawtooth', from: 98, end: 31, sweep: 0.28, dur: 0.34, vol: 0.13 });
    this.burst(at, { pan, filter: 'lowpass', from: 5200, end: 120, dur: 0.5, vol: 0.6, room: 0.6 });
    this.burst(at, { pan, filter: 'bandpass', from: 1730, q: 9, dur: 0.4, vol: 0.5, room: 0.6 });
    for (let i = 0; i < 7; i++) this.burst(at + 0.09 + i * 0.055 + Math.random() * 0.05, { pan: Math.random() * 1.2 - 0.6, filter: 'bandpass', from: 700 + Math.random() * 2400, q: 8, dur: 0.05, vol: 0.4 * (1 - i / 8), room: 0.5 });
  }
}
