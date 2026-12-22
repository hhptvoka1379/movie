// Title merging and the Anteo projection-page fetch. Offline:  node --test tests/refresh.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle } from '../lib/normalize.mjs';
import { anteoProjectionPrices } from '../adapters/anteo.mjs';

test('one film listed under several spellings gets one id', () => {
  const groups = [
    ['Avengers: Doomsday', '(O.V. - XL) Avengers:Doomsday Infinity', '4senses- Avengers: Doomsday Infinity V.', 'Avengers: Doomsday Inf. V.', 'Avengers: Doomsday Infinity'],
    ['Dune - Parte Tre', 'Dune - Part Three'],
    ['Club Kid', 'club kid - V.M.14'],
    ["L'Essere Amato", "L'essere amato (el ser querido)"],
    ['IL SERVO', 'IL SERVO (THE SERVANT) (ED. REST.)'],
    ['Salute!', 'Salute! - Ospite In Sala'],
    ['Il Re Dei Re - La Più Grande Storia Mai', 'Il Re Dei Re. La Più Grande Storia'],
  ];
  for (const titles of groups) assert.equal(new Set(titles.map(normalizeTitle)).size, 1, titles.join(' / '));
});

test('different films stay apart', () => {
  assert.notEqual(normalizeTitle('Avengers: Infinity War'), normalizeTitle('Avengers'));
  assert.notEqual(normalizeTitle('Kill Bill (Vol. 1)'), normalizeTitle('Kill Bill (Vol. 2)'));
  assert.notEqual(normalizeTitle('Dune (1984)'), normalizeTitle('Dune (2021)'));
  assert.equal(normalizeTitle('(Untitled)'), 'untitled');
});

const fakePage = get => ({
  context: () => ({ request: { get } }),
  evaluate: async (_fn, html) => html,
  waitForTimeout: async () => {},
});
const rows = n => Array.from({ length: n }, (_, i) => ({ o: { projection_url: `https://x.18tickets.it/film/a/${i}` } }));

test('projection prices are read through the request client, not in-page fetch', async () => {
  const page = fakePage(async () => ({ status: () => 200, ok: () => true, text: async () => 'Intero 8,50 \u20ac' }));
  const map = await anteoProjectionPrices(page, rows(2), { throttleMs: 0 });
  assert.equal(map.size, 2);
  assert.equal([...map.values()][0][0].eur, 8.5);
});

test('projection pages are abandoned after repeated failures', async () => {
  let calls = 0;
  const page = fakePage(async () => { calls++; throw new Error('refused'); });
  const map = await anteoProjectionPrices(page, rows(50), { throttleMs: 0 });
  assert.equal(calls, 8);
  assert.match(map.warnings.at(-1), /stopped after 8/);
});
