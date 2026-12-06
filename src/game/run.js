// A wave run: about 8 waves of escalating enemies spawning at the arena edge, then a boss.
// Between waves the player picks 1 of 3 upgrades that change the physics.
// Pure logic (no DOM, no Math.random): the seed decides spawn spots and upgrade offers.
import { applyParam, kit } from '../sim/world.js';
import { installEnemies, spawnEnemy, addTwinHead } from '../sim/enemies.js';

/** Wave mixes. The last one is the boss wave. */
export const WAVES = [
  { skiff: 2 },
  { skiff: 3, mine: 2 },
  { skiff: 2, turret: 1, mine: 2 },
  { rival: 1, skiff: 3 },
  { turret: 2, mine: 3, skiff: 2 },
  { rival: 2, skiff: 2, mine: 2 },
  { rival: 1, turret: 2, skiff: 3, mine: 2 },
  { rival: 2, turret: 2, skiff: 4 },
  { boss: 1, skiff: 2 },
];

const HEAL_BETWEEN_WAVES = 35;
const RUN_HP = 150;

/**
 * Upgrades. Each changes how the physics behaves rather than adding a flat stat.
 * keys: the parameters it changes (checked by the tests). max: how many times it can be taken.
 */
export const UPGRADES = [
  {
    id: 'longline',
    name: 'Long line',
    blurb: 'Chain +1.2 m and reels out 1.5 m further. Wider arc, faster tip, slower to wind up.',
    keys: ['reelMax', 'chainLength'],
    max: 2,
    apply(w) {
      applyParam(w, 'reelMax', w.p.reelMax + 1.5);
      applyParam(w, 'chainLength', Math.min(w.p.reelMax, w.len + 1.2));
    },
  },
  {
    id: 'wrecker',
    name: 'Wrecking ball',
    blurb: 'Head 1.6× heavier and bigger. Hits much harder, spins up slower, drags your tug around.',
    keys: ['headMass', 'headRadius'],
    max: 2,
    apply(w) {
      applyParam(w, 'headMass', w.p.headMass * 1.6);
      applyParam(w, 'headRadius', w.p.headRadius + 0.15);
    },
  },
  {
    id: 'bungee',
    name: 'Bungee line',
    blurb: 'The chain stretches under load and snaps back, slinging the head.',
    keys: ['chainStiff'],
    max: 1,
    apply(w) {
      applyParam(w, 'chainStiff', 0.12);
    },
  },
  {
    id: 'hauler',
    name: 'Hauler engine',
    blurb: 'Engine 1.5× stronger, but the tug is 1.4× heavier: more pull, more inertia.',
    keys: ['thrustMax', 'springK', 'shipMass'],
    max: 2,
    apply(w) {
      applyParam(w, 'thrustMax', w.p.thrustMax * 1.5);
      applyParam(w, 'springK', w.p.springK * 1.25);
      applyParam(w, 'shipMass', w.p.shipMass * 1.4);
    },
  },
  {
    id: 'deflector',
    name: 'Deflector rim',
    blurb: 'Parries trigger at 5 m/s instead of 8, and stun the rival for over a second.',
    keys: ['parryV', 'parryEnemyStunMs'],
    max: 1,
    apply(w) {
      applyParam(w, 'parryV', 5);
      applyParam(w, 'parryEnemyStunMs', 1200);
    },
  },
  {
    id: 'magnet',
    name: 'Magnet head',
    blurb: 'Enemies and shots within 7 m drift toward your head.',
    keys: ['magnet'],
    max: 2,
    apply(w) {
      applyParam(w, 'magnet', (w.p.magnet || 0) + 12);
    },
  },
  {
    id: 'twin',
    name: 'Twin head',
    blurb: 'A second, lighter head on its own short chain. It swings on a different rhythm.',
    keys: ['twinHead'],
    max: 1,
    apply(w) {
      applyParam(w, 'twinHead', 1);
      addTwinHead(w);
    },
  },
  {
    id: 'winch',
    name: 'Fast winch',
    blurb: 'Reels twice as fast and 0.5 m shorter. Pull in hard for a huge spin-up.',
    keys: ['reelRate', 'reelMin'],
    max: 2,
    apply(w) {
      applyParam(w, 'reelRate', w.p.reelRate * 2);
      applyParam(w, 'reelMin', Math.max(0.8, w.p.reelMin - 0.5));
    },
  },
  {
    id: 'bouncy',
    name: 'Spring plating',
    blurb: 'Your head rebounds off hulls instead of thudding: keep the speed for the next hit.',
    keys: ['restitution'],
    max: 1,
    apply(w) {
      applyParam(w, 'restitution', 0.65);
    },
  },
  {
    id: 'ram',
    name: 'Ram prow',
    blurb: 'Your hull hurts what it hits instead of you. The tug gets 0.3 kg heavier.',
    keys: ['ramPlate', 'shipMass'],
    max: 1,
    apply(w) {
      applyParam(w, 'ramPlate', 1);
      applyParam(w, 'shipMass', w.p.shipMass + 0.3);
    },
  },
];

