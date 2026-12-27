import { BoardView } from './board/boardView.ts';
import { createThinker } from './bot/thinker.ts';
import { Demo } from './game/demo.ts';
import { GameScreen } from './game/gameScreen.ts';
import type { GameSetup, Table } from './game/gameScreen.ts';
import { onlineSeats } from './game/seats.ts';
import { currentLanguage, setLanguage } from './i18n/index.ts';
import { socketUrl, tabMemory } from './online/browser.ts';
import { invitedTo } from './online/link.ts';
import { rematchFor } from './online/rematch.ts';
import { OnlineSession, ROOM_KEY } from './online/session.ts';
import type { Memory, SessionEvents } from './online/session.ts';
import { nextBoard, SettingsStore } from './settings.ts';
import type { BoardChoice, BoardStyle, Settings } from './settings.ts';
import { setSound } from './sound.ts';
import { Announcer } from './ui/announcer.ts';
import { closeDialogs, openPause } from './ui/dialogs.ts';
import { element } from './ui/dom.ts';
import { Menu } from './ui/menu.ts';
import type { Page } from './ui/menu.ts';
import { OnlineMenu } from './ui/onlineMenu.ts';

/** Owns what outlives a single screen: the 3D board, the bots, the settings and the announcer. */
export class App {
  readonly board: BoardView;
  screen: GameScreen | null = null;
  /** Whether this tab was in an online room before the page was reloaded. */
  readonly returning = tabMemory.getItem(ROOM_KEY) !== null;
  private readonly root: HTMLElement;
  private readonly stage = element('div', { class: 'stage' });
  private readonly settings = new SettingsStore();
  private readonly announcer = new Announcer();
  private readonly think = createThinker();
  private leave = () => {};
  /** What the player chose, and the style on screen, which Random changes with every match. */
  private boardChoice: BoardChoice | null = null;
  private boardStyle: BoardStyle | null = null;
  private session: OnlineSession | null = null;
  private readonly online = new OnlineMenu({
    onCreate: (players, size) => this.goOnline((...line) => OnlineSession.create(...line, players, size, this.settings.current.name)),
    onJoin: (room) => this.goOnline((...line) => OnlineSession.join(...line, room, this.settings.current.name)),
    onSay: (text) => this.announcer.say(text),
  });

  constructor(root: HTMLElement) {
    this.root = root;
    setLanguage(this.settings.current.language);
    this.apply(this.settings.current);
    trackInput();
    blockContextMenu();
    // The board measures itself, so it needs its place on the page first.
    root.append(this.stage);
    document.body.append(this.announcer.root);
    this.board = new BoardView(this.stage);
    this.settings.onChange((settings) => {
      const { contrast, board } = { ...document.documentElement.dataset };
      this.apply(settings);
      const now = document.documentElement.dataset;
      if (now['contrast'] !== contrast || now['board'] !== board) this.board.restyle();
    });
    for (const event of ['visibilitychange', 'online']) window.addEventListener(event, () => !document.hidden && this.session?.hurry(), true);
    // Not focused yet: someone who has only just arrived has not chosen anything.
    const invited = invitedTo(location.href);
    this.showMenu(false, this.returning || invited ? 'online' : 'list');
    if (invited) history.replaceState(null, '', location.pathname);
    if (invited && invited !== OnlineSession.remembered(tabMemory)) this.online.accept(invited);
    else if (this.returning) this.goOnline(OnlineSession.resume);
  }

  /** Leaves whatever is on screen, an online room included. */
  showMenu(focus = true, page: Page = 'list'): void {
    this.leave();
    if (page !== 'online') this.leaveRoom();
    this.screen = null;
    const menu = new Menu(this.stage, this.settings, this.online, page, (makeSetup) => this.play(makeSetup));
    this.root.replaceChildren(menu.root);
    const demo = new Demo(this.board, this.think, () => this.settings.current.reducedMotion || !this.stage.checkVisibility());
    this.leave = () => {
      menu.dispose();
      demo.dispose();
    };
    if (focus) menu.focus(page !== 'online' ? 'menu-bots' : this.session ? 'copy' : 'create');
  }

