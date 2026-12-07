import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, velocity, applyParam } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { KINDS } from '../src/sim/debris.js';

const dt = 1 / DEFAULTS.hz;
const run = (w, input, seconds) => {
  const n = Math.round(seconds / (1 / w.p.hz));
  for (let i = 0; i < n; i++) step(w, typeof input === 'function' ? input(w, i) : input, 1 / w.p.hz);
};
const still = { ox: 0, oy: 0, reel: 0 };
const press = (w) => step(w, { ...still, grab: true }, 1 / w.p.hz);

/** An arena with nothing in it but the tug and the given debris (by kind). */
function arena(overrides = {}, kinds = []) {
  const w = createWorld(overrides);
  w.dummies = [];
  w.spinners = [];
  w.debris = w.debris.filter((d) => kinds.includes(d.kind)).filter((d, i, a) => a.findIndex((e) => e.kind === d.kind) === i);
  return w;
}

const sub = (w) => 1 / w.p.hz / w.p.substeps;

/** Lay the chain out along +x and spin it around the parked tug at `spin` rad/s. */
function spinUp(w, spin = 4) {
  const h = sub(w);
  const n = w.nodes.length - 1;
  w.nodes.forEach((b, i) => {
    const r = (w.len * i) / n;
    b.x = r;
    b.y = 0;
    b.px = r;
    b.py = -r * spin * h;
  });
  w.ship.px = w.ship.x;
  w.ship.py = w.ship.y;
}

function momentum(w, withDebris) {
  const h = sub(w);
  let px = 0;
  let py = 0;
  for (const b of [...w.nodes, ...(withDebris ? w.debris.filter((d) => !d.held) : [])]) {
    const v = velocity(b, h);
    px += b.m * v.x;
    py += b.m * v.y;
  }
  return { x: px, y: py };
}

test('debris spawns with its own masses and drifts', () => {
  const w = createWorld();
  assert.ok(w.debris.length >= 5);
  for (const d of w.debris) assert.equal(d.m, KINDS[d.kind].m);
  const d = w.debris[1];
  const x0 = d.x;
  const y0 = d.y;
  run(w, still, 1);
  assert.ok(Math.hypot(d.x - x0, d.y - y0) > 0.1, 'debris did not drift');
});

test('grab latches touching debris and blends its mass into the chain end', () => {
  const w = arena({}, ['sat']);
  const sat = w.debris[0];
  sat.x = sat.px = w.head.x + w.head.r + sat.r + 0.2;
  sat.y = sat.py = w.head.y;
  assert.equal(w.head.m, DEFAULTS.headMass);
  press(w);
  assert.equal(w.grab.held, sat);
  assert.ok(w.events.some((e) => e.type === 'grab'));
  run(w, still, 0.05);
  const mid = w.head.m;
  assert.ok(mid > DEFAULTS.headMass && mid < DEFAULTS.headMass + sat.m, `mid-blend mass ${mid}`);
  run(w, still, 0.1);
  assert.ok(Math.abs(w.head.m - (DEFAULTS.headMass + sat.m)) < 1e-9, `blended mass ${w.head.m}`);
  // The satellite rides on the chain end.
  assert.ok(Math.hypot(sat.x - w.head.x, sat.y - w.head.y) < 1e-6);
});

test('pressing grab with nothing in reach throws the head off the chain', () => {
  const w = arena();
  press(w);
  assert.equal(w.grab.free, true);
  assert.equal(w.grab.held, null);
});

