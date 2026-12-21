// Couch versus: two tugs, one screen. Player 1 is the normal w.ship / w.head. Player 2 is a rival-tug
// style body with its own chain and head (made with makeFlail, like the rivals in enemies.js), steered
// by player 2's input instead of the AI. Installed as a world plugin; world.js still assumes one ship.
// Damage uses the same impactDamage rule both ways, and head-vs-head clashes can be parried.
// Pure simulation: no DOM and no Math.random.
import { kit, velocity, buildChain, step } from './world.js';
import { impactDamage, hitstopMs, thrustForce, clampOffset } from './rules.js';
import { makeFlail } from './enemies.js';
import { applyGravity } from './gravity.js';

const { integrate, quadDrag, maxLength, contact, closing, resolve, arenaWall, emit } = kit;

export const VERSUS = Object.freeze({
  rounds: 5, // best of 5: the first to 3 wins the match
  startX: 9, // each tug starts this far from the middle, chains pointing at each other
  readyS: 1.4, // frozen before each round
  betweenS: 2.6, // the winner keeps flying after a round is decided
  grace: 0.4, // s a freshly hit tug can't be hurt again
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Add the versus plugin to a world: clears the sandbox practice targets, adds player 2 and starts round 1. */
export function installVersus(w, opts = {}) {
  const p = w.p;
  w.dummies = [];
  w.spinners = [];
  w.debris = []; // no salvage: the arena is the same for both tugs
  for (const well of w.wells) well.x = well.y = 0; // the gravity well sits in the middle, equally far from both
  w.p.shipRegen = 0; // no regeneration: a round is a short fight
  const p2 = kit.body(VERSUS.startX, 0, p.shipMass, p.shipRadius);
  Object.assign(p2, { stun: 0, hp: p.shipHp, hurtAgo: 99, thrust: { x: 0, y: 0 }, cool: 0 });
  const rounds = opts.rounds ?? VERSUS.rounds;
  w.versus = {
    p2,
    flail: null,
    len: p.chainLength,
    in2: { ox: 0, oy: 0, reel: 0, grab: false },
    rounds,
    need: Math.floor(rounds / 2) + 1,
    round: 1,
    wins: [0, 0],
    phase: 'ready', // ready | fight | between | over
    timer: VERSUS.readyS,
    winner: 0, // round winner while 'between', match winner when 'over' (1 or 2; 0 = a draw)
  };
  layoutRound(w);
  if (!w.plugins.includes(versusPlugin)) w.plugins.push(versusPlugin);
  emit(w, { type: 'round', n: 1, wins: [0, 0], need: w.versus.need });
  return w.versus;
}

/** Put both tugs, chains and health back for a new round. */
function layoutRound(w) {
  const v = w.versus;
  const p = w.p;
  const s = w.ship;
  const X = VERSUS.startX;
  w.len = p.chainLength;
  s.x = s.px = -X;
  s.y = s.py = 0;
  s.hp = p.shipHp;
  s.stun = 0;
  s.cool = 0;
  s.hurtAgo = 99;
  buildChain(w); // lays the chain out from the tug along +x, toward the middle
  const p2 = v.p2;
  p2.x = p2.px = X;
  p2.y = p2.py = 0;
  p2.hp = p.shipHp;
  p2.stun = 0;
  p2.cool = 0;
  p2.hurtAgo = 99;
  v.len = p.chainLength;
  v.flail = makeFlail(p2, { len: p.chainLength, links: Math.max(1, Math.round(p.links)), linkMass: p.linkMass, head: p.headMass, headR: p.headRadius }, -1, 0);
  v.flail.head.cool = 0;
  w.head.cool = 0;
}

export function versusFrame(w) {
  // Where the camera should look and how far back: both tugs and both heads stay in view.
  const v = w.versus;
  const pts = [w.ship, w.head];
  if (v) pts.push(v.p2, v.flail.head);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const b of pts) {
    x0 = Math.min(x0, b.x - b.r);
    x1 = Math.max(x1, b.x + b.r);
    y0 = Math.min(y0, b.y - b.r);
    y1 = Math.max(y1, b.y + b.r);
  }
  const span = Math.max(x1 - x0, (y1 - y0) * 1.3);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom: clamp((span + 12) / 34, 1, 2.2) };
}

