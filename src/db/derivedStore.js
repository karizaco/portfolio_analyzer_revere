'use strict';

/**
 * The derived database, attached to the catalog.
 *
 * WHY TWO FILES
 *
 * `state.sqlite` is tracked, and GitHub refuses a push of a file over
 * 100 MB (it warns at 50). On 2026-11-06 the catalog hit 136 MB and the
 * push was refused; `transcript_segments` was split out then. The file
 * grew back to 59 MB, against a 60 MB budget in
 * `test/catalogSizeGuard.test.js`.
 *
 * The growth is the INTERPRETATIONS: signals, setups, readings, the
 * Asym tables, the O'Connell lots, the Discord position parse. They are
 * real data and they stay tracked -- they do not have to share a file
 * with the catalog. `derived.sqlite` holds them.
 *
 * SINCE 2026-12-12 THE FILE ITSELF IS NOT COMMITTED: its record is the text
 * in data/derived/ (one JSONL per table, plus _meta.json and _schema.json),
 * and the database is rebuilt from it (tools/derived_record.py; npm run
 * derived:export / derived:rebuild). A missing production file is rebuilt
 * before anything opens it: see ensureDerivedFromRecord().
 *
 * THE MECHANISM IS AN ATTACH, the same one `transcript_segments` uses.
 * An unqualified `trade_signals` resolves to the attached file once the
 * catalog no longer has that table, so the tools' SQL does not change.
 *
 * Unqualified DDL lands in MAIN. The derived schema is therefore executed
 * on a connection whose main IS the derived file, never on the catalog
 * connection. `tools/whiteboard_worker.py` executes `schema.sql` on every
 * open; a derived CREATE TABLE left in that file would recreate the table
 * in the catalog, which is the bug the segments split exists to prevent.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

const CATALOG_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const DERIVED_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'derived.sqlite');
const DERIVED_SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema_derived.sql');
// derived.sqlite is NOT tracked: data/derived/ is its record, and the file is
// rebuilt from it (tools/derived_record.py). See ensureDerivedFromRecord().
const DERIVED_RECORD_DIR = path.join(ROOT, 'data', 'derived');
const DERIVED_RECORD_TOOL = path.join(ROOT, 'tools', 'derived_record.py');

/** Tables that live in the derived file, not the catalog. */
const DERIVED_TABLES = [
  'trade_signals',
  'sevcik_setups',
  'fundedmind_setups',
  'sevcik_ta_features',
  'market_readings',
  'telegram_signals',
  'telegram_readings',
  'stocktwits_readings',
  'copytrading_claims',
  'source_calls',
  'consensus_signals',
  'asym_articles',
  'asym_media',
  'asym_frames',
  'asym_frame_ocr',
  'asym_sectors',
  'asym_monitor_sheets',
  'asym_monitor_days',
  'komar_documents',
  'komar_videos',
  'komar_market_cards',
  'komar_theme_leaders',
  'komar_deck_notes',
  'komar_trade_log',
  'komar_transcripts',
  'komar_summary_readings',
  'komar_setups',
  'komar_watchlist',
  'komar_panel_positions',
  'oconnell_setups',
  'oconnell_positions',
  'oconnell_snapshots',
  'oconnell_readings',
  'oconnell_ocr_cache',
  'discord_positions',
  'discord_trade_actions',
  'discord_episodes',
  'clement_posts',
  'clement_ideas',
  'clement_daily_plans',
  'clement_watchlist_stats',
  'clement_theme_stats',
  'clement_focus_episodes',
  'trader_exposures',
  'discord_attachment_hints',
  'regime_book_days',
  'martinlukkt_trade_actions',
  'x_image_readings',
  'x_positions',
  'x_signals',
  'x_trade_actions',
  'x_episodes',
  'x_setups',
  'x_outcomes',
  'desk_holdings',
  'desk_trades',
  'sam_swing_trades',
  'ivanhoff_sheet_runs',
  'ivanhoff_trade_legs',
  'pavelhala_research_runs',
  'pavelhala_articles',
  'pavelhala_article_readings',
  'kryptospace_episodes',
  'kryptospace_speakers',
  'kryptospace_turns',
  'kryptospace_claims',
  'podcast_claims',
  // Created by their own source schema modules, so they are in neither
  // `data/db/schema_derived.sql` nor this list -- until now. They live in
  // derived.sqlite (154 and 47 rows) and had no shadow, but a table that
  // is not on the list is a table a future CREATE can shadow in `main`.
  'rdt_live_trades',
  'sleepers_readings',
  'lanceb_documents',
  'lanceb_videos',
  'lanceb_report_cards',
  'lanceb_card_sections',
  'lanceb_card_segments',
  'lanceb_card_trades',
  'lanceb_doc_items',
  'lanceb_card_mentions',
  'lanceb_frame_dates',
  'lanceb_video_dates',
];

