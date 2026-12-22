// Free-floating salvage: fuel tanks, dead satellites and scrap plates. Each is a
// circle body with its own mass that drifts slowly, bounces off the wall, hulks,
// posts, the tug and each other, and can be grabbed (see grab.js). Thrown debris
// hurts hulks (and, in a run, enemies: see enemies.js) with its own mass; a fuel
// tank thrown hard enough bursts.
import { impactDamage, hitstopMs } from './rules.js';
import { vel, setVel, contact, resolve, wall, sweep } from './phys.js';
import { hyp } from './detmath.js';

export const KINDS = Object.freeze({
  tank: { m: 1.2, r: 0.75, label: 'fuel tank' },
  sat: { m: 2.5, r: 1.0, label: 'dead satellite' },
  plate: { m: 0.4, r: 0.5, label: 'scrap plate' },
  // Wreckage only (run mode): what a smashed enemy leaves behind. A loose head takes its enemy's mass and size.
  barrel: { m: 1.8, r: 0.8, label: 'turret barrel' },
  head: { m: 0.5, r: 0.55, label: 'loose head' },
});

// [kind, x, y, vx, vy, spin]: clear of the hulks, the sparring post and the start.
const SPOTS = [
  ['plate', 6, 1, -0.2, 0.3, 0.9],
  ['tank', -5, -5, 0.4, 0.2, -0.5],
  ['sat', -6, 1, 0.1, -0.3, 0.3],
  ['plate', -2, -9, 0.35, -0.1, -1.2],
  ['tank', 12, 9, -0.3, -0.2, 0.6],
  ['sat', 8, -6, -0.25, 0.15, -0.25],
  ['plate', 2, 10, 0.2, 0.25, 1.4],
];

function makeDebris(id, kind, x, y, vx, vy, spin, a, h, over = {}) {
  const k = KINDS[kind];
  const m = over.m ?? k.m;
  return {
    id,
    kind,
    label: over.label ?? k.label,
    x,
    y,
    px: x - vx * h,
    py: y - vy * h,
    ax: 0,
    ay: 0,
    m,
    im: 1 / m,
    r: over.r ?? k.r,
    hx: x,
    hy: y,
    hv: [vx, vy],
    a, // facing, for drawing
    spin,
    held: false,
    thrown: 0, // seconds since a throw that still count as "thrown"
    ignoreHead: 0,
    cool: 0,
    gone: 0, // seconds until a burst tank comes back
    wreck: false, // left by a smashed enemy: never respawns, fades out after `life` seconds
    life: Infinity,
  };
}

export function createDebris(p) {
  const h = 1 / p.hz / p.substeps;
  return SPOTS.map(([kind, x, y, vx, vy, spin], i) => makeDebris('x' + i, kind, x, y, vx, vy, spin, i * 0.7, h));
}

/**
 * Wreckage: a piece of salvage left by a smashed enemy (see enemies.js). It drifts, can be grabbed and
 * thrown like any salvage, and is removed after p.wreckLife seconds on the loose (blinking for the last
 * p.wreckFade). Past p.wreckCap loose pieces, the oldest starts fading at once. over: { m, r, label }.
 */
export function spawnWreck(w, kind, x, y, vx, vy, spin = 0, over = {}) {
  const p = w.p;
  const h = 1 / p.hz / p.substeps;
  w.wreckN = (w.wreckN || 0) + 1;
  const d = makeDebris('w' + w.wreckN, kind, x, y, vx, vy, spin, w.wreckN * 1.3, h, over);
  d.wreck = true;
  d.life = p.wreckLife;
  w.debris.push(d);
  const loose = w.debris.filter((o) => o.wreck && !o.held && o.life > p.wreckFade);
  for (let i = 0; i < loose.length - p.wreckCap; i++) loose[i].life = p.wreckFade;
  return d;
}

/** Whether a fading piece of wreckage is in the "off" half of its blink (for the views). */
export function wreckBlink(d, fade) {
  return d.wreck && d.life < fade && Math.floor(d.life * 8) % 2 === 1;
}

const live = (d) => !d.held && !d.gone;

/** Per-tick timers and respawns. */
export function tickDebris(w, dt) {
  const h = dt / w.p.substeps;
  let drop = false;
  for (const d of w.debris) {
    if (d.wreck) {
      // A burst wreck tank is gone for good; loose wreckage runs down its clock.
      if (!d.held) d.life -= dt;
      if (d.gone > 0 || (d.life <= 0 && !d.held)) {
        d.gone = 1;
        d.dropped = true;
        drop = true;
        continue;
      }
    }
    if (d.thrown > 0) d.thrown = Math.max(0, d.thrown - dt);
    if (d.ignoreHead > 0) d.ignoreHead = Math.max(0, d.ignoreHead - dt);
    if (d.cool > 0) d.cool -= dt;
    if (d.gone > 0) {
      d.gone -= dt;
      if (d.gone <= 0) {
        d.gone = 0;
        d.x = d.hx;
        d.y = d.hy;
        setVel(d, d.hv[0], d.hv[1], h);
        w.events.push({ type: 'respawn', id: d.id, x: d.x, y: d.y, t: w.t });
      }
    }
  }
  if (drop) w.debris = w.debris.filter((d) => !d.dropped);
}

