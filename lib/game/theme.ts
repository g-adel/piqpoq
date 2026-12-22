/**
 * The scene is black, and everything visible is a light or is lit by one.
 *
 * The lights are coloured like gas tubes, and each colour means one thing: neon
 * (orange-red) is an edge you must hit, argon (pale blue) is a pane you must buzz
 * through, and krypton (white) is you. Rails and other structure are the same tubes
 * barely powered.
 *
 * A run is split into sections of PHRASES_PER_TIER phrases, the same span as a
 * rhythm tier. Colours never change; each section turns the voltage up one level.
 */
import { LEAD_IN, STEP } from './engine.ts';
import { PHRASES_PER_TIER, STEPS_PER_PHRASE } from './rhythm.ts';
import type { Exposure, RGB } from './stage.ts';

export const SECTION_STEPS = STEPS_PER_PHRASE * PHRASES_PER_TIER;
export const SECTION = SECTION_STEPS * STEP;
/** The section playing at a run time; the lead-in belongs to the first. */
export const sectionAt = (time: number): number => Math.max(0, Math.floor((time - LEAD_IN) / SECTION + 1e-9));
/** Run time of a section's downbeat. */
export const sectionStart = (section: number): number => LEAD_IN + section * SECTION;
/** Sections until everything is at full strength. */
export const TOP_LEVEL = 4;
/** 0 in the opening section, 1 from section TOP_LEVEL on. */
export const intensityAt = (section: number): number => Math.min(section, TOP_LEVEL) / TOP_LEVEL;

/** #rrggbb to linear light. */
export function linear(hex: string): RGB {
  const channel = (i: number) => { const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return [channel(0), channel(1), channel(2)];
}
export const scale = ([r, g, b]: RGB, by: number): RGB => [r * by, g * by, b * by];
export const add = (a: RGB, b: RGB): RGB => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** 0 is `a`, 1 is `b`. */
export const blend = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Each gas: the colour it throws, and the paler colour at the middle of the tube. */
export const NEON = { glow: linear('#ff3410'), core: linear('#ff8450') } as const;
export const ARGON = { glow: linear('#4a8dff'), core: linear('#d3e4ff') } as const;
export const KRYPTON = { glow: linear('#e9eef8'), core: linear('#ffffff') } as const;
/** Structure: unpowered glass, faintly cool. */
export const GLASS = { glow: linear('#a9b8d0'), core: linear('#dfe7f5') } as const;
export type Gas = Readonly<{ glow: RGB; core: RGB }>;

/** The colours of hot metal, from cold to white hot, as [temperature, light]. Brightness is part of the colour. */
const INCANDESCENCE: readonly (readonly [number, RGB])[] = [[0, [0, 0, 0]], [0.22, [0.1, 0.004, 0]], [0.45, [0.62, 0.04, 0.004]], [0.7, [1.6, 0.3, 0.035]], [1, [2.7, 1.45, 0.55]]];
/** Light given off at a temperature, 0 to 1. Everything that heats up cools back along this one ramp. */
export function incandescent(temperature: number): RGB {
  const t = Math.max(0, Math.min(1, temperature));
  const i = Math.max(1, INCANDESCENCE.findIndex(([at]) => t <= at));
  const [from, a] = INCANDESCENCE[i - 1]; const [to, b] = INCANDESCENCE[i];
  return blend(a, b, (t - from) / (to - from));
}

/** Another light's colour as it heats: white goes through amber to orange. Adding red to white instead would turn it pink. */
export function warmed([r, g, b]: RGB, temperature: number): RGB {
  const t = Math.max(0, Math.min(1, temperature));
  return [r * (1 + 0.5 * t), g * (1 - 0.5 * t), b * (1 - 0.93 * t)];
}

/** How brightly each thing burns, as [opening section, full voltage]. */
const POWER = {
  /** The string to hit now, and the ones after it. */
  edge: [1.9, 2.9], waiting: [0.5, 0.85],
  /** The automatic second string of a turn, before and as it is struck. */
  exit: [0.4, 0.58], exitStruck: [1.5, 2.1],
  pane: [1.2, 1.8], paneWaiting: [0.5, 0.75],
  arrow: [1.15, 1.6], trail: [0.5, 0.8],
  /** Rails at rest, and between the arrow and its next gate. */
  rail: [0.05, 0.08], reach: [0.3, 0.5],
  /** Light spilling from the rails onto a lane's floor, at the rail. */
  floor: [0.011, 0.016], backdrop: [0.02, 0.045],
} as const;
export type Power = Readonly<Record<keyof typeof POWER, number>>;
export const POWERS: readonly Power[] = Array.from({ length: TOP_LEVEL + 1 }, (_, level) => Object.fromEntries(
  Object.entries(POWER).map(([role, [from, to]]) => [role, from + (to - from) * intensityAt(level)]),
) as Power);
export const powerAt = (section: number): Power => POWERS[Math.min(section, TOP_LEVEL)];

/** How much light a lane's floor and an unlit solid reflect. Gutters and everything outside the lanes reflect nothing. */
export const SURFACE = { floor: linear('#34373e'), body: linear('#c9ced6') } as const;
export const EXPOSURE: Exposure = { halo: 0.34, bounce: 1.25, ambient: 0 };

/** What a light looks like on screen, ignoring its halo: the same curve as the stage, as #rrggbb. */
export function display(light: RGB): string {
  return `#${light.map(value => {
    const c = 1 - Math.exp(-value);
    return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0');
  }).join('')}`;
}
/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => { const [r, g, blue] = linear(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * blue; };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
