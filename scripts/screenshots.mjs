// Plays the game in a real browser with real clicks, taps and keys, photographs it at
// five sizes in every language, and audits every screen for accessibility.
// Usage: npm run screenshots [-- output-folder [part ...]], where the parts are games, bots, menus, online and keys.
// Different parts can run side by side; each run has its own port and bundle. SIZES=short,side picks some sizes.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { applyAction, freeEdges, gridOf, hasLegalMove, legalDestinations, scorePlayers } from '../shared/src/index.ts';

const root = join(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, 'screenshots'));
const began = performance.now();
const PARTS = ['games', 'bots', 'menus', 'online', 'keys'];
const only = process.argv.slice(3);
const unknown = only.filter((part) => !PARTS.includes(part));
if (unknown.length) throw new Error(`There is no part called ${unknown}. Choose from ${PARTS}.`);
const run = only.length ? 1 + PARTS.indexOf(only[0]) : 0;
await mkdir(out, { recursive: true });

// A bundle loads far faster than the dev server. The development mode keeps window.wallgo.
process.env.NODE_ENV = 'development';
const config = { configFile: join(root, 'client/vite.config.ts'), logLevel: 'error', build: { outDir: join(root, `node_modules/.cache/wallgo-check-${run}`), emptyOutDir: true } };
await build({ ...config, mode: 'development' });
const server = await preview({ ...config, preview: { port: 5199 + run } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));

