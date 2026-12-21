import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { installEnemies, spawnEnemy, damageEnemy, WRECKAGE, ENEMY_TYPES } from '../src/sim/enemies.js';
import { spawnWreck, wreckBlink, burst } from '../src/sim/debris.js';

const dt = 1 / DEFAULTS.hz;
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
const smash = (w, type, x = 8, y = 0) => {
  const e = spawnEnemy(w, type, x, y);
  damageEnemy(w, e, 10000, { credit: false });
  return e;
};
const wrecks = (w) => w.debris.filter((d) => d.wreck);

test('Each enemy type breaks into its own salvage', () => {
  for (const type of ['skiff', 'turret', 'rival', 'boss']) {
    const w = world();
    smash(w, type);
    const kinds = wrecks(w).map((d) => d.kind);
    const want = [...WRECKAGE[type], ...(ENEMY_TYPES[type].flail ? ['head'] : [])];
    assert.deepEqual(kinds, want, type);
  }
});

test('Mines leave nothing behind', () => {
  const w = world();
  smash(w, 'mine');
  assert.equal(wrecks(w).length, 0);
});

test("A rival's loose head keeps its mass and size; the Breaker's is heavier", () => {
  const w = world();
  smash(w, 'rival');
  const head = wrecks(w).find((d) => d.kind === 'head');
  assert.equal(head.m, ENEMY_TYPES.rival.flail.head);
  assert.equal(head.r, ENEMY_TYPES.rival.flail.headR);
  const b = world();
  smash(b, 'boss');
  const bh = wrecks(b).find((d) => d.kind === 'head');
  assert.equal(bh.m, ENEMY_TYPES.boss.flail.head);
  assert.equal(bh.label, "Breaker's head");
});

test('Wreckage scatters outward and breaks the same way every time', () => {
  const pos = () => {
    const w = world();
    const e = smash(w, 'skiff');
    run(w, still, 0.5);
    return { e, ds: wrecks(w).map((d) => [d.x, d.y]) };
  };
  const a = pos();
  const b = pos();
  assert.deepEqual(a.ds, b.ds);
  for (const [x, y] of a.ds) assert.ok(Math.hypot(x - a.e.x, y - a.e.y) > a.e.r, 'piece did not move out');
});

test('Wreckage can be grabbed like any salvage', () => {
  const w = world();
  const d = spawnWreck(w, 'barrel', w.head.x + w.head.r + 0.8 + 0.2, w.head.y, 0, 0);
  step(w, still, dt);
  assert.equal(w.grab.target, d);
  step(w, press, dt);
  assert.equal(w.grab.held, d);
});

test('Loose wreckage blinks, then is gone; held wreckage keeps', () => {
  const w = world();
  const loose = spawnWreck(w, 'plate', -6, 4, 0, 0);
  run(w, still, w.p.wreckLife - w.p.wreckFade + 0.5);
  assert.ok(w.debris.includes(loose));
  assert.ok(loose.life < w.p.wreckFade);
  const blinks = new Set();
  for (let i = 0; i < 30; i++) {
    step(w, still, dt);
    blinks.add(wreckBlink(loose, w.p.wreckFade));
  }
  assert.deepEqual([...blinks].sort(), [false, true]);
  run(w, still, w.p.wreckFade);
  assert.ok(!w.debris.includes(loose));

  const k = world();
  const held = spawnWreck(k, 'plate', k.head.x + k.head.r + 0.6, k.head.y, 0, 0);
  step(k, press, dt);
  assert.equal(k.grab.held, held);
  run(k, still, k.p.wreckLife + 1);
  assert.ok(k.debris.includes(held), 'held wreckage vanished');
});

test('Past the cap, the oldest loose wreckage starts fading', () => {
  const w = world();
  const first = [];
  for (let i = 0; i < w.p.wreckCap; i++) first.push(spawnWreck(w, 'plate', -10 + i, -8, 0, 0));
  assert.ok(first.every((d) => d.life === w.p.wreckLife));
  spawnWreck(w, 'plate', 0, 8, 0, 0);
  assert.equal(first[0].life, w.p.wreckFade);
  assert.equal(first[1].life, w.p.wreckLife);
});

test('A burst wreck fuel tank is gone for good, not respawned', () => {
  const w = world();
  const tank = spawnWreck(w, 'tank', -6, 4, 0, 0);
  burst(w, tank, dt / w.p.substeps);
  step(w, still, dt);
  assert.ok(!w.debris.includes(tank));
});

test('Sandbox salvage never expires', () => {
  const w = createWorld();
  const n = w.debris.length;
  run(w, still, w.p.wreckLife + 1);
  assert.equal(w.debris.length, n);
  assert.ok(w.debris.every((d) => !d.wreck));
});
