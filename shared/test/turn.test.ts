import { describe, expect, test } from 'vitest';
import { applyAction, breakableWalls, createGame, findPath, freeEdges, hasLegalMove, legalDestinations } from '../src/index.ts';
import { cellAt, edge, expectRejected, fence, play, position, sorted } from './helpers.ts';

const cells = (...list: [number, number][]) => sorted(list.map(([r, c]) => cellAt(r, c)));

describe('movement', () => {
  test('a stone on an open board reaches every cell within two steps, including its own', () => {
    const state = position({ stones: [[[3, 3]], [[0, 0]]] });
    expect(sorted(legalDestinations(state, 0))).toEqual(
      cells([3, 3], [2, 3], [4, 3], [3, 2], [3, 4], [1, 3], [5, 3], [3, 1], [3, 5], [2, 2], [2, 4], [4, 2], [4, 4]),
    );
  });

  test('the border stops movement', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]] });
    expect(sorted(legalDestinations(state, 0))).toEqual(cells([0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [2, 0]));
  });

  test('a wall blocks the direct step, but an L-shaped way round stays open', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]], walls: [edge(0, 0, 'E')] });
    expect(sorted(legalDestinations(state, 0))).toEqual(cells([0, 0], [1, 0], [2, 0], [1, 1]));
  });

  test('a wall blocks the second step', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]], walls: [edge(0, 1, 'E')] });
    expect(legalDestinations(state, 0)).not.toContain(cellAt(0, 2));
    expect(legalDestinations(state, 0)).toContain(cellAt(0, 1));
  });

  test.each([
    ['an opponent stone', [[[0, 0]], [[0, 1]]]],
    ['a friendly stone', [[[0, 0], [0, 1]], [[6, 6]]]],
  ] as const)('%s cannot be landed on or passed through', (_, stones) => {
    const reachable = legalDestinations(position({ stones }), 0);
    expect(reachable).not.toContain(cellAt(0, 1));
    expect(reachable).not.toContain(cellAt(0, 2));
    expect(reachable).toContain(cellAt(1, 1));
  });

  test('a diagonal cell is out of reach when both ways round are blocked', () => {
    const state = position({ stones: [[[0, 0]], [[0, 1]]], walls: [edge(1, 0, 'E')] });
    expect(sorted(legalDestinations(state, 0))).toEqual(cells([0, 0], [1, 0], [2, 0]));
  });

  test('staying put is legal', () => {
    const state = position({ stones: [[[3, 3]], [[0, 0]]] });
    expect(play(state, { type: 'move', stone: 0, to: cellAt(3, 3) })).toMatchObject({
      phase: 'wall', moved: { stone: 0, from: cellAt(3, 3) },
    });
  });

  test.each([['another', [[0, 0], [6, 6]]], ['no other', [[0, 0]]]] as const)(
    'a stone hemmed in by walls and stones can stay and wall its free side, with %s stone to move', (_, own) => {
      const state = position({ stones: [own, [[0, 1]]], walls: [edge(0, 0, 'S')] });
      expect(legalDestinations(state, 0)).toEqual([cellAt(0, 0)]);
      expect(hasLegalMove(state, 0)).toBe(true);
      const last = { type: 'wall', edge: edge(0, 0, 'E') } as const;
      expect(play(state, { type: 'move', stone: 0, to: cellAt(0, 0) }, last).walls[last.edge]).toBe(0);
    });

  test('a stone walled in on all sides has no legal move, not even staying put', () => {
    const state = position({ stones: [[[0, 0], [3, 3]], [[3, 4]]], walls: fence(0, 0) });
    expect(legalDestinations(state, 0)).toEqual([]);
    expectRejected(state, { type: 'move', stone: 0, to: cellAt(0, 0) }, 'illegal-destination');
    expect(hasLegalMove(state, 0)).toBe(true);
  });

  test('a cell three steps away is rejected', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]] });
    expectRejected(state, { type: 'move', stone: 0, to: cellAt(0, 3) }, 'illegal-destination');
  });

  test.each([1, -1, 9, 0.5])('stone %d is not yours to move', (stone) => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]] });
    expectRejected(state, { type: 'move', stone, to: cellAt(6, 5) }, 'illegal-stone');
  });
});

