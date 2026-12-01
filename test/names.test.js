import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesMatch } from '../src/services/names.js';

test('names: family name first or last, accents and case do not matter', () => {
  assert.ok(namesMatch('ETIENNE Bachelin Max', 'Bachelin Max Etienne'));
  assert.ok(namesMatch('Joséphine Pierre', 'pierre josephine'));
});
test('names: a missing middle name or a different person goes to staff review', () => {
  assert.ok(!namesMatch('Etienne Bachelin Max', 'Bachelin Etienne'));
  assert.ok(!namesMatch('Jean Baptiste', 'Jean Pierre'));
});
