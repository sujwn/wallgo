import { breakableWalls, freeEdges, gridOf, hasLegalMove, legalDestinations } from '../../../shared/src/index.ts';
import type { Action, Cell, Edge, GameState, StoneId } from '../../../shared/src/index.ts';

/** What the player has picked but not yet played. */
export interface Selection {
  readonly stone: StoneId | null;
  /** The edge picked with the keyboard, waiting for Enter: a place for a wall, or a wall to break. */
  readonly edge: Edge | null;
  /** Choosing a wall to break instead of a move. */
  readonly breaking: boolean;
}

export interface Step {
  readonly selection: Selection;
  /** What to play right away, if the tap completed something. */
  readonly actions: readonly Action[];
}

export const NOTHING: Selection = { stone: null, edge: null, breaking: false };

const only = (selection: Selection): Step => ({ selection, actions: [] });

/** A tap or click on a cell, or Enter with the keyboard on it. */
export function tapCell(state: GameState, selection: Selection, cell: Cell): Step {
  const stoneHere = state.stones.findIndex((stone) => stone.cell === cell);

  if (state.phase === 'placing') {
    if (stoneHere !== -1) return only(selection);
    return { selection: NOTHING, actions: [{ type: 'place', cell }] };
  }
  if (state.phase !== 'move') return only(selection);
  if (selection.breaking) {
    // Picking a stone narrows the choice down to the walls around it.
    const narrowed = { ...selection, stone: stoneHere, edge: null };
    const useful = state.stones[stoneHere]?.owner === state.current && wallChoices(state, narrowed).length > 0;
    return only(useful ? narrowed : selection);
  }
  if (stoneHere !== -1 && stoneHere === selection.stone) return only(NOTHING);

  if (selection.stone !== null && legalDestinations(state, selection.stone).includes(cell)) {
    return { selection, actions: [{ type: 'move', stone: selection.stone, to: cell }] };
  }
  const canChoose = state.stones[stoneHere]?.owner === state.current && legalDestinations(state, stoneHere).length > 0;
  return only(canChoose ? { ...NOTHING, stone: stoneHere } : selection);
}

/** A tap or click on an edge builds or breaks the wall there. */
export function tapEdge(state: GameState, selection: Selection, edge: Edge): Step {
  if (!wallChoices(state, selection).includes(edge)) return only(selection);
  return { selection: NOTHING, actions: edgeActions(state, selection, edge) };
}

/** An arrow key only picks an edge, so that a slip of the finger builds nothing. */
export const pickEdge = (state: GameState, selection: Selection, edge: Edge): Step =>
  only(wallChoices(state, selection).includes(edge) ? { ...selection, edge } : selection);

/** The stone whose edges are on offer: the one that moved, or else the chosen one. */
export const wallStone = (state: GameState, selection: Selection): StoneId | null =>
  state.phase === 'wall' ? state.moved!.stone : state.phase === 'move' ? selection.stone : null;

/** Turns choosing a wall to break on or off. It stays off if there is no wall to break. */
export const toggleBreaking = (state: GameState, selection: Selection): Selection =>
  selection.breaking || !canBreak(state) ? NOTHING : { ...NOTHING, breaking: true };

export const canBreak = (state: GameState): boolean =>
  state.phase === 'move' && breakableWalls(state, state.current).length > 0;

/** Nothing left but to break out, or to let the turn go. */
export const isTrapped = (state: GameState): boolean => state.phase === 'move' && !hasLegalMove(state, state.current);

/** The first, second... stone of whoever is playing, or null if there is none. */
export function nthStone(state: GameState, n: number): StoneId | null {
  const own = state.stones.flatMap(({ owner }, id) => (owner === state.current ? [id] : []));
  return own[n - 1] ?? null;
}

/** The edges on offer right now: walls to break while breaking, otherwise places for a wall. */
export function wallChoices(state: GameState, selection: Selection): readonly Edge[] {
  const stone = wallStone(state, selection);
  const cell = stone === null ? null : state.stones[stone]?.cell ?? null;
  if (selection.breaking) {
    const walls = breakableWalls(state, state.current);
    if (cell === null) return walls;
    const around = gridOf(state.size).edgesOf(cell);
    return walls.filter((edge) => around.includes(edge));
  }
  return cell === null ? [] : freeEdges(state, cell);
}

/** The edge to preview: the picked one, or the one pointed at if it is still on offer. */
export function edgeInView(state: GameState, selection: Selection, pointedAt: Edge | null): Edge | null {
  const edge = selection.edge ?? pointedAt;
  return edge !== null && wallChoices(state, selection).includes(edge) ? edge : null;
}

/** Walling before moving means staying put, which the rules count as a move of no steps. */
function edgeActions(state: GameState, { stone, breaking }: Selection, edge: Edge): readonly Action[] {
  if (breaking) return [{ type: 'break', edge }];
  const wall: Action = { type: 'wall', edge };
  if (state.phase !== 'move' || stone === null) return [wall];
  return [{ type: 'move', stone, to: state.stones[stone]!.cell }, wall];
}

/** What Enter plays: the edge picked with the keyboard, if any. */
export function confirm(state: GameState, selection: Selection): readonly Action[] {
  return selection.edge === null ? [] : edgeActions(state, selection, selection.edge);
}

/** Undoes the latest choice: the edge, then the move, then the stone. */
export function cancel(state: GameState, selection: Selection): Step {
  if (selection.edge !== null) return only({ ...selection, edge: null });
  if (state.phase === 'wall') {
    return { selection: { ...NOTHING, stone: state.moved!.stone }, actions: [{ type: 'cancelMove' }] };
  }
  return only(NOTHING);
}
