import test from 'node:test';
import assert from 'node:assert/strict';
import { allowClank, isMuted, setMuted } from '../src/audio.js';

test('clanks are capped at three per tenth of a second', () => {
  const recent = [];
  assert.deepEqual([0, 0, 0.01, 0.02].map((t) => allowClank(recent, t)), [true, true, true, false]);
  assert.equal(allowClank(recent, 0.11), true);
});

test('a turret shot makes a muzzle flash and ignores a missing audio context', async () => {
  const { createFx, onEvent } = await import('../src/fx.js');
  const { playEvent } = await import('../src/audio.js');
  const fx = createFx();
  onEvent(fx, { type: 'shot', id: 'e1', x: 3, y: 4 });
  assert.equal(fx.rings.length, 1);
  assert.ok(fx.sparks.length > 0);
  assert.equal(fx.trauma, 0, 'a shot must not shake the screen');
  playEvent({ type: 'shot', id: 'e1', x: 3, y: 4 }); // no context: silently nothing
});

test('mute can be switched without storage or an audio context', () => {
  setMuted(true);
  assert.equal(isMuted(), true);
  setMuted(false);
  assert.equal(isMuted(), false);
});