const SIZES = {
  360: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  768: { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 },
  1440: { viewport: { width: 1440, height: 900 } },
  // A small phone with the browser's bars in view, and the same phone on its side.
  short: { viewport: { width: 360, height: 560 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  side: { viewport: { width: 640, height: 300 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
};
const chosenSizes = process.env.SIZES?.split(',') ?? Object.keys(SIZES);
/** On its side, a phone has no room for seven cells of 44px. */
const smallestCell = (size) => (size === 'side' ? 36 : 44);
const LANGUAGES = ['en', 'ko'];
const problems = [];
const axe = join(root, 'node_modules/axe-core/axe.min.js');

/** Clicks or taps a spot on the board, given as row and column (halves are edges). */
async function press(page, touch, row, col) {
  const { x, y } = await page.evaluate(([z, x]) => {
    const middle = (window.wallgo.screen.game.state.size - 1) / 2;
    return window.wallgo.board.screenPoint({ x: x - middle, z: z - middle });
  }, [row, col]);
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
}

/** Labels cut off by their box, or anything wider than the screen. */
const findClipped = () => {
  const clipped = [...document.querySelectorAll('button, .face, .toggle, legend, .name, .hint, h1, h2, h3, dt, dd, th, td, p, output, .seat span')]
    .filter((e) => e.offsetParent && !e.closest('.grid, .visually-hidden') && getComputedStyle(e).clipPath === 'none' && (e.scrollWidth > e.clientWidth + (e.matches('.name') ? 0 : 1) || e.scrollHeight > e.clientHeight + 1))
    .map((e) => `"${e.textContent}" is clipped`);
  if (document.documentElement.scrollWidth > innerWidth) clipped.push('page scrolls sideways');
  if (document.documentElement.scrollHeight > innerHeight + 1) clipped.push('page scrolls down');
  return clipped;
};

/** Anything in a game or dialog that lies partly outside the window. Menus and long dialogs scroll up and down. */
const findOutside = () => [...document.querySelectorAll('button, .option, .toggle, .field, .name, .score, .time, .hint, h1, h2')]
  .filter((e) => e.offsetParent && !e.closest('.grid, .visually-hidden') && getComputedStyle(e).clipPath === 'none')
  .filter((e) => {
    const { left, right, top, bottom } = e.getBoundingClientRect();
    return left < 0 || right > innerWidth || (e.closest('.game') && (top < 0 || bottom > innerHeight));
  })
  .map((e) => `"${e.textContent || e.ariaLabel}" is partly off the screen`);

/** Buttons and other controls too small for a finger. */
const findSmall = () => [...document.querySelectorAll('button, .option, .toggle, .field')]
  .filter((e) => e.offsetParent && !e.closest('.grid, .visually-hidden') && (e.offsetWidth < 44 || e.offsetHeight < 44))
  .map((e) => `"${e.textContent || e.ariaLabel}" is only ${e.offsetWidth} by ${e.offsetHeight}px`);

/** Controls that lie on top of each other. */
const findOverlaps = () => {
  const boxes = [...document.querySelectorAll('.dock button, .hint, .player > *, .label > *')]
    .filter((e) => e.offsetParent && !e.closest('.visually-hidden') && getComputedStyle(e).clipPath === 'none')
    .map((e) => ({ e, name: e.ariaLabel ?? e.textContent, box: e.getBoundingClientRect() }));
  return boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter((b) => !a.e.contains(b.e) && !b.e.contains(a.e) && a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1)
    .map((b) => `"${a.name}" overlaps "${b.name}"`));
};

/** Random legal actions that lead from a position to the first captured area, or to the end. */
function randomPlay(state, goal) {
  let seed = 5;
  const random = (n) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
  const actions = [];
  const { cellCount, edgeCount } = gridOf(state.size);
  const reached = () => state.phase === 'ended' || (goal === 'capture' && scorePlayers(state).some((score) => score > 0));
  while (!reached()) {
    const action = {
      placing: () => ({ type: 'place', cell: random(cellCount) }),
      move: () => !hasLegalMove(state, state.current) ? { type: 'pass' } : ({ type: 'move', stone: random(state.stones.length), to: random(cellCount) }),
      wall: () => ({ type: 'wall', edge: random(edgeCount) }),
    }[state.phase]();
    const result = applyAction(state, state.current, action);
    if (!result.ok) continue;
    state = result.state;
    actions.push(action);
  }
  return actions;
}

/** A turn that moves a stone of the first player, for the keyboard to play. */
function findMove(state) {
  for (const [stone, { owner, cell }] of state.stones.entries()) {
    if (owner !== 0) continue;
    for (const to of legalDestinations(state, stone).filter((to) => to !== cell)) {
      const free = freeEdges(applyAction(state, 0, { type: 'move', stone, to }).state, to);
      const side = [0, 1, 2, 3].find((direction) => free.includes(gridOf(state.size).edgeOf(to, direction)));
      if (side !== undefined) return { from: cell, to, side };
    }
  }
}

const person = (name) => ({ kind: 'human', name });
const easyBot = { kind: 'easy', name: '' };
const LOCAL = { seats: Array.from({ length: 4 }, () => person('')), size: 7, undo: false };
const PEOPLE = { seats: [person(''), person('')], size: 7, undo: false };
const BOTS = { seats: [person('guest-kvom'), easyBot, easyBot, easyBot], size: 7, undo: true };

/** Starts a game without waiting for the screen that tells everyone their colour. */
const playNow = (page, setup) => page.evaluate((setup) => {
  window.wallgo.play(() => setup);
  window.wallgo.screen.begin();
}, setup);

/** Opens the app, starts a game if there is a setup, and returns the tools to play and photograph it. */
async function open(size, locale, setup, languages = LANGUAGES) {
  const { hasTouch = false } = SIZES[size];
  const context = await browser.newContext({ ...SIZES[size], locale });
  const page = await context.newPage();
  const label = String(size);
  /** Everything the page told the server. */
  const sent = [];
  page.on('websocket', (socket) => socket.on('framesent', ({ payload }) => sent.push(String(payload))));
  page.on('pageerror', (error) => problems.push(`${label}: ${error.message}`));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver|WebSocket connection to/.test(m.text()) && problems.push(`${label}: ${m.text()}`));
  const audit = () => page.evaluate(async () => {
    const { violations } = await window.axe.run(document, { resultTypes: ['violations'] });
    return violations.flatMap(({ id, help, nodes }) => `${id}: ${help} (${nodes.slice(0, 2).map((n) => n.target + ' ' + (n.any[0]?.message ?? '')).join('; ')})`);
  });
  const speak = (language) => page.evaluate((language) => window.wallgo.settings.change({ language }), language);
  /** Photographs and checks what is on screen, in each language in turn. */
  const photograph = async (name, prepare) => {
    await page.waitForTimeout(name.startsWith('m') ? 100 : 400); // menus and dialogs do not move
    if (setup?.size === 7 && hasTouch && !name.includes('result')) {
      const cell = await page.evaluate(() => window.wallgo.board.screenPoint({ x: 1, z: 0 }).x - window.wallgo.board.screenPoint({ x: 0, z: 0 }).x);
      if (cell < smallestCell(size)) problems.push(`${label} ${name}: cells are only ${cell.toFixed(1)}px wide`);
    }
    const language = await page.evaluate(() => document.documentElement.lang);
    for (const each of languages) {
      if (languages.length > 1) await speak(each);
      await prepare?.();
      const issues = [...await page.evaluate(findClipped), ...await page.evaluate(findOverlaps), ...await page.evaluate(findOutside), ...(hasTouch ? await page.evaluate(findSmall) : [])];
      if (each === languages[0]) issues.push(...await audit());
      for (const issue of issues) problems.push(`${label}-${each} ${name}: ${issue}`);
      await page.screenshot({ path: join(out, `${name}-${size}-${each}.png`) });
    }
    if (languages.length > 1) await speak(language);
  };
  const expect = async (what, expected) => {
    const actual = await page.evaluate(() => ({ phase: window.wallgo.screen.game.state.phase, current: window.wallgo.screen.game.state.current }));
    if (actual.phase !== expected.phase || actual.current !== expected.current) {
      throw new Error(`${label}, ${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };
  /** Height of the board, and how far its middle is from the middle of the screen. */
  const boardPlace = () => page.evaluate(() => {
    const { top, height } = window.wallgo.board.canvas.getBoundingClientRect();
    return { height, off: Math.abs(top + height / 2 - innerHeight / 2) };
  });
  // Play on with whatever is legal, until the goal: the first captured area, or the end.
  const playUntil = async (goal) => {
    for (;;) {
      const start = await page.evaluate(() => window.wallgo.screen.game.state);
      const actions = randomPlay(start, goal);
      // A bot may have moved in the meantime; then work it out again.
      const played = await page.evaluate(([start, actions]) => {
        const { game } = window.wallgo.screen;
        if (JSON.stringify(game.state) !== start) return false;
        for (const action of actions) game.dispatch(action);
        return true;
      }, [JSON.stringify(start), actions]);
      if (played) return;
    }
  };
  await page.goto(url);
  await page.waitForFunction(() => window.wallgo);
  await page.evaluate(() => document.fonts.ready);
  await page.addScriptTag({ path: axe });
  if (setup) await playNow(page, setup);
  return { context, page, sent, hasTouch, label, photograph, speak, audit, expect, boardPlace, playUntil };
}

/** A whole game for two people on one screen. */
async function twoPlayers(size) {
  const { context, page, hasTouch, label, photograph, expect, boardPlace, playUntil } = await open(size, 'en-US', PEOPLE);
  await photograph('1-placing');
  for (const [row, col] of [[3, 2], [2, 4], [4, 4], [3, 5]]) {
    await press(page, hasTouch, row, col);
  }
  await expect('after placing', { phase: 'move', current: 0 });

  // Player 1 moves an L and walls the right side; Player 2 walls the left side without moving.
  await press(page, hasTouch, 3, 2);
  await press(page, hasTouch, 2, 3);
  await press(page, hasTouch, 2, 3.5);
  await expect('after the first turn', { phase: 'move', current: 1 });
  await press(page, hasTouch, 4, 4);
  await press(page, hasTouch, 4, 3.5);
  await expect('after the second turn', { phase: 'move', current: 0 });

  await press(page, hasTouch, 2, 3);
  await photograph('2-move');
  const place = JSON.stringify(await boardPlace());
  if (size !== 'short' && (await boardPlace()).off > 12) problems.push(`${label}: the board is ${(await boardPlace()).off}px off the middle`);
  await press(page, hasTouch, 3, 3);
  // The second half of a double tap must not build a wall.
  await press(page, hasTouch, 3, 3.1);
  await expect('after a double tap', { phase: 'wall', current: 0 });
  if (!hasTouch) await page.evaluate(([x, z]) => window.wallgo.board.screenPoint({ x, z }), [0.5, 0]).then((p) => page.mouse.move(p.x, p.y));
  await photograph('3-wall');
  if (JSON.stringify(await boardPlace()) !== place) problems.push(`${label}: the board moves or changes size during a turn`);
  await page.locator('.cancel').click();
  await expect('after cancelling', { phase: 'move', current: 0 });
  if (hasTouch) {
    // A tap on the stone itself means no side; one anywhere beside it builds at once.
    await page.waitForTimeout(450);
    await press(page, hasTouch, 3, 3);
    await page.waitForTimeout(450);
    await press(page, hasTouch, 3, 3);
    await expect('after a tap on the stone', { phase: 'wall', current: 0 });
    await press(page, hasTouch, 3.1, 3.9);
    await expect('after a tap beside the stone', { phase: 'move', current: 1 });
  }

  await playUntil('capture');
  await photograph('4-captured');
  const shown = await page.locator('.score').allTextContents();
  const phase = await page.evaluate(() => window.wallgo.screen.game.state.phase);
  if (phase === 'ended' || shown.every((n) => n === '0')) throw new Error(`${label}: no capture shown mid-game (${phase}, ${shown})`);
  await playUntil('end');
  await page.locator('.result').waitFor({ timeout: 15_000 });
  await photograph('5-result');
  const verdict = await page.evaluate(() => {
    const [text, board] = ['.verdict', 'canvas'].map((where) => document.querySelector(where).getBoundingClientRect());
    return { crowned: Boolean(document.querySelector('.verdict .crown')), above: text.height > 0 && (text.bottom <= board.top || text.right <= board.left || text.left >= board.right) };
  });
  if (!verdict.crowned || !verdict.above) problems.push(`${label}: the winner is shown wrongly: ${JSON.stringify(verdict)}`);
  await page.locator('.result .button.primary').click();
  await expect('after the rematch', { phase: 'placing', current: 0 });

  // A stone of Player 1 in the corner cannot go anywhere: a wall below, an opponent on the right. It can still wall that side.
  await page.evaluate(() => {
    const { game } = window.wallgo.screen;
    window.wallgo.screen.begin();
    const stay = (stone, edge) => [{ type: 'move', stone, to: null }, { type: 'wall', edge }];
    for (const action of [...[0, 1, 30, 24].map((cell) => ({ type: 'place', cell })), ...stay(4, 42), ...stay(6, 26)]) {
      if (!game.dispatch(action.type === 'move' ? { ...action, to: game.state.stones[action.stone].cell } : action)) throw new Error(JSON.stringify(action));
    }
  });
  await page.waitForTimeout(450);
  await press(page, hasTouch, 0, 0);
  if (await page.evaluate(() => window.wallgo.screen.selection.stone) !== 4) problems.push(`${label}: a blocked stone cannot be chosen`);
  await photograph('5b-blocked');
  await press(page, hasTouch, 0, 0.45);
  await expect('after walling a blocked stone', { phase: 'move', current: 1 });
  if (await page.evaluate(() => window.wallgo.screen.game.state.walls[0]) !== 0) problems.push(`${label}: a blocked stone could not wall its free side`);
  await context.close();
}

/** The larger grids: every stone can be hit, a move to the border works, and the whole board fits. */
async function largeGrids(size) {
  for (const grid of [11, 13]) {
    const people = ['guest-kvom', 'guest-mwezd', 'guest-qhwmaw', 'guest-tile'].map(person);
    const { context, page, hasTouch, label, photograph, expect, playUntil } = await open(size, 'en-US', { seats: people, size: grid, undo: true });
    const last = grid - 1;
    // Everyone places all their stones. Those of Player 1 go near the corners, where a cell is the hardest to hit.
    const corners = [[1, 1], [1, last - 1], [last - 1, 1], [last - 1, last - 1]];
    const placeAll = async (photo) => {
      await expect(`at the start on ${grid}`, { phase: 'placing', current: 0 });
      for (let mine = 0, other = 0; ; ) {
        const { phase, current, placed } = await page.evaluate(() => window.wallgo.screen.game.state);
        if (phase !== 'placing') break;
        if (photo && placed === 6) await photograph(`g0-${grid}-start`);
        const [row, col] = current === 0 ? corners[mine++] : [3 + 2 * Math.floor(other / 4), 2 + 2 * (other++ % 4)];
        await press(page, hasTouch, row, col);
        const cell = await page.evaluate(() => window.wallgo.screen.game.state.stones.at(-1)?.cell);
        if (cell !== row * grid + col) throw new Error(`${label}: a stone for ${row},${col} on ${grid} went to cell ${cell}`);
      }
      await expect(`after placing on ${grid}`, { phase: 'move', current: 0 });
    };
    await placeAll(true);
    const mine = await page.evaluate(() => window.wallgo.screen.game.state.stones.flatMap(({ owner, cell }, id) => (owner === 0 ? [{ id, cell }] : [])));
    for (const { id, cell } of mine) {
      await page.waitForTimeout(450);
      await press(page, hasTouch, Math.floor(cell / grid), cell % grid);
      const chosen = await page.evaluate(() => window.wallgo.screen.selection.stone);
      if (chosen !== id) problems.push(`${label}: stone ${id} on ${grid} was not hit, but ${chosen}`);
    }
    // The cells of the HTML board lie over those of the 3D one.
    const off = await page.evaluate((middle) => {
      const { left, width, top, height } = document.querySelector('.grid button').getBoundingClientRect();
      const { x, y } = window.wallgo.board.screenPoint({ x: -middle, z: -middle });
      return Math.hypot(left + width / 2 - x, top + height / 2 - y);
    }, last / 2);
    if (off > 2) problems.push(`${label}: the HTML board of ${grid} is ${off.toFixed(1)}px off`);
    await photograph(`g1-${grid}-move`);
    const share = await page.evaluate(() => window.wallgo.board.canvas.parentElement.style.getPropertyValue('--cell'));
    await playNow(page, PEOPLE);
    if (await page.evaluate(() => window.wallgo.board.canvas.parentElement.style.getPropertyValue('--cell')) === share) problems.push(`${label}: the board keeps the size of its ${grid} cells on a smaller grid`);
    await playNow(page, { seats: people, size: grid, undo: true });
    await placeAll(false);
    const [row, col] = [Math.floor(mine[0].cell / grid), mine[0].cell % grid];
    await page.waitForTimeout(450);
    await press(page, hasTouch, row, col);
    // To the border and back, so that the outermost cells are tried as well.
    await press(page, hasTouch, row, col + (col < last / 2 ? -1 : 1));
    await press(page, hasTouch, row, col + (col < last / 2 ? -0.5 : 0.5));
    await expect(`after a wall on ${grid}`, { phase: 'move', current: 1 });
    await playUntil('capture');
    await photograph(`g2-${grid}-captured`);
    await context.close();
  }
}

/** One person against three bots, including a wall-break. */
async function withBots(size) {
  const { context, page, hasTouch, label, photograph, expect, playUntil } = await open(size, 'en-US', BOTS);
  const myTurn = (placed) => page.waitForFunction((placed) => {
    const { state } = window.wallgo.screen.game;
    return state.current === 0 && state.placed === placed;
  }, placed, { timeout: 20_000 });
  const emptyCell = () => page.evaluate(() => {
    const taken = window.wallgo.screen.game.state.stones.map((stone) => stone.cell);
    return [24, 23, 25, 17, 31, 16, 30].find((cell) => !taken.includes(cell));
  });
  const pressCell = (cell, side = 0) => press(page, hasTouch, Math.floor(cell / 7), (cell % 7) + side);

  await pressCell(await emptyCell());
  await photograph('6-bot-thinking');
  await myTurn(7);
  await pressCell(await emptyCell());
  await expect('after placing with bots', { phase: 'move', current: 0 });
  // Undo goes back over the bots' turns, and redo plays them again.
  const position = () => page.evaluate(() => JSON.stringify(window.wallgo.screen.game.state));
  const placed = await position();
  await page.locator('.undo').click();
  await expect('after undo', { phase: 'placing', current: 0 });
  await page.locator('.redo').click();
  if (await position() !== placed) throw new Error(`${label}: redo did not bring the position back`);
  // Wall the right side without moving, then break that same wall next turn.
  const mine = await page.evaluate(() => window.wallgo.screen.game.state.stones[0].cell);
  await pressCell(mine);
  await pressCell(mine, 0.45);
  await page.waitForTimeout(100);
  await myTurn(8);
  await photograph('6b-my-turn');
  await page.locator('.break').click();
  await photograph('7-break');
  await pressCell(mine, 0.5);
  const used = await page.evaluate(() => window.wallgo.screen.game.state.breakUsed[0]);
  if (!used) throw new Error(`${label}: the wall-break did not happen`);
  await expect('after the wall-break', { phase: 'move', current: 0 });
  await playUntil('end');
  await page.locator('.result').waitFor({ timeout: 15_000 });
  await photograph('8-result-4');
  await context.close();
}

/** Someone walled in who still has the wall-break: they can skip the turn, or break out. */
async function trapped(size) {
  const { context, page, label, photograph, expect } = await open(size, 'en-US', { seats: LOCAL.seats.slice(1), size: 7, undo: true });
  // Player 1 stands in two corners. One is walled in already, the other after this turn of theirs.
  await page.evaluate(() => {
    const { game } = window.wallgo.screen;
    const play = (...actions) => actions.forEach((action) => { if (!game.dispatch(action)) throw new Error(JSON.stringify(action)); });
    const stay = (stone, edge) => play({ type: 'move', stone, to: game.state.stones[stone].cell }, { type: 'wall', edge });
    play(...[0, 24, 26, 40, 38, 6].map((cell) => ({ type: 'place', cell })));
    stay(0, 0); stay(1, 20); stay(2, 22);
    stay(0, 42); stay(1, 59); stay(2, 61);
    stay(5, 5); stay(4, 33); stay(3, 35);
    stay(5, 48); stay(4, 32); stay(3, 34);
  });
  await expect('when walled in', { phase: 'move', current: 0 });
  await photograph('t1-trapped');
  await page.locator('.pass').click();
  await expect('after skipping', { phase: 'move', current: 1 });
  await photograph('t2-skipped');
  await page.locator('.undo').click();
  await expect('after taking the skip back', { phase: 'move', current: 0 });
  await page.locator('.grid button[tabindex="0"]').focus();
  await page.keyboard.press('s');
  await expect('after skipping with the keyboard', { phase: 'move', current: 1 });
  await page.keyboard.press('s');
  await expect('when S is pressed by someone who can move', { phase: 'move', current: 1 });
  await page.locator('.undo').click();
  await page.locator('.break').click();
  await page.evaluate(() => window.wallgo.board.screenPoint({ x: -2.5, z: -3 })).then(({ x, y }) => page.mouse.click(x, y));
  const free = await page.evaluate(() => window.wallgo.screen.game.state.breakUsed[0]);
  if (!free) problems.push(`${label}: a walled-in player could not break out`);
  if (await page.locator('.pass').isVisible()) problems.push(`${label}: the turn can be skipped although a move is possible`);
  await context.close();
}

/** Every screen around the game. */
async function menus(size) {
  const { context, page, label, photograph, speak, audit } = await open(size, 'en-US');
  const press = (id) => page.locator('#' + id).click();
  await page.waitForTimeout(600); // the demo keeps playing
  await page.reload({ waitUntil: 'commit' });
  // The splash screen, the page behind it and the browser's own bar, read at once because the splash may be gone in a moment.
  const splash = async () => {
    const colours = await page.waitForFunction(() => {
      const screen = document.querySelector('#splash');
      const [front, behind] = [screen, document.body].map((e) => e && getComputedStyle(e).backgroundColor);
      return screen?.offsetHeight && behind !== 'rgba(0, 0, 0, 0)' && [front, behind, document.querySelector('meta[name=theme-color]').content].join(' ');
    });
    return colours.jsonValue();
  };
  const arrival = await splash();
  await page.waitForFunction(() => document.querySelector('#splash')?.offsetHeight && [...document.images].every((image) => image.complete));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `m0-splash-${size}-en.png`) });
  const LIGHT = 'rgb(216, 214, 207) rgb(216, 214, 207) #d8d6cf';
  const DARK = 'rgb(30, 36, 48) rgb(30, 36, 48) #1e2430';
  if (arrival !== LIGHT) problems.push(`${label}: the splash screen is not light: ${arrival}`);
  await page.waitForFunction(() => window.wallgo && !document.querySelector('#splash') && !document.querySelector('#app').inert);
  await page.addScriptTag({ path: axe });
  await photograph('m1-menu');
  // A small screen shows the logo and the name at the top instead of a board, and the hidden board rests.
  const small = !['768', '1440'].includes(size);
  const top = await page.evaluate(() => {
    const [brand, logo] = ['.brand', '.brand img'].map((e) => document.querySelector(e).getBoundingClientRect());
    const text = document.createRange();
    text.selectNodeContents(document.querySelector('.brand'));
    const { left, right } = text.getBoundingClientRect();
    return { board: document.querySelector('canvas').checkVisibility(), off: Math.abs((left + right) / 2 - innerWidth / 2), logo: logo.height, top: brand.top / innerHeight, fits: document.querySelector('.menu').scrollHeight <= innerHeight };
  });
  if (top.board === small) problems.push(`${label}: the menu ${small ? 'still shows' : 'lost'} its board`);
  if (small && (top.off > 1 || top.logo < 64 || top.top > 0.15 || !top.fits)) problems.push(`${label}: the logo is not large at the top centre: ${JSON.stringify(top)}`);
  if (small) {
    const moves = await page.evaluate(async () => {
      const { board } = window.wallgo;
      const { show } = board;
      let count = 0;
      board.show = (...all) => { count++; return show.apply(board, all); };
      await new Promise((resolve) => setTimeout(resolve, 2500));
      delete board.show;
      return count;
    });
    if (moves) problems.push(`${label}: ${moves} moves on a board that nobody sees`);
  }
  const allowed = await page.evaluate(() => ['.credit', '.menu-list', 'canvas'].filter((where) => document.querySelector(where).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))));
  if (allowed.length) problems.push(`${label}: a right click works on ${allowed}`);
  const credit = await page.evaluate(() => [document.querySelector('.credit').textContent, ...[...document.querySelectorAll('.credit a')].flatMap((a) => [a.textContent, a.href])].join());
  if (credit !== '© 2027 Sujwn | Github,Github,https://github.com/sujwn/wallgo') problems.push(`${label}: the footer says ${credit}`);
  await press('menu-bots');
  await page.locator('label:has(#players-4)').click();
  await page.locator('label:has(#side-random)').click();
  await page.locator('label:has(#grid-11)').click();
  await photograph('m2-setup');
  await press('start');
  // Nobody can play yet, and the clock waits. A tap ends it.
  const opening = () => page.evaluate(() => Boolean(document.querySelector('.opening:not(.done)')));
  if (!await opening()) problems.push(`${label}: nobody is told their colour`);
  const early = await page.evaluate(() => [window.wallgo.screen.game.dispatch({ type: 'place', cell: 0 }), window.wallgo.screen.game.pausedWith !== null]);
  if (early.join() !== 'false,true') problems.push(`${label}: the game runs during the opening`);
  await page.locator('.opening').click();
  if (await opening()) problems.push(`${label}: a tap does not end the opening`);
  const gridSize = () => page.evaluate(() => window.wallgo.screen.game.state.size);
  if (await gridSize() !== 11) problems.push(`${label}: asked for a grid of 11, got ${await gridSize()}`);
  const seat = () => page.evaluate(() => window.wallgo.screen.table.seats.findIndex(({ kind }) => kind === 'human'));
  const seats = new Set();
  const places = await page.evaluate(() => window.wallgo.screen.table.seats.length);
  if (places !== 4) problems.push(`${label}: asked for 4 players, got ${places}`);
  for (let i = 0; i < 60; i++) {
    seats.add(await seat());
    await page.evaluate(() => window.wallgo.screen.context.onRematch());
  }
  if (seats.size !== 4) problems.push(`${label}: in 60 rematches with a random side you only sat at ${[...seats]}`);
  // Restarting begins the same match again, so a random place is not drawn anew.
  const place = await seat();
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      window.wallgo.screen.begin();
      window.wallgo.screen.game.dispatch({ type: 'place', cell: 0 });
    });
    if (await page.evaluate(() => window.wallgo.screen.game.state.placed) === 0) problems.push(`${label}: nothing to restart`);
    await page.locator('.pause').click();
    await page.locator('#restart').click({ timeout: 2000 });
    await page.waitForFunction(() => window.wallgo.screen.game.state.placed === 0, null, { timeout: 2000 });
    const now = [await seat(), await gridSize(), await opening(), await page.locator('dialog').count(), await page.evaluate(() => Boolean(document.activeElement.closest('.stage')))];
    if (now.join() !== [place, 11, true, 0, true].join()) problems.push(`${label}: after a restart: seat, grid, opening, dialogs, focus are ${now}, was at seat ${place}`);
  }
  await page.evaluate(() => window.wallgo.screen.begin());
  await page.locator('.pause').click();
  await press('leave');
  await press('menu-local');
  await page.locator('label:has(#players-4)').click();
  await page.locator('label:has(#grid-13)').click();
  await photograph('m2b-local');
  await press('start');
  await page.evaluate(() => window.wallgo.screen.begin());
  await photograph('m2c-local-game');
  if (await gridSize() !== 13) problems.push(`${label}: asked for a grid of 13, got ${await gridSize()}`);
  const table = await page.evaluate(() => window.wallgo.screen.table.seats.map(({ kind }) => kind).join());
  if (table !== 'human,human,human,human') problems.push(`${label}: a local game seats ${table}`);
  for (const [name, setup] of [['m2d-opening-you', { ...BOTS, seats: [easyBot, person('Dana'), easyBot, easyBot] }], ['m2e-opening-all', LOCAL]]) {
    for (const language of LANGUAGES) {
      await speak(language);
      await page.evaluate((setup) => window.wallgo.play(() => setup), setup);
      await page.waitForTimeout(500);
      for (const issue of [...await page.evaluate(findClipped), ...await audit()]) problems.push(`${label}-${language} ${name}: ${issue}`);
      await page.screenshot({ path: join(out, `${name}-${size}-${language}.png`) });
    }
    await speak('en');
  }
  await page.evaluate(() => {
    window.wallgo.screen.begin();
    window.wallgo.screen.game.dispatch({ type: 'place', cell: 24 });
  });
  await page.locator('.pause').click();
  await page.locator('#restart').click({ timeout: 2000 });
  await page.waitForFunction(() => window.wallgo.screen.game.state.placed === 0, null, { timeout: 2000 });
  if (!await opening()) problems.push(`${label}: a restarted game between people does not tell their colours`);
  await page.evaluate(() => window.wallgo.screen.begin());
  await page.locator('.pause').click();
  await press('leave');
  await press('menu-profile');
  await page.locator('#display-name').fill('   ');
  if (await page.locator('#save-profile').isEnabled()) problems.push(`${label}: an empty name can be saved`);
  await page.locator('#display-name').fill('  Dana  ');
  await page.locator('label:has(#board-white)').click();
  await press('cancel-profile');
  const boardStyle = () => page.evaluate(() => document.documentElement.dataset.board);
  if (await boardStyle() !== 'classic') problems.push(`${label}: Cancel changed the board to ${await boardStyle()}`);
  await press('menu-profile');
  await page.locator('#display-name').fill('  Dana  ');
  await page.locator('label:has(#board-black)').click();
  await photograph('m3a-profile');
  if (await page.evaluate(() => document.querySelector('dialog').scrollHeight > document.querySelector('dialog').clientHeight)) problems.push(`${label}: the profile does not fit on the screen`);
  await press('save-profile');
  if (await boardStyle() !== 'black') problems.push(`${label}: Save left the board ${await boardStyle()}`);
  await page.locator('#menu-profile', { hasText: 'Dana' }).waitFor({ timeout: 2000 }).catch(() => problems.push(`${label}: the new name is not in the menu`));
  await page.waitForTimeout(50);
  if (await page.evaluate(() => document.activeElement.id) !== 'menu-profile') problems.push(`${label}: focus is lost after the profile`);
  await photograph('m3b-menu-black');
  // Random brings another board every match, and a restarted match keeps its own.
  await press('menu-profile');
  await page.locator('label:has(#board-random)').click();
  await press('save-profile');
  const boards = [await boardStyle()];
  if (boards[0] === 'black') problems.push(`${label}: choosing a random board changes nothing`);
  await playNow(page, BOTS);
  for (let i = 0; i < 12; i++) {
    boards.push(await boardStyle());
    await page.evaluate(() => window.wallgo.screen.context.onRematch());
  }
  if (boards.some((board, i) => !['classic', 'basic', 'glossy', 'white', 'black'].includes(board) || board === boards[i - 1])) problems.push(`${label}: random boards: ${boards}`);
  const kept = await boardStyle();
  await page.evaluate(() => window.wallgo.screen.begin());
  await page.locator('.pause').click();
  await press('restart');
  await page.locator('.opening').click();
  if (await boardStyle() !== kept) problems.push(`${label}: a restart changed the board from ${kept} to ${await boardStyle()}`);
  await page.locator('.pause').click();
  // Help is at hand during a game too, starting with the rules.
  await press('pause-help');
  if (await page.locator('[role=tab][aria-selected=true]').getAttribute('id') !== 'help-rules' || await page.evaluate(() => document.activeElement.id) !== 'help-rules') problems.push(`${label}: Help does not start with the rules during a game`);
  await press('close-help');
  await press('leave');
  // Changing back and forth must not pile up in the graphics memory.
  const memory = () => page.evaluate(async () => {
    for (const board of ['white', 'classic', 'basic', 'glossy', 'black']) window.wallgo.settings.change({ board });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const { textures, geometries } = window.wallgo.board.renderer.info.memory;
    return [textures, geometries];
  });
  const [first, , last] = [await memory(), await memory(), await memory()];
  if (last.some((count, i) => count > first[i] + 6)) problems.push(`${label}: changing the board style leaks memory: ${first} textures and shapes became ${last}`);
  await press('menu-help');
  await photograph('m3-about');
  const height = () => page.evaluate(() => document.querySelector('dialog').offsetHeight);
  const tall = await height();
  await press('help-rules');
  await photograph('m4-rules');
  await photograph('m4a-rules-turn', () => page.locator('.scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight * 0.35)));
  await page.locator('#help-rules').press('ArrowRight');
  const tab = await page.evaluate(() => [document.activeElement.id, document.querySelector('[role=tabpanel]').getAttribute('aria-labelledby'), document.querySelector('.scroll').scrollTop]);
  if (tab.join() !== 'help-controls,help-controls,0') problems.push(`${label}: an arrow key on the tabs of Help leads to ${tab}`);
  await photograph('m4b-controls');
  await photograph('m4c-controls-keys', () => page.locator('.scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight)));
  if (await height() !== tall) problems.push(`${label}: Help changes its height from ${tall} to ${await height()}`);
  const marked = await page.evaluate(() => [document.querySelectorAll('.scroll kbd').length, document.querySelector('.scroll').textContent.includes('`')]);
  if (marked[0] < 15 || marked[1]) problems.push(`${label}: keys are not marked: ${marked}`);
  await press('close-help');
  await press('menu-settings');
  await photograph('m5-settings');
  await page.locator('label:has(#theme-dark)').click();
  await page.locator('label:has(#contrast)').click();
  await photograph('m6-settings-dark');

  // The language changes on the spot and is remembered.
  const [other, title] = ['ko', '설정'];
  await page.locator(`label:has(#language-${other})`).click();
  const seen = await page.evaluate(() => [document.documentElement.lang, document.querySelector('dialog h2').textContent, document.querySelector('#menu-settings').textContent, document.activeElement.id]);
  if (seen.join() !== [other, title, title, 'language-' + other].join()) problems.push(`${label}: switching language gave ${seen}`);
  await page.locator(`label:has(#language-en)`).click();
  await press('close-settings');
  await photograph('m7-menu-dark');
  await press('menu-help');
  await press('help-controls');
  await photograph('m7b-controls-dark');
  await press('close-help');

  // Pausing stops the clock.
  await playNow(page, BOTS);
  await page.locator('.pause').click();
  const left = () => page.evaluate(() => window.wallgo.screen.game.remaining());
  const before = await left();
  await photograph('m8-pause-dark');
  if (await left() !== before) problems.push(`${label}: the clock runs while paused`);
  await press('resume');
  await playNow(page, PEOPLE);
  await page.evaluate(() => {
    const { game } = window.wallgo.screen;
    [23, 18, 32, 26].forEach((cell) => game.dispatch({ type: 'place', cell }));
    for (const [stone, to, edge] of [[0, 9, 9], [2, 11, 11]]) { game.dispatch({ type: 'move', stone, to }); game.dispatch({ type: 'wall', edge }); }
  });
  await photograph('m9-game-dark');
  await page.locator('.pause').click();
  await press('leave');
  await page.locator('#menu-bots').waitFor({ timeout: 5000 });
  await page.reload({ waitUntil: 'commit' });
  const back = await splash();
  if (back !== DARK) problems.push(`${label}: the splash screen forgets the dark theme: ${back}`);
  await context.close();
}

/** Two browsers in one online room: from creating it to a rematch, with everything that can go wrong. */
async function online(size) {
  const [host, guest] = await Promise.all([open(size, 'en-US'), open(size, 'en-US')]);
  const { label } = host;
  const state = ({ page }) => page.evaluate(() => JSON.stringify(window.wallgo.screen?.game.state));
  const same = async (what) => {
    const expected = await state(host);
    await guest.page.waitForFunction((expected) => JSON.stringify(window.wallgo.screen?.game.state) === expected, expected, { timeout: 5000 })
      .catch(() => { throw new Error(`${label}: the two boards differ ${what}`); });
  };
  const problem = (text) => guest.page.locator('.problem', { hasText: text }).waitFor({ timeout: 5000 });
  const join = async (room) => {
    // Key by key, as typing must not count as steering with the keyboard: that would light up the focus on the board.
    await guest.page.locator('#room-id').fill('');
    await guest.page.locator('#room-id').pressSequentially(room);
    if (await guest.page.evaluate(() => document.documentElement.dataset.input) !== 'pointer') problems.push(`${label}: typing a room ID counts as steering`);
    await guest.page.locator('#join').click();
  };

  // As wide as a guest's name gets, so that it does not take luck to find out what does not fit.
  await host.page.evaluate(() => window.wallgo.settings.change({ name: 'guest-mwwmwm' }));
  await guest.page.locator('#menu-profile').click();
  await guest.page.locator('#display-name').fill('Dana');
  await guest.page.locator('label:has(#board-white)').click();
  await guest.page.locator('#save-profile').click();
  for (const { page } of [host, guest]) await page.locator('#menu-online').click();
  await host.photograph('m10-online');
  await join('abc');
  await problem('6');
  await guest.photograph('m11-online-problem');
  await join('ZZZZZZ');
  await problem('No room');
  if (await guest.page.evaluate(() => document.activeElement.id) !== 'room-id') problems.push(`${label}: focus is lost when a room is not found`);

  await host.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // The sizes share one clipboard, so each notes what it copied itself.
  await host.page.evaluate(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text) => write(text).then(() => void (window.copied = text));
    navigator.share = async ({ url }) => void (window.shared = url);
  });
  await host.page.locator('label:has(#grid-11)').click();
  await host.page.locator('#create').click();
  const room = await host.page.locator('.room-id').textContent({ timeout: 5000 });
  await host.photograph('m12-lobby');
  await host.page.locator('#copy').click();
  await host.page.locator('#copy', { hasText: 'Copied' }).waitFor({ timeout: 2000 });
  const copied = await host.page.evaluate(() => window.copied);
  if (copied !== room) problems.push(`${label}: Copy gives "${copied}" instead of the room ID ${room}`);
  await host.page.locator('#share').click();
  await host.page.waitForFunction((room) => window.shared || window.copied !== room, room, { timeout: 2000 });
  const [shared, link] = await host.page.evaluate(() => [window.shared, window.shared ?? window.copied]);
  if (link !== `${url}?room=${room}`) problems.push(`${label}: Share gives ${link}`);
  if (Boolean(shared) !== host.hasTouch) problems.push(`${label}: the link is ${shared ? 'shared' : 'copied'}`);
  if (await host.page.locator('#start').isEnabled()) problems.push(`${label}: the host can start alone`);
  if (!/^[A-Z0-9]{6}$/.test(room)) problems.push(`${label}: the room ID is ${room}`);
  await join(` ${room.toLowerCase()} `);
  await guest.page.locator('.room-id').waitFor({ timeout: 5000 });
  await host.page.locator('#start:enabled').waitFor({ timeout: 5000 });
  if (!(await host.page.locator('.seats').textContent()).includes('Dana')) problems.push(`${label}: the host does not see the guest's name`);
  // The link leads straight into the room, too, and then disappears from the address.
  await guest.page.locator('#leave-room').click();
  await guest.page.locator('#create').waitFor({ timeout: 5000 });
  await guest.page.goto(link);
  await guest.page.locator('.room-id', { hasText: room }).waitFor({ timeout: 8000 });
  if (guest.page.url() !== url) problems.push(`${label}: after following the link, the address is ${guest.page.url()}`);
  // A reload in the lobby keeps the seat.
  await guest.page.reload();
  await guest.page.locator('.room-id').waitFor({ timeout: 5000 });
  await guest.page.addScriptTag({ path: axe });
  await host.page.locator('#start:enabled').waitFor({ timeout: 5000 });
  await Promise.all([host.photograph('m13-lobby-full'), guest.photograph('m14-lobby-guest')]);

  await host.page.locator('#start').click();
  for (const { page } of [host, guest]) await page.waitForFunction(() => window.wallgo.screen, null, { timeout: 5000 });
  const grids = await Promise.all([host, guest].map(({ page }) => page.evaluate(() => window.wallgo.screen.game.state.size)));
  if (grids.join() !== '11,11') problems.push(`${label}: the online grids are ${grids}`);
  // Each sees their own board style, also after the reload, and it is never sent.
  const looks = await Promise.all([host, guest].map(({ page }) => page.evaluate(() => document.documentElement.dataset.board)));
  if (looks.join() !== 'classic,white') problems.push(`${label}: the host sees a ${looks[0]} board and the guest a ${looks[1]} one`);
  if (guest.sent.some((text) => /white|classic/.test(text))) problems.push(`${label}: the board style was sent to the server`);
  // The order is drawn, so either of them may begin.
  const inOrder = async () => {
    const seats = await Promise.all([host, guest].map(({ page }) => page.evaluate(() => {
      window.wallgo.screen.begin();
      return window.wallgo.session.seat;
    })));
    if (seats[0] + seats[1] !== 1) problems.push(`${label}: the players sit at ${seats}`);
    return seats[0] === 0 ? [host, guest] : [guest, host];
  };
  let [first, second] = await inOrder();
  await second.photograph('o1-their-turn');
  await press(second.page, second.hasTouch, 3, 3); // not their turn
  await press(first.page, first.hasTouch, 5, 2);
  await first.expect('after an online turn', { phase: 'placing', current: 1 });
  await second.page.waitForFunction(() => window.wallgo.screen.game.state.current === 1, null, { timeout: 5000 });
  await same('after a turn');
  // The order turns round, so the second player places twice.
  await press(second.page, second.hasTouch, 2, 5);
  await second.expect('after the second player placed once', { phase: 'placing', current: 1 });
  await press(second.page, second.hasTouch, 8, 5);
  await second.expect('after the second player placed twice', { phase: 'placing', current: 0 });
  await guest.page.waitForTimeout(200);
  await same('after both had a turn');

  // The line breaks: the host cannot play, and the guest sees who is away.
  await host.page.evaluate(() => {
    const { session } = window.wallgo;
    window.home = session.url;
    session.url = 'ws://127.0.0.1:9/';
    session.socket.close();
  });
  await guest.page.waitForFunction(() => window.wallgo.screen.table.seats.some(({ kind }) => kind === 'away'), null, { timeout: 5000 });
  await Promise.all([host.photograph('o2-offline'), guest.photograph('o3-away')]);
  await host.page.evaluate(() => (window.wallgo.session.url = window.home));
  await host.page.waitForFunction(() => window.wallgo.session?.connected, null, { timeout: 12_000 });

  // The menu does not stop the clock.
  await host.page.locator('.pause').click();
  await host.photograph('m15-game-menu');
  const left = () => host.page.evaluate(() => window.wallgo.screen.game.remaining());
  const before = await left();
  await host.page.waitForTimeout(100);
  if (await left() >= before) problems.push(`${label}: an online clock can be paused`);
  if (await host.page.locator('#restart').count()) problems.push(`${label}: an online game can be restarted`);
  await host.page.locator('#resume').click();

  // Both play on, each on their own turns, to the end.
  const playToTheEnd = async () => {
    for (const action of randomPlay(JSON.parse(await state(host)), 'end')) {
      const { current } = JSON.parse(await state(host));
      const { page } = [first, second][current];
      await page.evaluate((action) => window.wallgo.screen.game.dispatch(action), action);
      const after = await state([first, second][current]);
      await [first, second][1 - current].page.waitForFunction((after) => JSON.stringify(window.wallgo.screen.game.state) === after, after, { timeout: 5000, polling: 10 })
        .catch(() => { throw new Error(`${label}: the two boards differ after ${JSON.stringify(action)}`); });
    }
    for (const { page } of [host, guest]) await page.locator('.result').waitFor({ timeout: 15_000 });
  };
  const isNew = () => window.wallgo.screen?.game.state.placed === 0;
  await playToTheEnd();
  await host.photograph('o4-result');

  // Someone goes back to the lobby, so the next game starts there, when everyone is back.
  const says = (each, text) => each.page.locator('.result p', { hasText: text }).waitFor({ timeout: 5000 }).catch(() => problems.push(`${label}: the result does not say "${text}"`));
  await guest.page.locator('#to-lobby').click();
  await guest.page.locator('.seats', { hasText: 'Viewing the result' }).waitFor({ timeout: 5000 });
  await says(host, 'In the game room: Dana');
  if (await host.page.locator('#rematch').isEnabled()) problems.push(`${label}: a rematch without everyone`);
  await Promise.all([host.photograph('o5-other-in-lobby'), guest.photograph('m16-lobby-after')]);
  await host.page.locator('#to-lobby').click();
  await host.page.locator('#start:enabled').waitFor({ timeout: 5000 });
  if (await host.page.evaluate(() => document.activeElement.id) !== 'copy') problems.push(`${label}: focus is lost on the way to the lobby`);
  await host.page.locator('#start').click();
  for (const { page } of [host, guest]) await page.waitForFunction(isNew, null, { timeout: 5000 });
  [first, second] = await inOrder();
  await playToTheEnd();

  // Now both agree on a rematch.
  await guest.page.locator('#rematch').click();
  await says(host, 'Dana would like a rematch');
  await says(guest, 'Waiting for');
  if (await guest.page.locator('#rematch').isEnabled()) problems.push(`${label}: a rematch can be asked for twice`);
  await Promise.all([host.photograph('o5a-asked'), guest.photograph('o5b-waiting')]);
  // A random board changes with an online rematch too, only for the one who wants it.
  const hostBoard = await host.page.evaluate(() => document.documentElement.dataset.board);
  const guestBoard = await guest.page.evaluate(() => {
    window.wallgo.settings.change({ board: 'random' });
    return document.documentElement.dataset.board;
  });
  await host.page.locator('#rematch').click();
  await guest.page.waitForFunction((before) => document.documentElement.dataset.board !== before, guestBoard, { timeout: 5000 }).catch(() => problems.push(`${label}: an online rematch keeps a random board`));
  if (await host.page.evaluate(() => document.documentElement.dataset.board) !== hostBoard) problems.push(`${label}: the guest's board changed the host's`);
  for (const each of [host, guest]) {
    await each.page.waitForFunction(isNew, null, { timeout: 5000 });
    await each.expect('after the online rematch', { phase: 'placing', current: 0 });
  }

  await inOrder();

  // Someone who leaves is replaced by a bot.
  await guest.page.locator('.pause').click();
  await guest.page.locator('#leave').click();
  await guest.page.locator('#menu-online').waitFor({ timeout: 5000 });
  await host.page.waitForFunction(() => window.wallgo.screen.table.seats.some(({ kind }) => kind === 'medium'), null, { timeout: 5000 });
  await host.photograph('o6-player-left', async () => {
    const [lang, hint] = await host.page.evaluate(() => [document.documentElement.lang, document.querySelector('.hint').textContent]);
    if (hint.includes('left') !== (lang === 'en')) problems.push(`${label}-${lang}: the note that someone left says "${hint}"`);
  });
  const yourTurn = () => host.page.waitForFunction(() => window.wallgo.screen.game.state.current === window.wallgo.session.seat, null, { timeout: 10_000 });
  await yourTurn();
  // The host places stones until it is the bot's turn, which is after one or two of them.
  const seat = await host.page.evaluate(() => window.wallgo.session.seat);
  const position = () => host.page.evaluate(() => window.wallgo.screen.game.state);
  const botStones = ({ stones }) => stones.filter(({ owner }) => owner !== seat).length;
  const built = botStones(await position());
  for (const col of [2, 5]) {
    if ((await position()).current !== seat) break;
    const { placed, stones } = await position();
    const row = [5, 6].find((row) => !stones.some(({ cell }) => cell === row * 11 + col));
    await press(host.page, host.hasTouch, row, col);
    await host.page.waitForFunction((placed) => window.wallgo.screen.game.state.placed > placed, placed, { timeout: 5000 }).catch(() => problems.push(`${label}: no stone placed against the bot`));
  }
  for (let i = 0; i < 100 && botStones(await position()) === built; i++) await host.page.waitForTimeout(100);
  if (botStones(await position()) === built) problems.push(`${label}: the bot that took over does not play`);
  await Promise.all([host.context.close(), guest.context.close()]);
}

/** From the menu to a rematch without ever touching the mouse, listening to what is announced. */
async function keyboardOnly(locale) {
  const { context, page, label, photograph, playUntil } = await open(1440, locale, undefined, [locale.slice(0, 2)]);
  const key = (...keys) => keys.reduce((done, k) => done.then(() => page.keyboard.press(k)), Promise.resolve());
  const focus = () => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.ariaLabel);
  await page.evaluate(() => {
    window.said = [];
    const region = document.querySelector('[role=status]');
    new MutationObserver(() => region.textContent && window.said.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
  });
  await key('Tab');
  const lang = await page.evaluate(() => document.documentElement.lang);
  if (lang !== locale.slice(0, 2)) problems.push(`${locale}: the browser's language was not used, but ${lang}`);
  if (await focus() !== 'menu-bots') problems.push(`${label}: Tab goes to ${await focus()} first`);
  await key('Enter');
  await key('Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'ArrowLeft'); // Back, undo, side, level: medium → easy
  const level = await page.evaluate(() => document.querySelector('input[name=level]:checked').value);
  if (level !== 'easy') problems.push(`${label}: arrow keys chose level ${level}`);
  await photograph('k1-setup-focus');
  await key('Tab', 'Tab', 'Tab', 'Tab', 'Enter');
  await page.waitForFunction(() => window.wallgo.screen);
  await key('Enter'); // ends the opening, and does nothing else
  if (await page.evaluate(() => window.wallgo.screen.opening || window.wallgo.screen.game.state.placed || !window.wallgo.screen.cells.focused)) problems.push(`${label}: a key does not just end the opening`);

  const state = () => page.evaluate(() => window.wallgo.screen.game.state);
  const goTo = async (cell) => {
    const at = await page.evaluate(() => [...document.querySelectorAll('.grid button')].indexOf(document.activeElement));
    if (at < 0) throw new Error(`${label}: focus left the board for ${await focus()}`);
    const [rows, cols] = [Math.floor(cell / 7) - Math.floor(at / 7), (cell % 7) - (at % 7)];
    for (let i = 0; i < Math.abs(rows); i++) await key(rows > 0 ? 'ArrowDown' : 'ArrowUp');
    for (let i = 0; i < Math.abs(cols); i++) await key(cols > 0 ? 'ArrowRight' : 'ArrowLeft');
  };
  /** The keys that save steps. Starts and ends with the stone of the plan in hand. */
  const tryKeys = async ({ from }) => {
    const cell = () => page.evaluate(() => [...document.querySelectorAll('.grid button')].indexOf(document.activeElement));
    const chosen = () => page.evaluate(() => window.wallgo.screen.selection.stone);
    const check = async (what, actual, expected) => (await actual()) === expected || problems.push(`${label}: ${what} gives ${await actual()}, not ${expected}`);
    const row = Math.floor(from / 7), col = from % 7;
    for (const [name, to] of [['Home', row * 7], ['PageUp', 0], ['End', 6], ['PageDown', 48]]) {
      await key(name);
      await check(name, cell, to);
    }
    const own = (await state()).stones.flatMap(({ owner }, id) => (owner === 0 ? [id] : []));
    for (const n of [2, 1, 1]) {
      await key(String(n));
      await check(`the number ${n}`, chosen, own[n - 1]);
      await check(`the focus after ${n}`, cell, (await state()).stones[own[n - 1]].cell);
    }
    // Buttons and clicks do not take the keyboard away from the board, and arrows find the way back.
    await page.locator('.cancel').click();
    await check('Cancel with the mouse', chosen, null);
    await key('Home', 'ArrowRight');
    await check('an arrow key after a click', async () => (await cell()) % 7, 1);
    await page.locator('.pause').focus();
    await key('ArrowUp');
    await check('an arrow key on a button', async () => (await cell()) >= 0, true);
    await goTo(row * 7 + col);
    await key('Enter');
    await check('Enter on a stone', async () => (await chosen()) !== null, true);
  };
  let tried = false;
  const ARROWS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
  for (let turn = 0; turn < 7; turn++) {
    await page.waitForFunction(() => { const { state } = window.wallgo.screen.game; return state.current === 0 || state.phase === 'ended'; }, null, { timeout: 20_000 });
    const now = await state();
    if (now.phase === 'ended') break;
    if (now.phase === 'placing') {
      await goTo([24, 17, 31, 16, 30].find((cell) => !now.stones.some((stone) => stone.cell === cell)));
      if (turn === 0) await photograph('k2-placing-focus');
      await key('Enter');
    } else {
      const plan = findMove(now);
      await goTo(plan.from);
      await key('Enter');
      if (turn === 2) await photograph('k3-move-focus');
      if (turn === 4) {
        await tryKeys(plan);
        tried = true;
      }
      if (turn === 3) await key('Escape', 'Enter'); // let go and take it again
      await goTo(plan.to);
      await key('Enter', ARROWS[plan.side]);
      if (turn === 2) await photograph('k4-wall-focus');
      await key('Enter');
    }
    const after = await state();
    if (after.current === 0 && after.turn === now.turn && after.phase === now.phase) throw new Error(`${label}: turn ${turn} was not played with the keyboard`);
  }
  if (!tried) problems.push(`${label}: the shortcuts were not tried`);
  await page.waitForFunction(() => window.wallgo.screen.game.state.current === 0);
  await key('Escape');
  if (!await page.locator('dialog #resume').isVisible()) problems.push(`${label}: Escape does not pause`);
  await key('Escape');
  await key('Control+z', 'Control+y');
  await playUntil('end');
  await page.locator('.result').waitFor({ timeout: 15_000 });
  await key('Tab', 'Tab', 'Enter');
  await page.waitForFunction(() => window.wallgo.screen.game.state.phase === 'placing', null, { timeout: 3000 }).catch(() => problems.push(`${label}: no rematch by keyboard`));
  await writeFile(join(out, `said-${lang}.txt`), (await page.evaluate(() => window.said)).slice(0, 60).join('\n'));
  await context.close();
}

const everywhere = (scene) => chosenSizes.map((size) => () => scene(size));
const parts = {
  keys: ['en-US', 'ko-KR'].map((locale) => () => keyboardOnly(locale)),
  menus: everywhere(menus),
  bots: [...everywhere(withBots), ...everywhere(trapped)],
  games: [...everywhere(twoPlayers), ...everywhere(largeGrids)],
  online: everywhere(online),
};
/** More pages than this at once only slow each other down. */
const AT_ONCE = Number(process.env.AT_ONCE ?? 4);
const SHEETS = {
  online: ['m10-online', 'm11-online-problem', 'm12-lobby', 'm13-lobby-full', 'm14-lobby-guest', 'o1-their-turn', 'o2-offline', 'o3-away', 'm15-game-menu', 'o4-result', 'o5-other-in-lobby', 'm16-lobby-after', 'o5a-asked', 'o5b-waiting', 'o6-player-left'],
  games: ['1-placing', '2-move', '3-wall', '4-captured', '5-result', '5b-blocked', 'g0-11-start', 'g0-13-start', 'g1-11-move', 'g1-13-move', 'g2-11-captured', 'g2-13-captured'],
  bots: ['7-break', '8-result-4', 't1-trapped', 't2-skipped'],
  menus: ['m1-menu', 'm2-setup', 'm2b-local', 'm2c-local-game', 'm2d-opening-you', 'm2e-opening-all', 'm3a-profile', 'm3b-menu-black', 'm3-about', 'm4-rules', 'm4a-rules-turn', 'm4b-controls', 'm4c-controls-keys', 'm5-settings', 'm6-settings-dark', 'm7-menu-dark', 'm7b-controls-dark', 'm8-pause-dark', 'm9-game-dark'],
};

try {
  const chosen = only.length ? only : Object.keys(parts);
  const inTurns = (waiting) => Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) await next().catch((error) => problems.push(error.message));
  }));
  await inTurns(chosen.flatMap((part) => parts[part]));
  const played = performance.now();

  // One sheet per scene, so all versions can be compared at a glance.
  await inTurns(chosen.flatMap((part) => SHEETS[part] ?? []).map((scene) => async () => {
    const sheet = await browser.newPage({ viewport: { width: 1900, height: 1400 } });
    const row = async (size, height) => !chosenSizes.includes(String(size)) ? '' :
      (await Promise.all(LANGUAGES.map(async (language) => {
        const data = await readFile(join(out, `${scene}-${size}-${language}.png`), 'base64');
        return `<img style="height:${height}px" src="data:image/png;base64,${data}">`;
      }))).join('');
    await sheet.setContent(`<body style="margin:8px;background:#888;display:flex;flex-wrap:wrap;gap:8px">
      ${await row(360, 860)}${await row(768, 860).then((r) => r.split('<img').slice(0, 2).join('<img'))}
      ${await row(1440, 385)}${await row('short', 800)}${await row('side', 290)}</body>`);
    await sheet.screenshot({ path: join(out, `sheet-${scene}.png`), fullPage: true });
    await sheet.close();
  }));
  console.log(`Played in ${((played - began) / 1000).toFixed()} s, sheets in ${((performance.now() - played) / 1000).toFixed()} s.`);
} catch (error) {
  problems.push(error.message);
} finally {
  await browser.close();
  await server.close();
}
console.log(problems.length ? [...new Set(problems)].join('\n') : 'No problems found.');
// Empty rooms would keep the process waiting for their owners.
process.exit(problems.length ? 1 : 0);
