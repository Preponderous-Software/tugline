import test from 'node:test';
import assert from 'node:assert/strict';
import { allowClank, isMuted, setMuted } from '../src/audio.js';

test('clanks are capped at three per tenth of a second', () => {
  const recent = [];
  assert.deepEqual([0, 0, 0.01, 0.02].map((t) => allowClank(recent, t)), [true, true, true, false]);
  assert.equal(allowClank(recent, 0.11), true);
});

test('mute can be switched without storage or an audio context', () => {
  setMuted(true);
  assert.equal(isMuted(), true);
  setMuted(false);
  assert.equal(isMuted(), false);
});
