import { cleanName, NAME_LENGTH, TURN_SECONDS } from '../../../shared/src/index.ts';
import { LANGUAGE_NAMES, onLanguageChange, t } from '../i18n/index.ts';
import type { Language } from '../i18n/index.ts';
import type { Messages } from '../i18n/en.ts';
import { BOARD_CHOICES } from '../settings.ts';
import type { BoardChoice, SettingsStore } from '../settings.ts';
import { element, withKeys } from './dom.ts';
import { randomPicture, scoringPicture, stylePicture, turnPicture } from './pictures.ts';
import { button, choice, redraw, toggle } from './form.ts';

interface DialogOptions {
  readonly className?: string;
  /** Builds the content. Called again whenever the language changes. */
  readonly content: (close: () => void) => readonly Node[];
  readonly title: keyof Messages;
  readonly onClose?: () => void;
}

/** Opens a dialog over the page. The browser keeps focus inside it and gives it back afterwards. */
function openDialog({ className = '', content, title, onClose }: DialogOptions): () => void {
  const dialog = element('dialog', { class: `dialog ${className}`, 'aria-labelledby': `title-${title}` });
  const opener = document.activeElement?.id;
  const close = () => dialog.close();
  const draw = () => redraw(dialog, element('h2', { id: `title-${title}` }, t(title)), ...content(close));
  const stopListening = onLanguageChange(draw);
  dialog.addEventListener('close', () => {
    stopListening();
    dialog.remove();
    onClose?.();
    // The browser cannot give focus back if the page was redrawn, say in another language.
    if (opener && document.activeElement === document.body) document.getElementById(opener)?.focus({ preventScroll: true });
  });
  draw();
  document.body.append(dialog);
  dialog.showModal();
  return close;
}

export function openSettings(settings: SettingsStore): void {
  openDialog({
    title: 'menuSettings',
    content: (close) => {
      const { language, theme, sound, reducedMotion, highContrast } = settings.current;
      return [
        choice('language', t('settingsLanguage'),
          (Object.keys(LANGUAGE_NAMES) as Language[]).map((value) => ({ value, label: LANGUAGE_NAMES[value], lang: value })),
          language, (value) => settings.change({ language: value })),
        choice('theme', t('settingsTheme'), [
          { value: 'light', label: t('themeLight') },
          { value: 'dark', label: t('themeDark') },
        ], theme, (value) => settings.change({ theme: value })),
        element('div', { class: 'toggles' },
          toggle('sound', t('settingsSound'), sound, (on) => settings.change({ sound: on })),
          toggle('motion', t('settingsMotion'), reducedMotion, (on) => settings.change({ reducedMotion: on })),
          toggle('contrast', t('settingsContrast'), highContrast, (on) => settings.change({ highContrast: on }))),
        button(t('close'), close, 'button primary', 'close-settings'),
      ];
    },
  });
}

const STYLE_NAMES: Readonly<Record<BoardChoice, keyof Messages>> = { classic: 'boardClassic', basic: 'boardBasic', glossy: 'boardGlossy', white: 'boardWhite', black: 'boardBlack', random: 'orderRandom' };

function styleOption(value: BoardChoice) {
  return { value, label: t(STYLE_NAMES[value]), mark: value === 'random' ? randomPicture() : stylePicture(value) };
}

/** Lets the player choose a display name and a board style. `onClose` is called with or without a change. */
export function openProfile(settings: SettingsStore, onClose: () => void): void {
  let { name: typed, board } = settings.current;
  openDialog({
    title: 'menuProfile',
    className: 'narrow',
    onClose,
    content: (close) => {
      const input = element('input', {
        id: 'display-name', class: 'field', type: 'text', value: typed, maxlength: NAME_LENGTH, autocomplete: 'nickname', spellcheck: 'false',
        'aria-describedby': 'about-name',
      });
      const save = element('button', { type: 'submit', class: 'button primary', id: 'save-profile' }, t('save'));
      const check = () => (save.disabled = cleanName(typed) === '');
      input.addEventListener('input', () => {
        typed = input.value;
        check();
      });
      check();
      const form = element('form', { class: 'profile' },
        element('div', { class: 'part' },
          element('label', { for: 'display-name' }, t('displayName')), input,
          element('p', { class: 'quiet', id: 'about-name' }, t('profileAbout'))),
        element('div', { class: 'part' },
          choice('board', t('boardStyle'), BOARD_CHOICES.map(styleOption), board, (value) => (board = value)),
          element('p', { class: 'quiet' }, t('boardAbout'))),
        element('div', { class: 'actions' }, button(t('cancel'), close, 'button', 'cancel-profile'), save));
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        settings.change({ name: cleanName(typed), board });
        close();
      });
      return [form];
    },
  });
}

const section = (title: keyof Messages, ...content: Node[]) => element('section', {}, element('h3', {}, t(title)), ...content);
const text = (key: keyof Messages, values = {}) => element('p', {}, ...withKeys(t(key, values)));
/** Terms and what they mean, by turns. */
const list = (...pairs: readonly (readonly [keyof Messages, keyof Messages])[]) =>
  element('dl', {}, ...pairs.flatMap(([term, meaning]) => [element('dt', {}, ...withKeys(t(term))), element('dd', {}, ...withKeys(t(meaning)))]));

