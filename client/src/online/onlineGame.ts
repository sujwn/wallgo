import { applyAction, endsTurn, TURN_SECONDS } from '../../../shared/src/index.ts';
import type { Action, ClientMessage, GameMessage, GameState, PlayerId } from '../../../shared/src/index.ts';
import type { Game, Update } from '../game/game.ts';

/**
 * One player's view of a game on the server. Your own actions show at once and
 * are sent along; the server's answer then either agrees or replaces them.
 */
export class OnlineGame implements Game {
  state: GameState;
  readonly canUndo = false;
  readonly canRedo = false;
  readonly canPause = false;
  private seq: number;
  private deadline = 0;
  private readonly seat: PlayerId;
  /** Returns false while there is no connection. */
  private readonly send: (message: ClientMessage) => boolean;
  /** Positions after your own actions that the server has not answered yet, by number. */
  private readonly expected = new Map<number, string>();
  private listeners: ((update: Update) => void)[] = [];

  constructor(seat: PlayerId, first: GameMessage, send: (message: ClientMessage) => boolean) {
    this.seat = seat;
    this.send = send;
    this.state = first.state;
    this.seq = first.seq;
    this.setClock(first.remaining);
  }

  onUpdate(listener: (update: Update) => void): void {
    this.listeners.push(listener);
  }

  dispatch(action: Action): boolean {
    const before = this.state;
    const result = applyAction(before, this.seat, action);
    if (!result.ok || !this.send({ type: 'act', seq: this.seq, action })) return false;
    this.state = result.state;
    this.seq++;
    this.expected.set(this.seq, JSON.stringify(result.state));
    if (endsTurn(action)) this.setClock(TURN_SECONDS * 1000);
    this.tell({ action, before, state: result.state, skipped: result.skipped, timedOut: false });
    return true;
  }

  receive({ seq, action, state, skipped, timedOut, remaining }: GameMessage): void {
    const position = JSON.stringify(state);
    const agreed = action !== null && this.expected.get(seq) === position;
    this.expected.delete(seq);
    if (agreed) {
      // Later actions of yours may still be on their way.
      if (seq === this.seq) this.setClock(remaining);
      return;
    }
    const before = this.state;
    const next = seq === this.seq + 1 && action !== null;
    this.expected.clear();
    this.state = state;
    this.seq = seq;
    this.setClock(remaining);
    if (next) this.tell({ action, before, state, skipped, timedOut });
    else if (JSON.stringify(before) !== position) this.tell({ action: null, before, state, skipped, timedOut });
  }

  remaining(): number {
    return this.state.phase === 'ended' ? 0 : Math.max(0, this.deadline - performance.now());
  }

  undo(): void {}
  redo(): void {}
  pause(): void {}
  resume(): void {}

  dispose(): void {
    this.listeners = [];
  }

  private setClock(remaining: number): void {
    this.deadline = performance.now() + remaining;
  }

  private tell(update: Update): void {
    for (const listener of this.listeners) listener(update);
  }
}
