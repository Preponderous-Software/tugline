import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.js';
import { DEFAULTS } from '../src/sim/params.js';
import { impactDamage } from '../src/sim/rules.js';
import { installVersus, stepVersus, versusFrame, VERSUS } from '../src/sim/versus.js';

const dt = 1 / DEFAULTS.hz;
const h = dt / DEFAULTS.substeps;
const IDLE = { ox: 0, oy: 0, reel: 0, grab: false };

const newMatch = (opts) => {
  const w = createWorld();
  installVersus(w, opts);
  return w;
};
const run = (w, seconds, in1 = IDLE, in2 = IDLE) => {
  for (let i = 0, n = Math.round(seconds / dt); i < n; i++) stepVersus(w, typeof in1 === 'function' ? in1(w, i) : in1, typeof in2 === 'function' ? in2(w, i) : in2, dt);
};
const toFight = (w) => run(w, VERSUS.readyS + 0.05);

/** Move a whole tug and chain so the tug (nodes[0]) sits at (x, y), at rest. */
function moveTug(nodes, x, y) {
  const dx = x - nodes[0].x;
  const dy = y - nodes[0].y;
  for (const b of nodes) {
    b.x = b.px = b.x + dx;
    b.y = b.py = b.y + dy;
  }
}

/** Lay a flail's chain straight from `from` toward a point and aim its head at `target` at `speed` m/s. */
function swingAt(nodes, target, speed, dir) {
  const hd = nodes[nodes.length - 1];
  hd.x = target.x + dir.x * (target.r + hd.r + 0.05);
  hd.y = target.y + dir.y * (target.r + hd.r + 0.05);
  const n = nodes.length - 1;
  nodes.forEach((b, i) => {
    const t = 1 - i / n;
    b.x = b.px = hd.x + dir.x * 3 * t;
    b.y = b.py = hd.y + dir.y * 3 * t;
  });
  hd.px = hd.x + dir.x * speed * h;
  hd.py = hd.y + dir.y * speed * h;
}

test('versus starts with both tugs at full health on opposite sides', () => {
  const w = newMatch();
  assert.ok(w.versus.p2 && w.versus.flail);
  assert.ok(w.ship.x < 0 && w.versus.p2.x > 0);
  assert.equal(w.ship.hp, w.p.shipHp);
  assert.equal(w.versus.p2.hp, w.p.shipHp);
  assert.deepEqual(w.versus.wins, [0, 0]);
  assert.equal(w.dummies.length, 0);
  assert.equal(w.versus.need, 3);
});

test('inputs are held at zero until the round starts', () => {
  const w = newMatch();
  const x0 = w.versus.p2.x;
  run(w, 0.5, IDLE, { ox: -8, oy: 0, reel: 0 });
  assert.equal(w.versus.phase, 'ready');
  assert.ok(Math.abs(w.versus.p2.x - x0) < 0.5, 'only the gravity well moves it');
});

test("player 2's input flies its tug and reels its chain", () => {
  const w = newMatch();
  toFight(w);
  const y0 = w.versus.p2.y;
  run(w, 1, IDLE, { ox: 0, oy: 8, reel: 1 });
  assert.ok(w.versus.p2.y - y0 > 3, 'moved toward +y');
  assert.ok(w.versus.len < w.p.chainLength - 1, 'chain reeled in');
  assert.equal(w.versus.flail.len, w.versus.len);
  // Player 1 did not move.
  assert.ok(Math.abs(w.ship.y) < 0.5);
});

test("player 1's head hurts player 2 by the shared damage rule", () => {
  const w = newMatch();
  toFight(w);
  const p2 = w.versus.p2;
  moveTug(w.versus.flail.nodes, 0, 0);
  swingAt(w.nodes, p2, 20, { x: -1, y: 0 });
  const before = p2.hp;
  run(w, 0.05);
  const dmg = before - p2.hp;
  assert.ok(dmg > 15, 'a 20 m/s hit hurts: ' + dmg);
  assert.ok(dmg <= impactDamage(w.head.m, 20 + 1, w.p), 'no more than the rule allows');
  assert.equal(w.ship.hp, w.p.shipHp);
  assert.ok(w.events.some((e) => e.type === 'hit' && e.id === 'p2'));
});

test("player 2's head hurts player 1 by the same rule", () => {
  const w = newMatch();
  toFight(w);
  const s = w.ship;
  moveTug(w.nodes, 0, 0);
  swingAt(w.versus.flail.nodes, s, 20, { x: 1, y: 0 });
  const before = s.hp;
  run(w, 0.05);
  const dmg = before - s.hp;
  assert.ok(dmg > 15, 'a 20 m/s hit hurts: ' + dmg);
  assert.equal(w.versus.p2.hp, w.p.shipHp);
  assert.ok(w.events.some((e) => e.type === 'hurt'));
});

test('equal hits do equal damage both ways', () => {
  const a = newMatch();
  toFight(a);
  moveTug(a.versus.flail.nodes, 0, 0);
  swingAt(a.nodes, a.versus.p2, 18, { x: -1, y: 0 });
  run(a, 0.05);
  const b = newMatch();
  toFight(b);
  moveTug(b.nodes, 0, 0);
  swingAt(b.versus.flail.nodes, b.ship, 18, { x: 1, y: 0 });
  run(b, 0.05);
  const da = a.p.shipHp - a.versus.p2.hp;
  const db = b.p.shipHp - b.ship.hp;
  assert.ok(da > 0);
  assert.ok(Math.abs(da - db) < 2, `${da} vs ${db}`);
});

