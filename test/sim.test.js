import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, velocity, applyParam } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { impactDamage, hitstopMs, thrustForce, clampOffset } from '../src/sim/rules.js';

const dt = 1 / DEFAULTS.hz;
const run = (w, input, seconds) => {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) step(w, typeof input === 'function' ? input(w, i) : input, dt);
};
/** Steer in a circle around the arena centre: the usual wind-up motion. */
const circle = (radius, speed) => (w) => {
  const a = Math.atan2(w.ship.y, w.ship.x) + speed;
  return { ox: Math.cos(a) * radius - w.ship.x, oy: Math.sin(a) * radius - w.ship.y };
};
const emptyArena = () => {
  const w = createWorld();
  w.dummies = [];
  w.spinners = [];
  return w;
};

test('damage: nothing below the threshold, about 29 for a 20 m/s hit with a 0.6 kg head', () => {
  assert.equal(impactDamage(0.6, 5, DEFAULTS), 0);
  assert.ok(Math.abs(impactDamage(0.6, 20, DEFAULTS) - 29.4) < 1e-9);
  assert.equal(impactDamage(0.6, 200, DEFAULTS), DEFAULTS.dmgMax);
});

test('hitstop grows with damage and is capped', () => {
  assert.equal(hitstopMs(0, DEFAULTS), 0);
  assert.equal(hitstopMs(10, DEFAULTS), 60);
  assert.equal(hitstopMs(60, DEFAULTS), DEFAULTS.hitstopMax);
});

test('thrust is capped and pulls toward the offset', () => {
  const f = thrustForce(8, 0, 0, 0, DEFAULTS);
  assert.ok(Math.abs(Math.hypot(f.x, f.y) - DEFAULTS.thrustMax) < 1e-9);
  assert.ok(f.x > 0);
  const o = clampOffset(30, 40, 8);
  assert.ok(Math.abs(Math.hypot(o.x, o.y) - 8) < 1e-9);
});

test('the chain never stretches past its length', () => {
  const w = emptyArena();
  let worst = 0;
  run(w, (w2) => {
    const s = Math.hypot(w2.head.x - w2.ship.x, w2.head.y - w2.ship.y);
    worst = Math.max(worst, s - w2.len);
    return circle(10, 0.6)(w2);
  }, 6);
  assert.ok(worst < 0.15, `chain stretched by ${worst.toFixed(3)} m`);
});

test('the ship flies to a fixed target and settles there', () => {
  const w = emptyArena();
  run(w, (w2) => ({ ox: 6 - w2.ship.x, oy: 3 - w2.ship.y }), 8);
  assert.ok(Math.hypot(w.ship.x - 6, w.ship.y - 3) < 0.6, `ship at ${w.ship.x.toFixed(2)},${w.ship.y.toFixed(2)}`);
});

test('two-way coupling: a swinging head drags the ship', () => {
  // Hold the steering target on the ship itself and give the head a sideways shove.
  const w = emptyArena();
  const h = dt / w.p.substeps;
  w.head.px = w.head.x;
  w.head.py = w.head.y - 15 * h;
  run(w, (w2) => ({ ox: 0, oy: 0 }), 0.5);
  assert.ok(Math.hypot(w.ship.x, w.ship.y) > 0.2, 'ship did not move');
});

