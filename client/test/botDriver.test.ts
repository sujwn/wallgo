import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { chooseTurn } from '../../shared/src/index.ts';
import type { Action, Difficulty, GameState } from '../../shared/src/index.ts';
import { BotDriver } from '../src/game/botDriver.ts';
import { LocalGame } from '../src/game/localGame.ts';
import type { Seat } from '../src/game/seats.ts';

const seats = (...kinds: Seat['kind'][]): Seat[] => kinds.map((kind) => ({ kind, name: '' }));

let game: LocalGame;
let driver: BotDriver | undefined;
const think = vi.fn(async (state: GameState, level: Difficulty): Promise<readonly Action[]> =>
  chooseTurn(state, level, { random: () => 0.5, now: () => 0 }));

beforeEach(() => {
  vi.useFakeTimers();
  think.mockClear();
});
afterEach(() => {
  driver?.dispose();
  game.dispose();
  vi.useRealTimers();
});

describe('bots taking their turns', () => {
  test('a bot plays when it is its turn, and then waits for the person', async () => {
    game = new LocalGame({ playerCount: 2 });
    driver = new BotDriver(game, seats('human', 'easy'), think);
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state.placed).toBe(0);
    game.dispatch({ type: 'place', cell: 0 });
    // Player 2 places twice in a row.
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state).toMatchObject({ placed: 3, current: 0 });
    expect(think).toHaveBeenCalledTimes(2);
  });

  test('its move and its wall come one after the other, so people can follow', async () => {
    game = new LocalGame({ playerCount: 2 });
    for (const cell of [0, 2, 4, 6]) game.dispatch({ type: 'place', cell });
    driver = new BotDriver(game, seats('medium', 'human'), think);
    const seen: string[] = [];
    game.onUpdate(({ action }) => seen.push(`${action!.type} at ${Math.round(performance.now() - start)}`));
    const start = performance.now();
    await vi.advanceTimersByTimeAsync(5000);
    const [move, wall] = seen.map((entry) => Number(entry.split(' at ')[1]));
    expect(seen.map((entry) => entry.split(' ')[0])).toEqual(['move', 'wall']);
    expect(wall! - move!).toBeGreaterThanOrEqual(200);
  });

  test('bots finish a game on their own', async () => {
    game = new LocalGame({ playerCount: 4 });
    driver = new BotDriver(game, seats('easy', 'medium', 'easy', 'medium'), think);
    await vi.advanceTimersByTimeAsync(400_000);
    expect(game.state.phase).toBe('ended');
  });

  test('a bot holds still while the game is paused', async () => {
    game = new LocalGame({ playerCount: 2 });
    driver = new BotDriver(game, seats('easy', 'human'), think);
    game.pause();
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state.placed).toBe(0);
    game.resume();
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state.placed).toBe(1);
  });

  test('a turn thought up before an undo is thrown away', async () => {
    game = new LocalGame({ playerCount: 2, undoFor: (player) => player === 0 });
    driver = new BotDriver(game, seats('human', 'easy'), think);
    game.dispatch({ type: 'place', cell: 0 });
    await vi.advanceTimersByTimeAsync(100);
    game.undo();
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state).toMatchObject({ placed: 0, current: 0 });
  });

  test('a bot that is stopped while thinking plays nothing', async () => {
    game = new LocalGame({ playerCount: 2 });
    driver = new BotDriver(game, seats('easy', 'human'), think);
    driver.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(game.state.placed).toBe(0);
  });
});
