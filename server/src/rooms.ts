import {
  applyAction, chooseTurn, createGame, endsTurn, guestName, normaliseRoomId, RECONNECT_SECONDS, ROOM_ID_LENGTH, timeoutActions, TURN_SECONDS,
} from '../../shared/src/index.ts';
import type {
  Action, ClientMessage, GameMessage, GameState, GridSize, OnlineError, PlayerCount, PlayerId, RoomMessage, SeatStatus, ServerMessage, Whereabouts,
} from '../../shared/src/index.ts';

const TURN = TURN_SECONDS * 1000;
const GRACE = RECONNECT_SECONDS * 1000;
/** A room where nobody has done anything for this long is closed. */
export const IDLE_MINUTES = 30;

/** A stand-in answers within milliseconds, so it never holds up the other rooms. */
const STAND_IN = 'medium';
const BOT_THINKS = 700;
const BOT_BETWEEN_ACTIONS = 350;

const CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** A whole number from 0 up to, but not including, `below`, that nobody can predict. */
const randomInt = (below: number): number => crypto.getRandomValues(new Uint32Array(1))[0]! % below;

type Send = (message: ServerMessage) => void;
type Timer = ReturnType<typeof setTimeout>;

/** The types of Node.js and Cloudflare only agree on clearing a timer that exists. */
const stop = (timer: Timer | undefined): void => {
  if (timer !== undefined) clearTimeout(timer);
};

interface Person {
  /** The secret way back into the seat. The name is only for show. */
  readonly token: string;
  readonly name: string;
  at: Whereabouts;
  /** Null while the player is away. */
  connection: Connection | null;
  /** Runs while the player is away, and gives up the seat at the end. */
  grace?: Timer;
}

type Seat = Person | 'bot' | null;

const isPerson = (seat: Seat): seat is Person => seat !== null && seat !== 'bot';

/** To be raised whenever a saved room or the state of a game changes its form, so that nobody trips over old ones. */
const FORM = 1;

/** All it takes to go on with a room after a restart. */
export interface SavedRoom {
  readonly form: number;
  readonly id: string;
  readonly size: GridSize;
  readonly seats: readonly (Pick<Person, 'token' | 'name' | 'at'> | 'bot' | null)[];
  readonly host: PlayerId;
  readonly state: GameState | null;
  readonly game: number;
  readonly seq: number;
}

/** Where rooms are written down to survive a restart. */
export interface Store {
  readonly load: () => readonly SavedRoom[];
  readonly save: (room: SavedRoom) => void;
  readonly remove: (id: string) => void;
}

interface Options {
  /** The most rooms at any one time. */
  readonly limit?: number;
  readonly randomInt?: (below: number) => number;
  /** Without one, a restart ends all rooms. */
  readonly store?: Store;
}

/** All rooms on this server. */
export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly limit: number;
  private readonly randomInt: (below: number) => number;

  private readonly store: Store | undefined;

  constructor({ limit = 5000, randomInt: random = randomInt, store }: Options = {}) {
    this.limit = limit;
    this.randomInt = random;
    this.store = store;
    this.try(({ load, remove }) => {
      for (const saved of load()) {
        if (saved.form === FORM) this.open(saved.id, saved.seats.length as PlayerCount, saved.size).restore(saved);
        else remove(saved.id);
      }
    });
  }

  /** A game matters more than its backup, so it goes on if there is a problem with the store. */
  private try(action: (store: Store) => void): void {
    try {
      if (this.store) action(this.store);
    } catch (error) {
      console.error('The store for the rooms does not work:', error);
    }
  }

  get count(): number {
    return this.rooms.size;
  }

  /** Someone connected. `send` reaches them. */
  connect(send: Send): Connection {
    return new Connection(this, send);
  }

  create(players: PlayerCount, size: GridSize): Room | null {
    if (this.rooms.size >= this.limit) return null;
    let id: string;
    do {
      id = Array.from({ length: ROOM_ID_LENGTH }, () => CHARACTERS.at(this.randomInt(CHARACTERS.length))).join('');
    } while (this.rooms.has(id));
    return this.open(id, players, size);
  }

  private open(id: string, players: PlayerCount, size: GridSize): Room {
    const room = new Room(id, players, size, {
      randomInt: this.randomInt,
      onChange: (saved) => this.try(({ save }) => save(saved)),
      onEmpty: () => {
        this.rooms.delete(id);
        this.try(({ remove }) => remove(id));
      },
    });
    this.rooms.set(id, room);
    return room;
  }

  find(id: string): Room | undefined {
    return this.rooms.get(normaliseRoomId(id));
  }
}

