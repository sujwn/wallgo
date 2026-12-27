import type { Action } from '../../../shared/src/index.ts';
import type { Think } from '../game/botDriver.ts';
import type { Answer, Question } from './worker.ts';

/** Starts the bots' worker and returns a function that asks it for a turn. */
export function createThinker(): Think {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (actions: readonly Action[]) => void; reject: (error: Error) => void }>();
  let nextId = 0;
  worker.addEventListener('message', ({ data }: MessageEvent<Answer>) => {
    waiting.get(data.id)?.resolve(data.actions);
    waiting.delete(data.id);
  });
  worker.addEventListener('error', (event) => {
    for (const { reject } of waiting.values()) reject(new Error(`Bot worker failed: ${event.message}`));
    waiting.clear();
  });
  return (state, level) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, state, level } satisfies Question);
  });
}
