// Pure game rules: steering force, impact damage and hitstop.

import { hyp } from './detmath.js';

/** Clamp a 2D offset to a maximum length. */
export function clampOffset(ox, oy, max) {
  const m = hyp(ox, oy);
  if (m <= max || m === 0) return { x: ox, y: oy };
  return { x: (ox / m) * max, y: (oy / m) * max };
}

/**
 * The ship's engine: a critically damped spring toward a target offset,
 * capped at thrustMax. At rest the ship cruises where k·offset = c·velocity.
 */
export function thrustForce(ox, oy, vx, vy, p) {
  const c = 2 * Math.sqrt(p.springK * p.shipMass);
  let fx = p.springK * ox - c * vx;
  let fy = p.springK * oy - c * vy;
  const m = hyp(fx, fy);
  if (m > p.thrustMax) {
    fx = (fx / m) * p.thrustMax;
    fy = (fy / m) * p.thrustMax;
  }
  return { x: fx, y: fy };
}

/** Damage grows with the square of closing speed above a threshold, capped per hit. */
export function impactDamage(mass, closingSpeed, p) {
  const over = closingSpeed - p.dmgV0;
  if (over <= 0) return 0;
  return Math.min(p.dmgMax, p.dmgK * mass * over * over);
}

/** How long the world freezes after a hit, in milliseconds. */
export function hitstopMs(dmg, p) {
  if (dmg <= 0) return 0;
  return Math.min(p.hitstopMax, p.hitstopBase + p.hitstopPer * dmg);
}
