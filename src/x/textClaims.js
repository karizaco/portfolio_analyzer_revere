'use strict';

/**
 * Text claims from X posts (Phase 6 of docs/x-source-plan.md).
 *
 * THE INSTRUMENT IS THE SOURCE'S, THE DIRECTION IS THE SHARED ENGINE'S
 *
 * The direction, the action, the confidence and the claim kind all come
 * from the shared English extractor (`src/sevcik/signalExtractor.js`),
 * which every transcript source uses. What changed is the INSTRUMENT:
 *
 * An X post is English prose about ASSETS, and the shared extractor
 * reads a capitalised word as a company name and resolves it to a
 * ticker. On Keith McCullough's corpus that published **204 of 390
 * tickers the author never wrote** -- and every one of them was a real
 * ticker, so nothing downstream could tell it was wrong:
 *
 *   "still not long Gold $GLD"   -> GOLD   (Barrick Mining, not gold)
 *   "Long Healthcare $XLV ... Short Tech $XLK" -> TECH (Bio-Techne)
 *   "Great job, Dr. Drake"       -> JOB
 *
 * So the instruments are resolved by `src/x/tickers.js` -- the author's
 * own cashtags first, then a capitalised token with a trade cue beside
 * it, then an explicit asset alias -- and the shared extractor is then
 * run with a lexicon restricted to THOSE instruments. The shared engine
 * still decides the direction; it just cannot name a ticker this source
 * did not find.
 *
 * Measured on the labelled sample `test/fixtures/x_keith_tickers.json`
 * (2026-12-15): ticker precision **38.4 % -> 100 %**, recall
 * **40.6 % -> 100 %**.
 *
 * Pure: no network, no database. Persistence is the CLI's job.
 */

const { extractSignals } = require('../sevcik/signalExtractor');
const { resolveTickers } = require('./tickers');

// 4 (2026-12-16): the confidence is the engine's NUMBER, not a
// hardcoded label. The engine has no `confidence` field, so the row was
// written with the literal 'medium' -- in a TEXT column, while the
// transcript family writes a REAL score. The ledger then read it as a
// number, got NaN, and stored NULL: **every X call in the ledger had no
// confidence, and it was the only source in the corpus with none.**
const PARSER_VERSION = 'x-claims-4';

/**
 * @param {object} post
 * @param {object} options
 * @param {Set<string>} options.lexicon
 * @param {Set<string>} [options.allow] - the tickers a bare token may be
 * @param {Set<string>} [options.symbolStoplist]
 * @param {Function} [options.nameFinderFn]
 * @param {string} [options.handle]
 * @returns {object[]}
 */
function extractClaimsFromPost(post, options = {}) {
  const text = String(
    (post && (post.text || post.full_text || post.body || post.content)) || ''
  ).trim();
  if (!text) return [];
  const lexicon = options.lexicon instanceof Set
    ? options.lexicon
    : new Set(options.lexicon || []);
  if (!lexicon.size) return [];

  // THE INSTRUMENTS THIS POST NAMES. When the post names none, there is
  // nothing to be bullish or bearish about, and a claim without an
  // instrument is not a claim.
  const allow = options.allow instanceof Set ? options.allow : lexicon;
  const hits = resolveTickers(post, { allow });
  if (!hits.length) return [];

  // The engine is given a lexicon of the instruments this post names --
  // and ONLY those. The alias instruments are given to it as NAMES, the
  // way a company name is, so the window it reads around them is the
  // author's own words ("We're no longer Short Gold").
  //
  // THE COMPANY-NAME FINDER IS NOT PASSED, AND THAT IS MEASURED.
  //
  // `findEnglishCompanyNames` is how the shared extractor finds a
  // company the speaker said out loud. For a TRANSCRIPT that is the
  // point. For a TWEET it is a cost and nothing else: measured on 1,000
  // of Keith McCullough's posts, the name path added **zero** tickers
  // (44 signals with it, 43 without, and the ticker sets are identical)
  // and cost **133 seconds** -- the symbol path finds what he writes,
  // because he writes ETFs and cashtags.
  const instruments = new Set(hits.map((hit) => hit.ticker));
  const aliasNames = hits
    .filter((hit) => hit.basis === 'alias')
    .map((hit) => ({ ticker: hit.ticker, index: hit.index }));
  const nameFinder = (body) => aliasNames.filter((alias) => (
    alias.index >= 0 && body.indexOf(alias.ticker) === -1
  ));

  const segments = [{ start_sec: 0, end_sec: 0, text, confidence: null }];
  const signals = extractSignals({
    segments,
    lexicon: instruments,
    videoId: String((post && (post.id || post.post_id)) || ''),
    symbolStoplist: options.symbolStoplist,
    nameFinderFn: nameFinder,
  }) || [];

  const postedAt = (post && (post.created_at || post.posted_at || post.createdAt)) || '';
  const postId = String((post && (post.id || post.post_id || post.postId)) || '');
  const handle = (post && (post.handle || post.author_handle || post.username)) || options.handle || '';

  return signals
    .filter((signal) => signal && (signal.ticker || signal.symbol))
    .filter((signal) => {
      const bias = signal.bias || '';
      return bias && bias !== 'neutral';
    })
    .map((signal, index) => ({
      parser_version: PARSER_VERSION,
      source: 'x',
      handle,
      post_id: postId,
      posted_at: postedAt,
      as_of_date: String(postedAt).slice(0, 10),
      ticker: signal.ticker || signal.symbol || '',
      bias: signal.bias || '',
      action: signal.action || '',
      // The engine's LABEL (low/medium/high) and its SCORE (0..1). The
      // score is what the ledger reads, and it is the same shape the
      // transcript family writes.
      confidence: signal.confidence_label || '',
      confidence_score: signal.confidence_score != null ? signal.confidence_score : null,
      claim_kind: signal.claim_kind || 'forward',
      evidence_text: signal.evidence_text || text.slice(0, 280),
      evidence_index: index,
      start_sec: signal.start_sec != null ? signal.start_sec : 0,
      end_sec: signal.end_sec != null ? signal.end_sec : 0,
    }));
}

function extractClaimsFromPosts(posts, options = {}) {
  const out = [];
  for (const post of posts || []) out.push(...extractClaimsFromPost(post, options));
  return out;
}

module.exports = {
  PARSER_VERSION,
  extractClaimsFromPost,
  extractClaimsFromPosts,
};
