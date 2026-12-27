import { describe, expect, test } from 'vitest';
import { createGame, findRegions, scorePlayers, territoryOwners } from '../src/index.ts';
import type { Edge, GameState } from '../src/index.ts';
import { CELL_COUNT, cellAt, edge, expectRejected, fence, play, position } from './helpers.ts';

/** Player 1 stays put with their first stone and places the given wall. */
const finishWith = (state: GameState, last: Edge) =>
  play(state, { type: 'move', stone: 0, to: state.stones[0]!.cell }, { type: 'wall', edge: last });

const without = (walls: Edge[], gap: Edge) => walls.filter((e) => e !== gap);

describe('regions', () => {
  test('stones do not split a region', () => {
    const state = position({ stones: [[[0, 1], [1, 1], [1, 0]], [[6, 6]]] });
    expect(findRegions(state)).toHaveLength(1);
  });

  test('walls do split a region, and each lists its cells and owners', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]], walls: fence(0, 0, 1, 1) });
    expect(findRegions(state).map((r) => [r.cells.length, r.owners])).toEqual([[4, [0]], [45, [1]]]);
  });

  test('a line of walls with a gap does not separate anything', () => {
    const walls = without(fence(0, 0, 6, 2), edge(3, 2, 'E'));
    expect(findRegions(position({ stones: [[[0, 0]], [[6, 6]]], walls }))).toHaveLength(1);
  });
});

describe('the end of the game', () => {
  const gap = edge(3, 2, 'E');
  const almost = position({ stones: [[[3, 2]], [[6, 6]]], walls: without(fence(0, 0, 6, 2), gap) });

  test('comes with the wall that separates the last two players', () => {
    expect(finishWith(almost, gap)).toMatchObject({
      phase: 'ended',
      moved: null,
      result: { winners: [1], scores: [21, 28] },
    });
  });

  test('does not come while any region is still shared', () => {
    expect(finishWith(almost, edge(3, 2, 'W'))).toMatchObject({ phase: 'move', current: 1, result: null });
  });

  test('waits for every pair of players, not just one', () => {
    const state = position({
      stones: [[[3, 2]], [[6, 6]], [[0, 6]]], walls: without(fence(0, 0, 6, 2), gap),
    });
    expect(finishWith(state, gap)).toMatchObject({ phase: 'move', current: 1, result: null });
  });

  test('nothing can be played afterwards', () => {
    expectRejected(finishWith(almost, gap), { type: 'move', stone: 1, to: cellAt(6, 5) }, 'game-over');
  });
});

describe('territory during the game', () => {
  test('cells belong to a player as soon as walls close them off from everyone else', () => {
    // P1 holds the top-left corner. An empty pocket is walled off beside it. The rest is shared.
    const state = position({
      stones: [[[0, 0], [6, 0]], [[6, 6]]], walls: [...fence(0, 0, 1, 1), ...fence(0, 6)],
    });
    const owners = territoryOwners(state);
    const owned = owners.flatMap((owner, cell) => (owner === null ? [] : [[cell, owner]]));
    expect(owned).toEqual([[cellAt(0, 0), 0], [cellAt(0, 1), 0], [cellAt(1, 0), 0], [cellAt(1, 1), 0]]);
  });

  test('nobody owns or scores anything while stones are still being placed', () => {
    const state = play(createGame(3), { type: 'place', cell: 0 });
    expect(territoryOwners(state)).toEqual(Array(CELL_COUNT).fill(null));
    expect(scorePlayers(state)).toEqual([0, 0, 0]);
  });
});

describe('scoring', () => {
  test('shared regions and regions without stones score nothing', () => {
    const state = position({
      stones: [[[0, 0], [6, 6]], [[6, 5]]],
      walls: [...fence(0, 0, 0, 6), ...fence(1, 0, 1, 6)],
    });
    expect(scorePlayers(state)).toEqual([7, 0]);
  });

  test('several stones in one region count its cells once', () => {
    const state = position({ stones: [[[0, 0], [0, 1]], [[6, 6]]], walls: fence(0, 0, 0, 6) });
    expect(scorePlayers(state)[0]).toEqual(7);
  });

  test('a tie is a shared win, whatever the size of the single regions', () => {
    // P1: rows 0-1 as one region of 14. P2: rows 2 and 3 as two regions of 7. Rows 4-6: no stones.
    const walls = [...fence(0, 0, 1, 6), ...fence(2, 0, 2, 6), ...fence(3, 0, 3, 6)];
    const gap = edge(1, 0, 'S');
    const state = position({ stones: [[[1, 0]], [[2, 6], [3, 0]]], walls: without(walls, gap) });
    expect(finishWith(state, gap).result).toEqual({ winners: [0, 1], scores: [14, 14] });
  });

  test('only the players with the most points share the win', () => {
    const gap = edge(1, 0, 'S');
    const rows = [0, 1, 2, 3].flatMap((r) => fence(r, 0, r, 6));
    const state = position({
      stones: [[[1, 0], [0, 0]], [[2, 0], [3, 0]], [[4, 0]]],
      walls: without([...rows, ...fence(4, 0, 5, 4)], gap),
    });
    expect(finishWith(state, gap).result).toEqual({ winners: [0, 1], scores: [14, 14, 10] });
  });
});

describe('a shared region where nobody can move', () => {
  // P2 closes the lid on a pocket of two cells, with a stone of P1 in the other one.
  const lid = edge(0, 1, 'S');
  const pocket = without(fence(0, 0, 0, 1), lid);
  const close = [{ type: 'move', stone: 2, to: cellAt(0, 1) }, { type: 'wall', edge: lid }] as const;

  test('is settled, so the game ends, and each stone there counts only its own cell', () => {
    const state = position({ stones: [[[0, 0], [6, 0]], [[0, 1]]], walls: pocket, current: 1 });
    const ended = play(state, ...close);
    expect(ended).toMatchObject({ phase: 'ended', result: { winners: [0], scores: [48, 1] } });
    expect(territoryOwners(ended).slice(0, 3)).toEqual([0, 1, 0]);
    expect(scorePlayers(ended)).toEqual(ended.result!.scores);
  });

  test('does not wait for a wall-break that could still be played', () => {
    const state = position({
      stones: [[[0, 0], [6, 0]], [[0, 1]], [[6, 6]]], walls: [...pocket, ...fence(6, 6)], current: 1,
    });
    expect(play(state, ...close).result).toEqual({ winners: [0], scores: [47, 1, 1] });
  });

  test('does not end the game while there is another region to fight for', () => {
    const state = position({ stones: [[[0, 0], [6, 0]], [[0, 1], [6, 6]]], walls: pocket, current: 1 });
    expect(play(state, ...close)).toMatchObject({ phase: 'move', current: 0, result: null });
  });
});
