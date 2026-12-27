import { beforeEach, describe, expect, test, vi } from 'vitest';
import { applyAction } from '../../shared/src/index.ts';
import type { Action, GameState } from '../../shared/src/index.ts';
import { cellAt, edge, fence, position } from '../../shared/test/helpers.ts';
import { NOTHING } from '../src/game/interaction.ts';
import { setLanguage } from '../src/i18n/index.ts';
import { describeCell, narrate } from '../src/ui/boardText.ts';

const seats = [{ kind: 'human', name: 'Dana' }, { kind: 'easy', name: '' }] as const;

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: {} });
  setLanguage('en');
});

describe('describing a cell', () => {
  const state = position({ stones: [[[3, 3]], [[0, 0]]], walls: [edge(3, 3, 'N'), edge(3, 3, 'E')] });

  test('names the cell, whose stone it is and where the walls are', () => {
    expect(describeCell(state, cellAt(3, 3), seats, NOTHING)).toBe('D4, your stone, walls: above, right');
    expect(describeCell(state, cellAt(0, 0), seats, NOTHING)).toBe('A1, stone of Bot');
    expect(describeCell(state, cellAt(6, 6), seats, NOTHING)).toBe('G7, empty');
  });

  test('says where the chosen stone can go', () => {
    const chosen = { ...NOTHING, stone: 0 };
    expect(describeCell(state, cellAt(4, 3), seats, chosen)).toBe('D5, empty, you can move here');
    expect(describeCell(state, cellAt(3, 3), seats, chosen)).toContain('chosen');
    expect(describeCell(state, cellAt(6, 6), seats, chosen)).not.toContain('move here');
  });

  test('says who holds a captured cell', () => {
    const captured = position({ stones: [[[0, 0]], [[6, 6]]], walls: fence(0, 0, 0, 6) });
    expect(describeCell(captured, cellAt(0, 3), seats, NOTHING)).toBe('D1, empty, held by You, walls: below');
  });
});

describe('telling what happened', () => {
  const tell = (before: GameState, action: Action) => {
    const result = applyAction(before, before.current, action);
    if (!result.ok) throw new Error(result.error);
    return { text: narrate(before, action, seats), state: result.state };
  };

  test('moves and walls are told with cell names', () => {
    const start = position({ stones: [[[3, 3]], [[0, 0]]], current: 1 });
    const move = tell(start, { type: 'move', stone: 1, to: cellAt(0, 2) });
    expect(move.text).toBe('Bot: A1 to C1.');
    expect(tell(move.state, { type: 'wall', edge: edge(0, 2, 'E') }).text).toBe('Bot: wall between C1 and D1.');
  });

  test('staying put is not told as a move', () => {
    const start = position({ stones: [[[3, 3]], [[0, 0]]] });
    expect(tell(start, { type: 'move', stone: 0, to: cellAt(3, 3) }).text).toBe('');
  });

  test('taking a move back is told', () => {
    const start = position({ stones: [[[3, 3]], [[0, 0]]] });
    const { state } = tell(start, { type: 'move', stone: 0, to: cellAt(3, 4) });
    expect(narrate(state, { type: 'cancelMove' }, seats)).toBe('You: back to D4.');
  });
});
