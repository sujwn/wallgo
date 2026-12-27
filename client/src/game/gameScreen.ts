import { endsTurn, gridOf, legalDestinations } from '../../../shared/src/index.ts';
import type { Action, Cell, Direction, Edge, GameState, Grid, GridSize, PlayerCount, PlayerId, StoneId } from '../../../shared/src/index.ts';
import type { Tap } from '../board/layout.ts';
import type { BoardView, Highlights } from '../board/boardView.ts';
import { cellAtPoint, edgeBeside, isDoubleTap, nearestEdge } from '../board/layout.ts';
import { onLanguageChange, t } from '../i18n/index.ts';
import { playBreak, playStone, playWall } from '../sound.ts';
import type { Announcer } from '../ui/announcer.ts';
import { BoardGrid } from '../ui/boardGrid.ts';
import { narrate, tellScores } from '../ui/boardText.ts';
import { Opening } from '../ui/opening.ts';
import { canCancel, hintFor, Hud, rematchNote, resultTitle } from '../ui/hud.ts';
import { BotDriver } from './botDriver.ts';
import type { Think } from './botDriver.ts';
import { cancel, confirm, edgeInView, isTrapped, NOTHING, nthStone, pickEdge, tapCell, tapEdge, toggleBreaking, wallChoices, wallStone } from './interaction.ts';
import type { Selection, Step } from './interaction.ts';
import type { Rematch } from '../online/rematch.ts';
import type { Game, Update } from './game.ts';
import { LocalGame } from './localGame.ts';
import { isBot, isYou, seatName } from './seats.ts';
import type { Seat } from './seats.ts';

/** How close to an edge (in cells) means that edge, while the cells beside it can be chosen too. */
const EDGE_REACH = 0.2;

/** What the pointer or the keyboard focus is on. */
interface Target {
  readonly cell: Cell | null;
  readonly edge: Edge | null;
}

const NOWHERE: Target = { cell: null, edge: null };
const HURRY = 10_000;

export interface GameSetup {
  readonly seats: readonly Seat[];
  readonly size: GridSize;
  readonly undo: boolean;
  /** A game that already runs elsewhere. Without it, one starts on this device. */
  readonly online?: Game;
}

/** What can change around an online game while it goes on. */
export interface Table {
  readonly seats: readonly Seat[];
  readonly connected: boolean;
  /** How things stand with a rematch. Null in a game on this device, where one starts right away. */
  readonly rematch: Rematch | null;
}

/** What the screen needs from the rest of the app. */
export interface GameContext {
  /** Holds the board. */
  readonly stage: HTMLElement;
  readonly board: BoardView;
  readonly announcer: Announcer;
  readonly think: Think;
  /** Shows the pause dialog, and calls back when play goes on. */
  readonly openPause: (onResume: () => void) => void;
  readonly onRematch: () => void;
  /** Back to the lobby of the online room. */
  readonly onLobby: () => void;
  readonly onMenu: () => void;
}

/** Connects one game to the board, the HUD and the player's hands. */
export class GameScreen {
  readonly root: HTMLElement;
  readonly game: Game;
  private table: Table;
  private readonly context: GameContext;
  private readonly hud: Hud;
  private readonly grid: Grid;
  private readonly cells: BoardGrid;
  private readonly closing = new AbortController();
  private readonly bots: BotDriver | null;
  private selection: Selection = NOTHING;
  /** What the mouse or keyboard focus is on. Always empty on touch screens. */
  private hover: Target = NOWHERE;
  private finished = false;
  /** What to mention next to the turn, worded only when shown, so that it follows the language. */
  private notes: readonly (() => string)[] = [];
  /** That someone left. Mentioned until you have played, as the bot in their place may be quick. */
  private left: readonly (() => string)[] = [];
  private scores: readonly number[] = [];
  private lastHint = '';
  private hurried = false;
  private paused = false;
  /** Tells everyone their colour before a new game. Nobody plays while it shows. */
  private opening: Opening | null = null;

