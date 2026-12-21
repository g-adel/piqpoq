import test from 'node:test';
import assert from 'node:assert/strict';
import { RhythmEngine, SPEED, TRANSFER, BEAT, STEP, LEAD_IN, type Gate } from '../lib/game/engine.ts';
import { BACKBEAT, FILLS, GROOVES, MIN_STEPS, RhythmPattern, STEPS_PER_BAR, STEPS_PER_PHRASE, tierFor, PHRASES_PER_TIER } from '../lib/game/rhythm.ts';
import { HeldInput, RELEASED } from '../lib/game/input.ts';
import { gameTools } from '../lib/game/webmcp.ts';

const hold = (direction: number) => ({ left: direction === -1, right: direction === 1 });
const BOTH = { left: true, right: true };
/** The correct input for a gate: one direction for a deflector, both (buzz) for a pane. */
const play = (gate: Gate) => gate.kind === 'pane' ? BOTH : hold(gate.direction);
/** A running engine stopped just before its first pane, played correctly up to it. */
function beforePane(seed: number) {
  const engine = new RhythmEngine(seed); engine.start();
  while (engine.gate.kind !== 'pane') engine.advance(engine.gate.exit - engine.time, () => play(engine.gate));
  return engine;
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);

test('input changes cannot move the player or retime collisions', () => {
  const engine = new RhythmEngine(42);
  const input = new HeldInput();
  engine.start();
  const original = { x: engine.x, y: engine.y, time: engine.time, gate: engine.gate };
  input.set('keyboard', hold(1), 20);
  input.set('keyboard', hold(-1), 25);
  input.mouse(3, 30);
  assert.deepEqual({ x: engine.x, y: engine.y, time: engine.time, gate: engine.gate }, original);
  engine.advance(1, () => input.snapshot);
  close(engine.x, original.x); close(engine.y, SPEED); close(engine.time, 1);
});

test('left and right reflect at constant speed with an automatic second reflection', () => {
  const directions = new Set<number>();
  for (let seed = 0; seed < 8; seed++) {
    const engine = new RhythmEngine(seed); engine.start();
    const gate = engine.gate; directions.add(gate.direction);
    assert.equal(engine.advance(gate.entry, () => hold(gate.direction))[0].type, 'entry');
    assert.deepEqual(engine.velocity, { x: gate.direction * SPEED, y: 0 });
    engine.advance(TRANSFER / 2, () => RELEASED);
    close(engine.x, (gate.from + gate.direction * 0.5) * 100); close(engine.y, gate.y);
    const exit = engine.advance(TRANSFER / 2 + 0.1, () => ({ left: true, right: true }));
    assert.equal(exit[0].type, 'exit'); assert.equal(engine.score, 1);
    close(engine.x, gate.to * 100); close(engine.y, gate.y + SPEED * 0.1);
    assert.deepEqual(engine.velocity, { x: 0, y: SPEED });
  }
  assert.deepEqual([...directions].sort(), [-1, 1]);
});

test('at a deflector, missing, wrong, or both held (buzzing) fail exactly at entry, with no score', () => {
  for (const failure of ['missing', 'wrong', 'both']) {
    const engine = new RhythmEngine(42); engine.start();
    const gate = engine.gate;
    const held = failure === 'missing' ? RELEASED : failure === 'wrong' ? hold(-gate.direction) : { left: true, right: true };
    const events = engine.advance(10, () => held);
    assert.equal(engine.status, 'gameover'); assert.equal(engine.failure, failure);
    assert.equal(engine.time, gate.entry); assert.equal(engine.x, gate.from * 100);
    assert.equal(engine.y, gate.y); assert.equal(engine.score, 0);
    assert.deepEqual(events.map(event => event.type), ['failure']);
  }
});

test('early and just-before-collision holds have identical trajectories; late input cannot rescue a collision', () => {
  const run = (at: number) => {
    const engine = new RhythmEngine(42); const input = new HeldInput(); engine.start();
    input.set('key', hold(engine.gate.direction), at);
    engine.advance(LEAD_IN + 0.1, seconds => input.at(seconds * 1000));
    return { status: engine.status, x: engine.x, y: engine.y, time: engine.time };
  };
  assert.deepEqual(run(1), run(LEAD_IN * 1000 - 1));
  assert.equal(run(LEAD_IN * 1000 + 1).status, 'gameover');
});

test('switching and overlap during a transfer prepare the following turn without affecting motion', () => {
  const engine = new RhythmEngine(7); const input = new HeldInput(); engine.start();
  const first = engine.gate; const second = engine.gates[1];
  input.set('key', hold(first.direction), 0);
  input.set('key', { left: true, right: true }, first.entry * 1000 + 10);
  input.set('key', hold(second.direction), first.entry * 1000 + 100);
  engine.advance(second.exit, time => input.at(time * 1000));
  assert.equal(engine.score, 2); assert.equal(engine.status, 'running');
});

