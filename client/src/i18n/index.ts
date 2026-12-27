import { en } from './en.ts';
import type { Messages } from './en.ts';
import { ko } from './ko.ts';

export const LANGUAGES = { en, ko } as const satisfies Record<string, Messages>;
export type Language = keyof typeof LANGUAGES;

/** Each language by its own name, so people find theirs whatever is set now. */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = {
  en: 'English',
  ko: '한국어',
};

let current: Language = 'en';
const listeners = new Set<() => void>();

/** The first browser language we support, or English. */
export function detectLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const code = tag.toLowerCase().split('-')[0]!;
    if (code in LANGUAGES) return code as Language;
  }
  return 'en';
}

export const currentLanguage = (): Language => current;

export function setLanguage(language: Language): void {
  current = language;
  document.documentElement.lang = language;
  document.title = t('appName');
  for (const listener of listeners) listener();
}

/** Calls back whenever the language changes, so the caller can redraw its text. Returns a way to stop. */
export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function t(key: keyof Messages, values: Readonly<Record<string, string | number>> = {}): string {
  return LANGUAGES[current][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
}
