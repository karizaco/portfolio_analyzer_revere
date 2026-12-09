'use strict';

/**
 * Rebuild the live-trades tape.
 *
 * This does not touch HariSeldon's journal. A fill with no ticker in the
 * same line is dropped, because the previous line may belong to someone
 * else. An option is stored and marked, so it is not later priced as a
 * stock.
 *
 *   node tools/buildDiscordLiveTrades.js
 *   node tools/buildDiscordLiveTrades.js --json
 *   node tools/buildDiscordLiveTrades.js --dry-run
 */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { ensureDerivedSchema, DERIVED_DB_PATH } = require('../src/db/derivedStore');
const { parseLine } = require('../src/discord/realdaytrading/liveTrades');
const { DDL } = require('../src/discord/realdaytrading/schema');
const { PARSER_VERSION, SOURCE_NAME } = require('../src/discord/realdaytrading/sources');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const json = process.argv.includes('--json');
const dryRun = process.argv.includes('--dry-run');

function sqlPath(value) {
  return String(value).replace(/\\/g, '/').replace(/'/g, "''");
}

function main() {
  ensureDerivedSchema();
  const derived = new DatabaseSync(DERIVED_DB_PATH);
  derived.exec('PRAGMA busy_timeout = 60000');
  derived.exec(DDL);
  derived.exec(`ATTACH DATABASE '${sqlPath(DB_PATH)}' AS catalog`);

  const source = derived.prepare('SELECT id FROM catalog.discord_sources WHERE name = ?').get(SOURCE_NAME);
  if (!source) throw new Error(`source ${SOURCE_NAME} is not registered in discord_sources`);
  const messages = derived.prepare(
    `SELECT id, discord_message_id, author_id, author_name, content, posted_at
     FROM catalog.discord_messages WHERE source_id = ? ORDER BY posted_at`,
  ).all(source.id);

  const rows = [];
  let empty = 0;
  for (const message of messages) {
    if (!String(message.content || '').trim()) {
      empty += 1;
      continue;
    }
    const row = parseLine(message.content, {
      message_id: message.id,
      discord_message_id: message.discord_message_id || '',
      posted_at: message.posted_at || '',
      author_id: message.author_id || '',
      author_name: message.author_name || '',
    });
    if (row) rows.push(row);
  }

  const summary = {
    parser_version: PARSER_VERSION,
    source: SOURCE_NAME,
    messages: messages.length,
    empty,
    fills: rows.length,
    equity: rows.filter((row) => row.kind === 'equity').length,
    option: rows.filter((row) => row.kind === 'option').length,
    with_price: rows.filter((row) => row.price != null).length,
    authors: new Set(rows.map((row) => row.author_id).filter(Boolean)).size,
  };

  if (!dryRun) {
    const insert = derived.prepare(`
      INSERT INTO rdt_live_trades (
        parser_version, source_name, message_id, discord_message_id, posted_at,
        author_id, author_name, action, side, ticker, price, kind, note, evidence_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id, ticker, action, parser_version) DO UPDATE SET
        posted_at = excluded.posted_at,
        author_id = excluded.author_id,
        author_name = excluded.author_name,
        side = excluded.side,
        price = excluded.price,
        kind = excluded.kind,
        note = excluded.note,
        evidence_text = excluded.evidence_text
    `);
    derived.exec('BEGIN');
    try {
      for (const row of rows) {
        insert.run(
          row.parser_version, row.source_name, row.message_id, row.discord_message_id,
          row.posted_at, row.author_id, row.author_name, row.action, row.side,
          row.ticker, row.price, row.kind, row.note, row.evidence_text,
        );
      }
      derived.exec('COMMIT');
    } catch (error) {
      derived.exec('ROLLBACK');
      throw error;
    }
  }

  if (json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`rdt-live ${PARSER_VERSION}: ${summary.fills} fills from ${summary.messages} messages`);
    console.log(`  equity ${summary.equity}, option ${summary.option}, with a price ${summary.with_price}, authors ${summary.authors}`);
    if (dryRun) console.log('  dry-run, nothing written');
  }
  derived.close();
}

main();
