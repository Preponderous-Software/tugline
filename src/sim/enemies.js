// Run-mode enemies: pirate skiffs, rival tugs (with their own chain flail), turret buoys, mines
// and the boss. They are Verlet bodies in the same world as the player, so the head knocks them
// around, and they hurt the player through the same impact-damage rule.
// Pure simulation: no DOM and no Math.random. Installed as a world plugin by src/game/run.js.
import { kit, velocity } from './world.js';
import { impactDamage, hitstopMs, thrustForce } from './rules.js';
import { burst, spawnWreck } from './debris.js';
import { applyGravity } from './gravity.js';

const { body, integrate, quadDrag, maxLength, contact, closing, resolve, arenaWall, emit } = kit;

/**
 * Enemy types. m kg, r m, thrust N (engine cap), damp per second.
 * flail: the rival's own chain (same max-length chain as the player's).
 */
export const ENEMY_TYPES = Object.freeze({
  skiff: { name: 'Pirate skiff', m: 0.4, r: 0.8, hp: 25, damp: 1.5, thrust: 9, charge: 12, chargeFor: 0.6, rams: true },
  rival: { name: 'Rival tug', m: 1.2, r: 1.0, hp: 70, damp: 0.5, thrust: 26, k: 30, orbit: 6, flail: { len: 3.2, links: 6, head: 0.5, headR: 0.55 } },
  turret: { name: 'Turret buoy', m: 3, r: 1.1, hp: 45, damp: 1.5, thrust: 8, keep: 11, fireEvery: 3.2, shotSpeed: 10, shotMass: 1.2, shotCap: 12 },
  mine: { name: 'Mine', m: 0.5, r: 0.6, hp: 1, damp: 0.8, thrust: 4, blast: 3.5, blastDmg: 18 },
  boss: { name: 'Breaker', m: 3.5, r: 1.7, hp: 500, damp: 0.5, thrust: 70, k: 25, orbit: 8, flail: { len: 5.5, links: 8, head: 1.4, headR: 1.0 } },
});

const SHOT_R = 0.35;

/** Score multiplier for hit speed: 1x at 10 m/s closing, rising to 3x at 30 m/s. */
export function hitMultiplier(vn) {
  return 1 + Math.min(2, Math.max(0, (vn - 10) / 10));
}

/** Add the enemy plugin to a world (idempotent). */
export function installEnemies(w) {
  w.enemies = [];
  w.shots = [];
  w.extraFlails = w.extraFlails || [];
  w.score = 0;
  w.kills = 0;
  w.eid = 0;
  if (!w.plugins.includes(enemyPlugin)) w.plugins.push(enemyPlugin);
}

/** A chain hanging off `anchor`, pointing along (dx, dy). nodes[0] is the anchor itself. */
export function makeFlail(anchor, spec, dx = 1, dy = 0) {
  const n = spec.links;
  const seg = spec.len / (n + 1);
  const nodes = [anchor];
  for (let i = 1; i <= n; i++) nodes.push(body(anchor.x + dx * seg * i, anchor.y + dy * seg * i, spec.linkMass ?? 0.02, 0.15));
  const head = body(anchor.x + dx * spec.len, anchor.y + dy * spec.len, spec.head, spec.headR);
  nodes.push(head);
  return { nodes, head, len: spec.len };
}

/** Run upgrade: a second, smaller head on its own chain from the tug. */
export function addTwinHead(w) {
  w.extraFlails = w.extraFlails || [];
  const fl = makeFlail(w.ship, { len: 2.4, links: 5, head: 0.35, headR: 0.45 }, -1, 0);
  fl.id = 'twin';
  w.extraFlails.push(fl);
  return fl;
}

