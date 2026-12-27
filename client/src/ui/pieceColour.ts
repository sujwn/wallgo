import type { PlayerId } from '../../../shared/src/index.ts';

export type Colour = 'red' | 'blue' | 'green' | 'yellow' | 'orange' | 'white' | 'grey';

/** What a player's colour is called. It depends on the board, as the colours in tokens.css do. */
export function pieceColour(player: PlayerId, { board, contrast }: Readonly<Record<string, string | undefined>>): Colour {
  const high = contrast === 'high';
  if (player === 2 && high) return board === 'white' || board === 'basic' ? 'grey' : 'white';
  if (player === 3 && !high && board === 'white') return 'orange';
  return (['red', 'blue', 'green', 'yellow'] as const)[player];
}
