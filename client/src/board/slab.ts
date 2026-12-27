import {
  BoxGeometry, BufferGeometry, CanvasTexture, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial,
  PlaneGeometry, RepeatWrapping, SRGBColorSpace,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gridOf } from '../../../shared/src/index.ts';
import type { GridSize } from '../../../shared/src/index.ts';
import type { BoardColours } from '../tokens.ts';
import { cellCentre } from './layout.ts';
import type { Point } from './layout.ts';
import { GROOVE_DEPTH, GROOVE_WIDTH } from './pieces.ts';

const RIM_HEIGHT = 0.12;
const SLAB = 0.42;

export interface Frame {
  /** Half the width of the board without its rim. */
  readonly inner: number;
  readonly rim: number;
  /** Half the width of the whole board. */
  readonly half: number;
  /** Height of the coordinates on the rim. */
  readonly letter: number;
}

/** The rim of a board, in cells. More cells are smaller ones, so the rim gets more of them to stay readable. */
export function frameOf(size: GridSize): Frame {
  const scale = 1 + (size - 7) / 12;
  const [inner, rim] = [size / 2 + GROOVE_WIDTH / 2, 0.36 * scale];
  return { inner, rim, half: inner + rim, letter: 0.27 * scale };
}

export const BOARD_BOTTOM = -GROOVE_DEPTH - SLAB;

export const makeWooden = (colours: BoardColours, size: GridSize): Group =>
  makeSlab(colours, size, new MeshStandardMaterial({ map: grainTexture(colours), roughness: 0.68 }), 0.025);

/** An empty board: cells cut from one piece, their edges this round, with grooves between them and a raised rim. */
export function makeSlab(colours: BoardColours, size: GridSize, surface: MeshStandardMaterial, roundness: number): Group {
  const grid = gridOf(size);
  const { inner, rim: width, half } = frameOf(size);
  const tiles = Array.from({ length: grid.cellCount }, (_, cell) => {
    const { x, z } = cellCentre(grid, cell);
    const tile = 1 - GROOVE_WIDTH;
    return new RoundedBoxGeometry(tile, 0.2, tile, 2, roundness).translate(x, -0.1, z);
  });
  const cells = new Mesh(grainAlong(mergeGeometries(tiles), 'x'), surface);

  const floor = new Mesh(new BoxGeometry(inner * 2, SLAB, inner * 2).translate(0, -GROOVE_DEPTH - SLAB / 2, 0), new MeshLambertMaterial({ color: colours.groove }));

  const height = RIM_HEIGHT - BOARD_BOTTOM;
  const middle = inner + width / 2;
  const beam = (along: 'x' | 'z', side: 1 | -1) => {
    const [across, depth] = along === 'x' ? [half * 2, width] : [width, inner * 2];
    const box = new RoundedBoxGeometry(across, height, depth, 3, 0.05)
      .translate(along === 'z' ? side * middle : 0, BOARD_BOTTOM + height / 2, along === 'x' ? side * middle : 0);
    return grainAlong(box, along);
  };
  const rim = new Mesh(mergeGeometries([beam('x', 1), beam('x', -1), beam('z', 1), beam('z', -1)]), surface);

  for (const mesh of [cells, floor, rim]) mesh.receiveShadow = true;
  rim.castShadow = floor.castShadow = true;
  return new Group().add(cells, floor, rim);
}

/** Column letters along the top and bottom rims and row numbers down both sides. */
export async function makeCoordinates(colours: BoardColours, size: GridSize, font: string): Promise<Group> {
  // Canvas text does not wait for web fonts by itself.
  await document.fonts.load(`700 16px ${font}`);
  const grid = gridOf(size);
  const { inner, rim: width, letter } = frameOf(size);
  const pixels = 128;
  /** The same text at both ends of a row or column. */
  const labels = (text: string, ends: readonly Point[]): Mesh[] => {
    const canvas = document.createElement('canvas');
    // Room for two figures side by side.
    canvas.width = pixels * 1.5;
    canvas.height = pixels;
    const context = canvas.getContext('2d')!;
    context.font = `700 ${pixels * 0.9}px ${font}`;
    context.textAlign = 'center';
    context.fillStyle = colours.label;
    // Centres the capital itself, not the line it would stand on.
    const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = context.measureText(text);
    context.fillText(text, canvas.width / 2, (pixels + above - below) / 2);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const shape = new PlaneGeometry(letter * 1.5, letter).rotateX(-Math.PI / 2);
    const ink = new MeshBasicMaterial({ map: texture, transparent: true });
    return ends.map(({ x, z }) => {
      const mesh = new Mesh(shape, ink);
      mesh.position.set(x, RIM_HEIGHT + 0.005, z);
      return mesh;
    });
  };
  const rim = inner + width / 2;
  return new Group().add(...Array.from({ length: size }, (_, i) => {
    const { x } = cellCentre(grid, grid.cellAt(0, i));
    const { z } = cellCentre(grid, grid.cellAt(i, 0));
    return [
      ...labels(grid.cellName(grid.cellAt(0, i))[0]!, [{ x, z: rim }, { x, z: -rim }]),
      ...labels(grid.cellName(grid.cellAt(i, 0)).slice(1), [{ x: -rim, z }, { x: rim, z }]),
    ];
  }).flat());
}

/** Maps the grain by position, so it runs on from one cell to the next like a single plank. */
function grainAlong(geometry: BufferGeometry, axis: 'x' | 'z'): BufferGeometry {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const [along, across] = axis === 'x' ? [x, z] : [z, x];
    uv.setXY(i, along / 9 + 0.5, (across + y) / 9 + 0.5);
  }
  return geometry;
}

function grainTexture({ tile, groove }: BoardColours): CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = tile;
  context.fillRect(0, 0, size, size);
  context.strokeStyle = groove;
  // A fixed sequence, so the plank looks the same every time.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    const y = random() * size;
    const wave = 2 + random() * 7;
    const phase = random() * Math.PI * 2;
    context.globalAlpha = 0.04 + random() * 0.13;
    context.lineWidth = 0.6 + random() * 2.6;
    context.beginPath();
    for (let x = 0; x <= size; x += 32) {
      context.lineTo(x, y + Math.sin((x / size) * Math.PI * 2 + phase) * wave);
    }
    context.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}
