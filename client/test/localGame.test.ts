import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TURN_SECONDS } from '../../shared/src/index.ts';
import { LocalGame } from '../src/game/localGame.ts';
import type { Update } from '../src/game/game.ts';

const TURN = TURN_SECONDS * 1000;
let game: LocalGame;
let updates: Update[];

beforeEach(() => {
  vi.useFakeTimers();
  game = new LocalGame({ playerCount: 2, random: () => 0 });
  updates = [];
  game.onUpdate((update) => updates.push(update));
});
afterEach(() => {
  game.dispose();
  vi.useRealTimers();
});

const placeAll = () => {
  for (const cell of [0, 2, 4, 6]) game.dispatch({ type: 'place', cell });
};

describe('local game', () => {
  test('plays legal actions and reports them, and ignores illegal ones', () => {
    expect(game.dispatch({ type: 'place', cell: 0 })).toBe(true);
    expect(game.dispatch({ type: 'place', cell: 0 })).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ action: { type: 'place', cell: 0 }, before: { placed: 0 }, state: { placed: 1 } });
  });

  test('plays the timeout when the turn runs out, then gives the next turn full time', () => {
    vi.advanceTimersByTime(TURN - 1);
    expect(updates).toHaveLength(0);
    expect(game.remaining()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(updates.map((u) => u.action?.type)).toEqual(['place']);
    expect(game.remaining()).toBe(TURN);
  });

  test('moving and taking the move back do not buy extra time', () => {
    placeAll();
    vi.advanceTimersByTime(1000);
    game.dispatch({ type: 'move', stone: 0, to: 8 });
    game.dispatch({ type: 'cancelMove' });
    expect(game.remaining()).toBe(TURN - 1000);
  });

  test('a stone that has moved keeps its new cell on timeout', () => {
    placeAll();
    game.dispatch({ type: 'move', stone: 0, to: 9 });
    vi.advanceTimersByTime(TURN);
    expect(updates.at(-1)?.action?.type).toBe('wall');
    expect(game.state.stones[0]!.cell).toBe(9);
    expect(game.state.current).toBe(1);
  });

  test('the clock stops once the game is disposed', () => {
    game.dispose();
    vi.advanceTimersByTime(TURN * 2);
    expect(updates).toHaveLength(0);
  });

  test('left alone, a game plays itself to the end and the clock stops', () => {
    vi.advanceTimersByTime(TURN * 200);
    expect(game.state.phase).toBe('ended');
    expect(game.remaining()).toBe(0);
  });
});

describe('pausing', () => {
  test('stops the clock and refuses moves until play goes on', () => {
    vi.advanceTimersByTime(10_000);
    game.pause();
    vi.advanceTimersByTime(TURN * 3);
    expect(updates).toHaveLength(0);
    expect(game.remaining()).toBe(TURN - 10_000);
    expect(game.dispatch({ type: 'place', cell: 0 })).toBe(false);
    game.resume();
    expect(game.remaining()).toBe(TURN - 10_000);
    vi.advanceTimersByTime(TURN - 10_000);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.timedOut).toBe(true);
  });

  test('lets others wait for play to go on', async () => {
    const resumed = vi.fn();
    game.pause();
    void game.whenRunning().then(resumed);
    await Promise.resolve();
    expect(resumed).not.toHaveBeenCalled();
    game.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(resumed).toHaveBeenCalled();
  });
});

describe('undo and redo', () => {
  // Player 1 is a person, Player 2 a bot whose turns are played here by hand.
  beforeEach(() => {
    game.dispose();
    game = new LocalGame({ playerCount: 2, random: () => 0, undoFor: (player) => player === 0 });
    placeAll();
  });
  const turn = (stone: number, edge: number) => {
    game.dispatch({ type: 'move', stone, to: game.state.stones[stone]!.cell });
    game.dispatch({ type: 'wall', edge });
  };
  // Stone 0 stands on cell 8 and stone 2 on cell 12; these edges touch them.
  const mine = [7, 50, 6];
  const theirs = [10, 11, 54];

  test('undo goes back to your last decision, taking back the bot turn as well', () => {
    const before = game.state;
    turn(0, mine[0]!);
    turn(2, theirs[0]!);
    expect(game.state.current).toBe(0);
    game.undo();
    expect(game.state).toEqual(before);
    expect(game.remaining()).toBe(TURN);
  });

  test('redo brings back your move together with the bot reply', () => {
    turn(0, mine[0]!);
    turn(2, theirs[0]!);
    const later = game.state;
    game.undo();
    expect(game.canRedo).toBe(true);
    game.redo();
    expect(game.state).toEqual(later);
    expect(game.canRedo).toBe(false);
  });

  test('several turns can be undone and redone in order', () => {
    const start = game.state;
    turn(0, mine[0]!);
    turn(2, theirs[0]!);
    const second = game.state;
    turn(0, mine[1]!);
    turn(2, theirs[1]!);
    game.undo();
    expect(game.state).toEqual(second);
    game.undo();
    expect(game.state).toEqual(start);
    game.redo();
    expect(game.state).toEqual(second);
  });

  test('a new move clears the redo history', () => {
    turn(0, mine[0]!);
    turn(2, theirs[0]!);
    game.undo();
    turn(0, mine[2]!);
    expect(game.canRedo).toBe(false);
  });

  test('during a turn, undo only takes back what was done this turn', () => {
    const start = game.state;
    game.dispatch({ type: 'move', stone: 0, to: 9 });
    game.undo();
    expect(game.state).toEqual(start);
    expect(game.canRedo).toBe(false);
  });

  test('while the bot is still playing, undo takes back your last turn', () => {
    const start = game.state;
    turn(0, mine[0]!);
    game.dispatch({ type: 'move', stone: 2, to: 12 });
    game.undo();
    expect(game.state).toEqual(start);
  });

  test('placing stones can be undone too, back to the first one', () => {
    game.undo();
    expect(game.state).toMatchObject({ phase: 'placing', placed: 3, current: 0 });
    game.undo();
    expect(game.state.placed).toBe(0);
    expect(game.canUndo).toBe(false);
  });

  test('is unavailable unless the game allows it', () => {
    game.dispose();
    game = new LocalGame({ playerCount: 2 });
    placeAll();
    expect(game.canUndo).toBe(false);
    const { state } = game;
    game.undo();
    expect(game.state).toBe(state);
  });

  test('listeners hear about it without an action', () => {
    turn(0, mine[0]!);
    updates = [];
    game.onUpdate((update) => updates.push(update));
    game.undo();
    expect(updates.map((update) => update.action)).toEqual([null]);
  });
});

test('people sharing a device can take back each other\'s turns, one at a time', () => {
  const shared = new LocalGame({ playerCount: 2, undoFor: () => true });
  shared.dispatch({ type: 'place', cell: 0 });
  shared.dispatch({ type: 'place', cell: 2 });
  shared.undo();
  expect(shared.state).toMatchObject({ placed: 1, current: 1 });
  shared.undo();
  expect(shared.state).toMatchObject({ placed: 0, current: 0 });
  shared.dispose();
});

test('a game can be played on a larger grid, and has the smallest one otherwise', () => {
  const large = new LocalGame({ playerCount: 3, size: 13 });
  const small = new LocalGame({ playerCount: 3 });
  expect([large.state.size, small.state.size]).toEqual([13, 7]);
  expect([large.state.phase, small.state.phase]).toEqual(['placing', 'placing']);
  expect(large.dispatch({ type: 'place', cell: 168 })).toBe(true);
  large.dispose();
  small.dispose();
});