  constructor(setup: GameSetup, context: GameContext) {
    this.table = { seats: setup.seats, connected: true, rematch: null };
    this.context = context;
    const { stage, board } = context;
    this.grid = gridOf(setup.size);
    this.hud = new Hud(setup.seats, stage, { undo: setup.undo, pause: !setup.online }, {
      onCancel: () => this.take(cancel(this.game.state, this.selection)),
      onDirection: (direction) => this.chooseSide(direction, tapEdge),
      onBreak: () => this.toggleBreaking(),
      onPass: () => this.play([{ type: 'pass' }]),
      onRematch: context.onRematch,
      onLobby: context.onLobby,
      onMenu: context.onMenu,
      onPause: () => this.pause(),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
    });
    this.root = this.hud.root;
    this.cells = new BoardGrid(setup.size, {
      onChoose: (cell) => this.chooseCell(cell),
      onSide: (direction) => this.chooseSide(direction, pickEdge),
      onEnter: () => {
        const actions = this.waitingForPerson ? confirm(this.game.state, this.selection) : [];
        this.play(actions);
        return actions.length > 0;
      },
      onCancel: () => (this.waitingForPerson && canCancel(this.selection)
        ? this.take(cancel(this.game.state, this.selection))
        : this.pause()),
      onBreak: () => this.toggleBreaking(),
      onSkip: () => {
        if (this.waitingForPerson && isTrapped(this.game.state)) this.play([{ type: 'pass' }]);
      },
      onNumber: (n) => this.goToStone(n),
      onFocus: (cell) => this.setHover({ cell, edge: null }),
    });
    stage.append(this.cells.root, this.cells.help);
    board.events = {
      onWallLanded: playWall,
      onStoneLanded: playStone,
      onTerritory: (cells) => {
        this.scores = cells;
        this.hud.setScores(cells);
      },
    };

    const { signal } = this.closing;
    this.listenToBoard(signal);
    // A click on the board or a button leaves the keyboard focus on the board, so that arrow keys go on from there.
    this.root.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
    signal.addEventListener('abort', onLanguageChange(() => this.refresh()));
    const ticking = setInterval(() => this.tick(), 200);
    signal.addEventListener('abort', () => clearInterval(ticking));
    document.addEventListener('keydown', (event) => this.shortcut(event), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.game.canPause && this.pause(), { signal });

    const { seats, undo, online } = setup;
    const local = online ? null : new LocalGame({
      playerCount: seats.length as PlayerCount,
      size: setup.size,
      ...(undo ? { undoFor: (player: PlayerId) => seats[player]!.kind === 'human' } : {}),
    });
    this.game = (online ?? local)!;
    this.game.onUpdate((update) => this.onUpdate(update));
    board.clearAll();
    board.show(this.game.state, false);
    // Someone who comes back to a game that is under way knows their colour.
    if (this.game.state.placed === 0) {
      this.opening = new Opening(seats, () => this.begin());
      signal.addEventListener('abort', () => this.opening?.close());
      this.root.append(this.opening.root);
      context.announcer.say(this.opening.spoken);
      this.game.pause();
    }
    this.refresh();
    this.bots = local && new BotDriver(local, seats, context.think);
    if (this.game.state.phase === 'ended') this.finished = true;
  }

  /** Starts with focus on the board, so a keyboard can play at once. */
  focus(): void {
    this.cells.focus();
  }

  /** Ends the opening, if it still shows, and lets the game begin. */
  begin(): void {
    if (!this.opening) return;
    this.opening.close();
    this.opening = null;
    this.game.resume();
    this.refresh();
  }

  /** Someone came, went or was replaced, or the connection changed. */
  setTable(table: Table): void {
    const before = this.table.seats;
    if (this.game.state.phase === 'ended') {
      const note = rematchNote(this.table.rematch);
      // The result keeps the names of those who played, whoever sits there next.
      this.table = { ...table, seats: before };
      const news = table.connected ? rematchNote(table.rematch) : t('offline');
      if (news !== note) this.context.announcer.say(news);
      return this.refresh();
    }
    this.table = table;
    table.seats.forEach((seat, player) => {
      if (seat.kind === before[player]!.kind) return;
      const note = isBot(seat) ? 'playerLeft' : seat.kind === 'away' ? 'playerAway' : null;
      if (!note) return;
      const text = () => t(note, { player: seatName(before, player) });
      this.context.announcer.say(text());
      if (isBot(seat)) this.notes = this.left = [text];
    });
    if (!table.connected) this.context.announcer.say(t('offline'));
    this.refresh();
  }

  private get seats(): readonly Seat[] {
    return this.table.seats;
  }

  dispose(): void {
    this.closing.abort();
    this.bots?.dispose();
    this.game.dispose();
    this.cells.root.remove();
    this.cells.help.remove();
  }

  private onUpdate(update: Update): void {
    const { action, before, state } = update;
    const { board, announcer } = this.context;
    const newTurn = action === null || endsTurn(action);
    const news = newTurn ? this.notesOn(update) : [];
    if (newTurn) {
      if (this.seats[before.current]!.kind === 'human') this.left = [];
      this.notes = [...this.left, ...news];
      this.hurried = false;
      this.lastHint = '';
    }
    // A stone stays chosen from picking it until its wall is down; every other choice is used up.
    const stone = state.moved?.stone ?? (action?.type === 'cancelMove' ? before.moved!.stone : null);
    this.selection = { ...NOTHING, stone: this.waitingForPerson ? stone : null };
    if (action?.type === 'break') playBreak();

    announcer.say(action ? narrate(before, action, this.seats) : '', ...news.map((note) => note()));

    const scoresBefore = this.scores.join();
    board.show(state);
    void this.settle(scoresBefore);
    this.hover = NOWHERE;
    this.setHover({ cell: this.cells.keyboardCell(), edge: null });
    this.refresh();
  }

