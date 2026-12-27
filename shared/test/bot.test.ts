import { describe, expect, test } from 'vitest';
import { applyAction, chooseTurn, createGame, endsTurn } from '../src/index.ts';
import type { Action, Difficulty, GameState, GridSize, PlayerCount } from '../src/index.ts';
import { cellAt, deepFreeze, edge, fence, play, position, seeded } from './helpers.ts';

const LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];

/** A clock that moves one millisecond every time it is read, so results never depend on the machine. */
function fakeClock() {
  let time = 0;
  return () => time++;
}

const choose = (state: GameState, difficulty: Difficulty, seed = 1, budget = 40): readonly Action[] =>
  chooseTurn(state, difficulty, { random: seeded(seed), now: fakeClock(), budget });

/** Plays a whole game between bots, one level per seat, and returns the final position. */
function playGame(levels: readonly Difficulty[], seed: number, budget = 12, size: GridSize = 7): GameState {
  let state = deepFreeze(createGame(levels.length as PlayerCount, size));
  for (let turn = 0; state.phase !== 'ended'; turn++) {
    if (turn > size * size * 4) throw new Error('the game does not end');
    const player = state.current;
    const actions = choose(state, levels[player]!, seed * 1000 + turn, budget);
    for (const action of actions) {
      const result = applyAction(state, player, action);
      if (!result.ok) throw new Error(`illegal ${JSON.stringify(action)}: ${result.error}`);
      state = deepFreeze(result.state);
    }
    // A bot always finishes its turn.
    expect(state.phase).not.toBe('wall');
    expect(endsTurn(actions.at(-1)!)).toBe(true);
  }
  return state;
}

describe('every bot', () => {
  test.each(LEVELS.flatMap((level) => ([2, 3, 4] as const).map((n) => [level, n] as const)))(
    '%s plays legal %i-player games to the end', (level, n) => {
      for (let seed = 0; seed < 2; seed++) {
        expect(playGame(Array<Difficulty>(n).fill(level), seed).result).not.toBeNull();
      }
    }, 30_000);

  test.each([[11, 'easy', 2], [11, 'hard', 3], [13, 'medium', 2], [13, 'medium', 4]] as const)(
    'on a grid of %i, %s finishes a game', (size, level, n) => {
      expect(playGame(Array<Difficulty>(n).fill(level), 1, 12, size).result).not.toBeNull();
    }, 30_000);

  test.each(LEVELS)('%s makes the same choice for the same seed', (level) => {
    const state = createGame(2);
    expect(choose(state, level, 9)).toEqual(choose(state, level, 9));
  });
});

test.each(LEVELS)('%s that is walled in either breaks out or passes', (level) => {
  const state = position({ stones: [[[0, 0]], [[3, 3]], [[6, 6]]], walls: fence(0, 0) });
  const actions = choose(state, level);
  expect(['break', 'pass']).toContain(actions[0]!.type);
  expect(play(state, ...actions).current).toBe(1);
});

describe('good judgement', () => {
  // Player 1 closes the last gap between 28 cells of their own and 21 of the opponent.
  const gap = edge(3, 3, 'E');
  const winning = position({
    stones: [[[3, 3], [0, 0]], [[6, 6], [0, 6]]], walls: fence(0, 0, 6, 3).filter((e) => e !== gap),
  });

  test.each(['medium', 'hard'] as const)('%s takes a win that is one wall away', (level) => {
    const after = play(winning, ...choose(winning, level));
    expect(after.result?.winners).toEqual([0]);
  });

  test('hard does not leave a stone where it gets boxed in next turn', () => {
    // Staying in the corner pocket and closing it would leave Player 1 with a single cell.
    const state = position({ stones: [[[0, 0]], [[3, 3]]], walls: [edge(0, 0, 'E')] });
    const after = play(state, ...choose(state, 'hard', 1, 200));
    expect(after.stones[0]!.cell).not.toBe(cellAt(0, 0));
  });

  test('hard spends the wall-break when it is worth much more than it costs', () => {
    // Player 1 is shut in a 2-cell pocket; one wall away lies a large empty area nobody holds.
    const walls = [...new Set([...fence(0, 0, 0, 1), ...fence(1, 0, 4, 6), ...fence(5, 0, 5, 1), ...fence(6, 0, 6, 1)])];
    const state = position({
      stones: [[[0, 0], [0, 1]], [[5, 4]], [[6, 5]]], walls: walls.filter((e) => e !== edge(0, 1, 'E')),
    });
    const actions = choose(state, 'hard', 1, 200);
    expect(actions[0]?.type).toBe('break');
  });
});

describe('strength', () => {
  test('medium beats easy', () => {
    let wins = 0;
    for (let seed = 0; seed < 10; seed++) {
      const mediumSeat = seed % 2;
      const levels: Difficulty[] = mediumSeat === 0 ? ['medium', 'easy'] : ['easy', 'medium'];
      const { winners } = playGame(levels, seed).result!;
      if (winners.length === 1 && winners[0] === mediumSeat) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(9);
  }, 30_000);

  // An even share would be 2 wins. The arena script measures strength over many more games.
  test('hard beats a table of three medium bots', () => {
    let wins = 0;
    for (let seed = 0; seed < 8; seed++) {
      const levels = Array.from({ length: 4 }, (_, seat): Difficulty => (seat === seed % 4 ? 'hard' : 'medium'));
      const { winners } = playGame(levels, seed, 50).result!;
      if (winners.length === 1 && winners[0] === seed % 4) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(5);
  }, 60_000);
});
