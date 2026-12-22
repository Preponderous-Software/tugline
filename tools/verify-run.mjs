// Re-simulate a saved replay headless and check the score written in it.
// Usage: node tools/verify-run.mjs <replay.json>
// Exit code: 0 the score matches, 1 it does not, 2 the file could not be read as a replay.
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseReplay, replayHeadless, MAX_REPLAY_BYTES } from '../src/game/replay.js';

/** Read a replay file and play it again. Throws if the file is not a usable replay. */
export function verifyFile(file) {
  if (statSync(file).size > MAX_REPLAY_BYTES) throw new Error('That file is too big to be a Tugline replay.');
  const log = parseReplay(readFileSync(file, 'utf8'));
  const { score, result, wave, ticks } = replayHeadless(log);
  return { seed: log.seed, score, result: result ?? 'unfinished', wave, ticks, claimed: log.score, match: score === log.score };
}

export function main(args, print = console.log) {
  if (args.length !== 1) {
    print('usage: node tools/verify-run.mjs <replay.json>');
    return 2;
  }
  let r;
  try {
    r = verifyFile(args[0]);
  } catch (err) {
    print(`error: ${err.message}`);
    return 2;
  }
  print(`seed ${r.seed}: score ${r.score}, ${r.result}, wave ${r.wave}, ${r.ticks} ticks`);
  print(r.match ? `MATCH: the file says ${r.claimed}` : `MISMATCH: the file says ${r.claimed}`);
  return r.match ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
