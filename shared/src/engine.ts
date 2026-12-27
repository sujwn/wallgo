import { DEFAULT_SIZE, gridOf } from './board.ts';
import type { Cell, Edge, GridSize } from './board.ts';
import { MAX_STEPS, placementOrder, startingStones } from './setup.ts';
import type {
  Action, ActionError, ActionResult, GameState, PlayerCount, PlayerId, StoneId,
} from './types.ts';

/** Cells connected without crossing a wall. */
export interface Region {
  readonly cells: readonly Cell[];
  /** Players with a stone inside, in player order. */
  readonly owners: readonly PlayerId[];
}

export function createGame(playerCount: PlayerCount, size: GridSize = DEFAULT_SIZE): GameState {
  return {
    size,
    playerCount,
    phase: 'placing',
    current: 0,
    stones: startingStones(playerCount, size),
    walls: Array<PlayerId | null>(gridOf(size).edgeCount).fill(null),
    breakUsed: Array<boolean>(playerCount).fill(false),
    placed: 0,
    moved: null,
    result: null,
  };
}

// --- Questions about a position -------------------------------------------

const isEmpty = (state: GameState, cell: Cell): boolean => !state.stones.some((stone) => stone.cell === cell);

/** Edges around a cell that can still take a wall. */
export const freeEdges = (state: GameState, cell: Cell): readonly Edge[] =>
  gridOf(state.size).edgesOf(cell).filter((edge) => state.walls[edge] === null);

/** The cells a stone can get to in order of distance, and for each the cell it was entered from. */
function reach(state: GameState, stone: StoneId): { cells: readonly Cell[]; cameFrom: readonly (Cell | null | undefined)[] } {
  const { cellCount, exitsOf } = gridOf(state.size);
  const cameFrom: (Cell | null | undefined)[] = new Array(cellCount).fill(undefined);
  const start = state.stones[stone]?.cell;
  if (start === undefined) return { cells: [], cameFrom };
  cameFrom[start] = null;
  const cells = [start];
  let from = 0;
  for (let step = 0; step < MAX_STEPS; step++) {
    const end = cells.length;
    for (; from < end; from++) {
      const cell = cells[from]!;
      for (const { edge, to } of exitsOf(cell)) {
        if (cameFrom[to] !== undefined || state.walls[edge] !== null || !isEmpty(state, to)) continue;
        cameFrom[to] = cell;
        cells.push(to);
      }
    }
  }
  return { cells, cameFrom };
}

/**
 * Where a stone may end its move. Its own cell is included, even if there is
 * nowhere to go, as long as the wall has a free edge there. The other cells
 * always have one: the edge the stone came through. Ignores whose turn it is.
 */
export function legalDestinations(state: GameState, stone: StoneId): readonly Cell[] {
  const { cells } = reach(state, stone);
  return cells.some((cell) => freeEdges(state, cell).length > 0) ? cells : [];
}

/** The cells a stone passes on a move, start and end included, or null if it cannot get there. */
export function findPath(state: GameState, stone: StoneId, to: Cell): readonly Cell[] | null {
  const { cells, cameFrom } = reach(state, stone);
  if (!cells.includes(to)) return null;
  const path: Cell[] = [];
  for (let cell: Cell | null = to; cell !== null; cell = cameFrom[cell]!) path.unshift(cell);
  return path;
}

const cellsOf = (state: GameState, player: PlayerId): readonly Cell[] =>
  state.stones.filter((stone) => stone.owner === player).map((stone) => stone.cell);

const canLeave = (state: GameState, cell: Cell): boolean =>
  gridOf(state.size).exitsOf(cell).some(({ edge, to }) => state.walls[edge] === null && isEmpty(state, to));

/** Whether the player can take a normal turn: some stone of theirs has a free edge. */
export const hasLegalMove = (state: GameState, player: PlayerId): boolean =>
  cellsOf(state, player).some((cell) => freeEdges(state, cell).length > 0);

const canBreak = (state: GameState, player: PlayerId): boolean =>
  state.playerCount > 2 && state.breakUsed[player] === false;

