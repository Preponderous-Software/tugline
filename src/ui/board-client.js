// The game's side of the daily board (board/README.md). The board is not deployed yet, so BOARD_URL is
// empty and nothing about it shows. To try it: `node board/server.mjs`, then open the game with
// ?board=http://127.0.0.1:8787. The top half is pure (tested in test/board-client.test.js).

export const BOARD_URL = ''; // the one place to set the deployed board's address; '' = feature off

const NAME_KEY = 'tugline.board.name';
const READ_MS = 8000;
const SUBMIT_MS = 75000; // the server replays the run, one at a time, up to 60 s

/** The board's base URL: ?board=<http(s) url>, else BOARD_URL. '' means there is no board. */
export function boardUrl(search = globalThis.location?.search ?? '', fallback = BOARD_URL) {
  const asked = new URLSearchParams(search).get('board');
  for (const s of [asked, fallback]) {
    if (!s) continue;
    try {
      const u = new URL(s);
      if (u.protocol === 'http:' || u.protocol === 'https:') return (u.origin + u.pathname).replace(/\/+$/, '');
    } catch {
      // not a URL: fall through
    }
  }
  return '';
}

export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** What can be typed into the initials field: A to Z, at most three, upper case. */
export const cleanInitials = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
export const validInitials = (s) => /^[A-Z]{3}$/.test(s);

/**
 * Gamepad initials entry: turn the letter at `slot` up or down, wrapping Z to A. A slot not yet filled
 * starts at A (up) or Z (down). Returns the new value.
 */
export function turnLetter(value, slot, dir) {
  const v = cleanInitials(value);
  const at = Math.min(Math.max(slot, 0), v.length, 2);
  const code = at < v.length ? (v.charCodeAt(at) - 65 + dir + 26) % 26 : dir > 0 ? 0 : 25;
  return v.slice(0, at) + String.fromCharCode(65 + code) + v.slice(at + 1);
}

/**
 * Whether a recorded run may be offered to the board: a finished daily run, not quick, endless or tuned,
 * and not one that used Keep going. The server checks all of this again, and the date too.
 */
export function canSubmit(log) {
  return !!log && !log.quick && !log.endless && !log.tuned && isDate(log.seed) && !!log.result && !(log.actions ?? []).some((a) => a[1] === 'continue');
}

export function loadInitials() {
  try {
    return cleanInitials(localStorage.getItem(NAME_KEY));
  } catch {
    return '';
  }
}
export function saveInitials(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // storage blocked: just don't remember
  }
}

async function call(url, ms, opts = {}) {
  let res;
  let body;
  try {
    res = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
    body = await res.json();
  } catch (err) {
    throw new Error(err.name === 'TimeoutError' ? 'The board took too long to answer. Try again.' : 'The board could not be reached. Try again in a moment.');
  }
  if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'The board had a problem. Try again later.');
  return body;
}

/** The best runs of a day: [{ rank, name, score, wave }]. */
export async function fetchBoard(base, date) {
  const list = await call(`${base}/api/board?date=${encodeURIComponent(date)}`, READ_MS);
  return Array.isArray(list) ? list.filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.score)) : [];
}

/** Send a run. Resolves to { score, rank } (rank null: the day is full of better runs). */
export function submitRun(base, name, log) {
  return call(`${base}/api/runs`, SUBMIT_MS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, log }) });
}
