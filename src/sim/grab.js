// Grab anything, throw it, and throw and recall the head itself.
//
// One Grab button, edge-triggered:
//  - Holding something: let go. It flies off with the head's velocity (a throw).
//  - Head touching debris, or a stunned enemy: latch it. Its mass blends into the chain end over
//    grabBlendMs, as a spread-out inelastic catch, so heavy salvage hits hard and
//    drags the tug while light salvage stays quick. Damage uses the combined mass.
//  - Otherwise: the head comes off the chain and flies free. The tug is unarmed
//    until it's back. Hold Reel in (or press Grab again) to winch it home; it
//    re-latches when it's close.
import { vel, setVel, setBodyMass, sweep } from './phys.js';
import { createDebris, tickDebris, integrateDebris, collideDebris, solids } from './debris.js';

export const GRAB_DEFAULTS = Object.freeze({
  grabReach: 0.7, // m of gap between head and debris that still counts as touching
  grabBlendMs: 100,
  recallSpeed: 20, // m/s cap on the free head's speed toward the tug
  recallK: 6, // 1/s: wanted speed per metre of distance, so it slows as it arrives
  recallGain: 8, // 1/s: how hard the winch chases the wanted speed
  recallForceMax: 25, // N; the tug feels the same pull the other way
  latchDist: 2.4, // m from the tug at which a free head re-latches
  autoLatchAfter: 0.6, // s: a free head drifting back this long after a throw re-latches by itself
  grabEnemyHoldMs: 1600, // a grabbed enemy slips free after this long if it isn't thrown
  grabEnemyDazeMs: 450, // it stays dazed (no steering) this long after being thrown or slipping free
  debrisRespawn: 8, // s before a burst fuel tank is replaced
  wreckLife: 20, // s a smashed enemy's salvage stays on the loose before it's gone
  wreckFade: 2, // s of blinking before it goes
  wreckCap: 16, // loose wreckage pieces at once; past this the oldest starts fading
  tankBurstV: 16, // m/s closing speed that bursts a thrown fuel tank
  tankBurstDmg: 25, // splash damage at the centre of a burst
  tankBurstR: 3.5, // m
});

/** Called once from createWorld: fills in grab tuning, spawns debris, returns the grab state. */
export function initGrab(w) {
  for (const [k, v] of Object.entries(GRAB_DEFAULTS)) if (!(k in w.p)) w.p[k] = v;
  w.debris = createDebris(w.p);
  Object.assign(w.stats, { grabs: 0, throws: 0, releases: 0, latches: 0, bursts: 0 });
  w.grab = {
    head: w.head, // the chain end this state belongs to (the chain can be rebuilt)
    held: null, // debris on the hook
    blend: 1, // 0..1 progress of blending the held mass in
    catchV: { x: 0, y: 0 }, // velocity the held debris had when caught
    from: { x: 0, y: 0 }, // where the held debris sat relative to the head at the catch (drawn closing in)
    free: false, // head off the chain
    freeT: 0,
    auto: false, // Grab pressed while free: winch home without holding Reel in
    recalling: false,
    pending: false,
    target: null, // debris the head could grab right now (for the views)
  };
  return w.grab;
}

/** Remember a Grab press even if it lands during hitstop. */
export function queueGrab(w, input) {
  if (input && input.grab) w.grab.pending = true;
}

/** Whether the last chain link should skip its constraint to the head. */
export function headFree(w) {
  return !!(w.grab && w.grab.free);
}

const ease = (t) => t * t * (3 - 2 * t);

function nearestReachable(w) {
  const head = w.head;
  let best = null;
  let bestGap = w.p.grabReach;
  for (const d of w.debris) {
    if (d.held || d.gone) continue;
    const gap = Math.hypot(d.x - head.x, d.y - head.y) - d.r - w.p.headRadius;
    if (gap <= bestGap) {
      bestGap = gap;
      best = d;
    }
  }
  // A stunned enemy can be grabbed like salvage (run mode; mines and the boss can't).
  for (const e of w.enemies ?? []) {
    if (e.dead || e.held || !e.grabbable || !(e.stun > 0)) continue;
    const gap = Math.hypot(e.x - head.x, e.y - head.y) - e.r - w.p.headRadius;
    if (gap <= bestGap) {
      bestGap = gap;
      best = e;
    }
  }
  return best;
}

