import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { gravityAccel, WELL_SPOTS } from '../src/sim/gravity.js';
import { substepEnemies } from '../src/sim/enemies.js';

const dt = 1 / DEFAULTS.hz;
const well = WELL_SPOTS[0];

test('there is one well, inside the arena', () => {
  const w = createWorld();
  assert.equal(w.wells.length, 1);
  assert.ok(Math.hypot(w.wells[0].x, w.wells[0].y) < DEFAULTS.arenaRadius - 3);
});

test('gravity points at the well and falls off with distance', () => {
  const w = createWorld();
  for (const [ox, oy] of [[6, 0], [-4, 3], [0, -7], [2.5, 2.5]]) {
    const g = gravityAccel(w, well.x + ox, well.y + oy);
    const m = Math.hypot(g.x, g.y);
    assert.ok(m > 0);
    // Unit vector of the pull is opposite to the offset from the well.
    assert.ok(Math.abs(g.x / m + ox / Math.hypot(ox, oy)) < 1e-9);
    assert.ok(Math.abs(g.y / m + oy / Math.hypot(ox, oy)) < 1e-9);
  }
  const near = gravityAccel(w, well.x + 4, well.y);
  const far = gravityAccel(w, well.x + 12, well.y);
  assert.ok(Math.hypot(near.x, near.y) > 4 * Math.hypot(far.x, far.y));
});

test('gravity is capped near the core and finite at its centre', () => {
  const w = createWorld({ wellStrength: 10000 });
  for (const d of [0, 0.01, 0.5, 2]) {
    const g = gravityAccel(w, well.x + d, well.y);
    const m = Math.hypot(g.x, g.y);
    assert.ok(Number.isFinite(m));
    assert.ok(m <= DEFAULTS.wellAccelMax + 1e-9, `d=${d} a=${m}`);
  }
});

test('gravity is zero when the strength is 0', () => {
  const w = createWorld({ wellStrength: 0 });
  const g = gravityAccel(w, well.x + 3, well.y + 1);
  assert.equal(g.x, 0);
  assert.equal(g.y, 0);
});

/** A free head flying past the well: the chain is made so long it never goes taut. */
function flyby(wellStrength) {
  const w = createWorld({ wellStrength, chainLength: 1000, reelMax: 1000 });
  w.dummies = [];
  w.spinners = [];
  // Every link and the head start together, 5 m left of the well, moving up past it.
  const sx = well.x - 5;
  const sy = well.y + 4;
  for (const b of w.nodes.slice(1)) {
    b.x = sx;
    b.y = sy;
    b.px = sx;
    b.py = sy + (8 * dt) / DEFAULTS.substeps; // 8 m/s in -y (Verlet velocity is per substep)
  }
  for (let i = 0; i < Math.round(1 / dt); i++) step(w, { ox: 0, oy: 0, reel: 0 }, dt);
  return w.head;
}

test('a released head curves toward the well', () => {
  const free = flyby(0);
  const bent = flyby(DEFAULTS.wellStrength);
  // Without the well it flies straight: no sideways drift.
  assert.ok(Math.abs(free.x - (well.x - 5)) < 1e-6);
  // With it, the head is pulled toward the well (+x) and ends up closer to it.
  assert.ok(bent.x > free.x + 0.5, `bent.x ${bent.x} free.x ${free.x}`);
  assert.ok(Math.hypot(bent.x - well.x, bent.y - well.y) < Math.hypot(free.x - well.x, free.y - well.y));
});

test('the sim stays deterministic with the well on', () => {
  const run = () => {
    const w = createWorld({ wellStrength: 150 });
    for (let i = 0; i < 1200; i++) {
      const a = i * 0.01;
      step(w, { ox: Math.cos(a) * 6, oy: Math.sin(a) * 6, reel: i % 400 < 100 ? 1 : 0 }, dt);
    }
    return JSON.stringify([w.ship, w.head, w.stats, w.len]);
  };
  assert.equal(run(), run());
});

test('the twin head is bent by the well like the main head', async () => {
  const { addTwinHead } = await import('../src/sim/enemies.js');
  const run = (wellStrength) => {
    const w = createWorld({ wellStrength, chainLength: 1000, reelMax: 1000 });
    w.dummies = [];
    w.spinners = [];
    w.enemies = [];
    w.shots = [];
    const fl = addTwinHead(w);
    fl.len = 1000; // never taut
    const sx = well.x - 5;
    const sy = well.y + 4;
    for (const b of fl.nodes.slice(1)) {
      b.x = sx;
      b.y = sy;
      b.px = sx;
      b.py = sy + (8 * dt) / DEFAULTS.substeps;
    }
    for (let i = 0; i < Math.round(1 / dt); i++) {
      for (let s = 0; s < DEFAULTS.substeps; s++) substepEnemies(w, dt / DEFAULTS.substeps);
    }
    return fl.head;
  };
  const free = run(0);
  const bent = run(DEFAULTS.wellStrength);
  assert.ok(Math.abs(free.x - (well.x - 5)) < 1e-6);
  assert.ok(bent.x > free.x + 0.5, `bent.x ${bent.x} free.x ${free.x}`);
});
