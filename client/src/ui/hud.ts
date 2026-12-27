import { DIRECTIONS, gridOf, legalDestinations, TURN_SECONDS } from '../../../shared/src/index.ts';
import type { Direction, GameState, PlayerId } from '../../../shared/src/index.ts';
import { canBreak, isTrapped, wallChoices, wallStone } from '../game/interaction.ts';
import type { Selection } from '../game/interaction.ts';
import { isYou, joinNames, seatName, seatNames } from '../game/seats.ts';
import type { Seat } from '../game/seats.ts';
import { t } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';
import type { Rematch } from '../online/rematch.ts';
import { backIcon, crown, element, hammer, homeIcon, menuIcon, pauseIcon, redoIcon, stoneMark, undoIcon } from './dom.ts';
import { button, redraw } from './form.ts';

export interface HudEvents {
  readonly onCancel: () => void;
  readonly onDirection: (direction: Direction) => void;
  readonly onBreak: () => void;
  readonly onPass: () => void;
  readonly onRematch: () => void;
  readonly onLobby: () => void;
  readonly onMenu: () => void;
  readonly onPause: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}

const WALL_LABELS: readonly (keyof Messages)[] = ['wallAbove', 'wallRight', 'wallBelow', 'wallLeft'];
const BREAK_LABELS: readonly (keyof Messages)[] = ['breakAbove', 'breakRight', 'breakBelow', 'breakLeft'];

