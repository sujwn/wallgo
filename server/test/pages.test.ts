import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { servePages } from '../src/pages.ts';

let folder: string;
let http: Server;
let url: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wallgo-'));
  await mkdir(join(folder, 'site/assets'), { recursive: true });
  await writeFile(join(folder, 'secret.txt'), 'secret');
  await writeFile(join(folder, 'site/index.html'), '<!doctype html><p>hello</p>');
  await writeFile(join(folder, 'site/assets/app-1a2b.js'), 'let answer = 42;');
  for (const name of ['icon.png', 'favicon.ico', 'site.webmanifest', 'logo.svg']) await writeFile(join(folder, 'site', name), name);
  http = createServer(await servePages(join(folder, 'site')));
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(async () => {
  http.closeAllConnections();
  await new Promise((done) => http.close(done));
  await rm(folder, { recursive: true });
});

test('serves the page, checked for updates on every visit', async () => {
  const response = await fetch(`${url}/?from=chat`);
  expect(await response.text()).toContain('hello');
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-cache');
});

test('serves built files compressed, to be kept for good', async () => {
  const response = await fetch(`${url}/assets/app-1a2b.js`);
  expect(await response.text()).toBe('let answer = 42;');
  expect(response.headers.get('content-encoding')).toBe('gzip');
  expect(response.headers.get('cache-control')).toContain('immutable');
  const plain = await fetch(`${url}/assets/app-1a2b.js`, { headers: { 'accept-encoding': 'identity' } });
  expect(plain.headers.get('content-encoding')).toBeNull();
  expect(await plain.text()).toBe('let answer = 42;');
});

test.each([
  ['icon.png', 'image/png'], ['favicon.ico', 'image/x-icon'], ['site.webmanifest', 'application/manifest+json'], ['logo.svg', 'image/svg+xml'],
])('tells the browser what %s is', async (name, type) => {
  expect((await fetch(`${url}/${name}`)).headers.get('content-type')).toBe(type);
});

test('answers health checks', async () => {
  expect((await fetch(`${url}/health`)).status).toBe(200);
});

test.each(['/missing.js', '/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/%', '//'])('gives nothing away at %s', async (path) => {
  const response = await fetch(url + path);
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain('secret');
});

test('only reading is allowed', async () => {
  expect((await fetch(url, { method: 'POST' })).status).toBe(405);
});
