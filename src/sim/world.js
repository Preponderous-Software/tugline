// The physics world. Every body is a Verlet particle; the chain is a set of
// max-length (position-based) constraints, so the head pulls the ship as hard as
// the ship pulls the head. No randomness: the same inputs give the same run.
import { DEFAULTS } from './params.js';
import { clampOffset, thrustForce, impactDamage, hitstopMs } from './rules.js';
// Grab/throw/recall and free debris live in grab.js + debris.js; the hooks below are marked GRAB HOOK.
import { initGrab, queueGrab, grabTick, grabForces, stepFree, afterCollide, headFree } from './grab.js';
import { createWells, applyGravity } from './gravity.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function body(x, y, m, r) {
  return { x, y, px: x, py: y, ax: 0, ay: 0, m, im: m > 0 ? 1 / m : 0, r, cool: 0 };
}

export function setMass(b, m) {
  b.m = m;
  b.im = m > 0 ? 1 / m : 0;
}

export function velocity(b, h) {
  return { x: (b.x - b.px) / h, y: (b.y - b.py) / h };
}

function setVelocity(b, vx, vy, h) {
  b.px = b.x - vx * h;
  b.py = b.y - vy * h;
}

const DUMMY_SPOTS = [
  [9, 4],
  [-9, 6],
  [4, -11],
  [-12, -6],
  [15, -5],
];

export function createWorld(overrides = {}) {
  const p = { ...DEFAULTS, ...overrides };
  const w = {
    p,
    t: 0,
    hitstop: 0,
    len: p.chainLength,
    events: [],
    stats: { hits: 0, total: 0, best: 0, parries: 0, breaks: 0, taken: 0 },
  };
  w.ship = body(0, 0, p.shipMass, p.shipRadius);
  w.ship.stun = 0;
  w.ship.hp = p.shipHp;
  w.ship.hurtAgo = 99;
  w.ship.thrust = { x: 0, y: 0 };
  buildChain(w);
  w.dummies = DUMMY_SPOTS.map(([x, y], i) => ({
    ...body(x, y, p.dummyMass, p.dummyRadius),
    id: 'd' + i,
    hx: x,
    hy: y,
    hp: p.dummyHp,
    dead: 0,
  }));
  w.spinners = [makeSpinner(w, -3, 13, 's0')];
  initGrab(w); // GRAB HOOK: w.debris and w.grab
  // Run-mode hook: plugins ({ tick(w, dt), substep(w, h) }) added by src/game/run.js. Empty in the sandbox.
  w.plugins = [];
  w.wells = createWells(); // gravity wells, see gravity.js
  return w;
}

/** (Re)build the chain hanging off the ship, keeping the ship where it is. */
export function buildChain(w) {
  const p = w.p;
  const n = Math.max(1, Math.round(p.links));
  const seg = w.len / (n + 1);
  const nodes = [w.ship];
  for (let i = 1; i <= n; i++) nodes.push(body(w.ship.x + seg * i, w.ship.y, p.linkMass, 0.15));
  const head = body(w.ship.x + seg * (n + 1), w.ship.y, p.headMass, p.headRadius);
  nodes.push(head);
  w.nodes = nodes;
  w.head = head;
}

function makeSpinner(w, cx, cy, id) {
  const p = w.p;
  const head = body(cx + p.spinnerArm, cy, 0.6, 0.6);
  return { id, cx, cy, r: 0.8, head, stun: 0, cool: 0 };
}

/** Integrate one Verlet step with linear damping (per second). */
function integrate(b, h, damp) {
  const k = 1 - damp * h;
  const vx = (b.x - b.px) * k;
  const vy = (b.y - b.py) * k;
  b.px = b.x;
  b.py = b.y;
  b.x += vx + b.ax * h * h;
  b.y += vy + b.ay * h * h;
  b.ax = 0;
  b.ay = 0;
}

function quadDrag(b, h, q, above) {
  if (q <= 0) return;
  const v = velocity(b, h);
  const s = Math.hypot(v.x, v.y);
  if (s <= above) return;
  const over = s - above;
  const a = (q * over * over) / b.m;
  b.ax -= (v.x / s) * a;
  b.ay -= (v.y / s) * a;
}

