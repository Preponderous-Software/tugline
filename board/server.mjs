// The Tugline daily board: accepts a run's input log, plays it again with the game's own sim, and keeps the
// score the server worked out. See board/README.md.
// Usage: node board/server.mjs
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { MAX_REPLAY_BYTES } from '../src/game/replay.js';
import { openDates } from './dates.mjs';
import { identify } from './identity.mjs';
import { BusyError, createVerifier } from './pool.mjs';
import { createStore } from './store.mjs';
import { checkLog } from './verify.mjs';

export const DEFAULT_ORIGINS = 'https://tugline.play.danielstephenson.dev,http://127.0.0.1:*';
const WINDOW_MS = 60000;

export function originAllowed(origin, list) {
  return list.some((o) => (o.endsWith(':*') ? origin.startsWith(o.slice(0, -1)) && /^\d+$/.test(origin.slice(o.length - 1)) : o === origin));
}

/** At most `max` hits per key per minute. */
function rateLimiter(max, now) {
  const seen = new Map();
  return (key) => {
    const t = now().getTime();
    if (seen.size > 10000) for (const [k, v] of seen) if (t - v.from >= WINDOW_MS) seen.delete(k);
    let v = seen.get(key);
    if (!v || t - v.from >= WINDOW_MS) seen.set(key, (v = { from: t, n: 0 }));
    return ++v.n <= max;
  };
}

/** Collect the body, refusing it as soon as it passes the cap. */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const tooBig = () => {
      req.removeAllListeners('data');
      req.resume(); // drain, so the reply can be read
      reject(Object.assign(new Error('That run is too big to submit.'), { status: 413 }));
    };
    if (Number(req.headers['content-length']) > max) return tooBig();
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) return tooBig();
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

export function createBoardServer({
  store,
  now = () => new Date(),
  origins = DEFAULT_ORIGINS,
  trustProxy = false,
  rate = 10,
  verify = createVerifier(),
} = {}) {
  const allowed = origins.split(',').map((s) => s.trim()).filter(Boolean);
  const under = rateLimiter(rate, now);

  const clientIp = (req) => {
    // Only the last address is the proxy's own word; anything before it came from the client.
    const fwd = trustProxy && req.headers['x-forwarded-for'];
    return (fwd && fwd.split(',').at(-1).trim()) || req.socket.remoteAddress;
  };

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(body === null ? undefined : JSON.stringify(body));
  }
  const fail = (res, status, error, headers) => send(res, status, { ok: false, error }, headers);

  async function submit(req, res) {
    if (!under(clientIp(req))) return fail(res, 429, 'Too many submissions. Wait a minute and try again.', { 'retry-after': '60' });
    let text;
    try {
      text = await readBody(req, MAX_REPLAY_BYTES);
    } catch (err) {
      return fail(res, err.status ?? 400, err.message, { connection: 'close' });
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return fail(res, 400, 'The submission is not valid JSON.');
    }
    let who;
    let log;
    try {
      who = await identify(req, body);
      log = checkLog(body.log, openDates(now()));
    } catch (err) {
      return fail(res, 400, err.message);
    }
    let result;
    try {
      result = await verify(log);
    } catch (err) {
      return fail(res, err instanceof BusyError ? 503 : 400, err.message);
    }
    let rank;
    try {
      rank = store.submit(log.seed, { ...who, ...result, log });
    } catch (err) {
      if (!err.status) throw err;
      return fail(res, err.status, err.message);
    }
    send(res, 200, { ok: true, score: result.score, rank });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://board');
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('vary', 'Origin');
      if (originAllowed(origin, allowed)) res.setHeader('access-control-allow-origin', origin);
      else if (req.method !== 'GET') return fail(res, 403, 'This site may not submit to the board.');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/api/board') {
      const date = url.searchParams.get('date') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'Give a date as ?date=YYYY-MM-DD.');
      return send(res, 200, store.top(date));
    }
    if (req.method === 'POST' && url.pathname === '/api/runs') return submit(req, res);
    fail(res, 404, 'No such page.');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) fail(res, 500, 'The board had a problem. Try again later.');
      else res.end();
    });
  });
  server.requestTimeout = 20000; // a slow upload cannot hold a connection open for long
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const server = createBoardServer({
    store: createStore(env.BOARD_DATA || './board-data'),
    origins: env.BOARD_ORIGINS || DEFAULT_ORIGINS,
    trustProxy: env.TRUST_PROXY === '1',
  });
  const host = env.HOST || '127.0.0.1';
  server.listen(Number(env.PORT || 8787), host, () => console.log(`Tugline board on http://${host}:${server.address().port}`));
  // As PID 1 in a container, Node ignores these unless told otherwise.
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => process.exit(0));
}
