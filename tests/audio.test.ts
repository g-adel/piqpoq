import test from 'node:test';
import assert from 'node:assert/strict';
import { RhythmAudio } from '../lib/game/audio.ts';
import { BEAT, LEAD_IN, RhythmEngine, STEP, type Gate } from '../lib/game/engine.ts';
import { RELEASED } from '../lib/game/input.ts';

const play = (gate: Gate) => ({ left: gate.direction !== 1, right: gate.direction !== -1 });

/** Just enough Web Audio to log when each oscillator starts, by its opening frequency. */
class FakeContext {
  state = 'running'; currentTime = 0; sampleRate = 2000; destination = {};
  starts: { frequency: number; at: number }[] = [];
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createBuffer(_: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
  private node() {
    const param = () => {
      const p = { value: 0, first: undefined as number | undefined, setValueAtTime(v: number) { p.first ??= v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} };
      return p;
    };
    const frequency = param();
    return { gain: param(), frequency, detune: param(), Q: param(), pan: param(), connect() {}, disconnect() {}, stop() {}, start: (at: number) => { if (frequency.first !== undefined) this.starts.push({ frequency: frequency.first, at }); } };
  }
  createGain() { return this.node(); }
  createOscillator() { return this.node(); }
  createBufferSource() { return { ...this.node(), start() {} }; }
  createBiquadFilter() { return this.node(); }
  createStereoPanner() { return this.node(); }
  createConvolver() { return this.node(); }
  createWaveShaper() { return this.node(); }
}
const PULSE = 88;
const KICK = 210;
const SNARE = 330;

/** Plays a run the way the controller does, on an audio clock that only moves in 10 ms blocks. */
async function session(offset: number, frameMs: number) {
  const context = new FakeContext();
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () { return context; };
  const audio = new RhythmAudio();
  assert.ok(await audio.unlock());
  let wall = 0; let frame = 0;
  const wait = (seconds: number) => { wall += seconds; context.currentTime = Math.floor((wall + offset) / 0.01) * 0.01; };
  const engine = new RhythmEngine(3); engine.start();
  wait(0.5);
  let epoch = wall + 0.08;
  audio.bind(0, 0.08);
  const run = (until: number) => {
    while (engine.time < until) {
      wait((frameMs + (frame++ % 3)) / 1000);
      for (const event of engine.advance(Math.max(0, wall - epoch - engine.time), () => play(engine.gate))) audio.event(event);
      audio.schedule(engine.time);
    }
  };
  const pause = () => {
    engine.pause(); audio.stop(); wait(1.234);
    epoch = wall + 2 * BEAT - engine.time;
    audio.bind(engine.time, 2 * BEAT); wait(2 * BEAT); engine.resume();
  };
  /** Each hit's distance from the pulse grid, in ms, and the spacing of the pulses. */
  const report = () => {
    const pulses = context.starts.filter(start => start.frequency === PULSE).map(start => start.at);
    const hits = context.starts.filter(start => start.frequency === KICK || start.frequency === SNARE).map(start => {
      const nearest = pulses.reduce((best, at) => Math.abs(start.at - at) < Math.abs(start.at - best) ? at : best);
      const steps = (start.at - nearest) / STEP;
      return (steps - Math.round(steps)) * STEP * 1000;
    });
    context.starts.length = 0;
    return { hits, gaps: pulses.slice(1).map((at, i) => at - pulses[i]) };
  };
  return { run, pause, report, engine };
}

test('hits land with the backing, at any frame rate and clock offset, late in a run and after a pause', async () => {
  for (const [offset, frameMs] of [[0, 5], [0.0043, 15], [0.0091, 32]]) {
    const { run, pause, report, engine } = await session(offset, frameMs);
    const check = (label: string) => {
      const { hits, gaps } = report();
      assert.ok(hits.length > 10);
      for (const late of hits) assert.ok(Math.abs(late) < frameMs + 14, `${label}, ${frameMs} ms frames: a hit is ${late.toFixed(1)} ms off the grid`);
      for (const gap of gaps) assert.ok(Math.abs(gap - BEAT) < 0.006, `${label}: pulses ${(gap * 1000).toFixed(1)} ms apart`);
    };
    run(LEAD_IN + 0.5); report();
    run(25); check('early');
    run(120); check('late');
    pause(); run(engine.time + 1); report();
    run(engine.time + 25); check('after a pause');
  }
});

test('a paused run picks up in time from its first beat back', async () => {
  const { run, pause, report, engine } = await session(0.003, 8);
  run(20); report(); pause(); run(engine.time + 6);
  for (const late of report().hits) assert.ok(Math.abs(late) < 25, `a hit is ${late.toFixed(1)} ms off the grid`);
  assert.equal(engine.status, 'running'); void RELEASED;
});