/** Max-length constraint between two particles (slack allowed). */
function maxLength(a, b, rest, k = 1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d <= rest || d === 0) return;
  const wsum = a.im + b.im;
  if (wsum === 0) return;
  const c = (k * (d - rest)) / (d * wsum);
  a.x += dx * c * a.im;
  a.y += dy * c * a.im;
  b.x -= dx * c * b.im;
  b.y -= dy * c * b.im;
}

/** Overlap between two circles: unit normal from a to b and penetration depth. */
function contact(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const pen = a.r + b.r - d;
  if (pen <= 0) return null;
  if (d === 0) return { nx: 1, ny: 0, pen };
  return { nx: dx / d, ny: dy / d, pen };
}

/** Speed at which a and b approach each other along n (positive = closing). */
function closing(a, b, n, h) {
  const va = velocity(a, h);
  const vb = velocity(b, h);
  return (va.x - vb.x) * n.nx + (va.y - vb.y) * n.ny;
}

/** Separate two bodies and bounce them; returns the closing speed before the bounce. */
function resolve(a, b, n, h, e) {
  const wsum = a.im + b.im;
  if (wsum === 0) return 0;
  const vn = closing(a, b, n, h);
  const va = velocity(a, h);
  const vb = velocity(b, h);
  // Push apart by inverse mass.
  const s = n.pen / wsum;
  a.x -= n.nx * s * a.im;
  a.y -= n.ny * s * a.im;
  b.x += n.nx * s * b.im;
  b.y += n.ny * s * b.im;
  if (vn > 0) {
    const j = ((1 + e) * vn) / wsum;
    va.x -= j * a.im * n.nx;
    va.y -= j * a.im * n.ny;
    vb.x += j * b.im * n.nx;
    vb.y += j * b.im * n.ny;
  }
  setVelocity(a, va.x, va.y, h);
  setVelocity(b, vb.x, vb.y, h);
  return vn;
}

/** A static circle (posts) treated as infinite mass. */
const STATIC = (x, y, r) => ({ x, y, px: x, py: y, im: 0, m: 0, r });

function arenaWall(b, R, h) {
  const d = Math.hypot(b.x, b.y);
  const lim = R - b.r;
  if (d <= lim) return;
  const nx = b.x / d;
  const ny = b.y / d;
  const v = velocity(b, h);
  b.x = nx * lim;
  b.y = ny * lim;
  const vn = v.x * nx + v.y * ny;
  if (vn > 0) {
    v.x -= 1.5 * vn * nx;
    v.y -= 1.5 * vn * ny;
  }
  setVelocity(b, v.x, v.y, h);
}

function emit(w, e) {
  e.t = w.t;
  w.events.push(e);
}

/**
 * Advance the world by one fixed tick (1/hz seconds).
 * input: { ox, oy } steering offset from the ship in metres, reel in [-1, 1] (+1 reels in).
 */
