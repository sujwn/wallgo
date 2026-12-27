import type { Cell, Edge, GridSize } from './board.ts';

export type PlayerCount = 2 | 3 | 4;

/** Zero-based: player 0 is "Player 1" on screen. */
export type PlayerId = 0 | 1 | 2 | 3;

/** Index into `GameState.stones`. Stable for the whole game. */
export type StoneId = number;

export interface Stone {
  readonly owner: PlayerId;
  readonly cell: Cell;
}

/**
 * placing: the current player puts a new stone on the board.
 * move:    the current player picks a stone and a destination (or first breaks a wall).
 * wall:    the stone has moved, and its mandatory wall is still to come.
 */
export type Phase = 'placing' | 'move' | 'wall' | 'ended';

export interface GameResult {
  /** Everyone with the most points: a tie is a shared win. */
  readonly winners: readonly PlayerId[];
  /** Points per player. */
  readonly scores: readonly number[];
}

/** Plain JSON data, never mutated. */
export interface GameState {
  readonly size: GridSize;
  readonly playerCount: PlayerCount;
  readonly phase: Phase;
  readonly current: PlayerId;
  readonly stones: readonly Stone[];
  /** Per inner edge: the player whose wall stands there, or null when free. */
  readonly walls: readonly (PlayerId | null)[];
  /** Per player: whether the once-per-game wall-break is spent. */
  readonly breakUsed: readonly boolean[];
  /** How many stones have been placed by the players so far. */
  readonly placed: number;
  /** Set only in the wall phase: the stone that moved and where it came from. */
  readonly moved: { readonly stone: StoneId; readonly from: Cell } | null;
  /** Set only once the game has ended. */
  readonly result: GameResult | null;
}

export type Action =
  | { readonly type: 'place'; readonly cell: Cell }
  | { readonly type: 'break'; readonly edge: Edge }
  | { readonly type: 'move'; readonly stone: StoneId; readonly to: Cell }
  /** Takes back a move whose wall has not been placed yet. */
  | { readonly type: 'cancelMove' }
  | { readonly type: 'wall'; readonly edge: Edge }
  /** Only for a player who is walled in, and could break out but would rather not. */
  | { readonly type: 'pass' };

/** Whether an action, if legal, hands the turn on. */
export const endsTurn = ({ type }: Action): boolean => type === 'place' || type === 'wall' || type === 'pass';

export type ActionError =
  | 'game-over'
  | 'not-your-turn'
  | 'wrong-phase'
  | 'illegal-cell'
  | 'illegal-stone'
  | 'illegal-destination'
  | 'illegal-edge'
  | 'break-unavailable'
  | 'pass-unavailable';

export type ActionResult =
  | {
      readonly ok: true;
      readonly state: GameState;
      /** Players passed over because there was nothing they could do. */
      readonly skipped: readonly PlayerId[];
    }
  | { readonly ok: false; readonly error: ActionError };
