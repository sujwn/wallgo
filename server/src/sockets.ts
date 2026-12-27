import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { SOCKET_PATH } from '../../shared/src/index.ts';
import { LONGEST_MESSAGE, openLine } from './line.ts';
import { Rooms } from './rooms.ts';

/** The part of an HTTP server this needs, so that Vite's own server fits as well. */
interface Upgradable {
  on(event: 'upgrade', listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

/** Lets players connect to rooms through an HTTP server. Other WebSocket paths are left alone. */
export function serveRooms(http: Upgradable, mostPerSecond?: number): Rooms {
  const rooms = new Rooms();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: LONGEST_MESSAGE });
  http.on('upgrade', (request, socket, head) => {
    if (new URL(request.url ?? '/', 'http://localhost').pathname !== SOCKET_PATH) return;
    sockets.handleUpgrade(request, socket, head, (ws) => connect(ws, rooms, mostPerSecond));
  });
  http.on('close', () => sockets.close());
  return rooms;
}

function connect(socket: WebSocket, rooms: Rooms, mostPerSecond?: number): void {
  const line = openLine(rooms, {
    send: (text) => socket.readyState === socket.OPEN && socket.send(text),
    end: () => socket.terminate(),
  }, mostPerSecond);
  socket.on('message', (data) => line.receive(String(data)));
  // Broken or oversized frames. The close that follows does the rest.
  socket.on('error', () => {});
  socket.on('close', line.close);
}
