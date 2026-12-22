import test from 'node:test';
import assert from 'node:assert/strict';
import { backing, LEAD_IN_STEPS, opennessAt, rootAt } from '../lib/game/arrangement.ts';
import { BEAT, LANE, LEAD_IN, RhythmEngine, STEP, TRANSFER, type Gate } from '../lib/game/engine.ts';
import { RELEASED } from '../lib/game/input.ts';
import { BANK, beatPulse, laneHalf, RAIL, railGlow, railPluck, reachAcross, sampleCamera, stringBend } from '../lib/game/motion.ts';
import { STEPS_PER_PHRASE, tierFor } from '../lib/game/rhythm.ts';
import { inset, type Point } from '../lib/game/stage.ts';
import { ARGON, blend, contrast, display, GLASS, incandescent, intensityAt, KRYPTON, linear, NEON, powerAt, POWERS, scale, SECTION, SECTION_STEPS, sectionAt, sectionStart, TOP_LEVEL, warmed, type Power } from '../lib/game/theme.ts';

const play = (gate: Gate) => ({ left: gate.direction !== 1, right: gate.direction !== -1 });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('sections start on phrase downbeats and climb with the rhythm tiers, then hold', () => {
  assert.equal(sectionAt(0), 0); assert.equal(sectionAt(LEAD_IN), 0);
  for (let section = 1; section < 12; section++) {
    const start = sectionStart(section);
    assert.equal(sectionAt(start), section); assert.equal(sectionAt(start - 1e-4), section - 1);
    const step = Math.round((start - LEAD_IN) / STEP);
    assert.equal(step % STEPS_PER_PHRASE, 0);
    assert.equal(tierFor(step / STEPS_PER_PHRASE), Math.min(section, TOP_LEVEL));
    assert.equal(powerAt(section), POWERS[Math.min(section, TOP_LEVEL)]);
  }
  close(SECTION, SECTION_STEPS * STEP);
  assert.equal(intensityAt(0), 0); assert.equal(intensityAt(TOP_LEVEL), 1); assert.equal(intensityAt(50), 1);
});

test('at every voltage the lights read against black, in order of importance, and never dim as sections climb', () => {
  const black = '#000000';
  const seen = (power: Power) => ({
    edge: display(scale(NEON.glow, power.edge)), waiting: display(scale(NEON.glow, power.waiting)), pane: display(scale(ARGON.glow, power.pane)), paneWaiting: display(scale(ARGON.glow, power.paneWaiting)),
    arrow: display(scale(KRYPTON.core, power.arrow)), exit: display(scale(KRYPTON.glow, power.exit)), rail: display(scale(GLASS.glow, power.rail)), reach: display(scale(GLASS.core, power.reach)), floor: display(scale(GLASS.glow, power.floor)), backdrop: display(scale(GLASS.glow, power.backdrop)),
  });
  POWERS.forEach((power, level) => {
    const shown = seen(power);
    for (const [name, ratio] of [['arrow', 11], ['edge', 5], ['pane', 5], ['exit', 3], ['paneWaiting', 2.5], ['waiting', 2.2], ['reach', 3.5], ['rail', 1.4]] as const) assert.ok(contrast(shown[name], black) >= ratio, `level ${level}: ${name} is ${contrast(shown[name], black).toFixed(2)}`);
    assert.ok(contrast(shown.edge, shown.waiting) > 1.5, 'the edge to hit stands out from the ones after it');
    assert.ok(contrast(shown.reach, shown.rail) > 2, 'the powered stretch stands out from the other rails');
    assert.ok(contrast(shown.floor, black) < 1.15 && contrast(shown.backdrop, black) < 1.5, 'floors and backdrop stay close to black');
    if (level) for (const [role, value] of Object.entries(power)) assert.ok(value > POWERS[level - 1][role as keyof Power], `${role} rises`);
  });
});

