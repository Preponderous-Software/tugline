// Effects shared by both views: sparks, shock rings, screen shake and the head's trail.
// All of it scales with impact energy, so a tap looks like a tap and a full swing looks like a crash.
import { gravityAccel } from './sim/gravity.js';

const MAX_SPARKS = 500;

export function createFx() {
  return {
    sparks: [], // { x, y, vx, vy, life, max, hot }
    rings: [], // { x, y, life, max, size, color }
    trail: [], // recent head positions with speed
    trauma: 0,
    shake: { x: 0, y: 0 },
    flash: new Map(), // body id -> seconds of white flash left
    chunks: [], // broken-hulk debris, render only: { x, y, z, vx, vy, vz, rx, ry, sx, sy, life, max, size, tint }
    blooms: [], // additive flashes at hit points: { x, y, life, max, size, k }
    seed: 1,
  };
}

function rand(fx) {
  // Small LCG so effects never touch Math.random's global state.
  fx.seed = (fx.seed * 1664525 + 1013904223) >>> 0;
  return fx.seed / 4294967296;
}

function burst(fx, x, y, count, speed, dirX = 0, dirY = 0, hot = 1) {
  for (let i = 0; i < count && fx.sparks.length < MAX_SPARKS; i++) {
    const a = rand(fx) * Math.PI * 2;
    const s = speed * (0.3 + rand(fx) * 0.9);
    const life = 0.25 + rand(fx) * 0.45;
    fx.sparks.push({
      x,
      y,
      vx: Math.cos(a) * s + dirX * speed * 0.6,
      vy: Math.sin(a) * s + dirY * speed * 0.6,
      life,
      max: life,
      hot,
    });
  }
}

export function onEvent(fx, e) {
  switch (e.type) {
    case 'hit': {
      const k = Math.min(1, e.dmg / 40);
      burst(fx, e.x, e.y, 10 + Math.round(50 * k), 6 + 14 * k, e.nx, e.ny);
      fx.rings.push({ x: e.x, y: e.y, life: 0.35, max: 0.35, size: 1.5 + 4 * k, color: 'hot' });
      fx.trauma = Math.min(1, fx.trauma + 0.15 + 0.6 * k);
      fx.flash.set(e.id, 0.12);
      bloom(fx, e.x, e.y, k);
      break;
    }
    case 'break':
      debris(fx, e.x, e.y);
      bloom(fx, e.x, e.y, 1.6);
      burst(fx, e.x, e.y, 80, 16, 0, 0, 0.6);
      fx.rings.push({ x: e.x, y: e.y, life: 0.6, max: 0.6, size: 7, color: 'hot' });
      fx.trauma = Math.min(1, fx.trauma + 0.5);
      break;
    case 'parry':
      burst(fx, e.x, e.y, 30, 12, 0, 0, 0);
      bloom(fx, e.x, e.y, 0.5);
      fx.rings.push({ x: e.x, y: e.y, life: 0.3, max: 0.3, size: 3, color: 'cool' });
      fx.trauma = Math.min(1, fx.trauma + 0.3);
      break;
    case 'hurt':
      fx.trauma = Math.min(1, fx.trauma + 0.45);
      fx.flash.set('ship', 0.2);
      burst(fx, e.x, e.y, 20, 8, 0, 0, 0.3);
      break;
    case 'clank':
      burst(fx, e.x, e.y, 4, 4);
      break;
    case 'shot':
      // Turret muzzle flash: a few sparks and a small pink-cool ring, no shake.
      burst(fx, e.x, e.y, 6, 5, 0, 0, 0);
      fx.rings.push({ x: e.x, y: e.y, life: 0.2, max: 0.2, size: 1.4, color: 'cool' });
      bloom(fx, e.x, e.y, 0.3);
      break;
    case 'respawn':
      fx.rings.push({ x: e.x, y: e.y, life: 0.5, max: 0.5, size: 2.5, color: 'cool' });
      break;
    // Grab events (src/sim/grab.js, debris.js).
    case 'burst':
      burst(fx, e.x, e.y, 120, 20, 0, 0, 1);
      fx.rings.push({ x: e.x, y: e.y, life: 0.7, max: 0.7, size: 8, color: 'hot' });
      fx.trauma = Math.min(1, fx.trauma + 0.7);
      break;
    case 'grab':
    case 'latch':
      fx.rings.push({ x: e.x, y: e.y, life: e.enemy ? 0.35 : 0.25, max: e.enemy ? 0.35 : 0.25, size: e.enemy ? 3 : 1.5, color: 'cool' });
      break;
    case 'release-enemy':
      fx.rings.push({ x: e.x, y: e.y, life: 0.2, max: 0.2, size: 1.5, color: 'cool' });
      break;
    case 'throw':
    case 'release':
      burst(fx, e.x, e.y, 8, 5, 0, 0, 0);
      break;
  }
}

