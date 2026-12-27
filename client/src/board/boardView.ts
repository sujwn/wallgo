import {
  AmbientLight, DirectionalLight, Group, Mesh, OrthographicCamera, PCFShadowMap, Plane, PlaneGeometry, Raycaster, Scene,
  ShadowMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Object3D } from 'three';
import { DEFAULT_SIZE, findPath, gridOf, territoryOwners } from '../../../shared/src/index.ts';
import type { Cell, Edge, GameState, Grid, PlayerId, StoneId } from '../../../shared/src/index.ts';
import { readColours, readFont, readMotion } from '../tokens.ts';
import { Animator } from './animator.ts';
import { cellCentre, edgeCentre, edgeRunsAlongRow } from './layout.ts';
import type { Point } from './layout.ts';
import { BasicPieces, makeBasic } from './basic.ts';
import { DisplayPieces, makeDisplay } from './display.ts';
import { GlossyPieces, makeGlossy } from './glossy.ts';
import { SolidPieces } from './pieces.ts';
import type { PieceStyle, Pieces } from './pieces.ts';
import { BOARD_BOTTOM, frameOf, makeCoordinates, makeWooden } from './slab.ts';

export interface Highlights {
  /** Whose colour the guides are in. */
  readonly player: PlayerId;
  /** Stones that can be picked. */
  readonly movable?: readonly StoneId[];
  readonly chosen?: StoneId | null;
  readonly destinations?: readonly Cell[];
  /** Free edges that could take a wall. */
  readonly edges?: readonly Edge[];
  /** Walls that could be broken, and the one picked for it. */
  readonly breakable?: readonly Edge[];
  readonly breaking?: Edge | null;
  /** Previews of what is about to be played. */
  readonly ghostStone?: Cell | null;
  readonly ghostWall?: Edge | null;
}

export interface BoardEvents {
  readonly onWallLanded: () => void;
  readonly onStoneLanded: () => void;
  /** Called with the number of marked cells per player whenever it changes. */
  readonly onTerritory: (cells: readonly number[]) => void;
}

/** How to make the board and its pieces in each finish, and whether it is flat, like a screen, or an object on a table. */
const FINISHES = {
  wood: { make: makeWooden, Pieces: SolidPieces, flat: false },
  glossy: { make: makeGlossy, Pieces: GlossyPieces, flat: false },
  display: { make: makeDisplay, Pieces: DisplayPieces, flat: true },
  basic: { make: makeBasic, Pieces: BasicPieces, flat: true },
};

const QUIET: BoardEvents = { onWallLanded() {}, onStoneLanded() {}, onTerritory() {} };

/** Marking captured cells takes no longer than this, in milliseconds, however many there are. */
const LONGEST_FILL = 1600;
const DROP_HEIGHT = 1.5;
/** Seen from straight above, height does not show. A falling piece starts this much larger instead. */
const DROP_GROWTH = 0.7;
/** Share of the canvas the board may fill, leaving room for its shadow. */
const FILL = 0.975;

const slam = (t: number) => t * t * t;
const settle = (t: number) => 1 - (1 - t) ** 3;
const glide = (t: number) => t * t * (3 - 2 * t);