  /** Waits for captured cells to be marked, then tells the new score or shows the result. */
  private async settle(scoresBefore: string): Promise<void> {
    const { game } = this;
    const { state } = game;
    await this.context.board.territoryFilled();
    if (this.game !== game || game.state !== state || this.closing.signal.aborted) return;
    if (state.phase === 'ended') {
      this.finished = true;
      this.context.announcer.say(resultTitle(state, this.seats));
      this.refresh();
    } else if (this.scores.join() !== scoresBefore) {
      this.context.announcer.say(tellScores(this.seats, this.scores));
    }
  }

  private notesOn({ action, before, skipped, timedOut }: Update): (() => string)[] {
    const { seats } = this;
    const name = (player: number) => seatName(seats, player);
    const notes = skipped.map((player) => () => (isYou(seats, player) ? t('skippedYou') : t('skipped', { player: name(player) })));
    if (action?.type === 'pass') {
      notes.unshift(() => isYou(seats, before.current) ? t('passedYou') : t('passed', { player: name(before.current) }));
    } else if (timedOut) notes.unshift(() => isYou(seats, before.current) ? t('timedOutYou') : t('timedOut', { player: name(before.current) }));
    return notes;
  }

  /** True while someone at this screen has to act. */
  private get waitingForPerson(): boolean {
    const { phase, current } = this.game.state;
    return phase !== 'ended' && !this.opening && this.table.connected && this.seats[current]!.kind === 'human';
  }

  private refresh(): void {
    const { state, canUndo, canRedo } = this.game;
    const { selection } = this;
    const notes = this.notes.map((note) => note());
    const { seats, connected, rematch } = this.table;
    this.hud.update(state, { seats, connected, selection, notes, canUndo, canRedo });
    this.hud.setClock(state, this.game.remaining());
    if (this.finished) this.hud.showResult(state, connected, rematch);
    this.cells.update(state, this.seats, selection);
    this.context.board.highlight(this.highlights(state));

    if (!this.waitingForPerson) return;
    const hint = t(hintFor(state, selection));
    if (hint === this.lastHint) return;
    const turnStarts = this.lastHint === '';
    this.lastHint = hint;
    this.context.announcer.say(turnStarts && isYou(this.seats, state.current) ? t('sayYourTurn') : '', hint);
  }

  private tick(): void {
    const left = this.game.remaining();
    this.hud.setClock(this.game.state, left);
    if (left > HURRY || left === 0 || this.hurried || !this.waitingForPerson) return;
    this.hurried = true;
    this.context.announcer.say(t('sayHurry'));
  }

  private pause(): void {
    if (this.paused || this.game.state.phase === 'ended') return;
    this.begin();
    this.paused = true;
    this.game.pause();
    this.context.openPause(() => {
      this.paused = false;
      this.game.resume();
    });
  }

