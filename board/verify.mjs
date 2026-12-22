// The server's own re-simulation of a submitted log. Nothing the client claims about the outcome is used.
import { parseReplay, replayHeadless, REPLAY_VERSION, SIM_VERSION } from '../src/game/replay.js';

// 30 minutes of play at 120 Hz. A daily run is nine waves and takes a few minutes; the rest is slack for
// time spent reading upgrade cards, which the sim counts too.
export const MAX_TICKS = 120 * 60 * 30;
export const MAX_ACTIONS = 64; // a real daily run has at most 8 picks and one End run

const OVER = Symbol('run over');
const refuse = (message) => {
  throw new Error(message);
};

/** Checks that need no simulation, so bad submissions are refused at once. Returns a clean copy of the log. */
export function checkLog(log, dates) {
  if (!log || typeof log !== 'object' || Array.isArray(log)) refuse('The run log is missing.');
  if (log.v !== REPLAY_VERSION) refuse('That run is from a different version of Tugline. Reload the game and play again.');
  if (log.sim !== SIM_VERSION) refuse('That run was played on a different version of Tugline. Reload the game and play again.');
  if (log.quick) refuse('Quick test runs do not go on the board.');
  if (log.endless) refuse('Endless runs do not go on the board.');
  if (log.tuned) refuse('Runs with tuned physics do not go on the board.');
  if (!dates.includes(log.seed)) refuse("Only today's or yesterday's daily run can be submitted.");
  if (log.n > MAX_TICKS) refuse('That run is too long for the board (30 minutes at most).');
  if (Array.isArray(log.actions)) {
    if (log.actions.length > MAX_ACTIONS) refuse('That run log has too many actions.');
    if (log.actions.some((a) => a?.[1] === 'continue')) refuse('Keep going turns a run into an endless one. Submit the run from the victory screen instead.');
  }
  // The claimed score is ignored, but parseReplay wants a number there.
  const { v, sim, seed, n, data, actions } = parseReplay(JSON.stringify({ ...log, score: 0 }));
  return { v, sim, seed, quick: false, endless: false, n, data, actions: actions.map((a) => a.slice(0, 3)) };
}

/** Play a checked log. Stops as soon as the run is over: the score is locked from then on. */
export function simulate(log) {
  let over = null;
  let out;
  try {
    out = replayHeadless({ ...log, score: 0 }, (w) => {
      if (w.run.phase !== 'over') return;
      over = w.run;
      throw OVER;
    });
  } catch (err) {
    if (err !== OVER) throw err;
    out = { score: over.score, result: over.result, wave: over.wave };
  }
  if (!out.result) refuse('That run had not finished.');
  return { score: out.score, result: out.result, wave: out.wave };
}