test('a slow tap does no damage', () => {
  const w = newMatch();
  toFight(w);
  const p2 = w.versus.p2;
  moveTug(w.versus.flail.nodes, 0, 0);
  swingAt(w.nodes, p2, 3, { x: -1, y: 0 });
  run(w, 0.05);
  assert.equal(p2.hp, w.p.shipHp);
});

test('heads that meet fast are parried and stun both tugs', () => {
  const w = newMatch();
  toFight(w);
  const h1 = w.head;
  const h2 = w.versus.flail.head;
  // The chains are laid out straight toward each other, so the heads start 1.4 m apart.
  moveTug(w.nodes, -4.2, 0);
  moveTug(w.versus.flail.nodes, 4.2, 0);
  h1.px = h1.x - 12 * h;
  h2.px = h2.x + 12 * h;
  run(w, 0.03);
  assert.ok(w.events.some((e) => e.type === 'parry'));
  assert.ok(w.ship.stun > 0 && w.versus.p2.stun > 0);
});

test('a round ends when a tug is lost, the winner is counted and the next round starts fresh', () => {
  const w = newMatch();
  toFight(w);
  w.versus.p2.hp = 0;
  run(w, 0.02);
  assert.equal(w.versus.phase, 'between');
  assert.equal(w.versus.winner, 1);
  assert.deepEqual(w.versus.wins, [1, 0]);
  assert.ok(w.events.some((e) => e.type === 'roundend' && e.winner === 1));
  run(w, VERSUS.betweenS + 0.1);
  assert.equal(w.versus.phase, 'ready');
  assert.equal(w.versus.round, 2);
  assert.equal(w.versus.p2.hp, w.p.shipHp);
  assert.equal(w.ship.hp, w.p.shipHp);
  assert.ok(w.ship.x < 0 && w.versus.p2.x > 0);
});

test('a match is best of 5: first to three rounds, then it is over', () => {
  const w = newMatch();
  const seq = [1, 2, 1, 2, 1]; // 3-2 to player 1 after five rounds
  let finished = null;
  for (const who of seq) {
    toFight(w);
    if (who === 1) w.versus.p2.hp = 0;
    else w.ship.hp = 0;
    run(w, 0.02 + VERSUS.betweenS + 0.1);
    if (w.versus.phase === 'over') {
      finished = who;
      break;
    }
  }
  assert.equal(finished, 1);
  assert.equal(w.versus.phase, 'over');
  assert.equal(w.versus.winner, 1);
  assert.deepEqual(w.versus.wins, [3, 2]);
  assert.ok(w.events.some((e) => e.type === 'versusover' && e.winner === 1));
});

test('a three-nil sweep ends the match early', () => {
  const w = newMatch();
  for (let i = 0; i < 3; i++) {
    toFight(w);
    w.versus.p2.hp = 0;
    run(w, 0.02 + VERSUS.betweenS + 0.1);
  }
  assert.equal(w.versus.phase, 'over');
  assert.deepEqual(w.versus.wins, [3, 0]);
  // Nothing moves a finished match on.
  run(w, 3);
  assert.equal(w.versus.phase, 'over');
});

test('a double knockout is replayed without a point', () => {
  const w = newMatch();
  toFight(w);
  w.versus.p2.hp = 0;
  w.ship.hp = 0;
  run(w, 0.02 + VERSUS.betweenS + 0.1);
  assert.deepEqual(w.versus.wins, [0, 0]);
  assert.equal(w.versus.round, 1);
  assert.equal(w.versus.phase, 'ready');
});

test('versus is deterministic: the same inputs give the same match', () => {
  const play = () => {
    const w = newMatch();
    run(w, 6, (_, i) => ({ ox: Math.cos(i * 0.02) * 8, oy: Math.sin(i * 0.02) * 8, reel: 0.5, grab: false }), (_, i) => ({ ox: Math.sin(i * 0.03) * 8 + 4, oy: Math.cos(i * 0.01) * 8, reel: -0.3, grab: false }));
    return [w.ship.x, w.ship.y, w.versus.p2.x, w.versus.p2.y, w.ship.hp, w.versus.p2.hp, w.versus.flail.head.x];
  };
  assert.deepEqual(play(), play());
});

test('the camera frame keeps both tugs in view and zooms out as they separate', () => {
  const w = newMatch();
  const near = versusFrame(w);
  w.versus.p2.x = w.versus.flail.head.x = 28;
  w.ship.x = w.head.x = -28;
  const far = versusFrame(w);
  assert.ok(far.zoom > near.zoom);
  assert.ok(far.zoom <= 2.2 && near.zoom >= 1);
  assert.ok(Math.abs(far.x) < 1);
});

test('the sandbox is untouched: no versus state without installVersus', () => {
  const w = createWorld();
  assert.equal(w.versus, undefined);
  assert.equal(w.dummies.length, 5);
});

test('versus pads: mouse + one pad gives the pad to player 2; a player 1 already on a pad keeps the first', async () => {
  const { versusPadRoles } = await import('../src/input.js');
  assert.deepEqual(versusPadRoles([], false), { p1: null, p2: null });
  assert.deepEqual(versusPadRoles([0], false), { p1: null, p2: 0 });
  assert.deepEqual(versusPadRoles([0], true), { p1: 0, p2: null });
  assert.deepEqual(versusPadRoles([0, 1], true), { p1: 0, p2: 1 });
  assert.deepEqual(versusPadRoles([0, 1], false), { p1: null, p2: 0 });
  assert.deepEqual(versusPadRoles([2, 3], true), { p1: 2, p2: 3 }); // browsers can leave gaps in the pad slots
});
