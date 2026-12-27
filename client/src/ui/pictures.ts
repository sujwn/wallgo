import type { BoardStyle } from '../settings.ts';
import { QUESTION, svg } from './dom.ts';

/*
 * Small drawings in the same look as the board. They repeat what the text
 * beside them says, so screen readers skip them.
 */
const CELL = 40;
const middle = (n: number) => n * CELL + 1 + CELL / 2;

type Spot = readonly [col: number, row: number];
type Side = 'right' | 'below';
type Owner = 'one' | 'two';

/** How a style draws its cells, walls and stones. Colours and outlines are left to the style sheet. */
interface Look {
  /** The width of a cell without its border, and how round its corners are. */
  readonly cell: readonly [size: number, radius: number];
  /** A wall lying along a row, around its middle. */
  readonly wall: (owner: Owner) => string;
  readonly round: string;
  readonly square: string;
}

/** A block seen from above: a shaded side at the lower right, a lit one at the upper left, and its face. */
function block(owner: Owner, width: number, height: number, radius: number, edge: number): string {
  const side = (kind: string, left: number, top: number, right: number, bottom: number) =>
    `<rect class="${kind} ${owner}" x="${left - width / 2}" y="${top - height / 2}" width="${width - left - right}" height="${height - top - bottom}" rx="${Math.max(0, radius - (left + right) / 2)}"/>`;
  return side('piece shade', 0, 0, 0, 0) + side('lit', 0, 0, edge, edge) + side('face', edge, edge, edge, edge);
}

const shine = (x: number, y: number, size: number) => `<ellipse class="shine" cx="${x}" cy="${y}" rx="${size}" ry="${size * 0.6}" transform="rotate(-40 ${x} ${y})"/>`;

const LOOKS: Readonly<Record<'wood' | 'glossy' | 'display' | 'basic', Look>> = {
  wood: {
    cell: [34, 0],
    wall: (owner) => block(owner, 34, 8, 1, 1.5),
    round: block('one', 24, 24, 12, 2),
    square: block('two', 23, 23, 5, 2),
  },
  glossy: {
    cell: [34, 1.5],
    wall: (owner) => block(owner, 34, 8, 1, 1.5),
    round: block('one', 24, 24, 12, 1.5) + shine(-4.5, -5, 3.5),
    square: block('two', 23, 23, 5, 1.5) + shine(-6, -6.5, 2.5),
  },
  display: {
    cell: [35, 2],
    wall: (owner) => `<path class="piece ${owner}" d="M-15.2-3h30.4a1.8 1.8 0 0 1 1.8 1.8v2.4a1.8 1.8 0 0 1-1.8 1.8h-30.4a1.8 1.8 0 0 1-1.8-1.8v-2.4a1.8 1.8 0 0 1 1.8-1.8z"/>`,
    round: '<circle class="piece one" r="12"/>',
    square: '<rect class="piece two" x="-11" y="-11" width="22" height="22" rx="2.5"/>',
  },
  basic: {
    cell: [35, 1],
    wall: (owner) => block(owner, 37, 8, 4, 1.5),
    round: block('one', 25, 25, 12.5, 2),
    square: block('two', 23, 23, 3, 2),
  },
};
const lookOf = (style: BoardStyle): Look =>
  LOOKS[style === 'classic' ? 'wood' : style === 'white' || style === 'black' ? 'display' : style];

interface Position {
  readonly size: Spot;
  readonly fill: (col: number, row: number) => string;
  readonly walls: readonly (readonly [Spot, Side, Owner])[];
  readonly round: Spot;
  readonly square: Spot;
}

function picture(look: Look, { size: [cols, rows], fill, walls, round, square }: Position): SVGSVGElement {
  const [width, height] = [cols * CELL + 2, rows * CELL + 2];
  const [size, radius] = look.cell;
  const place = (drawing: string, x: number, y: number, turn = '') => `<g transform="translate(${x} ${y})${turn}">${drawing}</g>`;
  const cells = Array.from({ length: cols * rows }, (_, i) => {
    const [col, row] = [i % cols, Math.floor(i / cols)];
    const tile = `<rect class="${fill(col, row)}" x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" rx="${radius}"/>`;
    return place(tile, middle(col), middle(row));
  });
  return svg(`0 0 ${width} ${height}`, 'picture', [
    `<rect class="groove" width="${width}" height="${height}"/>`,
    ...cells,
    ...walls.map(([[col, row], side, owner]) => (side === 'right'
      ? place(look.wall(owner), middle(col) + CELL / 2, middle(row), ' rotate(-90)')
      : place(look.wall(owner), middle(col), middle(row) + CELL / 2))),
    place(look.round, middle(round[0]), middle(round[1])),
    place(look.square, middle(square[0]), middle(square[1])),
  ].join(''));
}

/** The look of the board on the page right now. */
const current = (): Look => lookOf(document.documentElement.dataset['board'] as BoardStyle);

/** A stone, the cells it can reach round a wall and another stone, and those it cannot. */
export function turnPicture(): SVGSVGElement {
  const reachable = new Set(['0,0', '1,0', '2,0', '0,1', '2,1', '3,1', '0,2']);
  return picture(current(), {
    size: [6, 3],
    fill: (col, row) => (reachable.has(`${col},${row}`) ? 'reach' : 'tile'),
    walls: [[[1, 1], 'below', 'two'], [[4, 1], 'right', 'one']],
    round: [1, 1],
    square: [2, 2],
  });
}

/** Two closed-off areas, one for each player. */
export function scoringPicture(): SVGSVGElement {
  return picture(current(), {
    size: [6, 3],
    fill: (col, row) => (col < 2 || (col === 2 && row === 2) ? 'held one' : 'held two'),
    walls: [[[1, 0], 'right', 'one'], [[1, 1], 'right', 'two'], [[2, 1], 'below', 'one'], [[2, 2], 'right', 'two']],
    round: [0, 1],
    square: [4, 1],
  });
}

/** A corner of the board in one of the styles, to tell them apart. */
export function stylePicture(style: BoardStyle): SVGSVGElement {
  const drawing = picture(lookOf(style), {
    size: [2, 2],
    fill: (col, row) => (col === 1 && row === 1 ? 'held two' : 'tile'),
    walls: [[[0, 0], 'below', 'one'], [[1, 0], 'below', 'two'], [[0, 1], 'right', 'two']],
    round: [0, 0],
    square: [1, 1],
  });
  drawing.dataset['board'] = style;
  return drawing;
}

/** Stands beside the styles, as large as their pictures. */
export const randomPicture = (): SVGSVGElement =>
  svg('0 0 24 24', 'picture random', QUESTION);
