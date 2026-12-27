import type { Action, GameState, PlayerId } from '../../../shared/src/index.ts';

export interface Update {
  /** What was played, or null after an undo or redo, or when the server sent a fresh position. */
  readonly action: Action | null;
  readonly before: GameState;
  readonly state: GameState;
  readonly skipped: readonly PlayerId[];
  /** True when the clock ran out and the game played for someone. */
  readonly timedOut: boolean;
}

/** A game in progress, wherever it is run. */
export interface Game {
  readonly state: GameState;
  onUpdate(listener: (update: Update) => void): void;
  /** Plays an action for whoever's turn it is. Returns false if that is not possible. */
  dispatch(action: Action): boolean;
  /** Milliseconds left in this turn. */
  remaining(): number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  undo(): void;
  redo(): void;
  /** False for a game that goes on for others. */
  readonly canPause: boolean;
  pause(): void;
  resume(): void;
  dispose(): void;
}
