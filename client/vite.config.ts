import { realpathSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { serveRooms } from '../server/src/sockets.ts';

// One agreed spelling of the drive letter on Windows; see scripts/vitest.mjs.
const root = realpathSync.native(import.meta.dirname);

/** Runs the online rooms inside Vite, so that development needs only one command. */
const rooms = {
  name: 'wallgo-rooms',
  configureServer: ({ httpServer }: { httpServer: unknown }) => void serveRooms(httpServer as Server),
  configurePreviewServer: ({ httpServer }: { httpServer: unknown }) => void serveRooms(httpServer as Server),
};

export default defineConfig({
  root,
  plugins: [rooms],
  server: { fs: { allow: [join(root, '..')] } },
  // Three.js alone is about 500 kB before compression, and it is needed at once.
  build: { chunkSizeWarningLimit: 800, emptyOutDir: true },
});
