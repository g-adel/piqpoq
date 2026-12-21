import test from 'node:test';
import assert from 'node:assert/strict';
import { LEAD_IN, RhythmEngine, SPEED, TRANSFER, type GameEvent, type Gate } from '../lib/game/engine.ts';
import { RELEASED } from '../lib/game/input.ts';
import { ARROW_TIP, BUZZ_AMPLITUDE, BUZZ_RATE, deflectorFace, HOLD_TILT, IMPACT_DURATION, LATERAL_TILT, paneFace, sampleMotion, SQUISH, wallOpening, wallX } from '../lib/game/motion.ts';

const hold = (direction: number) => ({ left: direction === -1, right: direction === 1 });
const BOTH = { left: true, right: true };
const play = (gate: Gate) => gate.kind === 'pane' ? BOTH : hold(gate.direction);
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('anticipation follows held input but cannot move, turn, or retime the simulation', () => {
  const engine = new RhythmEngine(42); engine.start();
  engine.advance(LEAD_IN - 0.06, () => RELEASED);
  const before = JSON.stringify(engine);
  const left = sampleMotion(engine, hold(-1));
  const right = sampleMotion(engine, hold(1));
  const overlap = sampleMotion(engine, { left: true, right: true });
  assert.ok(left.angle < -HOLD_TILT && right.angle > HOLD_TILT);
  close(left.angle, -right.angle); assert.ok(Math.abs(overlap.angle) <= BUZZ_AMPLITUDE + 1e-9);
  close(left.cameraX, right.cameraX); close(left.cameraY, right.cameraY);
  assert.equal(JSON.stringify(engine), before);
  assert.deepEqual(engine.velocity, { x: 0, y: SPEED });
});

test('holding a direction leans the arrow before anticipation; the lean is smoothable and kept under reduced motion', () => {
  const engine = new RhythmEngine(42);
  close(sampleMotion(engine, hold(-1)).angle, -HOLD_TILT);
  close(sampleMotion(engine, hold(1)).angle, HOLD_TILT);
  close(sampleMotion(engine, RELEASED).angle, 0);
  close(sampleMotion(engine, { left: true, right: true }).angle, 0);
  close(sampleMotion(engine, hold(1), false, 0.5).angle, HOLD_TILT / 2);
  engine.start(); engine.advance(0.5, () => RELEASED);
  close(sampleMotion(engine, hold(1)).angle, HOLD_TILT);
  close(sampleMotion(engine, hold(-1), true).angle, -HOLD_TILT);
});

test('camera and impact pose depend on run time, not frame size, draw frequency, or a pause', () => {
  const run = (step: number) => {
    const engine = new RhythmEngine(42); engine.start();
    const end = LEAD_IN + TRANSFER + 0.04;
    while (engine.time < end - 1e-9) {
      engine.advance(Math.min(step, end - engine.time), () => hold(engine.gate.direction));
      sampleMotion(engine, RELEASED);
    }
    return engine;
  };
  const reference = sampleMotion(run(Infinity), RELEASED);
  for (const step of [1 / 30, 1 / 60, 1 / 144]) {
    const engine = run(step);
    const pose = sampleMotion(engine, RELEASED);
    for (const key of Object.keys(reference) as (keyof typeof reference)[]) close(pose[key], reference[key]);
    engine.pause(); engine.advance(20, () => RELEASED);
    assert.deepEqual(sampleMotion(engine, RELEASED), pose);
  }
});

test('camera carries momentum into lateral travel, settles after exit, and respects reduced motion', () => {
  const engine = new RhythmEngine(42); engine.start();
  engine.advance(LEAD_IN + 0.1, () => hold(engine.gate.direction));
  const lateral = sampleMotion(engine, RELEASED);
  const peak = SPEED * 0.045;
  assert.ok(lateral.cameraY > peak / 2 && lateral.cameraY < peak);
  assert.ok(lateral.energy > 0);
  // Stop before the next gate's anticipation window.
  engine.advance(engine.gates[1].entry - 0.19 - engine.time, () => RELEASED);
  const settled = sampleMotion(engine, RELEASED);
  assert.ok(Math.abs(settled.cameraY) < 0.01);
  close(settled.scaleX, 1); close(settled.scaleY, 1); close(settled.angle, 0);
  assert.deepEqual(sampleMotion(engine, RELEASED, true), { cameraX: 0, cameraY: 0, angle: 0, scaleX: 1, scaleY: 1, energy: 0 });
});