test('reeling in mid-spin speeds the head up (figure-skater effect)', () => {
  const spin = () => {
    const w = emptyArena();
    w.len = w.p.reelMax;
    // Park the ship and spin the head around it.
    const h = dt / w.p.substeps;
    const n = w.nodes.length - 1;
    w.nodes.forEach((b, i) => {
      const r = (w.len * i) / n;
      b.x = r; b.y = 0;
      b.px = r; b.py = -r * 2 * h;
    });
    w.ship.px = w.ship.x; w.ship.py = w.ship.y;
    return w;
  };
  const tangential = (w) => {
    const h = dt / w.p.substeps;
    const v = velocity(w.head, h);
    const rx = w.head.x - w.ship.x, ry = w.head.y - w.ship.y;
    const r = Math.hypot(rx, ry);
    return Math.abs((rx * v.y - ry * v.x) / r);
  };
  const hold = spin();
  const reel = spin();
  run(hold, { ox: 0, oy: 0, reel: 0 }, 1.5);
  run(reel, { ox: 0, oy: 0, reel: 1 }, 1.5);
  assert.ok(reel.len < hold.len - 1, 'chain did not shorten');
  assert.ok(tangential(reel) > tangential(hold) * 1.25, `reeled ${tangential(reel).toFixed(2)} vs held ${tangential(hold).toFixed(2)}`);
});

test('swinging at a hulk scores hits, knocks it back and triggers hitstop', () => {
  const w = createWorld();
  w.spinners = [];
  let hitstops = 0;
  run(w, (w2) => {
    if (w2.hitstop > 0) hitstops++;
    return circle(9, 0.9)(w2);
  }, 20);
  assert.ok(w.stats.hits > 0, 'no hits');
  assert.ok(w.stats.best > 0);
  assert.ok(hitstops > 0, 'no hitstop');
});

test('a fast head-on clash with the sparring head is a parry: no damage, both stunned', () => {
  const w = createWorld();
  w.dummies = [];
  const sp = w.spinners[0];
  sp.stun = 1e9; // hold the sparring head still so the setup is exact
  const h = dt / w.p.substeps;
  // Approach from the far side of the post: our head just right of the sparring head, moving left at 20 m/s.
  w.head.x = sp.head.x + 1.3; w.head.y = sp.head.y;
  w.ship.x = w.ship.px = w.head.x + 3; w.ship.y = w.ship.py = w.head.y;
  w.nodes.slice(1, -1).forEach((b, i, a) => {
    const t = (i + 1) / (a.length + 1);
    b.x = b.px = w.ship.x - 3 * t; b.y = b.py = w.ship.y;
  });
  w.head.px = w.head.x + 20 * h; w.head.py = w.head.y;
  run(w, { ox: 0, oy: 0 }, 0.1);
  assert.equal(w.stats.parries, 1);
  assert.equal(w.stats.hits, 0);
  assert.ok(w.events.some((e) => e.type === 'parry'));
});

test('a broken hulk respawns at full health', () => {
  const w = createWorld();
  w.spinners = [];
  const d = w.dummies[0];
  d.hp = 1;
  // Any solid hit breaks it; the exact orbit that lands one depends on tuning, so try a few.
  for (const r of [9, 7, 11, 5]) {
    if (w.stats.breaks) break;
    run(w, circle(r, 0.9), 12);
  }
  assert.ok(w.stats.breaks >= 1, 'nothing broke');
  run(w, { ox: 0, oy: 0 }, w.p.dummyRespawn + 0.5);
  assert.ok(w.events.some((e) => e.type === 'respawn'));
});

test('the simulation is deterministic', () => {
  const a = createWorld();
  const b = createWorld();
  run(a, circle(9, 0.7), 5);
  run(b, circle(9, 0.7), 5);
  assert.equal(a.head.x, b.head.x);
  assert.equal(a.stats.total, b.stats.total);
});

test('changing link count rebuilds the chain', () => {
  const w = createWorld();
  applyParam(w, 'links', 12);
  assert.equal(w.nodes.length, 14);
  assert.equal(w.head, w.nodes.at(-1));
  applyParam(w, 'headMass', 1.2);
  assert.equal(w.head.m, 1.2);
});

test("the tug's hit grace counts down per substep and still lasts its stated time", () => {
  const w = emptyArena();
  w.ship.cool = 0.25;
  let ticks = 0;
  while (w.ship.cool > 1e-9) {
    step(w, { ox: 0, oy: 0 }, dt);
    ticks++;
  }
  assert.equal(ticks, Math.round(0.25 / dt));
});
