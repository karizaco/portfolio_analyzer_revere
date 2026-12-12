#!/usr/bin/env node
'use strict';

/**
 * Merge two copies of the tracked catalog (data/video_pipeline/state.sqlite)
 * that were written on two different computers.
 *
 * WHY THIS EXISTS. The catalog is ONE binary file and two computers write it:
 * the restore computer crawls Seeking Alpha, the other one crawls X and the
 * podcasts. Git cannot merge a SQLite file, so every merge commit keeps one
 * parent's catalog WHOLE and silently drops the other's rows. On 2026-12-09
 * three merges in a row (3ef3ec5, b16fdd6, 094a6d9) did exactly that.
 *
 * THE OWNERSHIP RULE:
 *   - SINCE 2026-12-12 THE SEEKING ALPHA INDEX IS NOT IN THE CATALOG: it is
 *     data/seekingalpha/catalog.sqlite (src/seekingalpha/catalogDb.js), which
 *     only the Seeking Alpha crawl writes. When the base has no
 *     `seekingalpha_*` tables, an old-style other catalog's Seeking Alpha rows
 *     are REPORTED (exit 3), not copied back into the catalog: run
 *     tools/migrateSeekingAlphaCatalog.js --from <other> to merge them into
 *     the index. The union below still applies when both inputs carry the
 *     tables (two old-style catalogs, or two copies of the Seeking Alpha
 *     database itself).
 *   - `seekingalpha_*` tables belong to the OTHER catalog (the crawl). The
 *     result is the UNION of both copies by sa_id: the metadata comes from
 *     the other copy when it has the row, and the body is the LONGER of the
 *     two (the project's keep-longer rule: a teaser must never replace a full
 *     article). The text itself never stays in the catalog: a body that only
 *     the base holds inline is written to data/seekingalpha/articles/<id>.json
 *     (the src/seekingalpha/articleStore.js format) and the catalog keeps the
 *     index.
 *   - EVERY OTHER table belongs to the BASE catalog (this computer). Rows the
 *     other copy has and the base does not are REPORTED, never merged
 *     silently, and they make the tool exit 3 unless --allow-unmerged is
 *     given: an autoincrement id from two machines cannot be merged blindly.
 *   - A derived table (src/db/derivedStore.js DERIVED_TABLES) found in the
 *     catalog is a "MAIN shadow" that hides the real rows. With --derived its
 *     rows that derived.sqlite lacks are copied there, and the shadow is
 *     dropped. An empty shadow is simply dropped.
 *
 * NOTHING IS WRITTEN IN PLACE. The inputs are only read; --out and
 * --derived-out are new files (they must not exist). Article JSON files are
 * written only with --write-articles.
 *
 *   node tools/mergeCatalogs.js --base <this computer's state.sqlite> \
 *     --other <the crawl computer's state.sqlite> --out <merged.sqlite> \
 *     [--derived <derived.sqlite> --derived-out <merged-derived.sqlite>] \
 *     [--articles-dir data/seekingalpha/articles] [--write-articles] \
 *     [--allow-unmerged] [--json]
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { DERIVED_TABLES } = require('../src/db/derivedStore');

const REPO = path.resolve(__dirname, '..');
const SA_ARTICLES = 'seekingalpha_articles';
const BODY_COLUMNS = new Set(['id', 'body_html', 'body_text', 'body_chars', 'summary_text', 'raw_path']);

function parseArgs(argv) {
  const out = { writeArticles: false, allowUnmerged: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      i += 1;
      return argv[i];
    };
    if (a === '--base') out.base = next();
    else if (a === '--other') out.other = next();
    else if (a === '--out') out.out = next();
    else if (a === '--derived') out.derived = next();
    else if (a === '--derived-out') out.derivedOut = next();
    else if (a === '--articles-dir') out.articlesDir = next();
    else if (a === '--write-articles') out.writeArticles = true;
    else if (a === '--allow-unmerged') out.allowUnmerged = true;
    else if (a === '--json') out.json = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  for (const k of ['base', 'other', 'out']) if (!out[k]) throw new Error(`--${k} is required`);
  if (Boolean(out.derived) !== Boolean(out.derivedOut)) throw new Error('--derived and --derived-out go together');
  out.articlesDir = path.resolve(out.articlesDir || path.join(REPO, 'data', 'seekingalpha', 'articles'));
  return out;
}

const q = (name) => `"${String(name).replace(/"/g, '""')}"`;
const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

function tableNames(db, schema) {
  return db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
    .all().map((r) => r.name);
}

function columnInfo(db, schema, table) {
  return db.prepare(`PRAGMA ${schema}.table_info(${q(table)})`).all();
}

/** Columns that identify a row's CONTENT: everything but a lone INTEGER primary key. */
function contentColumns(db, schema, table) {
  const info = columnInfo(db, schema, table);
  const pk = info.filter((c) => c.pk > 0);
  const surrogate = pk.length === 1 && /^INTEGER$/i.test(pk[0].type) ? pk[0].name : null;
  return info.map((c) => c.name).filter((n) => n !== surrogate);
}

