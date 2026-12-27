import { createServer } from 'node:http';
import { join } from 'node:path';
import { servePages } from './pages.ts';
import { serveRooms } from './sockets.ts';

// The whole game from one address: the built page, and the rooms behind it.
const folder = join(import.meta.dirname, '../../client/dist');
const port = Number(process.env['PORT'] ?? 8080);

const pages = await servePages(folder).catch(() => {
  console.error(`There is no built game in ${folder}. Run "npm run build" first.`);
  process.exit(1);
});
const http = createServer(pages);
serveRooms(http);
http.listen(port, () => console.log(`The WallGo is running at http://localhost:${port}`));

// Hosting services ask politely before they pull the plug.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0));
