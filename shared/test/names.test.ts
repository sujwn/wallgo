import { describe, expect, test } from 'vitest';
import { cleanName, guestName, NAME_LENGTH } from '../src/index.ts';
import { seeded } from './helpers.ts';

describe('display names', () => {
  test.each([
    ['  Dana  ', 'Dana'], ['a \n\t b', 'a b'], ['민수', '민수'], ['Zoë 🐢', 'Zoë 🐢'],
    ['\u202Eevil\u0000', 'evil'], ['\u200B\u3164 ', ''], ['', ''],
  ])('%j becomes %j', (typed, expected) => {
    expect(cleanName(typed)).toBe(expected);
  });

  test('long names are cut, never in the middle of a character', () => {
    expect(cleanName('🐢'.repeat(40))).toBe('🐢'.repeat(NAME_LENGTH));
    expect(cleanName(`${'a'.repeat(NAME_LENGTH - 1)} b`)).toBe('a'.repeat(NAME_LENGTH - 1));
  });

  test('guests get a random name that is a valid one', () => {
    const names = Array.from({ length: 20 }, (_, i) => guestName(seeded(i)));
    for (const name of names) {
      expect(name).toMatch(/^guest-[a-z]{4,6}$/);
      expect(cleanName(name)).toBe(name);
    }
    expect(new Set(names).size).toBeGreaterThan(15);
    expect(new Set(names.map((name) => name.length - 'guest-'.length))).toEqual(new Set([4, 5, 6]));
  });
});
