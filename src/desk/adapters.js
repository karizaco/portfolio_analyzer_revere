'use strict';

/**
 * Desk adapters: source tables -> holdings + trades.
 * A call without a holding/trade basis does not become a holding.
 */

const fs = require('node:fs');
const path = require('node:path');
const { holdingRow, tradeRow, PARSER_VERSION } = require('./rows');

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
  const snapshots = rows.filter((row) => String(row.basis || '') === 'snapshots');
  const used = snapshots.length ? snapshots : rows;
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
  if (tableExists(db, 'x_positions')) {
    const rows = db.prepare(`
      SELECT id, handle, snapshot_post_id, as_of_date, as_of_basis,
             side, ticker, weight_pct, row_verified, snapshot_complete, evidence_text
      FROM derived.x_positions
      ORDER BY id
    `).all();
    for (const row of rows) {
      const handle = String(row.handle || '').toLowerCase();
      const meta = xIds(handle, personForXHandle(db, handle));
      holdings.push(holdingRow({
        ...meta,
        ticker: row.ticker,
        side: String(row.side || 'long').toLowerCase(),
        qty_basis: row.weight_pct == null ? 'unknown' : 'weight_pct',
        qty_value: row.weight_pct,
        as_of_date: row.as_of_date,
        as_of_basis: row.as_of_basis || 'post_time',
        still_open: 1,
        row_verified: row.row_verified,
        snapshot_complete: row.snapshot_complete,
        claim_kind: 'holding',
        evidence_text: row.evidence_text,
        ref_table: 'x_positions',
        ref_id: row.id,
        url: row.snapshot_post_id ? `https://x.com/${handle}/status/${row.snapshot_post_id}` : '',
      }));
    }
  }
  if (tableExists(db, 'x_episodes')) {
    const rows = db.prepare(`
      SELECT id, handle, ticker, side, entry_date, exit_date, entry_weight, exit_weight,
             entry_price, exit_price
      FROM derived.x_episodes
      ORDER BY id
    `).all();
    for (const row of rows) {
      const handle = String(row.handle || '').toLowerCase();
      const meta = xIds(handle, personForXHandle(db, handle));
      const side = String(row.side || 'long').toLowerCase();
      trades.push(tradeRow({
        ...meta,
        ticker: row.ticker,
        side,
        event: 'open',
        event_date: row.entry_date,
        price: row.entry_price,
        weight_delta: row.entry_weight,
        still_open: row.exit_date ? 0 : 1,
        evidence_text: `${row.ticker} ${side} open ${row.entry_date}`,
        ref_table: 'x_episodes',
        ref_id: row.id,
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
          evidence_text: `${row.ticker} ${side} close ${row.exit_date}`,
          ref_table: 'x_episodes',
          ref_id: row.id,
        }));
      }
    }
  }
  if (tableExists(db, 'x_trade_actions')) {
    const rows = db.prepare(`
      SELECT id, handle, post_id, as_of_date, ticker, side, action, price, size_pct, evidence_text
      FROM derived.x_trade_actions
      ORDER BY id
    `).all();
    for (const row of rows) {
      const handle = String(row.handle || '').toLowerCase();
      const meta = xIds(handle, personForXHandle(db, handle));
      const action = String(row.action || '').toLowerCase();
      let event = 'open';
      if (action.includes('trim')) event = 'trim';
      else if (action.includes('close') || action.includes('sell') || action.includes('cover') || action.includes('exit')) event = 'close';
      else if (action.includes('add')) event = 'add';
      trades.push(tradeRow({
        ...meta,
        ticker: row.ticker,
        side: String(row.side || 'long').toLowerCase(),
        event,
        event_date: row.as_of_date,
        price: row.price,
        weight_delta: row.size_pct,
        still_open: event === 'open' || event === 'add' ? 1 : 0,
        evidence_text: row.evidence_text,
        ref_table: 'x_trade_actions',
        ref_id: row.id,
        url: row.post_id ? `https://x.com/${handle}/status/${row.post_id}` : '',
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
  return { holdings, trades, parser_version: PARSER_VERSION };
}

module.exports = {
  projectAll,
  readDiscord,
  readX,
  readSam,
  readKomar,
  PARSER_VERSION,
};
