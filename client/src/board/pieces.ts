import {
  BackSide, BoxGeometry, BufferGeometry, CanvasTexture, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  Shape, SphereGeometry, SRGBColorSpace, Vector2,
} from 'three';
import type { MeshMatcapMaterial, Object3D } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { GridSize, PlayerId } from '../../../shared/src/index.ts';
import { mix } from '../tokens.ts';
import type { BoardColours } from '../tokens.ts';
import { satin } from './relief.ts';

/** What the board view needs, whichever style the board is in. */
export interface Pieces {
  stone(player: PlayerId, style?: PieceStyle): Group;
  wall(player: PlayerId, style?: PieceStyle): Group;
  /** Marks a captured cell. */
  territory(player: PlayerId): Object3D;
  /** Lights up a cell in the player's colour: pale for a choice, stronger for the chosen stone. */
  cellGuide(player: PlayerId, chosen: boolean): Object3D;
  /** Lights up a place where a wall could go. */
  slotGuide(player: PlayerId): Object3D;
  /** Marks a wall of this player that could be broken. */
  breakable(owner: PlayerId): Object3D;
  /** Dims the rest of the board while a wall is chosen to break, where the style does that. */
  readonly veil: Object3D | null;
  /** Frees the graphics memory. Nothing made here can be shown afterwards. */
  dispose(): void;
}

/*
 * The pieces of the boards that are an object on a table. Sizes are in cells. Light and
 * shadow set them apart from the board. With high contrast they have an outline as well:
 * a slightly larger copy drawn inside out.
 */
export const GROOVE_WIDTH = 0.16;
export const GROOVE_DEPTH = 0.1;
export const TILE = 1 - GROOVE_WIDTH;
const WALL_THICKNESS = 0.15;
const STONE_HEIGHT = 0.27;
const WALL_HEIGHT = 0.34;
/** Lifts flat things just off the wood so the two do not flicker. */
const SKIN = 0.004;

/** How far the bevel sticks out around the plan of a stone. */
const BEVEL = 0.075;
const RADIUS = 0.34;

/** Plan of each player's stone: round, square, triangular, diamond. Bevels are added outside it. */
const STONE_PLANS: readonly (readonly Vector2[] | null)[] = [
  null,
  polygon([[-0.21, -0.21], [0.21, -0.21], [0.21, 0.21], [-0.21, 0.21]]),
  polygon([[-0.28, -0.19], [0.28, -0.19], [0, 0.29]]),
  polygon([[0, -0.29], [0.29, 0], [0, 0.29], [-0.29, 0]]),
];

function polygon(points: readonly (readonly [number, number])[]): readonly Vector2[] {
  return points.map(([x, y]) => new Vector2(x, y));
}

function roundedShape(points: readonly Vector2[], radius: number): Shape {
  const shape = new Shape();
  points.forEach((corner, i) => {
    const previous = points.at(i - 1)!;
    const next = points[(i + 1) % points.length]!;
    const enter = corner.clone().add(previous.clone().sub(corner).setLength(radius));
    const leave = corner.clone().add(next.clone().sub(corner).setLength(radius));
    if (i === 0) shape.moveTo(enter.x, enter.y);
    else shape.lineTo(enter.x, enter.y);
    shape.quadraticCurveTo(corner.x, corner.y, leave.x, leave.y);
  });
  shape.closePath();
  return shape;
}

