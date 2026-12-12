'use strict';

/**
 * The Lance Breitstein corpus: the folder walk, the filename grammar, and
 * the duplicate grouping. Everything here is PURE except `listCorpus`.
 *
 * THE FILENAME GRAMMARS (measured over the 310 files, 2026-12-12)
 *
 *   documents
 *     `Daily Report Card - Evernote - 7_11_2018.pdf`  M_D_YYYY, unpadded
 *     `DRC - 10_13_20.pdf`                            M_D_YY
 *     `12-15-2019.pdf.pdf`                            M-D-YYYY, a doubled extension
 *     `july24-top-opps.pdf`                           <month><yy>, a MONTH
 *     `theonelanceb_Easy Money Trades.pdf`            a course handout
 *   videos
 *     `HUBS 7⧸10⧸24 M&A Move Dissected.mkv`           M⧸D⧸YY with U+29F8 (a '/' cannot be in a filename)
 *     `ACB Breakout Dissected 4524.mp4`              a COMPACT code, MDYY
 *     `VVOS Deep Dive A Trade or Hindsight 12124.mp4` compact and AMBIGUOUS: 12/1/24 or 1/21/24
 *     `$CRCL 619 Gameplan Prep.mp4`                  MDD with NO year
 *     `Feb ‘24 Top Opps Dissected.webm`               <month> '<yy>, a MONTH
 *     `August-2025-top-opps-dissected.mp4`           <month>-<yyyy>
 *     `..._october2026_w1).mp4`, `...(October2026).mp4`, `..._Jul2026.mp4`
 *     `New Releases The One Lance Bs Magnum Opus(3).mp4`  (3) is a browser download counter, NOT a date
 *     `magnum_opus/24 What is Edge.mp4`              a LESSON NUMBER, not a date
 *
 * A compact code is resolved by enumerating every M|D split and keeping
 * the ones that are real calendar dates. One survivor is a 'day' date;
 * several are recorded as candidates with no date (never guessed).
 */

const fs = require('node:fs');
const path = require('node:path');