const HELP = {
  about: {
    label: 'helpAbout',
    content: () => [
      element('section', {}, text('about1'), text('about2')),
      section('aboutModes', list(['menuPlayBot', 'aboutBots'], ['menuLocal', 'aboutLocal'], ['menuOnline', 'aboutOnline'])),
    ],
  },
  rules: {
    label: 'helpRules',
    content: () => [
      section('rulesGoalTitle', text('rulesGoal'), scoringPicture()),
      section('rulesSetupTitle', text('rulesSetup1'), text('rulesSetup2'), text('rulesSetup3'), text('rulesSetup5'), text('rulesSetup4')),
      section('rulesTurnTitle', text('rulesTurn1'), text('rulesTurn2'), text('rulesTurn3'), turnPicture(), text('rulesTurn4'), text('rulesTurn5')),
      section('rulesBreakTitle', text('rulesBreak')),
      section('rulesTimeTitle', text('rulesTime1', { n: TURN_SECONDS }), text('rulesTime2')),
      section('rulesEndTitle', text('rulesEnd1'), text('rulesEnd3'), text('rulesEnd2')),
    ],
  },
  controls: {
    label: 'helpControls',
    content: () => [
      section('controlsTouchTitle', text('controlsTouch1'), text('controlsTouch2'), text('controlsTouch3')),
      section('controlsKeysTitle', text('controlsKeys'), list(
        ['keyArrows', 'keyArrowsDo'], ['keyFar', 'keyFarDo'], ['keyNumber', 'keyNumberDo'], ['keyEnter', 'keyEnterDo'],
        ['keyShift', 'keyShiftDo'], ['keyB', 'keyBDo'], ['keyS', 'keySDo'], ['keyEscape', 'keyEscapeDo'], ['keyUndo', 'keyUndoDo'])),
    ],
  },
} as const satisfies Record<string, { label: keyof Messages; content: () => Node[] }>;
type HelpPage = keyof typeof HELP;
const HELP_PAGES = Object.keys(HELP) as HelpPage[];

/** Help in three tabs. The arrow keys go from one tab to the next. */
export function openHelp(page: HelpPage = 'about'): void {
  openDialog({
    title: 'menuHelp',
    className: 'help',
    content: (close) => {
      // Focusable, so the text can be scrolled with the keyboard.
      const panel = element('div', { class: 'scroll', id: 'help-panel', role: 'tabpanel', tabindex: 0 });
      const tabs = HELP_PAGES.map((name) => {
        const tab = button(t(HELP[name].label), () => show(name), 'tab', `help-${name}`);
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', 'help-panel');
        // The dialog would focus the first tab otherwise, chosen or not.
        tab.autofocus = name === page;
        return tab;
      });
      const show = (name: HelpPage) => {
        page = name;
        tabs.forEach((tab, i) => {
          const chosen = HELP_PAGES[i] === name;
          tab.setAttribute('aria-selected', String(chosen));
          tab.tabIndex = chosen ? 0 : -1;
        });
        panel.setAttribute('aria-labelledby', `help-${name}`);
        panel.replaceChildren(...HELP[name].content());
        panel.scrollTop = 0;
      };
      show(page);
      const bar = element('div', { class: 'tabs', role: 'tablist', 'aria-labelledby': 'title-menuHelp' }, ...tabs);
      bar.addEventListener('keydown', (event) => {
        const [now, count] = [HELP_PAGES.indexOf(page), tabs.length];
        const next = { ArrowLeft: (now + count - 1) % count, ArrowRight: (now + 1) % count, Home: 0, End: count - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        show(HELP_PAGES[next]!);
        tabs[next]!.focus();
      });
      return [bar, panel, button(t('close'), close, 'button primary', 'close-help')];
    },
  });
}

/** Closes whatever is open, for when the page moves on by itself. */
export function closeDialogs(): void {
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
}

interface PauseOptions {
  /** For an online game, which goes on for the others. */
  readonly live: boolean;
  readonly onResume: () => void;
  /** Begins the match again. Null where that is not up to one player. */
  readonly onRestart: (() => void) | null;
  readonly onLeave: () => void;
}

export function openPause(settings: SettingsStore, { live, onResume, onRestart, onLeave }: PauseOptions): void {
  // However the dialog closes, play goes on, unless a button says otherwise.
  let next = onResume;
  openDialog({
    title: live ? 'gameMenu' : 'paused',
    className: 'narrow',
    onClose: () => next(),
    content: (close) => {
      const closeAnd = (then: () => void) => () => {
        next = then;
        close();
      };
      return [
        ...(live ? [element('p', {}, t('clockRuns'))] : []),
        button(t(live ? 'backToGame' : 'resume'), close, 'button primary', 'resume'),
        ...(onRestart ? [button(t('restart'), closeAnd(onRestart), 'button', 'restart')] : []),
        button(t('menuHelp'), () => openHelp('rules'), 'button', 'pause-help'),
        button(t('menuSettings'), () => openSettings(settings), 'button', 'pause-settings'),
        button(t('leave'), closeAnd(onLeave), 'button danger', 'leave'),
      ];
    },
  });
}
