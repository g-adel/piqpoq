import { BEAT, BPM, isBuzzing, LANE, SPEED, TRANSFER, type Gate, type GameEvent, type RhythmEngine } from './engine.ts';
import type { Held } from './input.ts';

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => value * value * (3 - 2 * value);
export const heldDirection = (held: Held): number => held.left === held.right ? 0 : held.left ? -1 : 1;
export const IMPACT_DURATION = 0.18;
/** Resting lean while a direction is held. */
export const HOLD_TILT = 30;
/** Lean at entry and at exit: parallel to the deflector faces, so the tip lies along them at contact. */
export const ANTICIPATION_TILT = 45;
/** Peak lean mid-transfer, swinging out from 45° and back so both contacts stay along the faces. */
export const LATERAL_TILT = 65;
/** How far an impact shortens the arrow (0.3 = 30% shorter), and how much wider it gets. */
export const SQUISH = 0.3;
export const SQUISH_WIDEN = 0.22;
/** Buzz (both held): the arrow shakes in angle on 32nd notes, this many degrees each way. */
export const BUZZ_AMPLITUDE = 14;
export const BUZZ_RATE = (BPM / 60) * 8;
/** Distance from the arrow's centre to its tip, for presentation only. */
export const ARROW_TIP = 24;

/**
 * Pure presentation sampling: it never advances or writes to the run.
 * `lean` is a smoothed held direction in [-1, 1] and `buzz` a smoothed buzz amount in
 * [0, 1]; both default to the raw input. `clock` drives the buzz shake (run time by default).
 */
export function sampleMotion(engine: RhythmEngine, held: Held, reduced = false, lean = heldDirection(held), buzz = isBuzzing(held) ? 1 : 0, clock = engine.time) {
  let cameraX = reduced ? 0 : (engine.x - 2 * LANE) * 0.12;
  let cameraY = 0;
  let latest: GameEvent | null = null;
  for (const gate of engine.gates) {
    const entered = gate.id < engine.score || (gate.id === engine.score && engine.phase === 'lateral');
    if (!entered) continue;
    const entryAge = engine.time - gate.entry;
    const exitAge = engine.time - gate.exit;
    // Exact exponential follow for each velocity change, including the rest of
    // a frame after contact. Forward camera momentum continues into the turn.
    const response = (age: number, lag: number) => age < 0 ? 0 : -Math.expm1(-age / lag);
    if (!reduced) {
      cameraX -= gate.direction * SPEED * 0.12 * 0.075 * (response(entryAge, 0.075) - response(exitAge, 0.075));
      cameraY += SPEED * 0.045 * (response(entryAge, 0.045) - response(exitAge, 0.045));
    }
    latest = gate.kind === 'pane'
      ? { type: 'break', time: gate.entry, x: gate.from * LANE, y: gate.y, direction: 0 }
      : exitAge >= 0
      ? { type: 'exit', time: gate.exit, x: gate.to * LANE, y: gate.y, direction: gate.direction }
      : { type: 'entry', time: gate.entry, x: gate.from * LANE, y: gate.y, direction: gate.direction };
  }
  const anticipation = engine.phase === 'forward' && engine.status !== 'ready'
    ? ease(clamp(1 - (engine.gate.entry - engine.time) / 0.18)) : 0;
  const tilt = HOLD_TILT + (ANTICIPATION_TILT - HOLD_TILT) * anticipation;
  // Through the transfer the lean swings from 45° out to LATERAL_TILT and back to 45° by the exit.
  const swing = Math.sin(Math.PI * clamp((engine.time - engine.gate.entry) / TRANSFER));
  let angle = engine.phase === 'lateral'
    ? engine.gate.direction * (ANTICIPATION_TILT + (LATERAL_TILT - ANTICIPATION_TILT) * swing)
    : lean * tilt;
  let scaleX = 1 + anticipation * 0.05;
  let scaleY = 1 - anticipation * 0.06;
  let energy = 0;
  if (latest) {
    const age = engine.time - latest.time;
    energy = clamp(1 - age / IMPACT_DURATION);
    if (!reduced && age < IMPACT_DURATION) {
      const weight = latest.type === 'entry' ? 1 : latest.type === 'break' ? 0.6 : 0.7;
      // A damped spring along the arrow's length: squished at contact, a small
      // overshoot, and settled at exactly IMPACT_DURATION (three quarter periods).
      const spring = Math.exp(-age / 0.07) * Math.cos((2 * Math.PI * age) / (IMPACT_DURATION / 0.75));
      scaleX += weight * SQUISH_WIDEN * spring;
      scaleY -= weight * SQUISH * spring;
      angle += latest.direction * (latest.type === 'entry' ? 9 : -9) * Math.exp(-age / 0.045);
    }
  }
  angle += buzz * BUZZ_AMPLITUDE * Math.sin(2 * Math.PI * BUZZ_RATE * clock);
  // Reduced motion keeps the static hold lean as feedback, without anticipation or impact.
  if (reduced) { angle = engine.phase === 'lateral' ? engine.gate.direction * ANTICIPATION_TILT : heldDirection(held) * HOLD_TILT; scaleX = 1; scaleY = 1; }
  return { cameraX, cameraY, angle, scaleX, scaleY, energy };
}

/** A lane wall's x position in world units; wall `w` sits on the left edge of lane `w` (0-5). */
export const wallX = (wall: number) => (wall - 0.5) * LANE;

/**
 * A deflector face as a full diagonal of its lane, in a local screen frame (origin
 * at the gate's entry turn point, y down). Faces are placed only by the run's
 * turn points, never by the arrow's size: each passes through its turn point,
 * both span the same two rows (gate.y - LANE / 2 to gate.y + LANE / 2), and both
 * end on walls. A one-beat reversal meets exactly on the shared wall.
 */
