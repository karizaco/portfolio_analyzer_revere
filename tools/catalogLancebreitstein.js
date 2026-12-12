'use strict';

/**
 * Catalog the Lance Breitstein corpus and parse its Daily Report Cards.
 *
 * WHAT IT DOES
 *
 *   documents  every PDF: kind, md5, page count, text-layer size, the date
 *              its name carries, and -- for a report card -- the date its
 *              own header carries (the authority).
 *   cards      every Daily Report Card parsed into its header (date, grade,
 *              P&L), its sections, its segment self-grades and its trade
 *              blocks. The text layer IS the content (Google Docs renders),
 *              so nothing is OCR'd.
 *   videos     every video: kind, ffprobe geometry and duration, a cheap
 *              fingerprint, the date its name carries (an ambiguous compact
 *              code keeps its candidates), and which copies are the same
 *              recording.
 *
 * Every table is keyed by a deterministic text id and REWRITTEN WHOLE, so a
 * re-run over an unchanged corpus leaves the derived record byte-identical,
 * and a file that left the corpus leaves the tables too.
 *
 * The corpus is read-only to this tool: it opens files for reading and
 * never writes next to them.
 *
 * Usage:
 *   node tools/catalogLancebreitstein.js                 # catalog + write
 *   node tools/catalogLancebreitstein.js --dry-run --json
 *   node tools/catalogLancebreitstein.js --no-probe      # skip ffprobe + fingerprints
 *   node tools/catalogLancebreitstein.js --source-dir <dir>
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const {
  LANCEB_SOURCE,
  lancebDocId,
  lancebSlug,
  lancebSourceDir,
  lancebVideoId,
} = require('../src/lancebreitstein/channel');
const {
  classifyDocument,
  classifyVideo,
  fileStem,
  findDuplicates,
  listCorpus,
  parseNameDate,
} = require('../src/lancebreitstein/corpusCatalog');
const { parseReportCard } = require('../src/lancebreitstein/reportCard');
const { LANCEB_TABLES, ensureLancebSchema } = require('../src/lancebreitstein/schema');
const { checksumFile } = require('../src/newsletter/documentCatalog');
const { readTextMany } = require('../src/newsletter/pdfReader');
const { resolveFfprobeBin } = require('../src/video/ffmpegBin');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');

/** The version of the report-card reading, stamped on every card row. */
const PARSER_VERSION = 'lanceb-report-card-1';

const SEGMENT_COLUMNS = ['grade', 'ptd_only', 'selectivity', 'sizing', 'in_my_favor'];
const FINGERPRINT_BYTES = 1024 * 1024;

function readFlag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const next = args[index + 1];
  return !next || next.startsWith('--') ? '' : next;
}

/**
 * Size plus the md5 of the first and last MiB: enough to tell two copies of
 * one file apart from two encodes, without reading 24 GB.
 *
 * @param {string} filePath
 * @returns {string}
 */
function fingerprintFile(filePath) {
  const { size } = fs.statSync(filePath);
  const hash = crypto.createHash('md5');
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(Math.min(FINGERPRINT_BYTES, size));
    fs.readSync(fd, head, 0, head.length, 0);
    hash.update(head);
    if (size > FINGERPRINT_BYTES) {
      const tail = Buffer.alloc(Math.min(FINGERPRINT_BYTES, size));
      fs.readSync(fd, tail, 0, tail.length, size - tail.length);
      hash.update(tail);
    }
  } finally {
    fs.closeSync(fd);
  }
  return `${size}:${hash.digest('hex')}`;
}

/**
 * ffprobe one video. The project's rule: resolution comes from ffprobe,
 * never from the file size.
 *
 * @param {string} filePath
 * @returns {object}
 */
function probeVideo(filePath) {
  const ffprobe = resolveFfprobeBin();
  if (!ffprobe) return { error: 'ffprobe not found' };
  try {
    const raw = execFileSync(
      ffprobe,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', filePath],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true }
    );
    const parsed = JSON.parse(raw);
    const streams = parsed.streams || [];
    const video = streams.find((s) => s.codec_type === 'video');
    const audio = streams.find((s) => s.codec_type === 'audio');
    return {
      duration: Number((parsed.format || {}).duration) || null,
      hasAudio: Boolean(audio),
      height: video ? Number(video.height) || null : null,
      videoCodec: video ? String(video.codec_name || '') : '',
      width: video ? Number(video.width) || null : null,
    };
  } catch (error) {
    return { error: String(error.message || error).slice(0, 200) };
  }
}

/** A unique id: the second card on one date gets "-2", and so on. */
function uniqueId(makeId, key, taken) {
  let id = makeId(key);
  for (let n = 2; taken.has(id); n += 1) id = makeId(`${key}-${n}`);
  taken.add(id);
  return id;
}

/**
 * The document and report-card rows.
 *
 * @param {object[]} documents - from listCorpus
 * @param {object[]} texts - from readTextMany, same order
 * @returns {{documents: object[], cards: object[], sections: object[], segments: object[], trades: object[]}}
 */
