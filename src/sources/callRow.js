'use strict';

/**
 * The shape a CALL takes when it enters the ledger.
 *
 * WHAT THIS IS
 *
 * Every source publishes its calls in its own table, with its own columns
 * and its own vocabulary. This module is the agreement between them: a
 * row with the same fields whatever produced it.
 *
 * WHAT IT IS NOT
 *
 * It is not a judgement. A source's own reading of what its author said
 * stays in the source's own module; what arrives here is the direction
 * the source decided on, the date it decided it, and the words it decided
 * it from. A source that gets a direction wrong is wrong in the ledger
 * too, and it is wrong the same way it is wrong in its own report.
 */

const { CLAIM_KINDS } = require('../config/schema');

/** The shared vocabulary the ledger speaks (src/config/schema.js). */
const SHARED_CLAIM_KINDS = new Set(Object.values(CLAIM_KINDS));

/** The directions a call can have. */
const DIRECTIONS = {
  BULLISH: 'bullish',
  BEARISH: 'bearish',
};

/** The kinds a row can have. Only 'call' enters the consensus. */
const CALL_KINDS = {
  CALL: 'call',
  IDEA: 'idea',
  HOLDING: 'holding',
};

/**
 * A date as YYYY-MM-DD, from the shapes the corpus uses.
 *
 * The corpus has four: YYYYMMDD (the session dates), YYYY-MM-DD (the
 * episode entries), an ISO instant with an offset (the Discord posts), and
 * the occasional empty string.
 *
 * @param {unknown} value
 * @returns {string}
 */
function toIsoDate(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return '';
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return '';
}

/**
 * An instrument, as the ledger writes it.
 *
 * The corpus writes the same instrument three ways: 'BTC', 'BTC-USD' (the
 * KryptoSpace proxy) and 'BTC.X' (the StockTwits form). A consensus that
 * counted them as three instruments would find no agreement where there is
 * agreement, so the Yahoo suffix comes off and the plain symbol stays.
 *
 * The suffix is not the only thing: a share class ('BRK.B') keeps its dot,
 * because 'BRK' and 'BRK.B' are different instruments.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normaliseTicker(value) {
  const text = String(value || '').trim().toUpperCase();
  if (!text) return '';
  const stripped = text.replace(/-(?:USD|EUR|GBP|JPY|CHF|AUD|CAD|CZK)$/, '').replace(/\.X$/, '');
  return stripped || text;
}

/**
 * The claim kind, as the ledger's three.
 *
 * The corpus has more than three: the transcript extractor writes
 * 'plan', KryptoSpace writes 'present', and O'Connell writes 'forward'.
 * The ledger keeps the three it can reason about and preserves the
 * source's own word in `source_claim_kind`, so nothing is lost.
 *
 * @param {unknown} value
 * @returns {string}
 */
/**
 * The shared verdict a source's own word maps onto.
 *
 * WHY A MAP AND NOT A RULE
 *
 * Two sources used the same word for two opposite things: Telegram's
 * `reported` is the channel reporting ITS OWN action -- a scorable call,
 * dated the day the post was written -- and KryptoSpace's `reported` is
 * somebody else's view, which is not a call at all. One word, two
 * meanings, and no way to exclude one without excluding the other.
 *
 * So the map is the SOURCE's own (it lives in the source's module, and
 * the registry entry points at it), and the vocabulary the map lands on
 * is SHARED (`src/config/schema.js`).
 *
 * A word that no map covers is kept as it is -- so a new kind cannot
 * silently vanish -- and it is not scored, because the ledger scores the
 * shared kinds and nothing else.
 *
 * @param {unknown} value - the source's own word
 * @param {Record<string, string>} [map] - the source's own map
 * @returns {string}
 */
function toClaimKind(value, map) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return '';
  if (map && map[text]) return String(map[text]);
  if (SHARED_CLAIM_KINDS.has(text)) return text;
  return text;
}

/**
 * A confidence score, or null when the source does not give one.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function toConfidence(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The length of the evidence excerpt a ledger row carries.
 *
 * WHY A ROW CARRIES AN EXCERPT AND NOT THE WHOLE THING
 *
 * The full evidence is ALREADY TRACKED, in the source's own table: the
 * transcript signals carry their own `evidence_text`, the Discord episodes
 * carry the position, and the rest carry their own words. Copying it into
 * the ledger would put a second copy of the corpus into a tracked file --
 * and the derived database has a 60 MB budget for exactly this reason
 * (`test/catalogSizeGuard.test.js`).
 *
 * So the ledger carries the POINTER -- `ref_table` and `ref_id` -- which
 * is what makes a claim checkable, and an excerpt for the report to show
 * without a join. That is the precedent the corpus already sets:
 * `trader_exposures` is a projection over other tables and carries a
 * truncated `note` beside `ref_table` and `ref_id`.
 *
 * Measured 2026-12-08: copying the evidence in full put the derived
 * database at 63.7 MB against its 60 MB budget. With an excerpt it fits.
 */
const EVIDENCE_EXCERPT_CHARS = 240;

/**
 * An excerpt of the source's own words.
 *
 * @param {unknown} value
 * @returns {string}
 */
function excerpt(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= EVIDENCE_EXCERPT_CHARS) return text;
  return `${text.slice(0, EVIDENCE_EXCERPT_CHARS)}...`;
}

/**
 * A row in the ledger's shape.
 *
 * @param {object} input
 * @returns {object}
 */
function callRow(input) {
  const direction = String(input.direction || '').toLowerCase();
  const decisive = direction === DIRECTIONS.BULLISH || direction === DIRECTIONS.BEARISH;
  return {
    source_id: String(input.source_id || ''),
    source_family: String(input.source_family || ''),
    call_kind: String(input.call_kind || CALL_KINDS.CALL),
    ticker: normaliseTicker(input.ticker),
    // A direction that is not bullish or bearish is not a side, and it is
    // kept as '' so it can be told apart from a call that had no side.
    direction: decisive ? direction : '',
    action: String(input.action || ''),
    call_date: toIsoDate(input.call_date),
    confidence: toConfidence(input.confidence),
    claim_kind: toClaimKind(input.claim_kind, input.claimKinds),
    source_claim_kind: String(input.source_claim_kind || input.claim_kind || ''),
    evidence_text: excerpt(input.evidence_text),
    ref_table: String(input.ref_table || ''),
    ref_id: input.ref_id === null || input.ref_id === undefined ? null : Number(input.ref_id),
  };
}

module.exports = {
  CALL_KINDS,
  DIRECTIONS,
  EVIDENCE_EXCERPT_CHARS,
  callRow,
  excerpt,
  normaliseTicker,
  toClaimKind,
  toConfidence,
  toIsoDate,
};

