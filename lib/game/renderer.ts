import { BEAT, isBuzzing, LANE, SPEED, type GameEvent, type Gate, type RhythmEngine } from './engine.ts';
import type { Held } from './input.ts';
import { ARROW_TIP, beatPulse, BUZZ_AMPLITUDE, BUZZ_RATE, deflectorFace, heldDirection, hum, laneHalf, paneFace, PLUCK, RAIL, railGlow, railPluck, reachAcross, sampleCamera, sampleMotion, stringBend, wallOpening, type Strike } from './motion.ts';
import { BLACK, inset, Stage, type Distortion, type Matrix, type Point, type RGB } from './stage.ts';
import { add, ARGON, blend, EXPOSURE, GLASS, incandescent, intensityAt, KRYPTON, NEON, powerAt, scale, sectionAt, sectionStart, SURFACE, warmed, type Gas, type Power } from './theme.ts';

/** Debris in world space, burning out as it goes: a spark streaks along its motion, a shard or a piece of wreck tumbles. */
type Spark = { x: number; y: number; vx: number; vy: number; angle: number; spin: number; born: number; life: number; drag: number; gas: Gas; power: number; width: number; length: number; shape: readonly Point[] | null;
  /** Starting temperature. Above 0 it glows by heat alone and cools as it goes; at 0 it burns in its gas's colour. */
  hot: number; lift: number };
type Impact = { x: number; y: number; time: number; weight: number; push: number; gas: Gas };
type LiveStrike = Strike & { lane: number; push: number; gas: Gas };
/** The part of a lane the path runs through between two gates, and how strongly it is powered. */
type Stretch = { lane: number; start: number; end: number; gas: Gas; heat: number };
/** Where the arrow was, for the marks it leaves. */
type Pose = { time: number; x: number; y: number; lean: number; angle: number; buzz: number; scaleX: number; scaleY: number; heat: number };
/** Warmth left on a rail by leaning at it. */
type Scuff = { lane: number; side: number; y: number; heat: number; time: number };

/** The arrow, tip up, in its own frame (y down). */
const ARROW: readonly Point[] = [[0, -ARROW_TIP], [17, 18], [0, 10.5], [-17, 18]];
const ARROW_SHADED: readonly Point[] = [[0, -ARROW_TIP], [17, 18], [0, 10.5]];
/** What the arrow breaks into: offsets from its centre, then the piece itself. */
const WRECK: readonly { at: Point; shape: readonly Point[] }[] = [
  { at: [0, -14], shape: [[0, -13], [6, 7], [-7, 8]] },
  { at: [-6, 0], shape: [[3, -13], [7, 10], [-7, 8]] },
  { at: [6, 0], shape: [[-3, -13], [7, 8], [-7, 10]] },
  { at: [-10, 11], shape: [[3, -11], [10, 3], [-8, 10]] },
  { at: [10, 11], shape: [[-3, -11], [8, 10], [-10, 3]] },
];
/** Light on a lane's floor from one rail to the other: bright at the rails, dark down the middle. */
const FLOOR: readonly (readonly [number, number])[] = [[-RAIL, 1], [-32, 0.4], [-14, 0.08], [14, 0.08], [32, 0.4], [RAIL, 1]];
/** Echo strings behind a deflector's struck one, and how far apart they are, as a fraction of the way to the corner. */
const ECHOES = 5;
const ECHO_GAP = 0.165;
/** How far a struck string is pushed in, in world units. */
const BEND = 12;
const PANE_HALF = 7.5;
/** The run's geometry puts a string's ends on the walls between lanes. They are drawn to the lane's own rail, or on across the gutter to the next lane's. */
const INSIDE = RAIL / (LANE / 2);
const ACROSS = (LANE - RAIL) / (LANE / 2);
/** Seconds of path the marks behind the arrow cover. */
const TRAIL = 0.3;
const WING_TRAIL = 0.46;
/** Spacing of the heights at which each lane's light is worked out. */
const LIGHT_STEP = 12;
/** Sparks per second while one direction is held, and while buzzing. */
const LEAN_SPARKS = 30;
/** Seconds for the arrow, a struck string and a scuffed rail to lose most of their heat. */
const ARROW_COOLS = 0.8;
const STRING_COOLS = 0.55;
const RAIL_COOLS = 0.55;
const BUZZ_SPARKS = 60;
/** How long a crash is left on screen before the message opens over it. */
export const CRASH_HOLD = 0.42;

