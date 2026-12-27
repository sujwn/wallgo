import { gridOf } from './board.ts';
import { applyAction, breakableWalls, freeEdges, legalDestinations } from './engine.ts';
import type { Action, GameState, PlayerId } from './types.ts';

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface BotOptions {
  /** Returns a number from 0 up to, but not including, 1. */
  readonly random: () => number;
  /** A clock in milliseconds. */
  readonly now: () => number;
  /** How long the hard bot may think, in milliseconds. */
  readonly budget?: number;
}

/** Everything one player does in a turn, and the position it leads to. */
interface Turn {
  readonly actions: readonly Action[];
  readonly state: GameState;
}

interface RatedTurn extends Turn {
  readonly score: number;
}

const BUDGET = 2000;
/** The easy bot looks at this many random turns and takes the roomiest. */
const EASY_SAMPLES = 3;
/** What a cell is worth to whoever gets there first, compared to one already closed off. */
const NEARER = 0.55;
/** What each cell within one move is worth on top, so stones keep their freedom. */
const MOBILITY = 0.05;
/** What keeping the wall-break is worth, in cells. */
const BREAK_VALUE = 2;
/** A win outweighs any number of cells. */
const WIN = 1000;
/** Turns looked at per position while searching: the most promising ones, first turn and later. */
const FIRST_WIDTH = 60;
const LATER_WIDTH = 14;
/** With three or four players: how many turns an opponent is expected to choose from. */
const OPPONENT_WIDTH = 3;
const MAX_DEPTH = 12;

/** Picks a whole turn for the current player. Every action comes from the rules engine, so it is legal. */
export function chooseTurn(state: GameState, difficulty: Difficulty, options: BotOptions): readonly Action[] {
  const { random } = options;
  switch (difficulty) {
    case 'easy': {
      const turns = plainTurns(state);
      const samples = Array.from({ length: EASY_SAMPLES }, () => turns[Math.floor(random() * turns.length)]!);
      return best(samples, (turn) => room(turn.state, state.current), random).actions;
    }
    case 'medium':
      return best(allTurns(state), (turn) => rate(turn.state, state.current), random).actions;
    case 'hard':
      return searchTurn(state, options);
  }
}

function best(turns: readonly Turn[], score: (turn: Turn) => number, random: () => number): Turn {
  let [chosen, highest, ties] = [turns[0]!, -Infinity, 0];
  for (const turn of turns) {
    const value = score(turn);
    if (value > highest) [chosen, highest, ties] = [turn, value, 1];
    // Among equals, each ends up with the same chance.
    else if (value === highest && random() * ++ties < 1) chosen = turn;
  }
  return chosen;
}

// --- Possible turns -------------------------------------------------------

function apply(state: GameState, action: Action): GameState {
  const result = applyAction(state, state.current, action);
  if (!result.ok) throw new Error(`Bot tried an illegal action: ${result.error}`);
  return result.state;
}

/** Every turn that does not use the wall-break. */
function plainTurns(state: GameState): Turn[] {
  const turns: Turn[] = [];
  const add = (from: GameState, before: readonly Action[], action: Action) =>
    turns.push({ actions: [...before, action], state: apply(from, action) });

  if (state.phase === 'placing') {
    const { cellCount } = gridOf(state.size);
    for (let cell = 0; cell < cellCount; cell++) {
      if (!state.stones.some((stone) => stone.cell === cell)) add(state, [], { type: 'place', cell });
    }
    return turns;
  }
  state.stones.forEach(({ owner }, stone) => {
    if (owner !== state.current) return;
    for (const to of legalDestinations(state, stone)) {
      const move: Action = { type: 'move', stone, to };
      const moved = apply(state, move);
      for (const edge of freeEdges(moved, to)) add(moved, [move], { type: 'wall', edge });
    }
  });
  if (turns.length === 0) add(state, [], { type: 'pass' });
  return turns;
}

function allTurns(state: GameState): Turn[] {
  const turns = plainTurns(state);
  if (state.phase !== 'move') return turns;
  for (const edge of breakableWalls(state, state.current)) {
    const action: Action = { type: 'break', edge };
    for (const turn of plainTurns(apply(state, action))) {
      turns.push({ ...turn, actions: [action, ...turn.actions] });
    }
  }
  return turns;
}

// --- Judging a position ---------------------------------------------------

/** More steps than any way round the walls can take. */
const FAR = 999;

/** Steps from a player's nearest stone to every cell. Walls block, stones do not: they move away. */
function distances(state: GameState, player: PlayerId): readonly number[] {
  const { cellCount, exitsOf } = gridOf(state.size);
  const steps: number[] = new Array(cellCount).fill(FAR);
  const cells: number[] = [];
  for (const { owner, cell } of state.stones) {
    if (owner !== player) continue;
    steps[cell] = 0;
    cells.push(cell);
  }
  for (const cell of cells) {
    for (const { edge, to } of exitsOf(cell)) {
      if (steps[to] !== FAR || state.walls[edge] !== null) continue;
      steps[to] = steps[cell]! + 1;
      cells.push(to);
    }
  }
  return steps;
}

/** Cells a player can still get to. */
const room = (state: GameState, player: PlayerId): number =>
  distances(state, player).filter((steps) => steps !== FAR).length;

