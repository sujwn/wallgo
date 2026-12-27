import { expect } from 'vitest';
import { freeEdges, legalDestinations } from '../../shared/src/index.ts';
import type { Action, GameState } from '../../shared/src/index.ts';
import type { Update } from '../../client/src/game/game.ts';
import { OnlineSession } from '../../client/src/online/session.ts';
import type { Memory, Problem, SessionEvents } from '../../client/src/online/session.ts';
import type { OnlineGame } from '../../client/src/online/onlineGame.ts';

/** The browser's real connection code, with someone at the other end. */
export class Player {
  session!: OnlineSession;
  readonly memory: Memory;
  readonly updates: Update[] = [];
  problem: Problem | null = null;
  onTurn: ((game: OnlineGame) => void) | null = null;

  constructor(begin: (events: SessionEvents, memory: Memory) => OnlineSession | null, kept = new Map<string, string>()) {
    this.memory = {
      getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key),
    };
    this.session = begin({
      onRoom: () => {},
      onConnection: () => {},
      onProblem: (problem) => (this.problem = problem),
      onGame: (game) => {
        game.onUpdate((update) => {
          this.updates.push(update);
          setTimeout(() => this.onTurn?.(game));
        });
        setTimeout(() => this.onTurn?.(game));
      },
    }, this.memory)!;
  }
  get state(): GameState { return this.session.game!.state; }
}

/** Waits for something to become true. */
export const until = async (condition: () => unknown, what: string) => {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out waiting: ${what}`);
    await new Promise((done) => setTimeout(done, 2));
  }
};

/** Everyone in a running game, in the turn order that was drawn. `players` is filled along the way. */
export async function table(url: string, size: 2 | 3, players: Player[]): Promise<Player[]> {
  const enter = (begin: ConstructorParameters<typeof Player>[0]) => {
    const player = new Player(begin);
    players.push(player);
    return player;
  };
  const host = enter((events, memory) => OnlineSession.create(url, memory, events, size, 7, 'Ann'));
  await until(() => host.session.connected, 'the room');
  for (let seat = 1; seat < size; seat++) {
    const guest = enter((events, memory) => OnlineSession.join(url, memory, events, host.session.room, 'Ben'));
    await until(() => guest.session.connected, `guest ${seat}`);
  }
  await until(() => host.session.view?.seats.every((seat) => seat === 'person'), 'a full table');
  host.session.start();
  await until(() => players.every(({ session }) => session.game), 'the start');
  return players.sort((a, b) => a.session.seat - b.session.seat);
}

let seed = 11;
const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
const pick = <T>(options: readonly T[]): T => options[random(options.length)]!;

/** Plays one legal action at random, as soon as it is this player's turn. */
export function playRandomly(player: Player) {
  player.onTurn = (game) => {
    const { state } = game;
    if (state.current !== player.session.seat || state.phase === 'ended') return;
    const action = ((): Action => {
      if (state.phase === 'placing') {
        return { type: 'place', cell: pick(Array.from({ length: 49 }, (_, i) => i).filter((c) => !state.stones.some(({ cell }) => cell === c))) };
      }
      if (state.phase === 'wall') return { type: 'wall', edge: pick(freeEdges(state, state.stones[state.moved!.stone]!.cell)) };
      const stone = pick(state.stones.flatMap(({ owner }, id) => (owner === state.current && legalDestinations(state, id).length ? [id] : [])));
      return { type: 'move', stone, to: pick(legalDestinations(state, stone)) };
    })();
    expect(game.dispatch(action)).toBe(true);
  };
  player.onTurn(player.session.game!);
}
