import { GRID_SIZES } from '../../../shared/src/index.ts';
import type { GridSize, PlayerCount } from '../../../shared/src/index.ts';
import { t } from '../i18n/index.ts';
import { element } from './dom.ts';

interface Option<T> {
  readonly value: T;
  readonly label: string;
  /** Shown before the label, such as a stone, or above it if it is a picture. */
  readonly mark?: Node;
  /** Set when the label is in another language than the page. */
  readonly lang?: string;
}

/** A row of options of which exactly one is chosen. */
export function choice<T extends string | number>(
  name: string, legend: string, options: readonly Option<T>[], value: T, onChange: (value: T) => void,
): HTMLFieldSetElement {
  return element('fieldset', { class: 'choice' },
    element('legend', {}, legend),
    element('div', { class: 'options' }, ...options.map((option) => {
      const input = element('input', {
        type: 'radio', name, id: `${name}-${option.value}`, value: option.value, checked: option.value === value,
      });
      input.addEventListener('change', () => onChange(option.value));
      return element('label', { class: 'option', ...(option.lang ? { lang: option.lang } : {}) },
        input, element('span', { class: 'face' }, ...(option.mark ? [option.mark] : []), option.label));
    })));
}

export const playersChoice = (count: PlayerCount, onChange: (count: PlayerCount) => void): HTMLFieldSetElement =>
  choice('players', t('setupPlayers'), ([2, 3, 4] as const).map((n) => ({ value: n, label: String(n) })), count, onChange);

export const gridName = (size: GridSize): string => `${size}×${size}`;

export const gridChoice = (size: GridSize, onChange: (size: GridSize) => void): HTMLFieldSetElement =>
  choice('grid', t('setupGrid'), GRID_SIZES.map((value) => ({ value, label: gridName(value) })), size, onChange);

/** A setting that is on or off. */
export function toggle(name: string, label: string, on: boolean, onChange: (on: boolean) => void): HTMLLabelElement {
  const input = element('input', { type: 'checkbox', role: 'switch', id: name, checked: on });
  input.addEventListener('change', () => onChange(input.checked));
  return element('label', { class: 'toggle' }, element('span', {}, label), input, element('span', { class: 'track-switch' }));
}

export function button(label: string, onClick: () => void, className = 'button', id?: string): HTMLButtonElement {
  const node = element('button', { type: 'button', class: className, ...(id ? { id } : {}) }, label);
  node.addEventListener('click', onClick);
  return node;
}

/** Replaces everything inside a container, keeping focus on the control with the same id. */
export function redraw(container: HTMLElement, ...content: Node[]): void {
  const focused = container.contains(document.activeElement) ? document.activeElement!.id : '';
  const scroll = container.scrollTop;
  container.replaceChildren(...content);
  container.scrollTop = scroll;
  if (focused) container.querySelector<HTMLElement>(`#${CSS.escape(focused)}`)?.focus({ preventScroll: true });
}
