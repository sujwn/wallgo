import type { Action, Difficulty, GameState } from '../../../shared/src/index.ts';
import type { LocalGame } from './localGame.ts';
import { isBot } from './seats.ts';
import type { Seat } from './seats.ts';

export type Think = (state: GameState, level: Difficulty) => Promise<readonly Action[]>;

/** Even a quick bot takes this long, so its turn does not flash by. */
const SHORTEST_THOUGHT = 500;
/** Between a bot's wall-break, its move and its wall. */
const BETWEEN_ACTIONS = 350;

const wait = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time));

/** Plays the bots' turns in a local game. */
export class BotDriver {
  private readonly game: LocalGame;
  private readonly seats: readonly Seat[];
  private readonly think: Think;
  private running = false;
  private stopped = false;

  constructor(game: LocalGame, seats: readonly Seat[], think: Think) {
    this.game = game;
    this.seats = seats;
    this.think = think;
    game.onUpdate(() => void this.run());
    void this.run();
  }

  dispose(): void {
    this.stopped = true;
  }

  /** Plays until a person's turn comes up. */
  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let level = this.botToPlay(); level !== null; level = this.botToPlay()) {
        let expected = this.game.state;
        const [actions] = await Promise.all([this.think(expected, level), wait(SHORTEST_THOUGHT)]);
        for (const [i, action] of actions.entries()) {
          if (i > 0) await wait(BETWEEN_ACTIONS);
          await this.game.whenRunning();
          // After an undo or a timeout the position is another one, and this turn no longer fits.
          if (this.stopped || this.game.state !== expected || !this.game.dispatch(action)) break;
          expected = this.game.state;
        }
      }
    } finally {
      this.running = false;
    }
  }

  private botToPlay(): Difficulty | null {
    const { phase, current } = this.game.state;
    const seat = this.seats[current]!;
    return this.stopped || phase === 'ended' || !isBot(seat) ? null : seat.kind;
  }
}
