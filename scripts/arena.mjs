// Lets bots play each other to measure their strength.
// Usage: npm run arena -- <levels, one per seat> [games] [hard bot's milliseconds per turn]
// Example: npm run arena -- hard,medium,medium 40 300
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { applyAction, chooseTurn, createGame } from '../shared/src/index.ts';

function playGame(levels, budget) {
  let state = createGame(levels.length);
  let turns = 0;
  while (state.phase !== 'ended') {
    const player = state.current;
    turns++;
    for (const action of chooseTurn(state, levels[player], { random: Math.random, now: () => performance.now(), budget })) {
      state = applyAction(state, player, action).state;
    }
  }
  return { winners: state.result.winners, turns, breaks: state.breakUsed.filter(Boolean).length };
}

if (isMainThread) {
  const levels = (process.argv[2] ?? 'hard,medium').split(',');
  const games = Number(process.argv[3] ?? 40);
  const budget = Number(process.argv[4] ?? 300);
  // Leaves some of the machine free; crowding it would also rob the hard bot of thinking time.
  const workers = Math.max(1, Math.floor(availableParallelism() / 2));
  const wins = Object.fromEntries(levels.map((level) => [level, 0]));
  let [draws, turns, breaks, next] = [0, 0, 0, 0];
  await Promise.all(Array.from({ length: Math.min(workers, games) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { budget } });
    let seats = [];
    const start = () => {
      if (next >= games) return void worker.terminate().then(resolve);
      // Seats rotate, so nobody profits from always going first.
      const shift = next++ % levels.length;
      seats = levels.map((_, i) => levels[(i + shift) % levels.length]);
      worker.postMessage(seats);
    };
    worker.on('error', reject);
    worker.on('message', (result) => {
      if (result.winners.length === 1) wins[seats[result.winners[0]]]++;
      else draws++;
      turns += result.turns;
      breaks += result.breaks;
      start();
    });
    start();
  })));
  console.log(`${levels.join(' v ')}, ${games} games:`, Object.entries(wins).map(([level, n]) => `${level} ${n}`).join(', '),
    `draws ${draws} (${(turns / games).toFixed(0)} turns and ${(breaks / games).toFixed(1)} wall-breaks a game)`);
} else {
  parentPort.on('message', (seats) => parentPort.postMessage(playGame(seats, workerData.budget)));
}