/** What the HUD shows besides the position itself. */
export interface HudView {
  readonly seats: readonly Seat[];
  /** False while an online game has lost its server. */
  readonly connected: boolean;
  readonly selection: Selection;
  /** Things worth knowing about the last turn, shown before the hint. */
  readonly notes: readonly string[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/** Everything around the board: players, clock, hints, buttons and the result. */
export class Hud {
  readonly root: HTMLElement;
  private readonly players = element('ol', { class: 'players' });
  private readonly rows: {
    row: HTMLElement; name: HTMLElement; breakLeft: HTMLElement; score: HTMLElement; time: HTMLElement; bar: HTMLElement;
  }[] = [];
  private readonly heading = element('h1', { class: 'visually-hidden' });
  private readonly hint = element('p', { class: 'hint' });
  /** Takes the place of the hint after the game. */
  private readonly verdict = element('h2', { class: 'verdict', id: 'verdict', hidden: true });
  /** Seen only by screen readers: everyone else taps the board or presses an arrow key. */
  private readonly pad = element('div', { class: 'visually-hidden' });
  private readonly arrows: HTMLButtonElement[];
  private readonly cancelButton = element('button', { type: 'button', class: 'button cancel' });
  private readonly breakLabel = element('span');
  private readonly breakButton = element('button', { type: 'button', class: 'button break' }, hammer(), this.breakLabel);
  private readonly passButton = element('button', { type: 'button', class: 'button pass' });
  private readonly pauseButton = element('button', { type: 'button', class: 'button tool pause' });
  private readonly undoButton = element('button', { type: 'button', class: 'button tool undo' }, undoIcon());
  private readonly redoButton = element('button', { type: 'button', class: 'button tool redo' }, redoIcon());
  private readonly pauseLabel: keyof Messages;
  private readonly prompt: HTMLElement;
  private readonly dock: HTMLElement;
  private readonly result = element('section', { class: 'result', tabindex: -1, hidden: true, 'aria-labelledby': 'verdict' });
  private seats: readonly Seat[];
  private readonly events: HudEvents;

  /** `stage` holds the board. */
  constructor(seats: readonly Seat[], stage: HTMLElement, can: { undo: boolean; pause: boolean }, events: HudEvents) {
    this.seats = seats;
    this.events = events;
    this.players.dataset['count'] = String(seats.length);
    seats.forEach((_, player) => {
      const name = element('span', { class: 'name' });
      const score = element('span', { class: 'score', role: 'img' });
      const time = element('span', { class: 'time', role: 'timer' });
      const bar = element('span', { class: 'bar' });
      const breakLeft = element('span', { class: 'break-left', role: 'img' }, hammer());
      const row = element('li', { class: 'player' },
        stoneMark(player), element('span', { class: 'label' }, name, breakLeft), score, time, element('span', { class: 'track' }, bar));
      this.rows.push({ row, name, breakLeft, score, time, bar });
      this.players.append(row);
    });
    this.arrows = DIRECTIONS.map((direction) => {
      const button = element('button', { type: 'button', tabindex: -1 });
      button.addEventListener('click', () => events.onDirection(direction));
      return button;
    });
    this.pad.append(...this.arrows);
    this.cancelButton.addEventListener('click', events.onCancel);
    this.breakButton.addEventListener('click', events.onBreak);
    this.passButton.addEventListener('click', events.onPass);
    this.pauseButton.addEventListener('click', events.onPause);
    this.undoButton.addEventListener('click', events.onUndo);
    this.redoButton.addEventListener('click', events.onRedo);
    this.undoButton.hidden = this.redoButton.hidden = !can.undo;
    this.pauseButton.append(can.pause ? pauseIcon() : menuIcon());
    this.pauseLabel = can.pause ? 'pause' : 'gameMenu';
    this.prompt = element('div', { class: 'prompt' }, this.hint, this.verdict);
    this.dock = element('section', { class: 'dock' }, this.pad,
      element('div', { class: 'tools' }, this.pauseButton,
        element('div', { class: 'choices' }, this.cancelButton, this.breakButton, this.passButton), this.undoButton, this.redoButton));
    this.root = element('main', { class: 'game' }, this.heading,
      element('div', { class: 'above' }, this.players, this.prompt), stage, this.dock, this.result);
  }

  update(state: GameState, { seats, connected, selection, notes, canUndo, canRedo }: HudView): void {
    this.seats = seats;
    const person = connected && seats[state.current]!.kind === 'human';
    this.heading.textContent = t('appName');
    this.players.setAttribute('aria-label', t('playersLabel'));
    this.dock.setAttribute('aria-label', t('controlsLabel'));
    this.rows.forEach(({ row, name, breakLeft }, player) => {
      const active = state.phase !== 'ended' && state.current === player;
      row.classList.toggle('active', active);
      row.classList.toggle('won', state.result?.winners.includes(player as PlayerId) ?? false);
      if (active) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
      // A long name may be cut off, so it can also be read in full.
      name.textContent = name.title = this.name(player);
      breakLeft.hidden = state.playerCount === 2 || state.breakUsed[player]!;
      breakLeft.setAttribute('aria-label', t('canBreak'));
    });

    this.hint.textContent = connected ? [...notes, person ? t(hintFor(state, selection)) : this.waitingFor(state.current)].join(' ') : t('offline');

    const stone = wallStone(state, selection);
    const cell = stone === null ? null : state.stones[stone]!.cell;
    const choices = wallChoices(state, selection);
    const grid = gridOf(state.size);
    // The wall-break comes before anything else in a turn, so it is only offered then.
    this.breakButton.hidden = !person || state.phase !== 'move' || state.playerCount === 2
      || state.breakUsed[state.current]! || selection.stone !== null || selection.breaking;
    this.breakButton.disabled = !canBreak(state);
    this.breakLabel.textContent = t('breakWall');
    this.passButton.hidden = !person || !isTrapped(state) || selection.breaking;
    this.passButton.textContent = t('skipTurn');
    this.pad.hidden = cell === null;
    this.arrows.forEach((button, i) => {
      const edge = cell === null ? null : grid.edgeOf(cell, i as Direction);
      button.disabled = edge === null || !choices.includes(edge);
      button.setAttribute('aria-label', t((selection.breaking ? BREAK_LABELS : WALL_LABELS)[i]!));
      button.setAttribute('aria-pressed', String(edge !== null && edge === selection.edge));
    });
    // One place for both: there is nothing to cancel yet while a wall-break is on offer.
    this.cancelButton.hidden = !this.breakButton.hidden;
    this.cancelButton.textContent = t('cancel');
    this.cancelButton.disabled = !person || !canCancel(selection);
    for (const [tool, key] of [[this.pauseButton, this.pauseLabel], [this.undoButton, 'undo'], [this.redoButton, 'redo']] as const) {
      tool.setAttribute('aria-label', t(key));
      tool.title = t(key);
    }
    this.undoButton.disabled = !canUndo;
    this.redoButton.disabled = !canRedo;
  }

  setScores(scores: readonly number[]): void {
    this.rows.forEach(({ score }, player) => {
      const cells = scores[player]!;
      score.textContent = String(cells);
      score.setAttribute('aria-label', t('score', { n: cells }));
    });
  }

  setClock(state: GameState, remaining: number): void {
    const seconds = Math.ceil(remaining / 1000);
    const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    this.rows.forEach(({ row, time, bar }, player) => {
      const active = state.phase !== 'ended' && state.current === player;
      time.textContent = active ? text : '';
      if (!active) {
        time.removeAttribute('aria-label');
        return;
      }
      time.setAttribute('aria-label', t('timeLeft', { time: text }));
      bar.style.transform = `scaleX(${remaining / (TURN_SECONDS * 1000)})`;
      row.classList.toggle('hurry', seconds <= 10);
    });
  }

  private waitingFor(player: PlayerId): string {
    const { kind } = this.seats[player]!;
    return t(kind === 'away' ? 'playerAway' : kind === 'remote' ? 'turnOf' : 'botThinking', { player: this.name(player) });
  }

  /** Tells who won in place of the hint, and swaps the turn controls for the final scores. `rematch` is for online games. */
  showResult(state: GameState, connected: boolean, rematch: Rematch | null): void {
    const { winners, scores } = state.result!;
    const order = scores.map((score, player) => ({ score, player })).sort((a, b) => b.score - a.score);
    const table = element('table', {},
      element('thead', {}, element('tr', {},
        element('th', { scope: 'col' }, t('playersLabel')),
        element('th', { scope: 'col' }, t('resultPoints')))),
      element('tbody', {}, ...order.map(({ player, score }) => element('tr', {},
        element('th', { scope: 'row' }, element('span', { class: 'who' }, stoneMark(player), this.name(player), ...(winners.includes(player as PlayerId) ? [crown()] : []))),
        element('td', {}, String(score))))));

    this.verdict.replaceChildren(crown(), element('span', {}, resultTitle(state, this.seats)));
    const again = button(t('rematch'), this.events.onRematch, 'button primary', 'rematch');
    const lobby = iconButton('toLobby', backIcon(), this.events.onLobby, 'to-lobby');
    again.disabled = !connected || (rematch !== null && (!rematch.possible || rematch.asked));
    lobby.disabled = !connected;
    const note = connected ? rematchNote(rematch) : t('offline');
    const focused = this.result.contains(document.activeElement);
    redraw(this.result, table, ...(note ? [element('p', {}, note)] : []),
      element('div', { class: 'actions after' },
        iconButton('toMenu', homeIcon(), this.events.onMenu, 'to-menu'), ...(rematch ? [lobby] : []), again));
    this.dock.hidden = this.hint.hidden = true;
    const isNew = this.result.hidden;
    this.result.hidden = this.verdict.hidden = false;
    // The button that was just pressed may be out of use now.
    if (isNew || (focused && !this.result.contains(document.activeElement))) this.result.focus({ preventScroll: true });
  }

  private readonly name = (player: number): string => seatName(this.seats, player);
}

function iconButton(label: keyof Messages, icon: Node, onClick: () => void, id: string): HTMLButtonElement {
  const node = button('', onClick, 'button square', id);
  node.append(icon);
  node.title = t(label);
  node.setAttribute('aria-label', t(label));
  return node;
}

/** How things stand with the rematch, in words. */
export const rematchNote = (rematch: Rematch | null): string =>
  (rematch?.note ? t(rematch.note, { players: joinNames(rematch.names) }) : '');

export function resultTitle(state: GameState, seats: readonly Seat[]): string {
  const { winners } = state.result!;
  if (winners.length > 1) return t('resultShared', { players: seatNames(seats, winners) });
  const winner = winners[0]!;
  return isYou(seats, winner) ? t('resultYouWin') : t('resultWin', { player: seatName(seats, winner) });
}

export const canCancel = ({ stone, breaking }: Selection): boolean => stone !== null || breaking;

export function hintFor(state: GameState, selection: Selection): keyof Messages {
  if (selection.breaking) return selection.edge === null ? 'hintBreak' : 'hintBreakConfirm';
  if (selection.edge !== null) return 'hintWallConfirm';
  switch (state.phase) {
    case 'placing': return 'hintPlace';
    case 'wall': return 'hintWall';
    default:
      if (isTrapped(state)) return 'hintTrapped';
      if (selection.stone === null) return 'hintSelect';
      return legalDestinations(state, selection.stone).length > 1 ? 'hintMove' : 'hintWall';
  }
}
