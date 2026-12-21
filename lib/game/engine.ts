import type { Held } from './input.ts';
import { RhythmPattern, STEPS_PER_BEAT } from './rhythm.ts';

export const BPM = 140;
export const BEAT = 60 / BPM;
export const STEP = BEAT / STEPS_PER_BEAT;
export const LANE = 100;
/** Lateral travel takes exactly one step (half a beat), so exits land on the grid too. */
export const TRANSFER = STEP;
export const SPEED = LANE / TRANSFER;
export const LEAD_IN = 4 * BEAT;
export const MAX_FRAME_GAP = 0.25;
export type Direction = -1 | 1;
/** Deflectors are slanted and turn you one lane over; panes are flat and break when you buzz (hold both). */
export type GateKind = 'deflector' | 'pane';
export type GameStatus = 'ready' | 'running' | 'paused' | 'gameover';
/**
 * `step` is the entry's eighth-note grid position, counted from the first bar after the lead-in.
 * A pane has direction 0, stays in its lane (to === from), and exits the instant it is entered.
 */
export type Gate = Readonly<{ id: number; step: number; kind: GateKind; from: number; to: number; direction: Direction | 0; y: number; entry: number; exit: number }>;
export type GameEvent = Readonly<{ type: 'entry' | 'exit' | 'break' | 'failure'; time: number; x: number; y: number; direction: Direction | 0 }>;
/** Holding both directions at once. */
export const isBuzzing = (held: Held): boolean => held.left && held.right;

function randomSource(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let n = Math.imul(value ^ (value >>> 15), value | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

/** Owns all motion. Its only input dependency is a read callback at a collision time. */
export class RhythmEngine {
  status: GameStatus = 'ready';
  phase: 'forward' | 'lateral' = 'forward';
  time = 0;
  x = 2 * LANE;
  y = 0;
  lane = 2;
  score = 0;
  gates: Gate[] = [];
  failure: 'missing' | 'wrong' | 'both' | null = null;
  private random: () => number;
  private rhythm: RhythmPattern;

  constructor(seed = 1) {
    this.random = randomSource(seed);
    this.rhythm = new RhythmPattern(this.random);
    this.fillGates();
  }

  get gate(): Gate { return this.gates.find(gate => gate.id === this.score)!; }
  get velocity(): Readonly<{ x: number; y: number }> {
    return this.phase === 'forward' ? { x: 0, y: SPEED } : { x: this.gate.direction * SPEED, y: 0 };
  }

  private fillGates(): void {
    while (!this.gates.length || this.gates[this.gates.length - 1].id < this.score + 12) {
      const previous = this.gates.at(-1);
      const id = previous ? previous.id + 1 : 0;
      const from = previous ? previous.to : 2;
      const { step, voice } = this.rhythm.next();
      const kind: GateKind = voice === 'snare' ? 'pane' : 'deflector';
      const direction: Direction | 0 = kind === 'pane' ? 0 : from === 0 ? 1 : from === 4 ? -1 : this.random() < 0.5 ? -1 : 1;
      const entry = LEAD_IN + step * STEP;
      // Forward travel only happens between one gate's exit and the next entry.
      const y = previous ? previous.y + SPEED * (entry - previous.exit) : SPEED * LEAD_IN;
      const exit = kind === 'pane' ? entry : entry + TRANSFER;
      this.gates.push(Object.freeze({ id, step, kind, from, to: from + direction, direction, y, entry, exit }));
    }
  }

  private clearGate(): void {
    this.score++;
    this.gates = this.gates.filter(item => item.id >= this.score - 3);
    this.fillGates();
  }

  start(): void { if (this.status === 'ready') this.status = 'running'; }
  pause(): void { if (this.status === 'running') this.status = 'paused'; }
  resume(): void { if (this.status === 'paused') this.status = 'running'; }

  advance(seconds: number, readHeld: (time: number) => Held): GameEvent[] {
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Elapsed time must be finite and nonnegative.');
    if (this.status !== 'running') return [];
    const target = this.time + seconds;
    const events: GameEvent[] = [];
    while (this.status === 'running') {
      const gate = this.gate;
      const collision = this.phase === 'forward' ? gate.entry : gate.exit;
      const end = Math.min(target, collision);
      const duration = Math.max(0, end - this.time);
      const velocity = this.velocity;
      this.x += velocity.x * duration;
      this.y += velocity.y * duration;
      this.time = end;
      if (target < collision - 1e-9) break;
      this.time = collision;
      this.y = gate.y;
      if (this.phase === 'forward') {
        this.x = gate.from * LANE;
        const held = readHeld(collision);
        const buzzing = isBuzzing(held);
        const correct = gate.kind === 'pane' ? buzzing
          : gate.direction === -1 ? held.left && !held.right : held.right && !held.left;
        if (!correct) {
          this.failure = buzzing ? 'both' : !held.left && !held.right ? 'missing' : 'wrong';
          this.status = 'gameover';
          events.push({ type: 'failure', time: collision, x: this.x, y: this.y, direction: gate.direction });
          break;
        }
        if (gate.kind === 'pane') {
          // Buzzing breaks straight through: no turn, the run carries on forward.
          events.push({ type: 'break', time: collision, x: this.x, y: this.y, direction: 0 });
          this.clearGate();
        } else {
          this.phase = 'lateral';
          events.push({ type: 'entry', time: collision, x: this.x, y: this.y, direction: gate.direction });
        }
      } else {
        this.x = gate.to * LANE;
        this.lane = gate.to;
        this.phase = 'forward';
        events.push({ type: 'exit', time: collision, x: this.x, y: this.y, direction: gate.direction });
        this.clearGate();
      }
      if (this.time >= target - 1e-9) break;
    }
    return events;
  }
}
