import { applyAction, chooseTurn, createGame } from '../../../shared/src/index.ts';
import type { GameState } from '../../../shared/src/index.ts';
import type { BoardView } from '../board/boardView.ts';
import type { Think } from './botDriver.ts';

/** Turns already played when the menu opens, so the board has something to show. */
const HEAD_START = 14;
const BETWEEN_TURNS = 1400;
const BETWEEN_ACTIONS = 450;
const AFTER_THE_END = 5000;

/** Two bots quietly playing in the menu. With reduced motion, or where the board has no room, a position that stands still. */
export class Demo {
  private readonly board: BoardView;
  private readonly think: Think;
  private readonly still: () => boolean;
  private stopped = false;

  /** `still` is asked again before every move, so the setting works at once. */
  constructor(board: BoardView, think: Think, still: () => boolean) {
    this.board = board;
    this.think = think;
    this.still = still;
    board.events = { onWallLanded() {}, onStoneLanded() {}, onTerritory() {} };
    board.clearAll();
    const state = opening();
    board.show(state, false);
    void this.run(state);
  }

  dispose(): void {
    this.stopped = true;
  }

  private async run(state: GameState): Promise<void> {
    for (;;) {
      const [actions] = await Promise.all([this.think(state, 'medium'), this.wait(BETWEEN_TURNS)]);
      for (const action of actions) {
        while ((this.still() || document.hidden) && !this.stopped) await this.wait(BETWEEN_TURNS);
        if (this.stopped) return;
        const result = applyAction(state, state.current, action);
        if (!result.ok) return;
        state = result.state;
        this.board.show(state);
        await this.wait(BETWEEN_ACTIONS);
      }
      if (state.phase !== 'ended') continue;
      await this.wait(AFTER_THE_END);
      if (this.stopped) return;
      state = opening();
      this.board.clearAll();
      this.board.show(state, false);
    }
  }

  private readonly wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
}

function opening(): GameState {
  let state = createGame(2);
  for (let turn = 0; turn < HEAD_START && state.phase !== 'ended'; turn++) {
    for (const action of chooseTurn(state, 'medium', { random: Math.random, now: () => 0 })) {
      const result = applyAction(state, state.current, action);
      if (result.ok) state = result.state;
    }
  }
  return state;
}
