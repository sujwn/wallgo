import type { PlayerId } from '../../../shared/src/index.ts';
import { isYou, seatName } from '../game/seats.ts';
import type { Seat } from '../game/seats.ts';
import { t } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';
import { element, stoneMark } from './dom.ts';
import { pieceColour } from './pieceColour.ts';
import type { Colour } from './pieceColour.ts';

const COLOURS: Readonly<Record<Colour, keyof Messages>> = {
  red: 'colourRed', blue: 'colourBlue', green: 'colourGreen', yellow: 'colourYellow', orange: 'colourOrange', white: 'colourWhite', grey: 'colourGrey',
};
const FOR_ONE = 2200;
/** Several people have to find themselves. */
const FOR_ALL = 3500;

/** Shown briefly before a game: which colour you play and when it is your turn. A tap or any key goes on at once. */
export class Opening {
  readonly root: HTMLElement;
  /** The same in words. */
  readonly spoken: string;
  private readonly closing = new AbortController();

  constructor(seats: readonly Seat[], onDone: () => void) {
    const colour = (player: number) => t(COLOURS[pieceColour(player as PlayerId, document.documentElement.dataset)]);
    const you = seats.findIndex((_, player) => isYou(seats, player));
    const band = element('div', { class: 'band' });
    if (you >= 0) {
      const title = t('youAre', { colour: colour(you) });
      const order = you === 0 ? t('youStart') : t('yourTurnOrder', { n: you + 1, count: seats.length });
      band.style.setProperty('--own', `var(--player-${you + 1})`);
      band.append(stoneMark(you), element('p', { class: 'title' }, title), element('p', {}, order));
      this.spoken = `${title}. ${order}.`;
    } else {
      band.append(element('p', { class: 'title' }, t('yourColours')), element('ol', {}, ...seats.map((_, player) =>
        element('li', {}, stoneMark(player), element('span', {}, seatName(seats, player)), element('strong', {}, colour(player))))));
      this.spoken = `${t('yourColours')}: ${seats.map((_, player) => `${seatName(seats, player)}, ${colour(player)}`).join('; ')}.`;
    }
    this.root = element('div', { class: 'opening' }, band);

    const { signal } = this.closing;
    const timer = setTimeout(onDone, you >= 0 ? FOR_ONE : FOR_ALL);
    signal.addEventListener('abort', () => clearTimeout(timer));
    this.root.addEventListener('click', onDone, { signal });
    document.addEventListener('keydown', (event) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
      // The key must not also do something on the board below.
      event.preventDefault();
      event.stopPropagation();
      onDone();
    }, { signal, capture: true });
  }

  close(): void {
    this.closing.abort();
    this.root.classList.add('done');
    const gone = () => this.root.remove();
    this.root.addEventListener('transitionend', gone);
    // Without motion there is no transition to wait for.
    setTimeout(gone, 300);
  }
}
