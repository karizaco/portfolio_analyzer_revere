'use strict';

/**
 * X text holdings / position snapshots (Phase 7).
 *
 * Parses portfolio-style lists from post text:
 *   "Portfolio: NBIS 5%, CRWD 3%, long AVGO"
 *   "I'm long $NBIS from 42"
 * Pure text — no network.
 */

const PARSER_VERSION = 'x-positions-2';
const EPISODES_PARSER_VERSION = 'x-episodes-3';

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
        post_ids: [],
        snapshot_complete: false,
      });
    }
    const snapshot = byDate.get(date);
    // One complete source for the day (for example an image portfolio
    // snapshot) makes the day's merged state complete. An accompanying
    // partial text mention must not downgrade that evidence.
    snapshot.snapshot_complete = snapshot.snapshot_complete
      || row.snapshot_complete === 1
      || row.snapshot_complete === true;
    const postId = String(row.snapshot_post_id || '');
    if (postId && !snapshot.post_ids.includes(postId)) snapshot.post_ids.push(postId);
    snapshot.positions.push({
      account: row.handle || row.account_label || 'x',
      sub_account: '',
      side: row.side || 'long',
      ticker: row.ticker,
      weight_pct: row.weight_pct == null ? null : row.weight_pct,
      is_new: false,
      source_post_id: postId,
    });
  }
  return [...byDate.values()].sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
}

/**
 * Build episodes from partial text mentions. An omitted ticker in a later
 * post is not evidence of an exit, so these episodes remain open until an
 * explicit action parser reports a close.
 *
 * TWO RULES THE OLD VERSION BROKE, and both publish a wrong holding:
 *
 * **A RE-ENTRY IS A NEW EPISODE.** The episodes were keyed by position and
 * never looked at whether the previous one had been closed, so a name that
 * was exited and bought again kept the FIRST entry date and the FIRST
 * exit: one trade silently became two, with the wrong entry.
 *
 * **AN EXIT BELONGS TO ONE SIDE.** The exit was matched on ticker and
 * handle only, so a trader who is long X and short X had BOTH episodes
 * closed by one exit row -- the short closed by the long's exit. An exit
 * that states its own side closes that side; an exit that states none and
 * finds two open sides is AMBIGUOUS, and it closes nothing.
 */
function episodesFromPartialSnapshots(snapshots, actions = []) {
  const ordered = [...(snapshots || [])].sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
  const exits = [...(actions || [])]
    .filter((action) => action.action === 'exit' || action.action === 'stop_out')
    .map((action) => ({ date: String(action.as_of_date || action.session_date || ''), action }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // The events, in date order. A snapshot is read BEFORE an exit on the
  // same day, so an exit closes what that day's post showed.
  const events = [
    ...ordered.map((snapshot) => ({ date: snapshot.as_of_date, kind: 'snapshot', snapshot })),
    ...exits.map((exit) => ({ date: exit.date, kind: 'exit', exit: exit.action })),
  ].sort((a, b) => a.date.localeCompare(b.date)
    || (a.kind === b.kind ? 0 : (a.kind === 'snapshot' ? -1 : 1)));

  const episodes = [];
  const open = new Map();

  for (const event of events) {
    if (event.kind === 'snapshot') {
      for (const position of event.snapshot.positions || []) {
        const account = position.account || 'x';
        const side = position.side || 'long';
        const subAccount = position.sub_account || '';
        const ticker = String(position.ticker || '');
        if (!ticker) continue;
        const key = `${account}|${subAccount}|${side}|${ticker}`;
        if (!open.has(key)) {
          const episode = {
            account,
            entry_date: event.snapshot.as_of_date,
            exit_date: '',
            entry_weight: position.weight_pct == null ? null : position.weight_pct,
            exit_weight: null,
            is_new: Boolean(position.is_new),
            left_censored: true,
            side,
            sub_account: subAccount,
            ticker,
            source_post_ids: [],
          };
          open.set(key, episode);
          episodes.push(episode);
        }
        const episode = open.get(key);
        const postId = String(position.source_post_id || '');
        if (postId && !episode.source_post_ids.includes(postId)) episode.source_post_ids.push(postId);
      }
      continue;
    }

    // An exit: close the ONE open episode it belongs to.
    const close = event.exit;
    const ticker = String(close.ticker || '').toUpperCase();
    if (!ticker) continue;
    const stated = String(close.side || '').toLowerCase();
    const candidates = [...open.entries()].filter(([, episode]) => episode.ticker.toUpperCase() === ticker
      && (!close.handle || close.handle === episode.account)
      && (!stated || episode.side === stated));
    // Two open sides and an exit that does not say which: ambiguous, and
    // an ambiguous exit closes nothing.
    if (candidates.length !== 1) continue;
    const [key, episode] = candidates[0];
    episode.exit_date = event.date;
    episode.exit_weight = 0;
    episode.left_censored = false;
    episode.close_action = close;
    open.delete(key);
  }

  return episodes.sort((a, b) => a.entry_date.localeCompare(b.entry_date));
}

module.exports = {
  PARSER_VERSION,
  EPISODES_PARSER_VERSION,
  episodesFromPartialSnapshots,
  parseHoldingsFromPost,
  parseHoldingsFromPosts,
  snapshotsFromPositions,
};
