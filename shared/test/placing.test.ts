import { describe, expect, test } from 'vitest';
import { applyAction, createGame, gridOf } from '../src/index.ts';
import type { GridSize, PlayerCount } from '../src/index.ts';
import { cellAt, expectRejected, play } from './helpers.ts';

/** Fills empty cells one by one and records who was asked to place. */
function placementOrder(playerCount: PlayerCount, size?: GridSize) {
  let state = createGame(playerCount, size);
  const order: number[] = [];
  for (let cell = 0; state.phase === 'placing'; cell++) {
    if (state.stones.some((s) => s.cell === cell)) continue;
    order.push(state.current + 1);
    state = play(state, { type: 'place', cell });
  }
  return { order, state };
}

describe('setup', () => {
  test('2 players start with two fixed stones each', () => {
    expect(createGame(2).stones).toEqual([
      { owner: 0, cell: cellAt(1, 1) },
      { owner: 0, cell: cellAt(5, 5) },
      { owner: 1, cell: cellAt(1, 5) },
      { owner: 1, cell: cellAt(5, 1) },
    ]);
  });

  test.each([3, 4] as const)('%i players start with an empty board', (n) => {
    expect(createGame(n).stones).toEqual([]);
  });

  test.each([
    [2, [1, 2, 2, 1], 4],
    [3, [1, 2, 3, 3, 2, 1], 2],
    [4, [1, 2, 3, 4, 4, 3, 2, 1], 2],
  ] as const)('%i players place in order %j and end with %i stones each', (n, expected, each) => {
    const { order, state } = placementOrder(n);
    expect(order).toEqual(expected);
    for (let p = 0; p < n; p++) expect(state.stones.filter((s) => s.owner === p)).toHaveLength(each);
  });

  test.each([2, 3, 4] as const)('with %i players, Player 1 takes the first turn once placing is done', (n) => {
    const { state } = placementOrder(n);
    expect(state).toMatchObject({ phase: 'move', current: 0, result: null });
  });
});

describe('setup of the larger grids', () => {
  test.each([
    [11, 2, [1, 2, 2, 1, 1, 2, 2, 1], 4],
    [11, 3, [1, 2, 3, 3, 2, 1, 1, 2, 3], 3],
    [11, 4, [1, 2, 3, 4, 4, 3, 2, 1, 1, 2, 3, 4], 3],
    [13, 2, [1, 2, 2, 1, 1, 2, 2, 1, 1, 2], 5],
    [13, 3, [1, 2, 3, 3, 2, 1, 1, 2, 3, 3, 2, 1], 4],
    [13, 4, [1, 2, 3, 4, 4, 3, 2, 1, 1, 2, 3, 4, 4, 3, 2, 1], 4],
  ] as const)('on a grid of %i, %i players place all their stones themselves, in order %j', (size, n, expected, each) => {
    const start = createGame(n, size);
    expect(start).toMatchObject({ size, phase: 'placing', current: 0, stones: [], placed: 0, walls: Array(gridOf(size).edgeCount).fill(null) });
    const { order, state } = placementOrder(n, size);
    expect(order).toEqual(expected);
    for (let p = 0; p < n; p++) expect(state.stones.filter((s) => s.owner === p)).toHaveLength(each);
    expect(state).toMatchObject({ phase: 'move', current: 0, result: null });
  });
});

describe('placing a stone', () => {
  test('an occupied cell is rejected', () => {
    expectRejected(createGame(2), { type: 'place', cell: cellAt(1, 5) }, 'illegal-cell');
  });

  test.each([-1, 49, 1.5, NaN])('cell %d is rejected', (cell) => {
    expectRejected(createGame(2), { type: 'place', cell }, 'illegal-cell');
  });

  test('only the current player may place', () => {
    expect(applyAction(createGame(2), 1, { type: 'place', cell: 0 })).toEqual({ ok: false, error: 'not-your-turn' });
  });

  test('moving and walling must wait until every stone is down', () => {
    expectRejected(createGame(2), { type: 'move', stone: 0, to: cellAt(1, 2) }, 'wrong-phase');
    expectRejected(createGame(2), { type: 'wall', edge: 0 }, 'wrong-phase');
  });
});
