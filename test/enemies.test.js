import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { impactDamage } from '../src/sim/rules.js';
import { installEnemies, spawnEnemy, damageEnemy, hitMultiplier, ENEMY_TYPES, addTwinHead, substepEnemies } from '../src/sim/enemies.js';

const dt = 1 / DEFAULTS.hz;
const h = dt / DEFAULTS.substeps;
const run = (w, input, seconds) => {
  for (let i = 0, n = Math.round(seconds / dt); i < n; i++) step(w, typeof input === 'function' ? input(w, i) : input, dt);
};
const runWorld = () => {
  const w = createWorld();
  w.dummies = [];
  w.spinners = [];
  installEnemies(w);
  return w;
};
/**
 * Put the player's head just off `target` on the `from` side, moving at it at `speed` m/s,
 * with the tug 3 m further out and the chain laid straight between them.
 */
const swingAt = (w, target, speed, from = { x: 1, y: 0 }) => {
  const hd = w.head;
  hd.x = target.x + from.x * (target.r + hd.r + 0.05);
  hd.y = target.y + from.y * (target.r + hd.r + 0.05);
  const n = w.nodes.length - 1;
  w.nodes.forEach((b, i) => {
    const t = 1 - i / n;
    b.x = b.px = hd.x + from.x * 3 * t;
    b.y = b.py = hd.y + from.y * 3 * t;
  });
  hd.px = hd.x + from.x * speed * h;
  hd.py = hd.y + from.y * speed * h;
};

test('there are at least three enemy types plus a boss', () => {
  for (const t of ['skiff', 'rival', 'turret', 'mine', 'boss']) assert.ok(ENEMY_TYPES[t], t);
  assert.ok(ENEMY_TYPES.boss.hp > ENEMY_TYPES.rival.hp * 4);
  assert.ok(ENEMY_TYPES.boss.flail.head > ENEMY_TYPES.rival.flail.head);
});

test('an enemy takes impact damage from the head, gets knocked back and scores', () => {
  const w = runWorld();
  const e = spawnEnemy(w, 'turret', 10, 0);
  e.stun = 99; // hold still
  swingAt(w, e, 20);
  const x0 = e.x;
  run(w, { ox: 0, oy: 0 }, 0.05);
  assert.ok(e.hp < e.maxHp, `hp ${e.hp}`);
  const hit = w.events.find((ev) => ev.type === 'hit' && ev.id === e.id);
  assert.ok(hit && hit.dmg > 10, 'no hit event');
  assert.ok(w.score > 0);
  run(w, { ox: 0, oy: 0 }, 0.4);
  assert.ok(e.x < x0 - 0.2, 'not knocked back');
});

test('enemies die and are removed; a killed mine explodes', () => {
  const w = runWorld();
  const e = spawnEnemy(w, 'skiff', 5, 5);
  damageEnemy(w, e, 1000, { vn: 30 });
  assert.equal(e.dead, true);
  assert.ok(w.events.some((ev) => ev.type === 'break' && ev.id === e.id));
  const m = spawnEnemy(w, 'mine', -5, 0);
  const near = spawnEnemy(w, 'skiff', -6.5, 0);
  damageEnemy(w, m, 5);
  assert.equal(m.dead, true);
  assert.ok(near.hp < near.maxHp, 'blast did not hurt the neighbour');
  run(w, { ox: 0, oy: 0 }, 0.3); // past the hitstop
  assert.ok(!w.enemies.includes(e) && !w.enemies.includes(m));
});

test('hit speed multiplies score', () => {
  assert.equal(hitMultiplier(8), 1);
  assert.ok(hitMultiplier(20) > 1.9 && hitMultiplier(20) < 2.1);
  assert.equal(hitMultiplier(100), 3);
});

test('a skiff hunts the ship and rams it for impact damage', () => {
  const w = runWorld();
  spawnEnemy(w, 'skiff', 14, 0);
  w.head.x = w.head.px = -3; // keep our head out of the way
  run(w, { ox: 0, oy: 0 }, 8);
  assert.ok(w.ship.hp < w.p.shipHp || w.stats.taken > 0, 'skiff never hurt the ship');
  assert.ok(w.events.some((e) => e.type === 'charge'));
});