/** How good a position is for a player, in cells ahead of the opponents. */
function rate(state: GameState, player: PlayerId): number {
  const values: number[] = new Array(state.playerCount).fill(0);
  if (state.phase === 'ended') {
    state.result!.scores.forEach((score, i) => (values[i] = score));
    const { winners } = state.result!;
    if (winners.includes(player)) return lead(values, player) + (winners.length === 1 ? WIN : 0);
    return lead(values, player) - WIN;
  }

  const steps = values.map((_, i) => distances(state, i as PlayerId));
  const { cellCount } = gridOf(state.size);
  for (let cell = 0; cell < cellCount; cell++) {
    let [nearest, first, second] = [-1, FAR, FAR];
    for (let i = 0; i < steps.length; i++) {
      const distance = steps[i]![cell]!;
      if (distance <= 2) values[i]! += MOBILITY;
      if (distance < first) [nearest, first, second] = [i, distance, first];
      else if (distance < second) second = distance;
    }
    // Nobody else can get there: the cell is as good as scored.
    if (second === FAR) {
      if (first !== FAR) values[nearest]! += 1;
    } else if (first < second) {
      values[nearest]! += NEARER;
    }
  }
  if (state.playerCount > 2) state.breakUsed.forEach((used, i) => (values[i]! += used ? 0 : BREAK_VALUE));
  return lead(values, player);
}

/** Own value against the strongest opponent, with an eye on the others. */
function lead(values: readonly number[], player: PlayerId): number {
  let [strongest, sum] = [-Infinity, 0];
  values.forEach((value, i) => {
    if (i === player) return;
    strongest = Math.max(strongest, value);
    sum += value;
  });
  return values[player]! - (strongest + sum / (values.length - 1)) / 2;
}

// --- Looking ahead --------------------------------------------------------

/** Stops the search when time is up. */
class OutOfTime extends Error {}

/**
 * Searches one turn deeper at a time until the budget runs out, and keeps the
 * best turn found. With two players this is plain alpha-beta. With three or
 * four, opponents are expected to play for themselves: each takes one of the
 * few turns that suit them best, and we prepare for the worst of those.
 * Expecting them all to play only against us makes the bot far too timid.
 */
function searchTurn(state: GameState, { random, now, budget = BUDGET }: BotOptions): readonly Action[] {
  const me = state.current;
  const deadline = now() + budget;

  const rated = (turns: readonly Turn[], width: number, best: 'highest' | 'lowest'): RatedTurn[] => {
    const sign = best === 'highest' ? 1 : -1;
    return turns
      .map((turn) => ({ ...turn, score: rate(turn.state, me) }))
      .sort((a, b) => sign * (b.score - a.score))
      .slice(0, width);
  };

  /** The turns that suit an opponent best, starting with the worst one for us. */
  const likely = (turns: readonly Turn[], player: PlayerId): RatedTurn[] => {
    const suited = turns
      .map((turn) => ({ turn, value: rate(turn.state, player) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, OPPONENT_WIDTH);
    return rated(suited.map(({ turn }) => turn), OPPONENT_WIDTH, 'lowest');
  };

  const search = (position: GameState, depth: number, alpha: number, beta: number): number => {
    if (now() >= deadline) throw new OutOfTime();
    const mine = position.current === me;
    const turns = mine || position.playerCount === 2
      ? rated(plainTurns(position), LATER_WIDTH, mine ? 'highest' : 'lowest')
      : likely(plainTurns(position), position.current);
    if (depth === 1) return turns[0]!.score;
    let value = mine ? -Infinity : Infinity;
    for (const turn of turns) {
      const score = turn.state.phase === 'ended' ? turn.score : search(turn.state, depth - 1, alpha, beta);
      if (mine) alpha = Math.max(alpha, (value = Math.max(value, score)));
      else beta = Math.min(beta, (value = Math.min(value, score)));
      if (alpha >= beta) break;
    }
    return value;
  };

  // A tiny random amount keeps equally good openings from always being the same.
  let turns = rated(allTurns(state), Infinity, 'highest')
    .map((turn) => ({ ...turn, score: turn.score + random() * 0.01 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, FIRST_WIDTH);
  // With more than two players, a position is only judged once every opponent has
  // replied. Stopping halfway round the table favours turns the rest can punish.
  const [start, step] = state.playerCount === 2 ? [1, 1] : [state.playerCount - 1, state.playerCount];
  try {
    for (let depth = start; depth <= MAX_DEPTH; depth += step) {
      // A won game needs no more thought, and neither does the only turn there is.
      if (turns.length === 1 || turns[0]!.score > WIN / 2) break;
      let alpha = -Infinity;
      const next: RatedTurn[] = [];
      try {
        for (const turn of turns) {
          const score = turn.state.phase === 'ended' ? turn.score : search(turn.state, depth, alpha, Infinity);
          next.push({ ...turn, score });
          alpha = Math.max(alpha, score);
        }
      } finally {
        // Even an unfinished round counts: its first turn was the best of the round before.
        if (next.length > 0) turns = byScore(next, turns);
      }
    }
  } catch (error) {
    if (!(error instanceof OutOfTime)) throw error;
  }
  return turns[0]!.actions;
}

/** The turns searched so far, best first, then the rest in their old order. */
function byScore(searched: readonly RatedTurn[], all: readonly RatedTurn[]): RatedTurn[] {
  return [...[...searched].sort((a, b) => b.score - a.score), ...all.slice(searched.length)];
}
