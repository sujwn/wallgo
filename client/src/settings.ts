import { cleanName, DEFAULT_SIZE, GRID_SIZES, guestName } from '../../shared/src/index.ts';
import type { Difficulty, GridSize, PlayerCount } from '../../shared/src/index.ts';
import { detectLanguage, LANGUAGES } from './i18n/index.ts';
import type { Language } from './i18n/index.ts';

export type Theme = 'dark' | 'light';

export const BOARD_STYLES = ['classic', 'basic', 'glossy', 'white', 'black'] as const;
export type BoardStyle = (typeof BOARD_STYLES)[number];
export const BOARD_CHOICES = [...BOARD_STYLES, 'random'] as const;
export type BoardChoice = (typeof BOARD_CHOICES)[number];

/** The board style for the next match. Random always brings another one than the last. */
export function nextBoard(choice: BoardChoice, last: BoardStyle | null, random: () => number = Math.random): BoardStyle {
  if (choice !== 'random') return choice;
  const others = BOARD_STYLES.filter((style) => style !== last);
  return others[Math.floor(random() * others.length)]!;
}

/** The last game set up against bots. */
export interface BotSetup {
  readonly players: PlayerCount;
  readonly size: GridSize;
  readonly level: Difficulty;
  /** Your place in the turn order, from 0. */
  readonly side: number | 'random';
  readonly undo: boolean;
}

/** The last game set up for people sharing this device. */
export interface LocalSetup {
  readonly players: PlayerCount;
  readonly size: GridSize;
  readonly undo: boolean;
}

export interface Settings {
  /** The display name. Only a label, not an identity. */
  readonly name: string;
  /** How the board and the pieces look on this device. Nobody else sees it, not even in an online game. */
  readonly board: BoardChoice;
  readonly language: Language;
  readonly sound: boolean;
  readonly theme: Theme;
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  readonly setup: BotSetup;
  readonly local: LocalSetup;
  /** The places in the turn order that Random has given out lately; see drawPlace. */
  readonly places: readonly number[];
}

/** What the browser prefers, for anything the player has not chosen. */
interface System {
  readonly languages: readonly string[];
  readonly reducedMotion: boolean;
  readonly random?: () => number;
}

/** Guests used to have shorter names. Nobody chose those, so they are replaced. */
const OLD_GUEST = /^guest-[a-z0-9]{3}$/;

/** Reads saved settings. Anything missing, broken or out of date becomes its default. */
export function readSettings(saved: string | null, system: System): Settings {
  let data: Record<string, unknown> = {};
  try {
    data = asRecord(JSON.parse(saved ?? '{}'));
  } catch {
    // Unreadable data counts as none.
  }
  const setup = asRecord(data['setup']);
  const local = asRecord(data['local']);
  const places = data['places'];
  const pick = <T>(value: unknown, allowed: readonly T[], otherwise: T): T =>
    allowed.includes(value as T) ? (value as T) : otherwise;
  const flag = (value: unknown, otherwise: boolean) => pick(value, [true, false], otherwise);

  const count = (value: unknown) => pick<PlayerCount>(value, [2, 3, 4], 2);
  const size = (value: unknown) => pick<GridSize>(value, GRID_SIZES, DEFAULT_SIZE);
  const players = count(setup['players']);
  return {
    name: (typeof data['name'] === 'string' && !OLD_GUEST.test(data['name']) && cleanName(data['name'])) || guestName(system.random),
    board: pick<BoardChoice>(data['board'], BOARD_CHOICES, 'classic'),
    language: pick(data['language'], Object.keys(LANGUAGES) as Language[], detectLanguage(system.languages)),
    sound: flag(data['sound'], true),
    theme: pick<Theme>(data['theme'], ['light', 'dark'], 'light'),
    reducedMotion: flag(data['reducedMotion'], system.reducedMotion),
    highContrast: flag(data['highContrast'], false),
    setup: {
      players,
      size: size(setup['size']),
      level: pick<Difficulty>(setup['level'], ['easy', 'medium', 'hard'], 'medium'),
      side: pick<number | 'random'>(setup['side'], ['random', ...Array.from({ length: players }, (_, i) => i)], 0),
      undo: flag(setup['undo'], true),
    },
    local: { players: count(local['players']), size: size(local['size']), undo: flag(local['undo'], true) },
    places: Array.isArray(places) && places.every((place) => [0, 1, 2, 3].includes(place)) ? places : [],
  };
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const KEY = 'wallgo.settings';

/** The player's settings, remembered on this device. */
export class SettingsStore {
  private value: Settings;
  private readonly listeners: ((settings: Settings) => void)[] = [];

  constructor() {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      // Storage can be blocked; the game works without it.
    }
    this.value = readSettings(saved, {
      languages: navigator.languages,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    // A guest keeps the same name on the next visit. Everything else goes on following the browser.
    if (!saved) this.save({ name: this.value.name });
    else if (!saved.includes(JSON.stringify(this.value.name))) this.save(this.value);
  }

  get current(): Settings {
    return this.value;
  }

  change(changes: Partial<Settings>): void {
    this.value = { ...this.value, ...changes };
    this.save(this.value);
    for (const listener of this.listeners) listener(this.value);
  }

  private save(settings: Partial<Settings>): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // Not saved, but still in force until the page closes.
    }
  }

  onChange(listener: (settings: Settings) => void): void {
    this.listeners.push(listener);
  }
}
