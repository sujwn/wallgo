import { Color, LinearSRGBColorSpace } from 'three';

/** Design tokens as the 3D board needs them. styles/tokens.css is the only place they are defined. */
export interface BoardColours {
  readonly ink: string;
  /** Wood and glossy are an object on a table, with light and shadows. The others are flat, like a screen: see board/display.ts and board/basic.ts. */
  readonly finish: 'wood' | 'glossy' | 'display' | 'basic';
  readonly tile: string;
  readonly groove: string;
  readonly rim: string;
  readonly label: string;
  readonly edge: string;
  /** The dots on the walls of a flat board. */
  readonly dot: string;
  readonly pale: string;
  readonly halo: string;
  /** Width of the outline round flat pieces, in cells. */
  readonly outline: number;
  /** What a captured cell of a solid board has under the player's colour. */
  readonly heldOn: string;
  /** From 0 to 1; see tokens.css. */
  readonly heldShare: number;
  readonly reachShare: number;
  readonly players: readonly string[];
}

export interface Motion {
  /** Milliseconds per cell a stone moves. */
  readonly step: number;
  readonly slam: number;
  readonly nudge: number;
  /** Milliseconds between two cells of a territory filling up. */
  readonly fill: number;
}

const read = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function milliseconds(name: string): number {
  const value = read(name);
  // The build may shorten "140ms" to ".14s".
  return parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
}

const share = (name: string): number => parseFloat(read(name)) / 100;

export const readColours = (): BoardColours => ({
  ink: read('--ink'),
  finish: read('--finish') as BoardColours['finish'],
  tile: read('--tile'),
  groove: read('--groove'),
  rim: read('--rim'),
  label: read('--label'),
  edge: read('--edge'),
  dot: read('--dot'),
  pale: read('--pale'),
  halo: read('--halo'),
  outline: parseFloat(read('--outline')),
  heldOn: read('--held-on'),
  heldShare: share('--held-share'),
  reachShare: share('--reach-share'),
  players: [1, 2, 3, 4].map((n) => read(`--player-${n}`)),
});

/** One colour with some of another in it. */
export const mix = (colour: string, other: string, share: number): string =>
  '#' + srgb(colour).lerp(srgb(other), share).getHexString(LinearSRGBColorSpace);
/** Read as plain numbers, so that colours mix here as they do in the style sheets. */
const srgb = (colour: string): Color => new Color().setStyle(colour, LinearSRGBColorSpace);

export const readFont = (): string => read('--font');

export const readMotion = (): Motion => ({
  step: milliseconds('--motion-step'),
  slam: milliseconds('--motion-slam'),
  nudge: milliseconds('--motion-nudge'),
  fill: milliseconds('--motion-fill'),
});
