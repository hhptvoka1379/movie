// Fixed prices that a venue states somewhere the scraper can't read (tariff PDF, phone, the owner),
// kept as data in cinemas.json under "price_rules" instead of being typed into showtimes.json.
//
//   "price_rules": {
//     "only_if_missing": true,            // default true: a price the site states for the showing wins
//     "note": "where the rule comes from",
//     "source": "https://...", "checked": "YYYY-MM-DD",    // tariff page and the day it was read
//     "rules": [                          // first match wins
//       { "days": [0, 6], "to": "13:59", "eur": 6.5 },   // days: 0 = Sunday .. 6 = Saturday (all days if omitted)
//       { "day_types": ["festivo", "prefestivo"], "eur": 9.5 },  // public holiday / day before one
//       { "from": "17:31", "to": "17:45", "eur": null },  // null: the tariff is ambiguous here, state no price
//       { "from": "17:46", "eur": 9.5 }                   // from/to: inclusive HH:MM bounds
//     ]
//   }
import { addDays } from './window.mjs';

// National public holidays with a fixed date (4 October since 2026).
const FIXED_HOLIDAYS = new Set(['01-01', '01-06', '04-25', '05-01', '06-02', '08-15', '10-04', '11-01', '12-08', '12-25', '12-26']);

// Gregorian Easter Sunday (Meeus/Jones/Butcher), as YYYY-MM-DD.
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

function isHoliday(date) {
  const sunday = easter(Number(date.slice(0, 4)));
  return FIXED_HOLIDAYS.has(date.slice(5)) || date === sunday || date === addDays(sunday, 1);
}

// 'festivo' | 'prefestivo' | null. Plain weekends are matched with "days", not here.
// 7 December (Milan's patron saint) counts as the day before the 8th: the tariffs don't say whether "festivi"
// includes a local holiday, and both classes cost the same wherever the rules give a price.
export function dayType(date) {
  if (isHoliday(date)) return 'festivo';
  return isHoliday(addDays(date, 1)) ? 'prefestivo' : null;
}

const minutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function validatePriceRules(id, pr) {
  if (!pr) return;
  if (!Array.isArray(pr.rules) || !pr.rules.length) throw new Error(`${id}: price_rules.rules must be a non-empty array`);
  for (const r of pr.rules) {
    if (r.eur !== null && (typeof r.eur !== 'number' || !(r.eur > 0))) throw new Error(`${id}: price rule needs a positive eur, or null: ${JSON.stringify(r)}`);
    for (const k of ['from', 'to']) if (r[k] != null && minutes(r[k]) == null) throw new Error(`${id}: price rule ${k} must be HH:MM: ${JSON.stringify(r)}`);
    if (r.days && !r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error(`${id}: price rule days must be 0..6: ${JSON.stringify(r)}`);
    if (r.day_types && !r.day_types.every((t) => t === 'festivo' || t === 'prefestivo')) throw new Error(`${id}: price rule day_types must be festivo/prefestivo: ${JSON.stringify(r)}`);
  }
}

// Returns { eur, note } for the first rule matching the showing's day and time, else null.
export function rulePrice(pr, { date, time }) {
  if (!pr) return null;
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  const t = minutes(time);
  if (t == null) return null;
  const type = dayType(date);
  for (const r of pr.rules) {
    if (r.days && !r.days.includes(dow)) continue;
    if (r.day_types && !r.day_types.includes(type)) continue;
    if (r.from != null && t < minutes(r.from)) continue;
    if (r.to != null && t > minutes(r.to)) continue;
    return { eur: r.eur, note: pr.note || null };
  }
  return null;
}

// Applies the cinema's rules to a built showing row in place.
export function applyPriceRules(pr, row) {
  if (!pr) return row;
  if (pr.only_if_missing !== false && row.price_eur != null) return row;
  const hit = rulePrice(pr, row);
  if (hit) {
    row.price_eur = hit.eur;
    if (hit.note) row.price_note = hit.note;
  }
  return row;
}
