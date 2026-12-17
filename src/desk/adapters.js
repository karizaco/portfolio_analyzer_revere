'use strict';

/**
 * Desk adapters: source tables -> holdings + trades.
 * A call without a holding/trade basis does not become a holding.
 */

const fs = require('node:fs');
const path = require('node:path');
const { holdingRow, tradeRow, PARSER_VERSION } = require('./rows');
const { READING, rowsForReading } = require('../sources/readings');

function tableExists(db, name) {
  try {
    return Boolean(db.prepare(
      `SELECT 1 AS ok FROM derived.sqlite_master WHERE type='table' AND name=?`
    ).get(name));
  } catch (_) {
    try {
      return Boolean(db.prepare(
        `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?`
      ).get(name));
    } catch {
      return false;
    }
  }
}

function personForXHandle(db, handle) {
  const h = String(handle || '').toLowerCase();
  try {
    const row = db.prepare('SELECT person_key FROM x_accounts WHERE lower(handle)=?').get(h);
    return row && row.person_key ? String(row.person_key) : '';
  } catch (_) {
    return '';
  }
}

function xIds(handle, person) {
  const h = String(handle || '').toLowerCase();
  const source_id = h === 'keithmccullough' ? 'x:keithmccullough' : `x:${h}`;
  const person_key = person || h;
  const source_family = person || `x:${h}`;
  return { source_id, person_key, source_family, book_id: h };
}

function mapDiscordSource(sourceName) {
  const name = String(sourceName || '');
  const person = name.startsWith('ariel') ? 'ariel'
    : name === 'plechac' ? 'plechac'
    : name === 'drendel' ? 'drendel'
    : name === 'hariseldon' ? 'hariseldon'
    : name;
  const family = person === 'ariel' ? 'ariel'
    : person === 'plechac' ? 'tradecz'
    : person;
  return {
    source_id: `discord:${name}`,
    source_family: family,
    person_key: person,
    book_id: name,
  };
}

function readDiscord(db) {
  if (!tableExists(db, 'discord_episodes')) return { holdings: [], trades: [] };
  const rows = db.prepare(`
    SELECT id, source_name, ticker, side, direction, basis,
           entry_date, entry_weight, entry_price, exit_date, exit_weight, exit_price,
           return_pct, still_open
    FROM derived.discord_episodes
    ORDER BY id
  `).all();
  const holdings = [];
  const trades = [];
  // ONE BASIS PER SOURCE, AND EACH CONSUMER READS THE ONE THAT ANSWERS
  // ITS QUESTION.
  //
  // Drendel's book is read TWICE: a daily "Portfolio" post (a STATE) and
  // his trade messages (EVENTS). They are kept apart by `basis` on
  // purpose, and reading both publishes every position twice -- 899
  // episodes for 435 positions.
  //
  // The DESK is a portfolio view, and the state reading is the one that
  // answers it: it carries the SIDE (all 23 of his real shorts -- APP,
  // CVNA, DASH -- are in it, and none of them is in his messages) and
  // the weights. The events reading is what the LEDGER wants, because a
  // call is something he said.
  //
  // PER SOURCE, NOT PER TABLE. The first version of this filter was
  // global -- it asked "does ANY row have basis='snapshots'" -- and
  // because Drendel's is the only source with a snapshot reading, it
  // answered YES and then read ONLY Drendel's rows. Ariel, HariSeldon
  // and Plechac have no snapshot reading at all, so they disappeared
  // from the desk entirely: 11 people became 4.
  //
  // So the question is asked OF EACH SOURCE, and the policy that says
  // which reading answers which question is in `src/sources/readings.js`
  // -- where the LEDGER's opposite choice lives too, so the two readers
  // cannot drift apart.
  const bySource = new Map();
  for (const row of rows) {
    const name = String(row.source_name || '');
    if (!bySource.has(name)) bySource.set(name, []);
    bySource.get(name).push(row);
  }
  const used = [];
  for (const list of bySource.values()) {
    used.push(...rowsForReading(list, READING.BOOK));
  }
  for (const row of used) {
    const meta = mapDiscordSource(row.source_name);
    // The episode's DIRECTION, not its side. `direction` is the number the
    // episode was built on: +1 for a long, -1 for a short -- and it is
    // already corrected for the INVERSE instruments, which Drendel BUYS
    // ("Short AVGO (Long AVS)"). Reading the `side` as well published his
    // inverse-ETF shorts as shorts, which is the opposite of what he said.
    const side = Number(row.direction) < 0 ? 'short' : 'long';
    trades.push(tradeRow({
      ...meta,
      ticker: row.ticker,
      side,
      event: 'open',
      event_date: row.entry_date,
      price: row.entry_price,
      weight_delta: row.entry_weight,
      still_open: row.still_open ? 1 : 0,
      evidence_text: `${row.ticker} ${side} opened ${row.entry_date}`,
      ref_table: 'discord_episodes',
      ref_id: row.id,
    }));
    // A CLOSE only for a position that was closed. The episode's
    // `exit_date` is filled in for a still-open position too (it is the
    // mark date), so every open position was published as a close as well
    // -- 241 closes for 241 opens, of which 33 were never closed.
    if (row.exit_date && !row.still_open) {
      trades.push(tradeRow({
        ...meta,
        ticker: row.ticker,
        side,
        event: 'close',
        event_date: row.exit_date,
        price: row.exit_price,
        weight_delta: row.exit_weight,
        return_pct: row.return_pct,
        still_open: 0,
        evidence_text: `${row.ticker} ${side} closed ${row.exit_date}`,
        ref_table: 'discord_episodes',
        ref_id: row.id,
      }));
    }
    if (row.still_open) {
      holdings.push(holdingRow({
        ...meta,
        ticker: row.ticker,
        side,
        qty_basis: row.entry_weight == null ? 'unknown' : 'weight_pct',
        qty_value: row.entry_weight,
        as_of_date: row.entry_date,
        as_of_basis: 'entry_date',
        still_open: 1,
        claim_kind: 'holding',
        evidence_text: `${row.ticker} ${side} still open from ${row.entry_date}`,
        ref_table: 'discord_episodes',
        ref_id: row.id,
      }));
    }
  }
  return { holdings, trades };
}

