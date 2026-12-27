import { DIRECTIONS, gridOf, legalDestinations, territoryOwners } from '../../../shared/src/index.ts';
import type { Action, Cell, Edge, GameState, PlayerId } from '../../../shared/src/index.ts';
import type { Selection } from '../game/interaction.ts';
import { isYou, seatName } from '../game/seats.ts';
import type { Seat } from '../game/seats.ts';
import { t } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';

const SIDES: readonly (keyof Messages)[] = ['sideAbove', 'sideRight', 'sideBelow', 'sideLeft'];

/** Everything a sighted player sees on a cell, as one short phrase. `holders` saves working out the areas again for every cell. */
export function describeCell(
  state: GameState, cell: Cell, seats: readonly Seat[], selection: Selection, holders: readonly (PlayerId | null)[] = territoryOwners(state),
): string {
  const grid = gridOf(state.size);
  const parts = [grid.cellName(cell)];
  const id = state.stones.findIndex((stone) => stone.cell === cell);
  if (id === -1) parts.push(t('cellEmpty'));
  else {
    const { owner } = state.stones[id]!;
    parts.push(isYou(seats, owner) ? t('cellYourStone') : t('cellStone', { player: seatName(seats, owner) }));
  }
  const { stone } = selection;
  if (stone !== null && !selection.breaking && state.phase === 'move') {
    if (stone === id) parts.push(t('cellChosen'));
    else if (legalDestinations(state, stone).includes(cell)) parts.push(t('cellReachable'));
  }
  const holder = holders[cell];
  if (holder != null) parts.push(t('cellHeld', { player: seatName(seats, holder) }));
  const walled = DIRECTIONS.filter((direction) => {
    const edge = grid.edgeOf(cell, direction);
    return edge !== null && state.walls[edge] !== null;
  });
  if (walled.length > 0) parts.push(t('cellWalls', { sides: walled.map((side) => t(SIDES[side]!)).join(', ') }));
  return parts.join(', ');
}

/** What an action did, for people who cannot see it happen. Empty if there is nothing to tell. */
export function narrate(before: GameState, action: Action, seats: readonly Seat[]): string {
  const player = seatName(seats, before.current);
  const { cellName, edgeCells } = gridOf(before.size);
  const between = (edge: Edge) => {
    const [a, b] = edgeCells(edge);
    return { player, a: cellName(a), b: cellName(b) };
  };
  switch (action.type) {
    case 'place': return t('sayPlaced', { player, cell: cellName(action.cell) });
    case 'break': return t('sayBroke', between(action.edge));
    case 'wall': return t('sayWall', between(action.edge));
    case 'pass': return ''; // The note about the turn says it.
    case 'cancelMove': return t('sayBack', { player, cell: cellName(before.moved!.from) });
    case 'move': {
      const from = before.stones[action.stone]!.cell;
      return from === action.to ? '' : t('sayMoved', { player, from: cellName(from), to: cellName(action.to) });
    }
  }
}

/** The score as a sentence. */
export const tellScores = (seats: readonly Seat[], scores: readonly number[]): string =>
  t('sayScores', { scores: scores.map((n, player) => `${seatName(seats, player)} ${n}`).join(', ') });
