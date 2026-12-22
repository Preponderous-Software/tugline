// Runs one re-simulation off the server's thread, so reads keep answering while it works.
import { parentPort, workerData } from 'node:worker_threads';
import { simulate } from './verify.mjs';

try {
  parentPort.postMessage({ ok: true, result: simulate(workerData) });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err.message });
}
