'use strict';

/**
 * Scoring the consensus.
 *
 * THE POINT OF THIS MODULE
 *
 * The consensus is scored as if it were a SOURCE: the same engine, the
 * same entry rule, the same SPY baseline, and the same `assessEdge`
 * verdict every other source gets. Nothing here is a new scoring rule --
 * the point of the ledger is that the consensus can be compared with the
 * sources it is made of, and a comparison needs the same ruler.
 *
 * IT LIVES IN ITS OWN MODULE
 *
 * Because two things need it -- the analyzer that prints the verdict and
 * the dashboard that shows it -- and a rule that is written twice is a
 * rule that will differ.
 */

const { createYahooPriceProvider } = require('../analysis/priceProvider');
const {
  assessEdge,
  buildSpyBaseline,
  scoreSignalOutcome,
  shiftIsoDate,
  summarizeOutcomes,
  toIsoDate,
  yahooSymbolFor,
} = require('../sevcik/outcomeAnalysis');

/** The horizons the corpus scores at. */
const HORIZON_1W_DAYS = 7;
const HORIZON_1M_DAYS = 30;

/**
 * A price, or null.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function finitePrice(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Score the consensus signals.
 *
 * @param {object[]} signals - the rows of `consensus_signals`
 * @param {object} [options]
 * @param {string} [options.cacheDirectory] - where the price cache lives
 * @returns {Promise<object>}
 */
async function scoreConsensus(signals, options = {}) {
  const rows = signals || [];
  if (!rows.length) {
    return { scored: [], summary: null, baseline: null, verdict_1w: null, verdict_1m: null, without_transcript: null };
  }

  const dates = rows.map((row) => toIsoDate(row.signal_date)).filter(Boolean).sort();
  const asOfDate = new Date().toISOString().slice(0, 10);
  const provider = createYahooPriceProvider({
    cacheDirectory: options.cacheDirectory,
    defaultFromDate: dates[0] ? shiftIsoDate(dates[0], -5) : '',
    defaultToDate: dates.length ? shiftIsoDate(dates[dates.length - 1], HORIZON_1M_DAYS + 5) : asOfDate,
    prefetchConcurrency: 2,
  });
  const symbols = [...new Set([...rows.map((row) => yahooSymbolFor(row.ticker)), 'SPY'].filter(Boolean))];
  await provider.prefetchTickers(symbols);

  const scored = [];
  for (const row of rows) {
    const eventDate = toIsoDate(row.signal_date);
    const symbol = yahooSymbolFor(row.ticker);
    const weekDate = shiftIsoDate(eventDate, HORIZON_1W_DAYS);
    const monthDate = shiftIsoDate(eventDate, HORIZON_1M_DAYS);
    const entry = await provider.getPricePoint(symbol, eventDate);
    const week = weekDate <= asOfDate
      ? await provider.getPricePoint(symbol, weekDate)
      : { price: '', priceStatus: 'horizon_not_elapsed' };
    const month = monthDate <= asOfDate
      ? await provider.getPricePoint(symbol, monthDate)
      : { price: '', priceStatus: 'horizon_not_elapsed' };
    const status = [entry.priceStatus, week.priceStatus, month.priceStatus]
      .filter((value) => value && !String(value).startsWith('ok'))
      .join('|') || 'ok';
    const prices = {
      entry: finitePrice(entry.price),
      week: finitePrice(week.price),
      month: finitePrice(month.price),
      meta: { status },
    };
    const outcome = scoreSignalOutcome({
      bias: row.direction,
      ticker: row.ticker,
      upload_date: eventDate,
      source: 'consensus',
    }, prices);
    scored.push({
      ...outcome,
      family_count: row.family_count,
      source_count: row.source_count,
      conflicting_families: row.conflicting_families,
      members: Array.isArray(row.members) ? row.members : JSON.parse(row.members_json || '[]'),
    });
  }

  const horizons = { weekDays: HORIZON_1W_DAYS, monthDays: HORIZON_1M_DAYS, asOfDate };
  const baseline = await buildSpyBaseline(scored.filter((row) => row.event_date), provider, horizons);
  const summary = summarizeOutcomes(scored, { baseline });

  const scored1w = scored.filter((row) => row.hit_1w === true || row.hit_1w === false);
  const scored1m = scored.filter((row) => row.hit_1m === true || row.hit_1m === false);
  const verdict1w = assessEdge({
    n: scored1w.length,
    hitRate: summary.hit_rate_1w,
    baseline: baseline && baseline.hit_rate_1w,
  });
  const verdict1m = assessEdge({
    n: scored1m.length,
    hitRate: summary.hit_rate_1m,
    baseline: baseline && baseline.hit_rate_1m,
  });

  // The same measurement WITHOUT the transcript family, because most of
  // the clusters involve it, and a consensus that is mostly one family
  // confirmed by another is not a consensus.
  const withoutTranscript = scored.filter((row) => !row.members
    .some((member) => member.source_family === 'benzinga_t3live'));
  const without1w = withoutTranscript.filter((row) => row.hit_1w === true || row.hit_1w === false);
  const withoutRate = without1w.length
    ? without1w.filter((row) => row.hit_1w === true).length / without1w.length
    : null;
  const withoutTranscriptResult = without1w.length ? {
    n: withoutTranscript.length,
    scored_1w: without1w.length,
    hit_rate_1w: withoutRate,
    verdict: assessEdge({
      n: without1w.length,
      hitRate: withoutRate,
      baseline: baseline && baseline.hit_rate_1w,
    }),
  } : null;

  return {
    scored,
    summary,
    baseline,
    verdict_1w: verdict1w,
    verdict_1m: verdict1m,
    without_transcript: withoutTranscriptResult,
    provider,
  };
}

module.exports = {
  HORIZON_1M_DAYS,
  HORIZON_1W_DAYS,
  scoreConsensus,
};