function rowsMissingFrom(db, fromSchema, inSchema, table) {
  const inCols = new Set(columnInfo(db, inSchema, table).map((c) => c.name));
  const cols = contentColumns(db, fromSchema, table).filter((c) => inCols.has(c));
  const sel = cols.map(q).join(', ');
  const n = db.prepare(
    `SELECT COUNT(*) AS n FROM (SELECT ${sel} FROM ${fromSchema}.${q(table)} EXCEPT SELECT ${sel} FROM ${inSchema}.${q(table)})`,
  ).get().n;
  return { n, cols };
}

function columnDecl(c) {
  let decl = c.type || '';
  if (c.notnull) decl += ' NOT NULL';
  if (c.dflt_value != null) decl += ` DEFAULT ${c.dflt_value}`;
  return decl.trim();
}

function articleRel(saId) {
  return `data/seekingalpha/articles/${String(saId)}.json`;
}

/** The same shape src/seekingalpha/articleStore.js writeArticle() writes. */
function articleJson(saId, html, text) {
  return JSON.stringify({
    sa_id: String(saId),
    body_html: String(html || ''),
    body_text: String(text || ''),
    body_chars: String(text || '').length,
  });
}

function mergeSeekingAlpha(db, opts, report) {
  const otherTables = tableNames(db, 'o').filter((t) => t.startsWith('seekingalpha'));
  const baseTables = new Set(tableNames(db, 'main'));
  // The new layout: the Seeking Alpha index left the catalog for its own
  // database (src/seekingalpha/catalogDb.js). A base without the tables must
  // not get them back from an old-style catalog; the other copy's rows go to
  // data/seekingalpha/catalog.sqlite through the migration, which MERGES.
  if (!baseTables.has(SA_ARTICLES)) {
    if (otherTables.includes(SA_ARTICLES)) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM o.${SA_ARTICLES}`).get().n;
      report.seekingalpha.other = n;
      report.unmerged.push({
        table: SA_ARTICLES,
        other_only_rows: n,
        note: `the Seeking Alpha index is data/seekingalpha/catalog.sqlite now: node tools/migrateSeekingAlphaCatalog.js --from ${opts.other}`,
      });
    }
    return;
  }
  // 1. Schema: tables and columns the other copy has and the base lacks.
  for (const t of otherTables) {
    if (!baseTables.has(t)) {
      const { sql } = db.prepare("SELECT sql FROM o.sqlite_master WHERE type='table' AND name=?").get(t);
      db.exec(sql);
      report.schema.push(`created table ${t}`);
      continue;
    }
    const have = new Set(columnInfo(db, 'main', t).map((c) => c.name));
    for (const c of columnInfo(db, 'o', t)) {
      if (have.has(c.name)) continue;
      db.exec(`ALTER TABLE ${q(t)} ADD COLUMN ${q(c.name)} ${columnDecl(c)}`);
      report.schema.push(`added ${t}.${c.name}`);
    }
  }
  for (const { sql } of db.prepare("SELECT sql FROM o.sqlite_master WHERE type='index' AND tbl_name LIKE 'seekingalpha%' AND sql IS NOT NULL").all()) {
    db.exec(sql.replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+(IF\s+NOT\s+EXISTS\s+)?/i, (m, u) => `CREATE ${u || ''}INDEX IF NOT EXISTS `));
  }
  if (!otherTables.includes(SA_ARTICLES)) return;

  // 2. Articles: union by sa_id.
  const cols = columnInfo(db, 'main', SA_ARTICLES).map((c) => c.name);
  const otherCols = new Set(columnInfo(db, 'o', SA_ARTICLES).map((c) => c.name));
  const metaCols = cols.filter((c) => !BODY_COLUMNS.has(c));
  const baseRows = new Map(db.prepare(`SELECT * FROM main.${SA_ARTICLES}`).all().map((r) => [String(r.sa_id), r]));
  const otherRows = new Map(db.prepare(`SELECT * FROM o.${SA_ARTICLES}`).all().map((r) => [String(r.sa_id), r]));
  const sa = report.seekingalpha;
  sa.base = baseRows.size;
  sa.other = otherRows.size;

  const writeCols = [...metaCols, 'body_html', 'body_text', 'body_chars', 'summary_text', 'raw_path'];
  const insert = db.prepare(`INSERT INTO main.${SA_ARTICLES} (${writeCols.map(q).join(', ')}) VALUES (${writeCols.map(() => '?').join(', ')})`);
  const update = db.prepare(`UPDATE main.${SA_ARTICLES} SET ${writeCols.map((c) => `${q(c)} = ?`).join(', ')} WHERE sa_id = ?`);

  const ids = new Set([...baseRows.keys(), ...otherRows.keys()]);
  db.exec('BEGIN');
  for (const id of ids) {
    const b = baseRows.get(id);
    const o = otherRows.get(id);
    const baseInline = b && b.body_text ? String(b.body_text) : '';
    const meta = {};
    for (const c of metaCols) {
      // The crawl's copy is the newer one, so its metadata wins; a column the
      // other copy lacks keeps the base value.
      meta[c] = o && otherCols.has(c) ? o[c] : (b ? b[c] : null);
    }
    let body;
    if (baseInline && (!o || baseInline.length > Number(o.body_chars || 0))) {
      body = { text: baseInline, html: String(b.body_html || ''), fromBase: true };
      sa.json_to_write.push(id);
      if (o) sa.base_text_longer += 1;
    } else if (o) {
      body = { chars: Number(o.body_chars || 0), summary: o.summary_text, rawPath: o.raw_path, fromBase: false };
    } else {
      body = { chars: Number(b.body_chars || 0), summary: b.summary_text, rawPath: b.raw_path, fromBase: false };
    }
    const values = [
      ...metaCols.map((c) => meta[c]),
      '', '',
      body.fromBase ? body.text.length : body.chars,
      body.fromBase ? body.text.slice(0, 400) : body.summary,
      body.fromBase ? articleRel(id) : body.rawPath,
    ];
    if (b) update.run(...values, id);
    else insert.run(...values);
    if (b && !o) sa.base_only += 1;
    else if (o && !b) sa.other_only += 1;
    else sa.both += 1;

    if (body.fromBase) {
      if (opts.writeArticles) {
        fs.mkdirSync(opts.articlesDir, { recursive: true });
        fs.writeFileSync(path.join(opts.articlesDir, `${id}.json`), articleJson(id, body.html, body.text));
      }
    } else if (o && !fs.existsSync(path.join(opts.articlesDir, `${id}.json`))) {
      sa.missing_json.push(id);
    }
  }
  db.exec('COMMIT');
  sa.result = db.prepare(`SELECT COUNT(*) AS n FROM main.${SA_ARTICLES}`).get().n;

  // 3. The other SA tables (ticker tags, ...): union, the crawl's row wins.
  for (const t of otherTables.filter((x) => x !== SA_ARTICLES)) {
    const tcols = columnInfo(db, 'o', t).map((c) => c.name).map(q).join(', ');
    db.exec(`INSERT OR REPLACE INTO main.${q(t)} (${tcols}) SELECT ${tcols} FROM o.${q(t)}`);
    sa.tables[t] = db.prepare(`SELECT COUNT(*) AS n FROM main.${q(t)}`).get().n;
  }
}

function moveDerivedShadows(db, opts, report) {
  if (!opts.derivedOut) return;
  db.exec(`ATTACH DATABASE ${sqlString(path.resolve(opts.derivedOut))} AS d`);
  const derivedTables = new Set(tableNames(db, 'd'));
  for (const t of tableNames(db, 'main').filter((x) => DERIVED_TABLES.includes(x))) {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM main.${q(t)}`).get().n;
    let copied = 0;
    if (n > 0) {
      if (!derivedTables.has(t)) {
        const { sql } = db.prepare("SELECT sql FROM main.sqlite_master WHERE type='table' AND name=?").get(t);
        db.exec(sql.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?("?)([^"\s(]+)\2/i, `CREATE TABLE d.${q(t)}`));
      }
      const { n: missing, cols } = rowsMissingFrom(db, 'main', 'd', t);
      if (missing > 0) {
        // A row whose UNIQUE key derived already holds keeps derived's copy
        // (it differs only in a timestamp or a recomputed field); a row with
        // a key derived lacks is copied.
        const sel = cols.map(q).join(', ');
        const before = db.prepare(`SELECT COUNT(*) AS n FROM d.${q(t)}`).get().n;
        db.exec(`INSERT OR IGNORE INTO d.${q(t)} (${sel}) SELECT ${sel} FROM main.${q(t)} EXCEPT SELECT ${sel} FROM d.${q(t)}`);
        copied = db.prepare(`SELECT COUNT(*) AS n FROM d.${q(t)}`).get().n - before;
      }
    }
    db.exec(`DROP TABLE main.${q(t)}`);
    report.derived_shadows.push({ table: t, catalog_rows: n, copied_to_derived: copied });
  }
  db.exec('DETACH DATABASE d');
}

