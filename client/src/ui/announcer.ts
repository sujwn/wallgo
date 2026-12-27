import { element } from './dom.ts';

/** Time for messages that belong together to arrive, so one does not cut off another. */
const GATHER = 150;

/** Speaks through the screen reader without moving focus. */
export class Announcer {
  readonly root = element('div', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite' });
  private waiting: string[] = [];

  say(...messages: string[]): void {
    const spoken = messages.filter((message) => message !== '' && this.waiting.at(-1) !== message);
    if (spoken.length === 0) return;
    if (this.waiting.length === 0) setTimeout(() => (this.root.textContent = this.waiting.splice(0).join(' ')), GATHER);
    this.waiting.push(...spoken);
  }
}
