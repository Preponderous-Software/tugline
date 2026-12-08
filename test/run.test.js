import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { damageEnemy, spawnEnemy, substepEnemies } from '../src/sim/enemies.js';
import { WAVES, UPGRADES, createRun, startRun, pickUpgrade, offersFor, endlessWave, OVERHAUL, dailySeed, hashSeed, insertBest, abandonRun, continueEndless } from '../src/game/run.js';

const dt = 1 / DEFAULTS.hz;
const tick = (w, seconds, input = { ox: 0, oy: 0 }) => {
  for (let i = 0, n = Math.round(seconds / dt); i < n; i++) step(w, input, dt);
};
const newRun = (seed = 'test', opts) => {
  const w = createWorld();
  const run = createRun(seed, opts);
  startRun(w, run);
  return { w, run };
};
/** Spawn the whole wave, then break every enemy. */
const clearWave = (w) => {
  for (let i = 0; i < 200 && w.run.queue.length; i++) tick(w, 0.5);
  for (const e of [...w.enemies]) damageEnemy(w, e, 1e6, { vn: 20 });
  tick(w, 0.3); // past the hitstop
};

test('a run has about 8 waves then a boss wave', () => {
  assert.ok(WAVES.length >= 9);
  assert.ok(WAVES.at(-1).boss);
  assert.ok(WAVES.slice(0, -1).every((m) => !m.boss));
});

test('starting a run clears the practice targets, turns off regen and starts wave 1', () => {
  const { w, run } = newRun();
  assert.equal(w.dummies.length, 0);
  assert.equal(w.spinners.length, 0);
  assert.equal(w.p.shipRegen, 0);
  assert.equal(run.wave, 1);
  assert.ok(w.events.some((e) => e.type === 'wave' && e.n === 1));
  const spawns = [];
  for (let i = 0; i < 4 * DEFAULTS.hz; i++) {
    step(w, { ox: 0, oy: 0 }, dt);
    spawns.push(...w.events.filter((e) => e.type === 'spawn'));
    w.events.length = 0;
  }
  assert.ok(spawns.length > 0, 'nothing spawned');
  for (const e of spawns) assert.ok(Math.hypot(e.x, e.y) > w.p.arenaRadius - 3, 'spawned away from the edge');
});

test('no regen in a run', () => {
  const { w } = newRun();
  w.ship.hp = 50;
  w.ship.hurtAgo = 10;
  w.enemies = [];
  w.run.queue = [];
  w.run.phase = 'pick'; // nothing happening
  tick(w, 3);
  assert.equal(w.ship.hp, 50);
});

test('clearing a wave offers 3 distinct upgrades; picking one starts the next wave and heals a bit', () => {
  const { w, run } = newRun();
  clearWave(w);
  assert.equal(run.phase, 'pick');
  assert.equal(run.offers.length, 3);
  assert.equal(new Set(run.offers.map((u) => u.id)).size, 3);
  assert.ok(w.events.some((e) => e.type === 'cleared'));
  w.ship.hp = 40;
  const up = pickUpgrade(w, 1);
  assert.ok(up);
  assert.equal(run.wave, 2);
  assert.equal(run.phase, 'fight');
  assert.ok(w.ship.hp > 40);
  assert.equal(pickUpgrade(w, 0), null, 'a second pick should not be possible mid-wave');
});

test('there are at least 8 upgrades and each changes its intended parameters', () => {
  assert.ok(UPGRADES.length >= 8);
  for (const up of UPGRADES) {
    const w = createWorld();
    const before = Object.fromEntries(up.keys.map((k) => [k, w.p[k]]));
    up.apply(w);
    for (const k of up.keys) assert.notEqual(w.p[k], before[k], `${up.id} did not change ${k}`);
  }
});

test('upgrades change the bodies, not just numbers', () => {
  const heavy = createWorld();
  UPGRADES.find((u) => u.id === 'wrecker').apply(heavy);
  assert.ok(heavy.head.m > DEFAULTS.headMass * 1.5 && heavy.head.r > DEFAULTS.headRadius);
  const hauler = createWorld();
  UPGRADES.find((u) => u.id === 'hauler').apply(hauler);
  assert.ok(hauler.ship.m > DEFAULTS.shipMass);
  const long = createWorld();
  UPGRADES.find((u) => u.id === 'longline').apply(long);
  assert.ok(long.len > DEFAULTS.chainLength);
  const { w } = newRun();
  UPGRADES.find((u) => u.id === 'twin').apply(w);
  assert.equal(w.extraFlails.length, 1);
});

