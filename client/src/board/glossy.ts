import { CanvasTexture, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import type { Group } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gridOf } from '../../../shared/src/index.ts';
import type { GridSize } from '../../../shared/src/index.ts';
import type { BoardColours } from '../tokens.ts';
import { cellCentre } from './layout.ts';
import { GROOVE_WIDTH, SolidPieces } from './pieces.ts';
import { glazed } from './relief.ts';
import { makeSlab } from './slab.ts';

const TILE = 1 - GROOVE_WIDTH;

/** The classic board in polished lacquer: every edge catches the light, and the pieces are like glass. */
export function makeGlossy(colours: BoardColours, size: GridSize): Group {
  const grid = gridOf(size);
  const shines = Array.from({ length: grid.cellCount }, (_, cell) => {
    const { x, z } = cellCentre(grid, cell);
    return new PlaneGeometry(TILE, TILE).rotateX(-Math.PI / 2).translate(x, 0.001, z);
  });
  const shine = new Mesh(mergeGeometries(shines), new MeshBasicMaterial({ map: shineTexture(), transparent: true, depthWrite: false }));
  return makeSlab(colours, size, new MeshStandardMaterial({ color: colours.tile, roughness: 0.16 }), 0.05).add(shine);
}

/** The light on one polished tile. All tiles have the same, so that nothing seems to lie across the board. */
function shineTexture(): CanvasTexture {
  const pixels = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const context = canvas.getContext('2d')!;
  const light = (reach: number, strength: number) => {
    const gradient = context.createLinearGradient(0, 0, pixels * reach, pixels * reach);
    gradient.addColorStop(0, `rgb(255 255 255 / ${strength})`);
    gradient.addColorStop(1, 'rgb(255 255 255 / 0)');
    return gradient;
  };
  const inset = (by: number) => {
    context.beginPath();
    context.roundRect(by, by, pixels - 2 * by, pixels - 2 * by, 10);
  };
  inset(7);
  context.fillStyle = light(0.62, 0.3);
  context.fill();
  inset(7);
  context.lineWidth = 2.5;
  context.strokeStyle = light(0.6, 0.55);
  context.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export class GlossyPieces extends SolidPieces {
  constructor(colours: BoardColours, size: GridSize) {
    super(colours, size, glazed);
  }
}
