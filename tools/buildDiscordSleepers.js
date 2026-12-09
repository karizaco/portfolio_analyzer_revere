'use strict';

/**
 * Rebuild Sleepers' published numbers from the free channels.
 *
 * A post that is a video, a screenshot, or chat is counted and not
 * stored. The stored rows are results: a week, a day, or a morning
 * memo. None of them is a prediction.
 *
 *   node tools/buildDiscordSleepers.js
 *   node tools/buildDiscordSleepers.js --json
 *   node tools/buildDiscordSleepers.js --dry-run
 */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { ensureDerivedSchema, DERIVED_DB_PATH } = require('../src/db/derivedStore');
const { parsePost } = require('../src/discord/sleepers/parser');
const { DDL } = require('../src/discord/sleepers/schema');
const { PARSER_VERSION, SOURCE_NAME, SOURCES } = require('../src/discord/sleepers/sources');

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

  const readings = [];
  const perSource = {};

  for (const [name, config] of Object.entries(SOURCES)) {
    if (config.kind === 'announce') {
      perSource[name] = { skipped: 'announcements are not readings' };
      continue;
    }
    const source = derived.prepare('SELECT id FROM catalog.discord_sources WHERE name = ?').get(name);
    if (!source) throw new Error(`source ${name} is not registered in discord_sources`);
    const messages = derived.prepare(
      'SELECT id, discord_message_id, content, posted_at FROM catalog.discord_messages WHERE source_id = ? ORDER BY posted_at',
    ).all(source.id);
    let parsed = 0;
    let empty = 0;
    for (const message of messages) {
      if (!String(message.content || '').trim()) {
        empty += 1;
        continue;
      }
      const reading = parsePost(message.content, {
        channel: name,
        message_id: message.id,
        discord_message_id: message.discord_message_id || '',
        posted_at: message.posted_at || '',
      });
      if (!reading) continue;
      readings.push(reading);
      parsed += 1;
    }
    perSource[name] = { messages: messages.length, empty, parsed };
  }

  const summary = {
    parser_version: PARSER_VERSION,
    source: SOURCE_NAME,
    sources: perSource,
    readings: readings.length,
    by_kind: {},
  };
  for (const reading of readings) {
    summary.by_kind[reading.kind] = (summary.by_kind[reading.kind] || 0) + 1;
  }

  if (!dryRun) {
    const insert = derived.prepare(`
      INSERT INTO sleepers_readings (
        parser_version, source_name, message_id, discord_message_id, posted_at,
        channel, kind, as_of_date, period_start, period_end,
        master_period_pct, master_ytd_pct, komplex_period_pct, komplex_ytd_pct,
        spy_period_pct, spy_ytd_pct, nasdaq_period_pct, claim_kind, evidence_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id, kind, parser_version) DO UPDATE SET
        as_of_date = excluded.as_of_date,
        period_start = excluded.period_start,
        period_end = excluded.period_end,
        master_period_pct = excluded.master_period_pct,
        master_ytd_pct = excluded.master_ytd_pct,
        komplex_period_pct = excluded.komplex_period_pct,
        komplex_ytd_pct = excluded.komplex_ytd_pct,
        spy_period_pct = excluded.spy_period_pct,
        spy_ytd_pct = excluded.spy_ytd_pct,
        nasdaq_period_pct = excluded.nasdaq_period_pct,
        evidence_text = excluded.evidence_text
    `);
    derived.exec('BEGIN');
    try {
      for (const row of readings) {
        insert.run(
          row.parser_version, row.source_name, row.message_id, row.discord_message_id,
          row.posted_at, row.channel, row.kind, row.as_of_date, row.period_start,
          row.period_end, row.master_period_pct, row.master_ytd_pct,
          row.komplex_period_pct, row.komplex_ytd_pct, row.spy_period_pct,
          row.spy_ytd_pct, row.nasdaq_period_pct, row.claim_kind, row.evidence_text,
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
    console.log(`sleepers ${PARSER_VERSION}: ${readings.length} readings`);
    for (const [name, counts] of Object.entries(perSource)) {
      console.log(`  ${name}: ${JSON.stringify(counts)}`);
    }
    console.log(`  by kind: ${JSON.stringify(summary.by_kind)}`);
    if (dryRun) console.log('  dry-run, nothing written');
  }
  derived.close();
}

main();
