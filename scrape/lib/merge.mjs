// Combines the previous showtimes file with a fresh scrape, cinema by cinema, so that one site being down
// (or one adapter breaking) never wipes that cinema off the map.
//
// Per cinema:
//   - fetched ok with at least one row  -> its rows from today on are replaced by the fresh ones
//   - failed, blocked, manual, or "ok" with 0 rows -> its previous rows from today on are kept,
//     and stale_since records the first day the data stopped being refreshed
// Rows dated before today are dropped. Cinemas that are no longer in cinemas.json are dropped.

const byKey = (s) => [s.film_id, s.cinema_id, s.date, s.time, s.language, s.format || ''].join('|');

/**
 * @param {object|null} prev   previous showtimes.json content (or null on a first run)
 * @param {object} fresh       { cinemas, films, showings } as built by run.mjs from this run only
 * @param {Map<string,{fetch:'ok'|'failed'|'blocked'|'manual'|'none'}>} fetched  what happened per cinema id
 * @param {string} today       YYYY-MM-DD in Europe/Rome
 * @returns {{ data: object, report: Array<object> }}
 */
export function mergeShowtimes(prev, fresh, fetched, today) {
  const prevCinemas = new Map((prev?.cinemas || []).map((c) => [c.id, c]));
  const prevFilms = new Map((prev?.films || []).map((f) => [f.id, f]));
  const freshFilms = new Map(fresh.films.map((f) => [f.id, f]));
  const future = (rows) => rows.filter((s) => s.date >= today);

  const cinemasOut = [];
  const showingsOut = [];
  const report = [];

  for (const c of fresh.cinemas) {
    const how = fetched.get(c.id)?.fetch || 'failed';
    const freshRows = future(fresh.showings.filter((s) => s.cinema_id === c.id));
    const prevRows = future((prev?.showings || []).filter((s) => s.cinema_id === c.id));
    const before = prevCinemas.get(c.id);

    let rows;
    let staleSince = null;
    const useFresh = how === 'ok' && freshRows.length > 0;
    if (useFresh) {
      rows = freshRows;
    } else {
      rows = prevRows;
      // Manual cinemas are never refreshed by code, so "stale" would always be true and say nothing.
      if (how !== 'manual' && how !== 'none') staleSince = before?.stale_since || today;
    }

    // Dedupe: a carried file can already hold duplicates from older hand merges.
    const seen = new Set();
    rows = rows.filter((s) => (seen.has(byKey(s)) ? false : (seen.add(byKey(s)), true)));
    showingsOut.push(...rows);

    const publishedUntil = rows.reduce((m, s) => (!m || s.date > m ? s.date : m), null);
    const status = rows.length ? 'ok' : (c.status === 'blocked' ? 'blocked' : 'no_schedule');
    cinemasOut.push({
      ...c,
      status,
      published_until: publishedUntil,
      fetch_status: how,
      stale_since: staleSince,
    });
    report.push({ id: c.id, fetch: how, fresh: freshRows.length, carried: useFresh ? 0 : rows.length, stale_since: staleSince });
  }

  // Fresh film records win (newer title, runtime); carried rows fall back to the previous record.
  const used = new Set(showingsOut.map((s) => s.film_id));
  const films = [...used].map((id) => freshFilms.get(id) || prevFilms.get(id)).filter(Boolean);
  const dangling = [...used].filter((id) => !freshFilms.has(id) && !prevFilms.has(id));
  if (dangling.length) throw new Error(`merge: showings reference unknown film ids: ${dangling.slice(0, 5).join(', ')}`);
  films.sort((a, b) => a.title.localeCompare(b.title, 'it'));

  showingsOut.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)
    || a.cinema_id.localeCompare(b.cinema_id) || a.film_id.localeCompare(b.film_id));
  const lastDay = showingsOut.reduce((m, s) => (s.date > m ? s.date : m), today);

  return {
    data: {
      generated_at: new Date().toISOString(),
      range: { from: today, to: lastDay },
      cinemas: cinemasOut,
      films,
      showings: showingsOut,
    },
    report,
  };
}