const DOCUMENT_EXTENSIONS = new Set(['.pdf']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v']);

const MONTHS = [
  ['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'],
  ['may', 'may'], ['june', 'jun'], ['july', 'jul'], ['august', 'aug'],
  ['september', 'sep', 'sept'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec'],
];
const MONTH_INDEX = new Map();
MONTHS.forEach((names, index) => names.forEach((name) => MONTH_INDEX.set(name, index + 1)));
const MONTH_ALTERNATION = [...MONTH_INDEX.keys()].sort((a, b) => b.length - a.length).join('|');

// Apostrophes the corpus uses before a two-digit year: ' ‘ ’ ´ `
const QUOTE = "['\u2018\u2019\u00b4`]";

/** <month><sep?><yyyy|'yy|yy>, not inside a longer word. */
const MONTH_YEAR = new RegExp(
  `(?<![a-z])(${MONTH_ALTERNATION})(?:[\\s_-]*)(?:(20\\d{2})|${QUOTE}\\s*(\\d{2})|(\\d{2}))(?!\\d)`,
  'i'
);

/** A slash date; U+29F8 (big solidus) and U+2215 stand in for '/'. */
const SLASH_DATE = /(?<!\d)(\d{1,2})[\u29f8\u2215/](\d{1,2})[\u29f8\u2215/](\d{2}|\d{4})(?!\d)/;
const UNDERSCORE_DATE = /(?<!\d)(\d{1,2})_(\d{1,2})_(\d{2}|\d{4})(?!\d)/;
const DASH_DATE = /^(\d{1,2})-(\d{1,2})-(\d{4})(?!\d)/;

/** A browser download counter at the end of a stem: "(3)". */
const COPY_COUNTER = /\s*\(\d{1,2}\)\s*$/;

function pad2(value) {
  return String(value).padStart(2, '0');
}

function fullYear(text) {
  const n = Number(text);
  return text.length === 2 ? 2000 + n : n;
}

function isRealDate(year, month, day) {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function ymd(year, month, day) {
  return `${year}${pad2(month)}${pad2(day)}`;
}

/** The stem of a file name: no extension (doubled ".pdf.pdf" included), no copy counter. */
function fileStem(name) {
  let stem = String(name || '');
  while (/\.(pdf|mp4|mkv|webm|mov|m4v)$/i.test(stem)) stem = stem.replace(/\.[^.]+$/, '');
  return stem.replace(COPY_COUNTER, '').trim();
}

/**
 * The candidates for a compact code: every split of the digits before a
 * two-digit year into a 1-2 digit month and a 1-2 digit day (no leading
 * zero) that is a real calendar date. A three-digit code carries no year
 * and yields month-day candidates `--MMDD`.
 *
 * @param {string} code - 3 to 6 digits
 * @returns {string[]} 'YYYYMMDD' or '--MMDD' strings, sorted
 */
function compactDateCandidates(code) {
  const digits = String(code || '');
  if (!/^\d{3,6}$/.test(digits)) return [];
  const withYear = digits.length >= 4;
  const md = withYear ? digits.slice(0, -2) : digits;
  const year = withYear ? 2000 + Number(digits.slice(-2)) : 2024; // leap-safe stand-in
  const out = new Set();
  for (let cut = 1; cut < md.length; cut += 1) {
    const m = md.slice(0, cut);
    const d = md.slice(cut);
    if (m.length > 2 || d.length > 2 || d.startsWith('0') || m.startsWith('0')) continue;
    const month = Number(m);
    const day = Number(d);
    if (!isRealDate(year, month, day)) continue;
    out.add(withYear ? ymd(year, month, day) : `--${pad2(month)}${pad2(day)}`);
  }
  return [...out].sort();
}

/**
 * The date a file NAME carries.
 *
 * @param {string} name - the base name
 * @param {object} [options]
 * @param {boolean} [options.allowCompact=true] - false for a numbered lesson
 * @returns {{date: string, precision: 'day'|'month'|'', candidates: string[], grammar: string, week: number|null}}
 */
function parseNameDate(name, options = {}) {
  const allowCompact = options.allowCompact !== false;
  const stem = fileStem(name);
  const none = { candidates: [], date: '', grammar: '', precision: '', week: null };

  let match = SLASH_DATE.exec(stem);
  if (match) {
    const [, m, d, y] = match;
    const year = fullYear(y);
    if (isRealDate(year, Number(m), Number(d))) {
      return { ...none, date: ymd(year, Number(m), Number(d)), grammar: 'slash', precision: 'day' };
    }
  }
  match = UNDERSCORE_DATE.exec(stem);
  if (match) {
    const [, m, d, y] = match;
    const year = fullYear(y);
    if (isRealDate(year, Number(m), Number(d))) {
      return { ...none, date: ymd(year, Number(m), Number(d)), grammar: 'underscore', precision: 'day' };
    }
  }
  match = DASH_DATE.exec(stem);
  if (match) {
    const [, m, d, y] = match;
    if (isRealDate(Number(y), Number(m), Number(d))) {
      return { ...none, date: ymd(Number(y), Number(m), Number(d)), grammar: 'dash', precision: 'day' };
    }
  }
  match = MONTH_YEAR.exec(stem);
  if (match) {
    const month = MONTH_INDEX.get(match[1].toLowerCase());
    const year = match[2] ? Number(match[2]) : 2000 + Number(match[3] || match[4]);
    const weekMatch = /_w(\d)\b/i.exec(stem);
    return {
      ...none,
      date: `${year}${pad2(month)}`,
      grammar: 'month_year',
      precision: 'month',
      week: weekMatch ? Number(weekMatch[1]) : null,
    };
  }
  if (allowCompact) {
    const tokens = stem.match(/(?<![\d.])\d{3,6}(?![\d.])/g) || [];
    for (const token of tokens) {
      const candidates = compactDateCandidates(token);
      if (candidates.length === 0) continue;
      if (candidates.length === 1 && /^\d{8}$/.test(candidates[0])) {
        return { ...none, candidates, date: candidates[0], grammar: 'compact', precision: 'day' };
      }
      return { ...none, candidates, grammar: 'compact', precision: '' };
    }
  }
  return none;
}

/**
 * What a document IS, from its name and folder.
 *
 * @param {string} relPath - relative to the corpus root
 * @returns {string} one of the channel's DOCUMENT_KINDS
 */
function classifyDocument(relPath) {
  const name = path.basename(relPath);
  if (/^daily report card\b/i.test(name) || /^drc\b/i.test(name)) return 'report_card';
  if (DASH_DATE.test(name)) return 'case_notes';
  if (/top[-\s]?opps/i.test(name)) return 'top_opps';
  if (/^theonelanceb_/i.test(name)) return 'handout';
  if (/\b(bloomberg|reuters|wsj|wall street journal|financial times|barron'?s)\b/i.test(name)) {
    return 'third_party';
  }
  return 'unknown';
}

/**
 * What a video IS, from its name and folder.
 *
 * @param {string} relPath
 * @returns {{kind: string, lessonNumber: number|null}}
 */
function classifyVideo(relPath) {
  const name = fileStem(path.basename(relPath));
  const folder = path.dirname(relPath).split(/[\\/]/)[0].toLowerCase();
  const lesson = /^(\d{1,3})\s/.exec(name);
  if (folder === 'magnum_opus' && lesson) {
    return { kind: 'course_lesson', lessonNumber: Number(lesson[1]) };
  }
  const lower = name.toLowerCase();
  let kind = 'lesson';
  if (/top opps strategies/.test(lower)) kind = 'strategies';
  else if (/top[-\s]?opps/.test(lower)) kind = 'top_opps';
  else if (/timely market prep|gameplan prep/.test(lower)) kind = 'market_prep';
  else if (/new releases/.test(lower)) kind = 'new_release';
  else if (/\bama\b|community|\btalk\b|charity trade review/.test(lower)) kind = 'stream';
  else if (/^case stud/.test(lower)) kind = 'lesson';
  else if (/dissected|trade review|follow-up|deep dive|debate|comparison|thoughts ahead|hindsight/.test(lower)) {
    kind = 'trade_review';
  }
  return { kind, lessonNumber: null };
}

/**
 * The title with every date token, counter and extension removed: the
 * key that two copies of one recording share.
 *
 * @param {string} name
 * @returns {string}
 */
function normalizedTitle(name) {
  return fileStem(name)
    .replace(new RegExp(MONTH_YEAR.source, 'gi'), ' ')
    .replace(new RegExp(SLASH_DATE.source, 'g'), ' ')
    .replace(/_w\d\b/gi, ' ')
    .replace(/(?<![\d.])\d{3,6}(?![\d.])/g, ' ')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Do two dates allow the same recording? An empty date allows anything. */
function datesCompatible(a, b) {
  if (!a || !b) return true;
  const n = Math.min(a.length, b.length);
  return a.slice(0, n) === b.slice(0, n);
}

/**
 * Group copies of the same recording and pick the canonical one.
 *
 * Two videos are copies when they are the same kind (or share a
 * normalized title), their dates are compatible, and their durations
 * agree to 2 % (or 10 s). The canonical copy is the one with the most
 * pixels, then an .mp4, then the shorter path.
 *
 * @param {Array<{video_id: string, kind: string, rel_path: string,
 *   session_date: string, duration_sec: number, width: number, height: number,
 *   fingerprint?: string}>} videos
 * @returns {Map<string, {duplicateOf: string, how: 'identical'|'same_content'}>}
 *   keyed by the NON-canonical video ids
 */
function findDuplicates(videos) {
  const list = (videos || []).filter((v) => Number(v.duration_sec) > 0);
  const parent = new Map(list.map((v) => [v.video_id, v.video_id]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    parent.set(id, root);
    return root;
  };
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      const sameTitle = normalizedTitle(path.basename(a.rel_path)) === normalizedTitle(path.basename(b.rel_path));
      if (!(sameTitle || a.kind === b.kind)) continue;
      if (!datesCompatible(a.session_date, b.session_date)) continue;
      if (!sameTitle && !(a.session_date && b.session_date)) continue; // kind alone needs real dates
      const tolerance = Math.max(10, 0.02 * Math.max(a.duration_sec, b.duration_sec));
      if (Math.abs(a.duration_sec - b.duration_sec) > tolerance) continue;
      parent.set(find(a.video_id), find(b.video_id));
    }
  }
  const groups = new Map();
  for (const v of list) {
    const root = find(v.video_id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(v);
  }
  const out = new Map();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const ranked = [...members].sort((x, y) => (
      (y.width * y.height) - (x.width * x.height)
      || Number(/\.mp4$/i.test(y.rel_path)) - Number(/\.mp4$/i.test(x.rel_path))
      || x.rel_path.length - y.rel_path.length
      || x.rel_path.localeCompare(y.rel_path)
    ));
    const canonical = ranked[0];
    for (const other of ranked.slice(1)) {
      const identical = Boolean(other.fingerprint) && other.fingerprint === canonical.fingerprint;
      out.set(other.video_id, { duplicateOf: canonical.video_id, how: identical ? 'identical' : 'same_content' });
    }
  }
  return out;
}

/**
 * Walk the corpus. Every sub-folder is read, `_watched` included: the
 * name records the owner's progress, not a different kind of content.
 *
 * @param {string} sourceDir
 * @returns {{documents: object[], videos: object[], skipped: object[]}}
 */
function listCorpus(sourceDir) {
  const documents = [];
  const videos = [];
  const skipped = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const rel = path.relative(sourceDir, full).split(path.sep).join('/');
      const ext = path.extname(entry.name).toLowerCase();
      const stat = fs.statSync(full);
      const record = { bytes: stat.size, full_path: full, mtime_ms: Math.round(stat.mtimeMs), name: entry.name, rel_path: rel };
      if (DOCUMENT_EXTENSIONS.has(ext)) documents.push(record);
      else if (VIDEO_EXTENSIONS.has(ext)) videos.push(record);
      else skipped.push(record);
    }
  };
  walk(sourceDir);
  const byPath = (a, b) => a.rel_path.localeCompare(b.rel_path);
  return { documents: documents.sort(byPath), skipped: skipped.sort(byPath), videos: videos.sort(byPath) };
}

module.exports = {
  classifyDocument,
  classifyVideo,
  compactDateCandidates,
  datesCompatible,
  fileStem,
  findDuplicates,
  listCorpus,
  normalizedTitle,
  parseNameDate,
};
