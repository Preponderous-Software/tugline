import test from 'node:test';
import assert from 'node:assert/strict';
import { intensity, addHeat, coolHeat, createRng } from '../src/music.js';

test('at rest only the pad plays', () => {
  const r = intensity({ speed: 0, heat: 0, phase: 'fight' });
  assert.equal(r.energy, 0);
  assert.ok(r.layers.pad > 0);
  assert.deepEqual([r.layers.pulse, r.layers.perc, r.layers.arp, r.layers.dark], [0, 0, 0, 0]);
});

test('layers build in order as the head swings faster', () => {
  const at = (speed) => intensity({ speed, phase: 'fight' }).layers;
  assert.equal(at(4).pulse, 0);
  assert.ok(at(9).pulse > 0 && at(9).perc === 0);
  assert.ok(at(14).perc > 0 && at(14).arp === 0, 'the arpeggio needs hits as well as speed');
  assert.ok(intensity({ speed: 14, heat: 1, phase: 'fight' }).layers.arp > 0);
  assert.ok(at(14).pulse >= at(9).pulse);
});

test('hits chain into intensity, then cool off', () => {
  let heat = 0;
  for (let i = 0; i < 4; i++) heat = addHeat(heat, 30);
  assert.ok(intensity({ heat, phase: 'fight' }).layers.perc > 0);
  assert.ok(heat <= 1.5);
  assert.equal(coolHeat(heat, 100), 0);
});

test('cards, results and menus calm the music whatever the swing', () => {
  for (const o of [{ phase: 'pick' }, { phase: 'over' }, { calm: true, phase: 'fight' }]) {
    const r = intensity({ speed: 20, heat: 1.5, boss: true, ...o });
    assert.equal(r.calm, true);
    assert.deepEqual([r.layers.pulse, r.layers.perc, r.layers.arp, r.layers.dark], [0, 0, 0, 0]);
  }
});

test('a boss adds the dark layer only while fighting', () => {
  assert.ok(intensity({ boss: true, phase: 'fight' }).layers.dark > 0);
  assert.equal(intensity({ boss: false, phase: 'fight' }).layers.dark, 0);
});

test('no state is out of range, and the rng repeats', () => {
  for (const speed of [0, 5, 50, NaN]) {
    for (const v of Object.values(intensity({ speed: speed || 0, heat: 9, boss: true, phase: 'fight' }).layers)) assert.ok(v >= 0 && v <= 1);
  }
  const a = createRng(3), b = createRng(3);
  assert.deepEqual([a(), a()], [b(), b()]);
});
