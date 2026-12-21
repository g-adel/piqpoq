import { isBuzzing, LANE, SPEED, type GameEvent, type Gate, type RhythmEngine } from './engine.ts';
import type { Held } from './input.ts';
import { deflectorFace, heldDirection, IMPACT_DURATION, paneFace, sampleMotion, wallOpening, wallX } from './motion.ts';

const NS = 'http://www.w3.org/2000/svg';
function svgElement<T extends keyof SVGElementTagNameMap>(name: T, attributes: Record<string, string | number>): SVGElementTagNameMap[T] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}
const DEFLECTOR = '#f05bdd';
const PANE = '#ffd76e';
/** How long pane shards fly before they are gone. */
const SHATTER = 0.36;
const SHARDS = 4;
type DeflectorView = { kind: 'deflector'; group: SVGGElement; entry: SVGPathElement; exit: SVGPathElement; link: SVGLineElement };
type PaneView = { kind: 'pane'; group: SVGGElement; glow: SVGPathElement; shards: SVGPathElement[] };
type GateView = DeflectorView | PaneView;
/** A held-input spark: a short streak in world space, drawn along its motion relative to the arrow. */
type Spark = { x: number; y: number; vx: number; vy: number; born: number; life: number; length: number; peak: number; line: SVGLineElement };
/** Sparks per second while drifting (one direction held) and while buzzing (both). */
const DRIFT_SPARKS = 40;
const BUZZ_SPARKS = 64;
type ImpactView = { event: GameEvent; group: SVGGElement; face: SVGPathElement; sparks: SVGLineElement[]; failureAt: number };

