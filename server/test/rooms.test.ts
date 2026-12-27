import { randomInt } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { applyAction, RECONNECT_SECONDS, TURN_SECONDS } from '../../shared/src/index.ts';
import type { Action, ClientMessage, GameMessage, GridSize, RoomMessage, ServerMessage } from '../../shared/src/index.ts';
import { IDLE_MINUTES, Rooms } from '../src/rooms.ts';
import type { SavedRoom, Store } from '../src/rooms.ts';

const TURN = TURN_SECONDS * 1000;
const GRACE = RECONNECT_SECONDS * 1000;

/** Draws the turn order in which people came, so that the host is the first player. Room IDs stay random. */
const inOrder = (below: number) => (below > 4 ? randomInt(below) : below - 1);
/** Turns that order around. */
const reversed = (below: number) => (below > 4 ? randomInt(below) : 0);

let rooms: Rooms;
beforeEach(() => {
  vi.useFakeTimers();
  rooms = new Rooms({ randomInt: inOrder });
});
afterEach(() => vi.useRealTimers());

/** Someone at the other end of a connection. */
class Player {
  readonly got: ServerMessage[] = [];
  private readonly connection = rooms.connect((message) => this.got.push(structuredClone(message)));

  send(message: ClientMessage): this {
    this.connection.receive(message);
    return this;
  }
  drop(): void {
    this.connection.close();
  }
  private last<T extends ServerMessage['type']>(type: T) {
    return this.got.findLast((message) => message.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  }
  get seat() { return this.last('joined')!; }
  get order() { return this.last('order'); }
  get room(): RoomMessage { return this.last('room')!; }
  get game(): GameMessage { return this.last('game')!; }
  get error() { return this.last('error')?.code; }
  act(action: Action, seq = this.game.seq): this {
    return this.send({ type: 'act', seq, action });
  }
}

const create = (players: 2 | 3 | 4 = 2, size: GridSize = 7) => new Player().send({ type: 'create', players, size, name: 'Ann' });
const join = (room: string) => new Player().send({ type: 'join', room, name: 'Ben' });
const rejoin = ({ seat }: Player) => new Player().send({ type: 'rejoin', room: seat.room, token: seat.token });

function startGame(): [Player, Player] {
  const host = create();
  const guest = join(host.seat.room);
  host.send({ type: 'start' });
  return [host, guest];
}

function placeAll([host, guest]: [Player, Player]) {
  host.act({ type: 'place', cell: 0 });
  guest.act({ type: 'place', cell: 2 }).act({ type: 'place', cell: 4 });
  host.act({ type: 'place', cell: 6 });
}

function playToTheEnd([host, guest]: [Player, Player]) {
  let seed = 3;
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  while (host.game.state.phase !== 'ended') {
    const { state } = host.game;
    const action: Action = state.phase === 'placing' ? { type: 'place', cell: random(49) }
      : state.phase === 'move' ? { type: 'move', stone: random(state.stones.length), to: random(49) }
      : { type: 'wall', edge: random(84) };
    if (applyAction(state, state.current, action).ok) [host, guest][state.current]!.act(action);
  }
}

function finished(): [Player, Player] {
  const table = startGame();
  playToTheEnd(table);
  return table;
}

describe('the lobby', () => {
  test('creating a room gives a valid ID and the first seat', () => {
    const host = create(3);
    expect(host.seat).toMatchObject({ seat: 0, room: expect.stringMatching(/^[A-Z0-9]{6}$/) });
    expect(host.room).toEqual({ type: 'room', size: 7, seats: ['person', 'open', 'open'], names: ['Ann', null, null], at: ['lobby', null, null], host: 0 });
  });

  test('everyone sees who joins, however the ID is typed', () => {
    const host = create();
    const guest = join(` ${host.seat.room.toLowerCase()} `);
    expect(guest.seat).toMatchObject({ seat: 1, room: host.seat.room });
    expect(guest.seat.token).not.toBe(host.seat.token);
    expect(host.room.seats).toEqual(['person', 'person']);
    expect(guest.room).toEqual(host.room);
  });

  test('everyone sees the names, and whoever has none becomes a guest', () => {
    const host = create();
    const guest = new Player().send({ type: 'join', room: host.seat.room, name: '' });
    expect(host.room.names).toEqual(['Ann', expect.stringMatching(/^guest-[a-z]{4,6}$/)]);
    const { names } = host.room;
    guest.drop();
    expect(host.room.names).toEqual(names);
    rejoin(guest);
    expect(host.room.names).toEqual(names);
  });

  test('unknown, full and running rooms are refused, each for its own reason', () => {
    expect(join('zzzzzz').error).toBe('notFound');
    const host = create();
    join(host.seat.room);
    expect(join(host.seat.room).error).toBe('full');
    host.send({ type: 'start' });
    expect(join(host.seat.room).error).toBe('started');
  });

  test('only the host can start, and only when every seat is taken', () => {
    const host = create();
    host.send({ type: 'start' });
    expect(host.game).toBeUndefined();
    const guest = join(host.seat.room);
    guest.send({ type: 'start' });
    expect(guest.game).toBeUndefined();
    host.send({ type: 'start' });
    expect(guest.game).toMatchObject({ action: null, remaining: TURN, state: { phase: 'placing', current: 0 } });
    expect(host.game).toEqual(guest.game);
  });

  test('leaving frees the seat, and the host role passes on', () => {
    const host = create(3);
    const guest = join(host.seat.room);
    host.send({ type: 'leave' });
    expect(guest.room).toMatchObject({ seats: ['open', 'person', 'open'], host: 1 });
    expect(join(host.seat.room).seat.seat).toBe(0);
  });

  test('a lost connection keeps the seat for a while, so the host can go and share the ID', () => {
    const host = create();
    const guest = join(host.seat.room);
    host.drop();
    expect(guest.room).toMatchObject({ seats: ['away', 'person'], host: 0 });
    const back = rejoin(host);
    expect(back.seat).toEqual(host.seat);
    expect(guest.room.seats).toEqual(['person', 'person']);
    vi.advanceTimersByTime(GRACE * 2);
    expect(guest.room.seats).toEqual(['person', 'person']);
  });

  test('nobody can start while someone is away, and after a minute the seat is free again', () => {
    const host = create();
    const guest = join(host.seat.room);
    guest.drop();
    host.send({ type: 'start' });
    expect(host.game).toBeUndefined();
    vi.advanceTimersByTime(GRACE);
    expect(host.room.seats).toEqual(['person', 'open']);
    expect(rejoin(guest).error).toBe('expired');
  });

  test('someone who creates or joins another room leaves the first', () => {
    const host = create();
    const guest = join(host.seat.room);
    guest.send({ type: 'create', players: 2, size: 7, name: 'Ben' });
    expect(host.room.seats).toEqual(['person', 'open']);
    expect(guest.seat).toMatchObject({ seat: 0 });
  });
});

describe('the turn order', () => {
  test('is drawn when the game starts, and everyone is told their place before the first position', () => {
    rooms = new Rooms({ randomInt: reversed });
    const [host, guest] = startGame();
    expect(host.order).toMatchObject({ seat: 1, room: { names: ['Ben', 'Ann'], host: 1 } });
    expect(guest.order).toMatchObject({ seat: 0, room: { names: ['Ben', 'Ann'], host: 1 } });
    for (const { got } of [host, guest]) expect(got.slice(-2).map(({ type }) => type)).toEqual(['order', 'game']);
    host.act({ type: 'place', cell: 0 });
    expect(guest.game.state.placed).toBe(0);
    guest.act({ type: 'place', cell: 0 });
    expect(host.game.state).toMatchObject({ placed: 1, current: 1 });
  });

  test('nobody loses their seat over it: a reload leads to the new place, and the host stays the host', () => {
    rooms = new Rooms({ randomInt: reversed });
    const [host, guest] = startGame();
    host.drop();
    expect(rejoin(host).seat.seat).toBe(1);
    guest.send({ type: 'leave' });
    expect(guest.room.host).toBe(1);
  });

  test('gives every player every place over many games', () => {
    rooms = new Rooms();
    const places = Array.from({ length: 60 }, () => {
      const host = create(3);
      for (let i = 0; i < 2; i++) join(host.seat.room);
      return host.send({ type: 'start' }).order!.seat;
    });
    expect(new Set(places)).toEqual(new Set([0, 1, 2]));
  });
});

describe('playing', () => {
  test('the host decides on the grid, everyone sees which one it is', () => {
    const host = create(2, 13);
    const guest = join(host.seat.room);
    expect(guest.room.size).toBe(13);
    host.send({ type: 'start' });
    expect(guest.game.state).toMatchObject({ size: 13, phase: 'placing', current: 0 });
    host.act({ type: 'place', cell: 168 });
    expect(guest.game.state.stones).toEqual([{ owner: 0, cell: 168 }]);
  });

  test('actions reach everyone, with the full position', () => {
    const [host, guest] = startGame();
    host.act({ type: 'place', cell: 0 });
    expect(guest.game).toMatchObject({ action: { type: 'place', cell: 0 }, state: { placed: 1, current: 1 }, timedOut: false });
    expect(host.game).toEqual(guest.game);
  });

  test('out of turn, illegal and outdated actions change nothing, and the sender gets the true position', () => {
    const [host, guest] = startGame();
    const before = host.game;
    for (const cheat of [
      () => guest.act({ type: 'place', cell: 0 }),
      () => host.act({ type: 'wall', edge: 0 }),
      () => host.act({ type: 'place', cell: 8 }),
      () => host.act({ type: 'place', cell: 999 }),
      () => host.act({ type: 'place', cell: 0 }, before.seq + 1),
      () => host.act({ type: 'place', cell: 0 }, before.seq - 1),
    ]) {
      const heard = [host.got.length, guest.got.length];
      cheat();
      expect(host.got.length + guest.got.length).toBe(heard[0]! + heard[1]! + 1);
      expect(host.game).toEqual(before);
      expect(guest.game).toEqual(before);
    }
  });

  test('the clock belongs to the server: when it runs out, the server plays', () => {
    const [host, guest] = startGame();
    vi.advanceTimersByTime(TURN - 1);
    expect(guest.game.seq).toBe(0);
    vi.advanceTimersByTime(1);
    expect(guest.game).toMatchObject({ action: { type: 'place' }, timedOut: true, remaining: TURN, state: { current: 1 } });
    expect(host.game).toEqual(guest.game);
  });

  test('moving first does not buy extra time', () => {
    const table = startGame();
    placeAll(table);
    vi.advanceTimersByTime(10_000);
    table[0].act({ type: 'move', stone: 0, to: 8 });
    expect(table[1].game.remaining).toBe(TURN - 10_000);
  });
});

describe('losing the connection during a game', () => {
  test('coming back within a minute brings the seat, the position and the time left', () => {
    const [host, guest] = startGame();
    host.act({ type: 'place', cell: 0 });
    guest.drop();
    expect(host.room.seats).toEqual(['person', 'away']);
    vi.advanceTimersByTime(20_000);
    const back = rejoin(guest);
    expect(back.game).toMatchObject({ action: null, seq: 1, remaining: TURN - 20_000, state: { placed: 1 } });
    back.act({ type: 'place', cell: 2 });
    expect(host.game.state.placed).toBe(2);
  });

  test('after a minute a bot takes the seat for good and plays on', () => {
    const [host, guest] = startGame();
    host.act({ type: 'place', cell: 0 });
    guest.drop();
    vi.advanceTimersByTime(GRACE);
    expect(host.room.seats).toEqual(['person', 'bot']);
    vi.advanceTimersByTime(5000);
    expect(host.game.state).toMatchObject({ placed: 3, current: 0 });
    expect(rejoin(guest).error).toBe('expired');
  });

  test('leaving on purpose hands the seat to a bot at once', () => {
    const [host, guest] = startGame();
    placeAll([host, guest]);
    host.send({ type: 'leave' });
    expect(guest.room).toEqual({ type: 'room', size: 7, seats: ['bot', 'person'], names: [null, 'Ben'], at: [null, 'table'], host: 1 });
    vi.advanceTimersByTime(5000);
    expect(guest.game.state).toMatchObject({ phase: 'move', current: 1 });
  });

  test('a wrong token gets nothing', () => {
    const [host] = startGame();
    expect(new Player().send({ type: 'rejoin', room: host.seat.room, token: 'guess' }).error).toBe('expired');
  });

  test('a second tab takes over from the first, whose closing then changes nothing', () => {
    const [host, guest] = startGame();
    const tab = rejoin(host);
    expect(host.error).toBe('replaced');
    host.drop();
    expect(guest.room.seats).toEqual(['person', 'person']);
    tab.act({ type: 'place', cell: 0 });
    expect(guest.game.state.placed).toBe(1);
  });
});

describe('after the game', () => {
  test('a rematch starts in the same room once everyone has agreed, whoever is first', () => {
    const [host, guest] = finished();
    expect(guest.game.state.result).not.toBeNull();
    const { game, seq } = guest.game;
    guest.send({ type: 'rematch' });
    expect(host.room.at).toEqual(['table', 'rematch']);
    guest.send({ type: 'rematch' });
    host.send({ type: 'start' });
    expect(guest.game.game).toBe(game);
    host.send({ type: 'rematch' });
    expect(guest.order!.room.at).toEqual(['table', 'table']);
    expect(guest.game).toMatchObject({ game: game + 1, action: null, state: { phase: 'placing', placed: 0 } });
    expect(guest.game.seq).toBeGreaterThan(seq);
  });

  test('nothing restarts or ends a game that is still going', () => {
    const [host, guest] = startGame();
    host.act({ type: 'place', cell: 0 }).send({ type: 'start' }).send({ type: 'rematch' }).send({ type: 'lobby' });
    guest.send({ type: 'rematch' }).drop();
    expect(host.game.state.placed).toBe(1);
    expect(host.room.at).toEqual(['table', 'table']);
  });

  test('a rematch waits for someone who lost the connection', () => {
    const [host, guest] = finished();
    const { game } = host.game;
    guest.send({ type: 'rematch' }).drop();
    host.send({ type: 'rematch' });
    expect(host.game.game).toBe(game);
    const back = rejoin(guest);
    expect(host.game.game).toBe(game + 1);
    expect(back.game).toEqual(host.game);
  });

  test('a bot that took over plays on in a rematch', () => {
    const table = startGame();
    table[1].send({ type: 'leave' });
    const [host] = table;
    while (host.game.state.phase !== 'ended') vi.advanceTimersByTime(TURN);
    const { game } = host.game;
    host.send({ type: 'rematch' });
    expect(host.game.game).toBe(game + 1);
    expect(host.room.seats.toSorted()).toEqual(['bot', 'person']);
  });

  test('from the lobby, the host starts the next game when everyone is back', () => {
    const [host, guest] = finished();
    const { game } = host.game;
    host.send({ type: 'lobby' });
    expect(guest.room.at).toEqual(['lobby', 'table']);
    host.send({ type: 'start' });
    guest.send({ type: 'rematch' });
    expect(host.game.game).toBe(game);
    guest.send({ type: 'lobby' });
    guest.send({ type: 'start' });
    expect(host.game.game).toBe(game);
    host.send({ type: 'start' });
    expect(guest.game).toMatchObject({ game: game + 1, state: { phase: 'placing' } });
  });

  test('whoever went back takes back their wish for a rematch', () => {
    const [host, guest] = finished();
    const { game } = host.game;
    guest.send({ type: 'rematch' }).send({ type: 'lobby' });
    host.send({ type: 'rematch' });
    expect(host.game.game).toBe(game);
  });

  test('a reload leads back to where you were: the result, or the lobby', () => {
    const [host, guest] = finished();
    guest.send({ type: 'lobby' });
    host.drop();
    guest.drop();
    expect(rejoin(host).game.state.phase).toBe('ended');
    expect(rejoin(guest).game).toBeUndefined();
  });

  test('a seat given up after the game is free for someone new, and not for a bot', () => {
    const [host, guest] = finished();
    const { game } = host.game;
    expect(join(host.seat.room).error).toBe('started');
    host.send({ type: 'rematch' });
    guest.send({ type: 'leave' });
    expect(host.room).toMatchObject({ seats: ['person', 'open'], host: 0 });
    expect(host.game.game).toBe(game);
    const friend = join(host.seat.room);
    expect(friend.game).toBeUndefined();
    host.send({ type: 'lobby' });
    host.send({ type: 'start' });
    expect(friend.game).toMatchObject({ game: game + 1, state: { phase: 'placing' } });
  });

  test('back in the lobby, bots make room for people', () => {
    const table = startGame();
    table[1].send({ type: 'leave' });
    const [host] = table;
    while (host.game.state.phase !== 'ended') vi.advanceTimersByTime(TURN);
    host.send({ type: 'lobby' });
    expect(host.room.seats).toEqual(['person', 'open']);
    expect(join(host.seat.room).seat.seat).toBe(1);
  });
});

describe('cleaning up', () => {
  test('a room goes when the last person leaves, or stays away', () => {
    const [host, guest] = startGame();
    host.send({ type: 'leave' });
    expect(rooms.count).toBe(1);
    guest.drop();
    expect(rooms.count).toBe(1);
    vi.advanceTimersByTime(GRACE);
    expect(rooms.count).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a room where nobody does anything for a long time is closed', () => {
    const host = create();
    vi.advanceTimersByTime(IDLE_MINUTES * 60_000 - 1);
    expect(rooms.count).toBe(1);
    vi.advanceTimersByTime(1);
    expect(host.error).toBe('closed');
    expect(rooms.count).toBe(0);
  });

  test('there is a limit to the number of rooms', () => {
    rooms = new Rooms({ limit: 1 });
    create();
    expect(create().error).toBe('busy');
  });

  test('two rooms never get the same ID', () => {
    const digits = [1, 1, 2];
    rooms = new Rooms({ randomInt: () => digits[Math.floor(calls++ / 6)] ?? 3 });
    let calls = 0;
    const [a, b] = [create(), create()];
    expect(a.seat.room).toBe('BBBBBB');
    expect(b.seat.room).toBe('CCCCCC');
  });
});

describe('a restart of the server', () => {
  /** What is written down, as text, so that nothing of the old server can live on in it. */
  let kept: Map<string, string>;
  let store: Store;
  beforeEach(() => {
    kept = new Map();
    store = {
      load: () => [...kept.values()].map((text) => JSON.parse(text) as SavedRoom),
      save: (room) => void kept.set(room.id, JSON.stringify(room)),
      remove: (id) => void kept.delete(id),
    };
    rooms = new Rooms({ randomInt: inOrder, store });
  });
  /** The old server is gone with all its timers and connections, and a new one takes over. */
  const restart = () => {
    vi.clearAllTimers();
    rooms = new Rooms({ randomInt: inOrder, store });
  };

  test('does not end a game: both come back to their seats and play on', () => {
    const table = startGame();
    placeAll(table);
    const before = table[0].game;
    restart();
    const [host, guest] = table.map(rejoin) as [Player, Player];
    for (const [i, player] of [host, guest].entries()) {
      expect(player.seat).toEqual(table[i]!.seat);
      expect(player.game).toMatchObject({ game: before.game, seq: before.seq, state: before.state, remaining: TURN });
    }
    expect(host.room).toMatchObject({ seats: ['person', 'person'], names: ['Ann', 'Ben'], host: 0 });
    const { cell } = host.game.state.stones[0]!;
    host.act({ type: 'move', stone: 0, to: cell });
    expect(guest.game).toMatchObject({ seq: before.seq + 1, state: { phase: 'wall' } });
  });

  test('in the middle of a turn keeps the move that was made', () => {
    const table = startGame();
    placeAll(table);
    table[0].act({ type: 'move', stone: 0, to: table[0].game.state.stones[0]!.cell });
    restart();
    expect(rejoin(table[0]).game.state).toMatchObject({ phase: 'wall', current: 0 });
  });

  test('keeps the lobby, too, and the host can start', () => {
    const [host, guest] = [create(2, 13), new Player()];
    guest.send({ type: 'join', room: host.seat.room, name: 'Ben' });
    restart();
    const back = [host, guest].map(rejoin) as [Player, Player];
    expect(back[0].room).toMatchObject({ size: 13, seats: ['person', 'person'], at: ['lobby', 'lobby'] });
    back[0].send({ type: 'start' });
    expect(back[1].game.state).toMatchObject({ size: 13, phase: 'placing' });
  });

  test('keeps the result and who wants a rematch', () => {
    const table = finished();
    table[0].send({ type: 'rematch' });
    restart();
    const [host, guest] = table.map(rejoin) as [Player, Player];
    expect(host.room.at).toEqual(['rematch', 'table']);
    expect(host.game.state.phase).toBe('ended');
    guest.send({ type: 'rematch' });
    expect(host.game).toMatchObject({ game: table[0].game.game + 1, state: { phase: 'placing' } });
  });

  test('gives everyone a minute to return, then a bot plays for whoever does not', () => {
    const table = startGame();
    restart();
    const host = rejoin(table[0]);
    expect(host.room.seats).toEqual(['person', 'away']);
    vi.advanceTimersByTime(GRACE);
    expect(host.room.seats).toEqual(['person', 'bot']);
  });

  test('does not stop a bot that was about to play', () => {
    const [host, guest] = startGame();
    guest.send({ type: 'leave' });
    host.act({ type: 'place', cell: 0 });
    expect(host.game.state).toMatchObject({ current: 1, placed: 1 });
    restart();
    const back = rejoin(host);
    vi.advanceTimersByTime(5000);
    expect(back.game.state).toMatchObject({ current: 0, placed: 3 });
  });

  test('clears away rooms that nobody returns to, and nothing stays of a closed one', () => {
    startGame();
    const host = create();
    expect(kept.size).toBe(2);
    host.send({ type: 'leave' });
    expect(kept.size).toBe(1);
    restart();
    expect(rooms.count).toBe(1);
    vi.advanceTimersByTime(GRACE);
    expect([rooms.count, kept.size]).toEqual([0, 0]);
  });

  test('ignores and removes rooms saved in another form, by an older version', () => {
    const [host] = startGame();
    const id = host.seat.room;
    kept.set(id, JSON.stringify({ ...JSON.parse(kept.get(id)!), form: 0 }));
    restart();
    expect(rejoin(host).error).toBe('expired');
    expect(kept.size).toBe(0);
  });

  test('is all that is lost when saving fails: the game itself goes on', () => {
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fail = () => { throw new Error('no space left'); };
    store = { load: fail, save: fail, remove: fail };
    restart();
    const [host, guest] = startGame();
    host.act({ type: 'place', cell: 0 });
    expect(guest.game.state.placed).toBe(1);
    host.send({ type: 'leave' });
    guest.send({ type: 'leave' });
    expect(rooms.count).toBe(0);
    expect(complaint).toHaveBeenCalled();
    complaint.mockRestore();
  });
});
