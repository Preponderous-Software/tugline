import test from 'node:test';
import assert from 'node:assert/strict';
import { createKillCam, finisher, waveDone, KILLCAM } from '../src/killcam.js';
import { createWorld, step } from '../src/sim/world.js';
import { createRun, startRun } from '../src/game/run.js';
import { damageEnemy } from '../src/sim/enemies.js';

const brk = (kind, x = 1, y = 2) => ({ type: 'break', enemy: true, kind, x, y });

test('The finishing break is the last one in a batch that clears the wave', () => {
  const a = brk('skiff', 1, 1);
  const b = brk('rival', 5, 6);
  assert.equal(finisher([a, b, { type: 'cleared', n: 1 }]), b);
  assert.equal(finisher([a, b]), null, 'mid-wave kills do not trigger');
  assert.equal(finisher([b, { type: 'over', won: true }]), b);
  assert.equal(finisher([b, { type: 'over', won: false }]), null, 'a lost tug is no finisher');
  assert.equal(finisher([{ type: 'break', id: 'd1' }, { type: 'cleared' }]), null, 'sandbox hulk breaks never count');
});

test('A Breaker break always triggers, even mid-wave', () => {
  const boss = brk('boss', 9, 9);
  assert.equal(finisher([brk('skiff'), boss]), boss);
});

test('Kill cam slows down, holds, then returns to full speed', () => {
  const kc = createKillCam();
  assert.equal(kc.update(0.016).scale, 1);
  kc.trigger(3, 4);
  assert.ok(kc.active);
  const r = kc.update(KILLCAM.inS + 0.1);
  assert.equal(r.k, 1);
  assert.ok(Math.abs(r.scale - KILLCAM.slow) < 1e-9);
  assert.deepEqual([r.x, r.y], [3, 4]);
  kc.update(KILLCAM.holdS + KILLCAM.outS);
  assert.ok(!kc.active);
  const end = kc.update(0.016);
  assert.equal(end.scale, 1);
  assert.equal(end.k, 0);
});

test('Hitstop runs at full speed and pauses the kill cam clock', () => {
  const kc = createKillCam();
  kc.trigger(0, 0);
  for (let i = 0; i < 100; i++) assert.equal(kc.update(0.016, true).scale, 1);
  assert.ok(kc.active, 'the clock ran during hitstop');
  assert.ok(kc.update(KILLCAM.inS).scale < 1);
});

test('Cancel stops the kill cam at once', () => {
  const kc = createKillCam();
  kc.trigger(0, 0);
  kc.update(0.05);
  kc.cancel();
  assert.ok(!kc.active);
  assert.equal(kc.update(0.016).scale, 1);
});

test("The wave's last kill is a finisher in its own frame, before the clear event arrives", () => {
  const w = createWorld();
  startRun(w, createRun('killcam', { quick: true }));
  const still = { ox: 0, oy: 0, reel: 0, grab: false };
  const dt = 1 / w.p.hz;
  for (let i = 0; i < 200 && !w.enemies.length; i++) step(w, still, dt); // quick wave 1: one enemy
  assert.equal(w.enemies.length, 1);
  assert.equal(w.run.queue.length, 0);
  w.events.length = 0;
  damageEnemy(w, w.enemies[0], 1e4, { credit: false });
  step(w, still, dt); // hitstop: this step does nothing, so no 'cleared' yet
  assert.ok(!w.events.some((e) => e.type === 'cleared'), 'the clear came in the same frame after all');
  assert.ok(waveDone(w));
  const fin = finisher(w.events, waveDone(w));
  assert.equal(fin?.type, 'break');
});

test('Mid-wave, with enemies still to spawn, a kill is no finisher', () => {
  const w = createWorld();
  startRun(w, createRun('killcam'));
  const still = { ox: 0, oy: 0, reel: 0, grab: false };
  const dt = 1 / w.p.hz;
  for (let i = 0; i < 400 && !w.enemies.length; i++) step(w, still, dt);
  w.events.length = 0;
  damageEnemy(w, w.enemies[0], 1e4, { credit: false });
  assert.ok(!waveDone(w));
  assert.equal(finisher(w.events, waveDone(w)), null);
});

test('A versus KO is a finisher', () => {
  const ko = { type: 'break', id: 'p2', x: 4, y: 0, enemy: true, kind: 'rival' };
  assert.equal(finisher([ko, { type: 'roundend', winner: 1 }]), ko);
});