/** A stone standing on height 0, grown outwards by `grow` on every side. */
function stoneGeometry(player: PlayerId, grow: number): BufferGeometry {
  const plan = STONE_PLANS[player];
  if (!plan) {
    const radius = RADIUS + grow;
    const half = STONE_HEIGHT / 2 + grow;
    return new SphereGeometry(radius, 48, 24).scale(1, half / radius, 1).translate(0, half, 0);
  }
  return new ExtrudeGeometry(roundedShape(plan, 0.045), {
    depth: STONE_HEIGHT - 2 * BEVEL,
    bevelThickness: BEVEL + grow,
    bevelSize: BEVEL + grow,
    bevelSegments: 5,
    curveSegments: 6,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, BEVEL + grow, 0);
}

/** A wall lying along a row, reaching down into its groove. */
function wallGeometry(grow: number): BufferGeometry {
  const bottom = grow > 0 ? 0 : -GROOVE_DEPTH;
  const height = WALL_HEIGHT + grow - bottom;
  return new RoundedBoxGeometry(TILE + 2 * grow, height, WALL_THICKNESS + 2 * grow, 3, 0.03)
    .translate(0, bottom + height / 2, 0);
}

/** A ghost previews a piece: the same shape, paler, and without a shadow. A fading wall is about to be broken. */
export type PieceStyle = 'solid' | 'ghost' | 'fading';
const GHOST_PALENESS = 0.52;

/** Makes pieces and markers, sharing geometry and materials between them. */
export class SolidPieces implements Pieces {
  readonly veil = null;
  private readonly stoneBodies: BufferGeometry[] = [];
  private readonly stoneHulls: BufferGeometry[] = [];
  private readonly wallBody = wallGeometry(0);
  private readonly wallHull: BufferGeometry | null;
  private readonly notch = new BoxGeometry(0.035, 0.012, WALL_THICKNESS);
  private readonly tile = new PlaneGeometry(TILE, TILE).rotateX(-Math.PI / 2);
  /** Lies inside the groove with dark wood all round, so it stays separate from lit cells. */
  private readonly slot = new PlaneGeometry(TILE * 0.78, GROOVE_WIDTH * 0.55).rotateX(-Math.PI / 2);
  private readonly haloShape = new PlaneGeometry(TILE + 0.22, WALL_THICKNESS + 0.22).rotateX(-Math.PI / 2);

  private readonly outline: MeshBasicMaterial;
  /** The notches on the walls, in a deep shade of each player's colour. */
  private readonly notches: MeshBasicMaterial[];
  private readonly halo: MeshBasicMaterial;
  private readonly bodies: Record<PieceStyle, MeshMatcapMaterial[]>;
  private readonly guides: MeshStandardMaterial[];
  private readonly chosen: MeshStandardMaterial[];
  private readonly slots: MeshStandardMaterial[];
  private readonly territories: MeshStandardMaterial[];

  /** `body` is what the pieces are made of. */
  constructor({ players, heldOn, ink, halo, pale, outline, heldShare, reachShare }: BoardColours, _size: GridSize, body = satin) {
    for (const player of [0, 1, 2, 3] as const) {
      this.stoneBodies.push(stoneGeometry(player, 0));
      if (outline > 0) this.stoneHulls.push(stoneGeometry(player, outline).translate(0, SKIN, 0));
    }
    this.wallHull = outline > 0 ? wallGeometry(outline) : null;
    this.outline = new MeshBasicMaterial({ color: ink, side: BackSide });
    this.notches = players.map((own) => new MeshBasicMaterial({ color: outline > 0 ? ink : mix(own, ink, 0.72) }));
    this.halo = new MeshBasicMaterial({ color: halo });
    const solid = (color: string) => new MeshStandardMaterial({ color, roughness: 0.8 });
    const ghost = players.map((own) => body(mix(own, pale, GHOST_PALENESS), ink));
    this.bodies = { solid: players.map((own) => body(own, ink)), ghost, fading: ghost };
    // A possible move is pale, so it reads as an offer. The stone on a chosen or captured cell stands out from it.
    this.guides = players.map((own) => solid(mix(pale, own, reachShare)));
    this.chosen = players.map((own) => solid(mix(own, ink, 0.4)));
    this.slots = players.map((own) => solid(own));
    this.territories = players.map((own, player) => {
      const held = mix(heldOn, own, heldShare);
      return new MeshStandardMaterial({ map: tileTexture(held, player as PlayerId, outline > 0 ? ink : mix(held, ink, 0.6)), roughness: 0.8 });
    });
  }

  dispose(): void {
    for (const geometry of [...this.stoneBodies, ...this.stoneHulls, this.wallBody, this.notch, this.tile, this.slot, this.haloShape]) {
      geometry.dispose();
    }
    this.wallHull?.dispose();
    for (const material of [...this.bodies.solid, ...this.bodies.ghost]) {
      material.matcap?.dispose();
      material.dispose();
    }
    for (const material of [...this.guides, ...this.chosen, ...this.slots, ...this.territories]) {
      material.map?.dispose();
      material.dispose();
    }
    for (const material of [...this.notches, this.outline, this.halo]) material.dispose();
  }

  stone(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const body = new Mesh(this.stoneBodies[player], this.bodies[style][player]);
    body.castShadow = style === 'solid';
    return this.outlined(body, this.stoneHulls[player]);
  }

  /** Notches on top tell whose wall it is without relying on colour: one for Player 1, and so on. */
  wall(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const body = new Mesh(this.wallBody, this.bodies[style][player]);
    body.castShadow = style === 'solid';
    const group = this.outlined(body, this.wallHull);
    for (let i = 0; i <= player; i++) {
      const notch = new Mesh(this.notch, this.notches[player]);
      notch.position.set((i - player / 2) * 0.11, WALL_HEIGHT, 0);
      group.add(notch);
    }
    return group;
  }

  private outlined(body: Mesh, hull: BufferGeometry | null = null): Group {
    const group = new Group().add(body);
    return hull ? group.add(new Mesh(hull, this.outline)) : group;
  }

  territory(player: PlayerId): Mesh {
    const mesh = new Mesh(this.tile, this.territories[player]);
    mesh.receiveShadow = true;
    mesh.position.y = SKIN;
    return mesh;
  }

  cellGuide(player: PlayerId, chosen: boolean): Mesh {
    return flat(this.tile, (chosen ? this.chosen : this.guides)[player]!, SKIN * 2);
  }

  slotGuide = (player: PlayerId): Mesh => flat(this.slot, this.slots[player]!, SKIN * 2);

  /** A bright edge around the wall. */
  breakable = (): Mesh => flat(this.haloShape, this.halo, SKIN * 3);
}

function flat(geometry: BufferGeometry, material: MeshBasicMaterial | MeshStandardMaterial, height: number): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.position.y = height;
  return mesh;
}

/** A tile in one colour, marked with the shape of a player's stone. */
function tileTexture(fill: string, player: PlayerId, ink: string): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = fill;
  context.fillRect(0, 0, size, size);
  context.fillStyle = ink;
  context.translate(size / 2, size / 2);
  context.beginPath();
  const plan = STONE_PLANS[player];
  if (plan) plan.forEach(({ x, y }) => context.lineTo(x * 75, -y * 75));
  else context.arc(0, 0, 18, 0, Math.PI * 2);
  context.fill();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
