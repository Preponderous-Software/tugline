// The play milestones the arcade counts: each at its moment and not before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { milestoneFor, watchReached } from '../src/reached.js';
import { createWorld } from '../src/sim/world.js';
import { createRun, startRun } from '../src/game/run.js';

function listen(run) {
  const got = [];
  globalThis.window = new EventTarget();
  window.addEventListener('arcade:reached', (e) => got.push(e.detail));
  try {
    run();
  } finally {
    delete globalThis.window;
  }
  return got;
}

test('hits, waves, the boss and a win map to milestones', () => {
  const w = {};
  const events = [
    { type: 'wave', n: 1, boss: false },
    { type: 'hit' },
    { type: 'hit' },
    { type: 'cleared', n: 1 },
    { type: 'cleared', n: 2 },
    { type: 'cleared', n: 4 },
    { type: 'wave', n: 8, boss: true },
    { type: 'over', won: true },
  ];
  assert.deepEqual(listen(() => watchReached(w, events)), ['first-hit', 'first-wave-cleared', 'fourth-wave-cleared', 'boss-wave', 'run-won']);
  assert.equal(milestoneFor({}, { type: 'over', won: false }), null);
});

test('a watched replay and a versus match announce nothing', () => {
  for (const world of [{ replay: {} }, { versus: {} }]) {
    assert.deepEqual(listen(() => watchReached(world, [{ type: 'hit' }, { type: 'over', won: true }])), []);
  }
});

test('starting a real run announces nothing and leaves the world as it was', () => {
  const w = createWorld();
  startRun(w, createRun('t'));
  const before = JSON.stringify(w.events);
  assert.deepEqual(listen(() => watchReached(w, w.events)), []);
  assert.equal(JSON.stringify(w.events), before);
});
