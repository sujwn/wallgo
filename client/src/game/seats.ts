import type { Difficulty, PlayerId, RoomMessage } from '../../../shared/src/index.ts';
import { currentLanguage, t } from '../i18n/index.ts';
import type { BotSetup } from '../settings.ts';

/** Who sits at a place at the table. */
export interface Seat {
  /**
   * A person at this device, a person at another one (who may have lost the
   * connection), or a bot of some strength.
   */
  readonly kind: 'human' | 'remote' | 'away' | Difficulty;
  /** The display name of someone online or playing alone. Bots and people sharing a device have none. */
  readonly name: string;
}

export const isBot = (seat: Seat): seat is Seat & { kind: Difficulty } =>
  seat.kind !== 'human' && seat.kind !== 'remote' && seat.kind !== 'away';

/** The seats of an online room, seen from one of them. */
export const onlineSeats = ({ seats, names }: Pick<RoomMessage, 'seats' | 'names'>, yours: PlayerId): Seat[] =>
  seats.map((status, player) => ({
    kind: player === yours ? 'human' : status === 'bot' ? 'medium' : status === 'away' ? 'away' : 'remote',
    name: names[player] ?? '',
  }));

/**
 * Draws a random place in the turn order. Every place comes up once before any
 * comes back, as people take a streak of the same one for a mistake. Takes the
 * places drawn so far and returns them with the new one at the end.
 */
export function drawPlace(players: number, drawn: readonly number[], random: () => number = Math.random): readonly number[] {
  const places = Array.from({ length: players }, (_, place) => place);
  const had = drawn.filter((place) => place < players);
  const left = places.filter((place) => !had.includes(place));
  const [from, before] = left.length > 0 ? [left, had] : [places, []];
  return [...before, from[Math.floor(random() * from.length)]!];
}

/** Who sits where in a game against bots, with you at the given place. */
export function botSeats({ players, level }: Pick<BotSetup, 'players' | 'level'>, place: number, name: string): Seat[] {
  return Array.from({ length: players }, (_, player) => (player === place ? { kind: 'human', name } : { kind: level, name: '' }));
}

/** People sharing this device, called Player 1, 2 and so on. */
export const localSeats = (players: number): Seat[] => Array.from({ length: players }, () => ({ kind: 'human', name: '' }));

export function seatName(seats: readonly Seat[], player: number): string {
  const seat = seats[player]!;
  if (isYou(seats, player)) return t('you');
  if (!isBot(seat)) return seat.name || t('playerNumbered', { n: player + 1 });
  if (seats.filter(isBot).length === 1) return t('bot');
  return t('botNumbered', { n: seats.slice(0, player + 1).filter(isBot).length });
}

/** Several names in a row, as the language does it: "You, Bot 1 and Bot 2". */
export const seatNames = (seats: readonly Seat[], players: readonly number[]): string =>
  joinNames(players.map((player) => seatName(seats, player)));

/** Korean gets plain commas, because the word the browser puts before the last name is stiff in a game. */
export const joinNames = (names: readonly string[]): string =>
  currentLanguage() === 'ko' ? names.join(', ') : new Intl.ListFormat(currentLanguage()).format(names);

/** True for the only person at this screen, whom the game speaks to directly. */
export const isYou = (seats: readonly Seat[], player: number): boolean =>
  seats[player]!.kind === 'human' && seats.filter(({ kind }) => kind === 'human').length === 1;