function buildDocumentRows(documents, texts) {
  const out = { cards: [], documents: [], sections: [], segments: [], trades: [] };
  const taken = new Set();
  documents.forEach((doc, index) => {
    const text = texts[index] || {};
    const kind = classifyDocument(doc.rel_path);
    const nameDate = parseNameDate(doc.name);
    const pages = Array.isArray(text.pages) ? text.pages : [];
    const card = kind === 'report_card' && pages.length ? parseReportCard(pages) : null;
    const contentDate = card && card.header ? card.header.date : '';
    const sessionDate = contentDate || nameDate.date;
    const key = sessionDate || lancebSlug(fileStem(doc.name));
    const docId = uniqueId((k) => lancebDocId(kind, k), key, taken);

    out.documents.push({
      bytes: doc.bytes,
      checksum: doc.checksum || '',
      date_conflict: contentDate && nameDate.date && contentDate !== nameDate.date ? 1 : 0,
      doc_id: docId,
      filename_date: nameDate.date,
      image_count: Number(text.image_count) || 0,
      kind,
      page_count: Number(text.page_count) || 0,
      producer: String(text.producer || ''),
      read_error: text.error ? String(text.error).slice(0, 200) : '',
      rel_path: doc.rel_path,
      session_date: sessionDate,
      session_date_precision: contentDate ? 'day' : nameDate.precision,
      session_date_source: contentDate ? 'content' : (nameDate.date ? 'filename' : ''),
      text_chars: pages.reduce((sum, page) => sum + String(page).length, 0),
      title: fileStem(doc.name),
    });

    if (!card) return;
    const header = card.header || {};
    const issues = [...card.issues];
    for (const name of card.segments.columns) {
      if (!SEGMENT_COLUMNS.includes(name)) issues.push(`unknown_segment_column:${name}`);
    }
    const goal = card.sections.find((s) => s.key === 'goal');
    out.cards.push({
      card_date: header.date || nameDate.date,
      doc_id: docId,
      goal: goal ? goal.text : '',
      grade: header.grade || '',
      grade_raw: header.grade_raw || '',
      grade_source: header.grade_source || '',
      grade_uncertain: header.grade_uncertain ? 1 : 0,
      header_raw: header.raw || '',
      issues_json: JSON.stringify(issues),
      parser_version: PARSER_VERSION,
      pnl_note: header.pnl_note || '',
      pnl_text: header.pnl_text || '',
      pnl_usd: header.pnl_usd == null ? null : header.pnl_usd,
      segment_columns: card.segments.columns.join(','),
      segment_count: card.segments.rows.length,
      trade_count: card.trades.length,
    });
    card.sections.forEach((section, ord) => {
      out.sections.push({ doc_id: docId, label: section.label, ord, section: section.key, text: section.text });
    });
    card.segments.rows.forEach((row, ord) => {
      const cells = {};
      for (const name of SEGMENT_COLUMNS) cells[name] = row.cells[name] || '';
      out.segments.push({ comment: row.comment, doc_id: docId, ord, segment: row.segment, ...cells });
    });
    card.trades.forEach((trade, ord) => {
      out.trades.push({
        card_date: header.date || nameDate.date,
        doc_id: docId,
        ord,
        pnl_text: trade.pnl_text,
        pnl_usd: trade.pnl_usd == null ? null : trade.pnl_usd,
        section: trade.section,
        subject: trade.subject,
        text: trade.text,
        themes: trade.themes.join(','),
        tickers: trade.tickers.join(','),
      });
    });
  });
  return out;
}

/**
 * The video rows, with duplicates resolved.
 *
 * @param {object[]} videos - from listCorpus, each optionally carrying `probe` and `fingerprint`
 * @returns {object[]}
 */
function buildVideoRows(videos) {
  const taken = new Set();
  const rows = videos.map((video) => {
    const { kind, lessonNumber } = classifyVideo(video.rel_path);
    const nameDate = parseNameDate(video.name, { allowCompact: kind !== 'course_lesson' });
    const folder = path.posix.dirname(video.rel_path) === '.' ? '' : path.posix.dirname(video.rel_path);
    const key = lancebSlug(`${folder ? `${folder}-` : ''}${video.name}`);
    const probe = video.probe || {};
    return {
      bytes: video.bytes,
      date_candidates_json: JSON.stringify(nameDate.candidates),
      duplicate_kind: '',
      duplicate_of: '',
      duration_sec: probe.duration == null ? null : Math.round(probe.duration * 100) / 100,
      fingerprint: video.fingerprint || '',
      folder,
      has_audio: probe.hasAudio ? 1 : 0,
      height: probe.height == null ? null : probe.height,
      kind,
      lesson_number: lessonNumber,
      month_week: nameDate.week,
      probe_error: probe.error ? String(probe.error) : '',
      rel_path: video.rel_path,
      session_date: nameDate.date,
      session_date_precision: nameDate.precision,
      session_date_source: nameDate.date ? 'filename' : '',
      title: fileStem(video.name),
      video_codec: probe.videoCodec || '',
      video_id: uniqueId((k) => lancebVideoId(kind, k), key, taken),
      width: probe.width == null ? null : probe.width,
    };
  });
  const duplicates = findDuplicates(rows.map((row) => ({ ...row, height: row.height || 0, width: row.width || 0 })));
  for (const row of rows) {
    const hit = duplicates.get(row.video_id);
    if (hit) {
      row.duplicate_of = hit.duplicateOf;
      row.duplicate_kind = hit.how;
    }
  }
  return rows;
}

