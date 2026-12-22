import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { step } from '../src/sim/world.js';
import { pickUpgrade, abandonRun } from '../src/game/run.js';
import { createRecorder, quantize, replayWorld, MAX_REPLAY_BYTES } from '../src/game/replay.js';
import { verifyFile } from '../tools/verify-run.mjs';
import { createBoardServer } from '../board/server.mjs';
import { createStore } from '../board/store.mjs';
import { openDates } from '../board/dates.mjs';
import { MAX_TICKS, checkLog } from '../board/verify.mjs';
import { BusyError, createVerifier } from '../board/pool.mjs';

const TODAY = '2026-12-21';
const clock = () => new Date(`${TODAY}T12:00:00Z`);

/** The replay tests' rough bot, on a daily seed, ending the run after `ticks`. */
function botRun(ticks, meta = {}, { abandon = true } = {}) {
  const full = { seed: TODAY, quick: false, endless: false, ...meta };
  const rec = createRecorder(full);
  const w = replayWorld(full);
  const dt = 1 / w.p.hz;
  for (let k = 0; k < ticks && w.run.phase !== 'over'; k++) {
    if (w.run.phase === 'pick') {
      rec.action('pick', 0);
      pickUpgrade(w, 0);
    }
    const e = w.enemies.find((x) => !x.dead);
    const a = k * dt * 2.4;
    const q = quantize({ ox: (e ? e.x : 0) * 0.9 + Math.cos(a) * 6 - w.ship.x, oy: (e ? e.y : 0) * 0.9 + Math.sin(a) * 6 - w.ship.y, reel: Math.sin(k / 50) });
    rec.input(q);
    step(w, q, dt);
    w.events.length = 0;
  }
  if (abandon && w.run.phase !== 'over') {
    rec.action('abandon');
    abandonRun(w);
  }
  return rec.log({ score: w.run.score ?? Math.round(w.score), result: w.run.result, wave: w.run.wave });
}

const SHORT = botRun(1200);
const LONG = botRun(7200);