export function deflectorFace(gate: Gate, exit: boolean) {
  const centre = exit ? gate.direction * LANE : 0;
  const at = (x: number) => ({ x, y: -gate.direction * (x - centre) });
  const a = at(centre - LANE / 2);
  const b = at(centre + LANE / 2);
  return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
}

/** A pane: flat across its lane, wall to wall, through the turn point (local frame as above). */
export function paneFace() {
  return { x1: -LANE / 2, y1: 0, x2: LANE / 2, y2: 0 };
}

/** The gap a turn opens in the wall it crosses, in world units (y up): exactly one lane tall. */
export function wallOpening(gate: Gate) {
  return { wall: Math.min(gate.from, gate.to) + 1, bottom: gate.y - LANE / 2, top: gate.y + LANE / 2 };
}

/** Zoom punch of each contact, as a fraction of the view. */
export const PUNCH = { entry: 0.028, exit: 0.014, break: 0.045, section: 0.07 } as const;
/** Degrees the camera banks into a turn at full intensity. */
export const BANK = 0.8;

/** 1 on the beat (0.55 on beats 2 to 4), falling away before the next one. */
export function beatPulse(time: number): number {
  const beat = Math.max(0, time) / BEAT;
  const index = Math.floor(beat + 1e-6);
  return (index % 4 === 0 ? 1 : 0.55) * Math.exp(-Math.max(0, beat - index) * BEAT / 0.1);
}

/**
 * Camera zoom and bank (degrees, positive to the right), sampled from run time like
 * `sampleMotion`. The view eases out a little before each gate and punches in on
 * contact. `intensity` (0 to 1) deepens both as sections climb.
 */
export function sampleCamera(engine: RhythmEngine, reduced = false, intensity = 0, sinceSection = Infinity) {
  if (reduced) return { zoom: 1, bank: 0 };
  const drive = 0.65 + 0.35 * intensity;
  let zoom = 0.006 * beatPulse(engine.time);
  let bank = 0;
  const punch = (amount: number, age: number, decay: number) => age < 0 ? 0 : amount * Math.exp(-age / decay);
  const response = (age: number) => age < 0 ? 0 : -Math.expm1(-age / 0.07);
  for (const gate of engine.gates) {
    const entered = gate.id < engine.score || (gate.id === engine.score && engine.phase === 'lateral');
    if (!entered) continue;
    const entryAge = engine.time - gate.entry;
    const exitAge = engine.time - gate.exit;
    if (gate.kind === 'pane') { zoom += punch(PUNCH.break, entryAge, 0.11); continue; }
    zoom += punch(PUNCH.entry, entryAge, 0.08) + punch(PUNCH.exit, exitAge, 0.07);
    bank += gate.direction * BANK * (response(entryAge) - response(exitAge));
  }
  if (engine.phase === 'forward' && engine.status !== 'ready') zoom -= 0.012 * ease(clamp(1 - (engine.gate.entry - engine.time) / 0.22));
  if (sinceSection >= 0) zoom += PUNCH.section * Math.exp(-sinceSection / 0.22);
  return { zoom: 1 + zoom * drive, bank: bank * drive };
}

/** From a lane's centre line to each of its rails. Every lane has its own pair, with a dark gutter between neighbours. */
export const RAIL = 44;
/**
 * A lane's half width on a side that a turn opens, `off` from the turn's centre line. Openings
 * are cut along the deflectors' own diagonals, which cross the gutter: at one end the lane's
 * rail stops short of the cut (`far` false), at the other it is reached by it (`far` true).
 */
export function laneHalf(off: number, far: boolean): number {
  return off <= RAIL ? LANE / 2 : far ? Math.max(RAIL, LANE - off) : RAIL;
}
export type Strike = Readonly<{ x: number; y: number; weight: number; age: number }>;
/** How much of a strike in one lane reaches another, by how many lanes apart they are. */
export const reachAcross = (lanes: number): number => 0.3 ** Math.abs(lanes);
/** Furthest a rail can be plucked sideways, in world units. */
export const PLUCK = 6.5;
/** A strike plucks its lane's rails outwards: a short wave runs both ways along them. -1 to 1 before PLUCK is applied. */
export function railPluck(y: number, { y: from, weight, age }: Strike): number {
  if (age < 0 || age > 0.7) return 0;
  const front = Math.abs(Math.abs(y - from) - 900 * age) / 75;
  return Math.max(-1, Math.min(1, weight * Math.exp(-age / 0.17 - front * front) * Math.cos(2 * Math.PI * 9 * age)));
}
/** Light a strike sends along the rails, 0 to 1: a bright front running both ways, fading as it goes. */
export function railGlow(y: number, { y: from, weight, age }: Strike): number {
  if (age < 0 || age > 0.7) return 0;
  const front = Math.abs(Math.abs(y - from) - 900 * age) / 85;
  return Math.min(1, weight * Math.exp(-age / 0.2 - front * front));
}
/** The standing wave every rail carries, like a string left ringing. -1 to 1. */
export const hum = (y: number, clock: number): number => Math.sin(y / 23) * Math.cos(2 * Math.PI * 13 * clock);

/**
 * A string struck at its middle, `along` it from 0 to 1: a taut bend at contact, then
 * the string's own harmonics ringing down. 1 at the middle at contact, 0 at both ends always.
 */
export function stringBend(along: number, age: number): number {
  if (age < 0 || age > 0.9) return 0;
  const harmonic = (n: number, size: number) => size * Math.sin(n * Math.PI * along) * Math.cos(2 * Math.PI * 10.5 * n * age) * Math.exp(-age * n / 0.2);
  return (harmonic(1, 0.81) - harmonic(3, 0.09) + harmonic(5, 0.032)) / 0.932;
}