/** Advance effects by real time (they keep moving during hitstop, which sells the impact). */
export function update(fx, world, dt) {
  for (const s of fx.sparks) {
    s.life -= dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vx *= 1 - 3 * dt;
    s.vy *= 1 - 3 * dt;
  }
  compact(fx.sparks);
  for (const r of fx.rings) r.life -= dt;
  compact(fx.rings);
  updateChunksAndBlooms(fx, dt, world);
  for (const [k, v] of fx.flash) {
    if (v - dt <= 0) fx.flash.delete(k);
    else fx.flash.set(k, v - dt);
  }

  fx.trauma = Math.max(0, fx.trauma - dt * 1.6);
  const amp = fx.calm ? 0 : fx.trauma * fx.trauma * 0.9; // calm: the player asked for reduced motion
  fx.shake.x = (rand(fx) * 2 - 1) * amp;
  fx.shake.y = (rand(fx) * 2 - 1) * amp;

  const head = world.head;
  const last = fx.trail[fx.trail.length - 1];
  const speed = last ? Math.hypot(head.x - last.x, head.y - last.y) / Math.max(dt, 1e-3) : 0;
  if (world.hitstop <= 0) {
    // At full length the oldest point is recycled as the newest.
    const p = fx.trail.length >= 28 ? fx.trail.shift() : {};
    p.x = head.x;
    p.y = head.y;
    p.speed = speed;
    fx.trail.push(p);
  }
}

/** 0 when the head is still, 1 at a hard-hitting speed. Drives the head's glow. */
export function heat(fx, world) {
  const t = fx.trail;
  if (t.length < 2) return 0;
  const s = t[t.length - 1].speed;
  return Math.max(0, Math.min(1, (s - world.p.dmgV0) / 18));
}

// --- Debris chunks and hit blooms (render only; the sim never sees them) ---

const MAX_CHUNKS = 64;
const MAX_BLOOMS = 16;

/** A bright flash at a hit point; k is 0..1 for hits (1 = a full-power hit), more for breaks. */
function bloom(fx, x, y, k) {
  if (fx.blooms.length >= MAX_BLOOMS) fx.blooms.shift();
  const life = 0.07 + 0.13 * Math.min(1, k);
  fx.blooms.push({ x, y, life, max: life, size: 1.2 + 4.5 * k, k });
}

/** A broken hulk bursts into tumbling plates that drift out, cool and fade. */
function debris(fx, x, y) {
  const n = 14;
  for (let i = 0; i < n; i++) {
    if (fx.chunks.length >= MAX_CHUNKS) fx.chunks.shift();
    const a = (i / n) * Math.PI * 2 + rand(fx) * 0.6;
    const s = 3 + rand(fx) * 9;
    const life = 1.2 + rand(fx) * 1.1;
    fx.chunks.push({
      x: x + Math.cos(a) * 0.6,
      y: y + Math.sin(a) * 0.6,
      z: 0.2 + rand(fx) * 0.8,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      vz: (rand(fx) * 2 - 1) * 2.5,
      rx: rand(fx) * 6,
      ry: rand(fx) * 6,
      sx: (rand(fx) * 2 - 1) * 9,
      sy: (rand(fx) * 2 - 1) * 9,
      life,
      max: life,
      size: 0.25 + rand(fx) * 0.45,
      tint: rand(fx), // 0 = tank paint, 1 = bare metal
    });
  }
}

/** In-place update, no allocations: chunks drift with drag and spin down; blooms just age. */
const pull = { x: 0, y: 0 };
function updateChunksAndBlooms(fx, dt, world) {
  const c = fx.chunks;
  let j = 0;
  const drag = 1 - 1.4 * dt;
  for (let i = 0; i < c.length; i++) {
    const p = c[i];
    p.life -= dt;
    if (p.life <= 0) continue;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    // Loose plates drift toward the gravity well, which helps players read its pull.
    gravityAccel(world, p.x, p.y, pull);
    p.vx = p.vx * drag + pull.x * dt;
    p.vy = p.vy * drag + pull.y * dt;
    p.vz *= drag;
    p.rx += p.sx * dt;
    p.ry += p.sy * dt;
    c[j++] = p;
  }
  c.length = j;
  for (const b of fx.blooms) b.life -= dt;
  compact(fx.blooms);
}

/** Drop the expired entries in place, keeping order. */
function compact(list) {
  let j = 0;
  for (let i = 0; i < list.length; i++) if (list[i].life > 0) list[j++] = list[i];
  list.length = j;
}
