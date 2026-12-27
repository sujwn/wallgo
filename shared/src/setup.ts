import { gridOf } from './board.ts';
import type { GridSize } from './board.ts';
import type { PlayerCount, PlayerId, Stone } from './types.ts';

export const PLAYER_COUNTS: readonly PlayerCount[] = [2, 3, 4];

/** Stones each player has. */
const STONES: Readonly<Record<GridSize, Readonly<Record<PlayerCount, number>>>> = {
  7: { 2: 4, 3: 2, 4: 2 },
  11: { 2: 4, 3: 3, 4: 3 },
  13: { 2: 5, 3: 4, 4: 4 },
};

/** The stones on the board when a game begins: two each for two players on the smallest grid, otherwise none. */
export function startingStones(playerCount: PlayerCount, size: GridSize): readonly Stone[] {
  if (playerCount !== 2 || size !== 7) return [];
  const { cellAt } = gridOf(size);
  return [
    { owner: 0, cell: cellAt(1, 1) },
    { owner: 0, cell: cellAt(5, 5) },
    { owner: 1, cell: cellAt(1, 5) },
    { owner: 1, cell: cellAt(5, 1) },
  ];
}

/** Who places each of the remaining stones: in turn order, then in reverse order, and so on. */
export function placementOrder(playerCount: PlayerCount, size: GridSize): readonly PlayerId[] {
  const forward = Array.from({ length: playerCount }, (_, player) => player as PlayerId);
  const rounds = STONES[size][playerCount] - startingStones(playerCount, size).length / playerCount;
  return Array.from({ length: rounds }, (_, round) => (round % 2 === 0 ? forward : forward.toReversed())).flat();
}

/** Steps a stone may take in one turn. */
export const MAX_STEPS = 2;

/** Time for one turn, or for placing one stone. */
export const TURN_SECONDS = 90;
