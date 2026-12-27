import { Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Shape, ShapeGeometry, Vector2 } from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gridOf } from '../../../shared/src/index.ts';
import type { GridSize, PlayerId } from '../../../shared/src/index.ts';
import { mix } from '../tokens.ts';
import type { BoardColours } from '../tokens.ts';
import { cellCentre } from './layout.ts';
import type { PieceStyle, Pieces } from './pieces.ts';

/*
 * What the flat boards have in common. They are a screen instead of an object: shapes
 * in plain colours, one on top of the other, without light or shadows. Sizes are in cells.
 */

/** What lies on top of what. */
export const LAYER = {
  panel: 0, tile: 0.01, shade: 0.013, line: 0.016, territory: 0.02, mark: 0.03, guide: 0.04, frame: 0.05, slot: 0.06, body: 0.07, piece: 0.08, dot: 0.09,
  veil: 0.1, chosen: 0.11, cut: 0.12,
} as const;

export type Points = readonly (readonly [number, number])[];

/** The plan of each player's stone: round, square, triangular, diamond. The diamond is as wide as it is tall. */
export const STONES: readonly Shape[] = [
  circle(0.31),
  rounded([[-0.28, -0.28], [0.28, -0.28], [0.28, 0.28], [-0.28, 0.28]], 0.07),
  rounded([[-0.335, -0.265], [0.335, -0.265], [0, 0.325]], 0.07),
  rounded([[0, -0.4], [0.4, 0], [0, 0.4], [-0.4, 0]], 0.07),
];

export function circle(radius: number): Shape {
  return new Shape().absarc(0, 0, radius, 0, Math.PI * 2);
}

export function rounded(points: Points, radius: number): Shape {
  const corners = points.map(([x, y]) => new Vector2(x, y));
  const shape = new Shape();
  corners.forEach((corner, i) => {
    const towards = (other: Vector2) => corner.clone().add(other.clone().sub(corner).setLength(radius));
    const [enter, leave] = [towards(corners.at(i - 1)!), towards(corners[(i + 1) % corners.length]!)];
    if (i === 0) shape.moveTo(enter.x, enter.y);
    else shape.lineTo(enter.x, enter.y);
    shape.quadraticCurveTo(corner.x, corner.y, leave.x, leave.y);
  });
  shape.closePath();
  return shape;
}

export const box = (width: number, height = width): Points =>
  [[-width / 2, -height / 2], [width / 2, -height / 2], [width / 2, height / 2], [-width / 2, height / 2]];

export const lying = (shape: Shape, curveSegments = 32): BufferGeometry =>
  new ShapeGeometry(shape, curveSegments).rotateX(-Math.PI / 2);

export function layer(geometry: BufferGeometry, material: MeshBasicMaterial, height: number): Mesh<BufferGeometry, MeshBasicMaterial> {
  const mesh = new Mesh(geometry, material);
  mesh.position.y = height;
  return mesh;
}

/** One tile, perhaps a little darker towards its lower right. */
export function tileGeometry(size: number, radius: number, shading = 0): BufferGeometry {
  const geometry = lying(rounded(box(size), radius), 6);
  if (shading === 0) return geometry;
  const position = geometry.getAttribute('position');
  const colours = Array.from({ length: position.count }, (_, i) => {
    const light = 1 - shading * (0.5 + (position.getX(i) + position.getZ(i)) / (2 * size));
    return [light, light, light];
  });
  return geometry.setAttribute('color', new Float32BufferAttribute(colours.flat(), 3));
}

/** A tile on every cell. */
export const allTiles = (tile: BufferGeometry, size: GridSize): BufferGeometry => {
  const grid = gridOf(size);
  return mergeGeometries(Array.from({ length: grid.cellCount }, (_, cell) => {
    const { x, z } = cellCentre(grid, cell);
    return tile.clone().translate(x, 0, z);
  }));
};

/** Guides, captured cells and dimming, which work the same on every flat board. */
export abstract class ScreenPieces implements Pieces {
  readonly veil: Mesh;
  protected readonly colours: BoardColours;
  protected readonly tile: BufferGeometry;
  private readonly kept: { dispose(): void }[] = [];
  private readonly marks: readonly BufferGeometry[];
  private readonly reach: readonly MeshBasicMaterial[];
  private readonly held: readonly MeshBasicMaterial[];
  private readonly mark: readonly MeshBasicMaterial[];

  /**
   * `field` is the part of the board with the tiles, and `mark` the colour of the small
   * shape in a captured cell of a player with the given colour.
   */
  constructor(colours: BoardColours, tile: BufferGeometry, field: Shape, mark: (own: string) => string) {
    this.colours = colours;
    this.tile = this.keep(tile);
    this.marks = STONES.map((shape) => this.shape(shape).scale(0.36, 1, 0.36));
    this.reach = this.own(colours.reachShare, true);
    this.held = this.own(colours.heldShare, true);
    this.mark = colours.players.map((own) => this.paint(mark(own)));
    const veil = this.keep(new MeshBasicMaterial({ color: colours.tile, transparent: true, opacity: 0.72 }));
    this.veil = layer(this.shape(field), veil, LAYER.veil);
  }

  abstract stone(player: PlayerId, style?: PieceStyle): Group;
  abstract wall(player: PlayerId, style?: PieceStyle): Group;
  abstract slotGuide(player: PlayerId): Mesh;
  /** The cell of the chosen stone, switched on as a whole. */
  protected abstract chosenCell(player: PlayerId): Group;

  dispose(): void {
    for (const thing of this.kept) thing.dispose();
  }

  territory(player: PlayerId): Group {
    return new Group().add(
      layer(this.tile, this.held[player]!, LAYER.territory),
      layer(this.marks[player]!, this.mark[player]!, LAYER.mark),
    );
  }

  cellGuide(player: PlayerId, chosen: boolean): Group {
    return chosen ? this.chosenCell(player) : new Group().add(layer(this.tile, this.reach[player]!, LAYER.guide));
  }

  /** The wall again, above the veil. */
  breakable(owner: PlayerId): Group {
    const wall = this.wall(owner);
    wall.position.y = LAYER.veil;
    return wall;
  }

  // --- Making things that are freed in the end ---

  protected keep<T extends { dispose(): void }>(thing: T): T {
    this.kept.push(thing);
    return thing;
  }

  protected shape(shape: Shape): BufferGeometry {
    return this.keep(lying(shape));
  }

  protected paint(color: string, shaded = false): MeshBasicMaterial {
    const vertexColors = shaded && this.tile.hasAttribute('color');
    return this.keep(new MeshBasicMaterial({ color: new Color(color), vertexColors }));
  }

  /** The colour of each player, with this much of it on the tile. */
  protected own(share: number, shaded = false): MeshBasicMaterial[] {
    return this.colours.players.map((colour) => this.paint(mix(this.colours.tile, colour, share), shaded));
  }
}
