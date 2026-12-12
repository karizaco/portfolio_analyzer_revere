'use strict';

/**
 * The Lance Breitstein source's identity.
 *
 * WHAT THIS SOURCE IS
 *
 * Lance Breitstein ("theonelanceb") is a former prop trader who sells a
 * course, "The One Lance B's Magnum Opus". The corpus is a local folder of
 * course videos, monthly "Top Opps Dissected" reviews, market-prep clips,
 * and -- the part with the most structure -- 187 of his own "Daily Report
 * Cards" from 2018-2020: a dated header (`date | grade | P&L`), his goal,
 * a per-segment grade table, and per-trade P&L blocks (`DXC: +$80k`).
 *
 * WHY A LOCAL FOLDER
 *
 * The course is paid. The folder is the only copy and it lives outside
 * the repository, so the derived records are committed and the media
 * never is (the same arrangement as Komar and O'Connell). Stored paths are
 * RELATIVE to the corpus root.
 *
 * THE RULES THIS MODULE ENCODES
 *
 *   1. The catalog id is namespaced: `lanceb_doc_<kind>_<key>` and
 *      `lanceb_vid_<kind>_<key>`, so it can never collide with another
 *      source's ids or with each other.
 *   2. The filename is a HINT for the date, never the authority. A report
 *      card's own header carries its date; a video's date will come from
 *      the thinkorswim top bar on screen (a later phase).
 *   3. A date carries a precision: 'day', 'month', or '' (unknown or
 *      ambiguous). `12124` is 12/1/24 OR 1/21/24, and both are Sundays, so
 *      it is recorded as ambiguous with its candidates, never guessed.
 */

/** The logical source name. */
const LANCEB_SOURCE = 'lancebreitstein';

/** The human label, for reports. */
const LANCEB_LABEL = "Lance Breitstein (The One Lance B's Magnum Opus)";

/** The id prefix, which namespaces this source inside the catalog. */
const LANCEB_ID_PREFIX = 'lanceb_';

/**
 * Where the corpus lives. A property of the machine, not of the source,
 * so `LANCEB_SOURCE_DIR` overrides it.
 */
const DEFAULT_SOURCE_DIR = 'P:\\courses_F\\lanceBreitstein';

/** The kinds of document the corpus holds. */
const DOCUMENT_KINDS = Object.freeze([
  'report_card',  // a Daily Report Card: header, goal, segments, trades
  'case_notes',   // dated case-review notes ("SUNDAY SESSION")
  'top_opps',     // a monthly Top Opps summary sheet
  'handout',      // a course slide deck (mostly images)
  'third_party',  // an article by someone else; never his claim
  'unknown',
]);

/** The kinds of video the corpus holds. */
const VIDEO_KINDS = Object.freeze([
  'top_opps',      // a monthly "Top Opps Dissected" review (hindsight)
  'market_prep',   // "Timely Market Prep" / "Gameplan Prep" (forward-looking)
  'strategies',    // "Top Opps Strategies Real-World Application"
  'new_release',   // "New Releases" drops
  'trade_review',  // a single-move dissection, deep dive or follow-up
  'course_lesson', // a numbered Magnum Opus lesson
  'lesson',        // any other teaching clip
  'stream',        // AMA, community call, outside talk, long review stream
  'unknown',
]);

/**
 * @param {object} [options]
 * @param {string} [options.sourceDir]
 * @returns {string}
 */
function lancebSourceDir(options = {}) {
  const configured = options.sourceDir || process.env.LANCEB_SOURCE_DIR || DEFAULT_SOURCE_DIR;
  return String(configured).trim();
}

/**
 * A name fragment made safe for an id: lower case, [a-z0-9_] runs joined
 * by '-'.
 *
 * @param {string} value
 * @returns {string}
 */
function lancebSlug(value) {
  return String(value == null ? '' : value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildId(entity, kinds, kind, key) {
  const type = String(kind == null ? '' : kind).trim().toLowerCase();
  if (!kinds.includes(type)) {
    throw new Error(`Unknown Lance Breitstein ${entity === 'doc' ? 'document' : 'video'} kind: "${kind}"`);
  }
  const rest = lancebSlug(key);
  if (!rest) throw new Error(`A Lance Breitstein ${entity} id needs a key`);
  return `${LANCEB_ID_PREFIX}${entity}_${type}_${rest}`;
}

/**
 * @param {string} kind - one of DOCUMENT_KINDS
 * @param {string} key
 * @returns {string} e.g. `lanceb_doc_report_card_20180711`
 */
function lancebDocId(kind, key) {
  return buildId('doc', DOCUMENT_KINDS, kind, key);
}

/**
 * @param {string} kind - one of VIDEO_KINDS
 * @param {string} key
 * @returns {string} e.g. `lanceb_vid_top_opps_july-2024-top-opps-dissected`
 */
function lancebVideoId(kind, key) {
  return buildId('vid', VIDEO_KINDS, kind, key);
}

module.exports = {
  DEFAULT_SOURCE_DIR,
  DOCUMENT_KINDS,
  LANCEB_ID_PREFIX,
  LANCEB_LABEL,
  LANCEB_SOURCE,
  VIDEO_KINDS,
  lancebDocId,
  lancebSlug,
  lancebSourceDir,
  lancebVideoId,
};
