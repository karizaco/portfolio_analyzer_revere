'use strict';

/**
 * How the HORIZON moves the answer, for the X source.
 *
 *   node tools/measureXHorizons.js [--handle KeithMcCullough]
 *
 * WHY THIS IS A SEPARATE TOOL
 *
 * A hit rate is not a property of a source. It is a property of a source
 * AND a horizon AND a baseline, and the horizon is the one the reader
 * does not see. This tool scores the SAME claims at every horizon, with
 * the same entry and the same baseline, so the horizon's effect is the
 * only thing that moves.
 *
 * WHAT IT REPORTS
 *
 * The hit rate, the same call on SPY on the SAME rows, and the ALIGNED
 * excess -- the direction-aligned return of the instrument minus the
 * direction-aligned return of SPY, which is the corpus's
 * `excess_aligned_1w` and the number that decides whether there is an
 * edge. The excess is PAIRED (the same claim, the same days), so its
 * interval is far tighter than the hit rate's, and it is the number to
 * read.
 *
 * THE CAVEAT, AND IT IS NOT SMALL
 *
 * The price cache ends 2026-11-25, so a LONGER horizon loses the most
 * recent claims and scores an OLDER set. The scored row count swings
 * (measured on Keith McCullough's 371 forward claims: 249 at 7 days,
 * 117 at 30, 82 at 60) and the newest scored row walks backwards. The
 * horizons are therefore NOT a clean comparison: at 45 and 60 days only
 * the oldest claims survive. The table prints the newest scored row so
 * that is visible.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { DatabaseSync } = require('node:sqlite');
const { loadCachedCloses } = require(path.join(ROOT, 'src/discord/priceCache'));
const { sessionDateAtOffset, sessionDateOnOrBefore } = require(path.join(ROOT, 'src/x/outcomes'));

const argv = process.argv.slice(2);
const handleArg = argv.includes('--handle') ? argv[argv.indexOf('--handle') + 1] : 'KeithMcCullough';
const handle = String(handleArg).replace(/^@/, '').toLowerCase();

const HORIZONS = [3, 5, 7, 10, 14, 21, 30, 45, 60];
const PCT = (x, d) => (d ? ((100 * x) / d).toFixed(1) + '%' : 'n/a');

function wilson(hits, n) {
  if (!n) return null;
  const phat = hits / n; const z = 1.96; const z2 = z * z;
  const denom = 1 + z2 / n; const centre = phat + z2 / (2 * n);
  const margin = z * Math.sqrt((phat * (1 - phat) + z2 / (4 * n)) / n);
  return [Math.max(0, (centre - margin) / denom) * 100, Math.min(1, (centre + margin) / denom) * 100];
}

function main() {
  const db = new DatabaseSync(path.join(ROOT, 'data', 'video_pipeline', 'derived.sqlite'), { readOnly: true });
  const claims = db.prepare(
    "SELECT * FROM x_signals WHERE handle = ? AND claim_kind = 'forward'"
  ).all(handle);
  if (!claims.length) {
    console.error(`no forward claims for @${handle}`);
    process.exit(1);
  }
  const tickers = [...new Set(claims.map((c) => String(c.ticker || '').toUpperCase()).filter(Boolean))];
  tickers.push('SPY');
  const cache = loadCachedCloses(tickers, path.join(ROOT, 'data', 'price_cache', 'yahoo'));
  const priceAt = (t, d) => { const s = cache.get(String(t || '').toUpperCase()); return s && d ? (s.get(String(d).slice(0, 10)) ?? null) : null; };
  const dirHit = (bias, ret) => (ret == null ? null : (bias === 'bullish' ? ret > 0 : bias === 'bearish' ? ret < 0 : null));
  const shift = (iso, days) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

  console.log(`=== the horizon sweep for @${handle} ===`);
  console.log(`${claims.length} forward claims. The entry is the first session on or after`);
  console.log('the claim date, and the horizon is CALENDAR days from there -- the same');
  console.log('entry and the same basis the app scores with.');
  console.log('');
  console.log('horiz  scored  hit rate   95% CI         SPY same rows   ALIGNED excess   95% CI');
  console.log('-'.repeat(92));

  for (const days of HORIZONS) {
    const rows = [];
    for (const c of claims) {
      // THE SAME ENTRY THE APP SCORES: the first session on or after the
      // claim date (a Saturday tweet is traded on Monday), and the
      // horizon is CALENDAR days from there, snapped to the last session
      // on or before it.
      const entryDate = sessionDateAtOffset(priceAt, 'SPY', c.as_of_date, 0);
      if (!entryDate) continue;
      const exitDate = sessionDateOnOrBefore(priceAt, 'SPY', shift(entryDate, days));
      if (!exitDate) continue;
      const entry = priceAt(c.ticker, entryDate);
      const spyEntry = priceAt('SPY', entryDate);
      const exit = priceAt(c.ticker, exitDate);
      const spyExit = priceAt('SPY', exitDate);
      if (entry == null || spyEntry == null || exit == null || spyExit == null) continue;
      const ret = (exit - entry) / entry;
      const spyRet = (spyExit - spyEntry) / spyEntry;
      const hit = dirHit(c.bias, ret);
      if (hit == null) continue;
      const sign = c.bias === 'bullish' ? 1 : -1;
      rows.push({
        hit,
        excess: sign * (ret - spyRet),
        spyHit: dirHit(c.bias, spyRet),
        date: entryDate,
      });
    }
    const n = rows.length;
    const hits = rows.filter((r) => r.hit).length;
    const spyHits = rows.filter((r) => r.spyHit === true).length;
    const ex = rows.map((r) => r.excess);
    const mean = ex.length ? ex.reduce((a, b) => a + b, 0) / ex.length : 0;
    const sd = ex.length > 1 ? Math.sqrt(ex.reduce((a, b) => a + (b - mean) ** 2, 0) / (ex.length - 1)) : 0;
    const se = ex.length ? sd / Math.sqrt(ex.length) : 0;
    const ci = wilson(hits, n);
    const newest = rows.length ? rows.map((r) => r.date).sort().pop() : '';
    const corpus = days === 7 ? '  <- the corpus basis' : days === 30 ? '  <- the corpus basis' : '';
    console.log(
      `${String(days).padStart(4)}d ${String(n).padStart(7)}  ${PCT(hits, n).padStart(7)}   `
      + `${(ci ? `${ci[0].toFixed(1)}-${ci[1].toFixed(1)}` : 'n/a').padEnd(13)}  ${PCT(spyHits, n).padStart(10)}   `
      + `${(mean * 100).toFixed(2).padStart(6)} pp   ${((mean - 1.96 * se) * 100).toFixed(2)} to ${((mean + 1.96 * se) * 100).toFixed(2)} pp`
      + `   (newest row ${newest})${corpus}`
    );
  }
  console.log('');
  console.log('The ALIGHED excess is paired: the same claim, the same days, minus the same');
  console.log('call on SPY. Its interval is far tighter than the hit rate\'s.');
  console.log('');
  console.log('THE CAVEAT: the price cache ends 2026-11-25, so a longer horizon scores an');
  console.log('OLDER set of claims. The row count and the newest row both show it.');
}

if (require.main === module) main();

module.exports = { main };
