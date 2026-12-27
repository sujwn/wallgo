import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createTestHarness } from 'wrangler';
import { WebSocket as RawSocket } from 'ws';
import { SOCKET_PATH } from '../../shared/src/index.ts';
import { OnlineSession } from '../../client/src/online/session.ts';
import { Player, table, until } from './players.ts';

// Runs wrangler.jsonc and the Worker in Cloudflare's own runtime on this computer, with a page that stands in for the built game.
const root = join(import.meta.dirname, '../..');
let folder: string;
let harness: ReturnType<typeof createTestHarness>;
let page: string;
let url: string;
let players: Player[] = [];

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wallgo-cloudflare-'));
  await mkdir(join(folder, 'assets'));
  await writeFile(join(folder, 'index.html'), '<!doctype html><p>hello</p>');
  await writeFile(join(folder, 'assets/app-1a2b.js'), 'let answer = 42;');
  await cp(join(root, 'client/public/_headers'), join(folder, '_headers'));
  const config = JSON.parse((await readFile(join(root, 'wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
  expect(config.assets.directory).toBe('client/dist');
  harness = createTestHarness({ root, workers: [{ config: { ...config, assets: { ...config.assets, directory: folder } } }] });
  const address = (await harness.listen()).url;
  page = address.origin;
  url = `ws://${address.host}${SOCKET_PATH}`;
}, 60_000);
afterAll(async () => {
  await harness?.close();
  await rm(folder, { recursive: true });
}, 30_000);
beforeEach(() => void (players = []));
afterEach(() => players.forEach(({ session }) => session.leave()));

describe('the page', () => {
  test('is served, also from a link to a room, and checked for updates on every visit', async () => {
    const response = await fetch(`${page}/?room=ABC123`);
    expect(await response.text()).toContain('hello');
    expect(response.headers.get('cache-control')).toContain('must-revalidate');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  test('comes with files that are kept for good', async () => {
    const response = await fetch(`${page}/assets/app-1a2b.js`);
    expect(await response.text()).toBe('let answer = 42;');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  test('is all there is: other addresses lead nowhere', async () => {
    expect((await fetch(`${page}/missing.js`)).status).toBe(404);
    expect((await fetch(page + SOCKET_PATH)).status).toBe(426);
  });
});

describe('online rooms', () => {
  test('two people play, and one who drops out comes back', async () => {
    const [host, guest] = await table(url, 2, players) as [Player, Player];
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => guest.state.placed === 1, 'the first stone');
    (guest.session as unknown as { socket: WebSocket }).socket.close();
    await until(() => host.session.view!.seats[1] === 'away', 'the host to see it');
    await until(() => guest.session.connected && host.session.view!.seats[1] === 'person', 'the return');
    guest.session.game!.dispatch({ type: 'place', cell: 2 });
    await until(() => host.state.placed === 2, 'the second stone');
    expect(guest.state).toEqual(host.state);
  }, 20_000);

  test('a game goes on after a new version is deployed', async () => {
    const [host, guest] = await table(url, 2, players) as [Player, Player];
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => guest.state.placed === 1, 'the first stone');
    await harness.update((options) => ({ ...options, workers: options.workers.map((worker) => ({ ...worker, vars: { VERSION: '2' } })) }));
    await until(() => players.every(({ session }) => !session.connected), 'the restart to be noticed');
    await until(() => players.every(({ session }) => session.connected), 'the return');
    await until(() => host.session.view!.seats.every((seat) => seat === 'person'), 'both at the table');
    expect(guest.session.game!.dispatch({ type: 'place', cell: 2 })).toBe(true);
    await until(() => host.state.placed === 2, 'the second stone');
    expect(players.map(({ problem }) => problem)).toEqual([null, null]);
  }, 20_000);

  test('a bot takes over from someone who leaves', async () => {
    const [host, second, third] = await table(url, 3, players) as [Player, Player, Player];
    third.session.leave();
    await until(() => host.session.view!.seats[2] === 'bot', 'the bot');
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => second.state.placed === 1, 'the first stone');
    second.session.game!.dispatch({ type: 'place', cell: 1 });
    await until(() => host.state.placed === 4, 'the bot to place both its stones');
  }, 20_000);

  test('a room that does not exist cannot be joined', async () => {
    const lost = new Player((events, memory) => OnlineSession.join(url, memory, events, 'ZZZZZZ', 'Ben'));
    players.push(lost);
    await until(() => lost.problem, 'the answer');
    expect(lost.problem).toBe('notFound');
  });

  test('floods and oversized messages end the connection, and the others play on', async () => {
    const [host, guest] = await table(url, 2, players) as [Player, Player];
    for (const texts of [Array(100).fill('{"type":"ping"}'), ['x'.repeat(5000)]]) {
      const socket = new RawSocket(url);
      socket.on('error', () => {});
      await new Promise((done) => socket.once('open', done));
      const closed = new Promise((done) => socket.once('close', done));
      for (const text of texts) socket.send(text);
      await closed;
    }
    host.session.game!.dispatch({ type: 'place', cell: 0 });
    await until(() => guest.state.placed === 1, 'the first stone');
  }, 20_000);
});