function pythonLauncher() {
  if (process.env.PYTHON) return { command: process.env.PYTHON, prefix: [] };
  if (process.platform === 'win32') return { command: 'py', prefix: ['-3'] };
  return { command: 'python3', prefix: [] };
}

let cachedSchemaTables = null;

/**
 * The derived tables: the SCHEMA and the hand-kept list, UNIONED.
 *
 * Keeping two lists is how a table gets added to one and not the other,
 * and the failure is silent: a table in the schema and not in the list
 * lands in `main` and SILENTLY SHADOWS the real rows (an unqualified
 * CREATE TABLE on the catalog connection leaves an empty MAIN shadow that
 * wins). Measured on the shipped catalog: `monoszon_readings` and
 * `martinklass_readings` were in BOTH files -- the catalog and the
 * derived one -- because the hand list did not have them.
 *
 * The union covers the case that matters most: a table added to the
 * SCHEMA is derived without anyone remembering the list. The other
 * direction (a table created by a per-source schema module, such as
 * `discord_attachment_hints`) still has to be in the list, and that is
 * what the test asserts -- the two lists cannot drift apart without the
 * test saying so.
 *
 * @returns {Set<string>}
 */
function derivedTablesFromSchema() {
  if (cachedSchemaTables) return cachedSchemaTables;
  const names = new Set(DERIVED_TABLES);
  try {
    const sql = fs.readFileSync(DERIVED_SCHEMA_PATH, 'utf8');
    const create = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)/g;
    let match;
    while ((match = create.exec(sql)) !== null) names.add(match[1]);
  } catch (_) {
    // The hand list alone, which is what it was before.
  }
  cachedSchemaTables = names;
  return names;
}

/**
 * Run tools/derived_record.py. Its stdout goes to OUR stderr, so a tool that
 * prints JSON on stdout is not corrupted by a rebuild that happened under it.
 *
 * @param {string[]} args
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function runDerivedRecord(args) {
  // eslint-disable-next-line global-require
  const { spawnSync } = require('node:child_process');
  const { command, prefix } = pythonLauncher();
  const result = spawnSync(command, [...prefix, DERIVED_RECORD_TOOL, ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.stdout) process.stderr.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}

/**
 * The PRODUCTION derived.sqlite is a build of data/derived/. When it is
 * missing (a fresh clone, or the other computer right after the pull that
 * untracked it), rebuild it from the record BEFORE anything opens it: an
 * empty file created by a writer is exactly the database that must never be
 * mistaken for the real one. A scratch path (a test, a copy) is never
 * touched.
 *
 * @param {string} [derivedPath]
 * @returns {boolean} true when it rebuilt
 */
function ensureDerivedFromRecord(derivedPath = DERIVED_DB_PATH) {
  if (!samePath(derivedPath, DERIVED_DB_PATH)) return false;
  if (fs.existsSync(derivedPath)) return false;
  if (!fs.existsSync(path.join(DERIVED_RECORD_DIR, '_meta.json'))) return false;
  process.stderr.write('[derived] derived.sqlite is missing; rebuilding it from data/derived/\n');
  const result = runDerivedRecord(['rebuild']);
  if (result.error || result.status !== 0) {
    throw new Error(`could not rebuild derived.sqlite from data/derived/ `
      + `(${result.error ? result.error.message : `exit ${result.status}`}); run: npm run derived:rebuild`);
  }
  return true;
}

/**
 * Create the derived tables in the derived FILE.
 *
 * @param {string} [derivedPath]
 */
function ensureDerivedSchema(derivedPath = DERIVED_DB_PATH) {
  // eslint-disable-next-line global-require
  const { DatabaseSync } = require('node:sqlite');
  ensureDerivedFromRecord(derivedPath);
  fs.mkdirSync(path.dirname(derivedPath), { recursive: true });
  const db = new DatabaseSync(derivedPath);
  try {
    db.exec('PRAGMA busy_timeout = 60000');
    db.exec(fs.readFileSync(DERIVED_SCHEMA_PATH, 'utf8'));
  } finally {
    db.close();
  }
}

