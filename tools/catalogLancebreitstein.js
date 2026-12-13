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
 *   items      the dated headings of the Top Opps summaries and the case
 *              notes, each Top Opps item pointed at the dissection video its
 *              time range belongs to.
 *   mentions   the tickers the cards' prose names, confirmed by the corpus's
 *              own trade subjects or the SEC list (src/lancebreitstein/mentions.js).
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
const { parseCaseNotes, parseTopOpps } = require('../src/lancebreitstein/documentItems');
const { findMentions } = require('../src/lancebreitstein/mentions');
const {
  LANCEB_CATALOG_TABLES,
  ensureLancebSchema,
  markStaleEvidence,
} = require('../src/lancebreitstein/schema');
const { loadMarketTickers } = require('../src/normalize/marketTickers');
const { checksumFile } = require('../src/newsletter/documentCatalog');
const { readTextMany } = require('../src/newsletter/pdfReader');
const { resolveFfprobeBin } = require('../src/video/ffmpegBin');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');

/** The version of the report-card reading, stamped on every card row. */
const PARSER_VERSION = 'lanceb-report-card-1';
/** The version of the Top Opps / case-notes item reading. */
const ITEMS_PARSER_VERSION = 'lanceb-doc-items-1';
/** The version of the prose mention rule (stoplist + arbiters). */
const MENTIONS_PARSER_VERSION = 'lanceb-card-mentions-1';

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
  const out = { cards: [], documents: [], items: [], sections: [], segments: [], trades: [] };
  const taken = new Set();
  documents.forEach((doc, index) => {
    const text = texts[index] || {};
    const kind = classifyDocument(doc.rel_path);
    const nameDate = parseNameDate(doc.name);
    const pages = Array.isArray(text.pages) ? text.pages : [];
    const card = kind === 'report_card' && pages.length ? parseReportCard(pages) : null;
    let parsedItems = null;
    if (kind === 'top_opps' && pages.length) {
      const first = parseTopOpps(pages);
      const titleMonth = parseNameDate(first.title).date;
      parsedItems = parseTopOpps(pages, { month: titleMonth || nameDate.date });
      parsedItems.titleDate = titleMonth;
    } else if (kind === 'case_notes' && pages.length) {
      parsedItems = parseCaseNotes(pages);
      parsedItems.titleDate = parseNameDate(parsedItems.title).date;
    }

    // The authority per kind: a card's header (day); a Top Opps title
    // (month). A case-notes title is NOT one -- "SUNDAY SESSION APRIL 2019"
    // heads a file of Nov-Dec 2019 cases -- so its file keeps the filename
    // date (the Sunday of the session) and the disagreement is flagged.
    let contentDate = '';
    let contentPrecision = '';
    let conflict = 0;
    if (card && card.header) {
      contentDate = card.header.date;
      contentPrecision = 'day';
      conflict = nameDate.date && contentDate !== nameDate.date ? 1 : 0;
    } else if (kind === 'top_opps' && parsedItems && parsedItems.titleDate) {
      contentDate = parsedItems.titleDate;
      contentPrecision = 'month';
      conflict = nameDate.date && !nameDate.date.startsWith(contentDate) ? 1 : 0;
    } else if (kind === 'case_notes' && parsedItems && parsedItems.titleDate && nameDate.date) {
      conflict = nameDate.date.startsWith(parsedItems.titleDate) ? 0 : 1;
    }
    const sessionDate = contentDate || nameDate.date;
    const key = sessionDate || lancebSlug(fileStem(doc.name));
    const docId = uniqueId((k) => lancebDocId(kind, k), key, taken);

    out.documents.push({
      bytes: doc.bytes,
      checksum: doc.checksum || '',
      date_conflict: conflict,
      doc_id: docId,
      filename_date: nameDate.date,
      image_count: Number(text.image_count) || 0,
      kind,
      page_count: Number(text.page_count) || 0,
      producer: String(text.producer || ''),
      read_error: text.error ? String(text.error).slice(0, 200) : '',
      rel_path: doc.rel_path,
      session_date: sessionDate,
      session_date_precision: contentDate ? contentPrecision : nameDate.precision,
      session_date_source: contentDate ? 'content' : (nameDate.date ? 'filename' : ''),
      text_chars: pages.reduce((sum, page) => sum + String(page).length, 0),
      title: parsedItems && parsedItems.title ? parsedItems.title : fileStem(doc.name),
    });

    if (parsedItems) {
      for (const item of parsedItems.items) {
        out.items.push({
          bullet_count: item.bullet_count,
          dates_json: JSON.stringify(item.dates),
          doc_id: docId,
          doc_kind: kind,
          event_date: item.event_date,
          event_date_precision: item.event_date_precision,
          heading: item.heading,
          month: kind === 'top_opps' ? sessionDate : '',
          ord: item.ord,
          parser_version: ITEMS_PARSER_VERSION,
          subject: item.subject,
          text: item.text,
          themes: item.themes.join(','),
          tickers: item.tickers.join(','),
          video_end_sec: item.video_end_sec,
          video_id: '',
          video_start_sec: item.video_start_sec,
        });
      }
    }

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

/**
 * The confirmed ticker mentions in every card's prose: its sections, its
 * trade blocks (minus the block's own subject) and its segment comments.
 *
 * @param {object} rows - from buildDocumentRows
 * @param {Set<string>} market - the SEC tickers
 * @returns {object[]}
 */
function buildMentionRows(rows, market) {
  const subjects = new Set();
  for (const trade of rows.trades) trade.tickers.split(',').filter(Boolean).forEach((t) => subjects.add(t));
  const arbiters = { market, subjects };
  const dateOf = new Map(rows.cards.map((card) => [card.doc_id, card.card_date]));
  const out = [];
  const add = (docId, origin, text, exclude = []) => {
    for (const m of findMentions(text, arbiters)) {
      if (exclude.includes(m.ticker)) continue;
      out.push({
        card_date: dateOf.get(docId) || '',
        confirmed_by: m.confirmed_by,
        context: m.context,
        doc_id: docId,
        mention_count: m.count,
        origin,
        parser_version: MENTIONS_PARSER_VERSION,
        ticker: m.ticker,
      });
    }
  };
  for (const s of rows.sections) add(s.doc_id, `section:${s.ord}:${s.section}`, s.text);
  for (const t of rows.trades) add(t.doc_id, `trade:${t.ord}`, t.text, t.tickers.split(','));
  for (const s of rows.segments) add(s.doc_id, `segment:${s.ord}`, s.comment);
  return out;
}

/**
 * Point each Top Opps item at the dissection video its time range belongs
 * to: the canonical top_opps video of the same month whose length covers
 * the document's last range, the shortest such one (a month can also have
 * a long livestream, which the summary does not index).
 *
 * @param {object[]} items - mutated: `video_id` is set where one fits
 * @param {object[]} videos - from buildVideoRows
 */
function linkItemsToVideos(items, videos) {
  const lastEnd = new Map();
  for (const item of items) {
    if (item.doc_kind !== 'top_opps') continue;
    lastEnd.set(item.doc_id, Math.max(lastEnd.get(item.doc_id) || 0, item.video_end_sec || 0));
  }
  const chosen = new Map();
  for (const [docId, end] of lastEnd) {
    const month = (items.find((i) => i.doc_id === docId) || {}).month;
    const fits = videos
      .filter((v) => v.kind === 'top_opps' && !v.duplicate_of && v.session_date === month && (v.duration_sec || 0) >= end)
      .sort((a, b) => a.duration_sec - b.duration_sec);
    if (fits[0]) chosen.set(docId, fits[0].video_id);
  }
  for (const item of items) {
    if (chosen.has(item.doc_id)) item.video_id = chosen.get(item.doc_id);
  }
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
 * Replace every catalog-owned Lance Breitstein table with these rows, in one
 * transaction. The evidence tables (screen dates, later transcripts) are
 * not touched except to mark rows from a changed or vanished video stale.
 *
 * @param {import('node:sqlite').DatabaseSync} db - derived attached
 * @param {object} rows
 * @returns {{staleChanged: number}}
 */
function writeRows(db, rows) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of LANCEB_CATALOG_TABLES) db.exec(`DELETE FROM derived.${table}`);
    insertAll(db, 'lanceb_documents', rows.documents);
    insertAll(db, 'lanceb_videos', rows.videos);
    insertAll(db, 'lanceb_report_cards', rows.cards);
    insertAll(db, 'lanceb_card_sections', rows.sections);
    insertAll(db, 'lanceb_card_segments', rows.segments);
    insertAll(db, 'lanceb_card_trades', rows.trades);
    insertAll(db, 'lanceb_doc_items', rows.items || []);
    insertAll(db, 'lanceb_card_mentions', rows.mentions || []);
    const staleChanged = markStaleEvidence(db);
    db.exec('COMMIT');
    return { staleChanged };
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
    items: {
      count: (rows.items || []).length,
      linked_to_video: (rows.items || []).filter((i) => i.video_id).length,
      with_day_date: (rows.items || []).filter((i) => i.event_date).length,
    },
    mentions: {
      by: count(rows.mentions || [], 'confirmed_by'),
      count: (rows.mentions || []).length,
      tickers: new Set((rows.mentions || []).map((m) => m.ticker)).size,
    },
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
  linkItemsToVideos(rows.items, rows.videos);
  rows.mentions = buildMentionRows(rows, loadMarketTickers());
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
      summary.evidence_status_changed = writeRows(db, rows).staleChanged;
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
  buildMentionRows,
  linkItemsToVideos,
  fingerprintFile,
  main,
  writeRows,
};
