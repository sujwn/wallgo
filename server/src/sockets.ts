import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { readClientMessage, SOCKET_PATH } from '../../shared/src/index.ts';
import { Rooms } from './rooms.ts';

const HEARTBEAT = 15_000;
/** Far more than any message a player's page sends. */
const LONGEST_MESSAGE = 1024;
/** People play a few actions a second at most. */
const MOST_PER_SECOND = 40;

/** The part of an HTTP server this needs, so that Vite's own server fits as well. */
interface Upgradable {
  on(event: 'upgrade', listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

/** Lets players connect to rooms through an HTTP server. Other WebSocket paths are left alone. */
export function serveRooms(http: Upgradable, mostPerSecond = MOST_PER_SECOND): Rooms {
  const rooms = new Rooms();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: LONGEST_MESSAGE });
  http.on('upgrade', (request, socket, head) => {
    if (new URL(request.url ?? '/', 'http://localhost').pathname !== SOCKET_PATH) return;
    sockets.handleUpgrade(request, socket, head, (ws) => connect(ws, rooms, mostPerSecond));
  });
  http.on('close', () => sockets.close());
  return rooms;
}

function connect(socket: WebSocket, rooms: Rooms, mostPerSecond: number): void {
  const connection = rooms.connect((message) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  });

  let alive = true;
  let recent = 0;
  socket.on('pong', () => (alive = true));
  const heartbeat = setInterval(() => {
    if (!alive) return socket.terminate();
    alive = false;
    socket.ping();
  }, HEARTBEAT);
  const calm = setInterval(() => (recent = 0), 1000);

  socket.on('message', (data) => {
    if (++recent > mostPerSecond) return socket.terminate();
    const message = readClientMessage(String(data));
    if (message) connection.receive(message);
  });
  // Broken or oversized frames. The close that follows does the rest.
  socket.on('error', () => {});
  socket.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(calm);
    connection.close();
  });
}
