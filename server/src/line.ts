import { readClientMessage } from '../../shared/src/index.ts';
import type { ServerMessage } from '../../shared/src/index.ts';
import type { Rooms } from './rooms.ts';

const HEARTBEAT = 15_000;
/** Far more than any message a player's page sends. */
export const LONGEST_MESSAGE = 1024;
/** People play a few actions a second at most. */
const MOST_PER_SECOND = 40;

/** What a line needs from a WebSocket, whichever server it belongs to. */
interface Socket {
  readonly send: (text: string) => void;
  /** Cuts the connection. */
  readonly end: () => void;
}

export interface Line {
  readonly receive: (text: string) => void;
  /** To be called when the connection has ended. */
  readonly close: () => void;
}

/**
 * Connects a socket to the rooms, and cuts it when the other end is dead or
 * hostile. The signs of life are ordinary messages, as not every server can
 * send the ones built into WebSockets.
 */
export function openLine(rooms: Rooms, { send, end }: Socket, mostPerSecond = MOST_PER_SECOND): Line {
  const say = (message: ServerMessage) => open && send(JSON.stringify(message));
  const connection = rooms.connect(say);
  let open = true;
  let alive = true;
  let second = 0;
  let recent = 0;

  const close = () => {
    if (!open) return;
    open = false;
    clearInterval(heartbeat);
    connection.close();
  };
  const cut = () => {
    close();
    end();
  };
  const heartbeat = setInterval(() => {
    if (!alive) return cut();
    alive = false;
    say({ type: 'ping' });
  }, HEARTBEAT);

  const receive = (text: string) => {
    if (!open) return;
    alive = true;
    const now = performance.now();
    if (now - second >= 1000) [second, recent] = [now, 0];
    if (++recent > mostPerSecond || text.length > LONGEST_MESSAGE) return cut();
    const message = readClientMessage(text);
    if (message) connection.receive(message);
  };
  return { receive, close };
}