describe('the path of a move', () => {
  test('lists every cell on the way, start and end included', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]] });
    expect(findPath(state, 0, cellAt(0, 2))).toEqual([cellAt(0, 0), cellAt(0, 1), cellAt(0, 2)]);
    expect(findPath(state, 0, cellAt(0, 0))).toEqual([cellAt(0, 0)]);
  });

  test('goes round a wall instead of through it', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]], walls: [edge(0, 0, 'E')] });
    expect(findPath(state, 0, cellAt(1, 1))).toEqual([cellAt(0, 0), cellAt(1, 0), cellAt(1, 1)]);
  });

  test('is null when the cell is out of reach', () => {
    expect(findPath(position({ stones: [[[0, 0]], [[6, 6]]] }), 0, cellAt(3, 3))).toBeNull();
  });
});

describe('placing the wall', () => {
  const start = position({ stones: [[[3, 3]], [[0, 0]]], walls: [edge(3, 4, 'N')] });
  const moved = play(start, { type: 'move', stone: 0, to: cellAt(3, 4) });

  test('the turn does not pass until the wall is down', () => {
    expect(moved.current).toBe(0);
    expectRejected(moved, { type: 'move', stone: 0, to: cellAt(3, 5) }, 'wrong-phase');
  });

  test('takes the colour of its player and passes the turn', () => {
    const next = play(moved, { type: 'wall', edge: edge(3, 4, 'E') });
    expect(next.walls[edge(3, 4, 'E')]).toBe(0);
    expect(next).toMatchObject({ phase: 'move', current: 1, moved: null });
    const after = play(next, { type: 'move', stone: 1, to: 0 }, { type: 'wall', edge: edge(0, 0, 'E') });
    expect(after.walls[edge(0, 0, 'E')]).toBe(1);
  });

  test('the free edges are those of the new cell', () => {
    expect(sorted(freeEdges(moved, cellAt(3, 4)))).toEqual(
      sorted([edge(3, 4, 'E'), edge(3, 4, 'S'), edge(3, 4, 'W')]),
    );
  });

  test('an edge that already has a wall is rejected', () => {
    expectRejected(moved, { type: 'wall', edge: edge(3, 4, 'N') }, 'illegal-edge');
  });

  test('an edge of the cell the stone left is rejected', () => {
    expectRejected(moved, { type: 'wall', edge: edge(3, 3, 'N') }, 'illegal-edge');
  });

  test.each([-1, 84, 0.5, NaN])('edge %d is rejected', (bad) => {
    expectRejected(moved, { type: 'wall', edge: bad }, 'illegal-edge');
  });

  test('a wall without a move is rejected', () => {
    expectRejected(start, { type: 'wall', edge: edge(3, 3, 'N') }, 'wrong-phase');
  });

  test('the move can be taken back until the wall is down', () => {
    expect(play(moved, { type: 'cancelMove' })).toEqual(start);
    expectRejected(start, { type: 'cancelMove' }, 'wrong-phase');
  });
});

describe('breaking a wall', () => {
  const walls = [edge(3, 3, 'E'), edge(6, 5, 'N')];
  const three = position({ stones: [[[3, 3], [0, 0]], [[3, 5]], [[6, 6]]], walls });

  test('removes a wall next to your stone and leaves you your move', () => {
    const after = play(three, { type: 'break', edge: walls[0]! });
    expect(after.walls[walls[0]!]).toBeNull();
    expect(after).toMatchObject({ phase: 'move', current: 0, breakUsed: [true, false, false] });
  });

  test('works on a wall of any colour, from either side of it', () => {
    const state = position({ stones: [[[3, 3]], [[3, 4]], [[6, 6]]], walls, current: 1 });
    expect(play(state, { type: 'break', edge: walls[0]! }).walls[walls[0]!]).toBeNull();
  });

  test('works only once per game', () => {
    const state = position({
      stones: [[[3, 3]], [[3, 5]], [[6, 6]]], walls: [edge(3, 3, 'E'), edge(3, 3, 'W')],
    });
    const after = play(state, { type: 'break', edge: edge(3, 3, 'E') });
    expect(breakableWalls(after, 0)).toEqual([]);
    expectRejected(after, { type: 'break', edge: edge(3, 3, 'W') }, 'break-unavailable');
  });

  test('is never available with 2 players', () => {
    const state = position({ stones: [[[3, 3]], [[3, 5]]], walls });
    expect(breakableWalls(state, 0)).toEqual([]);
    expectRejected(state, { type: 'break', edge: walls[0]! }, 'break-unavailable');
  });

  test('a wall not touching your stones, or an edge without a wall, is rejected', () => {
    expect(breakableWalls(three, 0)).toEqual([walls[0]]);
    expectRejected(three, { type: 'break', edge: walls[1]! }, 'illegal-edge');
    expectRejected(three, { type: 'break', edge: edge(3, 3, 'N') }, 'illegal-edge');
    expectRejected(three, { type: 'break', edge: -1 }, 'illegal-edge');
  });

  test('comes before the move, not after it', () => {
    const moved = play(three, { type: 'move', stone: 0, to: cellAt(3, 3) });
    expectRejected(moved, { type: 'break', edge: walls[0]! }, 'wrong-phase');
  });
});

