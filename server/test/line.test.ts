import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '../../shared/src/index.ts';
import { openLine } from '../src/line.ts';
import { Rooms } from '../src/rooms.ts';

let rooms: Rooms;
beforeEach(() => {
  vi.useFakeTimers();
  rooms = new Rooms();
});
afterEach(() => vi.useRealTimers());

function connect() {
  const got: ServerMessage[] = [];
  const end = vi.fn();
  const line = openLine(rooms, { send: (text) => got.push(JSON.parse(text)), end });
  const say = (message: ClientMessage) => line.receive(JSON.stringify(message));
  return { got, end, line, say, types: () => got.map(({ type }) => type) };
}

/** Two people in a lobby. */
function pair() {
  const [host, guest] = [connect(), connect()];
  host.say({ type: 'create', players: 2, size: 7, name: 'Ann' });
  const joined = host.got.find((message) => message.type === 'joined')!;
  guest.say({ type: 'join', room: joined.room, name: 'Ben' });
  const seats = () => host.got.findLast((message) => message.type === 'room')!.seats;
  expect(seats()).toEqual(['person', 'person']);
  return { host, guest, seats };
}

describe('a line that is still alive', () => {
  test('is asked for a sign of life, and stays open while it answers', () => {
    const { got, say, end, types } = connect();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(15_000);
      expect(got.at(-1)).toEqual({ type: 'ping' });
      say({ type: 'pong' });
    }
    expect(end).not.toHaveBeenCalled();
    expect(types()).toEqual(Array(10).fill('ping'));
  });

  test('takes nonsense without a word', () => {
    const { line, got, end } = connect();
    for (const text of ['nonsense', '{}', 'null']) line.receive(text);
    expect(got).toEqual([]);
    expect(end).not.toHaveBeenCalled();
  });
});

describe('a line that is cut', () => {
  test('because nobody answers: the seat is kept, and the others see it', () => {
    const { host, guest, seats } = pair();
    vi.advanceTimersByTime(15_000);
    host.say({ type: 'pong' });
    vi.advanceTimersByTime(15_000);
    expect(guest.end).toHaveBeenCalledOnce();
    expect(host.end).not.toHaveBeenCalled();
    expect(seats()).toEqual(['person', 'away']);
  });

  test('because of a flood, but not for playing on at a normal pace', () => {
    const { say, end } = connect();
    for (let second = 0; second < 5; second++) {
      for (let i = 0; i < 40; i++) say({ type: 'ping' });
      vi.advanceTimersByTime(1000);
    }
    expect(end).not.toHaveBeenCalled();
    for (let i = 0; i < 41; i++) say({ type: 'ping' });
    expect(end).toHaveBeenCalledOnce();
  });

  test('because of a message far longer than any the game sends', () => {
    const { line, end } = connect();
    line.receive('x'.repeat(1025));
    expect(end).toHaveBeenCalledOnce();
  });

  test('hears and says nothing more, even if the browser reports the end late', () => {
    const { guest, seats } = pair();
    guest.line.close();
    const before = guest.got.length;
    guest.say({ type: 'create', players: 2, size: 7, name: 'Ben' });
    guest.line.close();
    vi.advanceTimersByTime(15_000);
    expect(guest.got).toHaveLength(before);
    expect(guest.end).not.toHaveBeenCalled();
    expect(seats()).toEqual(['person', 'away']);
    expect(rooms.count).toBe(1);
  });
});