/** One player's line to the server, and the seat it leads to. */
export class Connection {
  readonly send: Send;
  room: Room | null = null;
  private readonly rooms: Rooms;

  constructor(rooms: Rooms, send: Send) {
    this.rooms = rooms;
    this.send = send;
  }

  receive(message: ClientMessage): void {
    switch (message.type) {
      case 'create': {
        this.room?.leave(this);
        const room = this.rooms.create(message.players, message.size);
        return room ? room.join(this, message.name) : this.fail('busy');
      }
      case 'join': {
        const room = this.rooms.find(message.room);
        if (!room) return this.fail('notFound');
        if (room === this.room) return;
        const problem = room.whyClosed();
        if (problem) return this.fail(problem);
        this.room?.leave(this);
        return room.join(this, message.name);
      }
      case 'rejoin':
        if (!this.rooms.find(message.room)?.rejoin(this, message.token)) this.fail('expired');
        return;
      case 'start':
        return this.room?.start(this);
      case 'rematch':
        return this.room?.askForRematch(this);
      case 'lobby':
        return this.room?.backToLobby(this);
      case 'act':
        return this.room?.act(this, message.seq, message.action);
      case 'leave':
        return this.room?.leave(this);
      case 'ping':
        return this.send({ type: 'pong' });
      case 'pong':
        return;
    }
  }

  /** The line is dead. The seat is kept for a while. */
  close(): void {
    this.room?.lose(this);
  }

  fail(code: OnlineError): void {
    this.send({ type: 'error', code });
  }
}

interface RoomOptions {
  readonly randomInt: (below: number) => number;
  /** Something happened that a restart must not undo. */
  readonly onChange: (saved: SavedRoom) => void;
  readonly onEmpty: () => void;
}

/**
 * A table: first a lobby, then one game after another. After a game, everyone
 * either asks for a rematch or goes back to the lobby. As soon as one of them is
 * there or gone, the room is open again, and the host starts the next game.
 */
class Room {
  private readonly id: string;
  /** In the order people came, and from the first game on in turn order. */
  private readonly seats: Seat[];
  private readonly size: GridSize;
  private readonly randomInt: RoomOptions['randomInt'];
  private readonly onChange: RoomOptions['onChange'];
  private readonly onEmpty: RoomOptions['onEmpty'];
  private host: PlayerId = 0;

  private state: GameState | null = null;
  private game = 0;
  private seq = 0;
  private deadline = 0;
  private turnTimer: Timer | undefined;
  private botTimer: Timer | undefined;
  private idleTimer: Timer | undefined;

  constructor(id: string, players: PlayerCount, size: GridSize, { randomInt: random, onChange, onEmpty }: RoomOptions) {
    this.id = id;
    this.size = size;
    this.randomInt = random;
    this.seats = Array<Seat>(players).fill(null);
    this.onChange = onChange;
    this.onEmpty = onEmpty;
    this.stayOpen();
  }

  /** Goes on where a room was before a restart. Everyone is away until they come back, and the turn starts over. */
  restore({ seats, host, state, game, seq }: SavedRoom): void {
    seats.forEach((seat, player) => {
      this.seats[player] = seat === null || seat === 'bot' ? seat : { ...seat, connection: null };
    });
    for (const person of this.people) this.waitFor(person);
    this.host = host;
    this.state = state;
    this.game = game;
    this.seq = seq;
    if (state) this.startTurn();
  }

  private saved(): SavedRoom {
    const { id, size, host, state, game, seq } = this;
    const seats = this.seats.map((seat) => (isPerson(seat) ? { token: seat.token, name: seat.name, at: seat.at } : seat));
    return { form: FORM, id, size, seats, host, state, game, seq };
  }

  // --- Seats ---

  private get people(): Person[] {
    return this.seats.filter(isPerson);
  }