test('the bungee line stretches under load where the normal chain does not', () => {
  const stretch = (bungee) => {
    const w = createWorld();
    w.dummies = [];
    w.spinners = [];
    if (bungee) UPGRADES.find((u) => u.id === 'bungee').apply(w);
    let worst = 0;
    for (let i = 0; i < 6 * DEFAULTS.hz; i++) {
      const a = Math.atan2(w.ship.y, w.ship.x) + 0.6;
      step(w, { ox: Math.cos(a) * 10 - w.ship.x, oy: Math.sin(a) * 10 - w.ship.y }, dt);
      worst = Math.max(worst, Math.hypot(w.head.x - w.ship.x, w.head.y - w.ship.y) - w.len);
    }
    return worst;
  };
  assert.ok(stretch(true) > stretch(false) + 0.2);
});

test('magnet head pulls enemies toward the head', () => {
  const gap = (magnet) => {
    const { w } = newRun();
    if (magnet) UPGRADES.find((u) => u.id === 'magnet').apply(w);
    w.run.queue = [];
    w.run.phase = 'pick'; // no more spawns
    const e = spawnEnemy(w, 'turret', w.head.x + 5, w.head.y);
    e.stun = 99; // no engine of its own
    tick(w, 1.5);
    return Math.hypot(e.x - w.head.x, e.y - w.head.y);
  };
  assert.ok(gap(true) < gap(false) - 0.5, `${gap(true).toFixed(2)} vs ${gap(false).toFixed(2)}`);
});

test('same seed gives the same upgrade offers; different seeds differ somewhere', () => {
  const ids = (seed) => {
    const { w, run } = newRun(seed);
    const seen = [];
    for (let n = 0; n < 4; n++) {
      clearWave(w);
      seen.push(run.offers.map((u) => u.id).join(','));
      pickUpgrade(w, 0);
    }
    return seen;
  };
  assert.deepEqual(ids('2026-12-05'), ids('2026-12-05'));
  const many = new Set(['a', 'b', 'c', 'd', 'e'].map((s) => ids(s).join('|')));
  assert.ok(many.size > 1);
  const r = createRun('x');
  assert.deepEqual(offersFor(r, 3).map((u) => u.id), offersFor(createRun('x'), 3).map((u) => u.id));
});

test('upgrades at their max are not offered again', () => {
  const run = createRun('cap');
  for (const u of UPGRADES) run.counts[u.id] = u.max;
  run.counts.magnet = 0;
  assert.deepEqual(offersFor(run).map((u) => u.id), ['magnet']);
});

test('death ends the run and freezes the tug', () => {
  const { w, run } = newRun();
  w.ship.hp = 0;
  tick(w, 0.1);
  assert.equal(run.phase, 'over');
  assert.equal(run.result, 'dead');
  assert.ok(w.events.some((e) => e.type === 'over' && !e.won));
  assert.ok(w.ship.stun > 1000);
  const wave = run.wave;
  tick(w, 5);
  assert.equal(run.wave, wave);
  const e = spawnEnemy(w, 'turret', 5, 5);
  damageEnemy(w, e, 30, { vn: 20 });
  assert.equal(Math.round(w.score), run.score, 'score changed after the run ended');
});

test('a lost tug cannot reel, grab or throw', () => {
  const { w } = newRun();
  w.ship.hp = 0;
  const len = w.len;
  const presses = w.stats.grabs + w.stats.throws + w.stats.releases;
  for (let i = 0; i < 60; i++) step(w, { ox: 5, oy: 0, reel: 1, grab: i % 10 === 0 }, dt);
  assert.equal(w.len, len, 'chain was reeled after the tug was lost');
  assert.equal(w.grab.pending, false);
  assert.equal(w.stats.grabs + w.stats.throws + w.stats.releases, presses);
  assert.ok(!w.grab.free, 'head was thrown after the tug was lost');
});

test('killing the boss wins the run', () => {
  const { w, run } = newRun('boss', { quick: true });
  for (let n = 1; n < WAVES.length; n++) {
    clearWave(w);
    assert.equal(run.phase, 'pick', `wave ${n}`);
    pickUpgrade(w, 0);
  }
  assert.equal(run.wave, WAVES.length);
  for (let i = 0; i < 20 && run.queue.length; i++) tick(w, 0.5);
  assert.ok(w.enemies.some((e) => e.type === 'boss'));
  clearWave(w);
  assert.equal(run.phase, 'over');
  assert.equal(run.result, 'victory');
  assert.ok(run.score > 0);
});

