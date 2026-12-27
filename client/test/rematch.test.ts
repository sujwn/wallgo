import { describe, expect, test } from 'vitest';
import type { RoomMessage } from '../../shared/src/index.ts';
import { rematchFor } from '../src/online/rematch.ts';

const NAMES = ['Ann', 'Ben', 'Cho'];
const room = (at: RoomMessage['at'], seats: RoomMessage['seats'] = at.map((place) => (place ? 'person' : 'bot'))): RoomMessage =>
  ({ type: 'room', size: 7, seats, names: at.map((place, i) => (place ? NAMES[i]! : null)), at, host: 0 });

describe('after an online game, seen by the first player', () => {
  test('a rematch is on offer, and needs everyone', () => {
    expect(rematchFor(room(['table', 'table', 'table']), 0)).toEqual({ possible: true, asked: false, note: 'rematchAll', names: [] });
  });

  test('you hear who wants one', () => {
    expect(rematchFor(room(['table', 'rematch', 'rematch']), 0)).toEqual({ possible: true, asked: false, note: 'rematchWanted', names: ['Ben', 'Cho'] });
  });

  test('once you want one, you hear who has not agreed yet or is away', () => {
    expect(rematchFor(room(['rematch', 'rematch', 'table']), 0)).toEqual({ possible: true, asked: true, note: 'rematchWaiting', names: ['Cho'] });
    expect(rematchFor(room(['rematch', 'rematch', 'rematch'], ['person', 'away', 'person']), 0)).toMatchObject({ note: 'rematchWaiting', names: ['Ben'] });
  });

  test('bots always agree', () => {
    expect(rematchFor(room(['table', null, null]), 0)).toEqual({ possible: true, asked: false, note: null, names: [] });
  });

  test('when someone is in the lobby, the next game starts from there', () => {
    expect(rematchFor(room(['rematch', 'lobby', 'table']), 0)).toEqual({ possible: false, asked: true, note: 'rematchLobby', names: ['Ben'] });
  });

  test('when someone has left, the lobby is the place to find someone else', () => {
    expect(rematchFor(room(['table', null, 'table'], ['person', 'open', 'person']), 0)).toEqual({ possible: false, asked: false, note: 'rematchSeat', names: [] });
  });
});