  /** Whether there is a game on the table, or one that everyone is still looking at. */
  private get inGame(): boolean {
    if (this.state?.phase !== 'ended') return this.state !== null;
    return !this.seats.includes(null) && this.people.every(({ at }) => at !== 'lobby');
  }

  /** Why nobody can join right now, or null if there is a seat. */
  whyClosed(): 'started' | 'full' | null {
    if (this.inGame) return 'started';
    return this.seats.includes(null) ? null : 'full';
  }

  join(connection: Connection, name: string): void {
    const player = this.seats.indexOf(null);
    const person: Person = { token: crypto.randomUUID(), name: name || guestName(), at: 'lobby', connection: null };
    this.seats[player] = person;
    this.sit(connection, person);
  }

  /** Gives a returning player their seat back. Returns false if it is gone. */
  rejoin(connection: Connection, token: string): boolean {
    const person = this.people.find((seat) => seat.token === token);
    if (!person) return false;
    if (person.connection === connection) return true;
    connection.room?.leave(connection);
    if (person.connection) {
      person.connection.room = null;
      person.connection.fail('replaced');
    }
    this.sit(connection, person);
    if (person.at !== 'lobby') connection.send(this.position());
    this.agree();
    return true;
  }

  private sit(connection: Connection, person: Person): void {
    stop(person.grace);
    person.connection = connection;
    connection.room = this;
    this.stayOpen();
    connection.send({ type: 'joined', room: this.id, token: person.token, seat: this.seats.indexOf(person) as PlayerId });
    this.tellSeats();
  }

  leave(connection: Connection): void {
    const person = this.personAt(connection);
    connection.room = null;
    if (person) this.giveUp(person);
  }

  lose(connection: Connection): void {
    const person = this.personAt(connection);
    connection.room = null;
    if (!person) return;
    person.connection = null;
    this.waitFor(person);
    this.tellSeats();
  }

  private waitFor(person: Person): void {
    person.grace = setTimeout(() => this.giveUp(person), GRACE);
  }

  /** The seat becomes free again. During a game, a bot plays on instead. */
  private giveUp(person: Person): void {
    stop(person.grace);
    const playing = this.state !== null && this.state.phase !== 'ended';
    this.seats[this.seats.indexOf(person)] = playing ? 'bot' : null;
    if (this.people.length === 0) return this.close();
    if (!playing) this.sendBotsAway();
    if (!isPerson(this.seats[this.host]!)) this.host = this.seats.findIndex(isPerson) as PlayerId;
    this.tellSeats();
    this.letBotPlay();
  }

  private readonly personAt = (connection: Connection): Person | undefined =>
    this.people.find((seat) => seat.connection === connection);

  private readonly playerAt = (connection: Connection): PlayerId =>
    this.seats.findIndex((seat) => isPerson(seat) && seat.connection === connection) as PlayerId;

  // --- Playing ---

  /** Only the host can start, and only when everyone is in the lobby. */
  start(connection: Connection): void {
    const ready = this.seats.every((seat) => isPerson(seat) && seat.connection && seat.at === 'lobby');
    if (this.playerAt(connection) === this.host && ready) this.begin();
  }

  askForRematch(connection: Connection): void {
    const person = this.personAt(connection);
    if (this.state?.phase !== 'ended' || person?.at !== 'table') return;
    person.at = 'rematch';
    this.stayOpen();
    this.tellSeats();
    this.agree();
  }

  /** Begins the rematch if everyone is there and wants it. */
  private agree(): void {
    if (this.state?.phase === 'ended' && this.inGame && this.people.every(({ at, connection }) => at === 'rematch' && connection)) this.begin();
  }

  backToLobby(connection: Connection): void {
    const person = this.personAt(connection);
    if (this.state?.phase !== 'ended' || !person) return;
    person.at = 'lobby';
    this.stayOpen();
    this.sendBotsAway();
    this.tellSeats();
  }

  /** They only filled in for people, whose seats someone else can take now. */
  private sendBotsAway(): void {
    this.seats.forEach((seat, player) => seat === 'bot' && (this.seats[player] = null));
  }

