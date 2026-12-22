/**
 * The backing track, as data.
 *
 * It is deliberately incomplete: a pulse, a drone and, as sections open, bass and
 * metal, all in even subdivisions. The groove itself (the kicks and snares of
 * `rhythm.ts`) is never played here. Those notes only sound when the player hits
 * a deflector or breaks a pane, so clean play is what completes the beat.
 */
import { BARS_PER_PHRASE, STEPS_PER_BAR } from './rhythm.ts';
import { SECTION_STEPS } from './theme.ts';

export const LEAD_IN_STEPS = STEPS_PER_BAR;
/** D1, in hertz. Roots are semitones above it. */
export const TONIC = 36.708;
export type Voice = 'count' | 'pulse' | 'bass' | 'hat' | 'shaker' | 'ride' | 'riser' | 'drop';
/** `offset` is in steps, for notes between eighths; `semitone` is above TONIC. */
export type Note = Readonly<{ voice: Voice; level: number; offset?: number; semitone?: number }>;

const ROOTS: readonly number[] = [0, -2, 3, -4, 0, 5];
/** Bar 4 of each phrase leans a semitone up, and resolves on the next downbeat. */
const TENSION = 1;
const BASS_LINE: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0];
const BASS_LEAPS: readonly number[] = [0, 0, 12, 0, 0, 0, 12, 0];

const sectionOf = (step: number) => Math.max(0, Math.floor(step / SECTION_STEPS));
/** The root under a step, in semitones above TONIC. */
export function rootAt(step: number): number {
  const bar = Math.floor(Math.max(0, step) / STEPS_PER_BAR);
  return ROOTS[sectionOf(step) % ROOTS.length] + (bar % BARS_PER_PHRASE === BARS_PER_PHRASE - 1 ? TENSION : 0);
}
/** How far the drone's filter is open, 0 to 1: it rises through each phrase and with each section. */
export function opennessAt(step: number): number {
  const phrase = STEPS_PER_BAR * BARS_PER_PHRASE;
  const within = (Math.max(0, step) % phrase) / phrase;
  return Math.min(1, 0.15 + 0.13 * Math.min(4, sectionOf(step)) + 0.3 * within);
}

/** Notes starting on a step, counted from the first bar after the lead-in (negative during it). */
export function backing(step: number): Note[] {
  const position = ((step % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR;
  const onBeat = position % 2 === 0;
  const notes: Note[] = [];
  if (step < 0) {
    if (onBeat) notes.push({ voice: 'count', level: step === -2 ? 1 : 0.7 }, { voice: 'pulse', level: 0.6 });
    return notes;
  }
  const section = sectionOf(step);
  const intoSection = step % SECTION_STEPS;
  if (section > 0 && intoSection === 0) notes.push({ voice: 'drop', level: 1 });
  if (intoSection === SECTION_STEPS - STEPS_PER_BAR) notes.push({ voice: 'riser', level: 1 });
  if (onBeat) notes.push({ voice: 'pulse', level: position === 0 ? 1 : 0.7 });
  if (section >= 1) {
    const line = section >= 3 ? BASS_LEAPS : BASS_LINE;
    notes.push({ voice: 'bass', level: position === 0 ? 1 : onBeat ? 0.8 : 0.6, semitone: rootAt(step) + line[position] });
  }
  if (section >= 2 && !onBeat) notes.push({ voice: 'hat', level: 1 });
  if (section >= 3) notes.push({ voice: 'shaker', level: 0.7, offset: 0.5 });
  if (section >= 4 && onBeat) notes.push({ voice: 'ride', level: position === 0 ? 1 : 0.7 });
  return notes;
}
