import { describe, expect, test } from 'vitest';
import { EAST, GRID_SIZES, gridOf, NORTH, SOUTH, WEST } from '../../shared/src/index.ts';
import { cellAtPoint, cellCentre, edgeBeside, edgeCentre, edgeRunsAlongRow, nearestEdge, isDoubleTap } from '../src/board/layout.ts';
import { cellAt, edgeOf } from '../../shared/test/helpers.ts';

const grid = gridOf(7);

describe('board layout', () => {
  test.each(GRID_SIZES)('on a grid of %i, every cell centre maps back to its cell, with the board centred on the origin', (size) => {
    const grid = gridOf(size);
    const middle = (size - 1) / 2;
    expect(cellCentre(grid, grid.cellAt(middle, middle))).toEqual({ x: 0, z: 0 });
    for (let cell = 0; cell < grid.cellCount; cell++) expect(cellAtPoint(grid, cellCentre(grid, cell))).toBe(cell);
  });

  test('points outside the board hit no cell', () => {
    expect(cellAtPoint(grid, { x: 3.6, z: 0 })).toBeNull();
    expect(cellAtPoint(grid, { x: 0, z: -3.6 })).toBeNull();
    expect(cellAtPoint(gridOf(11), { x: 3.6, z: 0 })).not.toBeNull();
  });

  test('an edge lies halfway between its cells', () => {
    const east = edgeOf(cellAt(3, 3), EAST)!;
    const south = edgeOf(cellAt(3, 3), SOUTH)!;
    expect(edgeCentre(grid, east)).toEqual({ x: 0.5, z: 0 });
    expect(edgeCentre(grid, south)).toEqual({ x: 0, z: 0.5 });
    expect(edgeRunsAlongRow(grid, east)).toBe(false);
    expect(edgeRunsAlongRow(grid, south)).toBe(true);
  });

  test('a tap picks the nearest offered edge', () => {
    const cell = cellAt(3, 3);
    const edges = [NORTH, EAST, SOUTH, WEST].map((d) => edgeOf(cell, d as 0 | 1 | 2 | 3)!);
    expect(nearestEdge(grid, { x: 0.3, z: 0.1 }, edges)).toBe(edges[1]);
    expect(nearestEdge(grid, { x: 0.1, z: -0.3 }, edges)).toBe(edges[0]);
    expect(nearestEdge(grid, { x: 0.3, z: 0.1 }, [edges[3]!])).toBeNull();
    expect(nearestEdge(grid, { x: 2, z: 2 }, edges)).toBeNull();
  });

  test('with a shorter reach, the middle of a cell is not near any edge', () => {
    const edges = [edgeOf(cellAt(3, 3), EAST)!];
    expect(nearestEdge(grid, { x: 0.35, z: 0 }, edges, 0.2)).toBe(edges[0]);
    expect(nearestEdge(grid, { x: 0.65, z: 0 }, edges, 0.2)).toBe(edges[0]);
    expect(nearestEdge(grid, { x: 0, z: 0 }, edges, 0.2)).toBeNull();
    expect(nearestEdge(grid, { x: 1, z: 0 }, edges, 0.2)).toBeNull();
  });
});

describe('double taps', () => {
  const first = { x: 1, z: 1, time: 1000 };
  test('a second tap on the same spot right away is part of the first', () => {
    expect(isDoubleTap(first, { x: 1.1, z: 0.9, time: 1250 })).toBe(true);
  });
  test('a tap on the edge of the same cell, or a later one, counts by itself', () => {
    expect(isDoubleTap(first, { x: 1.45, z: 1, time: 1250 })).toBe(false);
    expect(isDoubleTap(first, { x: 1, z: 1, time: 1500 })).toBe(false);
    expect(isDoubleTap(null, first)).toBe(false);
  });
});

describe('tapping beside a stone', () => {
  const cell = cellAt(3, 3);
  const edges = ([NORTH, EAST, SOUTH, WEST] as const).map((side) => edgeOf(cell, side)!);
  test('anywhere on one side of the stone means that side, up to the middle of the next cell and beyond', () => {
    expect(edgeBeside(grid, { x: 0.2, z: 0 }, cell, edges)).toBe(edges[EAST]);
    expect(edgeBeside(grid, { x: 1.1, z: 0.2 }, cell, edges)).toBe(edges[EAST]);
    expect(edgeBeside(grid, { x: 0, z: -0.9 }, cell, edges)).toBe(edges[NORTH]);
  });
  test('the stone itself, places far away and walled sides mean nothing', () => {
    expect(edgeBeside(grid, { x: 0.1, z: 0.1 }, cell, edges)).toBeNull();
    expect(edgeBeside(grid, { x: 2, z: 0 }, cell, edges)).toBeNull();
    expect(edgeBeside(grid, { x: 0.5, z: 0 }, cell, edges.filter((edge) => edge !== edges[EAST]))).toBeNull();
  });
  test('a diagonal tap is too unclear to build a wall', () => {
    expect(edgeBeside(grid, { x: 0.8, z: 0.8 }, cell, edges)).toBeNull();
  });
});
