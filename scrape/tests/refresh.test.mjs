// Title merging, tariff rules and the Anteo projection-page fetch. Offline:  node --test tests/refresh.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle } from '../lib/normalize.mjs';
import fs from 'node:fs';
import { anteoProjectionPrices } from '../adapters/anteo.mjs';
import { applyPriceRules, dayType, validatePriceRules } from '../lib/price-rules.mjs';

test('one film listed under several spellings gets one id', () => {
  const groups = [
    ['Avengers: Doomsday', '(O.V. - XL) Avengers:Doomsday Infinity', '4senses- Avengers: Doomsday Infinity V.', 'Avengers: Doomsday Inf. V.', 'Avengers: Doomsday Infinity'],
    ['Dune - Parte Tre', 'Dune - Part Three', 'Dune - Parte III'],
    ['Angry Birds 3 - Terremoto In Famiglia', 'Angry Birds 3 - Terremoto In', 'Angry bird 3: terremoto in famiglia'],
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
  const dune = ['Dune', 'Dune - Parte Due', 'Dune - Parte II', 'Dune - Parte Tre'].map(normalizeTitle);
  assert.equal(new Set([dune[0], dune[1], dune[3]]).size, 3);
  assert.notEqual(dune[2], dune[3]);
  const birds = ['Angry Birds', 'Angry Birds 2', 'Angry Birds 3 - Terremoto In Famiglia'].map(normalizeTitle);
  assert.equal(new Set(birds).size, 3);
  assert.notEqual(normalizeTitle('Novecento - Atto I'), normalizeTitle('Novecento - Atto II'));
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

const cinemas = JSON.parse(fs.readFileSync(new URL('../cinemas.json', import.meta.url), 'utf8'));
// A wrong price_eur goes in, so these also check that the tariff table replaces what the page parser guessed.
const price = (id, date, time) => {
  const pr = cinemas.find(c => c.id === id).price_rules;
  validatePriceRules(id, pr);
  return applyPriceRules(pr, { date, time, price_eur: 1 }).price_eur;
};
const check = (id, date, expected) => {
  for (const [time, eur] of Object.entries(expected)) assert.equal(price(id, date, time), eur, `${id} ${date} ${time}`);
};

test('Italian public holidays and the days before them', () => {
  for (const d of ['2026-12-08', '2026-12-25', '2026-12-26', '2027-01-01', '2027-01-06', '2026-04-05', '2026-04-06', '2027-03-28', '2027-03-29', '2026-10-04']) assert.equal(dayType(d), 'festivo', d);
  for (const d of ['2026-12-07', '2026-12-24', '2026-12-31', '2027-01-05', '2027-03-27']) assert.equal(dayType(d), 'prefestivo', d);
  for (const d of ['2026-12-23', '2026-12-27', '2027-01-07', '2027-03-30']) assert.equal(dayType(d), null, d);
});

test('full prices on a normal weekday, Wednesday evening included', () => {
  check('citylife-anteo', '2026-12-22', { '13:50': 6, '14:00': 6.5, '17:30': 6.5, '17:31': 9.5, '21:00': 9.5 });
  check('anteo-palazzo', '2026-12-22', { '13:50': 5.5, '14:00': 6.5, '17:30': 6.5, '17:31': 9.5, '21:00': 9.5 });
  check('citylife-anteo', '2026-12-23', { '17:00': 6.5, '21:00': 8 });
  check('anteo-palazzo', '2026-12-23', { '17:00': 6.5, '21:00': 8 });
  check('ariosto-anteo', '2026-12-23', { '21:00': 6.5 });
});

test('Ariosto weekday afternoon is the full price, not the reduced one', () => {
  // The page says both 17:30 and 17:45, so nothing is stated in between.
  check('ariosto-anteo', '2026-12-22', { '15:00': 6, '17:30': 6, '17:40': null, '17:46': 8.5, '21:00': 8.5 });
});

test('weekend prices, with the cheaper first Saturday afternoon show', () => {
  check('citylife-anteo', '2027-01-09', { '11:00': 6.5, '15:00': 8, '15:30': 9.5, '21:00': 9.5 });
  check('anteo-palazzo', '2027-01-09', { '11:00': 6.5, '15:00': 8, '15:30': 9.5, '21:00': 9.5 });
  check('ariosto-anteo', '2027-01-09', { '15:00': 6.5, '15:30': 8.5, '21:00': 8.5 });
  check('citylife-anteo', '2027-01-10', { '11:00': 6.5, '15:00': 9.5, '21:00': 9.5 });
  check('ariosto-anteo', '2027-01-10', { '15:00': 8.5, '21:00': 8.5 });
});

test('holidays cost what Sunday costs, also on a Wednesday', () => {
  for (const d of ['2026-12-25', '2027-01-01', '2027-01-06', '2027-03-29']) {
    check('citylife-anteo', d, { '11:00': 6.5, '15:00': 9.5, '21:00': 9.5 });
    check('anteo-palazzo', d, { '11:00': 6.5, '15:00': 9.5, '21:00': 9.5 });
    check('ariosto-anteo', d, { '15:00': 8.5, '21:00': 8.5 });
  }
});

test('no price where the tariff is ambiguous: early afternoon before a holiday or on a Saturday holiday', () => {
  for (const d of ['2026-12-24', '2026-12-31', '2026-12-07', '2026-12-26']) {
    check('citylife-anteo', d, { '11:00': 6.5, '15:00': null, '15:30': 9.5, '21:00': 9.5 });
    check('anteo-palazzo', d, { '11:00': 6.5, '15:00': null, '15:30': 9.5, '21:00': 9.5 });
    check('ariosto-anteo', d, { '15:00': null, '15:30': 8.5, '21:00': 8.5 });
  }
});