/**
 * Advance a versus world one tick. in1 and in2 are { ox, oy, reel, grab } for each player.
 * Inputs are held at zero while a round is being set up or the match is over.
 */
export function stepVersus(w, in1, in2, dt) {
  const v = w.versus;
  const live = v.phase === 'fight' || v.phase === 'between';
  const zero = { ox: 0, oy: 0, reel: 0, grab: false };
  v.in2 = live && v.p2.hp > 0 ? in2 || zero : zero;
  step(w, live ? in1 : zero, dt);
}

export const versusPlugin = { tick, substep };

function tick(w, dt) {
  const v = w.versus;
  const p2 = v.p2;
  const reel = clamp(v.in2.reel || 0, -1, 1);
  v.len = clamp(v.len - reel * w.p.reelRate * dt, w.p.reelMin, w.p.reelMax);
  v.flail.len = v.len;
  p2.stun = Math.max(0, p2.stun - dt * 1000);
  p2.hurtAgo += dt;
  if (p2.cool > 0) p2.cool -= dt;
  if (v.flail.head.cool > 0) v.flail.head.cool -= dt;

  v.timer -= dt;
  if (v.phase === 'ready' && v.timer <= 0) {
    v.phase = 'fight';
    emit(w, { type: 'fight' });
  } else if (v.phase === 'fight') {
    const a = w.ship.hp <= 0;
    const b = p2.hp <= 0;
    if (a || b) endRound(w, a && b ? 0 : a ? 2 : 1);
  } else if (v.phase === 'between' && v.timer <= 0) {
    if (v.wins[0] >= v.need || v.wins[1] >= v.need) {
      v.phase = 'over';
      v.winner = v.wins[0] > v.wins[1] ? 1 : 2;
      emit(w, { type: 'versusover', winner: v.winner, wins: [...v.wins] });
    } else {
      v.round += v.winner ? 1 : 0; // a drawn round is replayed
      layoutRound(w);
      v.phase = 'ready';
      v.timer = VERSUS.readyS;
      emit(w, { type: 'round', n: v.round, wins: [...v.wins], need: v.need });
    }
  }
}

function endRound(w, winner) {
  const v = w.versus;
  v.phase = 'between';
  v.timer = VERSUS.betweenS;
  v.winner = winner;
  if (winner) v.wins[winner - 1]++;
  if (winner === 0 || winner === 1) emit(w, { type: 'break', id: 'p2', x: v.p2.x, y: v.p2.y, enemy: true, kind: 'rival' });
  if (winner === 0 || winner === 2) emit(w, { type: 'break', id: 'ship', x: w.ship.x, y: w.ship.y, enemy: true });
  emit(w, { type: 'roundend', winner, wins: [...v.wins], need: v.need });
}

function flailConstrain(fl) {
  const rest = fl.len / (fl.nodes.length - 1);
  for (let i = 0; i < fl.nodes.length - 1; i++) maxLength(fl.nodes[i], fl.nodes[i + 1], rest, 1);
}

