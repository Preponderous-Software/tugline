import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { hyp, sin, cos, atan2 } from '../src/sim/detmath.js';
import { createWorld, step } from '../src/sim/world.js';
import { createRun, startRun, pickUpgrade, hashSeed } from '../src/game/run.js';

test('detmath matches Math to within 1e-12', () => {
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), `${what}: ${a} vs ${b}`);
  for (let i = -20000; i <= 20000; i++) {
    for (const x of [i * 0.000685, i * 0.0685, i * 6.85]) {
      near(sin(x), Math.sin(x), `sin(${x})`);
      near(cos(x), Math.cos(x), `cos(${x})`);
    }
  }
  // Every direction, at radii from tiny to huge, plus points straddling the reduction intervals.
  const values = [0, -0, 1e-9, 0.3, 0.4375, 0.6875, 1, 1.1875, 2.4375, 7, 40, 1e9, Infinity];
  for (const v of values) values.includes(-v) || values.push(-v);
  for (const y of values) {
    for (const x of values) {
      const want = Math.atan2(y, x);
      if (want === 0) assert.ok(Object.is(atan2(y, x), want), `atan2(${y}, ${x}) sign of zero`);
      else near(atan2(y, x), want, `atan2(${y}, ${x})`);
      if (Number.isFinite(x) && Number.isFinite(y)) near(hyp(x, y), Math.hypot(x, y), `hyp(${x}, ${y})`);
    }
  }
  for (let i = 0; i < 20000; i++) {
    const a = i * 0.000314159;
    for (const r of [0.001, 1, 500]) {
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      near(atan2(y, x), Math.atan2(y, x), `atan2 at angle ${a}`);
    }
  }
  for (const bad of [NaN, Infinity, -Infinity]) assert.ok(Number.isNaN(sin(bad)) && Number.isNaN(cos(bad)));
  assert.ok(Number.isNaN(atan2(NaN, 1)) && Number.isNaN(atan2(1, NaN)));
});

/** A fixed input script: circles around the nearest enemy, reeling and grabbing now and then. */
function scriptedRun(seed, ticks, opts) {
  const w = createWorld();
  const run = createRun(seed, opts);
  startRun(w, run);
  for (let i = 0; i < ticks && run.phase !== 'over'; i++) {
    let target = null;
    let best = Infinity;
    for (const e of w.enemies) {
      if (e.dead) continue;
      const d = hyp(e.x - w.ship.x, e.y - w.ship.y);
      if (d < best) [target, best] = [e, d];
    }
    const a = i * 0.02;
    step(w, {
      ox: (target ? target.x * 0.9 : 0) + cos(a) * 6 - w.ship.x,
      oy: (target ? target.y * 0.9 : 0) + sin(a) * 6 - w.ship.y,
      reel: i % 600 < 90 ? 1 : i % 600 < 180 ? -1 : 0,
      grab: i % 450 === 449,
    });
    if (run.phase === 'pick') pickUpgrade(w, 0);
    w.events.length = 0;
  }
  return w;
}

const snapshot = (w) =>
  JSON.stringify([w.t, w.score, w.run.wave, w.run.picks, w.ship, w.nodes, w.enemies, w.shots, w.debris, w.stats]);

test('the same seeded run stepped twice gives identical state', () => {
  const a = scriptedRun('twice', 6000, { quick: true });
  const b = scriptedRun('twice', 6000, { quick: true });
  assert.equal(snapshot(a), snapshot(b));
});

// If this fails, the sim no longer replays old runs. After a deliberate change to the physics, waves or
// upgrades, copy the new values from the failure. If nothing like that changed, something is not deterministic.
test('golden run: a fixed scripted run ends in exactly the recorded state', () => {
  const got = ['golden-quick', 'golden-endless'].map((seed, i) => {
    const w = scriptedRun(seed, 12000, i ? { endless: true } : { quick: true });
    const state = [w.ship.x, w.ship.y, w.head.x, w.head.y, w.score, w.run.wave, w.enemies.filter((e) => !e.dead).length];
    return { hash: hashSeed(state.join(',')), wave: w.run.wave, score: Math.round(w.score) };
  });
  assert.deepEqual(got, GOLDEN);
});

const GOLDEN = [
  { hash: 3288987226, wave: 1, score: 8 },
  { hash: 1140538338, wave: 2, score: 92 },
];

test('sim and game code use only Math functions that round the same in every engine', () => {
  const exact = new Set(['abs', 'ceil', 'floor', 'fround', 'imul', 'max', 'min', 'round', 'sign', 'sqrt', 'trunc', 'PI']);
  for (const dir of ['../src/sim/', '../src/game/']) {
    const url = new URL(dir, import.meta.url);
    for (const file of readdirSync(url, { recursive: true }).filter((f) => f.endsWith('.js'))) {
      const code = readFileSync(new URL(file, url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      const bad = [...code.matchAll(/\bMath\s*(?:\.\s*(\w+)|\[)/g)].filter((m) => !exact.has(m[1])).map((m) => m[0]);
      assert.deepEqual(bad, [], `${dir}${file}: use src/sim/detmath.js`);
      assert.doesNotMatch(code, /\*\*/, `${dir}${file}: ** is not exact in every engine, multiply instead`);
    }
  }
});
