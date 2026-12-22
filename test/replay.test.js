import test from 'node:test';
import assert from 'node:assert/strict';
import { step } from '../src/sim/world.js';
import { pickUpgrade, abandonRun } from '../src/game/run.js';
import { createRecorder, createPlayer, quantize, replayHeadless, replayWorld, REPLAY_VERSION } from '../src/game/replay.js';

/** A rough bot (like tools/run-bot.mjs) playing a recorded run; it picks cards a few ticks late, like a person. */
function playRecorded(meta, { maxTicks = 120 * 240, pickDelay = 37, grabEvery = 0, abandonAt = 0 } = {}) {
  const rec = createRecorder(meta);
  const w = replayWorld(meta);
  const dt = 1 / w.p.hz;
  let pickIn = -1;
  let k = 0;
  while (k < maxTicks && w.run.phase !== 'over') {
    if (w.run.phase === 'pick') {
      if (pickIn < 0) pickIn = pickDelay;
      else if (pickIn-- === 0) {
        const i = k % 3;
        rec.action('pick', i); // between ticks, as the UI does
        pickUpgrade(w, i);
        pickIn = -1;
      }
    }
    if (abandonAt && k === abandonAt) {
      rec.action('abandon');
      abandonRun(w);
      break;
    }
    const live = w.enemies.filter((e) => !e.dead);
    const dist = (e) => Math.hypot(e.x - w.ship.x, e.y - w.ship.y);
    const e = live.sort((a, b) => dist(a) - dist(b))[0];
    const a = k * dt * 2.4;
    const raw = { ox: (e ? e.x : 0) * 0.9 + Math.cos(a) * 6 - w.ship.x, oy: (e ? e.y : 0) * 0.9 + Math.sin(a) * 6 - w.ship.y, reel: Math.sin(k / 50), grab: grabEvery > 0 && k % grabEvery === 0 };
    const q = quantize(raw);
    rec.input(q);
    step(w, q, dt);
    w.events.length = 0;
    k++;
  }
  return { w, log: rec.log() };
}

const same = (a, b) => {
  assert.equal(b.world.t, a.t);
  assert.equal(b.world.ship.x, a.ship.x);
  assert.equal(b.world.ship.y, a.ship.y);
  assert.equal(b.world.head.x, a.head.x);
  assert.equal(b.world.score, a.score);
  assert.equal(b.world.run.wave, a.run.wave);
  assert.deepEqual(b.world.run.picks, a.run.picks);
  assert.equal(b.world.enemies.length, a.enemies.length);
};

test('a recorded quick run replays to exactly the same world: positions, score, wave and picks', () => {
  const { w, log } = playRecorded({ seed: 'replay-a', quick: true }, { grabEvery: 97 });
  assert.ok(w.run.picks.length >= 2, `the bot should clear a few waves (picks: ${w.run.picks})`);
  assert.equal(log.v, REPLAY_VERSION);
  same(w, replayHeadless(log));
});

test('a full-length daily run (cut off after two minutes) replays exactly', () => {
  const { w, log } = playRecorded({ seed: '2026-12-21' }, { maxTicks: 120 * 120 });
  same(w, replayHeadless(log));
});

test('End run is recorded and replayed at the same tick', () => {
  const { w, log } = playRecorded({ seed: 'replay-b', quick: true }, { abandonAt: 900 });
  assert.equal(w.run.phase, 'over');
  const r = replayHeadless(log);
  assert.equal(r.result, 'dead');
  assert.equal(r.ticks, 900);
  same(w, r);
});

test('the log compresses runs of identical input and survives JSON', () => {
  const rec = createRecorder({ seed: 's' });
  for (let i = 0; i < 500; i++) rec.input(quantize({ ox: 1.2345, oy: -2, reel: 0.5 }));
  rec.input(quantize({ ox: 1.2345, oy: -2, reel: 0.5, grab: true }));
  rec.input(quantize({ ox: 1.2345, oy: -2, reel: 0.5 }));
  const log = JSON.parse(JSON.stringify(rec.log()));
  assert.equal(log.n, 502);
  assert.ok(log.data.length < 40, `three rows pack small (${log.data.length} chars)`); // 500 alike, the grab tick, one more
  const pl = createPlayer(log);
  let grabs = 0;
  let count = 0;
  for (let inp; (inp = pl.next()); count++) {
    if (inp.grab) grabs++;
    assert.equal(inp.ox, quantize({ ox: 1.2345 }).ox);
  }
  assert.equal(count, 502);
  assert.equal(grabs, 1);
});

test('quantize snaps to the log grid and clamps reel', () => {
  const q = quantize({ ox: 0.12345678, oy: -3.3333333, reel: 4 });
  assert.equal(q.ox * 128, Math.round(q.ox * 128));
  assert.equal(q.reel, 1);
  assert.deepEqual(quantize(q), q, 'quantizing twice changes nothing');
});

test('the player says whether a Keep going is still to come', () => {
  const rec = createRecorder({ seed: 's' });
  rec.input(quantize({}));
  rec.action('continue');
  rec.input(quantize({}));
  const pl = createPlayer(rec.log());
  assert.equal(pl.continues, true);
  assert.equal(pl.continuing, true);
  pl.next();
  pl.due();
  assert.equal(pl.continuing, false);
});
