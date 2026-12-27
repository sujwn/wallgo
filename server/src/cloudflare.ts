import { DurableObject } from 'cloudflare:workers';
import { SOCKET_PATH } from '../../shared/src/index.ts';
import { openLine } from './line.ts';
import { Rooms } from './rooms.ts';
import type { SavedRoom } from './rooms.ts';

// The online rooms on Cloudflare, set up in wrangler.jsonc. Cloudflare serves the page by itself.

interface Env {
  readonly ROOMS: DurableObjectNamespace<OnlineRooms>;
}

/**
 * All rooms, in the memory of a single object that exists once in the world.
 * Its storage brings them back after a new version or a restart by Cloudflare.
 * It is never asleep while someone is connected, and one object awake all day
 * still fits into the free plan, which many small ones would not.
 */
export class OnlineRooms extends DurableObject<Env> {
  private readonly rooms: Rooms;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const { kv } = ctx.storage;
    this.rooms = new Rooms({
      store: {
        load: () => [...kv.list<SavedRoom>()].map(([, room]) => room),
        save: (room) => kv.put(room.id, room),
        remove: (id) => void kv.delete(id),
      },
    });
  }

  override fetch(): Response {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    ours.accept();
    const line = openLine(this.rooms, {
      send: (text) => ours.readyState === WebSocket.OPEN && ours.send(text),
      end: () => ours.close(1008),
    });
    ours.addEventListener('message', ({ data }) => line.receive(String(data)));
    ours.addEventListener('close', () => {
      line.close();
      ours.close();
    });
    ours.addEventListener('error', () => line.close());
    return new Response(null, { status: 101, webSocket: theirs });
  }
}

export default {
  fetch(request, { ROOMS }) {
    if (new URL(request.url).pathname !== SOCKET_PATH) return new Response('Not found', { status: 404 });
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return ROOMS.get(ROOMS.idFromName('all')).fetch(request);
  },
} satisfies ExportedHandler<Env>;
