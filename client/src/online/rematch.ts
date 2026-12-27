import type { PlayerId, RoomMessage } from '../../../shared/src/index.ts';

/** How things stand after an online game. */
export interface Rematch {
  /** False once the next game can only start from the lobby. */
  readonly possible: boolean;
  /** Whether you have asked for it. */
  readonly asked: boolean;
  /** What to say about it, and who it is about. */
  readonly note: 'rematchAll' | 'rematchWanted' | 'rematchWaiting' | 'rematchLobby' | 'rematchSeat' | null;
  readonly names: readonly string[];
}

export function rematchFor({ seats, names, at }: RoomMessage, you: PlayerId): Rematch {
  const others = at.flatMap((place, player) => (place && player !== you ? [{ place, away: seats[player] === 'away', name: names[player] ?? '' }] : []));
  const asked = at[you] === 'rematch';
  const tell = (note: Rematch['note'], who: typeof others = [], possible = true): Rematch => ({ possible, asked, note, names: who.map(({ name }) => name) });

  const inLobby = others.filter(({ place }) => place === 'lobby');
  if (inLobby.length > 0) return tell('rematchLobby', inLobby, false);
  if (seats.includes('open')) return tell('rematchSeat', [], false);
  if (others.length === 0) return tell(null);
  if (asked) return tell('rematchWaiting', others.filter(({ place, away }) => place === 'table' || away));
  const asking = others.filter(({ place }) => place === 'rematch');
  return asking.length > 0 ? tell('rematchWanted', asking) : tell('rematchAll');
}
