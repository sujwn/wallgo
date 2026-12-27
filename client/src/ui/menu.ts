import type { Difficulty } from '../../../shared/src/index.ts';
import type { GameSetup } from '../game/gameScreen.ts';
import { botSeats, drawPlace, localSeats } from '../game/seats.ts';
import { onLanguageChange, t } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';
import type { BotSetup, LocalSetup, SettingsStore } from '../settings.ts';
import { openHelp, openProfile, openSettings } from './dialogs.ts';
import { element, questionIcon, stoneMark } from './dom.ts';
import { button, choice, gridChoice, playersChoice, redraw, toggle } from './form.ts';
import type { OnlineMenu } from './onlineMenu.ts';

const LEVELS: readonly { value: Difficulty; label: keyof Messages }[] = [
  { value: 'easy', label: 'levelEasy' }, { value: 'medium', label: 'levelMedium' }, { value: 'hard', label: 'levelHard' },
];

export type Page = 'list' | 'bots' | 'local' | 'online';

/** The main menu and, in the same place, the setup of each kind of game. */
export class Menu {
  readonly root: HTMLElement;
  private readonly panel = element('div', { class: 'menu-panel' });
  private readonly settings: SettingsStore;
  private readonly onPlay: (makeSetup: () => GameSetup) => void;
  private readonly online: OnlineMenu;
  private page: Page;
  private readonly stopListening: () => void;

  /** `onPlay` gets a function, because a rematch may seat everyone anew. */
  constructor(stage: HTMLElement, settings: SettingsStore, online: OnlineMenu, page: Page, onPlay: (makeSetup: () => GameSetup) => void) {
    this.settings = settings;
    this.online = online;
    this.page = page;
    online.onChange = (focus) => {
      if (this.page !== 'online') return;
      this.draw();
      if (focus) this.focus(focus);
    };
    online.onBack = () => this.go('list');
    this.onPlay = onPlay;
    this.root = element('main', { class: 'menu' }, stage, this.panel);
    this.stopListening = onLanguageChange(() => this.draw());
    this.draw();
  }

  dispose(): void {
    this.stopListening();
  }

  focus(id = 'menu-bots'): void {
    this.panel.querySelector<HTMLElement>(`#${id}`)?.focus({ preventScroll: true });
  }

  private go(page: Page): void {
    const from = this.page;
    this.page = page;
    this.draw();
    this.focus({ list: from === 'list' ? 'menu-bots' : `menu-${from}`, bots: 'start', local: 'start', online: 'create' }[page]);
  }

  private draw(): void {
    const pages = { list: () => this.list(), bots: () => this.bots(), local: () => this.local(), online: () => this.online.draw() };
    redraw(this.panel, ...pages[this.page]());
  }

  private list(): Node[] {
    const item = (id: string, label: keyof Messages, onClick: () => void, detail = '') => {
      const entry = button(t(label), onClick, 'menu-item', id);
      if (detail) entry.append(' ', element('span', { class: 'quiet' }, detail));
      return element('li', {}, entry);
    };
    return [
      element('h1', { class: 'brand' }, element('img', { src: '/wallgo-logo.svg', alt: '', width: 48, height: 48 }), t('appName')),
      element('ul', { class: 'menu-list' },
        item('menu-bots', 'menuPlayBot', () => this.go('bots')),
        item('menu-local', 'menuLocal', () => this.go('local')),
        item('menu-online', 'menuOnline', () => this.go('online')),
        item('menu-profile', 'menuProfile', () => openProfile(this.settings, () => this.draw()), this.settings.current.name),
        item('menu-settings', 'menuSettings', () => openSettings(this.settings)),
        item('menu-help', 'menuHelp', () => openHelp())),
      element('footer', { class: 'credit' }, t('copyright'), element('span', { 'aria-hidden': 'true' }, ' | '),
        element('a', { href: 'https://github.com/sujwn/wallgo', target: '_blank', rel: 'noopener noreferrer' }, 'Github')),
    ];
  }

  private bots(): Node[] {
    const { setup } = this.settings.current;
    const change = (changes: Partial<BotSetup>) => {
      this.settings.change({ setup: { ...this.settings.current.setup, ...changes } });
      this.draw();
    };
    return [
      element('h1', { class: 'page-title' }, t('menuPlayBot')),
      playersChoice(setup.players, (players) =>
        change({ players, side: setup.side === 'random' ? setup.side : Math.min(setup.side, players - 1) })),
      gridChoice(setup.size, (size) => change({ size })),
      choice('level', t('setupLevel'), LEVELS.map(({ value, label }) => ({ value, label: t(label) })), setup.level,
        (level) => change({ level })),
      choice<BotSetup['side']>('side', t('setupSide'), [
        ...Array.from({ length: setup.players }, (_, side) => ({ value: side, label: String(side + 1), mark: stoneMark(side) })),
        { value: 'random', label: t('orderRandom'), mark: questionIcon() },
      ], setup.side, (side) => change({ side })),
      toggle('undo', t('setupUndo'), setup.undo, (undo) => change({ undo })),
      this.buttons(() => ({ seats: botSeats(setup, this.place(setup), this.settings.current.name), size: setup.size, undo: setup.undo })),
    ];
  }

  /** Your place in the turn order. Random draws another one for every game. */
  private place({ players, side }: BotSetup): number {
    if (side !== 'random') return side;
    const places = drawPlace(players, this.settings.current.places);
    this.settings.change({ places });
    return places.at(-1)!;
  }

  private local(): Node[] {
    const { local } = this.settings.current;
    const change = (changes: Partial<LocalSetup>) => {
      this.settings.change({ local: { ...this.settings.current.local, ...changes } });
      this.draw();
    };
    return [
      element('h1', { class: 'page-title' }, t('menuLocal')),
      element('p', {}, t('localAbout')),
      playersChoice(local.players, (players) => change({ players })),
      gridChoice(local.size, (size) => change({ size })),
      toggle('undo', t('setupUndo'), local.undo, (undo) => change({ undo })),
      this.buttons(() => ({ seats: localSeats(local.players), size: local.size, undo: local.undo })),
    ];
  }

  private readonly buttons = (makeSetup: () => GameSetup): HTMLElement =>
    element('div', { class: 'actions' },
      button(t('back'), () => this.go('list'), 'button', 'back'),
      button(t('start'), () => this.onPlay(makeSetup), 'button primary', 'start'));
}