function samePath(left, right) {
  const a = path.resolve(String(left));
  const b = path.resolve(String(right));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Which derived file this connection should see.
 *
 * The production catalog attaches the production derived file. A scratch
 * catalog â€” a test, a one-off copy â€” attaches a sibling next to itself.
 * Attaching the production file from a temp catalog is how a test would
 * write into the committed interpretations.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} [explicit]
 * @returns {string}
 */
function derivedPathFor(db, explicit) {
  if (explicit) return explicit;
  const main = db.prepare('PRAGMA database_list').all()
    .find((row) => String(row.name) === 'main');
  const file = main && main.file ? path.resolve(String(main.file)) : '';
  if (!file) {
    throw new Error('attachDerived needs a file-backed catalog, or an explicit derivedPath');
  }
  if (!samePath(file, CATALOG_DB_PATH)) {
    return path.join(path.dirname(file), 'derived.sqlite');
  }
  return DERIVED_DB_PATH;
}

/**
 * Where an existing table lives: 'main', 'derived', or '' if neither.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} name
 * @returns {'main'|'derived'|''}
 */
function tableHome(db, name) {
  const attached = db.prepare('PRAGMA database_list').all()
    .some((row) => String(row.name) === 'derived');
  // Prefer the derived file for tables that belong there. An unqualified
  // CREATE TABLE on the catalog connection can leave an empty MAIN shadow
  // that would otherwise win and hide the real rows.
  if (attached && derivedTablesFromSchema().has(String(name || ''))) {
    if (db.prepare("SELECT 1 FROM derived.sqlite_master WHERE type='table' AND name=?").get(name)) {
      return 'derived';
    }
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) {
    return 'main';
  }
  if (!attached) return '';
  if (db.prepare("SELECT 1 FROM derived.sqlite_master WHERE type='table' AND name=?").get(name)) {
    return 'derived';
  }
  return '';
}

/**
 * Create a derived table without shadowing it in the catalog.
 *
 * Unqualified CREATE always lands in main, even when the same name already
 * exists in the attached file. That shadow is a second, empty table, and
 * every later unqualified read hits the empty one. So when `derived` is
 * attached the DDL is qualified; a scratch connection with no attach
 * (a memory test) still creates the table in main.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} name
 * @param {string} ddl
 * @returns {'main'|'derived'}
 */
function ensureDerivedTable(db, name, ddl) {
  const home = tableHome(db, name);
  if (home) return home;
  const attached = db.prepare('PRAGMA database_list').all()
    .some((row) => String(row.name) === 'derived');
  if (!attached) {
    db.exec(ddl);
    return 'main';
  }
  const qualified = ddl
    .replace(/CREATE TABLE IF NOT EXISTS (?!derived\.)/gi, 'CREATE TABLE IF NOT EXISTS derived.')
    .replace(/CREATE UNIQUE INDEX IF NOT EXISTS (?!derived\.)/gi, 'CREATE UNIQUE INDEX IF NOT EXISTS derived.')
    .replace(/CREATE INDEX IF NOT EXISTS (?!derived\.)/gi, 'CREATE INDEX IF NOT EXISTS derived.');
  db.exec(qualified);
  return 'derived';
}

/**
 * Attach the derived database. Idempotent.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{derivedPath?: string, createSchema?: boolean}} [options]
 * @returns {import('node:sqlite').DatabaseSync}
 */
function attachDerived(db, options = {}) {
  const attached = db.prepare('PRAGMA database_list').all()
    .some((row) => String(row.name) === 'derived');
  if (attached) return db;
  const derivedPath = derivedPathFor(db, options.derivedPath);
  ensureDerivedFromRecord(derivedPath);
  if (options.createSchema !== false) {
    ensureDerivedSchema(derivedPath);
  } else if (!fs.existsSync(derivedPath)) {
    throw new Error(`derived database is missing: ${derivedPath}`);
  }
  db.prepare('ATTACH DATABASE ? AS derived').run(derivedPath);
  return db;
}

/**
 * Is this table one of the derived ones?
 *
 * @param {string} name
 * @returns {boolean}
 */
function isDerivedTable(name) {
  return derivedTablesFromSchema().has(name);
}

module.exports = {
  CATALOG_DB_PATH,
  DERIVED_DB_PATH,
  DERIVED_RECORD_DIR,
  DERIVED_SCHEMA_PATH,
  DERIVED_TABLES,
  attachDerived,
  derivedPathFor,
  ensureDerivedFromRecord,
  ensureDerivedSchema,
  ensureDerivedTable,
  isDerivedTable,
  tableHome,
};




