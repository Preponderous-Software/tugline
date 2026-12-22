// One verification at a time, a short queue, and a hard time limit on each.
import { Worker } from 'node:worker_threads';

export class BusyError extends Error {}

export function createVerifier({ timeoutMs = 60000, maxQueue = 8 } = {}) {
  let tail = Promise.resolve();
  let waiting = 0;
  const runOne = (log) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./verify-worker.mjs', import.meta.url), {
        workerData: log,
        resourceLimits: { maxOldGenerationSizeMb: 128 },
      });
      const timer = setTimeout(() => {
        reject(new Error('Checking that run took too long.'));
        worker.terminate();
      }, timeoutMs);
      worker.once('message', (m) => (m.ok ? resolve(m.result) : reject(new Error(m.error))));
      worker.once('error', () => reject(new Error('That run could not be checked.')));
      worker.once('exit', () => {
        clearTimeout(timer);
        reject(new Error('That run could not be checked.')); // no-op if already settled
      });
    });
  return function verify(log) {
    if (waiting >= maxQueue) return Promise.reject(new BusyError('The board is busy. Try again in a minute.'));
    waiting++;
    const job = tail.then(() => runOne(log)).finally(() => waiting--);
    tail = job.catch(() => {});
    return job;
  };
}