export function spawnEnemy(w, type, x, y, { hpMul = 1 } = {}) {
  const T = ENEMY_TYPES[type];
  const e = body(x, y, T.m, T.r);
  w.eid = (w.eid || 0) + 1;
  Object.assign(e, {
    id: 'e' + w.eid,
    type,
    hp: T.hp * hpMul,
    maxHp: T.hp * hpMul,
    stun: 0,
    kind: type,
    label: T.name.toLowerCase(),
    grabbable: type !== 'mine' && type !== 'boss', // while stunned, Grab can latch it (grab.js)
    held: false,
    thrown: 0,
    ignoreHead: 0,
    knocked: 0,
    batted: 0,
    state: 'approach',
    timer: 0.8,
    fire: 1.5,
    fx: 0,
    fy: 0,
    dir: w.eid % 2 ? 1 : -1,
    dead: false,
  });
  if (T.flail) {
    const d = Math.hypot(x, y) || 1;
    e.flail = makeFlail(e, T.flail, -x / d, -y / d);
    e.flail.head.cool = 0;
  }
  w.enemies.push(e);
  emit(w, { type: 'spawn', id: e.id, kind: type, x, y });
  return e;
}

export const enemyPlugin = { tick: tickEnemies, substep: substepEnemies, burst: burstEnemies };

/** Once per tick: AI decisions, firing, timers, clean-up. */
export function tickEnemies(w, dt) {
  const p = w.p;
  const s = w.ship;
  const h = dt / p.substeps;
  for (const e of w.enemies) {
    if (e.dead) continue;
    const T = ENEMY_TYPES[e.type];
    e.stun = Math.max(0, e.stun - dt);
    e.knocked = Math.max(0, e.knocked - dt);
    e.batted = Math.max(0, e.batted - dt);
    e.thrown = Math.max(0, e.thrown - dt);
    e.ignoreHead = Math.max(0, e.ignoreHead - dt);
    if (e.cool > 0) e.cool -= dt;
    if (e.flail && e.flail.head.cool > 0) e.flail.head.cool -= dt;
    e.fx = 0;
    e.fy = 0;
    if (e.stun > 0 || e.held) continue;
    const dx = s.x - e.x;
    const dy = s.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const v = velocity(e, h);
    const steer = (tx, ty, k, cap) => thrustForce(tx - e.x, ty - e.y, v.x, v.y, { springK: k, shipMass: e.m, thrustMax: cap });
    let f = { x: 0, y: 0 };
    if (e.type === 'skiff') {
      e.timer -= dt;
      if (e.state === 'aim') {
        // Telegraph: brake and line up, then charge where the ship was.
        f = { x: -v.x * e.m * 4, y: -v.y * e.m * 4 };
        if (e.timer <= 0) {
          // Lead the target: aim where the ship will be when the skiff gets there (~12 m/s).
          const sv = velocity(s, h);
          const lead = Math.min(0.8, d / 12);
          const lx = s.x + sv.x * lead - e.x;
          const ly = s.y + sv.y * lead - e.y;
          const ld = Math.hypot(lx, ly) || 1;
          e.state = 'charge';
          e.timer = T.chargeFor;
          e.cx = lx / ld;
          e.cy = ly / ld;
          emit(w, { type: 'charge', id: e.id, x: e.x, y: e.y });
        }
      } else if (e.state === 'charge') {
        // Mostly committed to the line it picked, with a little homing.
        const hx = e.cx * 0.75 + ux * 0.25;
        const hy = e.cy * 0.75 + uy * 0.25;
        const hn = Math.hypot(hx, hy) || 1;
        f = { x: (hx / hn) * T.charge, y: (hy / hn) * T.charge };
        if (e.timer <= 0) {
          e.state = 'recover';
          e.timer = 0.9;
        }
      } else if (e.state === 'recover') {
        f = { x: -ux * T.thrust * 0.4, y: -uy * T.thrust * 0.4 };
        if (e.timer <= 0) {
          e.state = 'approach';
          e.timer = 1.6; // breather between charges
        }
      } else {
        f = steer(s.x - ux * 6, s.y - uy * 6, 12, T.thrust);
        if (d < 8.5 && e.timer <= 0) {
          e.state = 'aim';
          e.timer = 0.45;
        }
      }
    } else if (e.type === 'rival' || e.type === 'boss') {
      // Circle the player; the flail swings out on its own.
      const a = Math.atan2(e.y - s.y, e.x - s.x) + e.dir * 0.9;
      f = steer(s.x + Math.cos(a) * T.orbit, s.y + Math.sin(a) * T.orbit, T.k, T.thrust);
    } else if (e.type === 'turret') {
      f = steer(s.x - ux * T.keep, s.y - uy * T.keep, 4, T.thrust);
      e.fire -= dt;
      if (e.fire <= 0 && d < 30) {
        e.fire = T.fireEvery;
        const sx = e.x + ux * (e.r + SHOT_R + 0.1);
        const sy = e.y + uy * (e.r + SHOT_R + 0.1);
        const shot = body(sx, sy, T.shotMass, SHOT_R);
        shot.px = sx - ux * T.shotSpeed * h;
        shot.py = sy - uy * T.shotSpeed * h;
        shot.life = 5;
        shot.batted = false;
        shot.cap = T.shotCap;
        w.shots.push(shot);
        emit(w, { type: 'shot', id: e.id, x: sx, y: sy });
      }
    } else if (e.type === 'mine') {
      f = { x: ux * T.thrust, y: uy * T.thrust };
    }
    e.fx = f.x;
    e.fy = f.y;
  }
  for (const fl of w.extraFlails) if (fl.head.cool > 0) fl.head.cool -= dt;
  for (const sh of w.shots) sh.life -= dt;
  w.shots = w.shots.filter((sh) => sh.life > 0 && !sh.dead);
  if (w.enemies.some((e) => e.dead)) w.enemies = w.enemies.filter((e) => !e.dead);
}

