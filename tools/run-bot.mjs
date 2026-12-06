// Headless balance check: a simple bot plays a full run and prints how each wave went.
// Usage: node tools/run-bot.mjs [seed] [quick|endless]
// The bot swings in circles drifting toward the nearest enemy and always takes the first upgrade. It is a rough
// yardstick for wave length and difficulty, not a good player.
import { createWorld, step } from '../src/sim/world.js';
import { createRun, startRun, pickUpgrade } from '../src/game/run.js';

const seed = process.argv[2] || 'bot';
const w = createWorld();
const run = createRun(seed, { quick: process.argv[3] === 'quick', endless: process.argv[3] === 'endless' });
startRun(w, run);
const dt = 1 / w.p.hz;
let t = 0;
let waveStart = 0;
while (t < 1200 && run.phase !== 'over') {
  const live = w.enemies.filter((e) => !e.dead);
  const dist = (e) => Math.hypot(e.x - w.ship.x, e.y - w.ship.y);
  const e = live.sort((a, b) => dist(a) - dist(b))[0];
  const cx = e ? e.x : 0;
  const cy = e ? e.y : 0;
  // Wind up on a circle that drifts toward the target, like the mouse-circling a person does.
  const a = t * 2.4;
  step(w, { ox: cx * 0.9 + Math.cos(a) * 6 - w.ship.x, oy: cy * 0.9 + Math.sin(a) * 6 - w.ship.y }, dt);
  t += dt;
  if (run.phase === 'pick') {
    console.log(`wave ${run.wave} cleared in ${(t - waveStart).toFixed(0)} s, hp ${w.ship.hp.toFixed(0)}, score ${w.score}`);
    waveStart = t;
    pickUpgrade(w, 0);
  }
  w.events.length = 0;
}
const alive = w.enemies.map((e) => `${e.type}:${e.hp.toFixed(0)}`).join(' ');
console.log(`end: ${run.result || 'timeout'} on wave ${run.wave} after ${t.toFixed(0)} s, score ${w.score}, taken ${w.stats.taken.toFixed(0)}, picks ${run.picks.join(',')}${alive ? ', alive ' + alive : ''}`);