test('the boss calls in help at half health', () => {
  const { w, run } = newRun('rage');
  run.wave = WAVES.length - 1;
  clearWave(w); // clears whatever wave 1 had
  run.wave = WAVES.length - 1;
  pickUpgrade(w, 0);
  for (let i = 0; i < 20 && run.queue.length; i++) tick(w, 0.5);
  const boss = w.enemies.find((e) => e.type === 'boss');
  assert.ok(boss);
  boss.hp = boss.maxHp * 0.4;
  tick(w, 0.05);
  assert.ok(run.bossRage);
  assert.ok(run.queue.length > 0);
});

test('abandoning counts as a loss', () => {
  const { w, run } = newRun();
  abandonRun(w);
  assert.equal(run.result, 'dead');
});

test('daily seed comes from the local date', () => {
  assert.equal(dailySeed(new Date(2026, 11, 5, 23, 59)), '2026-12-05');
  assert.equal(hashSeed('2026-12-05'), hashSeed('2026-12-05'));
  assert.notEqual(hashSeed('2026-12-05'), hashSeed('2026-12-06'));
});

test('best-score table keeps the top entries, highest first', () => {
  let t = [];
  for (const s of [10, 50, 30]) t = insertBest(t, { score: s }, 2).table;
  assert.deepEqual(t.map((e) => e.score), [50, 30]);
  const r = insertBest(t, { score: 5 }, 2);
  assert.equal(r.rank, -1);
  assert.equal(insertBest(t, { score: 99 }, 2).rank, 0);
  assert.equal(insertBest('garbage', { score: 1 }).rank, 0);
});

test('endless waves go on past the boss and never win', () => {
  const { w, run } = newRun('forever', { endless: true, quick: true });
  for (let n = 1; n <= WAVES.length + 3; n++) {
    assert.equal(run.wave, n);
    clearWave(w);
    assert.equal(run.phase, 'pick', `wave ${n}`);
    pickUpgrade(w, 0);
  }
  w.ship.hp = 0;
  tick(w, 0.1);
  assert.equal(run.result, 'dead');
});

test('endless waves grow, bring a boss every 5th wave and are fixed by the seed', () => {
  const size = (n) => Object.values(endlessWave('s', n).mix).reduce((a, b) => a + b, 0);
  assert.ok(size(12) > size(6) && size(6) > size(1));
  for (let n = 1; n <= 40; n++) {
    assert.equal(!!endlessWave('s', n).mix.boss, n % 5 === 0, `wave ${n}`);
    assert.ok(size(n) <= 25);
  }
  assert.deepEqual(endlessWave('s', 17), endlessWave('s', 17));
  assert.ok(endlessWave('s', 30).hpMul > endlessWave('s', 10).hpMul);
  assert.ok(endlessWave('s', 30).dmgMul > endlessWave('s', 10).dmgMul);
});

test('endless limits how many enemies are out at once', () => {
  const { w, run } = newRun('crowd', { endless: true });
  run.wave = 29;
  run.phase = 'pick';
  run.offers = offersFor(run);
  pickUpgrade(w, 0);
  const cap = run.spec.maxAlive;
  for (let i = 0; i < 60; i++) {
    w.ship.hp = w.p.shipHp;
    for (const e of w.enemies) e.stun = 99; // hold them still, so none dies and frees a slot
    tick(w, 0.5);
    assert.ok(w.enemies.filter((e) => !e.dead && e.type !== 'boss').length <= cap);
  }
  assert.ok(run.queue.length > 0, 'the whole wave spawned at once');
});

test('endless offers an overhaul once upgrades run out', () => {
  const run = createRun('full', { endless: true });
  for (const u of UPGRADES) run.counts[u.id] = u.max;
  assert.deepEqual(offersFor(run), [OVERHAUL]);
  const { w } = newRun('full', { endless: true });
  w.ship.hp = 10;
  w.run.phase = 'pick';
  w.run.offers = [OVERHAUL];
  pickUpgrade(w, 0);
  assert.equal(w.ship.hp, w.p.shipHp);
});

test('a parry after the tug is lost does not give its engine back', () => {
  const { w } = newRun();
  const e = spawnEnemy(w, 'rival', 15, 0);
  abandonRun(w);
  assert.ok(w.ship.stun > 1e8);
  // Drive the player's head into the rival's head hard enough to parry.
  const h = dt / w.p.substeps;
  const hd = w.head;
  const eh = e.flail.head;
  hd.x = eh.x - (hd.r + eh.r - 0.05);
  hd.y = eh.y;
  hd.px = hd.x - 20 * h;
  hd.py = hd.y;
  eh.px = eh.x;
  eh.py = eh.y;
  substepEnemies(w, h);
  assert.equal(w.stats.parries, 1, 'no parry happened');
  assert.ok(w.ship.stun > 1e8, `the dead tug is only stunned for ${w.ship.stun} ms`);
});

