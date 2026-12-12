'use strict';

/**
 * Move the Seeking Alpha index out of a catalog (state.sqlite) into its own
 * database (data/seekingalpha/catalog.sqlite). See src/seekingalpha/catalogDb.js
 * for why.
 *
 * It is a MERGE, not a copy, because it runs on two computers with different
 * data: here the target starts empty; on the restore computer the target
 * arrives by git pull while its own catalog holds the crawl's newer rows. So
 * for an article both sides have:
 *
 *   - the metadata comes from the row fetched LATER (fetched_at), and an
 *     enrichment field the winner left empty is filled from the other row;
 *   - body_chars, summary_text and raw_path come from the row with the LONGER
 *     body (the text itself is the article file, which git merges as text);
 *   - the ticker tags are unioned; the later row's tags win on a conflict.
 *
 * Bodies are never written into the index: body_html and body_text stay ''.
 */

const ENRICHMENT = [
  'author_slug', 'last_modified', 'sentiment_type', 'sentiment_at',
  'summary_bullets', 'themes', 'primary_company', 'primary_exchange',
];
const BODY = ['body_chars', 'summary_text', 'raw_path'];
const NEVER = new Set(['id', 'body_html', 'body_text']);

function columns(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

function hasTable(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(table));
}

function laterOf(a, b) {
  return String(a.fetched_at || '') > String(b.fetched_at || '') ? 'a' : 'b';
}

/**
 * The merged row for an article both sides have.
 *
 * @param {object} target the row already in the target
 * @param {object} incoming the row from the source catalog
 * @param {string[]} cols the columns to write
 */
function mergeRow(target, incoming, cols) {
  // A tie keeps the target, so a second run changes nothing.
  const winner = laterOf(incoming, target) === 'a' ? incoming : target;
  const other = winner === incoming ? target : incoming;
  const longer = Number(incoming.body_chars || 0) > Number(target.body_chars || 0) ? incoming : target;
  const out = {};
  for (const col of cols) {
    if (NEVER.has(col)) continue;
    if (BODY.includes(col)) out[col] = longer[col];
    else if (ENRICHMENT.includes(col)) out[col] = winner[col] !== '' && winner[col] != null ? winner[col] : other[col];
    else out[col] = winner[col];
  }
  return { row: out, incomingWins: winner === incoming };
}

/**
 * @param {import('node:sqlite').DatabaseSync} fromDb the catalog that still holds the tables
 * @param {import('node:sqlite').DatabaseSync} toDb the Seeking Alpha database
 * @param {{dryRun?: boolean}} [options]
 */
function importSeekingAlpha(fromDb, toDb, { dryRun = false } = {}) {
  const report = {
    from_rows: 0, to_before: 0, inserted: 0, updated: 0, unchanged: 0,
    tags_from: 0, tags_written: 0, missing_after: [], dry_run: dryRun,
  };
  if (!hasTable(fromDb, 'seekingalpha_articles')) return { ...report, from_has_tables: false };
  report.from_has_tables = true;

  const toCols = new Set(columns(toDb, 'seekingalpha_articles'));
  const cols = columns(fromDb, 'seekingalpha_articles').filter((c) => toCols.has(c) && !NEVER.has(c));
  const fromRows = fromDb.prepare('SELECT * FROM seekingalpha_articles').all();
  const existing = new Map(toDb.prepare('SELECT * FROM seekingalpha_articles').all().map((r) => [r.sa_id, r]));
  report.from_rows = fromRows.length;
  report.to_before = existing.size;

  const insert = toDb.prepare(
    `INSERT INTO seekingalpha_articles (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`,
  );
  const setCols = cols.filter((c) => c !== 'sa_id');
  const update = toDb.prepare(
    `UPDATE seekingalpha_articles SET ${setCols.map((c) => `${c} = @${c}`).join(', ')} WHERE sa_id = @sa_id`,
  );
  const tagWinner = new Map();

  if (!dryRun) toDb.exec('BEGIN');
  try {
    for (const incoming of fromRows) {
      const target = existing.get(incoming.sa_id);
      if (!target) {
        const row = Object.fromEntries(cols.map((c) => [c, incoming[c]]));
        if (!dryRun) insert.run(row);
        report.inserted += 1;
        tagWinner.set(incoming.sa_id, true);
        continue;
      }
      const { row, incomingWins } = mergeRow(target, incoming, cols);
      tagWinner.set(incoming.sa_id, incomingWins);
      const changed = setCols.some((c) => String(row[c] ?? '') !== String(target[c] ?? ''));
      if (changed) {
        if (!dryRun) update.run({ ...Object.fromEntries(setCols.map((c) => [c, row[c]])), sa_id: incoming.sa_id });
        report.updated += 1;
      } else {
        report.unchanged += 1;
      }
    }

    if (hasTable(fromDb, 'seekingalpha_article_tickers')) {
      const tags = fromDb.prepare('SELECT * FROM seekingalpha_article_tickers').all();
      report.tags_from = tags.length;
      const upsert = toDb.prepare(`
        INSERT INTO seekingalpha_article_tickers (sa_id, symbol, role, company, exchange, is_defunct)
        VALUES (@sa_id, @symbol, @role, @company, @exchange, @is_defunct)
        ON CONFLICT(sa_id, symbol, role) DO UPDATE SET
          company = excluded.company, exchange = excluded.exchange, is_defunct = excluded.is_defunct`);
      const ignore = toDb.prepare(`
        INSERT OR IGNORE INTO seekingalpha_article_tickers (sa_id, symbol, role, company, exchange, is_defunct)
        VALUES (@sa_id, @symbol, @role, @company, @exchange, @is_defunct)`);
      for (const tag of tags) {
        const params = {
          sa_id: tag.sa_id, symbol: tag.symbol, role: tag.role || '',
          company: tag.company || '', exchange: tag.exchange || '', is_defunct: tag.is_defunct ? 1 : 0,
        };
        if (!dryRun) {
          const result = (tagWinner.get(tag.sa_id) ? upsert : ignore).run(params);
          report.tags_written += Number(result.changes || 0);
        }
      }
    }
    if (!dryRun) toDb.exec('COMMIT');
  } catch (error) {
    if (!dryRun) toDb.exec('ROLLBACK');
    throw error;
  }

  if (!dryRun) {
    const have = new Set(toDb.prepare('SELECT sa_id FROM seekingalpha_articles').all().map((r) => r.sa_id));
    report.missing_after = fromRows.map((r) => r.sa_id).filter((id) => !have.has(id));
    report.to_after = have.size;
  }
  return report;
}

module.exports = {
  importSeekingAlpha,
  mergeRow,
};
