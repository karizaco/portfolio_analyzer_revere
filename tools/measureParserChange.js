'use strict';

// THE MEASUREMENT.
//
// One shared module changed (src/sevcik/signalExtractor.js and the patterns
// it reads), and it is used by SIX sources. So the numbers have to be
// measured on the same transcripts with the old parser and the new one.
//
// The two versions are loaded SIDE BY SIDE: the base copies sit next to the
// current ones under src/sevcik/_base_*.js, so one process can read the same
// transcript through both and compare the rows.
//
// Usage:
//   node tools/measureParserChange.js --channel davidsevcik --limit 40
//   node tools/measureParserChange.js --channel t3live --limit 40

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { openCatalog } = require('../src/db/catalog');
const { runExtraction } = require('../src/transcript/extractRunner');
const { loadSevcikLexicon } = require('../src/sevcik/lexicon');
const { CONFIRMED_TABLE_PATH } = require('../src/sevcik/companyNames');
const { findEnglishCompanyNames, ENGLISH_SYMBOL_STOPLIST } = require('../src/t3live/englishNames');

// THE BASE COPIES.
//
// The old parser is loaded SIDE BY SIDE with the new one, so one process can
// read the same transcript through both and compare the rows. The copies are
// made here, from a REF, and removed again at the end -- they are a
// MEASUREMENT INSTRUMENT, not an artifact to commit.
//
// THE REF MATTERS: the base has to be the code BEFORE the change, or the
// comparison is the fixed code against itself and finds nothing. It
// defaults to `HEAD~1` -- the parent of the commit that carries the change
// -- and `--base` names another.
//
// The copies have to sit next to the originals, because the extractor
// requires './signalPatterns' and './certainty' by relative path. The two
// requires are rewritten to point at the copies.
const BASE_COPIES = [
  ['src/sevcik/signalPatterns.js', 'src/sevcik/_base_signalPatterns.js'],
  ['src/sevcik/certainty.js', 'src/sevcik/_base_certainty.js'],
  ['src/sevcik/signalExtractor.js', 'src/sevcik/_base_signalExtractor.js'],
];

function makeBaseCopies() {
  for (const [from, to] of BASE_COPIES) {
    const buf = execFileSync('git', ['show', `${BASE_REF}:${from}`], { maxBuffer: 1 << 28 });
    let text = buf.toString('utf8');
    if (to.endsWith('_base_signalExtractor.js')) {
      text = text.replace("require('./signalPatterns')", "require('./_base_signalPatterns')")
        .replace("require('./certainty')", "require('./_base_certainty')");
    }
    fs.writeFileSync(path.resolve(__dirname, '..', to), text);
  }
}

function removeBaseCopies() {
  for (const [, to] of BASE_COPIES) {
    try { fs.unlinkSync(path.resolve(__dirname, '..', to)); } catch (_) { /* already gone */ }
  }
}

const NEW_EXTRACTOR = require('../src/sevcik/signalExtractor');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') {
  const i = argv.indexOf(name);
  if (i === -1) return fallback;
  const next = argv[i + 1];
  if (!next || next.startsWith('--')) return fallback;
  return next;
}

const options = {
  channel: readFlag('--channel', 'davidsevcik'),
  limit: Number(readFlag('--limit', '0')) || 0,
};
// The REF the base copies are made from: the code BEFORE the change.
const BASE_REF = readFlag('--base', 'HEAD~1');
const isEnglish = options.channel !== 'davidsevcik';

makeBaseCopies();
const BASE_EXTRACTOR = require('../src/sevcik/_base_signalExtractor');
// The tickers that may be read as a SPOKEN SYMBOL: the rows of the confirmed
// table whose spoken form IS the ticker.
function confirmedSymbolSet() {
  const out = new Set();
  if (!fs.existsSync(CONFIRMED_TABLE_PATH)) return out;
  for (const line of fs.readFileSync(CONFIRMED_TABLE_PATH, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(',');
    const spoken = String(parts[0] || '').trim();
    const ticker = String(parts[1] || '').trim().toUpperCase();
    if (!spoken || !ticker) continue;
    if (spoken.toUpperCase() === ticker) out.add(ticker);
  }
  return out;
}

const lexicon = loadSevcikLexicon();
const confirmedSymbols = isEnglish ? null : confirmedSymbolSet();

const has = (v) => v !== null && v !== undefined && v !== '';
const summarise = (rows) => ({
  signals: rows.length,
  bullish: rows.filter((r) => r.bias === 'bullish').length,
  bearish: rows.filter((r) => r.bias === 'bearish').length,
  with_entry: rows.filter((r) => has(r.entry_price)).length,
  with_target: rows.filter((r) => has(r.target_price_low)).length,
  with_stop: rows.filter((r) => has(r.stop_price)).length,
  with_any_price: rows.filter((r) => [r.entry_price, r.target_price_low, r.stop_price].some(has)).length,
  tickers: new Set(rows.map((r) => r.ticker)).size,
});

const key = (r) => [r.ticker, r.bias, r.action, r.entry_price, r.target_price_low, r.stop_price].join('|');

let base = [];
let next = [];
const changed = new Map();

const db = openCatalog();
const result = runExtraction(db, {
  channel: options.channel,
  limit: options.limit,
  dryRun: true,
  parserVersion: 'measure-no-write',
  label: 'measure',
  extract: (segments, video) => {
    const shared = {
      segments,
      lexicon,
      confirmedSymbols,
      videoId: video.video_id,
      transcriptId: video.transcript_id,
    };
    const a = BASE_EXTRACTOR.extractSignals({ ...shared, parserVersion: 'base' });
    const b = NEW_EXTRACTOR.extractSignals({ ...shared, parserVersion: 'new' });
    base = base.concat(a);
    next = next.concat(b);
    const aKeys = new Set(a.map(key));
    const bKeys = new Set(b.map(key));
    for (const row of a) {
      if (!bKeys.has(key(row))) {
        const list = changed.get(row.evidence_text || "") || [];
        list.push({ where: "only in the BASE reading", ticker: row.ticker, bias: row.bias, action: row.action, entry: row.entry_price, target: row.target_price_low, stop: row.stop_price });
        changed.set(row.evidence_text || "", list);
      }
    }
    for (const row of b) {
      if (!aKeys.has(key(row))) {
        const list = changed.get(row.evidence_text || "") || [];
        list.push({ where: "only in the NEW reading", ticker: row.ticker, bias: row.bias, action: row.action, entry: row.entry_price, target: row.target_price_low, stop: row.stop_price });
        changed.set(row.evidence_text || "", list);
      }
    }
    return b;
  },
  onVideo: () => {},
});
db.close();

const diffs = [...changed.values()].flat();
console.log('');
console.log(`channel ${options.channel}, ${result.videos ? result.videos.length : 0} video(s)`);
console.log('BASE', JSON.stringify(summarise(base), null, 1));
console.log('NEW ', JSON.stringify(summarise(next), null, 1));
console.log(`rows that differ: ${diffs.length}`);
const byWhere = {};
for (const d of diffs) {
  const key2 = `${d.where}|${d.ticker}|${d.bias}|${d.entry}|${d.target}|${d.stop}`;
  byWhere[key2] = (byWhere[key2] || 0) + 1;
}
const sorted = Object.entries(byWhere).sort((a, b) => b[1] - a[1]);
for (const [k, n] of sorted.slice(0, 40)) console.log(`  ${n} x ${k}`);
if (sorted.length > 40) console.log(`  ... and ${sorted.length - 40} more distinct shapes`);

removeBaseCopies();
