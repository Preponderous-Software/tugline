import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { step } from '../src/sim/world.js';
import { abandonRun } from '../src/game/run.js';
import { createRecorder, quantize, replayWorld, parseReplay, MAX_REPLAY_BYTES, REPLAY_VERSION } from '../src/game/replay.js';
import { main, verifyFile } from '../tools/verify-run.mjs';

/** A short recorded bot run that ends with End run, as the game would save it. */
function botRun() {
  const meta = { seed: 'verify', quick: true, endless: false };
  const rec = createRecorder(meta);
  const w = replayWorld(meta);
  const dt = 1 / w.p.hz;
  for (let k = 0; k < 2400 && w.run.phase === 'fight'; k++) {
    const e = w.enemies.find((x) => !x.dead);
    const a = k * dt * 2.4;
    const q = quantize({ ox: (e ? e.x : 0) + Math.cos(a) * 6 - w.ship.x, oy: (e ? e.y : 0) + Math.sin(a) * 6 - w.ship.y, reel: Math.sin(k / 50) });
    rec.input(q);
    step(w, q, dt);
    w.events.length = 0;
  }
  if (w.run.phase !== 'over') {
    rec.action('abandon');
    abandonRun(w);
  }
  return rec.log({ score: w.run.score, result: w.run.result, wave: w.run.wave });
}

test('the verifier re-simulates a saved run: the real score matches, a tampered one does not', () => {
  const log = botRun();
  const dir = mkdtempSync(join(tmpdir(), 'tugline-verify-'));
  try {
    const good = join(dir, 'good.json');
    const bad = join(dir, 'bad.json');
    const junk = join(dir, 'junk.json');
    writeFileSync(good, JSON.stringify(log));
    writeFileSync(bad, JSON.stringify({ ...log, score: log.score + 1000 }));
    writeFileSync(junk, '{nope');
    const r = verifyFile(good);
    assert.equal(r.match, true);
    assert.equal(r.score, log.score);
    assert.equal(r.wave, log.wave);
    const lines = [];
    const run = (f) => main([f], (s) => lines.push(s));
    assert.equal(run(good), 0);
    assert.equal(run(bad), 1);
    assert.match(lines.at(-1), /MISMATCH/);
    assert.equal(run(junk), 2);
    assert.equal(run(join(dir, 'missing.json')), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseReplay refuses files that are not usable replays', () => {
  const log = botRun();
  assert.deepEqual(parseReplay(JSON.stringify(log)), log);
  const refuses = (text, why) => assert.throws(() => parseReplay(text), why);
  refuses('not json', /not valid JSON/);
  refuses('[1,2]', /not a Tugline replay/);
  refuses('null', /not a Tugline replay/);
  refuses('x'.repeat(MAX_REPLAY_BYTES + 1), /too big/);
  refuses(JSON.stringify({ ...log, v: REPLAY_VERSION + 1 }), /different version/);
  for (const broken of [{ seed: undefined }, { n: log.n + 1 }, { n: 1e12 }, { data: '!!!' }, { data: undefined }, { score: 'a' }, { actions: {} }, { actions: [[0, 'cheat']] }, { actions: [[0, 'pick', -1]] }]) {
    refuses(JSON.stringify({ ...log, ...broken }), /incomplete or damaged/);
  }
});

test('a replay from other physics, or over the size cap in bytes, is refused', async () => {
  const { parseReplay, SIM_VERSION, MAX_REPLAY_BYTES } = await import('../src/game/replay.js');
  const base = { v: 1, sim: SIM_VERSION + 1, seed: 's', n: 1, data: '', score: 0, actions: [] };
  assert.throws(() => parseReplay(JSON.stringify(base)), /different version of the game/);
  const wide = 'é'.repeat(Math.ceil(MAX_REPLAY_BYTES / 2) + 1); // fewer characters than the cap, more bytes
  assert.throws(() => parseReplay(wide), /too big/);
});