function sizeMiB(file) {
  return Number((fs.statSync(file).size / 1048576).toFixed(2));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  for (const f of [opts.out, opts.derivedOut].filter(Boolean)) {
    if (fs.existsSync(f)) throw new Error(`refusing to overwrite ${f}`);
  }
  for (const f of [opts.base, opts.other, opts.derived].filter(Boolean)) {
    if (!fs.existsSync(f)) throw new Error(`missing input ${f}`);
  }
  const report = {
    base: path.resolve(opts.base), other: path.resolve(opts.other), out: path.resolve(opts.out),
    schema: [], unmerged: [],
    seekingalpha: { base: 0, other: 0, both: 0, base_only: 0, other_only: 0, base_text_longer: 0, result: 0, json_to_write: [], missing_json: [], tables: {} },
    derived_shadows: [],
  };

  // Snapshots, never the inputs themselves.
  const src = new DatabaseSync(opts.base, { readOnly: true });
  src.exec(`VACUUM INTO ${sqlString(path.resolve(opts.out))}`);
  src.close();
  if (opts.derivedOut) {
    const d = new DatabaseSync(opts.derived, { readOnly: true });
    d.exec(`VACUUM INTO ${sqlString(path.resolve(opts.derivedOut))}`);
    d.close();
  }

  const db = new DatabaseSync(opts.out);
  db.exec(`ATTACH DATABASE ${sqlString(path.resolve(opts.other))} AS o`);

  // Everything but Seeking Alpha belongs to the base: report what it lacks.
  const baseTables = new Set(tableNames(db, 'main'));
  for (const t of tableNames(db, 'o')) {
    if (t.startsWith('seekingalpha') || DERIVED_TABLES.includes(t)) continue;
    if (!baseTables.has(t)) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM o.${q(t)}`).get().n;
      if (n) report.unmerged.push({ table: t, other_only_rows: n, note: 'table absent in base' });
      continue;
    }
    const { n } = rowsMissingFrom(db, 'o', 'main', t);
    if (n) report.unmerged.push({ table: t, other_only_rows: n });
  }

  mergeSeekingAlpha(db, opts, report);
  db.exec('DETACH DATABASE o');
  moveDerivedShadows(db, opts, report);

  db.exec('VACUUM');
  report.integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
  db.close();
  report.out_mib = sizeMiB(opts.out);
  if (opts.derivedOut) {
    const d = new DatabaseSync(opts.derivedOut);
    d.exec('VACUUM');
    report.derived_integrity = d.prepare('PRAGMA integrity_check').get().integrity_check;
    d.close();
    report.derived_out_mib = sizeMiB(opts.derivedOut);
  }
  report.articles_written = opts.writeArticles ? report.seekingalpha.json_to_write.length : 0;

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const sa = report.seekingalpha;
    console.log(`[merge] out ${report.out} (${report.out_mib} MiB, integrity ${report.integrity})`);
    if (opts.derivedOut) console.log(`[merge] derived ${path.resolve(opts.derivedOut)} (${report.derived_out_mib} MiB, integrity ${report.derived_integrity})`);
    for (const s of report.schema) console.log(`[merge] schema: ${s}`);
    console.log(`[merge] seekingalpha: base ${sa.base} + other ${sa.other} -> ${sa.result} (both ${sa.both}, base-only ${sa.base_only}, other-only ${sa.other_only}, base text longer ${sa.base_text_longer})`);
    console.log(`[merge] article JSON from base text: ${sa.json_to_write.length} ${opts.writeArticles ? 'written' : '(not written: --write-articles)'}`);
    if (sa.missing_json.length) console.log(`[merge] WARNING: ${sa.missing_json.length} rows take the other copy's body but have no JSON in ${opts.articlesDir} (e.g. ${sa.missing_json.slice(0, 5).join(', ')})`);
    for (const [t, n] of Object.entries(sa.tables)) console.log(`[merge] ${t}: ${n} rows`);
    for (const s of report.derived_shadows) console.log(`[merge] derived shadow dropped: ${s.table} (${s.catalog_rows} rows in catalog, ${s.copied_to_derived} copied to derived)`);
    for (const u of report.unmerged) console.log(`[merge] UNMERGED: ${u.table} has ${u.other_only_rows} rows only in --other${u.note ? ` (${u.note})` : ''}`);
  }
  if (report.unmerged.length && !opts.allowUnmerged) {
    console.error('[merge] the other catalog holds rows the base lacks outside Seeking Alpha; resolve them, or pass --allow-unmerged');
    process.exitCode = 3;
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[merge] ${err.message}`);
    process.exitCode = 2;
  }
}

module.exports = { articleJson, articleRel, contentColumns, parseArgs };
