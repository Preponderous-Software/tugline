// Replays: a run is its seed plus what the player did, so recording the input to every tick (and the
// few things the player does between ticks: card picks, Keep going, End run) is enough to play the
// whole run again, tick for tick. Everything else comes from the deterministic, fixed-step sim.
//
// Live input is quantized before the sim sees it (quantize), so the log holds exactly what was
// played, not a rounded copy. Pure: no DOM. A log also carries SIM_VERSION: a replay only plays
// back on the exact physics that made it, so any change to src/sim or src/game/run.js that moves a
// single bit of a run (a tuning change, a new rule, a different Math routine) must bump it.
import { createWorld, step } from '../sim/world.js';
import { createRun, startRun, pickUpgrade, continueEndless, abandonRun } from './run.js';

export const REPLAY_VERSION = 1; // the file format
export const SIM_VERSION = 1; // the physics and rules: bump on any change that alters a run
export const MAX_REPLAY_BYTES = 2 * 1024 * 1024; // a saved replay file; real ones are far smaller
const MAX_TICKS = 120 * 60 * 60 * 2; // two hours of play: a bound on what a hand-edited file can ask for
const ACTIONS = ['pick', 'continue', 'abandon'];
const QO = 128; // steering offset: 1/128 m (8 mm) steps
const QR = 64; // reel: 1/64 steps

/** UTF-8 size of a string, without encoding it (a length cap must count bytes, not characters). */
function byteLength(str) {
  if (str.length > MAX_REPLAY_BYTES) return str.length; // already too big: bytes are never fewer than characters
  return new TextEncoder().encode(str).length;
}

const clamp1 = (v) => Math.max(-1, Math.min(1, v || 0));

// Packing: each row is (count << 1 | grab), then the change in ox, oy and reel from the row before,
// as zigzag varints. Steering moves a little at a time, so most rows take 4 bytes.
const zig = (v) => (v << 1) ^ (v >> 31);
const unzig = (u) => (u >>> 1) ^ -(u & 1);
function encodeRows(rows) {
  const out = [];
  const put = (u) => {
    u >>>= 0;
    while (u > 127) {
      out.push((u & 127) | 128);
      u >>>= 7;
    }
    out.push(u);
  };
  let px = 0;
  let py = 0;
  let pr = 0;
  for (const [count, x, y, r, g] of rows) {
    put((count << 1) | g);
    put(zig(x - px));
    put(zig(y - py));
    put(zig(r - pr));
    px = x;
    py = y;
    pr = r;
  }
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.slice(i, i + 0x8000));
  return btoa(bin);
}
function decodeRows(data) {
  const bin = atob(data);
  let i = 0;
  const get = () => {
    let u = 0;
    let shift = 0;
    let b;
    do {
      b = bin.charCodeAt(i++);
      u |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    return u >>> 0;
  };
  const rows = [];
  let x = 0;
  let y = 0;
  let r = 0;
  while (i < bin.length) {
    const c = get();
    x += unzig(get());
    y += unzig(get());
    r += unzig(get());
    rows.push([c >>> 1, x, y, r, c & 1]);
  }
  return rows;
}

/** The input the sim actually gets: offsets and reel snapped to the log's grid. */
export function quantize(inp) {
  return {
    ox: Math.round((inp.ox || 0) * QO) / QO,
    oy: Math.round((inp.oy || 0) * QO) / QO,
    reel: Math.round(clamp1(inp.reel) * QR) / QR,
    grab: !!inp.grab,
  };
}

/**
 * Start recording a run. meta: { seed, quick, endless } as given to createRun, plus anything else
 * worth keeping (date, mode label). Call input(q) once per step with the quantized input, and
 * action(type, arg) when the player picks a card ('pick', i), keeps going ('continue') or ends the
 * run ('abandon'). The action is stamped with the number of steps taken so far, so a replay
 * applies it at the same point: after that many steps, before the next.
 */
export function createRecorder(meta) {
  const ticks = []; // runs of identical input: [count, ox * QO, oy * QO, reel * QR, grab ? 1 : 0]
  const actions = []; // [atTick, type, arg]
  let n = 0;
  return {
    input(q) {
      const row = [1, Math.round(q.ox * QO), Math.round(q.oy * QO), Math.round(q.reel * QR), q.grab ? 1 : 0];
      const last = ticks[ticks.length - 1];
      if (last && !row[4] && !last[4] && last[1] === row[1] && last[2] === row[2] && last[3] === row[3]) last[0]++;
      else ticks.push(row);
      n++;
    },
    action(type, arg = null) {
      actions.push([n, type, arg]);
    },
    get ticks() {
      return n;
    },
    /** A plain object, safe for JSON: the inputs packed into one base64 string (see encodeRows). */
    log(extra = {}) {
      return { v: REPLAY_VERSION, sim: SIM_VERSION, ...meta, ...extra, n, data: encodeRows(ticks), actions: actions.map((a) => [...a]) };
    },
  };
}

/**
 * Read a saved replay file. Returns the log, or throws an Error whose message can be shown to the
 * player. Checks the version, the fields a replay needs and that the packed inputs hold n ticks, so
 * a damaged or made-up file is refused before anything runs.
 */
export function parseReplay(text) {
  const bad = (why) => {
    throw new Error(why);
  };
  if (typeof text !== 'string') bad('That file is not a Tugline replay.');
  if (byteLength(text) > MAX_REPLAY_BYTES) bad('That file is too big to be a Tugline replay.');
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    bad('That file is not a Tugline replay (not valid JSON).');
  }
  if (!log || typeof log !== 'object' || Array.isArray(log) || log.v === undefined) bad('That file is not a Tugline replay.');
  if (log.v !== REPLAY_VERSION) bad('That replay is from a different version of Tugline.');
  if (log.sim !== SIM_VERSION) bad('That replay was played on a different version of the game, so it cannot be played back exactly.');
  const count = (x) => Number.isInteger(x) && x >= 0;
  const fields =
    typeof log.seed === 'string' &&
    log.seed.length > 0 &&
    log.seed.length <= 200 &&
    count(log.n) &&
    log.n > 0 &&
    log.n <= MAX_TICKS &&
    typeof log.data === 'string' &&
    Number.isFinite(log.score) &&
    Array.isArray(log.actions) &&
    log.actions.every((a) => Array.isArray(a) && count(a[0]) && ACTIONS.includes(a[1]) && (a[1] !== 'pick' || count(a[2])));
  if (!fields) bad('That replay file is incomplete or damaged.');
  let ticks = 0;
  try {
    for (const row of decodeRows(log.data)) ticks += row[0] > 0 ? row[0] : NaN;
  } catch {
    ticks = NaN;
  }
  if (ticks !== log.n) bad('That replay file is incomplete or damaged.');
  return log;
}