test('a card picked in the hitstop of a killing blow does not revive the tug', () => {
  const { w, run } = newRun();
  clearWave(w);
  assert.equal(run.phase, 'pick');
  w.ship.hp = 0; // lost, with hitstop holding the tick that would end the run
  w.hitstop = 100;
  assert.equal(pickUpgrade(w, 0), null);
  assert.equal(w.ship.hp, 0);
  tick(w, 0.3);
  assert.equal(run.result, 'dead');
});

/** A slug about to hit the tug. */
const incoming = (w) => {
  const s = w.ship;
  const h = dt / w.p.substeps;
  const x = s.x - s.r - 0.4;
  s.cool = 0;
  w.shots.push({ x, y: s.y, px: x - 25 * h, py: s.y, ax: 0, ay: 0, m: 1.2, im: 1 / 1.2, r: 0.35, life: 5, batted: false, cap: 12 });
};

test('a slug still in flight cannot hurt the tug while the cards are up', () => {
  const { w, run } = newRun();
  incoming(w);
  tick(w, 0.3);
  assert.ok(w.ship.hp < w.p.shipHp, 'the slug misses even mid-fight');
  clearWave(w);
  assert.equal(run.phase, 'pick');
  const hp = w.ship.hp;
  incoming(w);
  tick(w, 0.3);
  assert.equal(w.ship.hp, hp);
});

test('a mine going off while the cards are up does no damage', () => {
  const { w } = newRun();
  clearWave(w);
  const m = spawnEnemy(w, 'mine', w.ship.x - 1, w.ship.y);
  tick(w, 0.1);
  assert.ok(m.dead);
  assert.equal(w.ship.hp, w.p.shipHp);
});

/** Play a quick run through to the victory. */
const winRun = (seed = 'keep') => {
  const { w, run } = newRun(seed, { quick: true });
  while (run.phase !== 'over') {
    clearWave(w);
    if (run.phase === 'pick') pickUpgrade(w, 0);
  }
  assert.equal(run.result, 'victory');
  return { w, run };
};

test('keep going turns a won run into an endless one with the same tug, upgrades and score', () => {
  const { w, run } = winRun();
  w.ship.hp = 40;
  const { head, ship } = w;
  const mass = [head.m, ship.m];
  const score = w.score;
  const before = JSON.stringify(run);
  w.events.length = 0;
  const next = continueEndless(w);
  assert.equal(w.run, next);
  assert.ok(next.endless && next.continued && next.quick);
  assert.equal(next.wave, WAVES.length + 1);
  assert.equal(next.waves, Infinity);
  assert.equal(next.phase, 'fight');
  assert.equal(next.result, null);
  assert.equal(next.seed, run.seed);
  assert.deepEqual(next.picks, run.picks);
  assert.deepEqual(next.counts, run.counts);
  assert.deepEqual(next.spec, endlessWave(run.seed, WAVES.length + 1));
  assert.equal(w.head, head);
  assert.equal(w.ship, ship);
  assert.deepEqual([head.m, ship.m], mass);
  assert.equal(w.ship.hp, 75);
  assert.equal(w.score, score);
  assert.deepEqual(w.events.map((e) => e.type), ['wave']);
  assert.equal(w.events[0].of, null);

  // It keeps scoring, offers upgrades and ends like any endless run; the won run is untouched.
  clearWave(w);
  assert.ok(w.score > score);
  assert.equal(next.phase, 'pick');
  pickUpgrade(w, 0);
  assert.equal(next.wave, WAVES.length + 2);
  w.ship.hp = 0;
  tick(w, 0.3);
  assert.equal(next.result, 'dead');
  assert.ok(next.score > run.score);
  assert.equal(JSON.stringify(run), before);
});

test('keep going is only for a won run, once', () => {
  assert.equal(continueEndless(createWorld()), null);
  const { w } = newRun();
  assert.equal(continueEndless(w), null);
  abandonRun(w);
  assert.equal(continueEndless(w), null);
  const won = winRun().w;
  assert.ok(continueEndless(won));
  assert.equal(continueEndless(won), null);
});

test('a won tug cannot be hurt while waiting to keep going', () => {
  const { w } = winRun();
  const hp = w.ship.hp;
  incoming(w);
  tick(w, 0.3);
  assert.equal(w.ship.hp, hp);
});
