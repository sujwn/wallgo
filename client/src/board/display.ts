import { Group, Mesh, MeshBasicMaterial } from 'three';
import type { BufferGeometry, Shape } from 'three';
import type { GridSize, PlayerId } from '../../../shared/src/index.ts';
import { mix } from '../tokens.ts';
import type { BoardColours } from '../tokens.ts';
import type { PieceStyle } from './pieces.ts';
import { allTiles, box, circle, LAYER, layer, lying, rounded, ScreenPieces, STONES, tileGeometry } from './screen.ts';
import { frameOf } from './slab.ts';

/*
 * The white and the black board: tiles with a border round each, and walls that are
 * plain blocks lying on it.
 */
const BORDER = 0.12;
/** Four of them can meet at a corner without touching. */
const WALL = { length: 0.84, width: 0.15, radius: 0.045 } as const;
const PANEL_RADIUS = 0.36;
/** The border also runs round the outside of the board. */
const FIELD_RADIUS = 0.14;

const field = (size: GridSize) => rounded(box(size + BORDER), FIELD_RADIUS);
const tile = () => tileGeometry(1 - BORDER, 0.06);

const block = (width: number = WALL.width, grow = 0): Shape =>
  rounded(box(WALL.length + 2 * grow, width + 2 * grow), WALL.radius + grow);

export function makeDisplay(colours: BoardColours, size: GridSize): Group {
  const plain = (color: string) => new MeshBasicMaterial({ color });
  return new Group().add(
    layer(lying(rounded(box(frameOf(size).half * 2), PANEL_RADIUS)), plain(colours.rim), LAYER.panel),
    layer(lying(field(size)), plain(colours.groove), LAYER.panel + 0.005),
    layer(allTiles(tile(), size), plain(colours.tile), LAYER.tile),
  );
}

export class DisplayPieces extends ScreenPieces {
  private readonly stones = STONES.map((shape) => this.shape(shape));
  private readonly block = this.shape(block());
  private readonly slot = this.shape(block(BORDER));
  private readonly dot = this.shape(circle(0.027));
  /** Only with high contrast. */
  private readonly outlines: { readonly stones: BufferGeometry[]; readonly block: BufferGeometry } | null;

  private readonly bodies: Record<PieceStyle, MeshBasicMaterial[]> = { solid: this.own(1), ghost: this.own(0.7), fading: this.own(0.3) };
  private readonly slots = this.own(0.55);
  private readonly edge = this.paint(this.colours.edge);
  private readonly off = this.paint(this.colours.tile);
  private readonly dots = this.paint(this.colours.dot);

  constructor(colours: BoardColours, size: GridSize) {
    const { outline, tile: ground, edge } = colours;
    super(colours, tile(), field(size), (own) => (outline === 0 ? mix(ground, own, 0.75) : edge));
    this.outlines = outline === 0 ? null : {
      stones: STONES.map((shape) => this.shape(shape).scale(1 + outline / 0.3, 1, 1 + outline / 0.3)),
      block: this.shape(block(WALL.width, outline)),
    };
  }

  stone(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const group = new Group().add(layer(this.stones[player]!, this.bodies[style][player]!, LAYER.piece));
    if (this.outlines) group.add(layer(this.outlines.stones[player]!, this.edge, LAYER.body));
    return group;
  }

  /** Dots tell whose wall it is without relying on colour: one for Player 1, and so on. */
  wall(player: PlayerId, style: PieceStyle = 'solid'): Group {
    const group = new Group().add(layer(this.block, this.bodies[style][player]!, LAYER.piece));
    if (this.outlines) group.add(layer(this.outlines.block, this.edge, LAYER.body));
    for (let i = 0; i <= player; i++) {
      const dot = layer(this.dot, this.dots, LAYER.dot);
      dot.position.x = (i - player / 2) * 0.11;
      group.add(dot);
    }
    return group;
  }

  slotGuide(player: PlayerId): Mesh {
    return layer(this.slot, this.slots[player]!, LAYER.slot);
  }

  /** In full colour, with the stone cut out of it. */
  protected chosenCell(player: PlayerId): Group {
    const stone = layer(this.stones[player]!, this.off, LAYER.cut);
    stone.scale.set(0.8, 1, 0.8);
    return new Group().add(layer(this.tile, this.bodies.solid[player]!, LAYER.chosen), stone);
  }
}
