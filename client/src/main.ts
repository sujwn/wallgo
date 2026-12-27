import './styles/tokens.css';
import './styles/base.css';
import './styles/form.css';
import './styles/menu.css';
import './styles/game.css';
import { App } from './app.ts';

const root = document.querySelector<HTMLElement>('#app')!;
const app = new App(root);
await openCurtain();

// Lets the browser tests start games and find cells on the 3D board. Left out of the real build.
if (import.meta.env.DEV) Object.assign(window, { wallgo: app });

/** Takes the splash screen away once the page is ready to be seen. */
async function openCurtain(): Promise<void> {
  const splash = document.querySelector<HTMLElement>('#splash')!;
  const calm = document.documentElement.dataset['motion'] === 'reduced';
  // Long enough to be seen and not to flash, but nobody waits to get back to a game that goes on without them.
  const shortest = app.returning ? 0 : calm ? 600 : 1200;
  const drawn = new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await Promise.all([drawn, document.fonts.ready, wait(shortest - performance.now())]);
  root.inert = false;
  app.screen?.focus();
  splash.classList.add('done');
  void wait(calm ? 0 : 240).then(() => splash.remove());
}

function wait(time: number): Promise<void> {
  return new Promise((done) => setTimeout(done, time));
}
