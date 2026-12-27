import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { applyAction, createGame, EAST, TURN_SECONDS } from '../../shared/src/index.ts';
import type { Action, ClientMessage, GameMessage, GameState } from '../../shared/src/index.ts';
import type { Update } from '../src/game/game.ts';
import { OnlineGame } from '../src/online/onlineGame.ts';
import { edgeOf } from '../../shared/test/helpers.ts';

const TURN = TURN_SECONDS * 1000;
const start = createGame(2);
const after = (state: GameState, action: Action) => {
  const result = applyAction(state, state.current, action);
  if (!result.ok) throw new Error(result.error);
  return result.state;
};
const message = (changes: Partial<GameMessage>): GameMessage => structuredClone({
  type: 'game', game: 1, seq: 0, action: null, state: start, skipped: [], timedOut: false, remaining: TURN, ...changes,
});
const place = (cell: number): Action => ({ type: 'place', cell });

let sent: ClientMessage[];
let updates: Update[];
let connected: boolean;
const join = (seat: 0 | 1, first = message({})) => {
  const game = new OnlineGame(seat, first, (m) => {
    if (connected) sent.push(m);
    return connected;
  });
  game.onUpdate((update) => updates.push(update));
  return game;
};

beforeEach(() => {
  vi.useFakeTimers();
  [sent, updates, connected] = [[], [], true];
});
afterEach(() => vi.useRealTimers());

describe('online game', () => {
  test('your own action shows at once, goes to the server, and its echo changes nothing', () => {
    const game = join(0);
    expect(game.dispatch(place(0))).toBe(true);
    expect(game.state.placed).toBe(1);
    expect(sent).toEqual([{ type: 'act', seq: 0, action: place(0) }]);
    game.receive(message({ seq: 1, action: place(0), state: after(start, place(0)), remaining: 80_000 }));
    expect(updates).toHaveLength(1);
    expect(game.remaining()).toBe(80_000);
  });

  test('two quick actions are numbered one after the other', () => {
    const state = [0, 2, 4, 6].reduce((s, cell) => after(s, place(cell)), start);
    const game = join(0, message({ seq: 4, state }));
    game.dispatch({ type: 'move', stone: 0, to: 9 });
    game.dispatch({ type: 'wall', edge: edgeOf(9, EAST)! });
    expect(sent.map((m) => m.type === 'act' && m.seq)).toEqual([4, 5]);
  });

  test('you cannot play for others, illegally, or without a connection', () => {
    expect(join(1).dispatch(place(0))).toBe(false);
    expect(join(0).dispatch(place(8))).toBe(false);
    connected = false;
    const game = join(0);
    expect(game.dispatch(place(0))).toBe(false);
    expect(game.state).toEqual(start);
    expect(sent).toEqual([]);
  });

  test("another player's action arrives as an update", () => {
    const game = join(1);
    game.receive(message({ seq: 1, action: place(0), state: after(start, place(0)), timedOut: true }));
    expect(updates).toMatchObject([{ action: place(0), before: { placed: 0 }, state: { placed: 1 }, timedOut: true }]);
  });

  test('if the server saw it differently, its position wins', () => {
    const game = join(0);
    game.dispatch(place(0));
    const truth = after(start, place(3)); // Time ran out just before.
    game.receive(message({ seq: 1, action: place(3), state: truth, timedOut: true }));
    expect(game.state).toEqual(truth);
    expect(updates.at(-1)).toMatchObject({ action: null, timedOut: true });
    game.receive(message({ seq: 1, state: truth }));
    expect(updates).toHaveLength(2);
  });

  test('after reconnecting, a missed stretch is caught up in one go', () => {
    const game = join(0);
    const state = [0, 2, 4].reduce((s, cell) => after(s, place(cell)), start);
    game.receive(message({ seq: 3, state, remaining: 5000 }));
    expect(updates).toMatchObject([{ action: null, state: { placed: 3 } }]);
    expect(game.remaining()).toBe(5000);
    game.dispatch(place(6));
    expect(sent).toEqual([{ type: 'act', seq: 3, action: place(6) }]);
  });

  test('the clock shows the time the server gave, and never less than nothing', () => {
    const game = join(1, message({ remaining: 3000 }));
    vi.advanceTimersByTime(1000);
    expect(game.remaining()).toBe(2000);
    vi.advanceTimersByTime(9000);
    expect(game.remaining()).toBe(0);
  });
});