/** A board on a free port with a fresh data directory, both removed after the test. */
async function board(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tugline-board-'));
  const server = createBoardServer({ store: createStore(dir), now: clock, rate: 1000, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (body, headers = {}) => {
    const res = await fetch(`${url}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const top = async (date = TODAY) => (await fetch(`${url}/api/board?date=${date}`)).json();
  return { dir, url, post, top };
}

test('the server works out the score itself, ranks it, and keeps the log', async (t) => {
  const { dir, post, top } = await board(t);
  assert.ok(LONG.score > SHORT.score, `the longer run should score more (${LONG.score} vs ${SHORT.score})`);
  assert.deepEqual(await post({ name: 'abc', log: { ...SHORT, score: 999999, wave: 99 } }), { status: 200, ok: true, score: SHORT.score, rank: 1 });
  assert.deepEqual(await post({ name: 'XYZ', log: LONG }), { status: 200, ok: true, score: LONG.score, rank: 1 });
  assert.deepEqual(await top(), [
    { rank: 1, name: 'XYZ', score: LONG.score, wave: LONG.wave },
    { rank: 2, name: 'ABC', score: SHORT.score, wave: SHORT.wave },
  ]);
  const logs = readdirSync(join(dir, 'logs', TODAY));
  assert.equal(logs.length, 2);
  for (const f of logs) assert.equal(verifyFile(join(dir, 'logs', TODAY, f)).match, true);
});

test('only the best run per name per day is kept', async (t) => {
  const { dir, post, top } = await board(t);
  await post({ name: 'ABC', log: SHORT });
  assert.equal((await post({ name: 'abc', log: LONG })).rank, 1);
  const again = await post({ name: 'ABC', log: SHORT });
  assert.deepEqual([again.score, again.rank], [SHORT.score, 1]);
  assert.deepEqual(await top(), [{ rank: 1, name: 'ABC', score: LONG.score, wave: LONG.wave }]);
  assert.equal(readdirSync(join(dir, 'logs', TODAY)).length, 1, 'the beaten log is removed');
});

test('the same run cannot go on the board under a second name', async (t) => {
  const { post, top } = await board(t);
  await post({ name: 'ABC', log: SHORT });
  const r = await post({ name: 'XYZ', log: { ...SHORT, date: 'reordered', score: 1 } });
  assert.equal(r.status, 409);
  assert.match(r.error, /already on the board under another name/);
  assert.equal((await top()).length, 1);
});

test('a full day drops its lowest run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tugline-store-'));
  try {
    const store = createStore(dir, { maxPerDay: 2 });
    const add = (name, score) => store.submit(TODAY, { key: name, name, score, wave: 1, result: 'dead', log: { seed: name, n: score, data: '', actions: [] } });
    assert.equal(add('AAA', 10), 1);
    assert.equal(add('BBB', 30), 1);
    assert.equal(add('CCC', 5), null);
    assert.equal(add('DDD', 20), 2);
    assert.deepEqual(store.top(TODAY).map((e) => e.name), ['BBB', 'DDD']);
    assert.equal(readdirSync(join(dir, 'logs', TODAY)).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dates: today or yesterday somewhere on Earth', () => {
  assert.deepEqual(openDates(clock()), ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.deepEqual(openDates(new Date('2026-12-21T11:00:00Z')), ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
});

test('refusals are plain English and nothing reaches the board', async (t) => {
  const { post, top, url } = await board(t);
  const refuses = async (body, error, status = 400) => {
    const r = await post(body);
    assert.equal(r.ok, false);
    assert.equal(r.status, status, r.error);
    assert.match(r.error, error);
  };
  const run = (change) => ({ name: 'ABC', log: { ...SHORT, ...change } });
  await refuses('{nope', /not valid JSON/);
  await refuses('null', /Initials/);
  for (const name of [undefined, 'AB', 'ABCD', 'A1C', 'ÅBC', 7]) await refuses({ name, log: SHORT }, /Initials/);
  await refuses({ name: 'ABC' }, /missing/);
  await refuses(run({ sim: -1 }), /different version/);
  await refuses(run({ v: 2 }), /different version/);
  await refuses(run({ seed: '2026-12-01' }), /today's or yesterday's/);
  await refuses(run({ seed: '2026-12-23' }), /today's or yesterday's/);
  await refuses(run({ seed: 'anything' }), /today's or yesterday's/);
  await refuses({ name: 'ABC', log: botRun(600, { quick: true }) }, /Quick/);
  await refuses(run({ endless: true }), /Endless/);
  await refuses(run({ tuned: true }), /tuned/);
  await refuses(run({ actions: [[0, 'continue']] }), /Keep going/);
  await refuses(run({ actions: Array(100).fill([0, 'pick', 0]) }), /too many actions/);
  await refuses({ name: 'ABC', log: botRun(600, {}, { abandon: false }) }, /not finished/);
  await refuses(run({ n: SHORT.n + 1 }), /incomplete or damaged/);
  await refuses('x'.repeat(MAX_REPLAY_BYTES + 1), /too big/, 413);
  assert.equal((await fetch(`${url}/api/board?date=../x`)).status, 400);
  assert.deepEqual(await top(), []);
});

test('a huge tick count is refused without simulating', async (t) => {
  let simulated = 0;
  const { post } = await board(t, { verify: async () => ++simulated });
  for (const n of [MAX_TICKS + 1, 1e12]) {
    const r = await post({ name: 'ABC', log: { ...SHORT, n } });
    assert.match(r.error, /too long/);
  }
  assert.equal(simulated, 0);
});

test('submissions are rate-limited per address; X-Forwarded-For counts only behind a trusted proxy', async (t) => {
  const direct = await board(t, { rate: 2 });
  const from = (b, ip) => b.post('{', { 'x-forwarded-for': ip }).then((r) => r.status);
  assert.deepEqual([await from(direct, '1.1.1.1'), await from(direct, '2.2.2.2'), await from(direct, '3.3.3.3')], [400, 400, 429]);
  const proxied = await board(t, { rate: 1, trustProxy: true });
  assert.equal(await from(proxied, '1.1.1.1'), 400);
  assert.equal(await from(proxied, '2.2.2.2'), 400);
  assert.equal(await from(proxied, '9.9.9.9, 1.1.1.1'), 429, 'a made-up earlier hop does not dodge the limit');
});

test('CORS allows the arcade and local dev, and nothing else', async (t) => {
  const { url, post } = await board(t);
  const allow = async (origin) => (await fetch(`${url}/api/health`, { headers: { origin } })).headers.get('access-control-allow-origin');
  for (const o of ['https://tugline.play.danielstephenson.dev', 'http://127.0.0.1:5173']) assert.equal(await allow(o), o);
  for (const o of ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://127.0.0.1:80.evil.example']) assert.equal(await allow(o), null);
  assert.equal((await post({ name: 'ABC', log: SHORT }, { origin: 'https://evil.example' })).status, 403);
  const pre = await fetch(`${url}/api/runs`, { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:5173' } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /content-type/);
});

test('a slow verification is cut off, and a full queue is turned away', async () => {
  const log = checkLog(LONG, openDates(clock()));
  const verify = createVerifier({ timeoutMs: 1, maxQueue: 1 });
  const slow = verify(log);
  await assert.rejects(verify(log), BusyError);
  await assert.rejects(slow, /took too long/);
  await assert.rejects(verify(log), /took too long/, 'the queue frees up');
});