test('repeated turns accept a continued hold without new key events', () => {
  let tested = false;
  for (let seed = 0; seed < 30 && !tested; seed++) {
    const engine = new RhythmEngine(seed);
    if (engine.gates[0].direction !== engine.gates[1].direction) continue;
    engine.start(); const held = hold(engine.gate.direction);
    engine.advance(engine.gates[1].exit, () => held);
    assert.equal(engine.score, 2); tested = true;
  }
  assert.ok(tested);
});

test('touch drag, opposite touches, cancellation, mouse chording and source aggregation', () => {
  const input = new HeldInput();
  input.touch(1, 30, 100, 1); assert.deepEqual(input.snapshot, hold(-1));
  input.touch(1, 180, 100, 2); assert.deepEqual(input.snapshot, hold(1));
  input.touch(2, 30, 100, 3); assert.deepEqual(input.snapshot, { left: true, right: true });
  input.releaseTouch(1, 4); assert.deepEqual(input.snapshot, hold(-1));
  input.releaseTouch(2, 5); assert.deepEqual(input.snapshot, RELEASED);
  input.mouse(1, 6); assert.deepEqual(input.snapshot, hold(-1));
  input.mouse(3, 7); assert.deepEqual(input.snapshot, { left: true, right: true });
  input.mouse(2, 8); assert.deepEqual(input.snapshot, hold(1));
  input.set('ArrowLeft', hold(-1), 9); assert.deepEqual(input.snapshot, { left: true, right: true });
  input.mouse(0, 10); assert.deepEqual(input.snapshot, hold(-1));
  input.clear(11); assert.deepEqual(input.snapshot, RELEASED);
});

test('pausing freezes a partial transfer; resuming finishes it without checking input again', () => {
  const engine = new RhythmEngine(42); engine.start();
  engine.advance(LEAD_IN + 0.1, () => hold(engine.gate.direction)); engine.pause();
  const state = { time: engine.time, x: engine.x, y: engine.y, score: engine.score };
  engine.advance(60, () => RELEASED);
  assert.deepEqual({ time: engine.time, x: engine.x, y: engine.y, score: engine.score }, state);
  engine.resume(); engine.advance(TRANSFER, () => RELEASED);
  assert.equal(engine.score, 1); assert.equal(engine.phase, 'forward');
  const fresh = new RhythmEngine(99);
  assert.equal(fresh.time, 0); assert.equal(fresh.score, 0); assert.equal(fresh.lane, 2); assert.equal(fresh.failure, null);
});

test('frame rates and large frames crossing both faces yield the same run', () => {
  const run = (step: number) => {
    const engine = new RhythmEngine(42); engine.start();
    const events: unknown[] = [];
    while (engine.time < 120 - 1e-9) events.push(...engine.advance(Math.min(step, 120 - engine.time), () => play(engine.gate)));
    return { x: engine.x, y: engine.y, score: engine.score, time: engine.time, events };
  };
  const reference = run(120);
  for (const step of [1 / 30, 1 / 60, 1 / 144, 0.6]) {
    const actual = run(step);
    close(actual.x, reference.x); close(actual.y, reference.y); close(actual.time, reference.time);
    assert.equal(actual.score, reference.score); assert.deepEqual(actual.events, reference.events);
  }
});

test('seeded generation stays in five lanes, on the beat, and bounded for long runs', () => {
  const engine = new RhythmEngine(19); const same = new RhythmEngine(19);
  assert.deepEqual(engine.gates, same.gates); engine.start();
  for (let turn = 0; turn < 500; turn++) {
    const gate = engine.gate; const next = engine.gates.find(item => item.id === gate.id + 1)!;
    assert.ok(gate.from >= 0 && gate.from < 5 && gate.to >= 0 && gate.to < 5);
    if (gate.kind === 'pane') {
      assert.equal(gate.to, gate.from); assert.equal(gate.direction, 0); assert.equal(gate.exit, gate.entry);
    } else {
      assert.equal(Math.abs(gate.from - gate.to), 1);
      if (gate.from === 0) assert.equal(gate.direction, 1);
      if (gate.from === 4) assert.equal(gate.direction, -1);
    }
    // Every gate sits on a row of the lane grid.
    close(gate.y / 100, Math.round(gate.y / 100));
    assert.ok(Number.isInteger(gate.step)); close(gate.entry, LEAD_IN + gate.step * STEP);
    // At least a beat apart; never more than a bar and a half of silence.
    assert.ok(next.step - gate.step >= MIN_STEPS && next.step - gate.step <= STEPS_PER_BAR * 1.5);
    assert.ok(next.entry - gate.entry >= BEAT - 1e-9);
    assert.ok(next.entry > gate.exit); assert.ok(next.y > gate.y);
    engine.advance(gate.exit - engine.time, () => play(gate));
    assert.equal(engine.score, turn + 1); assert.ok(engine.gates.length <= 16);
  }
});