test('a heavier grabbed object hits harder: damage uses the held mass', () => {
  const hitWith = (kind) => {
    const w = createWorld();
    w.spinners = [];
    w.dummies = [w.dummies[0]];
    w.debris = kind ? [w.debris.find((d) => d.kind === kind)] : [];
    if (kind) {
      const d = w.debris[0];
      d.x = d.px = w.head.x;
      d.y = d.py = w.head.y + w.head.r + d.r + 0.1;
      press(w);
      assert.equal(w.grab.held, d);
      run(w, still, 0.2);
    }
    // Hulk dead ahead of the head; the whole rig drifts at it at 15 m/s.
    const dm = w.dummies[0];
    dm.x = dm.px = dm.hx = w.head.x;
    dm.y = dm.py = dm.hy = w.head.y + w.head.r + dm.r + 0.3;
    const h = sub(w);
    for (const b of w.nodes) {
      b.px = b.x;
      b.py = b.y - 15 * h;
    }
    run(w, { ox: 0, oy: 0, reel: 0 }, 0.3);
    return w.stats.best;
  };
  const bare = hitWith(null);
  const sat = hitWith('sat');
  assert.ok(bare > 0, 'bare head did not hit');
  assert.ok(sat > bare * 1.5, `satellite best ${sat.toFixed(1)} vs bare head ${bare.toFixed(1)}`);
});

test('throwing conserves momentum and the object flies on at the head speed', () => {
  const w = arena({ thrustMax: 0 }, ['tank']);
  const tank = w.debris[0];
  spinUp(w, 4);
  tank.x = tank.px = w.head.x;
  tank.y = tank.py = w.head.y + w.head.r + tank.r + 0.1;
  press(w);
  run(w, still, 0.3); // fully blended, spinning with the tank on
  assert.equal(w.grab.held, tank);
  const before = momentum(w, false);
  const vh = velocity(w.head, sub(w));
  press(w);
  assert.equal(w.grab.held, null);
  assert.equal(w.head.m, DEFAULTS.headMass);
  const after = momentum(w, true);
  const mag = Math.hypot(before.x, before.y);
  assert.ok(mag > 1, 'nothing was moving');
  const err = Math.hypot(after.x - before.x, after.y - before.y) / mag;
  assert.ok(err < 0.1, `momentum changed by ${(err * 100).toFixed(1)}%`);
  const vt = velocity(tank, sub(w));
  const speedRatio = Math.hypot(vt.x, vt.y) / Math.hypot(vh.x, vh.y);
  assert.ok(speedRatio > 0.85 && speedRatio < 1.15, `tank speed ratio ${speedRatio.toFixed(2)}`);
  // The tank leaves: after a moment it is well away from the head.
  run(w, still, 0.4);
  assert.ok(Math.hypot(tank.x - w.head.x, tank.y - w.head.y) > 2, 'tank did not fly off');
});

test('a thrown object damages a hulk with its own mass', () => {
  const w = createWorld();
  w.spinners = [];
  w.dummies = [w.dummies[0]];
  const dm = w.dummies[0];
  dm.x = dm.px = dm.hx = 0;
  dm.y = dm.py = dm.hy = 8;
  w.debris = [w.debris.find((d) => d.kind === 'sat')];
  const d = w.debris[0];
  const h = sub(w);
  d.x = 0;
  d.y = 5;
  d.px = 0;
  d.py = 5 - 15 * h; // 15 m/s toward the hulk
  run(w, still, 0.6);
  assert.ok(w.stats.hits >= 1, 'no hit');
  const want = 0.25 * d.m * (15 - 6) ** 2;
  assert.ok(w.stats.best > want * 0.6, `best ${w.stats.best.toFixed(1)} vs ~${want.toFixed(1)}`);
});

test('holding reel in recalls a free head and it re-latches near the tug', () => {
  const w = arena();
  spinUp(w, 4);
  press(w);
  assert.equal(w.grab.free, true);
  run(w, still, 0.6); // fly off
  const far = Math.hypot(w.head.x - w.ship.x, w.head.y - w.ship.y);
  assert.ok(far > 5, `head only got ${far.toFixed(1)} m away`);
  let t = 0;
  while (w.grab.free && t < 5) {
    step(w, { ...still, reel: 1 }, dt);
    t += dt;
  }
  assert.equal(w.grab.free, false, 'head never came back');
  assert.ok(w.events.some((e) => e.type === 'latch'));
  assert.ok(Math.hypot(w.head.x - w.ship.x, w.head.y - w.ship.y) < w.p.latchDist + 0.1);
  // Back on the chain: the chain constraint holds again.
  run(w, (w2) => ({ ox: 6 - w2.ship.x, oy: -w2.ship.y }), 2);
  assert.ok(Math.hypot(w.head.x - w.ship.x, w.head.y - w.ship.y) <= w.len + 0.2);
});

