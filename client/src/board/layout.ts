import { EAST, NORTH, SOUTH, WEST } from '../../../shared/src/index.ts';
import type { Cell, Edge, Grid } from '../../../shared/src/index.ts';

/** A spot on the board surface. One cell is one unit wide; the middle of the board is the origin. */
export interface Point {
  readonly x: number;
  readonly z: number;
}

const half = ({ size }: Grid): number => (size - 1) / 2;

export const cellCentre = (grid: Grid, cell: Cell): Point => ({ x: grid.colOf(cell) - half(grid), z: grid.rowOf(cell) - half(grid) });

export function cellAtPoint(grid: Grid, { x, z }: Point): Cell | null {
  const { size } = grid;
  const col = Math.round(x + half(grid));
  const row = Math.round(z + half(grid));
  return row >= 0 && row < size && col >= 0 && col < size ? grid.cellAt(row, col) : null;
}

export function edgeCentre(grid: Grid, edge: Edge): Point {
  const [a, b] = grid.edgeCells(edge).map((cell) => cellCentre(grid, cell)) as [Point, Point];
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
}

/** True for a wall between an upper and a lower cell. */
export const edgeRunsAlongRow = ({ size, edgeCells }: Grid, edge: Edge): boolean => {
  const [a, b] = edgeCells(edge);
  return b - a === size;
};

/** The offered edge closest to a tap, or null if none is within `reach` (in cells). */
export function nearestEdge(grid: Grid, point: Point, edges: readonly Edge[], reach = 0.6): Edge | null {
  let best: Edge | null = null;
  let bestDistance = reach;
  for (const edge of edges) {
    const centre = edgeCentre(grid, edge);
    const [along, across] = edgeRunsAlongRow(grid, edge)
      ? [point.x - centre.x, point.z - centre.z]
      : [point.z - centre.z, point.x - centre.x];
    const distance = Math.hypot(Math.max(0, Math.abs(along) - 0.5), across);
    if (distance < bestDistance) [best, bestDistance] = [edge, distance];
  }
  return best;
}

/**
 * The edge on the side of a stone that was tapped, as if the cell were cut along its diagonals.
 * Null on the stone itself, too far away, or too close to a diagonal to be sure.
 */
export function edgeBeside(grid: Grid, point: Point, cell: Cell, edges: readonly Edge[]): Edge | null {
  const centre = cellCentre(grid, cell);
  const [x, z] = [point.x - centre.x, point.z - centre.z];
  const [far, near] = [Math.max(Math.abs(x), Math.abs(z)), Math.min(Math.abs(x), Math.abs(z))];
  if (far < 0.18 || far > 1.5 || near > far * 0.8) return null;
  const side = Math.abs(x) > Math.abs(z) ? (x > 0 ? EAST : WEST) : z > 0 ? SOUTH : NORTH;
  const edge = grid.edgeOf(cell, side);
  return edge !== null && edges.includes(edge) ? edge : null;
}

/** A tap on the board, with its time in milliseconds. */
export interface Tap extends Point {
  readonly time: number;
}

/** True for the second half of a double tap. Everyone taps twice now and then, and only the first should count. */
export const isDoubleTap = (last: Tap | null, tap: Tap): boolean =>
  last !== null && tap.time - last.time < 400 && Math.hypot(tap.x - last.x, tap.z - last.z) < 0.3;
