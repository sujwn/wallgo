/** The longest display name, in characters. */
export const NAME_LENGTH = 16;

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * A display name fit to show to others: on one line, not too long, and without
 * invisible characters or ones that turn the text around. Empty if nothing is left.
 */
export const cleanName = (text: string): string =>
  [...text.normalize('NFC').replace(/\s+/g, ' ').replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '').trim()]
    .slice(0, NAME_LENGTH).join('').trim();

/**
 * A name for someone who has not chosen one, such as "guest-kvomt". It is only a
 * label: two people may have the same, and nothing is ever looked up by it.
 */
export const guestName = (random: () => number = Math.random): string =>
  `guest-${Array.from({ length: 4 + Math.floor(random() * 3) }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join('')}`;
