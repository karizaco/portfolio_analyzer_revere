'use strict';

// Fill the Seeking Alpha catalog's metadata columns from the raw payloads
// already on disk. Does not call Seeking Alpha.
//
//   node tools/backfillSeekingAlphaMeta.js
//   node tools/backfillSeekingAlphaMeta.js --dry-run

const fs = require('node:fs');
const path = require('node:path');
// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { articleItem, listItems } = require('../src/seekingalpha/client');
const { ensureSeekingAlphaSchema } = require('../src/seekingalpha/catalogSchema');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'seekingalpha', 'raw');
const dryRun = process.argv.includes('--dry-run');

function itemsFrom(payload) {
  if (!payload) return [];
  if (Array.isArray(payload.data)) return listItems(payload, '');
  const item = articleItem(payload, '');
  return item ? [item] : [];
}

function main() {
  const db = openSeekingAlphaDb();
  ensureSeekingAlphaSchema(db);
  const known = new Set(db.prepare('SELECT sa_id FROM seekingalpha_articles').all().map((row) => row.sa_id));
  const update = db.prepare(`
    UPDATE seekingalpha_articles SET
      author_slug = CASE WHEN @author_slug != '' THEN @author_slug ELSE author_slug END,
      last_modified = CASE WHEN @last_modified != '' THEN @last_modified ELSE last_modified END,
      is_exclusive = @is_exclusive,
      is_transcript = @is_transcript,
      is_mpw_locked = @is_mpw_locked,
      sentiment_type = CASE WHEN @sentiment_type != '' THEN @sentiment_type ELSE sentiment_type END,
      sentiment_at = CASE WHEN @sentiment_at != '' THEN @sentiment_at ELSE sentiment_at END,
      summary_bullets = CASE WHEN @summary_bullets != '' THEN @summary_bullets ELSE summary_bullets END,
      themes = CASE WHEN @themes != '' THEN @themes ELSE themes END,
      primary_company = CASE WHEN @primary_company != '' THEN @primary_company ELSE primary_company END,
      primary_exchange = CASE WHEN @primary_exchange != '' THEN @primary_exchange ELSE primary_exchange END
    WHERE sa_id = @sa_id
  `);
  const upsertTag = db.prepare(`
    INSERT INTO seekingalpha_article_tickers (sa_id, symbol, role, company, exchange, is_defunct)
    VALUES (@sa_id, @symbol, @role, @company, @exchange, @is_defunct)
    ON CONFLICT(sa_id, symbol, role) DO UPDATE SET
      company=excluded.company,
      exchange=excluded.exchange,
      is_defunct=excluded.is_defunct
  `);

  const files = fs.readdirSync(RAW_DIR).filter((name) => name.endsWith('.json'));
  const stats = { files: files.length, updated: 0, tags: 0, missing: 0, empty: 0 };
  const write = (item) => {
    update.run({
      sa_id: item.sa_id,
      author_slug: item.author_slug || '',
      last_modified: item.last_modified || '',
      is_exclusive: item.is_exclusive ? 1 : 0,
      is_transcript: item.is_transcript ? 1 : 0,
      is_mpw_locked: item.is_mpw_locked ? 1 : 0,
      sentiment_type: item.sentiment_type || '',
      sentiment_at: item.sentiment_at || '',
      summary_bullets: item.summary_bullets || '',
      themes: item.themes || '',
      primary_company: item.primary_company || '',
      primary_exchange: item.primary_exchange || '',
    });
    for (const tag of item.ticker_tags || []) {
      if (!tag.symbol) continue;
      upsertTag.run({
        sa_id: item.sa_id,
        symbol: tag.symbol,
        role: tag.role || '',
        company: tag.company || '',
        exchange: tag.exchange || '',
        is_defunct: tag.is_defunct ? 1 : 0,
      });
      stats.tags += 1;
    }
  };

  if (!dryRun) db.exec('BEGIN');
  for (const name of files) {
    let payload;
    try {
      payload = JSON.parse(fs.readFileSync(path.join(RAW_DIR, name), 'utf8'));
    } catch (_) {
      stats.empty += 1;
      continue;
    }
    const items = itemsFrom(payload).filter((item) => known.has(item.sa_id));
    if (!items.length) {
      stats.missing += 1;
      continue;
    }
    if (!dryRun) {
      for (const item of items) write(item);
    }
    stats.updated += items.length;
  }
  if (!dryRun) db.exec('COMMIT');

  const filled = dryRun ? null : db.prepare(`
    SELECT
      COUNT(*) AS rows,
      SUM(summary_bullets != '') AS bullets,
      SUM(themes != '') AS themes,
      SUM(primary_company != '') AS companies,
      SUM(author_slug != '') AS slugs
    FROM seekingalpha_articles
  `).get();
  const tagRows = dryRun ? null : db.prepare('SELECT COUNT(*) AS n FROM seekingalpha_article_tickers').get();
  db.close();
  console.log(JSON.stringify({ dryRun, ...stats, filled, tagRows }, null, 2));
}

main();