/** Every gate of a long, correctly played run, in order. */
function playedGates(seed: number, turns: number) {
  const engine = new RhythmEngine(seed); engine.start();
  const gates = [...engine.gates];
  while (engine.score < turns) {
    const gate = engine.gate;
    engine.advance(gate.exit - engine.time, () => play(gate));
    for (const g of engine.gates) if (!gates.some(known => known.id === g.id)) gates.push(g);
  }
  return gates;
}

test('faces pass through their turn points, independent of the arrow', () => {
  for (let seed = 0; seed < 8; seed++) {
    for (const gate of new RhythmEngine(seed).gates.slice(0, 6)) {
      for (const exit of [false, true]) {
        const face = deflectorFace(gate, exit);
        const turnX = (exit ? gate.to - gate.from : 0) * 100;
        close((face.x1 + face.x2) / 2, turnX); close((face.y1 + face.y2) / 2, 0);
      }
    }
  }
});

test('the 45-degree lean at entry lays the arrow tip along the entry face', () => {
  for (let seed = 0; seed < 8; seed++) {
    const engine = new RhythmEngine(seed); engine.start();
    const gate = engine.gate;
    engine.advance(gate.entry - 1e-6, () => RELEASED);
    const pose = sampleMotion(engine, hold(gate.direction));
    close(Math.round(pose.angle), 45 * gate.direction);
    // Tip in the gate's local screen frame (y down), from the centre at the turn point.
    const radians = pose.angle * Math.PI / 180;
    const tip = { x: ARROW_TIP * Math.sin(radians), y: -ARROW_TIP * Math.cos(radians) };
    const face = deflectorFace(gate, false);
    const cross = (face.x2 - face.x1) * (tip.y - face.y1) - (face.y2 - face.y1) * (tip.x - face.x1);
    assert.ok(Math.abs(cross) / Math.hypot(face.x2 - face.x1, face.y2 - face.y1) < 0.05, `tip is ${cross} off the face`);
  }
});

test('the lean is back at 45 degrees by the exit, laying the tip along the exit face', () => {
  for (let seed = 0; seed < 8; seed++) {
    const engine = new RhythmEngine(seed); engine.start();
    const gate = engine.gate;
    engine.advance(gate.exit - 1e-6, () => hold(gate.direction));
    assert.equal(engine.phase, 'lateral');
    const pose = sampleMotion(engine, RELEASED);
    close(Math.round(pose.angle), 45 * gate.direction);
    const radians = pose.angle * Math.PI / 180;
    const tip = { x: gate.direction * 100 + ARROW_TIP * Math.sin(radians), y: -ARROW_TIP * Math.cos(radians) };
    const face = deflectorFace(gate, true);
    const cross = (face.x2 - face.x1) * (tip.y - face.y1) - (face.y2 - face.y1) * (tip.x - face.x1);
    assert.ok(Math.abs(cross) / Math.hypot(face.x2 - face.x1, face.y2 - face.y1) < 0.05, `tip is ${cross} off the exit face`);
    // After the exit the arrow points straight up the new lane again (the first gap is at least two beats).
    engine.advance(0.3, () => hold(gate.direction));
    close(Math.round(sampleMotion(engine, RELEASED).angle), 0);
  }
});