/** The name as centre lines, in the wordmark's own 402 by 80 box. `tail` strokes are neon. */
const arc = (x: number, y: number, r: number, from: number, to: number, steps: number): Point[] => Array.from({ length: steps + 1 }, (_, i) => { const a = from + (to - from) * i / steps; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
const letterP = (x: number): Point[] => [[x + 7.5, 72], [x + 7.5, 7.5], [x + 27, 7.5], ...arc(x + 27, 23.5, 16, -Math.PI / 2, Math.PI / 2, 14).slice(1, -1), [x + 27, 39.5], [x + 7.5, 39.5]];
const ring = (x: number, gap = false): Point[] => gap ? arc(x + 36, 36, 28.5, Math.PI * 0.36, Math.PI * 2.14, 40) : arc(x + 36, 36, 28.5, 0, Math.PI * 2, 44);
const WORDMARK: readonly { points: readonly Point[]; tail?: boolean }[] = [
  { points: letterP(0) }, { points: [[69.5, 0], [69.5, 72]] }, { points: ring(89, true) }, { points: [[132, 43], [164, 75]], tail: true },
  { points: letterP(177) }, { points: ring(239) }, { points: ring(323, true) }, { points: [[366, 43], [398, 75]], tail: true },
];

const TAU = Math.PI * 2;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const easeOut = (value: number) => 1 - (1 - clamp(value)) ** 3;
/** Eases to 1 with a small overshoot. */
const settle = (value: number) => { const t = clamp(value) - 1; return 1 + 2.7 * t ** 3 + 1.7 * t ** 2; };
const spread = (amount: number) => (Math.random() - 0.5) * 2 * amount;
const between = (from: Point, to: Point, t: number): Point => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
/** Repeatable noise, -1 to 1, so flickering shapes hold still when time does. */
const noise = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
/** A tube catching as it is switched on: two short blinks, then steady. `t` in seconds. */
const ignite = (t: number) => t < 0 ? 0 : t < 0.05 ? 0.7 : t < 0.11 ? 0.06 : t < 0.15 ? 0.9 : t < 0.24 ? 0.25 : Math.min(1, 0.7 + (t - 0.24) * 2);

export class GameRenderer {
  private root: HTMLElement;
  private stage: Stage;
  private overlay: HTMLElement;
  private leftHint: HTMLElement;
  private rightHint: HTMLElement;
  private resizeObserver: ResizeObserver;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private stale = true;
  private density = 1;
  private width = 600;
  private height = 900;
  private scale = 1;

  /** Gates stay drawn until they scroll off, even after the engine drops them. */
  private known = new Map<number, Gate>();
  /** How strongly the lane leading up to each gate is powered, eased as the path moves on. */
  private heat = new Map<number, number>();
  private stretches: Stretch[] = [];
  private strikes: LiveStrike[] = [];
  private railLights: RGB[][] = [];
  private floorLights: RGB[][] = [];
  private lightTop = 0;
  private corners: { x: number; y: number; time: number }[] = [];
  private poses: Pose[] = [];
  private scuffs: Scuff[] = [];
  /** The arrow's temperature, 0 to 1: raised by every contact, so it runs hotter as gates come faster. */
  private heatOfArrow = 0;
  /** 1 while the track is alive; dies away after a crash, and everything comes to rest with it. */
  private alive = 1;
  private impacts: Impact[] = [];
  private sparks: Spark[] = [];
  private sparkDebt = 0;
  private emberDebt = 0;
  /** Advances with wall-clock frames except while paused, so debris freezes with the run. */
  private sparkClock = 0;
  private lastDraw = performance.now();
  private startedAt = performance.now();
  private crashedAt: number | null = null;
  /** Run time at which the current gate became the next one. */
  private armedAt = -1;
  private lean = 0;
  private leanSpeed = 0;
  private buzz = 0;
  private intro = 0;

  /** The band of empty track behind the message: 0 shut, 1 open. */
  private cover = 0;
  private coverTarget = 0;
  private coverFrom = 0;
  private coverBox = { top: 0, height: 0 };
  /** Where the title sits on screen, while it is the wordmark. */
  private sign: { x: number; y: number; scale: number } | null = null;

  private power: Power = powerAt(0);
  private intensity = 0;
  private pulse = 0;
  /** Drives everything that vibrates: run time during a run, so it freezes on pause. */
  private clock = 0;
  /** Run time, carried on past a crash, so what was struck before it still rings down and cools. */
  private elapsed = 0;
  private calm = false;
  /** Everything but the arrow and its debris is on this circuit, which a crash trips. */
  private mains = 1;
  private cameraX = 0;
  private cameraY = 0;
  /** Where the arrow is drawn: its run position, except on the title and while a new run pulls back. */
  private arrowX = 0;
  private arrowY = 0;
  private arrowLane: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.stage = new Stage(root.querySelector('.track')!);
    this.overlay = root.querySelector('[data-overlay]')!;
    this.leftHint = root.querySelector('[data-left]')!;
    this.rightHint = root.querySelector('[data-right]')!;
    // The page's own wordmark stays for layout and screen readers; the stage draws the lit one over it.
    root.dataset.lit = String(this.stage.supported);
    this.resizeObserver = new ResizeObserver(() => { this.stale = true; });
    this.resizeObserver.observe(root);
  }

  get supported(): boolean { return this.stage.supported; }

  /** Resizing clears the canvas, so it only happens at the start of a draw. */
  private resize(): void {
    this.stale = false;
    const bounds = this.root.getBoundingClientRect();
    this.width = bounds.width; this.height = bounds.height;
    this.density = window.devicePixelRatio || 1;
    this.scale = Math.min(this.width / 600, this.height / 850, 1);
    this.stage.resize(this.width, this.height, Math.min(this.density, 2.5), this.scale);
    this.root.style.setProperty('--lane', `${LANE * this.scale}px`);
    this.measure();
  }

  private measure(): void {
    const origin = this.root.getBoundingClientRect();
    const box = this.overlay.getBoundingClientRect();
    if (box.height) this.coverBox = { top: box.top - origin.top, height: box.height };
    const mark = this.overlay.querySelector('.wordmark')?.getBoundingClientRect();
    this.sign = mark?.width ? { x: mark.left - origin.left, y: mark.top - origin.top, scale: mark.width / 402 } : null;
  }

  /** Opens or shuts the empty band behind the message. */
  setCover(open: boolean, delay = 0): void {
    this.coverTarget = open ? 1 : 0;
    this.coverFrom = performance.now() + (this.reducedMotion.matches ? 0 : delay * 1000);
    if (open) this.measure();
  }

  reset(): void {
    this.known.clear(); this.heat.clear(); this.corners = []; this.poses = []; this.impacts = []; this.sparks = []; this.scuffs = []; this.heatOfArrow = 0;
    this.sparkDebt = 0; this.crashedAt = null; this.armedAt = -1; this.sign = null;
    // The track pulls back from the title or the wreck to the start line.
    this.intro = 1;
  }

  events(events: GameEvent[]): void {
    const reduced = this.reducedMotion.matches;
    for (const event of events) {
      const [weight, push, gas] = event.type === 'failure' ? [1.3, 24, NEON] as const : event.type === 'exit' ? [0.65, 6, KRYPTON] as const : event.type === 'break' ? [1, 15, ARGON] as const : [1, 11, NEON] as const;
      this.impacts.push({ x: event.x, y: event.y, time: event.time, weight, push, gas });
      if (event.type === 'failure') { this.crashedAt = performance.now(); if (!reduced) this.wreck(event); continue; }
      this.corners.push({ x: event.x, y: event.y, time: event.time });
      if (event.type !== 'entry') this.armedAt = event.time;
      this.heatOfArrow = Math.min(1, this.heatOfArrow + (event.type === 'entry' ? 0.36 : event.type === 'break' ? 0.28 : 0.22));
      if (reduced) continue;
      if (event.type === 'break') this.shatter(event);
      else if (event.type === 'entry') this.deflect(event);
      else this.release(event);
    }
  }

  private spark(spark: Partial<Spark> & Pick<Spark, 'x' | 'y' | 'vx' | 'vy' | 'life' | 'gas' | 'power'>): void {
    this.sparks.push({ angle: Math.random() * TAU, spin: spread(9), drag: 0.2, width: 1.5, length: 0.022, shape: null, hot: 0, lift: 0, ...spark, born: this.sparkClock });
  }

  /** Into a turn: sparks thrown off the string, and a few fast streaks that race the arrow through the opening. */
  private deflect(event: GameEvent): void {
    const d = event.direction;
    for (let i = 0; i < 12; i++) {
      const speed = 160 + Math.random() * 620;
      this.spark({ x: event.x + spread(20), y: event.y + spread(20) * d, vx: d * speed, vy: -speed * (Math.random() * 0.75 - 0.12), life: 0.24 + Math.random() * 0.34, gas: NEON, power: 1.1, hot: 1 });
    }
    this.embers(event.x, event.y, 6, d * 170);
    for (let i = 0; i < 5; i++) this.spark({ x: event.x - d * Math.random() * 26, y: event.y + (i - 2) * 13 + spread(4), vx: d * (760 + Math.random() * 520), vy: 0, life: 0.12 + Math.random() * 0.08, drag: 0.5, gas: KRYPTON, power: 0.7, width: 1, length: 0.034 });
  }

  /** Slow, bright specks knocked loose by a contact, which hang in the air and cool. */
  private embers(x: number, y: number, count: number, drift: number, life = 1): void {
    for (let i = 0; i < count; i++) this.spark({ x: x + spread(14), y: y + spread(14), vx: drift * Math.random() + spread(90), vy: 60 + Math.random() * 260, life: life * (0.6 + Math.random() * 0.9), drag: 0.42, gas: NEON, power: 0.9, width: 1.8, length: 0.012, hot: 0.75 + Math.random() * 0.25, lift: 26 });
  }

  /** Out of a turn: grinding sparks off the cold string, and a small kick of light forward along both rails of the new lane. */
  private release(event: GameEvent): void {
    for (let i = 0; i < 5; i++) this.spark({ x: event.x + spread(18), y: event.y + spread(14), vx: spread(150), vy: 380 + Math.random() * 380, life: 0.2 + Math.random() * 0.2, gas: KRYPTON, power: 0.9, hot: 0.95 });
    this.embers(event.x, event.y, 3, 0);
    for (const side of [-1, 1]) for (let i = 0; i < 2; i++) this.spark({ x: event.x + side * (RAIL - 5 - i * 5), y: event.y + i * 20, vx: 0, vy: 1050 + Math.random() * 400, life: 0.13 + Math.random() * 0.06, drag: 0.5, gas: KRYPTON, power: 0.6, width: 1, length: 0.034 });
  }

  /** The pane snaps: lengths of it are thrown ahead, tumbling, in a spray of sparks. */
  private shatter(event: GameEvent): void {
    for (let i = 0; i < 9; i++) {
      const along = -26 + i * 6.5; const half = 4 + Math.random() * 6;
      this.spark({ x: event.x + along, y: event.y + spread(PANE_HALF), vx: along * 9 + spread(140), vy: SPEED * (0.7 + Math.random() * 0.85), angle: spread(0.5), spin: spread(15), life: 0.45 + Math.random() * 0.4, drag: 0.3, gas: ARGON, power: 1.9, width: 2.6, shape: [[-half, 0], [half, 0]] });
    }
    for (let i = 0; i < 16; i++) this.spark({ x: event.x + spread(32), y: event.y, vx: spread(480), vy: SPEED * (0.1 + Math.random() * 1.5), life: 0.2 + Math.random() * 0.3, gas: ARGON, power: 2.2 });
    this.embers(event.x, event.y, 4, 0);
  }

  /** The arrow comes apart, and the pieces cool where they land. */
  private wreck(event: GameEvent): void {
    for (const { at, shape } of WRECK) {
      this.spark({ x: event.x + at[0], y: event.y - at[1], vx: at[0] * 26 + spread(130), vy: -140 - Math.random() * 330, angle: 0, spin: spread(14), life: Infinity, drag: 0.16, gas: KRYPTON, power: 1, hot: 1, shape });
    }
    for (let i = 0; i < 26; i++) this.spark({ x: event.x, y: event.y, vx: spread(700), vy: -Math.random() * 620 + 120, life: 0.35 + Math.random() * 0.55, gas: NEON, power: 1.1, hot: 1 });
    this.embers(event.x, event.y, 26, 0, 2.6);
  }

  // World to camera space: x right, y down, the arrow's rest position at the origin.
  private X(x: number): number { return x - 2 * LANE - this.cameraX; }
  private Y(y: number): number { return this.cameraY - y; }

  draw(engine: RhythmEngine, held: Held): void {
    if (this.stale || (window.devicePixelRatio || 1) !== this.density) this.resize();
    const { stage } = this;
    const reduced = this.reducedMotion.matches; this.calm = reduced;
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastDraw) / 1000));
    this.lastDraw = now;
    const over = engine.status === 'gameover'; const ready = engine.status === 'ready'; const paused = engine.status === 'paused';
    const moving = paused ? 0 : dt;
    this.sparkClock += moving;
    const crashAge = over && this.crashedAt !== null ? (now - this.crashedAt) / 1000 : Infinity;

    const section = sectionAt(engine.time);
    this.intensity = intensityAt(section);
    const sinceSection = section ? engine.time - sectionStart(section) : Infinity;
    this.power = powerAt(section);
    // A crash trips the lights; they struggle back at a fraction of the voltage.
    this.mains = over ? reduced ? 0.4 : crashAge < 0.06 ? 0.08 : crashAge < 0.11 ? 0.6 : crashAge < 0.17 ? 0.05 : 0.2 + 0.2 * easeOut((crashAge - 0.17) / 0.5) : 1;

    this.elapsed = engine.time + (over && this.crashedAt !== null ? crashAge : 0);
    this.alive = over ? Math.exp(-crashAge / 0.4) : 1;
    this.heatOfArrow *= Math.exp(-moving / ARROW_COOLS);
    this.steer(held, dt, over, reduced);
    if (now >= this.coverFrom) this.cover = reduced ? this.coverTarget : clamp(this.cover + Math.sign(this.coverTarget - this.cover) * dt / (this.coverTarget ? 0.22 : 0.12));
    this.intro = reduced ? 0 : Math.max(0, this.intro - dt / 0.5);

    this.clock = ready || over ? now / 1000 : engine.time;
    const motion = sampleMotion(engine, held, reduced, this.lean, this.buzz, paused ? now / 1000 : this.clock);
    const camera = sampleCamera(engine, reduced, this.intensity, sinceSection);
    this.pulse = reduced || over ? 0 : ready ? beatPulse(this.clock) * 0.5 : beatPulse(engine.time);

    // The title frames the first gate just above the message; a new run pulls back from there.
    const title = engine.gate.y - (this.height * 0.61) / this.scale;
    this.cameraX = motion.cameraX;
    const pull = this.intro ** 3 * 260;
    this.cameraY = ready ? title : engine.y + motion.cameraY + pull;
    this.arrowX = engine.x; this.arrowY = ready ? title : engine.y + pull;
    this.arrowLane = over || engine.phase === 'lateral' ? null : engine.lane;

    // Under the message the view is level and still, so the text sits square on the track.
    const free = 1 - easeOut(this.cover);
    const shake = reduced || crashAge > 1 ? 0 : 15 * Math.exp(-crashAge / 0.13);
    const zoom = 1 + (camera.zoom - 1) * free + (reduced || !over ? 0 : 0.1 * easeOut(crashAge / 0.12) * free);
    this.strikes = this.impacts.map(impact => ({ x: impact.x, y: impact.y, weight: impact.weight, push: impact.push, gas: impact.gas, lane: Math.round(impact.x / LANE), age: this.elapsed - impact.time }));
    this.impacts = this.impacts.filter((_, i) => this.strikes[i].age < 0.9);

    const px = stage.ratio * this.scale * zoom; const bank = -camera.bank * free * Math.PI / 180;
    const view: Matrix = [px * Math.cos(bank), px * Math.sin(bank), -px * Math.sin(bank), px * Math.cos(bank),
      stage.ratio * (this.width / 2 + shake * Math.sin(now / 11)), stage.ratio * (this.height * 0.75 + shake * 0.7 * Math.cos(now / 8))];
    stage.begin(); stage.transform(view);

    // Visible extent in camera space, with room for the bank, the shake and the distortion.
    const top = -(this.height * 0.75) / this.scale - 70;
    const bottom = (this.height * 0.25) / this.scale + 70;
    const side = this.width / 2 / this.scale + 70;
    this.remember(engine, bottom);
    this.powerUp(engine, moving);
    this.drawBackdrop(top, bottom, side, ready ? this.clock * 40 : this.cameraY);
    this.measureLight(top, bottom);
    this.drawFloors(top, bottom);
    if (sinceSection < 0.36 && !reduced) this.drawSweep(sinceSection / 0.36, top, side);
    this.drawRails(top, bottom);
    for (const gate of this.known.values()) {
      if (this.Y(gate.y) < top - LANE) continue;
      if (gate.kind === 'pane') this.drawPane(gate, engine, held);
      else this.drawDeflector(gate, engine, crashAge);
    }
    if (!ready && !over && !reduced) { this.scuff(engine); this.record(engine, motion, moving); this.drawTrail(engine); this.drawWings(engine.time); this.drawGhosts(engine.time, motion.angle); }
    this.emit(engine, held, motion.angle, moving, reduced);
    if (!reduced) this.smoulder(engine, moving);
    this.drawSparks(engine, moving);
    if (!over && !reduced) this.drawCharge(engine, held, motion.angle);
    if (!over || reduced) this.drawArrow(motion.angle, motion.scaleX, motion.scaleY, over ? 0.12 : 1);
    this.drawCover();
    if (ready && this.sign) this.drawSign(reduced ? Infinity : (now - this.startedAt) / 1000 - 0.25);
    stage.transform(view);
    stage.end(EXPOSURE, reduced ? null : this.distortion(free, sinceSection, crashAge, now));

    this.leftHint.dataset.held = String(held.left); this.rightHint.dataset.held = String(held.right);
  }

  /** Every contact sends a ring through the picture that bends whatever it passes. Buzzing shakes the air around the arrow. */
  private distortion(free: number, sinceSection: number, crashAge: number, now: number): Distortion {
    const drive = (0.75 + 0.35 * this.intensity) * free;
    const shocks = this.strikes.filter(strike => strike.age >= 0 && strike.age < 0.6)
      .map(strike => ({ x: this.X(strike.x), y: this.Y(strike.y), radius: 24 + 1050 * strike.age, push: 0.72 * strike.push * drive * Math.exp(-strike.age / 0.15) }));
    if (sinceSection < 0.9) shocks.push({ x: this.X(this.arrowX), y: this.Y(this.arrowY), radius: 1300 * sinceSection, push: 10 * free * Math.exp(-sinceSection / 0.3) });
    return {
      shocks, width: 62, seed: Math.floor(now / 38) % 97,
      ripple: { x: this.X(this.arrowX), y: this.Y(this.arrowY), push: 1.7 * this.buzz * free, phase: this.clock * TAU * BUZZ_RATE },
      tear: free * ((crashAge < 1 ? 34 * Math.exp(-crashAge / 0.09) : 0) + (sinceSection < 0.4 ? 5 * Math.exp(-sinceSection / 0.07) : 0)),
    };
  }

  /** A straight or bent tube: its colour, with a paler, hotter middle. */
  private tube(points: readonly Point[], width: number, gas: Gas, power: number, core = 1): void {
    this.stage.stroke(points, width, scale(gas.glow, power));
    if (core > 0) this.stage.stroke(points, width * 0.42, scale(gas.core, power * 0.9 * core));
  }

  /** The lean is a spring, so a flick of the key swings slightly past and settles. */
  private steer(held: Held, dt: number, over: boolean, reduced: boolean): void {
    const target = over ? 0 : heldDirection(held);
    const buzzTarget = !over && isBuzzing(held) ? 1 : 0;
    if (reduced) { this.lean = target; this.leanSpeed = 0; this.buzz = buzzTarget; return; }
    for (let left = dt; left > 1e-6;) {
      const step = Math.min(left, 0.004); left -= step;
      this.leanSpeed += ((target - this.lean) * 1900 - this.leanSpeed * 48) * step;
      this.lean += this.leanSpeed * step;
    }
    this.buzz += (buzzTarget - this.buzz) * -Math.expm1(-dt / 0.03);
  }

  private remember(engine: RhythmEngine, bottom: number): void {
    for (const gate of engine.gates) this.known.set(gate.id, gate);
    for (const [id, gate] of this.known) if (this.Y(gate.y + LANE) > bottom) { this.known.delete(id); this.heat.delete(id); }
  }

  /** Eases power into the stretch of lane the arrow is in, and out of the ones it has left. */
  private powerUp(engine: RhythmEngine, dt: number): void {
    const active = engine.status === 'gameover' ? -1 : engine.phase === 'lateral' ? engine.score + 1 : engine.score;
    const full = engine.status === 'ready' ? 0.45 : 1;
    this.stretches = []; let previous: Gate | null = null;
    for (const gate of this.known.values()) {
      const target = gate.id === active ? full : 0; const heat = this.heat.get(gate.id) ?? 0;
      const next = this.calm ? target : heat + (target - heat) * -Math.expm1(-dt / (target > heat ? 0.045 : 0.14));
      this.heat.set(gate.id, next);
      if (next > 0.004) this.stretches.push({ lane: gate.from, start: previous ? previous.y - RAIL : -Infinity, end: gate.kind === 'pane' ? gate.y - PANE_HALF : gate.y - RAIL, gas: gate.kind === 'pane' ? ARGON : NEON, heat: next });
      previous = gate;
    }
  }

  /**
   * Light the path adds to a lane at a height. It swells from a little behind the arrow, is
   * brightest at the gate and takes on its colour there, and never starts or stops at a line.
   * Each beat sends a brighter packet of it ahead.
   */
  private current(lane: number, y: number): RGB {
    let light: RGB = BLACK;
    for (const { lane: own, start, end, gas, heat } of this.stretches) {
      if (own !== lane) continue;
      const amount = heat * smooth((y - this.arrowY + 80) / 200) * (1 - smooth((y - end) / 44)) * (start === -Infinity ? 1 : smooth((y - start + 24) / 64));
      if (amount < 0.003) continue;
      const left = end - y; const age = this.clock % BEAT;
      const packet = this.calm ? 0 : Math.exp(-age / 0.2 - ((y - this.arrowY - 1500 * age) / 60) ** 2);
      light = add(light, scale(blend(gas.glow, GLASS.core, clamp(left / 190)), amount * (0.5 + 0.5 * clamp(1 - left / 420)) * (1 + 0.6 * this.pulse + 1.8 * packet)));
    }
    return light;
  }

  /** Light the last few strikes add to a lane at a height. */
  private struck(lane: number, y: number): RGB {
    let light: RGB = BLACK;
    if (!this.calm) for (const strike of this.strikes) { const amount = railGlow(y, strike) * reachAcross(lane - strike.lane); if (amount > 0.004) light = add(light, scale(strike.gas.glow, amount)); }
    return light;
  }

  /** Works out each lane's light once per frame, at even heights, for its rails and its floor to read from. */
  private measureLight(top: number, bottom: number): void {
    const rows = Math.ceil((bottom - top) / LIGHT_STEP) + 1; this.lightTop = top;
    const live = 0.3 + 0.7 * this.mains; const { rail, reach, floor } = this.power;
    const railRest = scale(GLASS.glow, rail * (1 + 0.6 * this.pulse) * live); const floorRest = scale(GLASS.glow, floor * (1 + 0.5 * this.pulse) * live);
    for (let lane = 0; lane < 5; lane++) {
      const rails: RGB[] = []; const floors: RGB[] = [];
      for (let row = 0; row < rows; row++) {
        const y = this.cameraY - top - row * LIGHT_STEP; const current = this.current(lane, y); const struck = this.struck(lane, y);
        if (current === BLACK && struck === BLACK) { rails.push(railRest); floors.push(floorRest); continue; }
        rails.push([railRest[0] + current[0] * reach + struck[0] * 1.6, railRest[1] + current[1] * reach + struck[1] * 1.6, railRest[2] + current[2] * reach + struck[2] * 1.6]);
        floors.push([floorRest[0] + current[0] * floor * 5 + struck[0] * 0.09, floorRest[1] + current[1] * floor * 5 + struck[1] * 0.09, floorRest[2] + current[2] * floor * 5 + struck[2] * 0.09]);
      }
      this.railLights[lane] = rails; this.floorLights[lane] = floors;
    }
  }
  /** Reads a lane's light at a height in camera space. */
  private lightAt(lights: readonly RGB[], y: number): RGB {
    const at = Math.max(0, Math.min(lights.length - 1.001, (y - this.lightTop) / LIGHT_STEP)); const row = Math.floor(at);
    const a = lights[row]; const b = lights[row + 1];
    return a === b ? a : blend(a, b, at - row);
  }

  /** Each lane is its own channel: a floor lit from its two rails inwards, with nothing at all between it and the next. */
  private drawFloors(top: number, bottom: number): void {
    const last = FLOOR.length - 1;
    for (let lane = 0; lane < 5; lane++) {
      const x = this.X(lane * LANE); const lights = this.floorLights[lane];
      // Where a turn opens a side there is no rail, so no light comes off it.
      const left = this.turnsThrough(lane, -1); const right = this.turnsThrough(lane, 1);
      // Even rows, with more of them where a side curves out to an opening.
      const heights: number[] = [];
      for (let y = top; y < bottom + 40; y += 40) heights.push(y);
      for (const gate of [...left, ...right]) for (const end of [-1, 1]) for (const off of [LANE / 2 - 20, RAIL, RAIL + 0.02, LANE / 2, LANE - RAIL, LANE / 2 + 22]) { const y = this.Y(gate.y) + end * off; if (y > top && y < bottom) heights.push(y); }
      heights.sort((a, b) => a - b);
      let before: number | null = null;
      for (const y of heights) {
        const world = this.cameraY - y; const light = this.lightAt(lights, y);
        const l = this.toOpening(left, world); const r = this.toOpening(right, world);
        const wide = [this.halfAt(left, lane, world) / RAIL, this.halfAt(right, lane, world) / RAIL]; const lit = [smooth((l + 22) / 44), smooth((r + 22) / 44)];
        const xs: number[] = []; const across: RGB[] = [];
        for (let i = 0; i <= last; i++) { const side = FLOOR[i][0] < 0 ? 0 : 1; xs.push(x + FLOOR[i][0] * wide[side]); across.push(scale(light, 0.08 + (FLOOR[i][1] - 0.08) * lit[side])); }
        before = this.stage.row(xs, y, SURFACE.floor, across, before);
      }
    }
  }

  /** Banks of fading lines drift behind the track, slower than it, trembling with the beat. */
  private drawBackdrop(top: number, bottom: number, side: number, travel: number): void {
    const spacing = 460; const offset = ((travel * 0.35) % spacing + spacing) % spacing; const edge = 2.5 * LANE + 26;
    if (side < edge + 10) return;
    for (let y = top - side - spacing + offset; y < bottom; y += spacing) for (let i = 0; i < 5; i++) {
      const light = scale(GLASS.glow, this.power.backdrop * (0.4 + 1.8 * this.pulse) * 0.72 ** i * this.mains);
      const shift = y + i * (15 + i * 3.5); const tremble = (this.calm ? 0 : 1) * (0.8 + 3 * this.pulse) * (0.5 + 0.5 * this.intensity) * this.alive;
      for (const s of [-1, 1]) {
        const points = Array.from({ length: 11 }, (_, k): Point => { const x = edge + (side - edge) * k / 10; return [s * x - this.cameraX * 0.35, shift + x + tremble * Math.sin(x / 31 + i) * Math.cos(TAU * 9 * this.clock + i * 0.8)]; });
        this.stage.stroke(points, 1.4, light);
      }
    }
  }

  /** A new section runs a bar of light up the view from the arrow. */
  private drawSweep(t: number, top: number, side: number): void {
    const y = top * easeOut(t);
    this.tube(Array.from({ length: 121 }, (_, i): Point => { const x = -side + side * 2 * i / 120; return [x, y + 8 * (1 - t) * Math.sin(x / 34) * Math.cos(this.clock * 90)]; }), 6 * (1 - t) + 1, KRYPTON, 1.1 * (1 - t));
  }

  /** How far a rail is bent sideways: by strikes, by its own hum, by the arrow leaning at it, and by the buzz. */
  private railBend(lane: number, side: number, y: number): number {
    if (this.calm) return 0;
    let bend = 0;
    for (const strike of this.strikes) {
      const away = lane - strike.lane; const amount = railPluck(y, strike) * reachAcross(away);
      if (amount) bend += (away ? Math.sign(away) : side) * PLUCK * amount;
    }
    const own = lane === this.arrowLane ? 1 : 0;
    bend += hum(y + lane * 37, this.clock) * (0.2 + 0.85 * this.pulse) * (0.6 + 0.5 * this.intensity) * (0.6 + 0.5 * own) * this.alive;
    if (own) {
      const near = y - this.arrowY;
      const pressed = Math.max(0, this.lean * side);
      if (pressed) bend += side * 2.6 * pressed * Math.exp(-(((near - 8) / 62) ** 2));
      if (this.buzz > 0.01) bend += 2 * this.buzz * Math.exp(-((near / 80) ** 2)) * Math.sin(TAU * BUZZ_RATE * this.clock + y / 8);
    }
    return bend;
  }

  /** Turns that pass through one side of a lane. Each opens the wall it crosses, so the rails on both sides of it. */
  private turnsThrough(lane: number, side: number): Gate[] {
    return [...this.known.values()].filter(gate => gate.kind === 'deflector' && wallOpening(gate).wall === lane + (side > 0 ? 1 : 0));
  }

  /** How far a height is from the nearest edge of an opening; 0 or less inside one. */
  private toOpening(turns: readonly Gate[], y: number): number { return turns.reduce((least, gate) => Math.min(least, Math.abs(y - gate.y) - LANE / 2), Infinity); }

  /** How far a lane's floor reaches on a side at a height, given the turns that open it. */
  private halfAt(turns: readonly Gate[], lane: number, y: number): number {
    let half = RAIL;
    for (const gate of turns) {
      const off = Math.abs(y - gate.y); if (off > LANE - RAIL) continue;
      const ahead = y > gate.y;
      half = Math.max(half, this.shared(gate, ahead) ? LANE / 2 : laneHalf(off, ahead === (gate.to === lane)));
    }
    return half;
  }

  /** Whether the next or previous turn opens the same wall right against this one, so that their strings meet at a point. */
  private shared(gate: Gate, ahead: boolean): boolean {
    const wall = wallOpening(gate).wall; const y = gate.y + (ahead ? LANE : -LANE);
    for (const other of this.known.values()) if (other.kind === 'deflector' && Math.abs(other.y - y) < 1 && wallOpening(other).wall === wall) return true;
    return false;
  }

  /**
   * Two rails to a lane, each broken wherever a turn passes through it. The break follows the
   * strings: each runs on across the gutter, and the rails on either side stop where it meets them.
   */
  private drawRails(top: number, bottom: number): void {
    for (let lane = 0; lane < 5; lane++) for (const side of [-1, 1]) {
      const gaps = this.turnsThrough(lane, side).map(gate => ({ start: this.Y(gate.y + (gate.to === lane ? LANE - RAIL : RAIL)), end: this.Y(gate.y - (gate.to === lane ? RAIL : LANE - RAIL)) })).sort((a, b) => a.start - b.start);
      let from = top; let pinned = false;
      for (const gap of [...gaps, null]) {
        const to = gap ? Math.min(bottom, gap.start) : bottom;
        // Between two turns that share a point there is no gutter, so no rail either.
        if (to > from + (pinned && gap ? 2 * (LANE - 2 * RAIL) : 1)) this.traceRail(lane, side, from, to, pinned, gap !== null);
        if (gap) from = Math.max(from, gap.end); pinned = true;
      }
    }
  }

  private traceRail(lane: number, side: number, from: number, to: number, pinnedTop: boolean, pinnedBottom: boolean): void {
    const points: Point[] = []; const lights: RGB[] = [];
    const scuffs = this.scuffs.filter(scuff => scuff.lane === lane && scuff.side === side);
    for (let y = from; ;) {
      const world = this.cameraY - y; const end = Math.min(pinnedTop ? y - from : Infinity, pinnedBottom ? to - y : Infinity);
      // A rail is held still where it meets a string or an opening.
      points.push([this.X(lane * LANE + side * RAIL) + this.railBend(lane, side, world) * smooth(end / 70), y]);
      const warmth = scuffs.length ? this.warmth(scuffs, world) : 0; const light = this.lightAt(this.railLights[lane], y);
      lights.push(warmth > 0.02 ? add(light, scale(incandescent(warmth), 0.8)) : light);
      if (y >= to) break;
      y = Math.min(to, y + 13);
    }
    this.stage.stroke(points, 2, lights);
  }

  /**
   * A turn is two strings of light stretched across the lanes it joins. Behind each, on the
   * side the arrow never enters, a bank of fainter echoes fades into the corner. A strike
   * bends the string, and the bend runs back through its echoes.
   */
  private drawDeflector(gate: Gate, engine: RhythmEngine, crashAge: number): void {
    const { power, stage } = this; const d = gate.direction;
    const cleared = gate.id < engine.score; const next = gate.id === engine.score;
    const entered = cleared || (next && engine.phase === 'lateral'); const crashed = next && engine.status === 'gameover';
    const arm = !next ? 0 : this.calm || engine.status === 'ready' ? 1 : settle((engine.time - this.armedAt) / 0.16);
    const tension = next && !entered && !crashed && engine.status !== 'ready' ? smooth(1 - (gate.entry - engine.time) / 0.4) : 0;
    const cooling = cleared ? Math.exp(-(this.elapsed - gate.exit) / 0.16) : 1;
    const ox = this.X(gate.from * LANE); const oy = this.Y(gate.y);

    for (const exit of [false, true]) {
      const struck = exit ? cleared : entered; const x = ox + (exit ? d * LANE : 0);
      const age = crashed && !exit ? crashAge : struck ? this.elapsed - (exit ? gate.exit : gate.entry) : -1;
      const face = deflectorFace(gate, exit); const inner = exit ? -d : d;
      const end = (px: number, py: number, reach: number): Point => [x + (ox + px - x) * reach, oy + py * reach];
      const a = end(face.x1, face.y1, INSIDE); const b = end(face.x2, face.y2, INSIDE);
      // On the open side the string runs on at the same angle, across the gutter to the next lane's rail.
      const across = this.shared(gate, !exit) ? 1 : ACROSS;
      const start = inner < 0 ? end(face.x1, face.y1, across) : a; const stop = inner > 0 ? end(face.x2, face.y2, across) : b;
      const whole = Math.hypot(stop[0] - start[0], stop[1] - start[1]); const own = Math.hypot(b[0] - a[0], b[1] - a[1]); const lead = Math.hypot(a[0] - start[0], a[1] - start[1]);
      const corner: Point = exit ? [x + d * RAIL, oy + RAIL] : [x - d * RAIL, oy - RAIL];
      const inward: Point = [(corner[0] - x) / (RAIL * Math.SQRT2), (corner[1] - oy) / (RAIL * Math.SQRT2)];
      const gas = exit ? KRYPTON : NEON; const flash = this.calm || age < 0 ? 0 : Math.exp(-age / 0.06);
      const burn = (exit ? (struck ? power.exitStruck * cooling + power.exit * 0.3 : power.exit * (entered ? 1.8 : 1))
        : (entered || crashed ? power.edge * cooling + power.waiting * 0.2 : power.waiting + (power.edge - power.waiting) * arm)) * (1 + 1.4 * flash)
        * (crashed && !exit ? Math.max(0.35, Math.exp(-crashAge / 0.35)) : this.mains);
      // The strings' own light in the air behind them: gone by the third echo, so the dark between them stays dark.
      const haze = scale(gas.glow, burn * 0.045);
      stage.glow([a, b, between(b, corner, 0.42), between(a, corner, 0.42)], [haze, haze, BLACK, BLACK]);

      const still = this.calm; const id = gate.id * 2 + (exit ? 1 : 0); const near = next || entered && cooling > 0.05;
      const idle = still ? 0 : (0.35 + 1.5 * this.pulse) * (0.6 + 0.6 * this.intensity) * this.alive;
      for (let echo = near ? ECHOES : ECHOES - 1; echo >= 0; echo--) {
        const depth = echo * ECHO_GAP; const from = echo ? between(a, corner, depth) : start; const to = echo ? between(b, corner, depth) : stop;
        // Only the part inside the lane bends; the part that crosses the gutter is held at both rails.
        const within = (s: number) => echo ? s : clamp((s * whole - lead) / own);
        const steps = echo ? 12 : 24; const late = age - echo * 0.017; const phase = this.clock * TAU * (8 + echo * 1.7) + id * 2.1 + echo;
        const points = Array.from({ length: steps + 1 }, (_, i): Point => {
          const s = within(i / steps); let bend = 0;
          if (!still) {
            bend = BEND * (exit ? 0.75 : 1) * 0.84 ** echo * stringBend(s, late) + idle * 0.85 ** echo * Math.sin(TAU * s) * Math.cos(phase);
            // It starts to tremble as the arrow closes in.
            if (tension && !exit) bend += 1.4 * tension * 0.8 ** echo * Math.sin(3 * Math.PI * s) * Math.sin(this.clock * TAU * 23 + echo * 0.9);
          }
          const p = between(from, to, i / steps); return [p[0] + inward[0] * bend, p[1] + inward[1] * bend];
        });
        // Contact heats the string where it was struck. The heat spreads and cools, and reaches the echoes late and faint.
        const struckFor = age - echo * 0.03; const spreadOf = 0.075 + 0.15 * (1 - Math.exp(-Math.max(0, struckFor) / 0.35));
        const peak = 0.55 ** echo * (struckFor < 0 ? 0 : (exit ? 0.92 : 1) * Math.exp(-struckFor / (crashed ? 1.7 : STRING_COOLS)));
        // The arrow warms the next string before it arrives.
        const warming = exit ? 0 : 0.62 * tension ** 2 * 0.6 ** echo;
        const heated = (light: RGB, share: number): RGB | RGB[] => peak < 0.03 && warming < 0.03 ? light : points.map((_, i) => {
          const off = within(i / steps) - 0.5; const heat = Math.max(peak * Math.exp(-((off / spreadOf) ** 2)), warming * Math.exp(-((off / 0.2) ** 2)));
          return add(warmed(light, heat * 1.3), scale(incandescent(heat), share));
        });
        if (echo) { stage.stroke(points, 1.5, heated(scale(gas.glow, burn * 0.4 * (1 - depth) ** 1.7), 0.7)); continue; }
        const width = (exit ? 2.8 : 3 + 1.6 * arm + (entered ? 1.6 * cooling : 0)) * (1 + 0.5 * flash);
        stage.stroke(points, width, heated(scale(gas.glow, burn), 0.9));
        stage.stroke(points, width * 0.42, heated(scale(gas.core, burn * 0.9 * (near ? 1 : 0.35)), 1));
      }
    }
  }

  /** A pane is a tight bundle of light across the lane. Buzz at it and it resonates, harder and harder, until it snaps. */
  private drawPane(gate: Gate, engine: RhythmEngine, held: Held): void {
    const { power, stage } = this;
    const broken = gate.id < engine.score; const next = gate.id === engine.score;
    const arm = !next ? 0 : this.calm ? 1 : settle((engine.time - this.armedAt) / 0.16);
    const buzzed = next && isBuzzing(held) && engine.status === 'running';
    const x = this.X(gate.from * LANE); const y = this.Y(gate.y);
    if (broken) {
      // What is left whips about on either wall.
      const age = this.elapsed - gate.entry; const burn = 1.8 * Math.exp(-age / 0.24) + 0.1;
      for (const side of [-1, 1]) for (const strand of [-1, 1]) {
        const length = 15 + strand * 4;
        const points = Array.from({ length: 7 }, (_, i): Point => { const u = i / 6; return [x + side * (RAIL - length * u), y + strand * 3 * (1 - u) - u * u * (7 + (this.calm ? 0 : 13 * Math.exp(-age / 0.22) * Math.cos(TAU * 8 * age + strand)))]; });
        this.tube(points, 2.2, ARGON, burn);
        const tip = 0.95 * Math.exp(-age / STRING_COOLS); if (tip > 0.05) this.stage.stroke(points, 2.4, points.map((_, i) => incandescent(tip * (i / 6) ** 1.5)));
      }
      return;
    }
    const closing = next ? smooth(1 - (gate.entry - engine.time) / 0.5) : 0;
    const burn = (power.paneWaiting + (power.pane - power.paneWaiting) * arm) * (buzzed ? 1.25 + 0.5 * closing : 1) * (next && engine.status === 'gameover' ? 1 : this.mains);
    const swing = this.calm ? 0 : (0.35 + 1.2 * this.pulse) * (0.6 + 0.6 * this.intensity) * this.alive; const shake = this.calm || !buzzed ? 0 : 1.2 + 4 * closing;
    const half = PANE_HALF + 1.5 * arm; const steps = 20; const face = paneFace();
    const strand = (level: number): Point[] => Array.from({ length: steps + 1 }, (_, i) => {
      const s = i / steps;
      return [x + (face.x1 + (face.x2 - face.x1) * s) * INSIDE, y + level * half * (0.8 + 0.2 * Math.sin(Math.PI * s) ** 0.5) + swing * level * Math.sin(TAU * s) * Math.cos(this.clock * TAU * 10 + gate.id)
        + shake * Math.sin(5 * Math.PI * s) * Math.sin(TAU * BUZZ_RATE * this.clock + level * 1.3)];
    });
    const upper = strand(-1); const lower = strand(1); const body = scale(ARGON.glow, burn * 0.3);
    for (let i = 1; i <= steps; i++) stage.glow([upper[i - 1], upper[i], lower[i], lower[i - 1]], body);
    this.tube(upper, 2.4, ARGON, burn, 0.8); this.tube(lower, 2.4, ARGON, burn, 0.8);
    stage.stroke(strand(0), 2.6, scale(ARGON.core, burn * 0.8));
  }

  /** Leaning at a rail warms it, and the warmth stays where it was left while the arrow moves on. */
  private scuff(engine: RhythmEngine): void {
    const last = this.scuffs.at(-1); const press = Math.abs(this.lean);
    if (engine.phase === 'forward' && press > 0.25 && (!last || Math.abs(this.arrowY - last.y) > 9 || last.lane !== engine.lane || last.side !== Math.sign(this.lean))) {
      // Heat builds the longer it is pressed.
      const before = last && last.lane === engine.lane && last.side === Math.sign(this.lean) && engine.time - last.time < 0.1 ? last.heat : 0;
      this.scuffs.push({ lane: engine.lane, side: Math.sign(this.lean), y: this.arrowY, heat: Math.min(0.62, before + 0.075 * press), time: engine.time });
    }
    this.scuffs = this.scuffs.filter(old => engine.time - old.time < RAIL_COOLS * 3.5);
  }
  private warmth(scuffs: readonly Scuff[], y: number): number {
    let most = 0;
    for (const scuff of scuffs) { const off = (y - scuff.y) / 16; if (Math.abs(off) < 2.5) most = Math.max(most, scuff.heat * Math.exp(-off * off - (this.elapsed - scuff.time) / RAIL_COOLS)); }
    return most;
  }

  /** Remembers where the arrow has been, finely enough to draw the buzz as a wave at any frame rate. */
  private record(engine: RhythmEngine, motion: { angle: number; scaleX: number; scaleY: number }, dt: number): void {
    if (!dt) return;
    const buzzed = this.buzz * BUZZ_AMPLITUDE * Math.sin(TAU * BUZZ_RATE * engine.time);
    const pose: Pose = { time: engine.time, x: this.arrowX, y: this.arrowY, lean: motion.angle - buzzed, angle: motion.angle, buzz: this.buzz, scaleX: motion.scaleX, scaleY: motion.scaleY, heat: this.heatOfArrow };
    const last = this.poses.at(-1); const steps = last ? Math.min(10, Math.ceil((pose.time - last.time) / 0.005)) : 1;
    for (let i = 1; i <= steps; i++) {
      if (!last || i === steps) { this.poses.push(pose); break; }
      const t = i / steps; const at = (key: 'time' | 'x' | 'y' | 'lean' | 'buzz') => last[key] + (pose[key] - last[key]) * t;
      const time = at('time'); const lean = at('lean'); const buzz = at('buzz');
      this.poses.push({ time, x: at('x'), y: at('y'), lean, buzz, angle: lean + buzz * BUZZ_AMPLITUDE * Math.sin(TAU * BUZZ_RATE * time), scaleX: pose.scaleX, scaleY: pose.scaleY, heat: pose.heat });
    }
    const keep = this.poses.findIndex(old => old.time >= engine.time - WING_TRAIL); if (keep > 0) this.poses.splice(0, keep);
  }

  /** Light along the exact path, thinning and dimming away from the arrow, one piece per straight run. */
  private drawTrail(engine: RhythmEngine): void {
    const from = engine.time - TRAIL;
    this.corners = this.corners.filter((corner, i) => corner.time >= from || (this.corners[i + 1]?.time ?? Infinity) >= from);
    const path = [...this.corners, { x: engine.x, y: this.arrowY, time: engine.time }];
    if (path.length === 1) path.unshift({ x: engine.x, y: this.arrowY - SPEED * Math.min(TRAIL, engine.time), time: Math.max(0, from) });
    const left = (time: number) => clamp(1 - (engine.time - time) / TRAIL);
    for (let i = 1; i < path.length; i++) {
      let a = path[i - 1]; const b = path[i];
      if (b.time <= from) continue;
      if (a.time < from) { const t = (from - a.time) / (b.time - a.time); a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, time: from }; }
      const wa = 3.4 * left(a.time); const wb = 3.4 * left(b.time);
      const glow = (time: number) => add(scale(warmed(KRYPTON.glow, this.heatOfArrow * 1.3), this.power.trail * 0.6 * left(time) ** 2), scale(incandescent(this.heatOfArrow * left(time)), 0.5));
      const la = glow(a.time); const lb = glow(b.time);
      const ax = this.X(a.x); const ay = this.Y(a.y); const bx = this.X(b.x); const by = this.Y(b.y);
      this.stage.glow(Math.abs(bx - ax) > Math.abs(by - ay)
        ? [[ax, ay - wa], [bx, by - wb], [bx, by + wb], [ax, ay + wa]]
        : [[ax - wa, ay], [bx - wb, by], [bx + wb, by], [ax + wa, ay]], [la, lb, lb, la]);
    }
  }

  /** Each wing leaves a fine line: edges carved by a lean, an arc through a turn, a wave while buzzing. */
  private drawWings(time: number): void {
    if (this.poses.length < 2) return;
    for (const wing of [-1, 1]) {
      const points: Point[] = []; const lights: RGB[] = [];
      for (const pose of this.poses) {
        const a = pose.angle * Math.PI / 180; const px = wing * 16 * pose.scaleX; const py = 17 * pose.scaleY;
        points.push([this.X(pose.x + px * Math.cos(a) - py * Math.sin(a)), this.Y(pose.y - px * Math.sin(a) - py * Math.cos(a))]);
        // The wing on the outside of a lean carries the weight.
        const load = 0.16 + 0.9 * clamp(-pose.lean * wing / 30) + 0.25 * clamp(pose.lean * wing / 30) + 0.8 * pose.buzz;
        const left = clamp(1 - (time - pose.time) / WING_TRAIL);
        lights.push(add(scale(blend(warmed(KRYPTON.glow, pose.heat * 1.3), ARGON.glow, pose.buzz), this.power.trail * load * left ** 1.6), scale(incandescent(pose.heat * left), 0.45 * clamp(load) * (1 - pose.buzz))));
      }
      this.stage.stroke(points, 1.5, lights);
    }
  }

  /** Outlines of the last few poses, seen only while the arrow is swinging or crossing. */
  private drawGhosts(time: number, angle: number): void {
    for (const [i, lag] of [0.03, 0.06, 0.09].entries()) {
      const pose = this.poses.findLast(old => old.time <= time - lag);
      if (!pose) continue;
      const moved = clamp((Math.abs(pose.lean - angle) - 5) / 28) + clamp(Math.abs(pose.x - this.arrowX) / 40);
      if (moved < 0.03) continue;
      const place = this.placed(this.X(pose.x), this.Y(this.arrowY), pose.angle, pose.scaleX, pose.scaleY);
      this.stage.stroke(place(ARROW), 1.2, scale(KRYPTON.glow, this.power.arrow * 0.34 * Math.min(1, moved) * (1 - i * 0.28)), true);
    }
  }

  /** In the last moments before a pane, charge jumps between it and the arrow, but only while you buzz at it. */
  private drawCharge(engine: RhythmEngine, held: Held, angle: number): void {
    const gate = engine.gate;
    if (gate.kind !== 'pane' || engine.phase !== 'forward' || engine.status === 'ready' || !isBuzzing(held)) return;
    const close = smooth(1 - (gate.entry - engine.time) / 0.26);
    if (!close) return;
    const a = angle * Math.PI / 180; const at = (px: number, py: number): Point => [this.X(this.arrowX) + px * Math.cos(a) - py * Math.sin(a), this.Y(this.arrowY) + px * Math.sin(a) + py * Math.cos(a)];
    const x = this.X(gate.from * LANE); const y = this.Y(gate.y) + PANE_HALF; const tick = Math.floor(this.clock * 42);
    const ends: [Point, Point][] = [[at(-14, 12), [x - 26, y]], [at(14, 12), [x + 26, y]], [at(0, -ARROW_TIP), [x + noise(tick) * 16, y]]];
    ends.forEach(([from, to], i) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]); const flicker = 0.55 + 0.45 * noise(tick * 3.7 + i);
      const points = Array.from({ length: 7 }, (_, k): Point => { const s = k / 6; const p = between(from, to, s); const off = Math.sin(Math.PI * s) * Math.min(9, length * 0.16) * noise(tick * 7.3 + i * 31 + k); return [p[0] + off, p[1] + off * noise(k + i * 5)]; });
      this.stage.stroke(points, 1.4, scale(blend(ARGON.glow, ARGON.core, 0.5), 2.7 * close * flicker));
    });
  }

  /** As the next string warms, embers come loose from the hot part of it and drift into the opening. */
  private smoulder(engine: RhythmEngine, dt: number): void {
    const gate = engine.gate;
    if (!dt || gate.kind !== 'deflector' || engine.phase !== 'forward' || engine.status !== 'running') { this.emberDebt = 0; return; }
    const d = gate.direction; const close = smooth(1 - (gate.entry - engine.time) / 0.52);
    this.emberDebt += 58 * close ** 1.3 * dt;
    for (; this.emberDebt >= 1; this.emberDebt--) {
      const along = (Math.random() + Math.random() - 1) * 34; const away = 14 + Math.random() * 46;
      this.spark({ x: gate.from * LANE + along, y: gate.y + d * along, vx: d * away + spread(22), vy: spread(26) - away * 0.4, life: 0.5 + Math.random() * 0.6, drag: 0.6, gas: NEON, power: 0.9, width: 1.8, length: 0.012, hot: 0.62 + Math.random() * 0.28, lift: 34 });
    }
  }

  /** Holding a direction throws sparks off the outer wing; buzzing throws them off both. */
  private emit(engine: RhythmEngine, held: Held, angle: number, dt: number, reduced: boolean): void {
    const direction = heldDirection(held); const buzzing = isBuzzing(held);
    if (reduced || !dt || engine.status === 'gameover' || (!direction && !buzzing)) { this.sparkDebt = 0; return; }
    // On the title the arrow stands still, so sparks stream backwards instead.
    const flow = engine.status === 'running' ? 0 : -SPEED * 0.7;
    const a = angle * Math.PI / 180;
    const at = (px: number, py: number) => ({ x: this.arrowX + px * Math.cos(a) - py * Math.sin(a), y: this.arrowY - (px * Math.sin(a) + py * Math.cos(a)) });
    this.sparkDebt += (buzzing ? BUZZ_SPARKS : LEAN_SPARKS) * dt;
    for (; this.sparkDebt >= 1; this.sparkDebt--) {
      const wing = buzzing ? Math.random() < 0.5 ? -1 : 1 : -direction;
      if (buzzing) this.spark({ ...at(wing * 16, 16), vx: wing * (140 + Math.random() * 240), vy: spread(110) + 60 + flow, life: 0.12 + Math.random() * 0.12, gas: ARGON, power: 1.9, width: 1.3 });
      else this.spark({ ...at(wing * 15, 16), vx: wing * (70 + Math.random() * 170), vy: 60 - Math.random() * 130 + flow, life: 0.16 + Math.random() * 0.16, gas: KRYPTON, power: 0.9, width: 1.2 });
    }
  }

  private drawSparks(engine: RhythmEngine, dt: number): void {
    // Streaks lie along the motion as the camera sees it, and the camera rides with the arrow.
    const forward = engine.status === 'running' && engine.phase === 'forward' ? SPEED : 0;
    this.sparks = this.sparks.filter(spark => {
      const lived = this.sparkClock - spark.born; const age = lived / spark.life;
      if (age >= 1) return false;
      const drag = Math.exp(-dt / spark.drag);
      spark.x += spark.vx * dt; spark.y += spark.vy * dt; spark.angle += spark.spin * dt;
      spark.vx *= drag; spark.vy = spark.vy * drag + spark.lift * dt; spark.spin *= drag;
      const wreck = spark.life === Infinity; const heat = (1 - age) ** 1.5;
      // The wreck cools to dull metal; embers gutter as they go.
      const light = wreck ? add(incandescent(spark.hot * Math.exp(-lived / 1.6)), scale(warmed(KRYPTON.glow, 2.2 * Math.exp(-lived / 1.6)), 0.07))
        : spark.hot ? scale(incandescent(spark.hot * (1 - age) ** 0.75), spark.power * (spark.lift ? 0.8 + 0.3 * noise(Math.floor(lived * 24) + spark.born * 31) : 1))
        : scale(blend(spark.gas.glow, spark.gas.core, heat * 0.6), spark.power * heat);
      const x = this.X(spark.x); const y = this.Y(spark.y);
      if (spark.shape) {
        const cos = Math.cos(spark.angle); const sin = Math.sin(spark.angle);
        const points = spark.shape.map(([px, py]): Point => [x + px * cos - py * sin, y + px * sin + py * cos]);
        if (points.length > 2) this.stage.fill(points, SURFACE.body, light); else this.stage.stroke(points, spark.width, light);
      } else {
        const vx = spark.vx; const vy = -(spark.vy - forward); const reach = Math.max(2 / (Math.hypot(vx, vy) || 1), spark.length * (1 - age * 0.6));
        this.stage.stroke([[x - vx * reach, y - vy * reach], [x, y]], spark.width, [BLACK, light]);
      }
      return true;
    });
  }

  private placed(x: number, y: number, angle: number, scaleX: number, scaleY: number) {
    const a = angle * Math.PI / 180; const cos = Math.cos(a); const sin = Math.sin(a);
    return (points: readonly Point[]) => points.map(([px, py]): Point => [x + px * scaleX * cos - py * scaleY * sin, y + px * scaleX * sin + py * scaleY * cos]);
  }

  /** You: the brightest steady light on the track, with a black keyline that holds it off whatever it crosses. */
  private drawArrow(angle: number, scaleX: number, scaleY: number, power: number): void {
    const place = this.placed(this.X(this.arrowX), this.Y(this.arrowY), angle, scaleX, scaleY);
    const light = this.power.arrow * power;
    this.stage.fill(place(inset(ARROW, -3)), BLACK, BLACK);
    const warmth = this.heatOfArrow;
    this.stage.fill(place(ARROW), SURFACE.body, scale(warmed(KRYPTON.core, warmth * 0.28), light * 0.85));
    this.stage.fill(place(ARROW_SHADED), SURFACE.body, add(scale(warmed(KRYPTON.glow, warmth * 1.1), light * 0.28), scale(incandescent(warmth * 0.6), 0.8 * power)));
    // Contacts leave it hot, and it sheds the heat from its trailing edge.
    if (warmth > 0.08) this.stage.stroke(place([[-17, 18], [0, 10.5], [17, 18]]), 2, scale(incandescent(warmth), power));
    // Leaning lights the leading edge; buzzing lights both.
    for (const side of [-1, 1]) {
      const edge = Math.max(clamp(this.lean * side), this.buzz) * power;
      if (edge > 0.02) this.stage.stroke(place([[0, -ARROW_TIP], [side * 17, 18]]), 1 + 1.6 * edge, scale(blend(KRYPTON.core, ARGON.core, this.buzz), 2.4 * edge));
    }
  }

  /** The empty band opens from its middle; only the outer rails run through it. */
  private drawCover(): void {
    const open = easeOut(this.cover);
    if (open <= 0) return;
    const half = this.coverBox.height * open / this.scale / 2;
    const middle = (this.coverBox.top + this.coverBox.height / 2 - this.height * 0.75) / this.scale;
    const left = this.X(-RAIL); const right = this.X(4 * LANE + RAIL);
    this.stage.fill([[left - 14, middle - half], [right + 14, middle - half], [right + 14, middle + half], [left - 14, middle + half]], BLACK, BLACK);
    for (const x of [left, right]) this.stage.stroke([[x, middle - half], [x, middle + half]], 2, scale(GLASS.glow, this.power.rail));
  }

  /** The title is a sign: tubes bent into letters. */
  private drawSign(time: number): void {
    const { x, y, scale: size } = this.sign!; const { ratio } = this.stage;
    this.stage.transform([ratio * size, 0, 0, ratio * size, ratio * x, ratio * y]);
    WORDMARK.forEach(({ points, tail }, i) => {
      const power = time === Infinity ? 1 : ignite(time - ((i * 5) % WORDMARK.length) * 0.045);
      this.tube(points, tail ? 6.5 : 5, tail ? NEON : KRYPTON, power * (tail ? 2 : 0.8) * (1 + 0.25 * this.pulse));
    });
  }

  dispose(): void { this.resizeObserver.disconnect(); this.stage.dispose(); }
}
