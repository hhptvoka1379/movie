// The scrape window, as calendar dates in Milan. "Today" must be the Rome date, not the UTC one:
// at 00:30 Rome time UTC is still on the previous day, and the job runs at 06:00 Rome time.
const TZ = 'Europe/Rome';
const DEFAULT_DAYS = 21;

export function romeDate(at = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(ymd, n) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

// SCRAPE_FROM / SCRAPE_TO override the defaults (today .. today + 21 days).
export function scrapeWindow(env = process.env, at = new Date()) {
  const today = romeDate(at);
  const from = env.SCRAPE_FROM || today;
  const to = env.SCRAPE_TO || addDays(from, DEFAULT_DAYS);
  for (const [k, v] of [['SCRAPE_FROM', from], ['SCRAPE_TO', to]]) {
    if (!YMD.test(v)) throw new Error(`${k} must be YYYY-MM-DD, got "${v}"`);
  }
  if (to < from) throw new Error(`SCRAPE_TO (${to}) is before SCRAPE_FROM (${from})`);
  return { today, from, to };
}