function flailIntegrate(fl, h, p) {
  const last = fl.nodes.length - 1;
  quadDrag(fl.head, h, p.headDragQ, 0);
  for (let i = 1; i <= last; i++) integrate(fl.nodes[i], h, i === last ? p.dampHead : p.dampLink);
}

function flailConstrain(fl, k) {
  const rest = fl.len / (fl.nodes.length - 1);
  for (let i = 0; i < fl.nodes.length - 1; i++) maxLength(fl.nodes[i], fl.nodes[i + 1], rest, k);
}

/** Every substep: forces, integration, chain constraints and contacts for run-mode bodies. */
export function substepEnemies(w, h) {
  const p = w.p;
  const live = w.enemies.filter((e) => !e.dead);
  for (const e of live) {
    if (e.stun > 0 || e.held) continue;
    e.ax += e.fx * e.im;
    e.ay += e.fy * e.im;
  }
  // Magnet head (upgrade): pull enemies and shots toward the player's head.
  if (p.magnet > 0) {
    const range = p.magnetRange || 7;
    for (const b of [...live, ...w.shots]) {
      const dx = w.head.x - b.x;
      const dy = w.head.y - b.y;
      const d = Math.hypot(dx, dy);
      if (d <= 0.01 || d > range) continue;
      const a = (p.magnet * (1 - d / range)) / b.m;
      b.ax += (dx / d) * a;
      b.ay += (dy / d) * a;
    }
  }
  // The twin head's links and head feel the gravity wells like the main chain (node 0 is the tug,
  // already pulled by world.js).
  for (const fl of w.extraFlails) applyGravity(w, fl.nodes.slice(1));
  for (const e of live) {
    if (!e.held) integrate(e, h, ENEMY_TYPES[e.type].damp); // a held enemy rides the head (grab.js)
    if (e.flail) flailIntegrate(e.flail, h, p);
  }
  for (const sh of w.shots) integrate(sh, h, 0);
  for (const fl of w.extraFlails) flailIntegrate(fl, h, p);
  for (let it = 0; it < p.iterations; it++) {
    for (const e of live) if (e.flail) flailConstrain(e.flail, 1);
    for (const fl of w.extraFlails) flailConstrain(fl, p.chainStiff ?? 1);
  }
  collideRun(w, h, live.filter((e) => !e.held));
}

function setVel(b, vx, vy, h) {
  b.px = b.x - vx * h;
  b.py = b.y - vy * h;
}

function hurtShip(w, dmg) {
  const ship = w.ship;
  if (dmg <= 0 || ship.cool > 0 || ship.hp <= 0) return;
  // Nothing hurts the tug while the upgrade cards are up, or once the run is won.
  if (w.run?.phase === 'pick' || w.run?.result === 'victory') return;
  ship.cool = 0.6; // longer grace than the sandbox's 0.25 s: enemies come in packs
  dmg *= w.dmgMul ?? 1; // late endless waves hit harder
  ship.hp = Math.max(0, ship.hp - dmg);
  ship.hurtAgo = 0;
  w.stats.taken += dmg;
  w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, w.p));
  emit(w, { type: 'hurt', x: ship.x, y: ship.y, dmg });
}

