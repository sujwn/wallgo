import { readdir, readFile } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
/** Fonts and pictures are compressed already. */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.txt', '.webmanifest']);

/**
 * Serves the built game. All files are read once at the start, so a request can
 * only ever get one of them, whatever its address says.
 */
export async function servePages(folder: string): Promise<RequestListener> {
  const files = new Map<string, { body: Buffer; zipped: Buffer | null; headers: Record<string, string> }>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = `/${relative(folder, file).split(sep).join('/')}`;
    const body = await readFile(file);
    const extension = extname(file);
    files.set(path === '/index.html' ? '/' : path, {
      body,
      zipped: COMPRESSIBLE.has(extension) ? gzipSync(body) : null,
      headers: {
        'content-type': TYPES[extension] ?? 'application/octet-stream',
        // Built files have a fingerprint in their name, so they never change.
        'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'x-content-type-options': 'nosniff',
        vary: 'accept-encoding',
      },
    });
  }

  return (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return void response.writeHead(405).end();
    const path = (request.url ?? '/').split('?')[0]!;
    if (path === '/health') return void response.writeHead(200).end('ok');
    const file = files.get(path);
    if (!file) return void response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    const zipped = /\bgzip\b/.test(String(request.headers['accept-encoding'])) ? file.zipped : null;
    response.writeHead(200, zipped ? { ...file.headers, 'content-encoding': 'gzip' } : file.headers).end(zipped ?? file.body);
  };
}