test('mid-transfer the lean swings past 45 degrees toward LATERAL_TILT, short of 90', () => {
  for (let seed = 0; seed < 8; seed++) {
    const engine = new RhythmEngine(seed); engine.start();
    const gate = engine.gate;
    engine.advance(gate.entry + TRANSFER / 2, () => hold(gate.direction));
    const angle = sampleMotion(engine, RELEASED).angle * gate.direction;
    assert.ok(angle > 55 && angle < 90, `mid-transfer lean ${angle}`);
    assert.ok(angle >= LATERAL_TILT && angle < LATERAL_TILT + 3, 'peak lean, plus the last of the entry wobble');
    // Reduced motion holds a static 45° instead of swinging.
    close(sampleMotion(engine, RELEASED, true).angle, 45 * gate.direction);
  }
});

test('hitting a deflector squishes the arrow along its length, then it springs back by the end of the impact', () => {
  const engine = new RhythmEngine(42); engine.start();
  const gate = engine.gate;
  engine.advance(gate.entry + 0.01, () => hold(gate.direction));
  const hit = sampleMotion(engine, RELEASED);
  assert.ok(hit.scaleY < 1 - SQUISH * 0.8 && hit.scaleX > 1.15, `squish ${hit.scaleX} x ${hit.scaleY}`);
  engine.advance(IMPACT_DURATION - 0.011, () => hold(gate.direction));
  const settled = sampleMotion(engine, RELEASED);
  assert.ok(Math.abs(settled.scaleY - 1) < 0.01 && Math.abs(settled.scaleX - 1) < 0.01);
  // The exit squishes too, a little less.
  engine.advance(gate.exit + 0.01 - engine.time, () => hold(gate.direction));
  const exit = sampleMotion(engine, RELEASED);
  assert.ok(exit.scaleY < 0.85 && exit.scaleY > hit.scaleY);
});

test('both faces span the same two rows, end on walls, and open exactly one lane of wall', () => {
  for (let seed = 0; seed < 8; seed++) {
    for (const gate of new RhythmEngine(seed).gates.slice(0, 6)) {
      const opening = wallOpening(gate);
      assert.equal(Math.abs(wallX(opening.wall) - gate.from * 100), 50, 'the opening is in the wall between from and to');
      close(opening.bottom, gate.y - 50); close(opening.top, gate.y + 50);
      const spans = [false, true].map(exit => {
        const face = deflectorFace(gate, exit);
        const lane = exit ? gate.to : gate.from;
        const walls = [wallX(lane), wallX(lane + 1)].map(x => x - gate.from * 100).sort((a, b) => a - b);
        assert.deepEqual([face.x1, face.x2].sort((a, b) => a - b), walls);
        return [face.y1, face.y2].sort((a, b) => a - b);
      });
      assert.deepEqual(spans[0], spans[1]); assert.deepEqual(spans[0], [-50, 50]);
    }
  }
});

test('every face is a diagonal of a lane cell: endpoints on wall corners, no crossings, reversals meet at the wall', () => {
  type Seg = { x1: number; y1: number; x2: number; y2: number };
  const crosses = (a: Seg, b: Seg) => {
    const side = (s: Seg, x: number, y: number) => Math.sign(Math.round((s.x2 - s.x1) * (y - s.y1) - (s.y2 - s.y1) * (x - s.x1)));
    return side(a, b.x1, b.y1) * side(a, b.x2, b.y2) < 0 && side(b, a.x1, a.y1) * side(b, a.x2, a.y2) < 0;
  };
  let reversals = 0;
  for (let seed = 0; seed < 40; seed++) {
    const gates = playedGates(seed, 120).filter(gate => gate.kind === 'deflector');
    const world = gates.flatMap(gate => [false, true].map(exit => {
      const f = deflectorFace(gate, exit);
      return { x1: gate.from * 100 + f.x1, y1: gate.y - f.y1, x2: gate.from * 100 + f.x2, y2: gate.y - f.y2 };
    }));
    for (const f of world) for (const [x, y] of [[f.x1, f.y1], [f.x2, f.y2]]) {
      close((x + 50) / 100, Math.round((x + 50) / 100)); close((y + 50) / 100, Math.round((y + 50) / 100));
    }
    for (let i = 0; i < world.length; i++) for (let j = i + 1; j < Math.min(world.length, i + 8); j++) {
      assert.ok(!crosses(world[i], world[j]), `seed ${seed}: faces ${i} and ${j} cross`);
    }
    gates.forEach((gate, i) => {
      const next = gates[i + 1];
      if (!next || next.direction !== -gate.direction || next.step - gate.step !== 2) return;
      // The first entry face and the second exit face share a lane and meet on the shared wall.
      const a = world[2 * i]; const b = world[2 * (i + 1) + 1];
      const wall = wallX(Math.min(gate.from, gate.to) + 1);
      const ends = (s: Seg) => [[s.x1, s.y1], [s.x2, s.y2]].filter(([x]) => Math.abs(x - wall) < 1e-6).map(([, y]) => y);
      close(ends(a)[0], ends(b)[0]); reversals++;
    });
  }
  assert.ok(reversals > 0, 'the generated runs include one-beat reversals');
});