function emit(w, e) {
  e.t = w.t;
  w.events.push(e);
}

function latchDebris(w, d, h) {
  const g = w.grab;
  const v = vel(d, h);
  g.held = d;
  g.blend = 0;
  g.catchV = v;
  g.from = { x: d.x - w.head.x, y: d.y - w.head.y };
  d.held = true;
  d.thrown = 0;
  g.heldT = d.grabbable ? w.p.grabEnemyHoldMs / 1000 : 0;
  if (d.grabbable) w.stats.enemyGrabs = (w.stats.enemyGrabs || 0) + 1;
  w.stats.grabs++;
  w.head.r = Math.max(w.p.headRadius, d.r);
  emit(w, { type: 'grab', id: d.id, kind: d.kind, label: d.label, enemy: !!d.grabbable, m: d.m, x: d.x, y: d.y });
}

/** The head's mass or radius was retuned (upgrade, Tune slider): put any held salvage back on top. */
export function refitHead(w) {
  const g = w.grab;
  const d = g.head === w.head ? g.held : null;
  setBodyMass(w.head, w.p.headMass + (d ? d.m * ease(g.blend) : 0));
  w.head.r = d ? Math.max(w.p.headRadius, d.r) : w.p.headRadius;
}

/** Let go of the held debris: it keeps the head's velocity, and the head keeps its own. */
export function throwHeld(w, h) {
  const g = w.grab;
  const d = g.held;
  if (!d) return;
  const head = w.head;
  const v = vel(head, h);
  d.x = head.x;
  d.y = head.y;
  setVel(d, v.x, v.y, h);
  d.held = false;
  d.thrown = 1.5;
  d.ignoreHead = 0.3;
  if (d.grabbable) d.stun = Math.max(d.stun, w.p.grabEnemyDazeMs / 1000); // flies, doesn't steer
  setBodyMass(head, w.p.headMass);
  head.r = w.p.headRadius;
  g.held = null;
  g.blend = 1;
  w.stats.throws++;
  emit(w, { type: 'throw', id: d.id, kind: d.kind, enemy: !!d.grabbable, x: d.x, y: d.y, speed: Math.hypot(v.x, v.y) });
}

/** The held enemy recovers (or died): it drops off the head, keeping the head's velocity, not counted as a throw. */
function releaseEnemy(w, h) {
  const e = w.grab.held;
  if (!e.dead) {
    e.stun = Math.max(e.stun, w.p.grabEnemyDazeMs / 1000);
    const v = vel(w.head, h);
    e.x = w.head.x;
    e.y = w.head.y;
    setVel(e, v.x, v.y, h);
    e.held = false;
    e.ignoreHead = 0.3;
    emit(w, { type: 'release-enemy', id: e.id, x: e.x, y: e.y });
  } else e.held = false;
  setBodyMass(w.head, w.p.headMass);
  w.head.r = w.p.headRadius;
  w.grab.held = null;
  w.grab.blend = 1;
}

function detachHead(w) {
  const g = w.grab;
  g.free = true;
  g.freeT = 0;
  g.auto = false;
  w.stats.releases++;
  emit(w, { type: 'release', x: w.head.x, y: w.head.y });
}

/** Put the head back on the chain, laying the links straight between tug and head. */
function relatch(w, h) {
  const g = w.grab;
  const ship = w.ship;
  const head = w.head;
  const vs = vel(ship, h);
  const vh = vel(head, h);
  const n = w.nodes.length - 1;
  const dist = Math.hypot(head.x - ship.x, head.y - ship.y);
  w.len = Math.min(w.p.reelMax, Math.max(w.len, dist));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const b = w.nodes[i];
    b.x = ship.x + (head.x - ship.x) * t;
    b.y = ship.y + (head.y - ship.y) * t;
    setVel(b, vs.x + (vh.x - vs.x) * t, vs.y + (vh.y - vs.y) * t, h);
  }
  g.free = false;
  g.auto = false;
  g.recalling = false;
  w.stats.latches++;
  emit(w, { type: 'latch', x: head.x, y: head.y });
}