/** Damage an enemy. credit: the player gets score for it. */
export function damageEnemy(w, e, dmg, { vn = 0, x = e.x, y = e.y, nx = 0, ny = 0, h = 1 / w.p.hz / w.p.substeps, credit = true } = {}) {
  if (e.dead || dmg <= 0) return;
  const p = w.p;
  const v = velocity(e, h);
  const kick = dmg * p.knockPer * e.im;
  setVel(e, v.x + nx * kick, v.y + ny * kick, h);
  e.hp -= dmg;
  e.knocked = 1.2;
  if (dmg >= 8) e.stun = Math.max(e.stun, 0.35);
  w.hitstop = Math.max(w.hitstop, hitstopMs(dmg, p));
  const mult = credit ? hitMultiplier(vn) : 0;
  const pts = w.scoreLocked ? 0 : Math.round(dmg * mult); // locked once a run ends
  w.score += pts;
  let best = false;
  if (credit) {
    w.stats.hits++;
    w.stats.total += dmg;
    best = dmg > w.stats.best;
    if (best) w.stats.best = dmg;
  }
  emit(w, { type: 'hit', id: e.id, x, y, nx, ny, vn, dmg, best, mult, pts, enemy: true });
  if (e.hp <= 0) killEnemy(w, e, credit);
}

function killEnemy(w, e, credit) {
  if (e.dead) return;
  if (e.type === 'mine') return explode(w, e, credit);
  e.dead = true;
  w.kills++;
  emit(w, { type: 'break', id: e.id, x: e.x, y: e.y, enemy: true, kind: e.type });
  wreckage(w, e);
}

/** What each enemy breaks into: salvage kinds from debris.js. A flail's head also comes loose. */
export const WRECKAGE = Object.freeze({
  skiff: ['plate', 'plate'],
  turret: ['barrel', 'plate'],
  rival: ['plate'],
  boss: ['sat', 'tank', 'plate', 'plate'],
});

/** A smashed enemy scatters its salvage outward, carrying half its velocity. No randomness: the
 *  spread turns by the golden angle with each kill, so the same run always breaks the same way. */
function wreckage(w, e) {
  const parts = WRECKAGE[e.type];
  if (!parts) return;
  const h = 1 / w.p.hz / w.p.substeps;
  const v = velocity(e, h);
  const base = w.kills * 2.39996;
  parts.forEach((kind, i) => {
    const a = base + (i * 2 * Math.PI) / parts.length;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const off = e.r * 0.6;
    spawnWreck(w, kind, e.x + c * off, e.y + s * off, v.x * 0.5 + c * 2.5, v.y * 0.5 + s * 2.5, i % 2 ? 1.2 : -1.2);
  });
  if (e.flail) {
    const hd = e.flail.head;
    const hv = velocity(hd, h);
    const label = e.type === 'boss' ? "Breaker's head" : 'loose head';
    spawnWreck(w, 'head', hd.x, hd.y, hv.x, hv.y, 0.8, { m: hd.m, r: hd.r, label });
  }
}

function explode(w, m, credit) {
  const T = ENEMY_TYPES.mine;
  if (m.dead) return;
  m.dead = true;
  w.kills++;
  emit(w, { type: 'break', id: m.id, x: m.x, y: m.y, enemy: true, kind: 'mine', boom: T.blast });
  const s = w.ship;
  const ds = Math.hypot(s.x - m.x, s.y - m.y);
  if (ds < T.blast + s.r) {
    w.ship.cool = 0;
    hurtShip(w, T.blastDmg * Math.max(0.2, 1 - ds / (T.blast + s.r)));
  }
  for (const e of w.enemies) {
    if (e.dead || e === m) continue;
    const d = Math.hypot(e.x - m.x, e.y - m.y);
    if (d >= T.blast + e.r) continue;
    const nx = (e.x - m.x) / (d || 1);
    const ny = (e.y - m.y) / (d || 1);
    damageEnemy(w, e, T.blastDmg * 1.5 * Math.max(0.2, 1 - d / (T.blast + e.r)), { vn: 12, nx, ny, credit: credit || m.batted > 0 });
  }
}