test('gate rhythm stays on the eighth-note grid but is not evenly spaced', () => {
  for (let seed = 0; seed < 20; seed++) {
    const engine = new RhythmEngine(seed);
    const steps = engine.gates.map(gate => gate.step);
    assert.equal(steps[0], 0, 'first gate lands on the downbeat after the lead-in');
    const gaps = new Set(steps.slice(1).map((step, i) => step - steps[i]));
    assert.ok(gaps.size > 1, `seed ${seed} produced evenly spaced gates`);
    // The lateral exit is one step, so it lands on the grid as well; a pane exits as it is entered.
    for (const gate of engine.gates) close((gate.exit - LEAD_IN) / STEP, gate.step + (gate.kind === 'pane' ? 0 : 1));
  }
});

test('phrases count in fours: tier-0 opening, tiers open over time, then cap', () => {
  const tier0 = new Set([...GROOVES[0].flatMap(groove => groove.bars.flat()), ...FILLS[0].flat()]);
  for (let seed = 0; seed < 20; seed++) {
    let value = seed;
    const random = () => (value = (value * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pattern = new RhythmPattern(random);
    let hit = pattern.next(); let previous = -Infinity; let snares = 0;
    while (hit.step < 40 * STEPS_PER_PHRASE) {
      const { step, voice } = hit;
      if (step < STEPS_PER_PHRASE) assert.ok(tier0.has(step % STEPS_PER_BAR), `step ${step} is outside the opening grooves`);
      assert.ok(step - previous >= MIN_STEPS);
      if (voice === 'snare') {
        snares++;
        assert.ok(BACKBEAT.includes(step % STEPS_PER_BAR), `snare at step ${step} is off the backbeat`);
        assert.ok(step >= PHRASES_PER_TIER * STEPS_PER_PHRASE, 'the opening tier is all kick');
      }
      previous = step; hit = pattern.next();
    }
    assert.ok(snares > 10, `seed ${seed} voiced only ${snares} snares`);
  }
  assert.equal(tierFor(0), 0); assert.equal(tierFor(1), 0); assert.equal(tierFor(2), 1);
  assert.equal(tierFor(1000), GROOVES.length - 1);
  for (const grooves of GROOVES) for (const { bars } of grooves) for (const bar of bars) {
    for (const position of bar) assert.ok(position >= 0 && position < STEPS_PER_BAR);
    for (let i = 1; i < bar.length; i++) assert.ok(bar[i] - bar[i - 1] >= MIN_STEPS);
  }
});

test('buzzing (both held) breaks a pane straight through, with no turn', () => {
  for (let seed = 0; seed < 10; seed++) {
    const engine = beforePane(seed);
    const pane = engine.gate; const lane = engine.lane; const score = engine.score;
    const events = engine.advance(pane.entry - engine.time + 0.05, () => BOTH);
    assert.deepEqual(events.map(event => event.type), ['break']);
    assert.equal(events[0].time, pane.entry); assert.equal(events[0].y, pane.y);
    assert.equal(engine.status, 'running'); assert.equal(engine.phase, 'forward');
    assert.equal(engine.score, score + 1); assert.equal(engine.lane, lane);
    close(engine.x, lane * 100); close(engine.y, pane.y + SPEED * 0.05);
  }
});

test('one direction or nothing held crashes into a pane at entry', () => {
  for (const [failure, held] of [['missing', RELEASED], ['wrong', hold(-1)], ['wrong', hold(1)]] as const) {
    const engine = beforePane(3);
    const pane = engine.gate; const score = engine.score;
    const events = engine.advance(10, () => held);
    assert.equal(engine.status, 'gameover'); assert.equal(engine.failure, failure);
    assert.equal(engine.time, pane.entry); assert.equal(engine.y, pane.y); assert.equal(engine.score, score);
    assert.deepEqual(events.map(event => event.type), ['failure']); assert.equal(events[0].direction, 0);
  }
});

test('invalid elapsed times fail intentionally without changing state', () => {
  const engine = new RhythmEngine(); engine.start();
  for (const elapsed of [-1, Infinity, NaN]) assert.throws(() => engine.advance(elapsed, () => RELEASED));
  assert.equal(engine.time, 0);
});

test('WebMCP tool contracts share actions and reject malformed holds before mutation', async () => {
  const input = new HeldInput(); let engine = new RhythmEngine(42);
  const read = () => ({ status: engine.status, held: input.snapshot });
  const tools = gameTools({ read, async start() { if (engine.status === 'running') throw new Error('Already running'); engine = new RhythmEngine(42); engine.start(); return read(); }, hold(value) { input.set('agent', value, 10); return read(); } });
  assert.deepEqual(tools.map(tool => tool.name), ['get_game_state', 'start_run', 'set_held_directions']);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  assert.equal((await tools[1].execute({}) as { status: string }).status, 'running');
  await assert.rejects(async () => tools[1].execute({}));
  tools[2].execute({ left: true, right: false }); assert.deepEqual(input.snapshot, hold(-1));
  for (const invalid of [null, {}, { left: 'yes', right: false }, { left: true, right: false, extra: true }]) assert.throws(() => tools[2].execute(invalid));
  assert.deepEqual(input.snapshot, hold(-1));
  assert.deepEqual(tools[0].execute({}), read());
  tools[2].execute({ left: false, right: false }); assert.deepEqual(input.snapshot, RELEASED);
});
