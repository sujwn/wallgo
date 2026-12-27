import { DEFAULT_SIZE, isRoomId, normaliseRoomId } from '../../../shared/src/index.ts';
import type { GridSize, PlayerCount, RoomMessage } from '../../../shared/src/index.ts';
import { t } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';
import type { OnlineSession, Problem } from '../online/session.ts';
import { roomLink } from '../online/link.ts';
import { element, questionIcon, shareIcon } from './dom.ts';
import { button, gridChoice, gridName, playersChoice } from './form.ts';

const PROBLEMS: Readonly<Record<Problem, keyof Messages>> = {
  notFound: 'errorNotFound', full: 'errorFull', started: 'errorStarted', expired: 'errorExpired', closed: 'errorClosed',
  busy: 'errorBusy', replaced: 'errorReplaced', unreachable: 'errorUnreachable',
};

export interface OnlineEvents {
  readonly onCreate: (players: PlayerCount, size: GridSize) => void;
  readonly onJoin: (room: string) => void;
  readonly onSay: (text: string) => void;
}

/** The online pages of the menu: creating or joining a room, and the lobby where everyone gathers. */
export class OnlineMenu {
  session: OnlineSession | null = null;
  /** Redraws the page. Names the control to focus if it is another page now. */
  onChange: (focus?: string) => void = () => {};
  onBack: () => void = () => {};
  private readonly events: OnlineEvents;
  private players: PlayerCount = 2;
  private size: GridSize = DEFAULT_SIZE;
  private typed = '';
  private problem: keyof Messages | null = null;
  private inLobby = false;
  /** The control to return to when it did not work out. */
  private tried = 'create';
  private lastStatus = '';

  constructor(events: OnlineEvents) {
    this.events = events;
  }

  /** The session changed: someone came or went, or it ended with a problem. */
  update(session: OnlineSession | null, problem: Problem | null = null): void {
    this.session = session;
    this.problem = problem && PROBLEMS[problem];
    const inLobby = Boolean(session?.view);
    const moved = inLobby !== this.inLobby;
    this.inLobby = inLobby;
    this.onChange(inLobby ? (moved ? 'copy' : undefined) : problem ? this.tried : moved ? 'create' : undefined);
    const status = session?.view ? t(statusOf(session)) : '';
    if (status !== this.lastStatus) this.events.onSay(status);
    this.lastStatus = status;
  }

  /** Someone came here through a link to a room. */
  accept(room: string): void {
    this.typed = room;
    this.tried = 'room-id';
    this.events.onJoin(room);
  }

  draw(): Node[] {
    return this.session?.view ? this.lobby(this.session, this.session.view) : this.entrance();
  }