/** Thrown salvage against enemy hulls: the same rule as against sandbox hulks (debris.js). */
function collideThrown(w, h, live) {
  const p = w.p;
  for (const a of w.debris) {
    if (a.thrown <= 0 || a.held || a.gone) continue; // drifting salvage passes by
    for (const e of live) {
      if (e.dead) continue;
      const n = contact(a, e);
      if (!n) continue;
      const vn = resolve(a, e, n, h, 0.4);
      if (vn <= 0 || a.cool > 0) continue;
      a.cool = 0.08;
      const x = a.x + n.nx * a.r;
      const y = a.y + n.ny * a.r;
      const dmg = impactDamage(a.m, vn, p);
      if (dmg > 0) damageEnemy(w, e, dmg, { vn, x, y, nx: n.nx, ny: n.ny, h });
      else if (vn > 2) emit(w, { type: 'clank', x, y, vn });
      if (a.kind === 'tank' && vn > p.tankBurstV) {
        burst(w, a, h);
        break;
      }
    }
  }
}

/** Splash from a burst fuel tank (plugin hook called by debris.js). */
function burstEnemies(w, tank, h) {
  const p = w.p;
  for (const e of w.enemies) {
    if (e.dead) continue;
    const dx = e.x - tank.x;
    const dy = e.y - tank.y;
    const dist = Math.hypot(dx, dy) || 1;
    const reach = p.tankBurstR + e.r;
    if (dist > reach) continue;
    const nx = dx / dist;
    const ny = dy / dist;
    damageEnemy(w, e, p.tankBurstDmg * (1 - (0.5 * dist) / reach), { x: e.x - nx * e.r, y: e.y - ny * e.r, nx, ny, h });
  }
}