  private begin(): void {
    this.stayOpen();
    for (const person of this.people) person.at = 'table';
    this.drawOrder();
    this.state = createGame(this.seats.length as PlayerCount, this.size);
    this.game++;
    if (this.game > 1) this.seq++;
    this.startTurn();
    this.tell(this.position());
  }

  /** Seats everyone anew at random. */
  private drawOrder(): void {
    const host = this.seats[this.host]!;
    for (let last = this.seats.length - 1; last > 0; last--) {
      const other = this.randomInt(last + 1);
      [this.seats[last], this.seats[other]] = [this.seats[other]!, this.seats[last]!];
    }
    this.host = this.seats.indexOf(host) as PlayerId;
    const room = this.table();
    this.seats.forEach((seat, player) => isPerson(seat) && seat.connection?.send({ type: 'order', seat: player as PlayerId, room }));
  }

  act(connection: Connection, seq: number, action: Action): void {
    if (!this.state) return;
    this.stayOpen();
    // An outdated action was meant for another position, even if it happens to be legal in this one.
    if (seq !== this.seq || !this.play(this.playerAt(connection), action, false)) connection.send(this.position());
  }

  private play(player: PlayerId, action: Action, timedOut: boolean): boolean {
    const result = applyAction(this.state!, player, action);
    if (!result.ok) return false;
    this.state = result.state;
    this.seq++;
    // Moving or taking a move back does not finish a turn, so the clock runs on.
    if (endsTurn(action)) this.startTurn();
    this.tell({ ...this.position(), action, skipped: result.skipped, timedOut });
    return true;
  }

  private startTurn(): void {
    stop(this.turnTimer);
    stop(this.botTimer);
    if (this.state!.phase === 'ended') return;
    this.deadline = performance.now() + TURN;
    this.turnTimer = setTimeout(() => {
      const { current } = this.state!;
      for (const action of timeoutActions(this.state!, Math.random)) this.play(current, action, true);
    }, TURN);
    this.letBotPlay();
  }

  private letBotPlay(): void {
    stop(this.botTimer);
    if (!this.state || this.state.phase === 'ended' || this.seats[this.state.current] !== 'bot') return;
    const { current } = this.state;
    this.botTimer = setTimeout(() => {
      const options = { random: Math.random, now: () => performance.now() };
      const [first, ...rest] = this.state!.phase === 'wall'
        // The player left between the move and the wall.
        ? timeoutActions(this.state!, Math.random)
        : chooseTurn(this.state!, STAND_IN, options);
      const next = (action: Action | undefined) => {
        if (!action || !this.play(current, action, false) || rest.length === 0) return;
        this.botTimer = setTimeout(() => next(rest.shift()), BOT_BETWEEN_ACTIONS);
      };
      next(first);
    }, BOT_THINKS);
  }

  // --- Telling everyone ---

  private readonly position = (): GameMessage => ({
    type: 'game',
    game: this.game,
    seq: this.seq,
    action: null,
    state: this.state!,
    skipped: [],
    timedOut: false,
    remaining: this.state!.phase === 'ended' ? 0 : Math.max(0, this.deadline - performance.now()),
  });

  /** Whatever everyone has to know is also worth saving. */
  private tell(message: ServerMessage): void {
    this.onChange(this.saved());
    for (const seat of this.seats) if (isPerson(seat)) seat.connection?.send(message);
  }

  private readonly tellSeats = (): void => this.tell(this.table());

  private table(): RoomMessage {
    const status = (seat: Seat): SeatStatus =>
      isPerson(seat) ? (seat.connection ? 'person' : 'away') : seat ?? 'open';
    const names = this.seats.map((seat) => (isPerson(seat) ? seat.name : null));
    const at = this.seats.map((seat) => (isPerson(seat) ? seat.at : null));
    return { type: 'room', size: this.size, seats: this.seats.map(status), names, at, host: this.host };
  }

  // --- Closing ---

  private stayOpen(): void {
    stop(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.tell({ type: 'error', code: 'closed' });
      this.close();
    }, IDLE_MINUTES * 60_000);
  }

  private close(): void {
    for (const timer of [this.turnTimer, this.botTimer, this.idleTimer]) stop(timer);
    for (const seat of this.people) {
      stop(seat.grace);
      if (seat.connection) seat.connection.room = null;
    }
    this.onEmpty();
  }
}