test('presentation stays bounded through rapid turns and discards old camera impulses', () => {
  const engine = new RhythmEngine(19); engine.start();
  while (engine.score < 150) {
    engine.advance(1 / 60, () => play(engine.gate));
    const pose = sampleMotion(engine, play(engine.gate));
    assert.ok(Math.abs(pose.cameraX) <= 25);
    assert.ok(pose.cameraY >= 0 && pose.cameraY < SPEED * 0.045);
    assert.ok(pose.scaleX > 0.7 && pose.scaleX < 1.4);
    assert.ok(pose.scaleY > 0.65 && pose.scaleY < 1.3);
  }
});

test('buzzing shakes the arrow on 32nd notes within BUZZ_AMPLITUDE, without touching the run', () => {
  const engine = new RhythmEngine(42); engine.start();
  engine.advance(0.5, () => BOTH);
  const before = JSON.stringify(engine);
  const angles = Array.from({ length: 40 }, (_, i) => sampleMotion(engine, BOTH, false, 0, 1, i / (BUZZ_RATE * 8)).angle);
  assert.ok(Math.max(...angles) > BUZZ_AMPLITUDE * 0.9 && Math.min(...angles) < -BUZZ_AMPLITUDE * 0.9);
  for (const angle of angles) assert.ok(Math.abs(angle) <= BUZZ_AMPLITUDE + 1e-9);
  // One full cycle later the shake repeats.
  close(sampleMotion(engine, BOTH, false, 0, 1, 0.3).angle, sampleMotion(engine, BOTH, false, 0, 1, 0.3 + 1 / BUZZ_RATE).angle);
  close(sampleMotion(engine, BOTH, false, 0, 0, 0.3).angle, 0);
  close(sampleMotion(engine, BOTH, true, 0, 1, 0.3).angle, 0);
  assert.ok(BUZZ_RATE > 18 && BUZZ_RATE < 19, '32nd notes at 140 BPM');
  assert.equal(JSON.stringify(engine), before);
});

test('a pane lies flat wall to wall through its turn point; breaking it squishes the arrow without turning it', () => {
  const face = paneFace();
  // In the local frame (lane centre at 0), the pane runs from its lane's left wall to its right wall.
  assert.deepEqual([face.x1, face.x2], [wallX(0), wallX(1)]);
  close(face.y1, 0); close(face.y2, 0);
  const engine = new RhythmEngine(5); engine.start();
  while (engine.gate.kind !== 'pane') engine.advance(engine.gate.exit - engine.time, () => play(engine.gate));
  const pane = engine.gate;
  engine.advance(pane.entry + 0.01 - engine.time, () => BOTH);
  const hit = sampleMotion(engine, RELEASED);
  assert.ok(hit.scaleY < 1 - SQUISH * 0.5 && hit.scaleY > 1 - SQUISH, `break squish ${hit.scaleY}`);
  close(hit.angle, 0);
  assert.equal(engine.phase, 'forward');
});
