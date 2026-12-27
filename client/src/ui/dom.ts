type Attributes = Readonly<Record<string, string | number | boolean>>;

/** Creates an element. Boolean attributes are present when true and left out when false. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, attributes: Attributes = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false) node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children);
  return node;
}

/** Text in which `keys and mouse buttons` stand out from the rest. */
export const withKeys = (text: string): (Node | string)[] =>
  text.split('`').map((part, i) => (i % 2 ? element('kbd', {}, part) : part));

export function svg(viewBox: string, className: string, content: string): SVGSVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('class', className);
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = content;
  return node;
}

const STONE_MARKS = [
  '<circle cx="12" cy="12" r="9"/>',
  '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/>',
  '<path d="M12 3 22 20.5H2Z"/>',
  '<path d="M12 1.25 22.75 12 12 22.75 1.25 12Z"/>',
];

/** The outline of a player's stone, in their colour. */
export const stoneMark = (player: number): SVGSVGElement => {
  const mark = svg('0 0 24 24', 'mark', STONE_MARKS[player]!);
  mark.dataset['player'] = String(player + 1);
  return mark;
};

/** A hammer: this player can still break a wall. */
export const hammer = (): SVGSVGElement =>
  svg('0 0 24 24', 'hammer', '<g transform="rotate(45 12 12)"><path d="M4 3.5Q4 2.5 5 2.5H15L20.5 4.5V8L15 10H5Q4 10 4 9Z"/><rect x="9" y="11" width="4" height="12" rx="1"/></g>');

/** Marks the winner. */
export const crown = (): SVGSVGElement =>
  svg('0 0 24 24', 'crown', '<path d="M2.5 6.5 7.6 10.8 12 3.5l4.4 7.3 5.1-4.3L19.6 17H4.4Z"/><path d="M4.4 18.5h15.2V21H4.4Z"/>');

export const QUESTION = '<circle cx="12" cy="12" r="9.5"/><path d="M9.25 9.75a2.75 2.75 0 1 1 4.2 2.33c-.95.6-1.45 1.1-1.45 2.17M12 17.25v.01"/>';
/** A question mark in a circle: anything can happen. */
export const questionIcon = (): SVGSVGElement => icon(QUESTION);

const icon = (content: string): SVGSVGElement => svg('0 0 24 24', 'icon', content);
export const pauseIcon = (): SVGSVGElement => icon('<path d="M8 5v14M16 5v14"/>');
export const menuIcon = (): SVGSVGElement => icon('<path d="M4 6h16M4 12h16M4 18h16"/>');
export const homeIcon = (): SVGSVGElement => icon('<path d="m3.5 11.5 8.5-7.5 8.5 7.5M6 9.5V20h12V9.5M10 20v-6h4v6"/>');
export const backIcon = (): SVGSVGElement => icon('<path d="M20 12H4.5M11 5.5 4.5 12l6.5 6.5"/>');
export const shareIcon = (): SVGSVGElement => icon('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.7 7.6-4.4M8.2 13.3l7.6 4.4"/>');
export const undoIcon = (): SVGSVGElement => icon('<path d="M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12h-3"/>');
export const redoIcon = (): SVGSVGElement => icon('<path d="m15 4 5 5-5 5M20 9H10a6 6 0 0 0 0 12h3"/>');
