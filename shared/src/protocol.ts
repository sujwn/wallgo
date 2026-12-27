import { GRID_SIZES } from './board.ts';
import type { GridSize } from './board.ts';
import { cleanName } from './names.ts';
import { PLAYER_COUNTS } from './setup.ts';
import type { Action, GameState, PlayerCount, PlayerId } from './types.ts';

/** Where the server listens for players, on the same address as the page. */
export const SOCKET_PATH = '/ws';
/** How long a seat is kept for someone who lost the connection. */
export const RECONNECT_SECONDS = 60;
export const ROOM_ID_LENGTH = 6;

/** Room IDs are shared by hand, so small letters, spaces and dashes do not matter. */
export const normaliseRoomId = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isRoomId = (text: string): boolean => /^[A-Z0-9]{6}$/.test(text);

/** open: nobody yet. away: the player lost the connection and may still return. */
export type SeatStatus = 'open' | 'person' | 'away' | 'bot';

/** Where someone is: in the lobby, at the game or its result, or at the result and asking for a rematch. */
export type Whereabouts = 'lobby' | 'table' | 'rematch';

export type ClientMessage =
  /** An empty name gets a guest name. */
  | { readonly type: 'create'; readonly players: PlayerCount; readonly size: GridSize; readonly name: string }
  | { readonly type: 'join'; readonly room: string; readonly name: string }
  | { readonly type: 'rejoin'; readonly room: string; readonly token: string }
  /** From the host, when everyone is in the lobby. */
  | { readonly type: 'start' }
  /** After a game: I want another one. It starts when everyone has said so. */
  | { readonly type: 'rematch' }
  /** After a game: I am going back to the lobby. */
  | { readonly type: 'lobby' }
  /** `seq` is the position the player was looking at; see the game message. */
  | { readonly type: 'act'; readonly seq: number; readonly action: Action }
  | { readonly type: 'leave' }
  /** Both sides ask for a sign of life, and answer with a pong. */
  | { readonly type: 'ping' }
  | { readonly type: 'pong' };

export interface RoomMessage {
  readonly type: 'room';
  readonly size: GridSize;
  readonly seats: readonly SeatStatus[];
  /** Display names, or null where no person sits. */
  readonly names: readonly (string | null)[];
  /** Null where no person sits. */
  readonly at: readonly (Whereabouts | null)[];
  readonly host: PlayerId;
}

export interface GameMessage {
  readonly type: 'game';
  /** Goes up with every rematch. */
  readonly game: number;
  /** Goes up with every action in a room, so both sides know which position they mean. */
  readonly seq: number;
  /** What led here, or null when the whole position is sent afresh. */
  readonly action: Action | null;
  readonly state: GameState;
  readonly skipped: readonly PlayerId[];
  readonly timedOut: boolean;
  /** Milliseconds left in this turn. */
  readonly remaining: number;
}

export type OnlineError =
  | 'notFound' | 'full' | 'started'
  /** Away for too long. */
  | 'expired'
  /** Closed after a long silence. */
  | 'closed'
  /** Too many rooms. */
  | 'busy'
  /** The same seat was taken from another tab. */
  | 'replaced';

export type ServerMessage =
  /** You have a seat. The token gets you back into it. */
  | { readonly type: 'joined'; readonly room: string; readonly token: string; readonly seat: PlayerId }
  | RoomMessage
  /** The turn order was drawn: your new seat, and everyone else's. The game follows. */
  | { readonly type: 'order'; readonly seat: PlayerId; readonly room: RoomMessage }
  | GameMessage
  | { readonly type: 'error'; readonly code: OnlineError }
  | { readonly type: 'ping' }
  | { readonly type: 'pong' };

type Fields = Readonly<Record<string, unknown>>;

/** Reads a message from the network, where anyone can send anything. Returns null unless it is well formed. */
export function readClientMessage(text: string): ClientMessage | null {
  let data: Fields;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { type, players, size, room, token, seq } = data;
  const name = typeof data['name'] === 'string' ? cleanName(data['name']) : '';
  switch (type) {
    case 'create':
      return PLAYER_COUNTS.includes(players as PlayerCount) && GRID_SIZES.includes(size as GridSize)
        ? { type, players: players as PlayerCount, size: size as GridSize, name } : null;
    case 'join':
      return typeof room === 'string' ? { type, room, name } : null;
    case 'rejoin':
      return typeof room === 'string' && typeof token === 'string' ? { type, room, token } : null;
    case 'act': {
      const action = readAction(data['action']);
      return Number.isInteger(seq) && action ? { type, seq: seq as number, action } : null;
    }
    case 'start':
    case 'rematch':
    case 'lobby':
    case 'leave':
    case 'ping':
    case 'pong':
      return { type };
    default:
      return null;
  }
}

/** Checks only the form. Whether the action is legal is up to the rules. */
function readAction(value: unknown): Action | null {
  if (typeof value !== 'object' || value === null) return null;
  const { type, cell, edge, stone, to } = value as Fields;
  const whole = (n: unknown): n is number => Number.isInteger(n);
  switch (type) {
    case 'place': return whole(cell) ? { type, cell } : null;
    case 'break': return whole(edge) ? { type, edge } : null;
    case 'move': return whole(stone) && whole(to) ? { type, stone, to } : null;
    case 'cancelMove':
    case 'pass':
      return { type };
    case 'wall': return whole(edge) ? { type, edge } : null;
    default: return null;
  }
}
