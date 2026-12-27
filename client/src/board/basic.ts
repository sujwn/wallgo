import { ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, Shape, Vector2 } from 'three';
import type { BufferGeometry, MeshMatcapMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GridSize, PlayerId } from '../../../shared/src/index.ts';
import { mix } from '../tokens.ts';
import type { BoardColours } from '../tokens.ts';
import type { PieceStyle } from './pieces.ts';
import { bevelled } from './relief.ts';
import { allTiles, box, circle, LAYER, layer, lying, rounded, ScreenPieces, STONES, tileGeometry } from './screen.ts';
import type { Points } from './screen.ts';
import { frameOf } from './slab.ts';

/*
 * The board from the logo (client/public/wallgo-logo.svg): ivory tiles in a dark frame
 * with round corners. Every piece is a piece of colour with a lit and a shaded edge, and
 * a captured cell is all colour, like the one in the logo.
 */
const LINE = 0.12;
const PANEL_RADIUS = 0.8;
const FIELD_RADIUS = 0.36;
const SHADING = 0.12;
const WALL = { length: 0.94, width: 0.2 } as const;
/** How wide the lit and shaded edges are. */
const BEVEL = { stone: 0.07, wall: 0.06 } as const;
/** How far the shadow of a piece falls. */
const SHADOW = 0.035;

const field = (size: GridSize) => rounded(box(size - LINE), FIELD_RADIUS);
const tile = () => tileGeometry(1 - LINE, 0.02, SHADING);
const corners = (points: Points) => points.map(([x, y]) => new Vector2(x, y));
/** The soft curve across a corner of the logo. */
function curve(size: GridSize): Shape {
  const [far, reach] = [size / 2, size / 3];
  const shape = new Shape();
  shape.moveTo(far, far).lineTo(far - reach, far);
  shape.bezierCurveTo(far - reach * 0.88, far - reach * 0.55, far - reach * 0.55, far - reach * 0.88, far, far - reach);
  return shape;
}
const bar = (length: number, width: number): Shape => rounded(box(length, width), width / 2 - 0.001);

export function makeBasic(colours: BoardColours, size: GridSize): Group {
  const plain = (color: string) => new MeshBasicMaterial({ color });
  const frame = rounded(box(frameOf(size).half * 2), PANEL_RADIUS);
  frame.holes.push(field(size));
  const lines = Array.from({ length: size - 1 }, (_, i) => i + 1 - size / 2).flatMap((at) => [
    lying(new Shape(corners(box(size, LINE)))).translate(0, 0, at),
    lying(new Shape(corners(box(LINE, size)))).translate(at, 0, 0),
  ]);
  // In the upper right corner and, turned round, in the lower left one.
  const shade = plain(mix(colours.tile, colours.label, 0.3));
  return new Group().add(
    layer(lying(rounded(box(size), FIELD_RADIUS)), plain(colours.groove), LAYER.panel),
    layer(allTiles(tile(), size), new MeshBasicMaterial({ color: colours.tile, vertexColors: true }), LAYER.tile),
    layer(mergeGeometries([lying(curve(size)), lying(curve(size)).rotateY(Math.PI)]), shade, LAYER.shade),
    layer(mergeGeometries(lines), plain(colours.groove), LAYER.line),
    layer(lying(frame), plain(colours.rim), LAYER.frame),
  );
}

/** A shape with a sloping edge. It keeps the light of the slope but lies flat, to fit between the layers. */
function raised(shape: Shape, bevel: number, grow = 0): BufferGeometry {
  const geometry = new ExtrudeGeometry(shape, {
    depth: 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: grow - bevel, bevelSegments: 4, curveSegments: 32,
  }).rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setY(i, position.getY(i) * 0.05);
  return geometry;
}

export class BasicPieces extends ScreenPieces {
  private readonly stones = STONES.map((shape) => this.keep(raised(shape, BEVEL.stone, 0.015)));
  private readonly bar = this.keep(raised(bar(WALL.length, WALL.width), BEVEL.wall));
  private readonly stoneShadows = STONES.map((shape) => this.shape(shape).scale(1.06, 1, 1.06));
  private readonly barShadow = this.shape(bar(WALL.length, WALL.width));
  private readonly slot = this.shape(bar(WALL.length - 0.1, 0.13));
  private readonly dot = this.shape(circle(0.03));
  /** Only with high contrast. */
  private readonly outlines: { readonly stones: BufferGeometry[]; readonly bar: BufferGeometry } | null;

  private readonly bodies: Record<PieceStyle, MeshMatcapMaterial[]> = { solid: this.relief(1), ghost: this.relief(0.62), fading: this.relief(0.3) };
  private readonly slots = this.own(1);
  private readonly deep = this.colours.players.map((own) => this.paint(mix(own, this.colours.edge, 0.55)));
  private readonly edge = this.paint(this.colours.edge);
  private readonly shadow = this.keep(new MeshBasicMaterial({ color: this.colours.edge, transparent: true, opacity: 0.28 }));

  constructor(colours: BoardColours, size: GridSize) {
    const { outline, edge } = colours;
    super(colours, tile(), field(size), (own) => (outline === 0 ? mix(own, edge, 0.45) : edge));
    this.outlines = outline === 0 ? null : {
      stones: STONES.map((shape) => this.shape(shape).scale(1.05 + outline / 0.3, 1, 1.05 + outline / 0.3)),
      bar: this.shape(bar(WALL.length + 2 * outline, WALL.width + 2 * outline)),
    };
  }

  stone(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const under = this.outlines
      ? layer(this.outlines.stones[player]!, this.edge, LAYER.body)
      : layer(this.stoneShadows[player]!, this.shadow, LAYER.body);
    if (!this.outlines) under.position.x = under.position.z = SHADOW;
    under.visible = this.outlines !== null || style === 'solid';
    return new Group().add(under, this.body(this.stones[player]!, player, style));
  }

  /** Dots tell whose wall it is without relying on colour: one for Player 1, and so on. */
  wall(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const under = this.outlines ? layer(this.outlines.bar, this.edge, LAYER.body) : layer(this.barShadow, this.shadow, LAYER.body);
    // Falls below a wall along a row, and to the right of one that is turned.
    if (!this.outlines) under.position.z = SHADOW;
    under.visible = this.outlines !== null || style === 'solid';
    const group = new Group().add(under, this.body(this.bar, player, style));
    for (let i = 0; i <= player; i++) {
      const dot = layer(this.dot, this.outlines ? this.edge : this.deep[player]!, LAYER.dot);
      dot.position.x = (i - player / 2) * 0.12;
      group.add(dot);
    }
    return group;
  }

  slotGuide(player: PlayerId): Mesh {
    return layer(this.slot, this.slots[player]!, LAYER.slot);
  }

  /** A deep shade of the colour, with the stone bright on it. */
  protected chosenCell(player: PlayerId): Group {
    const stone = this.stone(player);
    stone.position.y = LAYER.cut - LAYER.body;
    return new Group().add(layer(this.tile, this.deep[player]!, LAYER.chosen), stone);
  }

  private body(geometry: BufferGeometry, player: PlayerId, style: PieceStyle): Mesh {
    const mesh = new Mesh(geometry, this.bodies[style][player]);
    mesh.position.y = LAYER.piece;
    return mesh;
  }

  private relief(share: number): MeshMatcapMaterial[] {
    return this.colours.players.map((own) => {
      const material = this.keep(bevelled(mix(this.colours.tile, own, share), this.colours.edge));
      this.keep(material.matcap!);
      return material;
    });
  }
}