test('colour helpers and outlines', () => {
  assert.deepEqual(linear('#000000'), [0, 0, 0]); assert.deepEqual(linear('#ffffff'), [1, 1, 1]);
  assert.equal(display([0, 0, 0]), '#000000'); assert.equal(display([50, 50, 50]), '#ffffff'); close(contrast('#000000', '#ffffff'), 21);
  assert.deepEqual(blend([0, 0, 0], [1, 2, 4], 0.5), [0.5, 1, 2]);
  const square: Point[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const expected = [[2, 2], [8, 2], [8, 8], [2, 8]];
  for (const points of [square, [...square].reverse()]) inset(points, 2).forEach((point, i) => { const want = points === square ? expected[i] : [...expected].reverse()[i]; close(point[0], want[0]); close(point[1], want[1]); });
  assert.deepEqual(inset(square, -1).map(point => point.map(Math.round)), [[-1, -1], [11, -1], [11, 11], [-1, 11]]);
});

test('the backing keeps time and never plays the groove, which belongs to the player', () => {
  close(LEAD_IN_STEPS * STEP, LEAD_IN);
  const voices = (step: number) => backing(step).map(note => note.voice);
  for (let step = -LEAD_IN_STEPS; step < 0; step++) assert.equal(voices(step).includes('count'), step % 2 === 0);
  for (let step = 0; step < SECTION_STEPS * 8; step++) {
    assert.equal(voices(step).includes('pulse'), step % 2 === 0, 'a pulse on every beat and nowhere else');
    assert.ok(!voices(step).includes('count'));
    assert.equal(voices(step).includes('drop'), step > 0 && step % SECTION_STEPS === 0);
    // Within a section, a bar of backing repeats: nothing in it can hint at, or clash with, where gates fall.
    const inside = step % SECTION_STEPS;
    if (inside >= 8 && inside < SECTION_STEPS - 16) assert.deepEqual(voices(step), voices(step + 8));
    for (const note of backing(step)) assert.ok(note.level > 0 && note.level <= 1 && (note.offset ?? 0) >= 0 && (note.offset ?? 0) < 1);
  }
  const layers = (section: number) => new Set(Array.from({ length: 8 }, (_, i) => voices(section * SECTION_STEPS + 8 + i)).flat()).size;
  for (let section = 1; section <= TOP_LEVEL; section++) assert.ok(layers(section) > layers(section - 1), `section ${section} adds a layer`);
});

test('the drone leans up a semitone in bar 4 and resolves; its filter opens within bounds', () => {
  for (let phrase = 0; phrase < 12; phrase++) {
    const start = phrase * STEPS_PER_PHRASE;
    assert.equal(rootAt(start + 24), rootAt(start) + 1); assert.equal(rootAt(start + 8), rootAt(start));
    assert.ok(opennessAt(start + 31) > opennessAt(start));
  }
  for (let step = -8; step < 2000; step++) assert.ok(opennessAt(step) >= 0 && opennessAt(step) <= 1);
});

test('the camera banks into turns, punches on contact, stays bounded, and is still under reduced motion', () => {
  const engine = new RhythmEngine(42); engine.start();
  const gate = engine.gate;
  engine.advance(gate.entry - 0.001, () => RELEASED);
  const before = sampleCamera(engine);
  assert.ok(before.zoom < 1, 'eases out ahead of the gate'); close(before.bank, 0);
  engine.advance(0.002, () => play(gate));
  assert.ok(sampleCamera(engine).zoom > before.zoom + 0.015, 'punches in on contact');
  engine.advance(TRANSFER * 0.9, () => RELEASED);
  assert.equal(Math.sign(sampleCamera(engine).bank), gate.direction);
  assert.deepEqual(sampleCamera(engine, true, 1, 0), { zoom: 1, bank: 0 });
  for (let seed = 0; seed < 4; seed++) {
    const run = new RhythmEngine(seed); run.start();
    while (run.score < 150) {
      run.advance(1 / 60, () => play(run.gate));
      const since = sectionAt(run.time) ? run.time - sectionStart(sectionAt(run.time)) : Infinity;
      const { zoom, bank } = sampleCamera(run, false, 1, since);
      assert.ok(zoom > 0.98 && zoom < 1.15, `zoom ${zoom}`); assert.ok(Math.abs(bank) <= BANK * 1.1, `bank ${bank}`);
    }
  }
});

test('the camera samples run time only: any frame rate, or a pause, gives the same view', () => {
  const run = (step: number) => {
    const engine = new RhythmEngine(7); engine.start();
    const end = LEAD_IN + TRANSFER + 0.03;
    while (engine.time < end - 1e-9) engine.advance(Math.min(step, end - engine.time), () => play(engine.gate));
    return engine;
  };
  const reference = sampleCamera(run(Infinity));
  for (const step of [1 / 30, 1 / 144]) {
    const engine = run(step); const view = sampleCamera(engine);
    close(view.zoom, reference.zoom); close(view.bank, reference.bank);
    engine.pause(); engine.advance(5, () => RELEASED);
    assert.deepEqual(sampleCamera(engine), view);
  }
});

test('the beat pulse peaks on the beat, hardest on the bar, and dies away', () => {
  assert.ok(beatPulse(0) === 1 && beatPulse(BEAT) < 1 && beatPulse(BEAT) > beatPulse(BEAT * 1.5)); close(beatPulse(BEAT * 4), 1);
});

test('strikes run both ways along the rails, stay bounded, and stay mostly in their lane', () => {
  const strike = (age: number) => ({ x: 2 * LANE, y: 500, weight: 1.3, age });
  assert.ok(railPluck(500, strike(0)) === 1 && railGlow(500, strike(0)) === 1);
  for (const at of [railPluck, railGlow]) {
    close(at(680, strike(0.2)), at(320, strike(0.2)));
    assert.equal(at(500, strike(-0.1)), 0); assert.equal(at(500, strike(0.8)), 0);
    for (let age = 0; age < 0.9; age += 0.01) for (let y = 0; y < 1200; y += 25) assert.ok(Math.abs(at(y, strike(age))) <= 1);
  }
  assert.ok(railGlow(680, strike(0.2)) > railGlow(500, strike(0.2)), 'the light travels away from the hit');
  assert.equal(reachAcross(0), 1); assert.ok(reachAcross(1) < 0.4 && reachAcross(-2) < 0.1);
});

test('a struck string bends most at its middle, never moves its ends, rings through both sides, and settles', () => {
  close(stringBend(0.5, 0), 1);
  let furthest = 0; let rebound = 0;
  for (let age = 0; age < 1; age += 0.002) {
    close(stringBend(0, age), 0); close(stringBend(1, age), 0); close(stringBend(0.25, age), stringBend(0.75, age));
    furthest = Math.max(furthest, Math.abs(stringBend(0.5, age))); rebound = Math.min(rebound, stringBend(0.5, age));
  }
  assert.ok(furthest <= 1 + 1e-9 && rebound < -0.4, `rebound ${rebound}`);
  assert.ok(Math.abs(stringBend(0.5, 0.89)) < 0.02); assert.equal(stringBend(0.5, 0.95), 0); assert.equal(stringBend(0.5, -0.01), 0);
});

test('an opening is cut along the deflector diagonal, and the two lanes meet across it with no gap or overlap', () => {
  const gutter = LANE - 2 * RAIL;
  for (let off = 0; off < LANE; off += 0.5) {
    // Ahead of a turn the lane it leaves stops short and the lane it enters reaches the cut; behind it, the other way round.
    const covered = laneHalf(off, false) + laneHalf(off, true);
    if (off <= RAIL) close(covered, LANE);
    else if (off < RAIL + gutter) close(laneHalf(off, true), LANE - off); // on the 45-degree line through the turn
    else close(covered, 2 * RAIL);
    assert.ok(covered <= LANE + 1e-9);
  }
});

test('hot things only ever get dimmer and redder as they cool', () => {
  assert.deepEqual(incandescent(0), [0, 0, 0]); assert.deepEqual(incandescent(-1), [0, 0, 0]); assert.deepEqual(incandescent(2), incandescent(1));
  let [red, green, blue] = incandescent(1); assert.ok(red > green && green > blue && blue > 0.3, 'white hot is pale');
  for (let t = 0.98; t > 0.02; t -= 0.02) {
    const [r, g, b] = incandescent(t);
    assert.ok(r <= red && g <= green && b <= blue && g / r <= green / red + 1e-9, `at ${t.toFixed(2)}`);
    [red, green, blue] = [r, g, b];
  }
  // White heats through amber, never pink: green always stays above blue.
  assert.deepEqual(warmed([1, 1, 1], 0), [1, 1, 1]);
  for (let t = 0.05; t <= 1; t += 0.05) { const [r, g, b] = warmed([1, 1, 1], t); assert.ok(r > g && g > b); }
});
