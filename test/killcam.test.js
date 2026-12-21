import test from 'node:test';
import assert from 'node:assert/strict';
import { createKillCam, finisher, KILLCAM } from '../src/killcam.js';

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