function substep(w, h) {
  const p = w.p;
  const v = w.versus;
  const p2 = v.p2;
  const fl = v.flail;
  const inp = v.in2;

  // Player 2's engine, the same spring as the player's tug. A lost or stunned tug just drifts.
  const off = clampOffset(inp.ox || 0, inp.oy || 0, p.offsetMax);
  const sv = velocity(p2, h);
  const f = p2.stun > 0 || p2.hp <= 0 ? { x: 0, y: 0 } : thrustForce(off.x, off.y, sv.x, sv.y, p);
  p2.thrust = f;
  p2.ax += f.x * p2.im;
  p2.ay += f.y * p2.im;
  quadDrag(p2, h, p.shipDragQ, p.shipSoftSpeed);
  quadDrag(fl.head, h, p.headDragQ, 0);
  applyGravity(w, fl.nodes);

  const last = fl.nodes.length - 1;
  fl.nodes.forEach((b, i) => integrate(b, h, i === 0 ? p.dampShip : i === last ? p.dampHead : p.dampLink));
  for (let it = 0; it < p.iterations; it++) flailConstrain(fl);

  collide(w, h);

  const R = p.arenaRadius;
  arenaWall(p2, R, h);
  for (let i = 1; i < fl.nodes.length; i++) arenaWall(fl.nodes[i], R, h);
}

/** Heads against hulls and each other. Mirrors the rival logic in enemies.js, once for each player. */
function collide(w, h) {
  const p = w.p;
  const v = w.versus;
  const p2 = v.p2;
  const ship = w.ship;
  const h1 = w.head;
  const h2 = v.flail.head;
  const fighting = v.phase === 'fight';

  // Head against head: a fast clash is a parry and stuns both tugs.
  const nh = contact(h1, h2);
  if (nh) {
    const vn = closing(h1, h2, nh, h);
    const parry = vn > p.parryV;
    resolve(h1, h2, nh, h, parry ? p.parryRest : p.restitution);
    if (vn > 2 && (h2.cool || 0) <= 0) {
      h2.cool = 0.12;
      const x = h1.x + nh.nx * h1.r;
      const y = h1.y + nh.ny * h1.r;
      if (parry) {
        ship.stun = Math.max(ship.stun, p.parryStunMs);
        p2.stun = Math.max(p2.stun, p.parryStunMs);
        w.hitstop = Math.max(w.hitstop, 60);
        w.stats.parries++;
        emit(w, { type: 'parry', x, y, vn });
      } else emit(w, { type: 'clank', x, y, vn });
    }
  }

  // Each head against the other tug's hull.
  strike(w, h, h1, p2, 'p2', fighting);
  strike(w, h, h2, ship, 'ship', fighting);

  // Hulls bump without hurting.
  const nb = contact(ship, p2);
  if (nb) resolve(ship, p2, nb, h, 0.3);
}

/** `head` hits `victim`. Damage is the shared impact rule on the closing speed. */
function strike(w, h, head, victim, id, fighting) {
  const p = w.p;
  const n = contact(head, victim);
  if (!n) return;
  const vn = resolve(head, victim, n, h, p.restitution);
  if (vn <= 0 || (head.cool || 0) > 0) return;
  head.cool = 0.08;
  const x = head.x + n.nx * head.r;
  const y = head.y + n.ny * head.r;
  const dmg = impactDamage(head.m, vn, p);
  if (dmg <= 0) {
    if (vn > 2) emit(w, { type: 'clank', x, y, vn });
    return;
  }
  if (!fighting || victim.hp <= 0 || (victim.cool || 0) > 0) return;
  victim.cool = VERSUS.grace;
  victim.hurtAgo = 0;
  const kick = dmg * p.knockPer * victim.im;
  const vel = velocity(victim, h);
  victim.px = victim.x - (vel.x + n.nx * kick) * h;
  victim.py = victim.y - (vel.y + n.ny * kick) * h;
  victim.hp = Math.max(0, victim.hp - dmg);
  w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, p));
  if (id === 'ship') {
    w.stats.taken += dmg;
    emit(w, { type: 'hurt', x: victim.x, y: victim.y, dmg });
  } else {
    w.stats.hits++;
    w.stats.total += dmg;
    const best = dmg > w.stats.best;
    if (best) w.stats.best = dmg;
    emit(w, { type: 'hit', id, x, y, nx: n.nx, ny: n.ny, vn, dmg, best, mult: 1, pts: 0, enemy: true });
  }
}