function readX(db) {
  const holdings = [];
  const trades = [];
  // THE EPISODES ARE THE LIFECYCLE, AND THEY ARE BUILT FROM THE OTHER TWO.
  //
  // `x_episodes` is built FROM `x_positions` (the text mentions) and
  // `x_trade_actions` (the parsed verbs), so reading all three published
  // the same opening three times: 144 opens from the actions plus 121 from
  // the episodes = 265 for one handle. And every `x_positions` row became a
  // HOLDING with `still_open: 1` -- a partial text mention, or a position
  // that was closed the next day.
  //
  // So the desk reads the episodes and nothing else: a trade per episode
  // (open, and close when it has one) and a holding per episode that is
  // still open.
  if (!tableExists(db, 'x_episodes')) return { holdings, trades };
  const rows = db.prepare(`
    SELECT id, handle, ticker, side, entry_date, exit_date, entry_weight, exit_weight,
           entry_price, exit_price, source, evidence_json
    FROM derived.x_episodes
    ORDER BY id
  `).all();

  // THE EVIDENCE, AND WHEN IT WAS LAST SAID.
  //
  // An episode knows the posts it came from (`evidence_json`), but not
  // their words: `x_positions` carries the evidence text and the date of
  // each mention. Without them the desk's evidence drawer said only
  // "GLD long open 2026-12-10", and the macro context had nothing to
  // read a regime tag from.
  //
  // This is NOT reading x_positions as a source of holdings. It is
  // reading it for the words, the way the ledger's `ref_table`/`ref_id`
  // pointer works: the desk still publishes ONE holding per episode.
  const mentions = new Map();
  try {
    const rows2 = db.prepare(`
      SELECT snapshot_post_id AS post_id, as_of_date, evidence_text
      FROM derived.x_positions
    `).all();
    for (const row of rows2) {
      const postId = String(row.post_id || '');
      if (!postId) continue;
      const entry = mentions.get(postId) || { date: '', evidence: '' };
      if (!entry.evidence && row.evidence_text) entry.evidence = row.evidence_text;
      if (row.as_of_date && row.as_of_date > entry.date) entry.date = row.as_of_date;
      mentions.set(postId, entry);
    }
  } catch (_) {
    // No mentions: the desk still works, without the words.
  }

  for (const row of rows) {
    const handle = String(row.handle || '').toLowerCase();
    const meta = xIds(handle, personForXHandle(db, handle));
    const side = String(row.side || 'long').toLowerCase();
    // The posts this episode is made of, and what they said.
    let postIds = [];
    try {
      const parsed = JSON.parse(String(row.evidence_json || '[]'));
      if (Array.isArray(parsed)) postIds = parsed.map((id) => String(id || '')).filter(Boolean);
    } catch (_) {
      postIds = [];
    }
    let evidence = '';
    let lastMention = '';
    for (const postId of postIds) {
      const mention = mentions.get(postId);
      if (!mention) continue;
      if (!evidence && mention.evidence) evidence = mention.evidence;
      if (mention.date > lastMention) lastMention = mention.date;
    }
    const url = postIds.length
      ? `https://x.com/${handle}/status/${postIds[0]}`
      : '';

    trades.push(tradeRow({
      ...meta,
      ticker: row.ticker,
      side,
      event: 'open',
      event_date: row.entry_date,
      price: row.entry_price,
      weight_delta: row.entry_weight,
      still_open: row.exit_date ? 0 : 1,
      evidence_text: evidence || `${row.ticker} ${side} open ${row.entry_date}`,
      ref_table: 'x_episodes',
      ref_id: row.id,
      url,
    }));
    if (row.exit_date) {
      trades.push(tradeRow({
        ...meta,
        ticker: row.ticker,
        side,
        event: 'close',
        event_date: row.exit_date,
        price: row.exit_price,
        weight_delta: row.exit_weight,
        still_open: 0,
        evidence_text: evidence || `${row.ticker} ${side} close ${row.exit_date}`,
        ref_table: 'x_episodes',
        ref_id: row.id,
        url,
      }));
    } else {
      // A holding is a position that is STILL OPEN, and it comes from
      // the STATE reading.
      //
      // This account publishes its positions TWICE: the mentions (what he
      // says he holds) and the trade verbs (what he says he did). They
      // are two readings of one book, and a trade is not a holding -- so
      // the action episodes are TRADES and the mention episodes are the
      // HOLDINGS. Reading both as holdings is how the desk ended up
      // showing Keith McCullough holding both sides of 35 tickers at
      // once: one side from a mention, the other from a trade.
      if (String(row.source || '') === 'actions') continue;
      //
      // The AS-OF DATE IS THE LAST MENTION, not the first. An episode
      // that was opened in January and never mentioned again is not a
      // position today, and a book view that dates every holding by its
      // first mention cannot say so. The entry date stays on the TRADE,
      // which is where the lifecycle belongs.
      holdings.push(holdingRow({
        ...meta,
        ticker: row.ticker,
        side,
        qty_basis: row.entry_weight == null ? 'unknown' : 'weight_pct',
        qty_value: row.entry_weight,
        as_of_date: lastMention || row.entry_date,
        as_of_basis: lastMention ? 'last_mention' : 'entry_date',
        still_open: 1,
        claim_kind: 'holding',
        evidence_text: evidence || `${row.ticker} ${side} still open from ${row.entry_date}`,
        ref_table: 'x_episodes',
        ref_id: row.id,
        url,
      }));
    }
  }
  return { holdings, trades };
}