/** Walk a log's inputs and actions tick by tick. */
export function createPlayer(log) {
  const rows = decodeRows(log.data);
  let row = 0;
  let used = 0; // ticks used from the current row
  let tick = 0;
  let act = 0;
  return {
    get tick() {
      return tick;
    },
    get done() {
      return tick >= log.n;
    },
    /** The log is of a won run that carried on (Keep going). */
    continues: log.actions.some((a) => a[1] === 'continue'),
    /** ...and that Keep going is still to come. */
    get continuing() {
      return log.actions.slice(act).some((a) => a[1] === 'continue');
    },
    /** Actions stamped for the current tick (to apply before stepping it). */
    due() {
      const out = [];
      while (act < log.actions.length && log.actions[act][0] <= tick) out.push(log.actions[act++]);
      return out;
    },
    /** The input for the current tick, and move on. Null once the log is used up. */
    next() {
      if (tick >= log.n) return null;
      const r = rows[row];
      const inp = { ox: r[1] / QO, oy: r[2] / QO, reel: r[3] / QR, grab: !!r[4] };
      if (++used >= r[0]) {
        row++;
        used = 0;
      }
      tick++;
      return inp;
    },
  };
}

/** Apply one recorded action to a run world. */
export function applyAction(w, [, type, arg]) {
  if (type === 'pick') pickUpgrade(w, arg);
  else if (type === 'continue') continueEndless(w);
  else if (type === 'abandon') abandonRun(w);
}

/** A fresh run world for a log, before its first tick. */
export function replayWorld(log) {
  const w = createWorld();
  startRun(w, createRun(log.seed, { quick: !!log.quick, endless: !!log.endless }));
  return w;
}

/**
 * Re-run a log headless. Returns { world, score, result, wave, ticks }. Optional onTick(w, tick)
 * runs after every step (tests and a server check use it).
 */
export function replayHeadless(log, onTick = null) {
  if (log.v !== REPLAY_VERSION) throw new Error(`replay version ${log.v} is not ${REPLAY_VERSION}`);
  if (log.sim !== SIM_VERSION) throw new Error(`replay sim version ${log.sim} is not ${SIM_VERSION}`);
  const w = replayWorld(log);
  const pl = createPlayer(log);
  const dt = 1 / w.p.hz;
  while (!pl.done) {
    for (const a of pl.due()) applyAction(w, a);
    step(w, pl.next(), dt);
    w.events.length = 0;
    onTick?.(w, pl.tick);
  }
  for (const a of pl.due()) applyAction(w, a); // an End run after the last tick
  const run = w.run;
  return { world: w, score: run.score ?? Math.round(w.score), result: run.result, wave: run.wave, ticks: pl.tick };
}

/**
 * A ghost: a recorded run stepping in its own world, alongside a live one. Only its tug, chain and
 * head get drawn; its enemies never touch the live world. step() advances it one tick; once the log
 * is used up it stops where it is (done).
 */
export function createGhost(log) {
  const w = replayWorld(log);
  const pl = createPlayer(log);
  const dt = 1 / w.p.hz;
  return {
    world: w,
    score: log.score,
    get done() {
      return pl.done;
    },
    step() {
      if (pl.done) return;
      for (const a of pl.due()) applyAction(w, a);
      step(w, pl.next(), dt);
      w.events.length = 0;
    },
  };
}
