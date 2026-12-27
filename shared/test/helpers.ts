import { expect } from 'vitest';
import { applyAction, DEFAULT_SIZE, gridOf } from '../src/index.ts';
import type { Action, ActionError, Cell, Direction, Edge, GameState, PlayerId } from '../src/index.ts';

/** The default grid, which most tests play on. */
export const { cellCount: CELL_COUNT, edgeCount: EDGE_COUNT, cellAt, cellName, edgeCells, edgeOf, edgesOf, neighbour } = gridOf(DEFAULT_SIZE);

type RowCol = readonly [row: number, col: number];

const COMPASS = { N: 0, E: 1, S: 2, W: 3 } as const satisfies Record<string, Direction>;

/** The inner edge on one side of a cell, e.g. edge(3, 3, 'E'). */
export function edge(row: number, col: number, side: keyof typeof COMPASS): Edge {
  const found = edgeOf(cellAt(row, col), COMPASS[side]);
  if (found === null) throw new Error(`(${row},${col}) ${side} is the border`);
  return found;
}

/** Every inner edge around a rectangle of cells, corners inclusive. */
export function fence(top: number, left: number, bottom = top, right = left): Edge[] {
  const inside = new Set<Cell>();
  for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) inside.add(cellAt(r, c));
  const edges: Edge[] = [];
  for (const cell of inside) {
    for (const side of [0, 1, 2, 3] as const) {
      const next = neighbour(cell, side);
      if (next !== null && !inside.has(next)) edges.push(edgeOf(cell, side)!);
    }
  }
  return edges;
}

interface Setup {
  /** One list of (row, col) per player. */
  stones: readonly (readonly RowCol[])[];
  walls?: readonly Edge[];
  current?: PlayerId;
  breakUsed?: readonly boolean[];
}

/** A mid-game position at the start of a turn. Pre-set walls belong to player 0. */
export function position({ stones, walls = [], current = 0, breakUsed }: Setup): GameState {
  const playerCount = stones.length as GameState['playerCount'];
  const board: (PlayerId | null)[] = Array(EDGE_COUNT).fill(null);
  for (const e of walls) board[e] = 0;
  return deepFreeze({
    size: DEFAULT_SIZE,
    playerCount,
    phase: 'move',
    current,
    stones: stones.flatMap((list, owner) =>
      list.map(([r, c]) => ({ owner: owner as PlayerId, cell: cellAt(r, c) })),
    ),
    walls: board,
    breakUsed: breakUsed ?? stones.map(() => false),
    placed: playerCount === 2 ? 4 : playerCount * 2,
    moved: null,
    result: null,
  });
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Applies actions as whoever's turn it is, failing the test if one is rejected. */
export function play(state: GameState, ...actions: Action[]): GameState {
  for (const action of actions) {
    const result = applyAction(state, state.current, action);
    if (!result.ok) throw new Error(`${JSON.stringify(action)} rejected: ${result.error}`);
    state = deepFreeze(result.state);
  }
  return state;
}

export function expectRejected(state: GameState, action: Action, error: ActionError): void {
  expect(applyAction(state, state.current, action)).toEqual({ ok: false, error });
}

export const sorted = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

/** Small seeded generator (mulberry32), so failures can be replayed. */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