/** Draws a game position. It only ever shows what it is told; the rules live elsewhere. */
export class BoardView {
  private readonly renderer = new WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly animator = new Animator(() => this.invalidate());
  private readonly lamp = new DirectionalLight('#fff3e0', 2.5);
  private readonly table = new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.35 }));
  private grid: Grid = gridOf(DEFAULT_SIZE);
  private pieces!: Pieces;
  /** On a flat board nothing falls or shakes: pieces switch on and off. */
  private flat = false;
  /** The empty board with its coordinates. */
  private slab = new Group();
  private readonly guides = new Group();
  /** What the guides show, to leave them alone while only a preview changes. */
  private guided = '';
  private readonly previews = new Group();
  private readonly stones: Group[] = [];
  private readonly walls = new Map<Edge, Group>();
  private readonly territory = new Map<Cell, { readonly owner: PlayerId; readonly tile: Object3D; landed: boolean }>();
  private whenFilled: (() => void)[] = [];
  private readonly raycaster = new Raycaster();
  private readonly container: HTMLElement;
  /** Whoever is using the board right now. */
  events: BoardEvents = QUIET;
  private shown: GameState | null = null;
  private marks: Highlights = { player: 0 };
  private frame = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.canvas.setAttribute('aria-hidden', 'true');
    container.append(this.canvas);

    // Together the two lights show a flat surface in roughly its own colour.
    const { lamp } = this;
    lamp.position.set(-5, 11, -4);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(2048, 2048);
    lamp.shadow.radius = 4;
    lamp.shadow.normalBias = 0.02;

    const { table } = this;
    table.position.y = BOARD_BOTTOM;
    table.receiveShadow = true;

    this.scene.add(new AmbientLight('#ffffff', 1.05), lamp, table, this.guides, this.previews);
    this.restyle();
    this.camera.position.set(0, 20, 0);
    this.camera.up.set(0, 0, -1);
    this.camera.lookAt(0, 0, 0);
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Takes every piece off the board. */
  clearAll(): void {
    for (const { tile } of this.territory.values()) this.remove(tile);
    for (const piece of [...this.stones, ...this.walls.values()]) this.remove(piece);
    this.territory.clear();
    this.stones.length = 0;
    this.walls.clear();
    this.clear(this.guides);
    this.clear(this.previews);
    this.guided = '';
    this.shown = null;
    this.whenFilled = [];
    this.invalidate();
  }

  /** Makes the board and everything on it anew, from the design tokens as they are now. */
  restyle(): void {
    const colours = readColours();
    const { make, Pieces, flat } = FINISHES[colours.finish];
    this.flat = flat;
    this.lamp.castShadow = this.table.visible = !this.flat;
    const reach = frameOf(this.grid.size).half + 2.2;
    Object.assign(this.lamp.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 26 });
    this.lamp.shadow.camera.updateProjectionMatrix();
    const old = this.slab;
    const slab = (this.slab = make(colours, this.grid.size));
    this.scene.remove(old);
    dispose(old);
    this.scene.add(slab);
    void makeCoordinates(colours, this.grid.size, readFont()).then((labels) => {
      if (this.slab !== slab) return dispose(labels);
      slab.add(labels);
      this.invalidate();
    });

    const { shown, marks, whenFilled, pieces } = this;
    this.clearAll();
    pieces?.dispose();
    this.pieces = new Pieces(colours, this.grid.size);
    this.whenFilled = whenFilled;
    if (shown) {
      this.show(shown, false);
      this.highlight(marks);
    }
    this.invalidate();
  }

  /** Shows a position, animating whatever changed since the last one. */
  show(state: GameState, animate = true): void {
    if (state.size !== this.grid.size) {
      this.clearAll();
      this.grid = gridOf(state.size);
      this.restyle();
      this.resize();
    }
    const before = this.shown;
    this.shown = state;
    const { step, slam: slamTime } = animate ? readMotion() : { step: 0, slam: 0 };

    for (const extra of this.stones.splice(state.stones.length)) this.remove(extra);
    state.stones.forEach(({ owner, cell }, id) => {
      const shown = this.stones[id];
      if (!shown) {
        const stone = this.pieces.stone(owner);
        place(stone, this.centre(cell));
        this.scene.add(stone);
        this.stones[id] = stone;
        // The fixed stones are simply there; only a stone someone places drops in.
        this.arrive(stone, before ? step : 0, this.events.onStoneLanded);
        return;
      }
      if (before && before.stones[id]?.cell !== cell) {
        const from = before.stones[id]!.cell;
        this.slide(shown, findPath(before, id, cell) ?? [from, cell], step);
      }
    });

    state.walls.forEach((owner, edge) => {
      const shown = this.walls.get(edge);
      if (owner !== null && !shown) {
        const wall = this.makeWall(edge, owner);
        this.scene.add(wall);
        this.walls.set(edge, wall);
        this.arrive(wall, slamTime, () => {
          this.events.onWallLanded();
          if (!this.flat) this.nudge();
        });
      } else if (owner === null && shown) {
        this.walls.delete(edge);
        this.animator.play(shown, slamTime, (t) => (this.flat ? light(shown, 1 - glide(t)) : raise(shown, glide(t))), {
          done: () => this.scene.remove(shown),
        });
      }
    });
    this.markTerritory(state, animate);
    this.invalidate();
  }

  /** Resolves once every captured cell is marked. */
  territoryFilled(): Promise<void> {
    return new Promise((resolve) => {
      this.whenFilled.push(resolve);
      this.checkFilled();
    });
  }

  highlight(marks: Highlights): void {
    this.marks = marks;
    this.guide(marks);
    this.clear(this.previews);
    const { player, ghostStone, ghostWall, breaking } = marks;
    if (ghostStone != null) {
      const stone = this.pieces.stone(player, 'ghost');
      place(stone, this.centre(ghostStone));
      this.previews.add(stone);
    }
    if (ghostWall != null) this.previews.add(this.makeWall(ghostWall, player, 'ghost'));
    if (breaking != null) {
      // Drawn over the wall itself: the same wall, already fading.
      const wall = this.makeWall(breaking, this.shown!.walls[breaking]!, 'fading');
      wall.position.y = 0.12;
      this.previews.add(wall);
    }
    this.invalidate();
  }

  /** Lights up what can be chosen. On a flat board the light spreads out from the chosen stone. */
  private guide({ player, movable = [], chosen = null, destinations = [], edges = [], breakable = [] }: Highlights): void {
    const cellOf = (stone: StoneId) => this.shown!.stones[stone]!.cell;
    const [from, stones] = [chosen === null ? null : cellOf(chosen), movable.map(cellOf)];
    const guided = JSON.stringify([player, from, stones, destinations, edges, breakable]);
    if (guided === this.guided) return;
    this.guided = guided;
    this.clear(this.guides);

    const { step, fill } = readMotion();
    const origin = from === null ? null : this.centre(from);
    const add = (object: Object3D, at: Point) => {
      place(object, at);
      this.guides.add(object);
      if (!this.flat || step === 0) return;
      const distance = origin ? Math.abs(at.x - origin.x) + Math.abs(at.z - origin.z) : 0;
      this.animator.play(object, step, (t) => light(object, settle(t)), { delay: distance * fill });
    };
    const addAlong = (object: Object3D, edge: Edge) => {
      this.turnAlong(object, edge);
      add(object, edgeCentre(this.grid, edge));
    };
    if (from !== null) add(this.pieces.cellGuide(player, true), this.centre(from));
    for (const cell of [...stones, ...destinations]) add(this.pieces.cellGuide(player, false), this.centre(cell));
    for (const edge of edges) addAlong(this.pieces.slotGuide(player), edge);
    if (breakable.length === 0) return;
    if (this.pieces.veil) this.guides.add(this.pieces.veil);
    for (const edge of breakable) {
      const mark = this.pieces.breakable(this.shown!.walls[edge]!);
      this.turnAlong(mark, edge);
      place(mark, edgeCentre(this.grid, edge));
      this.guides.add(mark);
    }
  }

  /** The spot on the board under a screen position. */
  pointAt(clientX: number, clientY: number): Point | null {
    const box = this.canvas.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * 2 - 1;
    const y = 1 - ((clientY - box.top) / box.height) * 2;
    this.raycaster.setFromCamera(new Vector2(x, y), this.camera);
    return this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0)), new Vector3());
  }

  /** Where a spot on the board appears on screen. */
  screenPoint({ x, z }: Point): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    const p = new Vector3(x, 0, z).project(this.camera);
    return { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height };
  }

  // --- Territory ---

  /** Marks newly captured cells one by one, outwards from the stones that hold them. */
  private markTerritory(state: GameState, animate: boolean): void {
    const { step, slam: slamTime, fill } = animate ? readMotion() : { step: 0, slam: 0, fill: 0 };
    const owners = territoryOwners(state);
    const count = () => {
      const cells = Array<number>(state.playerCount).fill(0);
      for (const { owner, landed } of this.territory.values()) if (landed) cells[owner]!++;
      this.events.onTerritory(cells);
      this.checkFilled();
    };

    for (const [cell, { owner, tile }] of [...this.territory]) {
      if (owners[cell] === owner) continue;
      this.territory.delete(cell);
      this.animator.play(tile, step, (t) => tile.scale.setScalar(Math.max(0.001, 1 - glide(t))), {
        done: () => this.scene.remove(tile),
      });
    }
    count();

    const captured = owners.flatMap((owner, cell) => (owner !== null && !this.territory.has(cell) ? [{ owner, cell }] : []));
    const { rowOf, colOf } = this.grid;
    const distance = ({ owner, cell }: { owner: PlayerId; cell: Cell }) =>
      Math.min(...state.stones.filter((stone) => stone.owner === owner)
        .map((stone) => Math.abs(rowOf(stone.cell) - rowOf(cell)) + Math.abs(colOf(stone.cell) - colOf(cell))));
    captured.sort((a, b) => distance(a) - distance(b));
    const turns = Array<number>(state.playerCount).fill(0);
    const pace = Math.min(fill, LONGEST_FILL / Math.max(1, captured.length));
    for (const { owner, cell } of captured) {
      const tile = this.pieces.territory(owner);
      place(tile, this.centre(cell));
      this.scene.add(tile);
      const mark = { owner, tile, landed: false };
      this.territory.set(cell, mark);
      // The wall that closes the area lands first.
      this.animator.play(tile, step, (t) => tile.scale.setScalar(Math.max(0.001, glide(t))), {
        delay: slamTime * 1.5 + turns[owner]!++ * pace,
        done: () => {
          mark.landed = true;
          count();
        },
      });
    }
  }

  private checkFilled(): void {
    if ([...this.territory.values()].some(({ landed }) => !landed)) return;
    for (const resolve of this.whenFilled.splice(0)) resolve();
  }

  // --- Pieces ---

  private readonly centre = (cell: Cell): Point => cellCentre(this.grid, cell);

  private turnAlong(object: Object3D, edge: Edge): void {
    object.userData['wall'] = true;
    object.rotation.y = edgeRunsAlongRow(this.grid, edge) ? 0 : Math.PI / 2;
  }

  private makeWall(edge: Edge, player: PlayerId, style: PieceStyle = 'solid'): Group {
    const wall = this.pieces.wall(player, style);
    this.turnAlong(wall, edge);
    place(wall, edgeCentre(this.grid, edge));
    return wall;
  }

  private arrive(piece: Object3D, duration: number, landed: () => void): void {
    if (duration === 0) return;
    this.animator.play(piece, duration, (t) => (this.flat ? light(piece, settle(t)) : raise(piece, 1 - slam(t))), { done: landed });
  }

  private slide(stone: Object3D, path: readonly Cell[], perStep: number): void {
    const points = path.map(this.centre);
    const steps = points.length - 1;
    this.animator.play(stone, perStep * steps, (t) => {
      const along = glide(t) * steps;
      const i = Math.min(Math.floor(along), steps - 1);
      const [a, b] = [points[i]!, points[i + 1]!];
      stone.position.x = a.x + (b.x - a.x) * (along - i);
      stone.position.z = a.z + (b.z - a.z) * (along - i);
    });
  }

  private remove(object: Object3D): void {
    this.animator.forget(object);
    this.scene.remove(object);
  }

  private clear(group: Group): void {
    for (const child of [...group.children]) {
      this.animator.forget(child);
      group.remove(child);
    }
  }

  /** The table shudders a little when a wall lands. */
  private nudge(): void {
    this.animator.play(this.camera, readMotion().nudge, (t) => {
      this.camera.position.z = Math.sin(t * Math.PI * 3) * (1 - t) * 0.05;
    });
  }

  // --- Camera and drawing ---

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) {
      // Off the page for a moment, between two screens. If it comes back in another size, the observer notices.
      const { x, y } = this.renderer.getSize(new Vector2());
      return this.fitCamera(x, y);
    }
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.fitCamera(width, height);
    // Drawn right away: resizing clears the canvas, and waiting a frame would flash.
    this.draw();
  }

  /** Looks straight down, as close as it can get with the whole board in view. */
  private fitCamera(width: number, height: number): void {
    const half = frameOf(this.grid.size).half / FILL / Math.min(width, height);
    // Lets the HTML layer over the board line up with it.
    this.container.style.setProperty('--cell', `${1 / (2 * half)}px`);
    Object.assign(this.camera, { left: -half * width, right: half * width, top: half * height, bottom: -half * height });
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private invalidate(): void {
    this.frame ||= requestAnimationFrame((now) => {
      this.frame = 0;
      this.animator.step(now);
      this.draw();
      if (this.animator.busy) this.invalidate();
    });
  }

  private draw(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

/** Holds a piece above the board: 0 is resting on it, 1 is as high as pieces go. */
function raise(piece: Object3D, height: number): void {
  piece.position.y = height * DROP_HEIGHT;
  piece.scale.setScalar(1 + height * DROP_GROWTH);
}

/** Switches something on a flat board on or off: it grows from its middle, and a wall only along its length. */
function light(object: Object3D, share: number): void {
  object.scale.set(Math.max(0.001, share), 1, object.userData['wall'] ? 1 : Math.max(0.001, share));
}

/** Frees the graphics memory of something that is no longer shown. */
function dispose(group: Group): void {
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    part.geometry.dispose();
    part.material.map?.dispose();
    part.material.dispose();
  });
}

function place(object: Object3D, { x, z }: Point): void {
  object.position.set(x, object.position.y, z);
}
