import { beforeEach, describe, expect, test, vi } from 'vitest';
import { setLanguage } from '../src/i18n/index.ts';
import { botSeats, drawPlace, localSeats, onlineSeats, seatName, seatNames } from '../src/game/seats.ts';
import type { Seat } from '../src/game/seats.ts';

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: {} });
  setLanguage('en');
});

const seats = (...kinds: Seat['kind'][]): Seat[] => kinds.map((kind, i) => ({ kind, name: `name${i}` }));

describe('who sits where', () => {
  test('against bots, you sit where you chose, and bots take the rest', () => {
    const table = botSeats({ players: 3, level: 'hard' }, 1, 'Dana');
    expect(table.map(({ kind }) => kind)).toEqual(['hard', 'human', 'hard']);
    expect(table[1]!.name).toBe('Dana');
  });
  test('a random place can be any at the table', () => {
    expect([0, 0.3, 0.6, 0.99].map((n) => drawPlace(4, [], () => n).at(-1))).toEqual([0, 1, 2, 3]);
  });
  test.each([2, 3, 4])('of %i random places, each comes up once before any comes back', (players) => {
    let drawn: readonly number[] = [];
    for (let round = 0; round < 5; round++) {
      const places = Array.from({ length: players }, () => (drawn = drawPlace(players, drawn)).at(-1)!);
      expect(places.sort()).toEqual([0, 1, 2, 3].slice(0, players));
    }
  });
  test('places from a larger table do not count at a smaller one', () => {
    expect(drawPlace(2, [3, 0, 2], () => 0)).toEqual([0, 1]);
  });
  test('people sharing a device are numbered in turn order, without display names', () => {
    const table = localSeats(3);
    expect(table.map(({ kind }) => kind)).toEqual(['human', 'human', 'human']);
    expect(table.map((_, player) => seatName(table, player))).toEqual(['Player 1', 'Player 2', 'Player 3']);
  });
});

describe('names at the table', () => {
  const all = (table: Seat[]) => table.map((_, player) => seatName(table, player));

  test('one person among bots is "You", and several bots are numbered', () => {
    expect(all(seats('easy', 'human', 'hard'))).toEqual(['Bot 1', 'You', 'Bot 2']);
  });
  test('a single bot needs no number', () => {
    expect(all(seats('human', 'hard'))).toEqual(['You', 'Bot']);
  });
  test('online you are "You", others go by their name, and a stand-in is a bot', () => {
    const table = onlineSeats({ seats: ['person', 'away', 'person', 'bot'], names: ['Ann', 'Ben', 'Dana', null] }, 2);
    expect(table.map(({ kind }) => kind)).toEqual(['remote', 'away', 'human', 'medium']);
    expect(all(table)).toEqual(['Ann', 'Ben', 'You', 'Bot']);
  });
  test('several names are listed the way the language does it', () => {
    expect(seatNames(seats('human', 'easy', 'easy'), [0, 1, 2])).toBe('You, Bot 1, and Bot 2');
    setLanguage('ko');
    expect(seatNames(seats('human', 'easy', 'easy'), [0, 1, 2])).toBe('나, 봇 1, 봇 2');
  });
});
