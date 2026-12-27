// VS Code on Windows can start a shell in "d:\project" while Node resolves
// modules to "D:\project". Vitest then loads itself twice and every suite fails
// with "Cannot read properties of undefined (reading 'config')". Entering the
// folder by its real spelling before Vitest loads avoids that.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = realpathSync.native(join(import.meta.dirname, '..'));
process.chdir(root);
await import(pathToFileURL(join(root, 'node_modules/vitest/vitest.mjs')).href);