function collideRun(w, h, live) {
  const p = w.p;
  const ship = w.ship;
  const heads = [w.head, ...w.extraFlails.map((f) => f.head)];

  for (const e of live) {
    if (e.dead) continue;
    // The player's head(s) against the enemy hull.
    for (const hd of heads) {
      const n = e.ignoreHead > 0 ? null : contact(hd, e);
      if (!n) continue;
      const vn = resolve(hd, e, n, h, p.restitution);
      if (vn <= 0 || (hd.cool || 0) > 0) continue;
      hd.cool = 0.08;
      const dmg = impactDamage(hd.m, vn, p);
      const x = hd.x + n.nx * hd.r;
      const y = hd.y + n.ny * hd.r;
      if (e.type === 'mine' && dmg <= 0) e.batted = 2.5; // a soft tap sends it flying, armed
      if (dmg > 0) damageEnemy(w, e, dmg, { vn, x, y, nx: n.nx, ny: n.ny, h });
      else if (vn > 2) emit(w, { type: 'clank', x, y, vn });
      if (e.dead) break;
    }
    if (e.dead) continue;

    // The rival's flail: head-vs-head clashes can be parried; its head hurts the ship.
    if (e.flail) {
      const eh = e.flail.head;
      for (const hd of heads) {
        const n = contact(hd, eh);
        if (!n) continue;
        const vn = closing(hd, eh, n, h);
        const parry = vn > p.parryV;
        resolve(hd, eh, n, h, parry ? p.parryRest : p.restitution);
        if (vn > 2 && eh.cool <= 0) {
          eh.cool = 0.12;
          const x = hd.x + n.nx * hd.r;
          const y = hd.y + n.ny * hd.r;
          if (parry) {
            ship.stun = Math.max(ship.stun, p.parryStunMs); // a lost tug stays dead in the water
            e.stun = (p.parryEnemyStunMs ?? p.parryStunMs) / 1000;
            w.hitstop = Math.max(w.hitstop, 60);
            w.stats.parries++;
            emit(w, { type: 'parry', x, y, vn, id: e.id });
          } else emit(w, { type: 'clank', x, y, vn });
        }
      }
      const ns = contact(eh, ship);
      if (ns) {
        const vn = resolve(eh, ship, ns, h, p.restitution);
        if (vn > 0) hurtShip(w, impactDamage(eh.m, vn, p));
      }
    }

    // Hull against the ship: skiffs ram, mines go off, the rest just bump.
    const nb = contact(e, ship);
    if (nb) {
      const vn = resolve(e, ship, nb, h, 0.3);
      if (e.type === 'mine') explode(w, e, false);
      else if (vn > 0 && (e.cool || 0) <= 0) {
        if (p.ramPlate > 0) {
          e.cool = 0.2;
          damageEnemy(w, e, impactDamage(ship.m, vn, p), { vn, x: ship.x, y: ship.y, nx: -nb.nx, ny: -nb.ny, h });
        } else if (ENEMY_TYPES[e.type].rams) hurtShip(w, impactDamage(e.m, vn, p));
      }
    }
  }

  collideThrown(w, h, live);

  // Enemies collide with each other. A hull knocked by the player does collateral damage.
  for (let i = 0; i < live.length; i++) {
    const a = live[i];
    if (a.dead) continue;
    for (let j = i + 1; j < live.length; j++) {
      const b = live[j];
      if (b.dead) continue;
      const n = contact(a, b);
      if (!n) continue;
      const vn = resolve(a, b, n, h, 0.3);
      if ((a.type === 'mine' && a.batted > 0) || (b.type === 'mine' && b.batted > 0)) {
        explode(w, a.type === 'mine' ? a : b, true);
        continue;
      }
      const ta = a.thrown > 0;
      const tb = b.thrown > 0;
      if (vn > p.dmgV0 && (ta || tb || a.knocked > 0 || b.knocked > 0) && (a.cool || 0) <= 0 && (b.cool || 0) <= 0) {
        a.cool = b.cool = 0.15;
        const x = a.x + n.nx * a.r;
        const y = a.y + n.ny * a.r;
        if (ta || tb) {
          // A thrown enemy hits like thrown salvage: its own mass and the closing speed, and it isn't hurt itself.
          if (ta) damageEnemy(w, b, impactDamage(a.m, vn, p), { vn, x, y, nx: n.nx, ny: n.ny, h });
          if (tb) damageEnemy(w, a, impactDamage(b.m, vn, p), { vn, x, y, nx: -n.nx, ny: -n.ny, h });
          continue;
        }
        damageEnemy(w, a, impactDamage(b.m, vn, p), { vn, x, y, nx: -n.nx, ny: -n.ny, h });
        damageEnemy(w, b, impactDamage(a.m, vn, p), { vn, x, y, nx: n.nx, ny: n.ny, h });
      }
    }
  }

  // Turret shots: hurt the ship, can be batted back by a head into enemies.
  const R = p.arenaRadius;
  for (const sh of w.shots) {
    if (sh.dead) continue;
    const ns = contact(sh, ship);
    if (ns && !sh.batted) {
      const vn = Math.max(closing(sh, ship, ns, h), 0);
      ship.cool = Math.min(ship.cool, 0);
      hurtShip(w, Math.min(sh.cap, impactDamage(sh.m, vn, p)));
      sh.dead = true;
      emit(w, { type: 'clank', x: sh.x, y: sh.y, vn });
      continue;
    }
    for (const hd of heads) {
      const n = contact(hd, sh);
      if (!n) continue;
      const vn = resolve(hd, sh, n, h, 0.9);
      if (!sh.batted && vn > 1) {
        sh.batted = true;
        sh.life = 4;
        emit(w, { type: 'clank', x: sh.x, y: sh.y, vn });
      }
    }
    if (sh.batted) {
      for (const e of live) {
        if (e.dead) continue;
        const n = contact(sh, e);
        if (!n) continue;
        const vn = resolve(sh, e, n, h, 0.2);
        damageEnemy(w, e, Math.max(4, impactDamage(sh.m * 2, vn, p)), { vn, x: sh.x, y: sh.y, nx: n.nx, ny: n.ny, h });
        sh.dead = true;
        break;
      }
    }
    if (Math.hypot(sh.x, sh.y) > R) sh.dead = true;
  }

  for (const e of live) {
    if (e.dead) continue;
    arenaWall(e, R, h);
    if (e.flail) for (let i = 1; i < e.flail.nodes.length; i++) arenaWall(e.flail.nodes[i], R, h);
  }
  for (const fl of w.extraFlails) arenaWall(fl.head, R, h);
}
