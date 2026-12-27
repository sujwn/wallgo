import { expect, test } from 'vitest';
import { pieceColour } from '../src/ui/pieceColour.ts';

test('colours are called what they look like on the board in use', () => {
  const names = (board: string, contrast: string) => ([0, 1, 2, 3] as const).map((player) => pieceColour(player, { board, contrast }));
  expect(names('classic', 'normal')).toEqual(['red', 'blue', 'green', 'yellow']);
  expect(names('white', 'normal')).toEqual(['red', 'blue', 'green', 'orange']);
  expect(names('black', 'high')).toEqual(['red', 'blue', 'white', 'yellow']);
  expect(names('white', 'high')).toEqual(['red', 'blue', 'grey', 'yellow']);
  expect(names('basic', 'high')).toEqual(['red', 'blue', 'grey', 'yellow']);
});