/** FNV-1a: string → 32-bit seed. */
export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (const ch of String(str)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator. Returns a function giving [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Today's seed, from the local date: everyone playing on the same day gets the same run. */
export function dailySeed(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/**
 * A new run. opts.quick (tests and smoke only): one enemy per wave, weaker enemies, faster spawns.
 */
export function createRun(seed, opts = {}) {
  return {
    seed: String(seed),
    quick: !!opts.quick,
    wave: 0,
    waves: WAVES.length,
    phase: 'fight', // fight | pick | over
    timer: 0,
    queue: [],
    offers: null,
    picks: [],
    counts: {},
    result: null, // 'dead' | 'victory'
    bossRage: false,
    time: 0,
    spawnRng: rng(hashSeed(seed) ^ 0x5bd1e995),
  };
}

/** The 3 upgrades offered after `wave`, from the seed, the wave number and what has been taken. */
export function offersFor(run, wave = run.wave) {
  const r = rng(hashSeed(run.seed) ^ Math.imul(wave + 1, 0x9e3779b1));
  const pool = UPGRADES.filter((u) => (run.counts[u.id] || 0) < u.max);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 3);
}

export const runPlugin = { tick: tickRun };

/** Turn a sandbox world into a run world and start wave 1. */
export function startRun(w, run) {
  w.dummies = [];
  w.spinners = [];
  installEnemies(w);
  applyParam(w, 'shipRegen', 0); // no regen in a run
  applyParam(w, 'shipHp', RUN_HP); // a sturdier hull to make up for it
  w.ship.hp = w.p.shipHp;
  w.run = run;
  if (!w.plugins.includes(runPlugin)) w.plugins.push(runPlugin);
  beginWave(w, run, 1);
}

function mixList(mix) {
  const out = [];
  // Boss and heavies first so the wave's threat shows early; small fry fill in.
  for (const type of ['boss', 'rival', 'turret', 'skiff', 'mine']) for (let i = 0; i < (mix[type] || 0); i++) out.push(type);
  return out;
}

function beginWave(w, run, n) {
  run.wave = n;
  run.phase = 'fight';
  run.offers = null;
  run.timer = run.quick ? 0.4 : 1.8; // a beat for the banner before the first spawn
  const mix = WAVES[n - 1];
  let list = mixList(mix);
  if (run.quick) list = list.slice(0, 1);
  run.queue = list;
  const shown = {}; // what actually spawns (quick runs trim the list)
  for (const t of list) shown[t] = (shown[t] || 0) + 1;
  kit.emit(w, { type: 'wave', n, of: run.waves, boss: !!mix.boss, mix: shown });
}

function spawnAtEdge(w, run, type) {
  const s = w.ship;
  const a = Math.atan2(s.y, s.x) + Math.PI + (run.spawnRng() - 0.5) * 2.2;
  const R = w.p.arenaRadius - 2.5;
  return spawnEnemy(w, type, Math.cos(a) * R, Math.sin(a) * R, { hpMul: run.quick ? 0.35 : 1 });
}

export function tickRun(w, dt) {
  const run = w.run;
  if (!run || run.phase === 'over') return;
  run.time += dt;
  if (w.ship.hp <= 0) return endRun(w, run, false);
  if (run.phase !== 'fight') return;
  run.timer -= dt;
  if (run.queue.length && run.timer <= 0) {
    spawnAtEdge(w, run, run.queue.shift());
    run.timer = run.quick ? 0.3 : 0.9;
  }
  const boss = w.enemies.find((e) => e.type === 'boss' && !e.dead);
  if (boss && !run.bossRage && boss.hp < boss.maxHp / 2) {
    run.bossRage = true;
    run.queue.push('skiff', 'skiff', 'mine');
    kit.emit(w, { type: 'rage', id: boss.id, x: boss.x, y: boss.y });
  }
  if (!run.queue.length && !w.enemies.some((e) => !e.dead)) {
    if (run.wave >= run.waves) return endRun(w, run, true);
    run.phase = 'pick';
    run.offers = offersFor(run);
    kit.emit(w, { type: 'cleared', n: run.wave, offers: run.offers.map((u) => u.id), score: w.score });
  }
}

/** Take offer i (0..2) after a cleared wave. Returns the upgrade, or null if no pick is open. */
export function pickUpgrade(w, i) {
  const run = w.run;
  if (!run || run.phase !== 'pick' || !run.offers?.[i]) return null;
  const up = run.offers[i];
  up.apply(w);
  run.counts[up.id] = (run.counts[up.id] || 0) + 1;
  run.picks.push(up.id);
  w.ship.hp = Math.min(w.p.shipHp, w.ship.hp + HEAL_BETWEEN_WAVES);
  kit.emit(w, { type: 'upgrade', id: up.id });
  beginWave(w, run, run.wave + 1);
  return up;
}

/** Quit early: counts as a loss. */
export function abandonRun(w) {
  if (w.run && w.run.phase !== 'over') endRun(w, w.run, false);
}

function endRun(w, run, won) {
  run.phase = 'over';
  w.scoreLocked = true; // enemies may keep bumping into each other; the score is final
  run.result = won ? 'victory' : 'dead';
  run.score = Math.round(w.score);
  run.offers = null;
  if (!won) {
    w.ship.stun = 1e9; // the tug is dead in the water
    kit.emit(w, { type: 'break', id: 'ship', x: w.ship.x, y: w.ship.y, enemy: true });
  }
  kit.emit(w, { type: 'over', won, score: run.score, wave: run.wave });
}

/** Insert a result into a best-score table (highest first, max entries). Returns { table, rank } (rank -1 if it missed). */
export function insertBest(table, entry, max = 10) {
  const t = [...(Array.isArray(table) ? table : []), entry].sort((a, b) => b.score - a.score).slice(0, max);
  return { table: t, rank: t.indexOf(entry) };
}
