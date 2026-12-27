import { applyAction, createGame, endsTurn, timeoutActions, TURN_SECONDS } from '../../../shared/src/index.ts';
import type { Action, GameState, GridSize, PlayerCount, PlayerId } from '../../../shared/src/index.ts';
import type { Game, Update } from './game.ts';

export interface LocalGameOptions {
  readonly playerCount: PlayerCount;
  readonly size?: GridSize;
  readonly random?: () => number;
  /** Players who may undo. Leave out for a game without undo. */
  readonly undoFor?: (player: PlayerId) => boolean;
}

const TURN = TURN_SECONDS * 1000;

/** A game played on this device, with its own turn clock and undo history. */
export class LocalGame implements Game {
  readonly canPause = true;
  state: GameState;
  private listeners: ((update: Update) => void)[] = [];
  private readonly random: () => number;

  private deadline = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Milliseconds that were left when the game was paused, or null while it runs. */
  private pausedWith: number | null = null;
  private waiting: (() => void)[] = [];

  private readonly undoFor: (player: PlayerId) => boolean;
  /** Where the current turn began, if it belongs to someone who may undo. */
  private decision: GameState | null = null;
  private past: GameState[] = [];
  private future: GameState[] = [];

  constructor({ playerCount, size, random = Math.random, undoFor = () => false }: LocalGameOptions) {
    this.state = createGame(playerCount, size);
    this.random = random;
    this.undoFor = undoFor;
    if (undoFor(this.state.current)) this.decision = this.state;
    this.startClock(TURN);
  }

  onUpdate(listener: (update: Update) => void): void {
    this.listeners.push(listener);
  }

  /** Plays an action for whoever's turn it is. Returns false if it is not legal or the game is paused. */
  dispatch(action: Action): boolean {
    return this.pausedWith === null && this.perform(action, false);
  }

  private perform(action: Action, timedOut: boolean): boolean {
    const before = this.state;
    const result = applyAction(before, before.current, action);
    if (!result.ok) return false;
    this.state = result.state;
    // Only these finish a turn; moving or taking a move back keeps the clock running.
    if (endsTurn(action)) {
      if (this.decision && this.undoFor(before.current)) {
        this.past.push(this.decision);
        this.future = [];
      }
      this.decision = this.undoFor(this.state.current) ? this.state : null;
      this.startClock(TURN);
    }
    this.tell({ action, before, state: result.state, skipped: result.skipped, timedOut });
    return true;
  }

  // --- Undo and redo ---

  get canUndo(): boolean {
    return this.state.phase !== 'ended' && ((this.decision !== null && this.state !== this.decision) || this.past.length > 0);
  }

  get canRedo(): boolean {
    return this.state.phase !== 'ended' && this.future.length > 0;
  }

  /** Back to the start of this turn or, from there, to your previous decision. */
  undo(): void {
    if (!this.canUndo) return;
    if (this.decision && this.state !== this.decision) return this.goTo(this.decision);
    if (this.decision) this.future.push(this.decision);
    this.goTo(this.past.pop()!);
  }

  redo(): void {
    if (!this.canRedo) return;
    this.past.push(this.decision!);
    this.goTo(this.future.pop()!);
  }

  private goTo(state: GameState): void {
    const before = this.state;
    this.state = this.decision = state;
    this.startClock(TURN);
    this.tell({ action: null, before, state, skipped: [], timedOut: false });
  }

  // --- Clock ---

  /** Milliseconds left in this turn. */
  remaining(): number {
    if (this.state.phase === 'ended') return 0;
    return this.pausedWith ?? Math.max(0, this.deadline - performance.now());
  }

  pause(): void {
    if (this.pausedWith !== null || this.state.phase === 'ended') return;
    this.pausedWith = this.remaining();
    clearTimeout(this.timer);
  }

  resume(): void {
    if (this.pausedWith === null) return;
    const left = this.pausedWith;
    this.pausedWith = null;
    this.startClock(left);
    for (const go of this.waiting.splice(0)) go();
  }

  /** Resolves at once, or when a paused game goes on. */
  whenRunning(): Promise<void> {
    return this.pausedWith === null ? Promise.resolve() : new Promise((resolve) => this.waiting.push(resolve));
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.listeners = [];
  }

  private startClock(time: number): void {
    clearTimeout(this.timer);
    if (this.state.phase === 'ended') return;
    this.deadline = performance.now() + time;
    this.timer = setTimeout(() => {
      for (const action of timeoutActions(this.state, this.random)) this.perform(action, true);
    }, time);
  }

  private tell(update: Update): void {
    for (const listener of this.listeners) listener(update);
  }
}
