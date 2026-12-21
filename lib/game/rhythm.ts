/**
 * Gate rhythm, counted in fours.
 *
 * The grid is eighth notes ("steps"): 2 per beat, 8 per bar of 4/4, and bars
 * group into 4-bar phrases. Each phrase plays a groove as A B A, then a fill in
 * bar 4 that drives into the next phrase's downbeat. Grooves are 2-bar figures
 * borrowed loosely from drum and clave patterns, ordered from on-beat and sparse
 * to syncopated and dense. Every hit lands on the grid, so every gate is on
 * the beat or the "and" between beats, never at an arbitrary time.
 *
 * Each hit has a voice, like a drum kit: kicks become deflectors (slanted, you
 * turn), and snares on the backbeat (beats 2 and 4) become panes (flat, you
 * buzz through). The opening phrases are all kick; snares join from tier 1, and
 * a repeated bar keeps its voicing so A B A still sounds like A B A.
 */

export const STEPS_PER_BEAT = 2;
export const STEPS_PER_BAR = 8;
export const BARS_PER_PHRASE = 4;
export const STEPS_PER_PHRASE = STEPS_PER_BAR * BARS_PER_PHRASE;
/** One beat: room for the half-beat transfer plus a half-beat approach. */
export const MIN_STEPS = 2;
/** Phrases spent at each tier before the next one opens. */
export const PHRASES_PER_TIER = 2;
/** Backbeat positions within a bar (beats 2 and 4), where snares can fall. */
export const BACKBEAT: readonly number[] = [2, 6];
/** Chance that a backbeat hit is voiced as a snare, by tier. */
export const SNARE_CHANCE: readonly number[] = [0, 0.5, 0.55, 0.6, 0.65];

export type Voice = 'kick' | 'snare';
export type Hit = Readonly<{ step: number; voice: Voice }>;

/** Step positions within one bar: 0 = beat 1, 1 = "1 and", 2 = beat 2, ... */
type Bar = readonly number[];
type Groove = Readonly<{ name: string; bars: readonly [Bar, Bar] }>;

const groove = (name: string, a: Bar, b: Bar = a): Groove => ({ name, bars: [a, b] });

/** Index = difficulty tier. */
export const GROOVES: readonly (readonly Groove[])[] = [
  // Tier 0: on the strong beats.
  [groove('half time', [0, 4]), groove('one, then one-three', [0], [0, 4]), groove('one and four', [0, 6])],
  // Tier 1: backbeats and fuller quarter notes.
  [groove('backbeat answer', [0, 4], [2, 6]), groove('three quarters', [0, 2, 4], [0, 4]), groove('push to four', [0, 4, 6], [0, 4])],
  // Tier 2: first syncopation.
  [groove('charleston', [0, 3], [0, 4]), groove('tresillo', [0, 3, 6], [0, 4]), groove('four on the floor', [0, 2, 4, 6], [0, 4])],
  // Tier 3: clave.
  [groove('son clave 3-2', [0, 3, 6], [2, 4]), groove('rumba clave 3-2', [0, 3, 7], [2, 4]), groove('son clave 2-3', [2, 4], [0, 3, 6])],
  // Tier 4: dense and off the beat.
  [groove('driving tresillo', [0, 2, 4, 6], [0, 3, 6]), groove('offbeat run', [1, 3, 5, 7], [1, 3, 5]), groove('displaced clave', [1, 4, 6], [0, 3, 6])],
];

/** Bar-4 fills by tier; each leads into the next phrase's downbeat. */
export const FILLS: readonly (readonly Bar[])[] = [
  [[0, 4, 6], [0, 2, 4]],
  [[0, 2, 4, 6], [0, 4, 6]],
  [[0, 2, 4, 6], [0, 3, 6], [2, 4, 6]],
  [[0, 3, 6], [1, 3, 6], [0, 2, 5]],
  [[1, 3, 5], [0, 2, 4, 6], [1, 3, 6]],
];

export const tierFor = (phrase: number): number => Math.min(GROOVES.length - 1, Math.floor(phrase / PHRASES_PER_TIER));

/** Yields voiced hits on absolute grid steps, a phrase at a time, with at least MIN_STEPS between hits. */
export class RhythmPattern {
  private queue: Hit[] = [];
  private phrase = 0;
  private last = -Infinity;
  private random: () => number;

  constructor(random: () => number) { this.random = random; }

  next(): Hit {
    while (!this.queue.length) this.composePhrase();
    return this.queue.shift()!;
  }

  private pick<T>(items: readonly T[]): T { return items[Math.floor(this.random() * items.length)]; }

  private composePhrase(): void {
    const tier = tierFor(this.phrase);
    // Mostly the current tier, sometimes an easier groove for breathing room.
    const grooveTier = tier > 0 && this.random() < 0.3 ? Math.floor(this.random() * tier) : tier;
    const { bars } = this.pick(GROOVES[grooveTier]);
    const distinct: Bar[] = [bars[0], bars[1], this.pick(FILLS[tier])];
    // Voice each distinct bar once, so the A repeat keeps its snares.
    const snares = distinct.map(bar => new Set(bar.filter(position => BACKBEAT.includes(position) && this.random() < SNARE_CHANCE[tier])));
    const origin = this.phrase * STEPS_PER_PHRASE;
    [0, 1, 0, 2].forEach((which, index) => {
      for (const position of distinct[which]) {
        const step = origin + index * STEPS_PER_BAR + position;
        if (step - this.last < MIN_STEPS) continue;
        this.queue.push({ step, voice: snares[which].has(position) ? 'snare' : 'kick' }); this.last = step;
      }
    });
    this.phrase++;
  }
}
