import { chooseTurn } from '../../../shared/src/index.ts';
import type { Action, Difficulty, GameState } from '../../../shared/src/index.ts';

export interface Question {
  readonly id: number;
  readonly state: GameState;
  readonly level: Difficulty;
}
export interface Answer {
  readonly id: number;
  readonly actions: readonly Action[];
}

// The search runs here, away from the page, so the board never stutters while a bot thinks.
self.addEventListener('message', ({ data: { id, state, level } }: MessageEvent<Question>) => {
  const actions = chooseTurn(state, level, { random: Math.random, now: () => performance.now() });
  self.postMessage({ id, actions } satisfies Answer);
});