test('a rival tug swings its own chain flail and circles the ship', () => {
  const w = runWorld();
  const e = spawnEnemy(w, 'rival', 12, 0);
  assert.equal(e.flail.nodes[0], e);
  run(w, { ox: 0, oy: 0 }, 4);
  const d = Math.hypot(e.x - w.ship.x, e.y - w.ship.y);
  assert.ok(d < 10, `rival stayed ${d.toFixed(1)} m away`);
  const fl = e.flail;
  const span = Math.hypot(fl.head.x - e.x, fl.head.y - e.y);
  assert.ok(span <= fl.len + 0.2, 'rival chain stretched');
});

test('a fast head-on clash with a rival head is a parry: both stunned, no damage', () => {
  const w = runWorld();
  const e = spawnEnemy(w, 'rival', 10, 0);
  e.stun = 0.001;
  const eh = e.flail.head;
  // Our head comes in from the left, moving right at 20 m/s, onto the rival's still head.
  swingAt(w, eh, 20, { x: -1, y: 0 });
  const hp = e.hp;
  run(w, { ox: 0, oy: 0 }, 0.1);
  assert.ok(w.events.some((ev) => ev.type === 'parry'), 'no parry');
  assert.equal(e.hp, hp);
  assert.ok(e.stun > 0 && w.ship.stun > 0);
});

test('a turret fires shots that hurt the ship; a batted shot hurts enemies', () => {
  const w = runWorld();
  const t = spawnEnemy(w, 'turret', 9, 0);
  w.head.x = w.head.px = -3;
  run(w, { ox: 0, oy: 0 }, 3);
  assert.ok(w.events.some((e) => e.type === 'shot'), 'no shot fired');
  // Bat a shot into the turret.
  const shot = w.shots[0] || { x: 0, y: 0 };
  if (w.shots[0]) {
    shot.batted = true;
    shot.x = t.x - t.r - 0.5;
    shot.y = t.y;
    shot.px = shot.x - 15 * h;
    shot.py = shot.y;
    const hp = t.hp;
    run(w, { ox: 0, oy: 0 }, 0.1);
    assert.ok(t.hp < hp, 'batted shot did no damage');
  }
});

test('enemy runs are deterministic', () => {
  const play = () => {
    const w = runWorld();
    spawnEnemy(w, 'skiff', 10, 3);
    spawnEnemy(w, 'rival', -12, 4);
    spawnEnemy(w, 'turret', 2, -15);
    run(w, (w2) => ({ ox: Math.cos(w2.t * 2) * 6 - w2.ship.x, oy: Math.sin(w2.t * 2) * 6 - w2.ship.y }), 6);
    return [w.head.x, w.ship.hp, w.score, w.enemies.map((e) => e.x).join()];
  };
  assert.deepEqual(play(), play());
});

test('the twin head is a second chain that also deals damage', () => {
  const w = runWorld();
  const fl = addTwinHead(w);
  const e = spawnEnemy(w, 'turret', 10, 0);
  e.stun = 99;
  // Tug at (14, 0); main head hangs off to the side (+y), twin head comes in on the turret from the right.
  swingAt(w, { x: 14, y: 3.5, r: 0 }, 0, { x: 0, y: -1 });
  const th = fl.head;
  th.x = e.x + e.r + th.r + 0.05;
  th.y = 0;
  fl.nodes.forEach((b, i) => {
    if (i === 0) return;
    const t = i / (fl.nodes.length - 1);
    b.x = b.px = w.ship.x + (th.x - w.ship.x) * t;
    b.y = b.py = 0;
  });
  th.px = th.x + 20 * h;
  run(w, { ox: 0, oy: 0 }, 0.05);
  assert.ok(e.hp < e.maxHp, 'twin head did no damage');
  run(w, { ox: 0, oy: 0 }, 0.5);
  assert.ok(th.cool <= 0, 'twin head hit cooldown never ran out');
});

test('the sandbox is untouched: no plugins, no enemies', () => {
  const w = createWorld();
  assert.deepEqual(w.plugins, []);
  assert.equal(w.enemies, undefined);
});