test('pressing grab again while the head is free also recalls it', () => {
  const w = arena();
  spinUp(w, 4);
  press(w);
  run(w, still, 0.5);
  press(w);
  run(w, still, 4);
  assert.equal(w.grab.free, false);
});

test('a free head can not tunnel through a hulk at 60 m/s', () => {
  for (const ov of [{}, { hz: 10, substeps: 1 }]) {
    const w = createWorld(ov);
    w.spinners = [];
    w.debris = [];
    w.dummies = [w.dummies[0]];
    const dm = w.dummies[0];
    dm.x = dm.px = dm.hx = 0;
    dm.y = dm.py = dm.hy = -10;
    // Tug parked at the origin, head free just below the hulk, flying at it at 60 m/s.
    press(w);
    assert.equal(w.grab.free, true);
    const h = sub(w);
    w.head.x = 0;
    w.head.y = -4;
    w.head.px = 0;
    w.head.py = -4 + 60 * h;
    run(w, still, 0.25);
    assert.ok(w.head.y > dm.y, `${JSON.stringify(ov)}: head tunnelled to y=${w.head.y.toFixed(2)}`);
    assert.ok(w.stats.hits >= 1, `${JSON.stringify(ov)}: no hit registered`);
  }
});

test('a hard-thrown fuel tank bursts and comes back later', () => {
  const w = createWorld();
  w.spinners = [];
  w.dummies = [w.dummies[0]];
  const dm = w.dummies[0];
  dm.x = dm.px = dm.hx = 0;
  dm.y = dm.py = dm.hy = 8;
  w.debris = [w.debris.find((d) => d.kind === 'tank')];
  const tank = w.debris[0];
  const h = sub(w);
  tank.x = tank.px = 0;
  tank.y = 2;
  tank.py = 2 - 25 * h;
  run(w, still, 0.5);
  assert.ok(w.events.some((e) => e.type === 'burst'), 'no burst');
  assert.ok(tank.gone > 0);
  run(w, still, w.p.debrisRespawn + 0.5);
  assert.equal(tank.gone, 0);
});

test('grab state is deterministic', () => {
  const play = () => {
    const w = createWorld();
    for (let i = 0; i < 1200; i++) {
      const a = Math.atan2(w.ship.y, w.ship.x) + 0.8;
      step(w, { ox: Math.cos(a) * 8 - w.ship.x, oy: Math.sin(a) * 8 - w.ship.y, reel: i % 400 > 300 ? 1 : 0, grab: i % 150 === 0 }, dt);
    }
    return w;
  };
  const a = play();
  const b = play();
  assert.equal(a.head.x, b.head.x);
  assert.equal(a.debris[0].x, b.debris[0].x);
});

test('changing the head while holding salvage keeps its mass, size and velocity', () => {
  const w = arena({}, ['sat']);
  const sat = w.debris[0];
  sat.x = sat.px = w.head.x + w.head.r + sat.r + 0.2;
  sat.y = sat.py = w.head.y;
  press(w);
  run(w, still, 0.5);
  assert.equal(w.grab.held, sat);
  spinUp(w);
  const h = sub(w);
  const before = velocity(w.head, h);
  // What the Wrecking ball upgrade does between run waves (and the Tune slider in the sandbox).
  applyParam(w, 'headMass', DEFAULTS.headMass * 1.6);
  applyParam(w, 'headRadius', DEFAULTS.headRadius + 0.15);
  assert.ok(Math.abs(w.head.m - (DEFAULTS.headMass * 1.6 + sat.m)) < 1e-9, `head mass ${w.head.m}`);
  assert.equal(w.head.r, Math.max(DEFAULTS.headRadius + 0.15, sat.r));
  step(w, still, 1 / w.p.hz);
  const after = velocity(w.head, h);
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 2, `head velocity jumped from ${before.y} to ${after.y}`);
});
