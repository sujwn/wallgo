import { describe, expect, test } from 'vitest';
import { createGame, timeoutActions } from '../src/index.ts';
import type { GameState } from '../src/index.ts';
import { cellAt, edge, fence, play, position, seeded, sorted } from './helpers.ts';

/** Every distinct outcome over many seeds. */
function outcomes(state: GameState) {
  const seen = new Map<string, ReturnType<typeof timeoutActions>>();
  for (let seed = 0; seed < 500; seed++) {
    const actions = timeoutActions(state, seeded(seed));
    seen.set(JSON.stringify(actions), actions);
  }
  return [...seen.values()];
}

const wallEdges = (state: GameState) =>
  sorted([...new Set(outcomes(state).map((actions) => {
    const last = actions.at(-1);
    if (last?.type !== 'wall') throw new Error('expected a wall');
    return last.edge;
  }))]);

describe('running out of time', () => {
  test('while placing, puts the stone on any empty cell', () => {
    const state = createGame(2);
    const all = outcomes(state);
    expect(all).toHaveLength(45);
    for (const actions of all) expect(play(state, ...actions).placed).toBe(1);
  });

  test('before moving, keeps every stone in place and walls a free edge of one of them', () => {
    const state = position({
      stones: [[[0, 0], [3, 3]], [[6, 6]]], walls: [edge(0, 0, 'E'), edge(3, 3, 'N')],
    });
    expect(wallEdges(state)).toEqual(
      sorted([edge(0, 0, 'S'), edge(3, 3, 'E'), edge(3, 3, 'S'), edge(3, 3, 'W')]),
    );
    for (const actions of outcomes(state)) {
      const after = play(state, ...actions);
      expect(after.stones).toEqual(state.stones);
      expect(after.current).toBe(1);
    }
  });

  test('ignores stones that are walled in', () => {
    const state = position({ stones: [[[0, 0], [6, 0]], [[6, 6]]], walls: fence(0, 0) });
    expect(wallEdges(state)).toEqual(sorted([edge(6, 0, 'N'), edge(6, 0, 'E')]));
  });

  test('after moving, walls the cell the stone moved to', () => {
    const start = position({ stones: [[[0, 1], [3, 3]], [[6, 6]]] });
    const state = play(start, { type: 'move', stone: 0, to: cellAt(0, 0) });
    expect(wallEdges(state)).toEqual(sorted([edge(0, 0, 'E'), edge(0, 0, 'S')]));
    for (const actions of outcomes(state)) expect(play(state, ...actions).stones[0]!.cell).toBe(cellAt(0, 0));
  });

  test('may wall the free side of a stone that cannot move', () => {
    const state = position({ stones: [[[0, 0], [6, 0]], [[0, 1]]], walls: [edge(0, 0, 'S')] });
    expect(wallEdges(state)).toEqual(sorted([edge(0, 0, 'E'), edge(6, 0, 'N'), edge(6, 0, 'E')]));
  });

  test('passes for a walled-in player instead of breaking a wall', () => {
    const state = position({ stones: [[[0, 0]], [[3, 3]], [[6, 6]]], walls: fence(0, 0) });
    expect(outcomes(state)).toEqual([[{ type: 'pass' }]]);
  });

  test('never spends the wall-break', () => {
    const state = position({ stones: [[[3, 3]], [[0, 0]], [[6, 6]]], walls: [edge(3, 3, 'N')] });
    for (const actions of outcomes(state)) {
      expect(play(state, ...actions).breakUsed).toEqual([false, false, false]);
    }
  });

  test('stays in range when the generator returns its extremes', () => {
    const state = position({ stones: [[[3, 3]], [[0, 0]]] });
    for (const value of [0, 1 - Number.EPSILON / 2]) {
      expect(() => play(state, ...timeoutActions(state, () => value))).not.toThrow();
    }
  });

  test('does nothing once the game is over', () => {
    const state = position({ stones: [[[0, 0]], [[6, 6]]], walls: [edge(0, 0, 'E')] });
    const ended = play(state, { type: 'move', stone: 0, to: 0 }, { type: 'wall', edge: edge(0, 0, 'S') });
    expect(ended.phase).toBe('ended');
    expect(timeoutActions(ended, () => 0)).toEqual([]);
  });
});