/** Walls the player's once-per-game break could remove: all that touch their stones. */
export function breakableWalls(state: GameState, player: PlayerId): readonly Edge[] {
  if (!canBreak(state, player)) return [];
  const around = new Set(cellsOf(state, player).flatMap(gridOf(state.size).edgesOf));
  return [...around].filter((edge) => state.walls[edge] !== null);
}

export function findRegions(state: GameState): readonly Region[] {
  const { cellCount, exitsOf } = gridOf(state.size);
  const stoneAt: (PlayerId | undefined)[] = new Array(cellCount).fill(undefined);
  for (const { owner, cell } of state.stones) stoneAt[cell] = owner;
  const seen: boolean[] = new Array(cellCount).fill(false);
  const regions: Region[] = [];
  for (let start = 0; start < cellCount; start++) {
    if (seen[start]) continue;
    seen[start] = true;
    const cells = [start];
    const owners: PlayerId[] = [];
    // The list grows while it is being walked, until nothing new is connected.
    for (const cell of cells) {
      const owner = stoneAt[cell];
      if (owner !== undefined && !owners.includes(owner)) owners.push(owner);
      for (const { edge, to } of exitsOf(cell)) {
        if (seen[to] || state.walls[edge] !== null) continue;
        seen[to] = true;
        cells.push(to);
      }
    }
    regions.push({ cells, owners: owners.sort((a, b) => a - b) });
  }
  return regions;
}

/**
 * Whether nothing is left to fight for: no stone that can move shares a region
 * with another player. Where nobody can move, there is a stone on every cell, so
 * the walls still missing between them would not change the score. Waiting for
 * those would only make the players wall up their own land.
 */
const isSettled = (state: GameState): boolean =>
  findRegions(state).every(({ cells, owners }) =>
    owners.length <= 1 || !state.stones.some(({ cell }) => cells.includes(cell) && canLeave(state, cell)));

/**
 * Per cell: the player who holds it, or null while it is shared or has no
 * stones around. If the game ends with a region still shared, because nobody
 * in it can move, each stone there holds just the cell it stands on.
 */
export function territoryOwners(state: GameState): readonly (PlayerId | null)[] {
  const result = Array<PlayerId | null>(gridOf(state.size).cellCount).fill(null);
  // Before all stones are down, the first one would seem to hold the whole open board.
  if (state.phase === 'placing') return result;
  if (state.phase === 'ended') for (const { owner, cell } of state.stones) result[cell] = owner;
  for (const { cells, owners } of findRegions(state)) {
    if (owners.length === 1) for (const cell of cells) result[cell] = owners[0]!;
  }
  return result;
}

/** Points per player: one for each cell they hold. */
export function scorePlayers(state: GameState): readonly number[] {
  const scores = Array<number>(state.playerCount).fill(0);
  for (const owner of territoryOwners(state)) if (owner !== null) scores[owner]!++;
  return scores;
}

// --- Playing --------------------------------------------------------------

/**
 * Applies one action. The input state is never changed. Safe to call with
 * untrusted numbers: anything out of range is rejected like any illegal action.
 */
