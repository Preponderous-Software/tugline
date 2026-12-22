// Small Verlet helpers for the grab/debris modules. They mirror the private helpers
// in world.js (velocity, contact, resolve, arena wall) so debris.js and grab.js
// don't have to import world.js, which imports them.

import { hyp } from './detmath.js';

export function vel(b, h) {
  return { x: (b.x - b.px) / h, y: (b.y - b.py) / h };
}

export function setVel(b, vx, vy, h) {
  b.px = b.x - vx * h;
  b.py = b.y - vy * h;
}

export function setBodyMass(b, m) {
  b.m = m;
  b.im = m > 0 ? 1 / m : 0;
}

/** Overlap between two circles: unit normal from a to b and penetration depth. */
export function contact(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = hyp(dx, dy);
  const pen = a.r + b.r - d;
  if (pen <= 0) return null;
  if (d === 0) return { nx: 1, ny: 0, pen };
  return { nx: dx / d, ny: dy / d, pen };
}

/** Separate two bodies and bounce them; returns the closing speed before the bounce. */
export function resolve(a, b, n, h, e) {
  const wsum = a.im + b.im;
  if (wsum === 0) return 0;
  const va = vel(a, h);
  const vb = vel(b, h);
  const vn = (va.x - vb.x) * n.nx + (va.y - vb.y) * n.ny;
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
  setVel(a, va.x, va.y, h);
  setVel(b, vb.x, vb.y, h);
  return vn;
}

// The arena edge is soft: past it a body feels a growing pull home (like a tether to the
// salvage field) instead of hitting a wall, so open space doesn't feel boxed in. A hard
// stop remains ARENA_SOFT metres further out so nothing can leave for good.
export const ARENA_SOFT = 8; // m of soft band beyond the edge
const PULL = 5; // m/s² of inward pull per metre past the edge
const BRAKE = 2.5; // per second, damping on outward speed while past the edge

/** Keep a body in the round arena: a soft pull past radius R, a hard bounce at R + ARENA_SOFT. */
export function wall(b, R, h) {
  const d = hyp(b.x, b.y);
  const lim = R - b.r;
  if (d <= lim) return;
  const nx = b.x / d;
  const ny = b.y / d;
  const v = vel(b, h);
  const over = d - lim;
  const hard = over > ARENA_SOFT;
  if (hard) {
    b.x = nx * (lim + ARENA_SOFT);
    b.y = ny * (lim + ARENA_SOFT);
  }
  const vn = v.x * nx + v.y * ny;
  if (hard && vn > 0) {
    v.x -= 1.5 * vn * nx;
    v.y -= 1.5 * vn * ny;
  } else {
    const a = PULL * Math.min(over, ARENA_SOFT) + (vn > 0 ? BRAKE * vn : 0);
    v.x -= a * nx * h;
    v.y -= a * ny * h;
  }
  setVel(b, v.x, v.y, h);
}

/**
 * Continuous (swept-circle) test. The body moved from (px, py) to (x, y) this substep;
 * if that path enters any target circle before the end, the body is moved back to just
 * inside first contact, keeping its velocity, so the normal contact pass bounces it.
 * Targets are { x, y, r }. Returns the target hit, or null.
 */
export function sweep(b, targets) {
  const dx = b.x - b.px;
  const dy = b.y - b.py;
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  let best = 2;
  let hit = null;
  for (const c of targets) {
    const R = b.r + c.r;
    const fx = b.px - c.x;
    const fy = b.py - c.y;
    const cq = fx * fx + fy * fy - R * R;
    if (cq <= 0) continue; // already touching at the start: the contact pass handles it
    const bq = 2 * (fx * dx + fy * dy);
    const disc = bq * bq - 4 * a * cq;
    if (disc < 0) continue;
    const t = (-bq - Math.sqrt(disc)) / (2 * a);
    if (t >= 0 && t < 1 && t < best) {
      best = t;
      hit = c;
    }
  }
  if (!hit) return null;
  const cx = b.px + dx * best;
  const cy = b.py + dy * best;
  const R = b.r + hit.r;
  const nx = (cx - hit.x) / R;
  const ny = (cy - hit.y) / R;
  // Sit 2 cm inside the target so the contact pass sees the overlap.
  b.x = hit.x + nx * (R - 0.02);
  b.y = hit.y + ny * (R - 0.02);
  b.px = b.x - dx;
  b.py = b.y - dy;
  return hit;
}
