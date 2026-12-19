'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { openCatalog } = require('../src/db/catalog');
const { fetchWorkbook } = require('../src/ivanhoff/workbook');
const { parseSheetCsv } = require('../src/ivanhoff/parser');
const { PARSER_VERSION } = require('../src/ivanhoff/source');
const { saveWorkbook } = require('../src/ivanhoff/store');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'ivanhoff');
const argv = process.argv.slice(2);

function flag(name) {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : '';
}

function sanitizeName(name) {
  return String(name || '').replace(/[^A-Za-z0-9._-]+/g, '_') || 'sheet';
}

function summaryFor(sheets) {
  return sheets.map((sheet) => ({
    sheet: sheet.name,
    gid: sheet.gid,
    rows: sheet.parsed.rows.length,
    rejected: sheet.parsed.rejected.length,
    warnings: sheet.parsed.warnings,
    dates: sheet.parsed.rows.filter((row) => row.entry_date && row.exit_date).length,
    directionally_resolved: sheet.parsed.rows.filter((row) => row.direction).length,
    raw_path: sheet.raw_path || '',
  }));
}

async function buildWorkbook() {
  const fetched = await fetchWorkbook({
    sheetName: flag('--sheet') || '',
    limit: Number(flag('--limit')) || 0,
  });
  const fetchedAt = new Date().toISOString();
  const sheets = fetched.sheets.map((sheet) => {
    const parsed = parseSheetCsv(sheet.csv_text, sheet);
    return {
      ...sheet,
      parsed,
      fetched_at: fetchedAt,
      parser_version: PARSER_VERSION,
      raw_path: `data/ivanhoff/${sanitizeName(sheet.name)}.csv`,
    };
  });
  return { ...fetched, sheets };
}

function writeRawSheets(workbook) {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  for (const sheet of workbook.sheets) {
    fs.writeFileSync(path.join(RAW_DIR, `${sanitizeName(sheet.name)}.csv`), sheet.csv_text, 'utf8');
  }
}

async function main() {
  const dryRun = argv.includes('--dry-run');
  const json = argv.includes('--json');
  const workbook = await buildWorkbook();
  const summary = {
    source: 'web:ivanhoff',
    workbook: workbook.workbookUrl,
    parser_version: PARSER_VERSION,
    sheets: summaryFor(workbook.sheets),
    totals: {
      sheets: workbook.sheets.length,
      rows: workbook.sheets.reduce((sum, sheet) => sum + sheet.parsed.rows.length, 0),
      rejected: workbook.sheets.reduce((sum, sheet) => sum + sheet.parsed.rejected.length, 0),
      directionally_resolved: workbook.sheets.reduce((sum, sheet) => sum + sheet.parsed.rows.filter((row) => row.direction).length, 0),
    },
    dry_run: dryRun,
  };

  if (!dryRun) {
    writeRawSheets(workbook);
    const db = openCatalog();
    try {
      summary.written = saveWorkbook(db, workbook);
    } finally {
      db.close();
    }
  }

  if (json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`ivanhoff sheets=${summary.totals.sheets} rows=${summary.totals.rows} rejected=${summary.totals.rejected} directionally_resolved=${summary.totals.directionally_resolved}`);
    for (const sheet of summary.sheets) {
      console.log(`  ${sheet.sheet.padEnd(6)} rows=${String(sheet.rows).padStart(4)} rejected=${String(sheet.rejected).padStart(3)} dated=${String(sheet.dates).padStart(4)} directions=${String(sheet.directionally_resolved).padStart(4)}`);
      if (sheet.warnings.length) console.log(`    warnings=${sheet.warnings.join(',')}`);
    }
    if (dryRun) console.log('(dry-run: nothing written)');
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[ivanhoff] ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  buildWorkbook,
  main,
  sanitizeName,
  summaryFor,
};
