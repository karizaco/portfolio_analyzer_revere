'use strict';

/**
 * X text holdings / position snapshots (Phase 7).
 *
 * Parses portfolio-style lists from post text:
 *   "Portfolio: NBIS 5%, CRWD 3%, long AVGO"
 *   "I'm long $NBIS from 42"
 * Pure text — no network.
 */

const PARSER_VERSION = 'x-positions-1';

const HOLDINGS_HEADER = /\b(?:portfolio|holdings|positions?|book|exposure)\b\s*[:\-–—]/i;
const LINE_WEIGHT = /^[\$#]?([A-Z]{1,5})\b(?:\s*[-–—:,]|\s+)*\s*(\d{1,3}(?:\.\d+)?)\s*%/i;
const INLINE_WEIGHT = /[\$#]?([A-Z]{1,5})\s+(\d{1,3}(?:\.\d+)?)\s*%/g;
const LONG_OF = /\b(?:long|bought|holding|own(?:ing)?)\s+[\$#]?([A-Z]{1,5})\b/gi;
const SHORT_OF = /\b(?:short|shorted)\s+[\$#]?([A-Z]{1,5})\b/gi;

function cleanTicker(raw, lexicon) {
  const ticker = String(raw || '').toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
  if (!ticker || ticker.length > 6) return '';
  if (lexicon && lexicon.size && !lexicon.has(ticker)) return '';
  return ticker;
}

/**
 * @param {object} post
 * @param {object} [options]
 * @param {Set<string>} [options.lexicon]
 * @returns {object[]} position rows
 */
function parseHoldingsFromPost(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '').trim();
  if (!text) return [];
  const lexicon = options.lexicon instanceof Set ? options.lexicon : new Set(options.lexicon || []);
  const asOf = String((post && (post.created_at || post.posted_at)) || '').slice(0, 10);
  const postId = String((post && (post.id || post.post_id)) || '');
  const handle = (post && (post.handle || options.handle)) || '';
  const rows = [];
  const seen = new Set();

  const push = (ticker, side, weight) => {
    const t = cleanTicker(ticker, lexicon.size ? lexicon : null);
    if (!t) return;
    const key = `${side}|${t}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      parser_version: PARSER_VERSION,
      account_id: options.accountId || '',
      handle,
      snapshot_post_id: postId,
      as_of_date: asOf,
      as_of_basis: 'post_time',
      source: 'text_list',
      account_label: '',
      side,
      ticker: t,
      weight_pct: weight == null ? null : Number(weight),
      shares: null,
      avg_cost: null,
      market_value: null,
      gain_pct: null,
      snapshot_complete: 0,
      row_verified: 1,
      verify_detail: 'text',
      image_md5: '',
      evidence_text: text.slice(0, 280),
    });
  };

  // Dedicated portfolio block: lines after a holdings header.
  if (HOLDINGS_HEADER.test(text)) {
    const after = text.split(HOLDINGS_HEADER).slice(1).join(' ');
    for (const line of after.split(/\n|;|\|/)) {
      const m = line.trim().match(LINE_WEIGHT);
      if (m) push(m[1], 'long', Number(m[2]));
    }
    INLINE_WEIGHT.lastIndex = 0;
    let m;
    while ((m = INLINE_WEIGHT.exec(after)) !== null) push(m[1], 'long', Number(m[2]));
  }

  LONG_OF.lastIndex = 0;
  let m;
  while ((m = LONG_OF.exec(text)) !== null) push(m[1], 'long', null);
  SHORT_OF.lastIndex = 0;
  while ((m = SHORT_OF.exec(text)) !== null) push(m[1], 'short', null);

  return rows;
}

function parseHoldingsFromPosts(posts, options = {}) {
  const out = [];
  for (const post of posts || []) out.push(...parseHoldingsFromPost(post, options));
  return out;
}

/**
 * Group position rows into snapshot objects for episodesFromSnapshots.
 * @param {object[]} positions
 * @returns {object[]}
 */
function snapshotsFromPositions(positions) {
  const byDate = new Map();
  for (const row of positions || []) {
    const date = row.as_of_date || '';
    if (!date) continue;
    if (!byDate.has(date)) {
      byDate.set(date, {
        as_of_date: date,
        positions: [],
        post_id: row.snapshot_post_id || '',
      });
    }
    byDate.get(date).positions.push({
      account: row.handle || row.account_label || 'x',
      sub_account: '',
      side: row.side || 'long',
      ticker: row.ticker,
      weight_pct: row.weight_pct == null ? null : row.weight_pct,
      is_new: false,
    });
  }
  return [...byDate.values()].sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
}

module.exports = {
  PARSER_VERSION,
  parseHoldingsFromPost,
  parseHoldingsFromPosts,
  snapshotsFromPositions,
};
