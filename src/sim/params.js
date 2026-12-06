// Tuning values. Units: metres, kilograms, seconds; the ship's radius is 1 m.
// Starting numbers come from the design notes in README.md; the Tune panel edits them live.
export const DEFAULTS = Object.freeze({
  // Ship
  shipMass: 1.0,
  shipRadius: 1.0,
  springK: 40, // N per metre of offset; damping is set to critical from this
  thrustMax: 30, // N, the cap on the ship's engine force
  offsetMax: 8, // m, the farthest the steering target can sit from the ship
  shipSoftSpeed: 10, // m/s, above this quadratic drag kicks in
  shipDragQ: 0.02,
  dampShip: 0.2, // per second; low so the tug drifts like it is in space

  // Chain and head
  headMass: 0.6,
  headRadius: 0.6,
  links: 8,
  linkMass: 0.02,
  chainLength: 3.5,
  reelRate: 1.5, // m/s
  reelMin: 1.5,
  reelMax: 5,
  headDragQ: 0.005,
  dampLink: 0.1,
  dampHead: 0.05,

  // Simulation
  hz: 120,
  substeps: 6,
  iterations: 2,

  // Hits
  dmgK: 0.25,
  dmgV0: 6, // m/s closing speed below which a hit does nothing
  dmgMax: 60,
  hitstopBase: 40, // ms
  hitstopPer: 2, // ms per damage point
  hitstopMax: 120,
  knockPer: 0.5, // extra N·s of knockback per damage point
  restitution: 0.3,
  parryV: 8, // m/s head-vs-head closing speed that counts as a parry
  parryRest: 0.8,
  parryStunMs: 150,

  // Arena and practice targets
  arenaRadius: 30, // m to the soft edge; see phys.js wall()
  dummyMass: 2,
  dummyRadius: 1.4,
  dummyHp: 200,
  dummySpring: 6,
  dummyRespawn: 2,
  spinnerArm: 3.2,
  spinnerOmega: 2.8, // rad/s
  shipHp: 100,
  shipRegen: 10, // hp per second, after a short delay

  // Gravity well (src/sim/gravity.js): pull = wellStrength / (d² + r²) m/s², capped.
  wellStrength: 80, // 0 switches the well off
  wellAccelMax: 14, // m/s², the most any well can pull
});

// Sliders shown in the Tune panel: [key, label, min, max, step].
export const TUNABLE = [
  ['headMass', 'Head mass (kg)', 0.2, 2, 0.05],
  ['chainLength', 'Chain length (m)', 1.5, 5, 0.1],
  ['links', 'Chain links', 3, 16, 1],
  ['springK', 'Steering spring', 10, 100, 1],
  ['thrustMax', 'Engine force (N)', 10, 80, 1],
  ['headDragQ', 'Head drag', 0, 0.03, 0.001],
  ['dmgV0', 'Damage threshold (m/s)', 0, 15, 0.5],
  ['dmgK', 'Damage scale', 0.05, 1, 0.01],
  ['hitstopBase', 'Hitstop base (ms)', 0, 100, 5],
  ['hitstopMax', 'Hitstop cap (ms)', 0, 250, 5],
  ['restitution', 'Bounciness', 0, 1, 0.05],
  ['spinnerOmega', 'Sparring post spin', 0, 6, 0.1],
  ['wellStrength', 'Gravity well pull', 0, 250, 5],
];
