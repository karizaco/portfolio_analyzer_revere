'use strict';

// A stated trade, as the two tables want it.
//
// trade_signals is a ticker table, so a verb with no subject does not go
// there. martinlukkt_trade_actions keeps every statement, including that
// one, because a missing ticker is a miss and a dropped row hides it.
//
// A review stream ("Oct trades") is history. A plan ("I'm going to short")
// has not happened. Neither is a call made on the session date, so neither
// is claim_kind 'forward'.

const { readTrades } = require('./tradeRead');
const { dateFromTitle, sessionKind } = require('./contentFilter');
const { resolveSpokenTicker } = require('./lexicon');

const PARSER_VERSION = 'martinlukkt-signals-1';

/**
 * The claim kind of a row in the action table.
 *
 * The table's `kind` column is the RECORD type ('action' or 'plan'), not
 * the claim kind, and the claim kind also depends on the SESSION: a
 * review session is a call being graded, so it is retrospective.
 *
 * The rule is the SOURCE's own -- it is the same one `tradesFromSegments`
 * applies when it writes the rows -- and the ledger's adapter asks for it
 * rather than re-deciding it.
 *
 * @param {{kind?: string, session_kind?: string}} row
 * @returns {string}
 */
function claimKindForRow(row) {
  const session = String((row && row.session_kind) || '').toLowerCase();
  if (session === 'review') return 'retrospective';
  return String((row && row.kind) || '').toLowerCase() === 'plan' ? 'plan' : 'forward';
}

/**
 * @param {{text: string, start_sec?: number}[]} segments
 * @param {{video_id?: string, title?: string, upload_date?: string}} video
 * @returns {object[]}
 */
function tradesFromSegments(segments, video) {
  const kind = sessionKind(video && video.title);
  const sessionDate = dateFromTitle(video && video.title) || String((video && video.upload_date) || '');
  return readTrades(segments).map((trade) => {
    const claimKind = kind === 'review' ? 'retrospective' : (trade.kind === 'plan' ? 'plan' : 'forward');
    const bias = trade.side === 'long' ? 'bullish' : (trade.side === 'short' ? 'bearish' : 'neutral');
    const resolved = resolveSpokenTicker(trade.ticker);
    return {
      action: sharedAction(trade),
      bias,
      claim_kind: claimKind,
      confidence_label: '',
      confidence_score: null,
      entry_price: trade.price,
      event_time_sec: Number.isFinite(Number(trade.start_sec)) ? Number(trade.start_sec) : null,
      evidence_text: trade.evidence_text,
      horizon_text: '',
      kind: trade.kind,
      parser_version: PARSER_VERSION,
      price: trade.price,
      rationale: '',
      raw_action: trade.action,
      raw_ticker: trade.ticker,
      resolve_why: resolved.why,
      segment_end_index: trade.segment_index,
      segment_index: trade.segment_index,
      segment_start_index: trade.segment_index,
      session_date: sessionDate,
      session_kind: kind,
      side: trade.side,
      stop_price: trade.stop_price,
      target_price_high: null,
      target_price_low: null,
      ticker: resolved.ticker,
      ticker_from: trade.ticker_from,
      transcript_id: null,
      verb: trade.verb,
      video_id: (video && video.video_id) || '',
    };
  });
}

/** The shared table's action vocabulary. The source's own verb stays on the action row. */
function sharedAction(trade) {
  if (trade.action === 'open' && trade.side === 'short') return 'short';
  if (trade.action === 'open') return 'buy';
  if (trade.action === 'trim') return 'trim';
  if (trade.action === 'exit' || trade.action === 'stop_out') return 'sell';
  return trade.action || '';
}

/** Rows the ticker table can hold. A statement with no resolvable ticker is not one. */
function signalRows(trades) {
  return trades.filter((trade) => trade.ticker);
}

/**
 * This source's own words for the ledger's shared vocabulary.
 *
 * A `plan` is an intention, not a call: it is what the host says he WILL
 * do, so it is not scored. It used to be flattened into `forward` by the
 * ledger, which scored it as a prediction.
 *
 * @type {Record<string, string>}
 */
const CLAIM_KIND_MAP = {
  forward: 'forward',
  plan: 'plan',
  retrospective: 'retrospective',
};

module.exports = {
  CLAIM_KIND_MAP,
  PARSER_VERSION,
  claimKindForRow,
  signalRows,
  tradesFromSegments,
};
