// Gravity wells: a derelict reactor core whose pull bends the tug, the chain and the head.
// Pure functions, no DOM, no randomness. The world keeps a list w.wells; each well's
// effective pull is well.strength (a per-well multiplier) times the tunable p.wellStrength.
//
// Pull: a softened inverse square, a = G / (d² + r²), pointing at the well, capped at
// p.wellAccelMax so a body skimming the core never gets flung. r (the well's radius) is the
// softening length, so the pull peaks smoothly at the core instead of blowing up.

import { hyp } from './detmath.js';

/** One well per arena: a dead reactor core off to the lower right, between two hulks. */
export const WELL_SPOTS = [{ x: 13, y: 9, strength: 1, radius: 1.6 }];

export function createWells() {
  return WELL_SPOTS.map((s) => ({ ...s }));
}

/**
 * Gravitational acceleration (m/s²) at world point (x, y).
 * Pass `out` to reuse an object in hot loops; otherwise a new { x, y } is returned.
 */
export function gravityAccel(w, x, y, out = { x: 0, y: 0 }) {
  out.x = 0;
  out.y = 0;
  const wells = w.wells;
  const G = w.p.wellStrength || 0;
  if (!wells || G <= 0) return out;
  const cap = w.p.wellAccelMax;
  for (let i = 0; i < wells.length; i++) {
    const well = wells[i];
    const gm = G * well.strength;
    if (gm <= 0) continue;
    const dx = well.x - x;
    const dy = well.y - y;
    const d2 = dx * dx + dy * dy;
    const d = Math.sqrt(d2);
    if (d === 0) continue;
    let a = gm / (d2 + well.radius * well.radius);
    if (a > cap) a = cap;
    out.x += (dx / d) * a;
    out.y += (dy / d) * a;
  }
  // Two overlapping wells could add past the cap; clamp the total too.
  const m = hyp(out.x, out.y);
  if (m > cap) {
    out.x *= cap / m;
    out.y *= cap / m;
  }
  return out;
}

const scratch = { x: 0, y: 0 };

/** Add the wells' pull to every body in `bodies` (mass-independent, like real gravity). */
export function applyGravity(w, bodies) {
  if (!w.wells || !(w.p.wellStrength > 0)) return;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    gravityAccel(w, b.x, b.y, scratch);
    b.ax += scratch.x;
    b.ay += scratch.y;
  }
}