export class GameRenderer {
  private svg: SVGSVGElement;
  private gateLayer: SVGGElement;
  private player: SVGGElement;
  private body: SVGPathElement;
  private impact: SVGGElement;
  private lanes: SVGGElement;
  private trail: SVGPolylineElement;
  private trailCore: SVGPolylineElement;
  private groups = new Map<number, GateView>();
  /** Gates stay drawn until they scroll off, even after the engine drops them. */
  private known = new Map<number, Gate>();
  private walls: SVGPathElement[] = [];
  private points: { x: number; y: number; time: number }[] = [];
  private flashes: ImpactView[] = [];
  private sparkLayer: SVGGElement;
  private sparks: Spark[] = [];
  private spareLines: SVGLineElement[] = [];
  /** Advances with wall-clock frames except while paused, so sparks freeze with the run. */
  private sparkClock = 0;
  private sparkDebt = 0;
  private width = 600;
  private height = 900;
  private scale = 1;
  private cameraX = 0;
  private cameraY = 0;
  private lean = 0;
  private buzz = 0;
  private lastDraw = performance.now();
  private resizeObserver: ResizeObserver;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private root: HTMLElement;
  private leftHint: HTMLElement;
  private rightHint: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.svg = root.querySelector('.track')!;
    this.gateLayer = root.querySelector('[data-gates]')!;
    this.gateLayer.replaceChildren();
    this.player = root.querySelector('[data-player]')!;
    this.body = this.player.querySelector('path')!;
    this.impact = root.querySelector('[data-impact]')!;
    this.lanes = root.querySelector('[data-lanes]')!;
    this.leftHint = root.querySelector('[data-left]')!;
    this.rightHint = root.querySelector('[data-right]')!;
    const trailGroup = root.querySelector('[data-trail]')!;
    trailGroup.replaceChildren();
    this.trail = svgElement('polyline', { fill: 'none', stroke: '#b6f8ff', 'stroke-width': 5, opacity: 0.07, 'stroke-linejoin': 'round' });
    this.trailCore = svgElement('polyline', { fill: 'none', stroke: '#b6f8ff', 'stroke-width': 1.5, opacity: 0.3 });
    trailGroup.appendChild(this.trail); trailGroup.appendChild(this.trailCore);
    this.sparkLayer = svgElement('g', { fill: 'none', 'stroke-linecap': 'round' });
    this.player.parentNode!.insertBefore(this.sparkLayer, this.player);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(root);
    this.resize();
  }

  private resize(): void {
    const bounds = this.root.getBoundingClientRect();
    this.width = bounds.width; this.height = bounds.height;
    this.scale = Math.min(this.width / 600, this.height / 850, 1);
    this.svg.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);
    if (!this.walls.length) {
      this.walls = [0, 1, 2, 3, 4, 5].map(() => svgElement('path', { class: 'lane-wall', fill: 'none' }));
      this.lanes.replaceChildren(...this.walls);
    }
  }

  private screenX(x: number): number { return this.width / 2 + (x - 2 * LANE - this.cameraX) * this.scale; }
  private screenY(y: number): number { return this.height * 0.75 - (y - this.cameraY) * this.scale; }

  events(events: GameEvent[]): void {
    for (const event of events) {
      const group = svgElement('g', { fill: 'none' });
      const face = svgElement('path', { d: `M-19.5 ${19.5 * event.direction} L19.5 ${-19.5 * event.direction}`, stroke: '#efffff', 'stroke-width': 2.5 });
      group.appendChild(face);
      const sparks = Array.from({ length: 5 }, (_, i) => {
        const spark = svgElement('line', { stroke: i % 2 ? '#f05bdd' : '#dfffff', 'stroke-width': i === 2 ? 1.6 : 1 });
        group.appendChild(spark); return spark;
      });
      this.impact.appendChild(group);
      this.flashes.push({ event, group, face, sparks, failureAt: performance.now() });
      this.points.push({ x: event.x, y: event.y, time: event.time });
    }
  }

  reset(): void {
    this.points = []; this.flashes = []; this.groups.clear(); this.known.clear();
    this.gateLayer.replaceChildren(); this.impact.replaceChildren();
    for (const spark of this.sparks) spark.line.remove();
    this.sparks = []; this.spareLines = []; this.sparkDebt = 0;
    this.cameraX = 0; this.cameraY = 0;
  }

  /** Each wall is one path, broken wherever a turn passes through it. */
  private drawWalls(): void {
    const bottom = this.cameraY - (this.height * 0.25) / this.scale - 10;
    const top = this.cameraY + (this.height * 0.75) / this.scale + 10;
    // Only deflectors cross a wall; panes stay inside their lane.
    const openings = [...this.known.values()].filter(gate => gate.kind === 'deflector').map(wallOpening);
    this.walls.forEach((path, wall) => {
      const x = this.screenX(wallX(wall)).toFixed(2);
      const gaps = openings.filter(gap => gap.wall === wall && gap.top > bottom && gap.bottom < top).sort((a, b) => a.bottom - b.bottom);
      let from = bottom; let d = '';
      for (const gap of [...gaps, { bottom: top, top }]) {
        if (gap.bottom > from) d += `M${x} ${this.screenY(from).toFixed(2)}V${this.screenY(gap.bottom).toFixed(2)}`;
        from = Math.max(from, gap.top);
      }
      path.setAttribute('d', d);
    });
  }

  private createGate(gate: Gate): GateView {
    const group = svgElement('g', {});
    this.gateLayer.appendChild(group);
    if (gate.kind === 'pane') {
      // A pane is a row of shards with hairline cracks between them, so it can break apart.
      const face = paneFace(); const width = (face.x2 - face.x1) / SHARDS;
      // A soft halo behind the shards makes the pane read at a glance, even far up the track.
      const glow = svgElement('path', { d: `M${face.x1} 0H${face.x2}`, stroke: PANE, 'stroke-width': 14, opacity: 0.2, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
      group.appendChild(glow);
      const shards = Array.from({ length: SHARDS }, (_, i) => {
        const shard = svgElement('path', { d: `M${face.x1 + i * width + 1.5} 0H${face.x1 + (i + 1) * width - 1.5}`, stroke: PANE, 'stroke-width': 5.5, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
        group.appendChild(shard); return shard;
      });
      return { kind: 'pane', group, glow, shards };
    }
    const line = (exit: boolean) => { const f = deflectorFace(gate, exit); return `M${f.x1} ${f.y1}L${f.x2} ${f.y2}`; };
    const link = svgElement('line', { x1: 0, x2: gate.direction * LANE, y1: 0, y2: 0, stroke: DEFLECTOR, 'stroke-width': 1 });
    const entry = svgElement('path', { d: line(false), stroke: DEFLECTOR, 'stroke-width': 3.5, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
    const exit = svgElement('path', { d: line(true), stroke: DEFLECTOR, 'stroke-width': 2, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
    group.appendChild(link); group.appendChild(entry); group.appendChild(exit);
    return { kind: 'deflector', group, entry, exit, link };
  }

  /** Shards hold still until the break, then fly forward and apart, spinning, and fade. */
  private drawPane(view: PaneView, gate: Gate, engine: RhythmEngine, reduced: boolean): void {
    const broken = gate.id < engine.score;
    const age = engine.time - gate.entry;
    const failed = engine.status === 'gameover' && gate.id === engine.score;
    view.group.setAttribute('opacity', broken || gate.id === engine.score ? '1' : '0.85');
    view.glow.setAttribute('opacity', String(broken ? 0.2 * Math.max(0, 1 - age / 0.1) : failed ? 0.4 : 0.2));
    view.shards.forEach((shard, i) => {
      if (!broken) {
        shard.removeAttribute('transform');
        shard.setAttribute('stroke', failed ? '#efffff' : PANE);
        shard.setAttribute('opacity', '1');
        return;
      }
      const t = Math.min(1, age / SHATTER);
      const spread = (i - (SHARDS - 1) / 2) / ((SHARDS - 1) / 2); // -1 .. 1
      // Shards are knocked ahead (screen up), slower than the arrow, so it passes through them.
      const x = spread * 55 * t;
      const y = -SPEED * 0.45 * age + 18 * t * t;
      const spin = spread * 70 * t + (i % 2 ? 25 : -25) * t;
      const pivot = -LANE / 2 + (i + 0.5) * (LANE / SHARDS);
      shard.setAttribute('transform', reduced ? '' : `translate(${x} ${y}) rotate(${spin} ${pivot} 0)`);
      shard.setAttribute('stroke', age < 0.06 ? '#efffff' : PANE);
      shard.setAttribute('opacity', String(Math.max(0, 1 - t) ** 1.5));
    });
  }

  draw(engine: RhythmEngine, held: Held): void {
    const reduced = this.reducedMotion.matches;
    // Ease the hold lean in wall-clock time so it also responds while ready or paused.
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastDraw) / 1000));
    this.lastDraw = now;
    const target = engine.status === 'gameover' ? 0 : heldDirection(held);
    this.lean = reduced ? target : this.lean + (target - this.lean) * -Math.expm1(-dt / 0.05);
    // The buzz shake ramps in quickly; it runs on run time while playing, wall-clock otherwise.
    const buzzTarget = engine.status === 'gameover' ? 0 : isBuzzing(held) ? 1 : 0;
    this.buzz = reduced ? buzzTarget : this.buzz + (buzzTarget - this.buzz) * -Math.expm1(-dt / 0.03);
    const clock = engine.status === 'running' ? engine.time : now / 1000;
    const motion = sampleMotion(engine, held, reduced, this.lean, this.buzz, clock);
    this.cameraX = motion.cameraX;
    this.cameraY = engine.status === 'ready' ? 420 : engine.y + motion.cameraY;
    for (const gate of engine.gates) this.known.set(gate.id, gate);
    for (const [id, gate] of this.known) {
      if (this.screenY(gate.y + LANE) <= this.height + 10) continue;
      this.known.delete(id);
      const view = this.groups.get(id);
      if (view) { view.group.remove(); this.groups.delete(id); }
    }
    this.drawWalls();
    for (const gate of this.known.values()) {
      let view = this.groups.get(gate.id);
      if (!view) { view = this.createGate(gate); this.groups.set(gate.id, view); }
      const y = this.screenY(gate.y);
      view.group.setAttribute('transform', `translate(${this.screenX(gate.from * LANE)} ${y}) scale(${this.scale})`);
      const reach = LANE * this.scale;
      view.group.setAttribute('visibility', y < -reach || y > this.height + reach ? 'hidden' : 'visible');
      if (view.kind === 'pane') { this.drawPane(view, gate, engine, reduced); continue; }
      const entered = gate.id < engine.score || (gate.id === engine.score && engine.phase === 'lateral');
      const completed = gate.id < engine.score;
      view.group.setAttribute('opacity', completed ? String(0.18 + 0.82 * Math.max(0, 1 - (engine.time - gate.exit) / 0.25)) : gate.id === engine.score ? '1' : '0.48');
      view.link.setAttribute('opacity', entered && !completed ? '0.36' : '0.12');
      for (const isExit of [false, true]) {
        const face = isExit ? view.exit : view.entry;
        const age = engine.time - (isExit ? gate.exit : gate.entry);
        const hit = (isExit ? completed : entered) && age >= 0 && age < IMPACT_DURATION;
        const strength = hit ? Math.exp(-age / 0.055) : 0;
        const flex = reduced || !hit ? 0 : (isExit ? 1 : -1) * 2.5 * Math.sin(Math.min(1, age / 0.12) * Math.PI) * Math.exp(-age / 0.065);
        face.setAttribute('transform', `translate(${gate.direction * flex} ${flex})`);
        face.setAttribute('stroke', strength > 0.18 ? '#efffff' : DEFLECTOR);
        face.setAttribute('stroke-width', String((isExit ? 2 : 3.5) + strength * 2));
        // Only the upcoming deflector dims its exit face; the rest show both faces alike.
        face.setAttribute('opacity', String(isExit && gate.id === engine.score && !entered ? 0.65 : 1));
      }
    }
    const playerY = engine.status === 'ready' ? this.height * 0.75 : this.screenY(engine.y);
    const bodyScale = this.scale;
    this.player.setAttribute('transform', `translate(${this.screenX(engine.x)} ${playerY}) rotate(${motion.angle}) scale(${bodyScale * motion.scaleX} ${bodyScale * motion.scaleY})`);
    this.body.setAttribute('fill', engine.status === 'gameover' ? '#f05bdd' : motion.energy > 0.6 ? '#efffff' : '#b6f8ff');
    if (engine.status === 'running' && this.points.at(-1)?.time !== engine.time) this.points.push({ x: engine.x, y: engine.y, time: engine.time });
    this.points = this.points.filter(point => point.time >= engine.time - (reduced ? 0.07 : 0.14));
    const trailPoints = this.points.map(point => `${this.screenX(point.x)},${this.screenY(point.y)}`).join(' ');
    this.trail.setAttribute('points', trailPoints); this.trailCore.setAttribute('points', trailPoints);
    this.trail.setAttribute('opacity', String(reduced ? 0 : 0.06 + 0.08 * motion.energy));
    this.trailCore.setAttribute('opacity', String(0.22 + 0.18 * motion.energy));
    this.drawImpacts(engine, reduced);
    this.drawSparks(engine, held, motion.angle, engine.status === 'paused' ? 0 : dt, reduced);
    this.leftHint.dataset.held = String(held.left); this.rightHint.dataset.held = String(held.right);
  }

  /**
   * Faint streaks for held input. Drifting sprays them from the arrow's tail, out to
   * the side away from the lean, like a sliding car; buzzing throws short ones off
   * both wing tips. They live in world space, so the arrow pulls away from them.
   */
  private drawSparks(engine: RhythmEngine, held: Held, angle: number, dt: number, reduced: boolean): void {
    this.sparkClock += dt;
    const now = this.sparkClock;
    const emitting = !reduced && dt > 0 && engine.status !== 'gameover';
    const direction = heldDirection(held);
    const buzzing = isBuzzing(held);
    // On the title screen the arrow stands still, so sparks get a backward drift to stream.
    const flow = engine.status === 'running' ? 0 : -SPEED * 0.6;
    const arrowX = engine.x;
    const arrowY = engine.status === 'ready' ? this.cameraY : engine.y;
    const a = angle * Math.PI / 180;
    // A point in the arrow's own drawing frame (y down, tip at -19.5), in world units.
    const at = (px: number, py: number) => ({ x: arrowX + px * Math.cos(a) - py * Math.sin(a), y: arrowY - (px * Math.sin(a) + py * Math.cos(a)) });
    if (emitting && (direction !== 0 || buzzing)) {
      this.sparkDebt += (buzzing ? BUZZ_SPARKS : DRIFT_SPARKS) * dt;
      while (this.sparkDebt >= 1) {
        this.sparkDebt--;
        if (buzzing) {
          const side = Math.random() < 0.5 ? -1 : 1;
          const origin = at(side * 13.5, 15);
          this.spawnSpark(origin.x, origin.y, side * (90 + Math.random() * 150), (Math.random() - 0.5) * 120 - 40 + flow, 0.1 + Math.random() * 0.07, 4 + Math.random() * 4, 0.5, Math.random() < 0.5 ? PANE : '#efffff', now);
        } else {
          const origin = at(-direction * 6, 10);
          this.spawnSpark(origin.x, origin.y, -direction * (50 + Math.random() * 110), -(30 + Math.random() * 90) + flow, 0.18 + Math.random() * 0.12, 6 + Math.random() * 6, 0.4, '#b6f8ff', now);
        }
      }
    } else this.sparkDebt = 0;
    const velocity = engine.status === 'running' ? engine.velocity : { x: 0, y: 0 };
    const drag = Math.exp(-dt / 0.2);
    this.sparks = this.sparks.filter(spark => {
      const age = now - spark.born;
      if (age >= spark.life) { spark.line.setAttribute('visibility', 'hidden'); this.spareLines.push(spark.line); return false; }
      spark.x += spark.vx * dt; spark.y += spark.vy * dt;
      spark.vx *= drag; spark.vy *= drag;
      // Streak along the spark's motion as seen from the arrow (the camera follows it).
      const rx = spark.vx - velocity.x; const ry = spark.vy - velocity.y;
      const speed = Math.hypot(rx, ry) || 1;
      const remaining = 1 - age / spark.life;
      const length = spark.length * (0.4 + 0.6 * remaining);
      spark.line.setAttribute('x1', this.screenX(spark.x).toFixed(1)); spark.line.setAttribute('y1', this.screenY(spark.y).toFixed(1));
      spark.line.setAttribute('x2', this.screenX(spark.x - (rx / speed) * length).toFixed(1)); spark.line.setAttribute('y2', this.screenY(spark.y - (ry / speed) * length).toFixed(1));
      spark.line.setAttribute('opacity', String(spark.peak * remaining));
      return true;
    });
  }

  private spawnSpark(x: number, y: number, vx: number, vy: number, life: number, length: number, peak: number, color: string, now: number): void {
    const line = this.spareLines.pop() ?? this.sparkLayer.appendChild(svgElement('line', { 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }));
    line.setAttribute('stroke', color); line.setAttribute('visibility', 'visible');
    this.sparks.push({ x, y, vx, vy, born: now, life, length, peak, line });
  }

  private drawImpacts(engine: RhythmEngine, reduced: boolean): void {
    this.flashes = this.flashes.filter(flash => {
      const { event, group, face, sparks } = flash;
      const age = event.type === 'failure' ? (performance.now() - flash.failureAt) / 1000 : engine.time - event.time;
      const duration = event.type === 'failure' ? 0.26 : IMPACT_DURATION;
      if (age >= duration) { group.remove(); return false; }
      // Faces pass through the turn point, so that is where the flash sits on the face.
      group.setAttribute('transform', `translate(${this.screenX(event.x)} ${this.screenY(event.y)}) scale(${this.scale})`);
      const remaining = Math.max(0, 1 - age / duration);
      face.setAttribute('opacity', String(Math.pow(remaining, 3)));
      face.setAttribute('stroke', event.type === 'failure' ? DEFLECTOR : '#efffff');
      sparks.forEach((spark, i) => {
        // A small fan on the reflected side of the surface, not a radial burst; a break fans
        // forward and wider, and a crash into a pane bounces back down the lane.
        const base = event.type === 'exit' || event.type === 'break' ? -Math.PI / 2
          : event.direction === 0 ? Math.PI / 2 : event.direction === 1 ? 0 : Math.PI;
        const angle = base + (i - 2) * (event.type === 'break' ? 0.55 : 0.32);
        const distance = 4 + age * (105 + (i % 3) * 48);
        const length = (5 + (i % 3) * 3) * remaining;
        spark.setAttribute('x1', String(Math.cos(angle) * distance)); spark.setAttribute('y1', String(Math.sin(angle) * distance));
        spark.setAttribute('x2', String(Math.cos(angle) * (distance + length))); spark.setAttribute('y2', String(Math.sin(angle) * (distance + length)));
        spark.setAttribute('opacity', String(reduced ? 0 : remaining * remaining * (event.type === 'exit' ? 0.6 : 0.9)));
      });
      return true;
    });
  }

  dispose(): void { this.resizeObserver.disconnect(); }
}