export function step(w, input, dt = 1 / w.p.hz) {
  const p = w.p;
  queueGrab(w, input); // GRAB HOOK: a press during hitstop still counts
  if (w.hitstop > 0) {
    w.hitstop -= dt * 1000;
    return;
  }
  w.t += dt;
  const ship = w.ship;
  const head = w.head;

  // Reel the chain in or out.
  const reel = clamp(input.reel || 0, -1, 1);
  w.len = clamp(w.len - reel * p.reelRate * dt, p.reelMin, p.reelMax);
  const rest = w.len / (w.nodes.length - 1);

  const off = clampOffset(input.ox || 0, input.oy || 0, p.offsetMax);
  ship.stun = Math.max(0, ship.stun - dt * 1000);
  ship.hurtAgo += dt;
  if (ship.hurtAgo > 1.5) ship.hp = Math.min(p.shipHp, ship.hp + p.shipRegen * dt);

  for (const b of [head, ...w.dummies, ...w.spinners]) if (b.cool > 0) b.cool -= dt;
  for (const s of w.spinners) s.stun = Math.max(0, s.stun - dt * 1000);
  for (const d of w.dummies) {
    if (d.dead > 0) {
      d.dead -= dt;
      if (d.dead <= 0) {
        d.dead = 0;
        d.hp = p.dummyHp;
        d.x = d.px = d.hx;
        d.y = d.py = d.hy;
        emit(w, { type: 'respawn', id: d.id, x: d.x, y: d.y });
      }
    }
  }
  for (const pl of w.plugins) pl.tick?.(w, dt); // run-mode hook (enemies, waves)

  grabTick(w, input, dt); // GRAB HOOK: presses, mass blend, re-latch

  const h = dt / p.substeps;
  for (let s = 0; s < p.substeps; s++) {
    // Forces.
    const sv = velocity(ship, h);
    const f = ship.stun > 0 ? { x: 0, y: 0 } : thrustForce(off.x, off.y, sv.x, sv.y, p);
    ship.thrust = f;
    ship.ax += f.x * ship.im;
    ship.ay += f.y * ship.im;
    quadDrag(ship, h, p.shipDragQ, p.shipSoftSpeed);
    quadDrag(head, h, p.headDragQ, 0);
    grabForces(w, h); // GRAB HOOK: winch a free head home
    // Gravity wells pull the tug, every chain link and the head (src/sim/gravity.js).
    applyGravity(w, w.nodes);

    for (const d of w.dummies) {
      if (d.dead) continue;
      const v = velocity(d, h);
      d.ax += (-p.dummySpring * (d.x - d.hx) - 2 * Math.sqrt(p.dummySpring * d.m) * 0.6 * v.x) * d.im;
      d.ay += (-p.dummySpring * (d.y - d.hy) - 2 * Math.sqrt(p.dummySpring * d.m) * 0.6 * v.y) * d.im;
    }
    for (const sp of w.spinners) {
      if (sp.stun > 0) continue;
      const rx = sp.head.x - sp.cx;
      const ry = sp.head.y - sp.cy;
      const r = Math.hypot(rx, ry) || 1;
      const tx = -ry / r;
      const ty = rx / r;
      const v = velocity(sp.head, h);
      const a = (p.spinnerOmega * p.spinnerArm - (v.x * tx + v.y * ty)) * 6;
      sp.head.ax += tx * a;
      sp.head.ay += ty * a;
    }

    // Integrate.
    const last = w.nodes.length - 1;
    w.nodes.forEach((b, i) => integrate(b, h, i === 0 ? p.dampShip : i === last ? p.dampHead : p.dampLink));
    for (const d of w.dummies) if (!d.dead) integrate(d, h, 0.2);
    for (const sp of w.spinners) integrate(sp.head, h, 0.05);
    stepFree(w, h); // GRAB HOOK: debris, and swept test for a free head

    // Constraints.
    for (let it = 0; it < p.iterations; it++) {
      const tied = headFree(w) ? last - 1 : last; // GRAB HOOK: a free head is off the chain
      for (let i = 0; i < tied; i++) maxLength(w.nodes[i], w.nodes[i + 1], rest, p.chainStiff ?? 1); // chainStiff < 1: run upgrade
      for (const sp of w.spinners) {
        const c = STATIC(sp.cx, sp.cy, 0);
        const dx = sp.head.x - c.x;
        const dy = sp.head.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        sp.head.x = c.x + (dx / d) * p.spinnerArm;
        sp.head.y = c.y + (dy / d) * p.spinnerArm;
      }
    }

    collide(w, h);
    afterCollide(w, h); // GRAB HOOK: debris collisions, pin held debris to the head
    for (const pl of w.plugins) pl.substep?.(w, h); // run-mode hook (enemies, waves)
  }
}

