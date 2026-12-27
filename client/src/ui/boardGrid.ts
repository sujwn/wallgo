import { EAST, gridOf, NORTH, SOUTH, territoryOwners, WEST } from '../../../shared/src/index.ts';
import type { Cell, Direction, GameState, Grid, GridSize } from '../../../shared/src/index.ts';
import type { Selection } from '../game/interaction.ts';
import type { Seat } from '../game/seats.ts';
import { t } from '../i18n/index.ts';
import { describeCell } from './boardText.ts';
import { element } from './dom.ts';

export interface GridEvents {
  readonly onChoose: (cell: Cell) => void;
  readonly onSide: (direction: Direction) => void;
  /** Enter was pressed. Returns true if it confirmed something, so the cell is not chosen as well. */
  readonly onEnter: () => boolean;
  readonly onCancel: () => void;
  readonly onBreak: () => void;
  readonly onSkip: () => void;
  /** A number was pressed, for the first, second... stone. */
  readonly onNumber: (n: number) => void;
  /** Keyboard focus moved to a cell, or left the board. */
  readonly onFocus: (cell: Cell | null) => void;
}

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowUp: NORTH, ArrowRight: EAST, ArrowDown: SOUTH, ArrowLeft: WEST,
};

/**
 * The board once more in HTML, lying invisibly over the 3D one. Keyboards and
 * screen readers use it; the mouse and touch go straight through to the board.
 */
export class BoardGrid {
  readonly root = element('div', { class: 'grid', role: 'grid', 'aria-describedby': 'board-help' });
  readonly help = element('p', { id: 'board-help', hidden: true });
  private readonly grid: Grid;
  private readonly cells: HTMLButtonElement[];
  /** The one cell that Tab reaches. */
  private active: Cell;
  /** While true, plain arrow keys pick a side of the stone instead of a cell. */
  private pickingSide = false;

  constructor(size: GridSize, events: GridEvents) {
    this.grid = gridOf(size);
    this.root.style.setProperty('--size', String(size));
    this.cells = Array.from({ length: this.grid.cellCount }, (_, cell) => {
      const button = element('button', { type: 'button', role: 'gridcell', tabindex: -1 });
      button.addEventListener('click', () => events.onChoose(cell));
      button.addEventListener('focus', () => {
        this.activate(cell);
        events.onFocus(this.keyboardCell());
      });
      return button;
    });
    this.root.append(...Array.from({ length: size }, (_, row) =>
      element('div', { role: 'row' }, ...this.cells.slice(row * size, (row + 1) * size))));
    this.root.addEventListener('focusout', () => events.onFocus(null));
    this.root.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const direction = ARROWS[event.key];
      const far = this.farCell(event.key);
      if (direction !== undefined) {
        if (event.shiftKey || this.pickingSide) events.onSide(direction);
        else this.focus(this.grid.neighbour(this.active, direction) ?? this.active);
      } else if (far !== null) this.focus(far);
      else if (event.key === 'Enter' || event.key === ' ') {
        if (!events.onEnter()) return;
      } else if (event.key === 'Escape') events.onCancel();
      else if (event.key.toLowerCase() === 'b') events.onBreak();
      else if (event.key.toLowerCase() === 's') events.onSkip();
      else if (/^[1-9]$/.test(event.key)) events.onNumber(Number(event.key));
      else return;
      event.preventDefault();
    });
    this.active = this.grid.cellAt((size - 1) / 2, (size - 1) / 2);
    this.activate(this.active);
  }

  update(state: GameState, seats: readonly Seat[], selection: Selection): void {
    this.root.setAttribute('aria-label', t('boardLabel'));
    this.help.textContent = t('boardHelp');
    this.pickingSide = state.phase === 'wall' || (selection.breaking && selection.stone !== null);
    const chosen = selection.stone === null ? null : state.stones[selection.stone]!.cell;
    const holders = territoryOwners(state);
    this.cells.forEach((button, cell) => {
      button.setAttribute('aria-label', describeCell(state, cell, seats, selection, holders));
      button.setAttribute('aria-selected', String(cell === chosen));
    });
  }

  /** The cell with keyboard focus, or null if there is none or a mouse is in use. */
  keyboardCell(): Cell | null {
    const steering = document.documentElement.dataset['input'] === 'keyboard';
    return steering && this.cells[this.active]!.matches(':focus-visible') ? this.active : null;
  }

  get focused(): boolean {
    return this.root.contains(document.activeElement);
  }

  focus(cell: Cell = this.active): void {
    this.cells[cell]!.focus({ preventScroll: true });
  }

  /** Where the keys lead that go all the way to the edge of the board. */
  private farCell(key: string): Cell | null {
    const { size, rowOf, colOf, cellAt } = this.grid;
    switch (key) {
      case 'Home': return cellAt(rowOf(this.active), 0);
      case 'End': return cellAt(rowOf(this.active), size - 1);
      case 'PageUp': return cellAt(0, colOf(this.active));
      case 'PageDown': return cellAt(size - 1, colOf(this.active));
      default: return null;
    }
  }

  private activate(cell: Cell): void {
    this.cells[this.active]!.tabIndex = -1;
    this.cells[cell]!.tabIndex = 0;
    this.active = cell;
  }
}