  /** Asks for a new setup before every game, because a rematch may seat everyone anew. */
  play(makeSetup: () => GameSetup): void {
    const setup = makeSetup();
    this.changeBoard();
    this.show(setup, () => this.play(makeSetup));
  }

  /** Another board for another match, if the player wants a random one. */
  private changeBoard(): void {
    if (this.boardChoice !== 'random') return;
    this.leave();
    this.leave = () => {};
    document.documentElement.dataset['board'] = this.boardStyle = nextBoard('random', this.boardStyle);
    this.board.restyle();
  }

  private show(setup: GameSetup, onRematch: () => void): void {
    this.leave();
    const screen = new GameScreen(setup, {
      stage: this.stage,
      board: this.board,
      announcer: this.announcer,
      think: this.think,
      openPause: (onResume) => openPause(this.settings, {
        live: setup.online !== undefined,
        onResume,
        // The same seats again, even if a rematch would draw new ones.
        onRestart: setup.online ? null : () => this.show(setup, onRematch),
        onLeave: () => this.showMenu(),
      }),
      onRematch,
      onLobby: () => this.backToLobby(),
      onMenu: () => this.showMenu(),
    });
    this.screen = screen;
    this.root.replaceChildren(screen.root);
    this.leave = () => screen.dispose();
    screen.focus();
  }

  // --- Online ---

  private goOnline(begin: (...line: [string, Memory, SessionEvents]) => OnlineSession | null): void {
    this.leaveRoom();
    const session = begin(socketUrl(), tabMemory, {
      onRoom: () => this.updateRoom(),
      onConnection: () => this.updateRoom(),
      onGame: (online) => {
        closeDialogs();
        this.changeBoard();
        this.show({ seats: this.table().seats, size: online.state.size, undo: false, online }, () => this.session?.rematch());
        this.updateRoom();
      },
      onProblem: (problem) => {
        this.session = null;
        if (this.screen) {
          closeDialogs();
          this.showMenu(true, 'online');
        }
        this.online.update(null, problem);
      },
    });
    this.session = session;
    this.online.update(session);
  }

  /** From the result of an online game. The others hear of it. */
  private backToLobby(): void {
    if (!this.session?.toLobby()) return;
    this.showMenu(true, 'online');
    this.online.update(this.session);
  }

  private updateRoom(): void {
    if (this.screen) this.screen.setTable(this.table());
    else this.online.update(this.session);
  }

  /** Who sits where in the current room. */
  private table(): Table {
    const { view, seat, connected } = this.session!;
    return { seats: onlineSeats(view!, seat), connected, rematch: rematchFor(view!, seat) };
  }

  private leaveRoom(): void {
    if (!this.session) return;
    this.session.leave();
    this.session = null;
    this.online.update(null);
  }

  private apply({ language, theme, board, reducedMotion, highContrast, sound }: Settings): void {
    const { dataset } = document.documentElement;
    if (board !== this.boardChoice) {
      this.boardChoice = board;
      this.boardStyle = nextBoard(board, this.boardStyle);
    }
    dataset['board'] = this.boardStyle!;
    dataset['theme'] = theme;
    dataset['motion'] = reducedMotion ? 'reduced' : 'full';
    dataset['contrast'] = highContrast ? 'high' : 'normal';
    const background = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
    setSound(sound);
    if (language !== currentLanguage()) setLanguage(language);
  }
}

/** Notes whether the keyboard is in use, so the board only shows its focus to those who steer with it. */
function trackInput(): void {
  const { dataset } = document.documentElement;
  dataset['input'] = 'pointer';
  document.addEventListener('keydown', ({ key, target }) => {
    // Typing a name or a room ID, perhaps on a phone, is not steering.
    if (key === 'Tab' || !(target as Element).matches?.('.field')) dataset['input'] = 'keyboard';
  }, true);
  document.addEventListener('pointerdown', () => (dataset['input'] = 'pointer'), true);
}

/** No browser menu on a right click or a long press, except in text fields, where phones need it to paste a room ID. */
function blockContextMenu(): void {
  document.addEventListener('contextmenu', (event) => {
    if (!(event.target as Element).matches?.('.field')) event.preventDefault();
  });
}
