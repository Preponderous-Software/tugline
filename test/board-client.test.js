import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_URL, boardUrl, canSubmit, cleanInitials, turnLetter, validInitials } from '../src/ui/board-client.js';

test('the board is off unless an address is given', () => {
  assert.equal(BOARD_URL, '', 'set it only once the board is deployed');
  assert.equal(boardUrl(''), '');
  assert.equal(boardUrl('?view=2d'), '');
});

test('?board= wins over the built-in address, and only http(s) counts', () => {
  assert.equal(boardUrl('?board=http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
  assert.equal(boardUrl('?board=https%3A%2F%2Fx.example%2Fboard%2F', 'https://built.example'), 'https://x.example/board');
  assert.equal(boardUrl('', 'https://built.example/'), 'https://built.example');
  for (const bad of ['javascript:alert(1)', 'data:text/plain,x', 'nonsense', '//x.example', '']) {
    assert.equal(boardUrl(`?board=${encodeURIComponent(bad)}`), '', bad);
    assert.equal(boardUrl(`?board=${encodeURIComponent(bad)}`, 'https://built.example'), 'https://built.example', bad);
  }
});

test('initials are three letters A to Z', () => {
  assert.equal(cleanInitials('a1b c-d'), 'ABC');
  assert.equal(cleanInitials('éÅ'), '');
  assert.equal(cleanInitials(null), '');
  assert.ok(validInitials('ABC'));
  for (const s of ['AB', 'ABCD', 'abc', 'A1C', '']) assert.ok(!validInitials(s), s);
});

test('gamepad letter turning fills and wraps', () => {
  assert.equal(turnLetter('', 0, 1), 'A');
  assert.equal(turnLetter('', 0, -1), 'Z');
  assert.equal(turnLetter('A', 0, -1), 'Z');
  assert.equal(turnLetter('ZB', 0, 1), 'AB');
  assert.equal(turnLetter('AB', 2, 1), 'ABA');
  assert.equal(turnLetter('ABC', 1, 1), 'ACC');
});

test('only finished daily runs can be submitted', () => {
  const run = { seed: '2026-12-21', quick: false, endless: false, result: 'dead', actions: [[5, 'pick', 0]] };
  assert.ok(canSubmit(run));
  assert.ok(canSubmit({ ...run, result: 'victory' }));
  assert.ok(!canSubmit(null));
  for (const change of [{ quick: true }, { endless: true }, { tuned: true }, { seed: 'tiny' }, { result: null }, { actions: [[9, 'continue', null]] }]) {
    assert.ok(!canSubmit({ ...run, ...change }), JSON.stringify(change));
  }
});