function press(w, h) {
  const g = w.grab;
  if (g.held) return throwHeld(w, h);
  if (g.free) {
    g.auto = !g.auto;
    return;
  }
  const d = nearestReachable(w);
  if (d) return latchDebris(w, d, h);
  detachHead(w);
}

/** Once per tick, after hitstop: handle presses, blend held mass in, re-latch a returning head. */
export function grabTick(w, input, dt) {
  const g = w.grab;
  const p = w.p;
  const h = dt / p.substeps;
  tickDebris(w, dt);
  if (g.head !== w.head) {
    // The chain was rebuilt (Tune: link count): the new head starts empty and attached.
    if (g.held) {
      g.held.held = false;
      g.held = null;
    }
    g.free = false;
    g.head = w.head;
  }
  if (g.held?.grabbable) {
    // A held enemy recovers: it slips off the hook (no throw) after a moment, or is gone.
    g.heldT -= dt;
    if (g.held.dead || g.heldT <= 0) releaseEnemy(w, h);
  }
  if (g.pending) {
    g.pending = false;
    press(w, h);
  }
  const head = w.head;
  if (g.held) {
    // Blend the held mass in; each slice of mass brings its own momentum (inelastic catch).
    g.blend = Math.min(1, g.blend + (dt * 1000) / p.grabBlendMs);
    const target = p.headMass + g.held.m * ease(g.blend);
    const dm = target - head.m;
    if (dm > 0) {
      const v = vel(head, h);
      const m1 = head.m + dm;
      setVel(head, (head.m * v.x + dm * g.catchV.x) / m1, (head.m * v.y + dm * g.catchV.y) / m1, h);
    }
    setBodyMass(head, target);
  }
  if (g.free) {
    g.freeT += dt;
    g.recalling = g.auto || (input.reel || 0) > 0.1;
    const dist = Math.hypot(head.x - w.ship.x, head.y - w.ship.y);
    if ((g.recalling || g.freeT > p.autoLatchAfter) && dist < p.latchDist) relatch(w, h);
  } else g.recalling = false;
  g.target = !g.held && !g.free ? nearestReachable(w) : null;
}

/** Substep forces: the winch pulling a free head home (and the tug toward it). */
export function grabForces(w, h) {
  const g = w.grab;
  if (!g.free || !g.recalling) return;
  const p = w.p;
  const s = w.ship;
  const hd = w.head;
  const dx = s.x - hd.x;
  const dy = s.y - hd.y;
  const d = Math.hypot(dx, dy) || 1;
  const want = Math.min(p.recallSpeed, p.recallK * Math.max(0, d - 1.2));
  const vs = vel(s, h);
  const vh = vel(hd, h);
  let fx = hd.m * p.recallGain * ((dx / d) * want - (vh.x - vs.x));
  let fy = hd.m * p.recallGain * ((dy / d) * want - (vh.y - vs.y));
  const f = Math.hypot(fx, fy);
  if (f > p.recallForceMax) {
    fx *= p.recallForceMax / f;
    fy *= p.recallForceMax / f;
  }
  hd.ax += fx * hd.im;
  hd.ay += fy * hd.im;
  s.ax -= fx * s.im;
  s.ay -= fy * s.im;
}

/** Substep, after integration: move debris, and sweep a free head so it can't tunnel. */
export function stepFree(w, h) {
  integrateDebris(w, h);
  const hd = w.head;
  if (w.grab.free && Math.hypot(hd.x - hd.px, hd.y - hd.py) > hd.r * 0.5) sweep(hd, solids(w));
}

/** Substep, after world.js's collisions: debris collisions, then pin held debris to the head. */
export function afterCollide(w, h) {
  collideDebris(w, h);
  const g = w.grab;
  const d = g.held;
  if (!d) return;
  const k = 1 - ease(g.blend);
  d.x = w.head.x + g.from.x * k;
  d.y = w.head.y + g.from.y * k;
  d.px = w.head.px + g.from.x * k;
  d.py = w.head.py + g.from.y * k;
  if (d.spin) d.a += d.spin * h;
}