export function applyAction(state: GameState, player: PlayerId, action: Action): ActionResult {
  if (state.phase === 'ended') return reject('game-over');
  if (player !== state.current) return reject('not-your-turn');

  switch (action.type) {
    case 'place': {
      if (state.phase !== 'placing') return reject('wrong-phase');
      if (!isCell(state, action.cell) || !isEmpty(state, action.cell)) return reject('illegal-cell');
      return placeStone(state, action.cell);
    }
    case 'break': {
      if (state.phase !== 'move') return reject('wrong-phase');
      if (!canBreak(state, player)) return reject('break-unavailable');
      if (!breakableWalls(state, player).includes(action.edge)) return reject('illegal-edge');
      return accept({
        ...state,
        walls: state.walls.with(action.edge, null),
        breakUsed: state.breakUsed.with(player, true),
      });
    }
    case 'move': {
      if (state.phase !== 'move') return reject('wrong-phase');
      const stone = state.stones[action.stone];
      if (stone?.owner !== player) return reject('illegal-stone');
      if (!legalDestinations(state, action.stone).includes(action.to)) return reject('illegal-destination');
      return accept({
        ...withStoneAt(state, action.stone, action.to),
        phase: 'wall',
        moved: { stone: action.stone, from: stone.cell },
      });
    }
    case 'cancelMove': {
      if (state.phase !== 'wall' || !state.moved) return reject('wrong-phase');
      return accept({ ...withStoneAt(state, state.moved.stone, state.moved.from), phase: 'move', moved: null });
    }
    case 'wall': {
      if (state.phase !== 'wall' || !state.moved) return reject('wrong-phase');
      const { cell } = state.stones[state.moved.stone]!;
      if (!freeEdges(state, cell).includes(action.edge)) return reject('illegal-edge');
      const next = { ...state, walls: state.walls.with(action.edge, player), moved: null };
      return isSettled(next) ? accept(endGame(next)) : passTurn(next, nextPlayer(next, player));
    }
    case 'pass': {
      if (state.phase !== 'move') return reject('wrong-phase');
      if (hasLegalMove(state, player)) return reject('pass-unavailable');
      return passTurn(state, nextPlayer(state, player));
    }
  }
}

const reject = (error: ActionError): ActionResult => ({ ok: false, error });
const accept = (state: GameState, skipped: readonly PlayerId[] = []): ActionResult => ({ ok: true, state, skipped });

const isCell = ({ size }: GameState, value: number): boolean => Number.isInteger(value) && value >= 0 && value < gridOf(size).cellCount;

const withStoneAt = (state: GameState, stone: StoneId, cell: Cell): GameState => ({
  ...state,
  stones: state.stones.with(stone, { ...state.stones[stone]!, cell }),
});

function placeStone(state: GameState, cell: Cell): ActionResult {
  const placed = state.placed + 1;
  const next = placementOrder(state.playerCount, state.size)[placed];
  // No end check is needed here: without walls the whole board is one shared region.
  const after: GameState = { ...state, stones: [...state.stones, { owner: state.current, cell }], placed };
  return next === undefined ? passTurn(after, 0) : accept({ ...after, current: next });
}

/**
 * Gives the turn to the first player, from this one on, who can build or break
 * a wall. There is always one, or else the game would be settled.
 */
function passTurn(state: GameState, first: PlayerId): ActionResult {
  const skipped: PlayerId[] = [];
  let current = first;
  while (!hasLegalMove(state, current) && breakableWalls(state, current).length === 0) {
    skipped.push(current);
    current = nextPlayer(state, current);
  }
  return accept({ ...state, phase: 'move', current }, skipped);
}

const nextPlayer = (state: GameState, player: PlayerId): PlayerId => ((player + 1) % state.playerCount) as PlayerId;

function endGame(state: GameState): GameState {
  const ended: GameState = { ...state, phase: 'ended' };
  const scores = scorePlayers(ended);
  const best = Math.max(...scores);
  const winners = scores.flatMap((score, player) => (score === best ? [player as PlayerId] : []));
  return { ...ended, result: { winners, scores } };
}

// --- Running out of time --------------------------------------------------

/**
 * The actions to play for the current player when their time is up.
 * `random` returns a number from 0 up to, but not including, 1.
 */
export function timeoutActions(state: GameState, random: () => number): readonly Action[] {
  const pick = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)]!;

  switch (state.phase) {
    case 'ended':
      return [];
    case 'placing': {
      const cells = Array.from({ length: gridOf(state.size).cellCount }, (_, cell) => cell);
      return [{ type: 'place', cell: pick(cells.filter((cell) => isEmpty(state, cell))) }];
    }
    case 'move': {
      const options = state.stones.flatMap(({ owner, cell }, stone) =>
        owner === state.current ? freeEdges(state, cell).map((edge) => ({ stone, cell, edge })) : [],
      );
      if (options.length === 0) return [{ type: 'pass' }];
      const { stone, cell, edge } = pick(options);
      return [{ type: 'move', stone, to: cell }, { type: 'wall', edge }];
    }
    case 'wall':
      return [{ type: 'wall', edge: pick(freeEdges(state, state.stones[state.moved!.stone]!.cell)) }];
  }
}