  private shortcut(event: KeyboardEvent): void {
    if (this.paused || this.finished) return;
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey)) {
      // From anywhere around the board, an arrow key leads back to it.
      if (!key.startsWith('arrow') || event.altKey || event.defaultPrevented || this.cells.focused) return;
      event.preventDefault();
      return this.cells.focus();
    }
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) this.redo();
    else this.undo();
  }

  private undo(): void {
    if (this.game.canUndo) this.context.announcer.say(t('sayUndone'));
    this.game.undo();
  }

  private redo(): void {
    if (this.game.canRedo) this.context.announcer.say(t('sayRedone'));
    this.game.redo();
  }

  // --- Guides ---

  private highlights(state: GameState): Highlights {
    const player = state.current;
    if (!this.waitingForPerson) return { player };
    const { stone, breaking } = this.selection;
    const edge = edgeInView(state, this.selection, this.hover.edge);
    const edges = wallChoices(state, this.selection);
    if (breaking) return { player, chosen: stone, breakable: edges, breaking: edge };
    switch (state.phase) {
      case 'placing': {
        const { cell } = this.hover;
        return { player, ghostStone: state.stones.some((other) => other.cell === cell) ? null : cell };
      }
      case 'move': {
        if (stone === null) return { player, movable: movableStones(state, player) };
        const destinations = legalDestinations(state, stone).filter((cell) => cell !== state.stones[stone]!.cell);
        const { cell } = this.hover;
        const ghostStone = cell !== null && edge === null && destinations.includes(cell) ? cell : null;
        return { player, chosen: stone, destinations, edges, ghostStone, ghostWall: edge };
      }
      default:
        return { player, edges, ghostWall: edge };
    }
  }

  // --- What the player does ---

  private take({ selection, actions }: Step): void {
    this.selection = selection;
    if (actions.length > 0) this.play(actions);
    else this.refresh();
  }

  private play(actions: readonly Action[]): void {
    for (const action of actions) this.game.dispatch(action);
  }

  private chooseCell(cell: Cell): void {
    if (this.waitingForPerson) this.take(tapCell(this.game.state, this.selection, cell));
  }

  /** Buttons act at once; arrow keys only pick a side. */
  private chooseSide(direction: Direction, choose: typeof tapEdge): void {
    const { state } = this.game;
    const stone = this.waitingForPerson ? wallStone(state, this.selection) : null;
    if (stone === null) return;
    const edge = this.grid.edgeOf(state.stones[stone]!.cell, direction);
    if (edge !== null) this.take(choose(state, this.selection, edge));
  }

  /** Goes to one of the player's stones and takes it, unless it is in hand already. */
  private goToStone(n: number): void {
    const { state } = this.game;
    const stone = this.waitingForPerson && state.phase === 'move' ? nthStone(state, n) : null;
    if (stone === null) return;
    const { cell } = state.stones[stone]!;
    this.cells.focus(cell);
    if (stone !== this.selection.stone) this.chooseCell(cell);
  }

  private toggleBreaking(): void {
    if (!this.waitingForPerson) return;
    this.selection = toggleBreaking(this.game.state, this.selection);
    this.refresh();
  }

  private listenToBoard(signal: AbortSignal): void {
    const { canvas } = this.context.board;
    let touch = false;
    let last: Tap | null = null;
    canvas.addEventListener('pointerdown', ({ pointerType }) => (touch = pointerType !== 'mouse'), { signal });
    canvas.addEventListener('click', ({ clientX, clientY, timeStamp }) => {
      const point = this.context.board.pointAt(clientX, clientY);
      const tap = point && { ...point, time: timeStamp };
      const repeated = tap !== null && isDoubleTap(last, tap);
      last = tap;
      if (repeated) return;
      const { cell, edge } = this.targetAt(clientX, clientY, touch);
      if (edge !== null) this.take(tapEdge(this.game.state, this.selection, edge));
      else if (cell !== null) this.chooseCell(cell);
    }, { signal });
    canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'mouse') this.setHover(this.targetAt(event.clientX, event.clientY, false));
    }, { signal });
    canvas.addEventListener('pointerleave', () => this.setHover(NOWHERE), { signal });
    signal.addEventListener('abort', () => (canvas.style.cursor = ''));
  }

  /** The cell or edge that matters at a screen position right now. A finger covers what it points at, so it may be less exact. */
  private targetAt(x: number, y: number, touch: boolean): Target {
    const { grid } = this;
    const { state } = this.game;
    const point = this.context.board.pointAt(x, y);
    if (!point || !this.waitingForPerson) return NOWHERE;
    const edges = wallChoices(state, this.selection);
    const stone = wallStone(state, this.selection);
    if (touch && stone !== null) {
      const { cell } = state.stones[stone]!;
      const edge = edgeBeside(grid, point, cell, edges);
      if (state.phase === 'wall' || this.selection.breaking) return { cell: null, edge };
      // Beyond its own cell, a tap means moving there.
      if (edge !== null && cellAtPoint(grid, point) === cell) return { cell: null, edge };
    }
    if (state.phase === 'wall') return { cell: null, edge: nearestEdge(grid, point, edges) };
    if (this.selection.breaking && this.selection.stone === null) {
      // A tap on one of your stones narrows the choice; anywhere else means the nearest wall.
      const cell = cellAtPoint(grid, point);
      const edge = nearestEdge(grid, point, edges, EDGE_REACH);
      if (edge === null && state.stones.some((stone) => stone.cell === cell)) return { cell, edge };
      return { cell: null, edge: nearestEdge(grid, point, edges) };
    }
    const edge = nearestEdge(grid, point, edges, EDGE_REACH);
    return { cell: edge === null ? cellAtPoint(grid, point) : null, edge };
  }

  private setHover({ cell, edge }: Target): void {
    if (cell === this.hover.cell && edge === this.hover.edge) return;
    this.hover = { cell, edge };
    const { state } = this.game;
    const useful = edge !== null || (cell !== null && this.waitingForPerson && tappable(state, this.selection, cell));
    this.context.board.canvas.style.cursor = useful ? 'pointer' : '';
    this.context.board.highlight(this.highlights(state));
  }
}

const movableStones = (state: GameState, player: PlayerId): StoneId[] =>
  state.stones.flatMap((stone, id) => (stone.owner === player && legalDestinations(state, id).length > 0 ? [id] : []));

function tappable(state: GameState, selection: Selection, cell: number): boolean {
  const { selection: next, actions } = tapCell(state, selection, cell);
  return actions.length > 0 || next !== selection;
}