function collide(w, h) {
  const p = w.p;
  const ship = w.ship;
  const head = w.head;

  // The player's head against practice hulks.
  for (const d of w.dummies) {
    if (d.dead) continue;
    const n = contact(head, d);
    if (!n) continue;
    const vn = resolve(head, d, n, h, p.restitution);
    if (vn <= 0 || head.cool > 0) continue;
    head.cool = 0.08;
    const dmg = impactDamage(head.m, vn, p);
    const x = head.x + n.nx * head.r;
    const y = head.y + n.ny * head.r;
    if (dmg <= 0) {
      if (vn > 2) emit(w, { type: 'clank', x, y, vn });
      continue;
    }
    const v = velocity(d, h);
    const kick = dmg * p.knockPer * d.im;
    setVelocity(d, v.x + n.nx * kick, v.y + n.ny * kick, h);
    d.hp -= dmg;
    w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, p));
    w.stats.hits++;
    w.stats.total += dmg;
    const best = dmg > w.stats.best;
    if (best) w.stats.best = dmg;
    emit(w, { type: 'hit', id: d.id, x, y, nx: n.nx, ny: n.ny, vn, dmg, best });
    if (d.hp <= 0) {
      d.dead = p.dummyRespawn;
      w.stats.breaks++;
      emit(w, { type: 'break', id: d.id, x: d.x, y: d.y });
    }
  }

  for (const sp of w.spinners) {
    const post = STATIC(sp.cx, sp.cy, sp.r);
    // Head against head: a fast clash is a parry.
    const n = contact(head, sp.head);
    if (n) {
      const vn = closing(head, sp.head, n, h);
      const parry = vn > p.parryV;
      resolve(head, sp.head, n, h, parry ? p.parryRest : p.restitution);
      if (vn > 2 && sp.cool <= 0) {
        sp.cool = 0.12;
        const x = head.x + n.nx * head.r;
        const y = head.y + n.ny * head.r;
        if (parry) {
          ship.stun = p.parryStunMs;
          sp.stun = p.parryStunMs;
          w.hitstop = Math.max(w.hitstop, 60);
          w.stats.parries++;
          emit(w, { type: 'parry', x, y, vn });
        } else emit(w, { type: 'clank', x, y, vn });
      }
    }
    // The sparring head against the player's ship.
    const ns = contact(sp.head, ship);
    if (ns) {
      const vn = resolve(sp.head, ship, ns, h, p.restitution);
      if (vn > 0 && ship.cool <= 0) {
        ship.cool = 0.25;
        const dmg = impactDamage(sp.head.m, vn, p);
        if (dmg > 0) {
          ship.hp = Math.max(0, ship.hp - dmg);
          ship.hurtAgo = 0;
          w.stats.taken += dmg;
          w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, p));
          emit(w, { type: 'hurt', x: ship.x, y: ship.y, dmg });
        }
      }
    }
    // Posts are solid.
    for (const b of [head, ship]) {
      const np = contact(post, b);
      if (np) {
        const vn = resolve(post, b, np, h, 0.5);
        if (b === head && vn > 4) emit(w, { type: 'clank', x: b.x, y: b.y, vn });
      }
    }
  }
  if (ship.cool > 0) ship.cool -= h;

  // The ship bumps hulks without hurting them.
  for (const d of w.dummies) {
    if (d.dead) continue;
    const n = contact(ship, d);
    if (n) resolve(ship, d, n, h, 0.2);
  }

  const R = p.arenaRadius;
  arenaWall(ship, R, h);
  arenaWall(head, R, h);
  for (const d of w.dummies) if (!d.dead) arenaWall(d, R, h);
}

/** Apply a tuning change that needs more than a parameter write. */
export function applyParam(w, key, value) {
  w.p[key] = value;
  if (key === 'headMass') setMass(w.head, value);
  if (key === 'chainLength') w.len = value;
  if (key === 'links') buildChain(w);
  if (key === 'shipMass') setMass(w.ship, value); // used by run upgrades
  if (key === 'headRadius') w.head.r = value; // used by run upgrades
}

// Physics helpers shared with src/sim/enemies.js (run mode). Read-only use; not part of the sandbox.
export const kit = { body, integrate, quadDrag, maxLength, contact, closing, resolve, arenaWall, emit };
