import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFx, update } from '../src/fx.js';
import { createWorld } from '../src/sim/world.js';

test('screen shake follows trauma, and is off when the player asked for reduced motion', () => {
  const w = createWorld();
  const fx = createFx();
  fx.trauma = 1;
  let moved = false;
  for (let i = 0; i < 10; i++) {
    update(fx, w, 1 / 60);
    if (fx.shake.x || fx.shake.y) moved = true;
  }
  assert.ok(moved, 'a hit shakes the screen');
  const calm = createFx();
  calm.calm = true;
  calm.trauma = 1;
  for (let i = 0; i < 10; i++) {
    update(calm, w, 1 / 60);
    assert.ok(!calm.shake.x);
    assert.ok(!calm.shake.y);
  }
  assert.ok(calm.trauma < 1, 'trauma still decays, so turning the setting off later does not unleash a stored shake');
});