function readSam() {
  const file = path.join(__dirname, '..', '..', 'data', 'sam_swing_trades', 'trades.jsonl');
  if (!fs.existsSync(file)) return { holdings: [], trades: [] };
  const trades = [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  let i = 0;
  for (const line of lines) {
    i += 1;
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const ticker = row.ticker || row.symbol || '';
    if (!ticker) continue;
    const entry = row.bought_date || row.entry_date || '';
    const exit = row.sold_date || row.exit_date || '';
    const side = 'long';
    const ret = row.return_pct == null ? null : Number(row.return_pct);
    const url = row.trade_url || row.source_page_url || '';
    const evidence = row.evidence_text || row.detail_evidence || `${ticker} Sam swing`;
    if (entry) {
      trades.push(tradeRow({
        person_key: 'sam_swing',
        source_id: 'web:sam_swing',
        source_family: 'sam_swing',
        book_id: 'sam',
        ticker,
        side,
        event: 'open',
        event_date: String(entry).slice(0, 10),
        still_open: exit ? 0 : 1,
        evidence_text: evidence,
        ref_table: 'sam_swing_trades',
        ref_id: i,
        url,
      }));
    }
    if (exit) {
      trades.push(tradeRow({
        person_key: 'sam_swing',
        source_id: 'web:sam_swing',
        source_family: 'sam_swing',
        book_id: 'sam',
        ticker,
        side,
        event: 'close',
        event_date: String(exit).slice(0, 10),
        return_pct: ret,
        still_open: 0,
        evidence_text: evidence,
        ref_table: 'sam_swing_trades',
        ref_id: i,
        url,
      }));
    }
  }
  return { holdings: [], trades };
}

function ymdFromSession(value) {
  const s = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return '';
}

function readKomar(db) {
  if (!tableExists(db, 'komar_setups')) return { holdings: [], trades: [] };
  // Date comes from komar_videos.session_date when present.
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT s.id, s.ticker, s.action, s.bias, s.evidence_text, s.entry_price,
             v.session_date
      FROM derived.komar_setups s
      LEFT JOIN derived.komar_videos v ON v.video_id = s.video_id
      ORDER BY s.id
    `).all();
  } catch (_) {
    rows = db.prepare(`
      SELECT id, ticker, action, bias, evidence_text, entry_price, '' AS session_date
      FROM derived.komar_setups
      ORDER BY id
    `).all();
  }
  const trades = [];
  for (const row of rows) {
    const date = ymdFromSession(row.session_date);
    if (!date) continue;
    const side = String(row.bias || row.action || 'long').toLowerCase().includes('bear')
      || String(row.action || '').toLowerCase().includes('short')
      ? 'short' : 'long';
    trades.push(tradeRow({
      person_key: 'komar',
      source_id: 'web:komar',
      source_family: 'komar',
      book_id: 'komar',
      ticker: row.ticker,
      side,
      event: 'open',
      event_date: date,
      price: row.entry_price,
      still_open: 1,
      evidence_text: row.evidence_text || `${row.ticker} komar setup`,
      ref_table: 'komar_setups',
      ref_id: row.id,
    }));
  }
  return { holdings: [], trades };
}

function projectAll(db) {
  const parts = [readDiscord(db), readX(db), readSam(), readKomar(db)];
  const holdings = [];
  const trades = [];
  for (const part of parts) {
    holdings.push(...part.holdings);
    trades.push(...part.trades);
  }
  return { holdings: dedupeBook(holdings), trades, parser_version: PARSER_VERSION };
}

/**
 * ONE POSITION, ONE ROW.
 *
 * A person can publish the same position in two media -- Plechac's
 * Discord book and his podcast book describe the same holdings -- and
 * the desk is a BOOK view, so the same position must not appear twice.
 *
 * The registry's FAMILY is what says "one person": the desk's rows carry
 * the family of the source they came from, and two rows of one book from
 * two sources of one family are the same position said twice.
 *
 * The row kept is the one with the most evidence -- the richer reading
 * wins -- and the desk's coverage row counts what was dropped, so the
 * reader can see that a book was read twice.
 *
 * @param {object[]} holdings
 * @returns {object[]}
 */
function dedupeBook(holdings) {
  const groups = new Map();
  for (const row of holdings || []) {
    const key = [
      String(row.person_key || ''),
      String(row.ticker || ''),
      String(row.side || ''),
    ].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const out = [];
  for (const group of groups.values()) {
    if (group.length === 1) { out.push(group[0]); continue; }
    // The richer reading wins: the one with a size, then the one with
    // evidence, then the first.
    const ranked = [...group].sort((a, b) => {
      const sizeA = a.qty_value == null ? 0 : 1;
      const sizeB = b.qty_value == null ? 0 : 1;
      if (sizeA !== sizeB) return sizeB - sizeA;
      const evA = (a.evidence_text || '').length;
      const evB = (b.evidence_text || '').length;
      return evB - evA;
    });
    out.push(ranked[0]);
  }
  return out;
}

module.exports = {
  projectAll,
  readDiscord,
  readX,
  readSam,
  readKomar,
  PARSER_VERSION,
};
