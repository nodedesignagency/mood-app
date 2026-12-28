import { InterTight_300Light } from '@expo-google-fonts/inter-tight/300Light';
import { InterTight_500Medium } from '@expo-google-fonts/inter-tight/500Medium';

/** Tokens for the Stride screen. Measured from the reference at 393pt wide. */

export const STRIDE_FONTS = { InterTight_300Light, InterTight_500Medium };

export const STRIDE = {
  paper: '#FDFDFB',
  ink: '#14110E',
  muted: '#7A776F',
  rail: '#E0DED9',
  /** Loose dots: the empty track, the ground, the trail behind the legs. */
  dot: '#A9A7A1',
  dash: '#3B3A37',
} as const;

/**
 * Everything on this screen sits on one grid: 60 columns across the phone, at
 * the same cell size in the horse and in the slider. The gutter is three
 * cells, which is what lines the slider's tiles up with the horse's.
 */
export const COLS = 60;
export const GUTTER_COLS = 3;
export const CELL_ASPECT = 1.47;

/** Tile faces, dark → light. The coat runs warm; the points run cool grey. */
export const COAT_RAMP = [
  '#41362D',
  '#5E4F42',
  '#7A6859',
  '#94806F',
  '#A99686',
  '#BBAA9B',
  '#C8BBB0',
  '#CFC9C8',
] as const;
export const DARK_RAMP = [
  '#262627',
  '#343435',
  '#454547',
  '#5A5A5E',
  '#78787E',
  '#A2A2A9',
] as const;
/** The odd tile that caught the wrong light. About one in seventy. */
export const TINTS = ['#C48D97', '#79B29D', '#96A3C6', '#C99B73'] as const;

/** Densest first, so the glyph carries the shading as well as the tile. */
export const GLYPHS = [':', '%', '8', '#', 'X', '$', 't', '%'] as const;

export const MIN_AMOUNT = 5;
export const MAX_AMOUNT = 500;
export const STEP_AMOUNT = 5;
/** A haptic tick each time the amount crosses one of these. */
export const DETENT_AMOUNT = 25;
export const DEFAULT_AMOUNT = 300;

/**
 * Track position → dollars.
 *
 * Quadratic, not linear: the difference between $10 and $20 a month matters
 * more than the one between $410 and $420, so small amounts get more track.
 */
export function amountAt(u: number): number {
  'worklet';
  const c = u < 0 ? 0 : u > 1 ? 1 : u;
  const raw = MIN_AMOUNT + (MAX_AMOUNT - MIN_AMOUNT) * c * c;
  return Math.round(raw / STEP_AMOUNT) * STEP_AMOUNT;
}

export function trackAt(amount: number): number {
  'worklet';
  const t = (amount - MIN_AMOUNT) / (MAX_AMOUNT - MIN_AMOUNT);
  return Math.sqrt(t < 0 ? 0 : t > 1 ? 1 : t);
}

/** "$3,600". Written out because Intl is not available inside a worklet. */
export function dollars(value: number): string {
  'worklet';
  const n = Math.round(value);
  if (n < 1000) return `$${n}`;
  const rest = n % 1000;
  const pad = rest < 10 ? '00' : rest < 100 ? '0' : '';
  return `$${Math.floor(n / 1000)},${pad}${rest}`;
}