describe('breaking out', () => {
  const wallNorth = [{ type: 'move', stone: 0, to: cellAt(3, 3) }, { type: 'wall', edge: edge(3, 3, 'N') }] as const;
  const boxed = position({ stones: [[[3, 3]], [[0, 0]], [[3, 5]]], walls: fence(0, 0) });
  const trapped = play(boxed, ...wallNorth);

  test('a walled-in player who still has the wall-break gets a turn', () => {
    expect(trapped).toMatchObject({ phase: 'move', current: 1 });
    expect(hasLegalMove(trapped, 1)).toBe(false);
    const free = play(trapped, { type: 'break', edge: edge(0, 0, 'E') });
    expect(sorted(legalDestinations(free, 1))).toEqual(cells([0, 0], [0, 1], [0, 2], [1, 1]));
  });

  test('or may save it and pass', () => {
    const result = applyAction(trapped, 1, { type: 'pass' });
    expect(result).toMatchObject({ ok: true, skipped: [], state: { phase: 'move', current: 2 } });
  });

  test('passing is only for those who are walled in', () => {
    expectRejected(boxed, { type: 'pass' }, 'pass-unavailable');
    expectRejected(play(trapped, { type: 'break', edge: edge(0, 0, 'E') }), { type: 'pass' }, 'pass-unavailable');
  });

  test('a wall with a stone right behind it can be broken too', () => {
    const state = position({
      stones: [[[3, 3]], [[0, 0]], [[0, 1], [3, 5]]], walls: fence(0, 0), current: 1,
    });
    expect(sorted(breakableWalls(state, 1))).toEqual(sorted(fence(0, 0)));
    expect(hasLegalMove(play(state, { type: 'break', edge: edge(0, 0, 'E') }), 1)).toBe(true);
  });
});

describe('turn order', () => {
  const boxedIn = position({
    stones: [[[3, 3]], [[0, 0]], [[3, 5]]],
    walls: fence(0, 0),
    breakUsed: [false, true, false],
  });

  test('someone hemmed in by stones before the first turn still has a turn', () => {
    // P1 takes two corners, and the others stand around them.
    const order = [cellAt(0, 0), cellAt(0, 1), cellAt(1, 0), cellAt(6, 5), cellAt(5, 6), cellAt(3, 3), cellAt(3, 5), cellAt(6, 6)];
    let state = createGame(4);
    for (const cell of order.slice(0, -1)) state = play(state, { type: 'place', cell });
    expect(applyAction(state, 0, { type: 'place', cell: order.at(-1)! })).toMatchObject({
      ok: true, skipped: [], state: { phase: 'move', current: 0 },
    });
  });

  test('a player with no legal move is skipped, and the skip is reported', () => {
    const moved = play(boxedIn, { type: 'move', stone: 0, to: cellAt(3, 3) });
    const result = applyAction(moved, 0, { type: 'wall', edge: edge(3, 3, 'N') });
    expect(result).toMatchObject({ ok: true, skipped: [1], state: { current: 2, phase: 'move' } });
  });

  test('play wraps from the last player to the first', () => {
    const state = position({ stones: [[[3, 3]], [[0, 0]], [[3, 5]]], current: 2 });
    const next = play(state, { type: 'move', stone: 2, to: cellAt(3, 5) }, { type: 'wall', edge: edge(3, 5, 'N') });
    expect(next.current).toBe(0);
  });

  test('acting out of turn is rejected', () => {
    expect(applyAction(boxedIn, 2, { type: 'move', stone: 2, to: cellAt(3, 5) })).toEqual({
      ok: false, error: 'not-your-turn',
    });
  });
});
