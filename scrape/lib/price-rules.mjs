// Fixed prices that a venue states somewhere the scraper can't read (tariff PDF, phone, the owner),
// kept as data in cinemas.json under "price_rules" instead of being typed into showtimes.json.
//
//   "price_rules": {
//     "only_if_missing": true,            // default true: a price the site states for the showing wins
//     "note": "where the rule comes from",
//     "rules": [                          // first match wins
//       { "days": [0, 6], "to": "13:59", "eur": 6.5 },   // days: 0 = Sunday .. 6 = Saturday (all days if omitted)
//       { "from": "17:46", "eur": 9.5 }                   // from/to: inclusive HH:MM bounds
//     ]
//   }

const minutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function validatePriceRules(id, pr) {
  if (!pr) return;
  if (!Array.isArray(pr.rules) || !pr.rules.length) throw new Error(`${id}: price_rules.rules must be a non-empty array`);
  for (const r of pr.rules) {
    if (typeof r.eur !== 'number' || !(r.eur > 0)) throw new Error(`${id}: price rule needs a positive eur: ${JSON.stringify(r)}`);
    for (const k of ['from', 'to']) if (r[k] != null && minutes(r[k]) == null) throw new Error(`${id}: price rule ${k} must be HH:MM: ${JSON.stringify(r)}`);
    if (r.days && !r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error(`${id}: price rule days must be 0..6: ${JSON.stringify(r)}`);
  }
}

// Returns { eur, note } for the first rule matching the showing's weekday and time, else null.
export function rulePrice(pr, { date, time }) {
  if (!pr) return null;
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  const t = minutes(time);
  if (t == null) return null;
  for (const r of pr.rules) {
    if (r.days && !r.days.includes(dow)) continue;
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