  private entrance(): Node[] {
    const connecting = this.session !== null;
    const problem = this.problem ? [element('p', { class: 'problem', id: 'problem', role: 'alert' }, t(this.problem))] : [];
    const joining = this.tried === 'room-id';
    const create = button(t('createRoom'), () => {
      this.tried = 'create';
      this.events.onCreate(this.players, this.size);
    }, 'button primary', 'create');
    const input = element('input', {
      id: 'room-id', class: 'field', type: 'text', value: this.typed, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
      ...(joining && this.problem ? { 'aria-describedby': 'problem', 'aria-invalid': 'true' } : {}),
    });
    input.addEventListener('input', () => (this.typed = input.value));
    const join = element('button', { type: 'submit', class: 'button', id: 'join' }, t('join'));
    create.disabled = join.disabled = connecting;
    const form = element('form', { class: 'join' }, element('label', { for: 'room-id' }, t('roomId')), ...(joining ? problem : []), input, join);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.tried = 'room-id';
      const room = normaliseRoomId(this.typed);
      if (isRoomId(room)) return this.events.onJoin(room);
      this.problem = 'errorRoomId';
      this.onChange('room-id');
    });
    return [
      element('h1', { class: 'page-title' }, t('menuOnline')),
      ...(connecting ? [element('p', { role: 'status' }, t('connecting'))] : []),
      ...(joining ? [] : problem),
      element('div', { class: 'create' }, playersChoice(this.players, (players) => {
        this.players = players;
        this.onChange();
      }), gridChoice(this.size, (size) => {
        this.size = size;
        this.onChange();
      }), create),
      form,
      button(t('back'), () => {
        this.session?.leave();
        this.session = this.problem = null;
        this.onBack();
      }, 'button', 'back'),
    ];
  }

  private lobby(session: OnlineSession, { seats, names, at, host, size }: RoomMessage): Node[] {
    const copy = button(t('copy'), () => void this.copy(session.room, copy, 'copy', 'copied'), 'button', 'copy');
    const shareLabel = element('span', {}, t('share'));
    const share = button('', () => void this.share(roomLink(location.href, session.room), shareLabel), 'button share', 'share');
    share.append(shareIcon(), shareLabel);
    const start = button(t('start'), () => session.start(), 'button primary', 'start');
    start.disabled = !session.connected || seats.some((seat, player) => seat !== 'person' || at[player] !== 'lobby');
    // What keeps the game from starting matters more than who the host is.
    const role = (player: number): (keyof Messages)[] => {
      if (seats[player] === 'away') return ['seatAway'];
      if (seats[player] === 'person' && at[player] !== 'lobby') return ['seatResult'];
      return player === host ? ['host'] : [];
    };
    return [
      element('h1', { class: 'page-title' }, t('lobbyTitle')),
      element('div', { class: 'room' },
        element('span', { class: 'quiet', id: 'room-label' }, t('roomId')),
        element('output', { class: 'room-id', 'aria-labelledby': 'room-label' }, session.room), copy, share),
      element('div', { class: 'facts' },
        element('p', {}, element('span', { class: 'quiet' }, t('setupGrid')), ` ${gridName(size)}`),
        element('p', {}, element('span', { class: 'quiet' }, t('turnOrder')), ` ${t('orderRandom')}`)),
      element('ul', { class: 'seats' }, ...seats.map((seat, player) => element('li', { class: seat === 'open' ? 'seat open' : 'seat' },
        // The turn order, and with it the colours, are drawn when the game starts.
        questionIcon(),
        element('span', { class: 'name' }, names[player] ?? t('seatOpen')),
        ...(player === session.seat ? [element('span', { class: 'quiet' }, t('you'))] : []),
        ...role(player).map((label) => element('span', { class: 'quiet role' }, t(label)))))),
      element('p', {}, t(session.connected ? statusOf(session) : 'offline')),
      element('div', { class: 'actions' },
        button(t('leaveRoom'), () => {
          session.leave();
          this.update(null);
        }, 'button', 'leave-room'),
        ...(session.isHost ? [start] : [])),
    ];
  }

  /** Opens the list of apps to send the link with on a phone or tablet, and copies it anywhere else. */
  private async share(url: string, label: HTMLElement): Promise<void> {
    if ('share' in navigator && matchMedia('(pointer: coarse)').matches) {
      try {
        return await navigator.share({ title: t('appName'), text: t('shareText'), url });
      } catch (error) {
        // Closed without sending it anywhere.
        if ((error as Error).name === 'AbortError') return;
      }
    }
    return this.copy(url, label, 'share', 'linkCopied');
  }

  private async copy(text: string, label: HTMLElement, before: keyof Messages, after: keyof Messages): Promise<void> {
    if (!(await copyText(text))) return;
    this.events.onSay(t(after));
    label.textContent = t(after);
    setTimeout(() => (label.textContent = t(before)), 2000);
  }
}

function statusOf(session: OnlineSession): keyof Messages {
  if (session.view!.seats.some((seat) => seat !== 'person')) return 'lobbyShare';
  if (session.view!.at.some((place) => place !== 'lobby')) return 'lobbyResult';
  return session.isHost ? 'lobbyReady' : 'lobbyWait';
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not available on plain http, such as when testing on a phone at home.
    const area = element('textarea', { class: 'visually-hidden', readonly: true }, text);
    const focused = document.activeElement as HTMLElement | null;
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    focused?.focus({ preventScroll: true });
    return done;
  }
}
