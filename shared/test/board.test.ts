import { describe, expect, test } from 'vitest';
import { DIRECTIONS, EAST, GRID_SIZES, gridOf, NORTH, SOUTH, WEST } from '../src/index.ts';

describe.each(GRID_SIZES)('a grid of %i by %i', (size) => {
  const { cellCount, edgeCount, cellAt, cellName, colOf, edgeCells, edgeOf, edgesOf, exitsOf, neighbour, rowOf } = gridOf(size);
  const last = size - 1;

  test('converts between cells and rows/columns', () => {
    expect(cellAt(0, 0)).toBe(0);
    expect(cellAt(last, last)).toBe(cellCount - 1);
    expect(cellCount).toBe(size * size);
    expect([rowOf(cellAt(2, 5)), colOf(cellAt(2, 5))]).toEqual([2, 5]);
  });

  test('finds neighbours and stops at the border', () => {
    const cell = cellAt(3, 3);
    expect(neighbour(cell, NORTH)).toBe(cellAt(2, 3));
    expect(neighbour(cell, EAST)).toBe(cellAt(3, 4));
    expect(neighbour(cell, SOUTH)).toBe(cellAt(4, 3));
    expect(neighbour(cell, WEST)).toBe(cellAt(3, 2));
    expect(neighbour(cellAt(0, 0), NORTH)).toBeNull();
    expect(neighbour(cellAt(0, 0), WEST)).toBeNull();
    expect(neighbour(cellAt(2, last), EAST)).toBeNull();
    expect(neighbour(cellAt(last, 2), SOUTH)).toBeNull();
  });

  test('two neighbouring cells share one edge', () => {
    expect(edgeOf(cellAt(3, 3), EAST)).toBe(edgeOf(cellAt(3, 4), WEST));
    expect(edgeOf(cellAt(3, 3), SOUTH)).toBe(edgeOf(cellAt(4, 3), NORTH));
  });

  test('the border is not an edge a wall can use', () => {
    expect(edgeOf(cellAt(0, 0), NORTH)).toBeNull();
    expect(edgesOf(cellAt(0, 0))).toHaveLength(2);
    expect(edgesOf(cellAt(0, 3))).toHaveLength(3);
    expect(edgesOf(cellAt(3, 3))).toHaveLength(4);
  });

  test('numbers every inner edge exactly once, and maps it back to its two cells', () => {
    const seen = new Set<number>();
    for (let cell = 0; cell < cellCount; cell++) {
      expect(exitsOf(cell).map(({ edge }) => edge)).toEqual(edgesOf(cell));
      for (const direction of DIRECTIONS) {
        const edge = edgeOf(cell, direction);
        if (edge === null) continue;
        seen.add(edge);
        expect(new Set(edgeCells(edge))).toEqual(new Set([cell, neighbour(cell, direction)]));
      }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: edgeCount }, (_, i) => i));
  });

  test('names cells by column and row, from A1 at the top left', () => {
    expect(cellName(cellAt(0, 0))).toBe('A1');
    expect(cellName(cellAt(4, 2))).toBe('C5');
  });
});

test('the last cell is G7, K11 or M13', () => {
  expect(GRID_SIZES.map((size) => gridOf(size).cellName(size * size - 1))).toEqual(['G7', 'K11', 'M13']);
});
