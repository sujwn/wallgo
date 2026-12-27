import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { detectLanguage, LANGUAGE_NAMES, LANGUAGES } from '../src/i18n/index.ts';

const keys = (text: string) => text.split('`').length - 1;
const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();

describe('translations', () => {
  test.each(['ko'] as const)('%s has every message, with the same placeholders and keys as English', (code) => {
    expect(Object.keys(LANGUAGES[code]).sort()).toEqual(Object.keys(LANGUAGES.en).sort());
    for (const [key, text] of Object.entries(LANGUAGES.en)) {
      const translated = LANGUAGES[code][key as keyof typeof LANGUAGES.en];
      expect(translated.trim(), key).not.toBe('');
      expect(placeholders(translated), key).toEqual(placeholders(text));
      expect(keys(text) % 2, key).toBe(0);
      expect(keys(translated), key).toBe(keys(text));
    }
  });

  // 을 or 를, 이 or 가: the right one depends on the last sound of the name, which can be anything.
  test('no Korean message puts a particle that may be wrong after a value', () => {
    for (const [key, text] of Object.entries(LANGUAGES.ko)) expect(text, key).not.toMatch(/\}(을|를|이|가|은|는|와|과|로|으로|이나|나)(?![가-힣])/);
  });

  test('the font files contain every character used (run "npm run fonts" if this fails)', () => {
    const covered = new Set(readFileSync(new URL('../src/i18n/font-characters.txt', import.meta.url), 'utf8'));
    const used = new Set(Object.values(LANGUAGES).flatMap((m) => Object.values(m)).join('') + Object.values(LANGUAGE_NAMES).join(''));
    expect([...used].filter((character) => !covered.has(character))).toEqual([]);
  });
});

describe('choosing a language', () => {
  test.each([
    [['ko-KR', 'en'], 'ko'], [['fr', 'en-GB'], 'en'], [['id-ID', 'ko'], 'ko'], [['fr', 'de'], 'en'], [[], 'en'],
  ] as const)('%j gives %s', (preferred, expected) => {
    expect(detectLanguage(preferred)).toBe(expected);
  });
});