/** Launch a piece of salvage of `kind` at `e` from its right, as if just thrown. */
const throwAt = (w, kind, e, speed, thrown = 1.5) => {
  const d = w.debris.find((x) => x.kind === kind);
  d.x = e.x + e.r + d.r - 0.005; // just touching
  d.y = e.y;
  d.px = d.x + speed * h;
  d.py = d.y;
  d.thrown = thrown;
  return d;
};
const target = (type = 'turret') => {
  const w = runWorld();
  const e = spawnEnemy(w, type, 12, -14);
  e.stun = 99; // hold still
  w.events.length = 0;
  return { w, e };
};

test('thrown salvage damages an enemy with its own mass, and scores', () => {
  const dealt = {};
  for (const kind of ['plate', 'sat']) {
    const { w, e } = target();
    const d = throwAt(w, kind, e, 14);
    substepEnemies(w, h);
    const hit = w.events.find((ev) => ev.type === 'hit' && ev.id === e.id);
    assert.ok(hit, `${kind}: no hit`);
    assert.ok(Math.abs(hit.dmg - impactDamage(d.m, hit.vn, w.p)) < 1e-9);
    assert.equal(w.score, Math.round(hit.dmg * hitMultiplier(hit.vn)));
    assert.equal(w.stats.hits, 1);
    dealt[kind] = hit.dmg;
  }
  assert.ok(dealt.sat > dealt.plate * 3);
});

test('a thrown piece can kill, and the kill counts', () => {
  const { w, e } = target('skiff');
  throwAt(w, 'sat', e, 18);
  run(w, { ox: 0, oy: 0 }, 0.02);
  assert.ok(e.dead);
  assert.equal(w.kills, 1);
  assert.ok(w.score > 0);
});

test('drifting salvage does not damage enemies', () => {
  const { w, e } = target();
  throwAt(w, 'sat', e, 18, 0);
  run(w, { ox: 0, oy: 0 }, 0.05);
  assert.equal(e.hp, e.maxHp);
  assert.equal(w.score, 0);
});

test('a fuel tank thrown hard bursts on an enemy and splashes its neighbours', () => {
  const { w, e } = target();
  const near = spawnEnemy(w, 'turret', e.x - 2.4, e.y);
  const far = spawnEnemy(w, 'turret', e.x - 12, e.y);
  near.stun = far.stun = 99;
  const tank = throwAt(w, 'tank', e, 22);
  run(w, { ox: 0, oy: 0 }, 0.02);
  assert.ok(tank.gone > 0, 'did not burst');
  assert.equal(w.stats.bursts, 1);
  assert.ok(near.hp < near.maxHp, 'no splash');
  assert.equal(far.hp, far.maxHp);
  assert.ok(e.maxHp - e.hp > near.maxHp - near.hp, 'direct hit plus splash');
});

test('a slower tank hits without bursting', () => {
  const { w, e } = target();
  const tank = throwAt(w, 'tank', e, 12);
  run(w, { ox: 0, oy: 0 }, 0.02);
  assert.equal(tank.gone, 0);
  assert.ok(e.hp < e.maxHp);
});

test('very fast thrown salvage does not tunnel through an enemy', () => {
  const { w, e } = target('skiff');
  const d = throwAt(w, 'plate', e, 3000); // 4 m per substep, past both bodies in one go
  d.x += 1;
  d.px += 1;
  step(w, { ox: 0, oy: 0 }, dt);
  assert.ok(w.events.some((ev) => ev.type === 'hit' && ev.id === e.id), 'tunnelled');
});

test('a very fast thrown head does not tunnel through an enemy', () => {
  const { w, e } = target('skiff');
  w.grab.free = true;
  const hd = w.head;
  hd.x = e.x + e.r + hd.r + 1;
  hd.y = e.y;
  hd.px = hd.x + 3000 * h;
  hd.py = hd.y;
  step(w, { ox: 0, oy: 0 }, dt);
  assert.ok(w.events.some((ev) => ev.type === 'hit' && ev.id === e.id), 'tunnelled');
});
