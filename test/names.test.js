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

// Ad blockers (Brave, uBlock, AdBlock) hide any element with these class names, so a person's own ads vanish from the screen.
test('no class name that ad blockers hide', async () => {
  const fs = await import('node:fs'); const assert = (await import('node:assert/strict')).default;
  const bad = ['adtile', 'adrow', 'adtable', 'adtop', 'adcard', 'adbtns', 'adtag', 'adlist', 'adline', 'adfoot', 'adgrid', 'adbox', 'adform', 'adshub'];
  for (const f of fs.readdirSync('public').filter((x) => /\.(js|css|html)$/.test(x))) {
    const s = fs.readFileSync('public/' + f, 'utf8');
    for (const b of bad) assert.ok(!new RegExp('(?<![\\w-])' + b + '(?![\\w-])').test(s), `${f} uses "${b}"`);
  }
});