/** Integrate free debris (and sweep anything moving fast so it can't tunnel). */
export function integrateDebris(w, h) {
  for (const d of w.debris) {
    if (!live(d)) continue;
    const v = vel(d, h);
    const s = hyp(v.x, v.y);
    // Thrown debris slows back down to a drift; drifting debris keeps drifting.
    const k = 1 - (s > 3 ? 0.5 : 0.01) * h;
    d.px = d.x;
    d.py = d.y;
    d.x += v.x * h * k + d.ax * h * h;
    d.y += v.y * h * k + d.ay * h * h;
    d.ax = 0;
    d.ay = 0;
    d.a += d.spin * h;
    if (hyp(d.x - d.px, d.y - d.py) > d.r * 0.5) sweep(d, solids(w));
  }
}

/** Static and heavy things a fast free body is swept against. */
export function solids(w) {
  const out = [];
  for (const d of w.dummies) if (!d.dead) out.push(d);
  for (const e of w.enemies ?? []) if (!e.dead) out.push(e); // run mode
  for (const sp of w.spinners) out.push({ x: sp.cx, y: sp.cy, r: sp.r });
  return out;
}

/** A hit on a practice hulk from something other than the head (mirrors world.js). */
function hitHulk(w, d, dmg, x, y, nx, ny, vn, h) {
  const p = w.p;
  const v = vel(d, h);
  const kick = dmg * p.knockPer * d.im;
  setVel(d, v.x + nx * kick, v.y + ny * kick, h);
  d.hp -= dmg;
  w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, p));
  w.stats.hits++;
  w.stats.total += dmg;
  const best = dmg > w.stats.best;
  if (best) w.stats.best = dmg;
  w.events.push({ type: 'hit', id: d.id, x, y, nx, ny, vn, dmg, best, t: w.t });
  if (d.hp <= 0) {
    d.dead = p.dummyRespawn;
    w.stats.breaks++;
    w.events.push({ type: 'break', id: d.id, x: d.x, y: d.y, t: w.t });
  }
}

/** A fuel tank goes off: splash the hulks here, and whatever the plugins (run enemies) add. */
export function burst(w, tank, h) {
  const p = w.p;
  tank.gone = p.debrisRespawn;
  w.stats.bursts++;
  w.events.push({ type: 'burst', id: tank.id, x: tank.x, y: tank.y, t: w.t });
  for (const d of w.dummies) {
    if (d.dead) continue;
    const dx = d.x - tank.x;
    const dy = d.y - tank.y;
    const dist = hyp(dx, dy) || 1;
    const reach = p.tankBurstR + d.r;
    if (dist > reach) continue;
    const dmg = p.tankBurstDmg * (1 - (0.5 * dist) / reach);
    hitHulk(w, d, dmg, d.x - (dx / dist) * d.r, d.y - (dy / dist) * d.r, dx / dist, dy / dist, 0, h);
  }
  for (const pl of w.plugins) pl.burst?.(w, tank, h);
}

/** Debris collisions, run after world.js's own collision pass each substep. */
export function collideDebris(w, h) {
  const p = w.p;
  const ds = w.debris;
  for (let i = 0; i < ds.length; i++) {
    const a = ds[i];
    if (!live(a)) continue;
    // Against practice hulks: this is where thrown salvage does damage.
    for (const d of w.dummies) {
      if (d.dead) continue;
      const n = contact(a, d);
      if (!n) continue;
      const vn = resolve(a, d, n, h, 0.4);
      if (vn <= 0 || a.cool > 0) continue;
      a.cool = 0.08;
      const x = a.x + n.nx * a.r;
      const y = a.y + n.ny * a.r;
      if (a.kind === 'tank' && vn > p.tankBurstV) {
        hitHulk(w, d, impactDamage(a.m, vn, p), x, y, n.nx, n.ny, vn, h);
        burst(w, a, h);
        break;
      }
      const dmg = impactDamage(a.m, vn, p);
      if (dmg > 0) hitHulk(w, d, dmg, x, y, n.nx, n.ny, vn, h);
      else if (vn > 2) w.events.push({ type: 'clank', x, y, vn, t: w.t });
    }
    if (a.gone) continue;
    for (const sp of w.spinners) {
      const post = { x: sp.cx, y: sp.cy, px: sp.cx, py: sp.cy, im: 0, m: 0, r: sp.r };
      const n = contact(post, a);
      if (n) resolve(post, a, n, h, 0.5);
      const nh = contact(sp.head, a);
      if (nh) resolve(sp.head, a, nh, h, 0.4);
    }
    const ns = contact(w.ship, a);
    if (ns) resolve(w.ship, a, ns, h, 0.2);
    // The head (or whatever it holds) shoves debris around.
    const nh = a.ignoreHead <= 0 ? contact(w.head, a) : null;
    if (nh) {
      const vn = resolve(w.head, a, nh, h, 0.3);
      if (vn > 4) w.events.push({ type: 'clank', x: w.head.x + nh.nx * w.head.r, y: w.head.y + nh.ny * w.head.r, vn, t: w.t });
    }
    for (let j = i + 1; j < ds.length; j++) {
      const b = ds[j];
      if (!live(b)) continue;
      const n = contact(a, b);
      if (n) resolve(a, b, n, h, 0.5);
    }
    wall(a, p.arenaRadius, h);
  }
}
