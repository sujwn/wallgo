/*
 * Grid geometry. Cells are numbered row by row from the upper left. Inner edges
 * are numbered too: first those between two columns, row by row, then those
 * between two rows. The outer border has no number, so no wall can go there.
 */

export type Cell = number;
export type Edge = number;
export type Direction = 0 | 1 | 2 | 3;

export const GRID_SIZES = [7, 11, 13] as const;
/** The number of rows, which is also the number of columns. */
export type GridSize = (typeof GRID_SIZES)[number];
export const DEFAULT_SIZE: GridSize = 7;

export const NORTH = 0;
export const EAST = 1;
export const SOUTH = 2;
export const WEST = 3;
export const DIRECTIONS: readonly Direction[] = [NORTH, EAST, SOUTH, WEST];

/** A way out of a cell: the edge to cross and the cell behind it. */
export interface Exit {
  readonly edge: Edge;
  readonly to: Cell;
}

export interface Grid {
  readonly size: GridSize;
  readonly cellCount: number;
  readonly edgeCount: number;
  readonly cellAt: (row: number, col: number) => Cell;
  readonly rowOf: (cell: Cell) => number;
  readonly colOf: (cell: Cell) => number;
  /** The name of a cell: columns from A at the left, rows from 1 at the top. */
  readonly cellName: (cell: Cell) => string;
  /** The next cell in a direction, or null at the border. */
  readonly neighbour: (cell: Cell, direction: Direction) => Cell | null;
  /** The inner edge on one side of a cell, or null at the border. */
  readonly edgeOf: (cell: Cell, direction: Direction) => Edge | null;
  /** The two to four ways out of a cell, walls not considered. */
  readonly exitsOf: (cell: Cell) => readonly Exit[];
  /** The two to four inner edges around a cell. */
  readonly edgesOf: (cell: Cell) => readonly Edge[];
  /** The two cells an edge separates: left and right, or upper and lower. */
  readonly edgeCells: (edge: Edge) => readonly [Cell, Cell];
}

function makeGrid(size: GridSize): Grid {
  const cellCount = size * size;
  const columnEdges = size * (size - 1);
  const cellAt = (row: number, col: number): Cell => row * size + col;
  const rowOf = (cell: Cell): number => Math.floor(cell / size);
  const colOf = (cell: Cell): number => cell % size;

  function neighbour(cell: Cell, direction: Direction): Cell | null {
    switch (direction) {
      case NORTH: return rowOf(cell) > 0 ? cell - size : null;
      case EAST: return colOf(cell) < size - 1 ? cell + 1 : null;
      case SOUTH: return rowOf(cell) < size - 1 ? cell + size : null;
      case WEST: return colOf(cell) > 0 ? cell - 1 : null;
    }
  }

  function edgeOf(cell: Cell, direction: Direction): Edge | null {
    if (neighbour(cell, direction) === null) return null;
    const row = rowOf(cell);
    const col = colOf(cell);
    switch (direction) {
      case NORTH: return columnEdges + (row - 1) * size + col;
      case EAST: return row * (size - 1) + col;
      case SOUTH: return columnEdges + row * size + col;
      case WEST: return row * (size - 1) + col - 1;
    }
  }

  // Worked out once, because the bots look these up millions of times.
  const exits: readonly (readonly Exit[])[] = Array.from({ length: cellCount }, (_, cell) =>
    DIRECTIONS.flatMap((direction) => {
      const to = neighbour(cell, direction);
      return to === null ? [] : [{ edge: edgeOf(cell, direction)!, to }];
    }),
  );
  const edges: readonly (readonly Edge[])[] = exits.map((ways) => ways.map(({ edge }) => edge));

  return {
    size, cellCount, edgeCount: columnEdges * 2, cellAt, rowOf, colOf, neighbour, edgeOf,
    cellName: (cell) => String.fromCharCode(65 + colOf(cell)) + (rowOf(cell) + 1),
    exitsOf: (cell) => exits[cell]!,
    edgesOf: (cell) => edges[cell]!,
    edgeCells(edge) {
      if (edge < columnEdges) {
        const left = cellAt(Math.floor(edge / (size - 1)), edge % (size - 1));
        return [left, left + 1];
      }
      const upper = edge - columnEdges;
      return [upper, upper + size];
    },
  };
}

const GRIDS: Readonly<Record<GridSize, Grid>> = { 7: makeGrid(7), 11: makeGrid(11), 13: makeGrid(13) };

export const gridOf = (size: GridSize): Grid => GRIDS[size];
