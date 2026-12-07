#!/usr/bin/env node
// Publish gate. Validates the files run.mjs and posters.mjs wrote, repairs what can be repaired row by row,
// and only then moves them into place. Nothing is published when the run as a whole looks broken.
//
//   node check.mjs                 validate data/showtimes.tmp.json (+ data/posters.tmp.json if present),
//                                  then rename them over data/showtimes.json / data/posters.json
//   node check.mjs --file <path>   validate a showtimes file only; write and rename nothing
//
// Exit codes: 0 pass, 1 gate failed (nothing renamed), 2 input missing or unreadable.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { romeDate } from './lib/window.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DATA = path.join(ROOT, 'data');

// Thresholds. "ok" = the cinema has showings from today on (fresh or carried over).
const MIN_OK_CINEMAS = 14;
const MIN_FUTURE_SHOWINGS = 300;
const PRICE_MIN = 3, PRICE_MAX = 45;
const STALE_WARN_DAYS = 3;
// Rough box around Milan, as in tests/smoke.mjs.
const inMilan = (c) => c.lat >= 45.35 && c.lat <= 45.60 && c.lng >= 9.05 && c.lng <= 9.35;

const args = process.argv.slice(2);
const fileIdx = args.indexOf('--file');
const VALIDATE_ONLY = fileIdx >= 0;
const SHOW_TMP = VALIDATE_ONLY ? path.resolve(args[fileIdx + 1] || '') : path.join(DATA, 'showtimes.tmp.json');
const POSTERS_TMP = path.join(DATA, 'posters.tmp.json');
const POSTERS_LIVE = path.join(DATA, 'posters.json');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`check: cannot read ${file}: ${e.message}`);
    process.exit(2);
  }
}

const data = readJson(SHOW_TMP);
const today = romeDate();
const warnings = [];
const errors = [];

// ---- row-level repairs: drop or fix the bad rows, keep the run ----
const filmIds = new Set();
const films = [];
for (const f of data.films || []) {
  if (filmIds.has(f.id)) { warnings.push(`duplicate film id ${f.id} dropped`); continue; }
  if (/\((?:lingua originale|o\.?v\.?|sala xl)\)/i.test(f.title)) warnings.push(`uncleaned title kept: ${f.title}`);
  filmIds.add(f.id);
  films.push(f);
}
data.films = films;

let droppedRows = 0, nulledPrices = 0;
data.showings = (data.showings || []).filter((s) => {
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.date >= today && /^\d{2}:\d{2}$/.test(s.time) && filmIds.has(s.film_id);
  if (!ok) droppedRows++;
  return ok;
});
for (const s of data.showings) {
  if (s.price_eur != null && !(typeof s.price_eur === 'number' && s.price_eur >= PRICE_MIN && s.price_eur <= PRICE_MAX)) {
    s.price_eur = null;
    nulledPrices++;
  }
}
if (droppedRows) warnings.push(`${droppedRows} showing(s) dropped (bad date or time, past day, or unknown film)`);
if (nulledPrices) warnings.push(`${nulledPrices} price(s) outside €${PRICE_MIN}-${PRICE_MAX} set to null`);
// Films left without showings after the drops.
const used = new Set(data.showings.map((s) => s.film_id));
data.films = data.films.filter((f) => used.has(f.id));

// ---- run-level gate: refuse to publish ----
const withRows = new Set(data.showings.map((s) => s.cinema_id));
for (const c of data.cinemas || []) {
  if (c.status === 'ok' && !withRows.has(c.id)) c.status = 'no_schedule';
  if (c.status === 'ok' && !inMilan(c)) warnings.push(`${c.id}: coordinates outside Milan (${c.lat}, ${c.lng})`);
  if (c.stale_since) {
    const days = Math.round((new Date(today) - new Date(c.stale_since)) / 864e5);
    if (days > STALE_WARN_DAYS) warnings.push(`${c.id}: not refreshed for ${days} days (stale since ${c.stale_since}); its adapter may be broken`);
  }
}
const okCinemas = (data.cinemas || []).filter((c) => c.status === 'ok');
if (okCinemas.length < MIN_OK_CINEMAS) errors.push(`only ${okCinemas.length} cinemas have showings (minimum ${MIN_OK_CINEMAS})`);
if (data.showings.length < MIN_FUTURE_SHOWINGS) errors.push(`only ${data.showings.length} showings from ${today} on (minimum ${MIN_FUTURE_SHOWINGS})`);

// ---- posters: drop entries whose image is missing rather than fail the run ----
let posters = null;
const postersIn = fs.existsSync(POSTERS_TMP) ? POSTERS_TMP : POSTERS_LIVE;
if (!VALIDATE_ONLY && fs.existsSync(postersIn)) {
  posters = readJson(postersIn);
  for (const [id, entry] of Object.entries(posters)) {
    const fp = entry && entry.file ? path.join(ROOT, /\//.test(entry.file) ? entry.file : path.join('assets', 'posters', entry.file)) : null;
    if (!fp || !fs.existsSync(fp)) {
      delete posters[id];
      warnings.push(`poster entry ${id} dropped: file missing`);
    }
  }
}

const priced = data.showings.filter((s) => s.price_eur != null).length;
console.log(`check: ${data.cinemas.length} cinemas (${okCinemas.length} with showings), ${data.films.length} films, ` +
  `${data.showings.length} showings from ${today} (${priced} priced)`);
for (const w of warnings) console.warn(`  warn: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`  FAIL: ${e}`);
  console.error('check: gate failed, nothing published');
  process.exit(1);
}
if (VALIDATE_ONLY) {
  console.log('check: pass (validate only, nothing written)');
  process.exit(0);
}

// ---- promote: write the repaired files, then rename over the live ones ----
data.range = { from: today, to: data.showings.reduce((m, s) => (s.date > m ? s.date : m), today) };
fs.writeFileSync(SHOW_TMP, JSON.stringify(data, null, 2) + '\n');
fs.renameSync(SHOW_TMP, path.join(DATA, 'showtimes.json'));
if (posters) {
  fs.writeFileSync(POSTERS_TMP, JSON.stringify(posters, null, 2) + '\n');
  fs.renameSync(POSTERS_TMP, POSTERS_LIVE);
}
console.log('check: pass, data/showtimes.json' + (posters ? ' and data/posters.json' : '') + ' updated');
