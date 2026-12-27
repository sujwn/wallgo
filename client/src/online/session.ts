import type { ClientMessage, OnlineError, GridSize, PlayerCount, PlayerId, RoomMessage, ServerMessage } from '../../../shared/src/index.ts';
import { OnlineGame } from './onlineGame.ts';

/** Why an online session ended or could not begin. */
export type Problem = OnlineError | 'unreachable';

export interface SessionEvents {
  /** Someone came or went. */
  readonly onRoom: () => void;
  /** A game began: the first one, a rematch, or the one you returned to. */
  readonly onGame: (game: OnlineGame) => void;
  /** The connection was lost or came back. */
  readonly onConnection: () => void;
  /** The session is over. */
  readonly onProblem: (problem: Problem) => void;
}

/** Where the way back into a room is kept, so that reloading the page does not lose the seat. */
export type Memory = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface Ticket {
  readonly room: string;
  readonly token: string;
}

export const ROOM_KEY = 'wallgo.room';

function readTicket(memory: Memory): Ticket | null {
  try {
    const { room, token } = JSON.parse(memory.getItem(ROOM_KEY) ?? 'null') as Ticket;
    return { room, token };
  } catch {
    return null;
  }
}

const RETRY_AFTER = [300, 1000, 2000, 4000];
/** Longer than a seat is kept. After that there is nothing to return to. */
const GIVE_UP_AFTER = 70_000;
/** For the first contact, where someone is waiting for a page to open. */
const FIRST_TRY = 8000;
const PING_EVERY = 10_000;

/** Your seat in an online room, and the line to it. It reconnects by itself. */
export class OnlineSession {
  room = '';
  seat: PlayerId = 0;
  view: RoomMessage | null = null;
  game: OnlineGame | null = null;
  connected = false;

  private readonly url: string;
  private readonly memory: Memory;
  private readonly events: SessionEvents;
  private socket: WebSocket | null = null;
  private first: ClientMessage;
  private ticket: Ticket | null = null;
  private gameNumber = 0;
  private closed = false;
  private tries = 0;
  private lostAt = performance.now();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private pinging: ReturnType<typeof setInterval> | undefined;
  private answered = true;

  private constructor(url: string, memory: Memory, events: SessionEvents, first: ClientMessage) {
    this.url = url;
    this.memory = memory;
    this.events = events;
    this.first = first;
    this.connect();
  }

  static create(url: string, memory: Memory, events: SessionEvents, players: PlayerCount, size: GridSize, name: string): OnlineSession {
    return new OnlineSession(url, memory, events, { type: 'create', players, size, name });
  }

  static join(url: string, memory: Memory, events: SessionEvents, room: string, name: string): OnlineSession {
    return new OnlineSession(url, memory, events, { type: 'join', room, name });
  }

  /** Goes back to the room this tab was in before a reload, if any. */
  static resume(url: string, memory: Memory, events: SessionEvents): OnlineSession | null {
    const ticket = readTicket(memory);
    return ticket && new OnlineSession(url, memory, events, { type: 'rejoin', ...ticket });
  }

  /** The room that `resume` would lead to. */
  static remembered(memory: Memory): string | null {
    return readTicket(memory)?.room ?? null;
  }

  get isHost(): boolean {
    return this.view?.host === this.seat;
  }

  /** True once the server has given you a seat. */
  get seated(): boolean {
    return this.ticket !== null;
  }

  start(): void {
    this.send({ type: 'start' });
  }

  /** After a game: asks for another one, which starts when everyone has. */
  rematch(): void {
    this.send({ type: 'rematch' });
  }

  /** After a game: goes back to the lobby. Returns false while there is no connection. */
  toLobby(): boolean {
    if (!this.send({ type: 'lobby' })) return false;
    this.game = null;
    return true;
  }

  /** Gives up the seat. */
  leave(): void {
    this.send({ type: 'leave' });
    this.end();
  }

  /** Tries again right away, for example when the page comes back to the front. */
  hurry(): void {
    if (this.closed || this.socket) return;
    clearTimeout(this.retry);
    this.connect();
  }

  private readonly send = (message: ClientMessage): boolean => {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  };

  private connect(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      const message: ClientMessage = this.ticket ? { type: 'rejoin', ...this.ticket } : this.first;
      socket.send(JSON.stringify(message));
      this.keepAlive(socket);
    });
    socket.addEventListener('message', ({ data }) => {
      this.answered = true;
      if (this.socket !== socket) return;
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong' } satisfies ClientMessage));
      else this.receive(message);
    });
    // An error is always followed by a close.
    socket.addEventListener('close', () => this.lose(socket));
    setTimeout(() => {
      if (socket.readyState === WebSocket.CONNECTING) this.lose(socket);
    }, FIRST_TRY);
  }

  /** Notices a dead line that the browser still believes in, as happens when a phone changes networks. */
  private keepAlive(socket: WebSocket): void {
    clearInterval(this.pinging);
    this.answered = true;
    this.pinging = setInterval(() => {
      if (!this.answered) return this.lose(socket);
      this.answered = false;
      socket.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage));
    }, PING_EVERY);
  }

  private lose(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    socket.close();
    clearInterval(this.pinging);
    if (this.closed) return;
    if (this.connected) {
      this.connected = false;
      this.lostAt = performance.now();
      this.events.onConnection();
    }
    if (performance.now() - this.lostAt > (this.ticket ? GIVE_UP_AFTER : FIRST_TRY)) return this.fail('unreachable');
    this.retry = setTimeout(() => this.connect(), RETRY_AFTER[Math.min(this.tries++, RETRY_AFTER.length - 1)]);
  }

  private receive(message: Exclude<ServerMessage, { type: 'ping' }>): void {
    switch (message.type) {
      case 'joined': {
        const { room, token, seat } = message;
        this.room = room;
        this.seat = seat;
        this.ticket = { room, token };
        this.memory.setItem(ROOM_KEY, JSON.stringify(this.ticket));
        this.tries = 0;
        this.connected = true;
        return this.events.onConnection();
      }
      case 'room':
        this.view = message;
        return this.events.onRoom();
      case 'order':
        // Shown together with the game, which follows at once.
        this.seat = message.seat;
        this.view = message.room;
        return;
      case 'game':
        if (this.game && this.gameNumber === message.game) return this.game.receive(message);
        this.gameNumber = message.game;
        this.game = new OnlineGame(this.seat, message, this.send);
        return this.events.onGame(this.game);
      case 'error':
        return this.fail(message.code);
      case 'pong':
        return;
    }
  }

  private fail(problem: Problem): void {
    // Another tab has the seat now, and needs the way back more than this one.
    this.end();
    this.events.onProblem(problem);
  }

  private end(): void {
    this.closed = true;
    this.connected = false;
    clearTimeout(this.retry);
    clearInterval(this.pinging);
    this.memory.removeItem(ROOM_KEY);
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }
}
