import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WebSocket as RawSocket } from 'ws';
import { freeEdges, legalDestinations, SOCKET_PATH } from '../../shared/src/index.ts';
import type { Action, GameState } from '../../shared/src/index.ts';
import type { Update } from '../../client/src/game/game.ts';
import { OnlineSession } from '../../client/src/online/session.ts';
import type { Memory, Problem, SessionEvents } from '../../client/src/online/session.ts';
import type { OnlineGame } from '../../client/src/online/onlineGame.ts';
import type { Rooms } from '../src/rooms.ts';
import { serveRooms } from '../src/sockets.ts';

// These tests run the real server and the browser's real connection code, over a real network socket.
let http: Server;
let rooms: Rooms;
let url: string;
let players: Player[];

async function listen(mostPerSecond?: number): Promise<void> {
  http = createServer();
  rooms = serveRooms(http, mostPerSecond);
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}${SOCKET_PATH}`;
}

async function shut(): Promise<void> {
  for (const { session } of players) session.leave();
  http.closeAllConnections();
  await new Promise((done) => http.close(done));
}

beforeEach(async () => {
  players = [];
  await listen();
});
afterEach(shut);

class Player {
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
    players.push(this);
  }
  get state(): GameState { return this.session.game!.state; }
}

const until = async (condition: () => unknown, what: string) => {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out waiting: ${what}`);
    await new Promise((done) => setTimeout(done, 2));
  }
};

/** Everyone in a running game, in the turn order that was drawn. */
async function table(size: 2 | 3): Promise<Player[]> {
  const host = new Player((events, memory) => OnlineSession.create(url, memory, events, size, 7, 'Ann'));
  await until(() => host.session.connected, 'the room');
  for (let seat = 1; seat < size; seat++) {
    const guest = new Player((events, memory) => OnlineSession.join(url, memory, events, host.session.room, 'Ben'));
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
function playRandomly(player: Player) {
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

describe('playing online', () => {
  test('two clients play a full game and a rematch, and agree on every position', async () => {
    // These two play faster than people ever could, which would count as a flood.
    await shut();
    await listen(Infinity);
    const [host, guest] = await table(2) as [Player, Player];
    players.forEach(playRandomly);
    await until(() => players.every(({ state }) => state.phase === 'ended'), 'the end');
    expect(host.state).toEqual(guest.state);
    expect(host.state.result!.winners.length).toBeGreaterThan(0);
    expect(host.updates.map(({ state }) => state)).toEqual(guest.updates.map(({ state }) => state));
    // Nobody ever had to be corrected by the server.
    expect([...host.updates, ...guest.updates].filter(({ action }) => action === null)).toEqual([]);

    const ended = guest.session.game;
    for (const { session } of players) session.rematch();
    await until(() => guest.session.game !== ended && host.session.game, 'the rematch');
    await until(() => players.every(({ state }) => state.phase === 'ended'), 'the end of the rematch');
    expect(host.state).toEqual(guest.state);
  }, 20_000);

  test('after a game, everyone can go back to the lobby and play again from there', async () => {
    await shut();
    await listen(Infinity);
    const [host, guest] = (await table(2)).sort((a, b) => Number(b.session.isHost) - Number(a.session.isHost)) as [Player, Player];
    players.forEach(playRandomly);
    await until(() => players.every(({ state }) => state.phase === 'ended'), 'the end');
    for (const player of players) player.onTurn = null;
    for (const { session } of players) {
      expect(session.toLobby()).toBe(true);
      expect(session.game).toBeNull();
    }
    await until(() => host.session.view!.at.every((at) => at === 'lobby'), 'everyone in the lobby');
    host.session.start();
    await until(() => players.every(({ session }) => session.game), 'the next game');
    expect(guest.state).toMatchObject({ phase: 'placing', placed: 0 });
  }, 20_000);

  test('a dropped connection comes back by itself and the game goes on', async () => {
    const [host, guest] = await table(2) as [Player, Player];
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => guest.state.placed === 1, 'the first stone');
    (guest.session as unknown as { socket: WebSocket }).socket.close();
    await until(() => host.session.view!.seats[1] === 'away', 'the host to see it');
    expect(guest.session.game!.dispatch({ type: 'place', cell: 2 })).toBe(false);
    await until(() => guest.session.connected && host.session.view!.seats[1] === 'person', 'the return');
    expect(guest.session.game!.dispatch({ type: 'place', cell: 2 })).toBe(true);
    await until(() => host.state.placed === 2, 'the second stone');
  });

  test('reloading the page leads back to the same seat', async () => {
    const [host, guest] = await table(2) as [Player, Player];
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => guest.state.placed === 1, 'the first stone');
    const kept = new Map([['wallgo.room', guest.memory.getItem('wallgo.room')!]]);
    const reloaded = new Player((events, memory) => OnlineSession.resume(url, memory, events), kept);
    await until(() => reloaded.session.game, 'the game');
    expect(reloaded.session.seat).toBe(1);
    expect(reloaded.state).toEqual(host.state);
    expect(guest.problem).toBe('replaced');
  });

  test('with three players, one who leaves is replaced by a bot and the others finish', async () => {
    const [host, second, third] = await table(3) as [Player, Player, Player];
    third.session.leave();
    await until(() => host.session.view!.seats[2] === 'bot', 'the bot');
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => second.state.placed === 1, 'the first stone');
    second.session.game!.dispatch({ type: 'place', cell: 1 });
    await until(() => host.state.placed === 4, 'the bot to place both its stones');
    expect(host.state).toMatchObject({ current: 1 });
  });

  test('joining a room that does not exist says so, and nothing is remembered', async () => {
    const lost = new Player((events, memory) => OnlineSession.join(url, memory, events, 'ZZZZZZ', 'Ben'));
    await until(() => lost.problem, 'the answer');
    expect(lost.problem).toBe('notFound');
    expect(lost.memory.getItem('wallgo.room')).toBeNull();
    expect(OnlineSession.resume(url, lost.memory, {} as SessionEvents)).toBeNull();
  });
});

describe('unfriendly visitors', () => {
  const raw = async () => {
    const socket = new RawSocket(url);
    socket.on('error', () => {});
    await new Promise((done) => socket.once('open', done));
    return socket;
  };
  const closed = (socket: RawSocket) => new Promise((done) => socket.once('close', done));

  test('nonsense is ignored', async () => {
    const socket = await raw();
    for (const text of ['nonsense', '{}', '{"type":"act","seq":0,"action":{"type":"cancelMove"}}', '{"type":"start"}']) socket.send(text);
    socket.send('{"type":"ping"}');
    const answer = await new Promise((done) => socket.once('message', (data) => done(String(data))));
    expect(answer).toBe('{"type":"pong"}');
    socket.close();
  });

  test('floods and oversized messages end the connection, and the server lives on', async () => {
    const flood = await raw();
    for (let i = 0; i < 100; i++) flood.send('{"type":"create","players":2,"size":7}');
    await closed(flood);
    const big = await raw();
    big.send('x'.repeat(5000));
    await closed(big);
    await table(2);
    expect(rooms.count).toBeGreaterThan(0);
  });
});
