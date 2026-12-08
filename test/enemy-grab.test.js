import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { installEnemies, spawnEnemy, damageEnemy } from '../src/sim/enemies.js';
import { impactDamage } from '../src/sim/rules.js';

const dt = 1 / DEFAULTS.hz;
const h = dt / DEFAULTS.substeps;
const still = { aimX: 0, aimY: 0, reel: 0, grab: false };
const press = { ...still, grab: true };
const run = (w, input, s) => {
  for (let i = 0, n = Math.round(s / dt); i < n; i++) step(w, input, dt);
};
const world = () => {
  const w = createWorld({ thrustMax: 0 });
  w.dummies = [];
  w.spinners = [];
  w.debris = [];
  installEnemies(w);
  return w;
};
/** An enemy just off the head, parked and optionally stunned. */
const near = (w, type, stun) => {
  const e = spawnEnemy(w, type, w.head.x + w.head.r + 0.9 + 0.3, w.head.y);
  e.px = e.x;
  e.py = e.y;
  e.stun = stun;
  return e;
};

test('Grab ignores an enemy that is not stunned', () => {
  const w = world();
  const e = near(w, 'skiff', 0);
  step(w, press, dt);
  assert.equal(w.grab.held, null);
  assert.equal(e.held, false);
});

test('Grab latches a stunned enemy and its mass joins the head', () => {
  const w = world();
  const e = near(w, 'skiff', 0.3);
  step(w, still, dt);
  assert.equal(w.grab.target, e);
  step(w, press, dt);
  assert.equal(w.grab.held, e);
  assert.equal(e.held, true);
  run(w, still, 0.3);
  assert.ok(Math.abs(w.head.m - (DEFAULTS.headMass + e.m)) < 1e-9);
  assert.ok(Math.hypot(e.x - w.head.x, e.y - w.head.y) < 1e-6, 'enemy is not riding the head');
  assert.ok(w.events.some((ev) => ev.type === 'grab' && ev.enemy && ev.kind === 'skiff'));
});

test('mines and the boss cannot be grabbed', () => {
  for (const type of ['mine', 'boss']) {
    const w = world();
    near(w, type, 1);
    step(w, press, dt);
    assert.equal(w.grab.held, null, type);
  }
});

test('a held enemy slips free after the hold time without counting as a throw', () => {
  const w = world();
  const e = near(w, 'skiff', 0.3);
  step(w, press, dt);
  assert.equal(w.grab.held, e);
  run(w, still, 1);
  assert.equal(w.grab.held, e, 'let go too early');
  run(w, still, 0.8);
  assert.equal(w.grab.held, null);
  assert.equal(e.held, false);
  assert.ok(e.stun > 0, 'dazed after slipping free');
  assert.equal(w.stats.throws, 0);
  assert.equal(w.head.m, DEFAULTS.headMass);
  assert.equal(w.head.r, DEFAULTS.headRadius);
});

test('a held enemy that dies is let go cleanly', () => {
  const w = world();
  const e = near(w, 'skiff', 0.3);
  step(w, press, dt);
  damageEnemy(w, e, 1e6, { credit: false });
  run(w, still, 0.3); // past the hitstop
  assert.equal(w.grab.held, null);
  assert.equal(w.head.m, DEFAULTS.headMass);
});

test('a thrown enemy hurts what it hits like thrown salvage, and is not hurt itself', () => {
  const w = world();
  const e = near(w, 'skiff', 0.3);
  const target = spawnEnemy(w, 'turret', 0, 9);
  target.px = target.x;
  target.py = target.y;
  step(w, press, dt);
  assert.equal(w.grab.held, e);
  run(w, still, 0.2);
  step(w, press, dt);
  assert.equal(w.grab.held, null);
  assert.equal(w.stats.throws, 1);
  assert.ok(e.thrown > 0 && e.stun > 0);
  const hpBefore = target.hp;
  const hpRival = e.hp;
  // Aim it: just short of the target, moving at it at 14 m/s.
  e.x = e.px = 0;
  e.y = 9 - target.r - e.r - 0.1;
  e.py = e.y - 14 * h;
  e.ignoreHead = 1;
  run(w, still, 0.3);
  const dealt = hpBefore - target.hp;
  assert.ok(dealt > 0, 'no damage dealt');
  assert.ok(dealt <= impactDamage(e.m, 14, DEFAULTS) + 1e-6, 'more than the salvage formula allows');
  assert.equal(e.hp, hpRival, 'the thrown enemy was hurt by the one it hit');
});

test('grabbing and throwing an enemy is deterministic', () => {
  const go = () => {
    const w = world();
    const e = near(w, 'skiff', 0.3);
    step(w, press, dt);
    run(w, { ...still, aimX: 3, aimY: 2 }, 0.5);
    step(w, press, dt);
    run(w, still, 0.5);
    return [e.x, e.y, w.head.x, w.head.y].map((v) => v.toFixed(9)).join();
  };
  assert.equal(go(), go());
});