function insertAll(db, table, rows) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]).sort();
  const statement = db.prepare(
    `INSERT INTO derived.${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  );
  for (const row of rows) statement.run(...columns.map((c) => (row[c] === undefined ? null : row[c])));
}

/**
 * Replace every Lance Breitstein table with these rows, in one transaction.
 *
 * @param {import('node:sqlite').DatabaseSync} db - derived attached
 * @param {object} rows
 */
function writeRows(db, rows) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of LANCEB_TABLES) db.exec(`DELETE FROM derived.${table}`);
    insertAll(db, 'lanceb_documents', rows.documents);
    insertAll(db, 'lanceb_videos', rows.videos);
    insertAll(db, 'lanceb_report_cards', rows.cards);
    insertAll(db, 'lanceb_card_sections', rows.sections);
    insertAll(db, 'lanceb_card_segments', rows.segments);
    insertAll(db, 'lanceb_card_trades', rows.trades);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function summarize(rows, sourceDir) {
  const count = (list, key) => list.reduce((acc, row) => {
    acc[row[key]] = (acc[row[key]] || 0) + 1;
    return acc;
  }, {});
  const cards = rows.cards;
  const pnl = cards.filter((c) => c.pnl_usd != null);
  return {
    cards: {
      count: cards.length,
      first: cards.map((c) => c.card_date).sort()[0] || '',
      last: cards.map((c) => c.card_date).sort().slice(-1)[0] || '',
      with_grade: cards.filter((c) => c.grade).length,
      with_issues: cards.filter((c) => c.issues_json !== '[]').length,
      with_pnl: pnl.length,
      pnl_sum_usd: pnl.reduce((sum, c) => sum + c.pnl_usd, 0),
      segments: rows.segments.length,
      trades: rows.trades.length,
      trades_with_pnl: rows.trades.filter((t) => t.pnl_usd != null).length,
    },
    documents: { count: rows.documents.length, date_conflicts: rows.documents.filter((d) => d.date_conflict).length, kinds: count(rows.documents, 'kind') },
    source: LANCEB_SOURCE,
    source_dir: sourceDir,
    videos: {
      count: rows.videos.length,
      duplicates: rows.videos.filter((v) => v.duplicate_of).length,
      hours: Math.round(rows.videos.reduce((sum, v) => sum + (v.duration_sec || 0), 0) / 36) / 100,
      kinds: count(rows.videos, 'kind'),
      probe_errors: rows.videos.filter((v) => v.probe_error).length,
      undated: rows.videos.filter((v) => !v.session_date).length,
    },
  };
}

function main(argv = process.argv.slice(2)) {
  const options = {
    dbPath: readFlag(argv, '--db') || DB_PATH,
    dryRun: argv.includes('--dry-run'),
    json: argv.includes('--json'),
    noProbe: argv.includes('--no-probe'),
    sourceDir: lancebSourceDir({ sourceDir: readFlag(argv, '--source-dir') }),
  };
  if (!fs.existsSync(options.sourceDir)) {
    console.error(`The corpus folder does not exist: ${options.sourceDir} (set LANCEB_SOURCE_DIR or --source-dir)`);
    return 1;
  }

  const corpus = listCorpus(options.sourceDir);
  for (const doc of corpus.documents) doc.checksum = checksumFile(doc.full_path);
  process.stderr.write(`[lanceb] reading ${corpus.documents.length} PDFs\n`);
  const texts = readTextMany(corpus.documents.map((d) => d.full_path));
  const docRows = buildDocumentRows(corpus.documents, texts);

  if (!options.noProbe) {
    corpus.videos.forEach((video, index) => {
      process.stderr.write(`[lanceb] probing ${index + 1}/${corpus.videos.length} ${video.rel_path}\n`);
      video.probe = probeVideo(video.full_path);
      video.fingerprint = fingerprintFile(video.full_path);
    });
  }
  const rows = { ...docRows, videos: buildVideoRows(corpus.videos) };
  const summary = summarize(rows, options.sourceDir);
  summary.skipped = corpus.skipped.map((s) => s.rel_path);

  if (!options.dryRun) {
    if (!fs.existsSync(options.dbPath)) {
      console.error(`No catalog at ${options.dbPath}. Run 'npm run video:init' first.`);
      return 1;
    }
    const db = new DatabaseSync(options.dbPath);
    try {
      ensureLancebSchema(db);
      writeRows(db, rows);
    } finally {
      db.close();
    }
    summary.written = true;
  }
  console.log(options.json ? JSON.stringify(summary, null, 2) : JSON.stringify(summary));
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  PARSER_VERSION,
  buildDocumentRows,
  buildVideoRows,
  fingerprintFile,
  main,
  writeRows,
};
