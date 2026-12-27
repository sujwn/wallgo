import { describe, expect, test } from 'vitest';
import { BOARD_STYLES, nextBoard, readSettings } from '../src/settings.ts';

const system = { languages: ['ko-KR'], reducedMotion: true, random: () => 0 };

describe('the board for the next match', () => {
  test('is the chosen one', () => {
    for (const board of BOARD_STYLES) expect(nextBoard(board, 'classic')).toBe(board);
  });

  test('is any other than the last one if left to chance', () => {
    const draws = (last: 'white' | null) => new Set(Array.from({ length: 100 }, (_, i) => nextBoard('random', last, () => i / 100)));
    expect(draws(null)).toEqual(new Set(BOARD_STYLES));
    expect(draws('white')).toEqual(new Set(['classic', 'basic', 'glossy', 'black']));
  });
});

describe('saved settings', () => {
  test('without anything saved, follow the browser', () => {
    expect(readSettings(null, system)).toEqual({
      language: 'ko', sound: true, theme: 'light', reducedMotion: true, highContrast: false,
      setup: { players: 2, size: 7, level: 'medium', side: 0, undo: true },
      local: { players: 2, size: 7, undo: true },
      name: 'guest-aaaa', board: 'classic', places: [],
    });
  });

  test('saved choices win over the browser', () => {
    const saved = JSON.stringify({ language: 'en', theme: 'dark', reducedMotion: false, sound: false });
    expect(readSettings(saved, system)).toMatchObject({ language: 'en', theme: 'dark', reducedMotion: false, sound: false });
  });

  test.each(['not json', '[]', '7', '{"language":"xx","theme":3,"sound":"yes","setup":{"players":9,"size":8,"level":"god","side":7},"local":{"size":"11"}}'])(
    'broken or outdated data falls back to the defaults: %s', (saved) => {
      expect(readSettings(saved, system)).toEqual(readSettings(null, system));
    });

  test('a random side and the last game on this device are remembered', () => {
    const saved = JSON.stringify({ local: { players: 4, size: 13, undo: false }, setup: { players: 3, size: 11, side: 'random' } });
    expect(readSettings(saved, system)).toMatchObject({ local: { players: 4, size: 13, undo: false }, setup: { players: 3, size: 11, side: 'random' } });
    expect(readSettings('{"local":{"players":1}}', system).local).toEqual({ players: 2, size: 7, undo: true });
  });

  test('a saved name is kept, and one that cannot be shown is replaced', () => {
    expect(readSettings('{"name":"Dana"}', system).name).toBe('Dana');
    for (const name of ['"  "', '7', 'null']) expect(readSettings(`{"name":${name}}`, system).name).toBe('guest-aaaa');
  });

  test('a guest from before gets a name of the new kind', () => {
    expect(readSettings('{"name":"guest-x7k"}', system).name).toBe('guest-aaaa');
    expect(readSettings('{"name":"guest-dana"}', system).name).toBe('guest-dana');
  });

  test('the places that Random has given out are remembered', () => {
    expect(readSettings('{"places":[2,0]}', system).places).toEqual([2, 0]);
    for (const places of ['[4]', '["1"]', '3', '[0.5]']) expect(readSettings(`{"places":${places}}`, system).places).toEqual([]);
  });

  test('a language that is gone gives way to one the browser prefers', () => {
    expect(readSettings('{"language":"id"}', system).language).toBe('ko');
    expect(readSettings('{"language":"id"}', { ...system, languages: ['id-ID'] }).language).toBe('en');
  });

  test('the board style is remembered, and an unknown one becomes the classic board', () => {
    expect(BOARD_STYLES).toEqual(['classic', 'basic', 'glossy', 'white', 'black']);
    for (const board of [...BOARD_STYLES, 'random']) expect(readSettings(JSON.stringify({ board }), system).board).toBe(board);
    for (const board of ['marble', 3, null]) expect(readSettings(JSON.stringify({ board }), system).board).toBe('classic');
  });

  test('your side must exist at the table', () => {
    const setup = (players: number, side: number) =>
      readSettings(JSON.stringify({ setup: { players, side, level: 'hard', undo: false } }), system).setup;
    expect(setup(4, 3)).toEqual({ players: 4, size: 7, side: 3, level: 'hard', undo: false });
    expect(setup(2, 3).side).toBe(0);
  });
});
