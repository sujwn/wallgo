import { describe, expect, test } from 'vitest';
import { applyAction, createGame } from '../src/index.ts';
import type { Action, GameState, GridSize, PlayerCount } from '../src/index.ts';
import { deepFreeze, seeded } from './helpers.ts';

/*
 * Plays random games and, at every step, offers the engine every action that
 * exists. Which of them are legal is worked out by a second, deliberately
 * naive reading of the rules that shares no code with the engine.
 */

const isWall = (s: GameState, r: number, c: number, dr: number, dc: number): boolean => {
  const [r2, c2] = [r + dr, c + dc];
  if (r2 < 0 || c2 < 0 || r2 >= s.size || c2 >= s.size) return true;
  return s.walls[edgeId(s.size, r, c, dr, dc)] !== null;
};
// Edges between columns are numbered first (6 per row of 7), then edges between rows (7 per row).
const edgeId = (n: number, r: number, c: number, dr: number, dc: number) =>
  dr === 0 ? r * (n - 1) + Math.min(c, c + dc) : n * (n - 1) + Math.min(r, r + dr) * n + c;
const SIDES = [[-1, 0], [0, 1], [1, 0], [0, -1]] as const;
const openSides = (s: GameState, cell: number) =>
  SIDES.filter(([dr, dc]) => !isWall(s, Math.floor(cell / s.size), cell % s.size, dr, dc));
const occupied = (s: GameState, cell: number) => s.stones.some((x) => x.cell === cell);

/** Where a stone may end its move. Staying takes a side for the wall. */
function reach(s: GameState, from: number): Set<number> {
  if (openSides(s, from).length === 0) return new Set();
  const found = new Set([from]);
  for (let step = 0; step < 2; step++) {
    for (const cell of [...found]) {
      for (const [dr, dc] of openSides(s, cell)) {
        const next = cell + dr * s.size + dc;
        if (!occupied(s, next)) found.add(next);
      }
    }
  }
  return found;
}

const stuck = (s: GameState, player: number) => s.stones.every((x) => x.owner !== player || reach(s, x.cell).size === 0);

/** Whether some stone that can move is still connected to a stone of someone else. */
const contested = (s: GameState): boolean => s.stones.some((stone) => {
  const seen = new Set([stone.cell]);
  for (const cell of seen) for (const [dr, dc] of openSides(s, cell)) seen.add(cell + dr * s.size + dc);
  return reach(s, stone.cell).size > 1 && s.stones.some((other) => other.owner !== stone.owner && seen.has(other.cell));
});

/** Inner edges around a cell, walled or not. */
const sidesOf = ({ size }: GameState, cell: number) => {
  const [r, c] = [Math.floor(cell / size), cell % size];
  return SIDES.filter(([dr, dc]) => r + dr >= 0 && r + dr < size && c + dc >= 0 && c + dc < size)
    .map(([dr, dc]) => edgeId(size, r, c, dr, dc));
};

/** Every legal action in a position, worked out once and then looked up. */
function legalActions(s: GameState): Set<string> {
  const actions: Action[] = [];
  const mine = s.stones.map((x, stone) => ({ ...x, stone })).filter((x) => x.owner === s.current);
  if (s.phase === 'placing') {
    for (let cell = 0; cell < s.size ** 2; cell++) if (!occupied(s, cell)) actions.push({ type: 'place', cell });
  }
  if (s.phase === 'move') {
    for (const { stone, cell } of mine) {
      for (const to of reach(s, cell)) actions.push({ type: 'move', stone, to });
      if (s.playerCount === 2 || s.breakUsed[s.current]) continue;
      for (const edge of sidesOf(s, cell)) {
        if (s.walls[edge] !== null) actions.push({ type: 'break', edge });
      }
    }
    if (stuck(s, s.current)) actions.push({ type: 'pass' });
  }
  if (s.phase === 'wall') {
    actions.push({ type: 'cancelMove' });
    for (const edge of sidesOf(s, s.stones[s.moved!.stone]!.cell)) {
      if (s.walls[edge] === null) actions.push({ type: 'wall', edge });
    }
  }
  return new Set(actions.map((action) => JSON.stringify(action)));
}

const universe = (size: GridSize) => {
  const [cells, edges] = [size * size, 2 * size * (size - 1)];
  return [
    { type: 'cancelMove' } as Action,
    { type: 'pass' } as Action,
    ...Array.from({ length: cells }, (_, cell): Action => ({ type: 'place', cell })),
    ...Array.from({ length: edges }, (_, edge): Action => ({ type: 'wall', edge })),
    ...Array.from({ length: edges }, (_, edge): Action => ({ type: 'break', edge })),
    ...Array.from({ length: 16 * cells }, (_, i): Action => ({ type: 'move', stone: Math.floor(i / cells), to: i % cells })),
  ].map((action) => ({ action, key: JSON.stringify(action) }));
};

describe('random games', () => {
  // Checks about 600 actions at every step, so a busy machine needs more than the default 5 s.
  test.each([[2, 7, 12], [3, 7, 12], [4, 7, 12], [2, 11, 1], [4, 11, 1], [2, 13, 1], [3, 13, 1], [4, 13, 1]] as const)('%i players on a grid of %i: only legal actions pass, and every game ends', (n: PlayerCount, size, games) => {
    const everything = universe(size);
    for (let seed = 0; seed < games; seed++) {
      const random = seeded(seed * 10 + n);
      let state = deepFreeze(createGame(n, size));
      let steps = 0;
      while (state.phase !== 'ended') {
        expect(++steps).toBeLessThan(size * size * 10);
        const legal: { action: Action; next: GameState }[] = [];
        const expected = legalActions(state);
        for (const { action, key } of everything) {
          const result = applyAction(state, state.current, action);
          if (result.ok !== expected.has(key)) {
            throw new Error(`seed ${seed}: ${key} should${result.ok ? ' not' : ''} be legal in ${JSON.stringify(state)}`);
          }
          // Taking moves back forever would never finish a game.
          if (result.ok && action.type !== 'cancelMove') legal.push({ action, next: result.state });
        }
        // The current player can always act, so a game can never get stuck.
        expect(legal.length).toBeGreaterThan(0);
        const { action, next } = legal[Math.floor(random() * legal.length)]!;
        if (action.type === 'wall' || action.type === 'pass') expect(next.phase === 'ended').toBe(!contested(next));
        state = deepFreeze(next);
      }
      const total = state.result!.scores.reduce((sum, n) => sum + n, 0);
      expect(total).toBeLessThanOrEqual(size * size);
      expect(state.result!.winners.length).toBeGreaterThan(0);
    }
  }, 30_000);

  test('a game survives a round trip through JSON', () => {
    const state = createGame(3);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
