import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeats } from '../src/ui/hud.js';

const box = (left, top) => ({ left, top, right: left + 130, bottom: top + 20 });

test('a salvage tag repeating a nearby one is left out', () => {
  const placed = { ...box(170, 470), name: 'Scrap plate · grab' };
  // the phone case: the same words 27 px lower, not touching
  assert.ok(repeats(box(164, 497), 'Scrap plate · grab', placed));
  assert.ok(repeats(box(164, 443), 'Scrap plate · grab', placed));
});

test('tags that differ, or stand apart, both show', () => {
  const placed = { ...box(170, 470), name: 'Scrap plate · grab' };
  assert.ok(!repeats(box(164, 497), 'Scrap beam · grab', placed));
  assert.ok(!repeats(box(164, 600), 'Scrap plate · grab', placed));
  assert.ok(!repeats(box(320, 470), 'Scrap plate · grab', placed));
});
