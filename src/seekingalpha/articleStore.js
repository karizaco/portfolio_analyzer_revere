'use strict';

/**
 * Seeking Alpha article bodies.
 *
 * The text does not live in state.sqlite. That file is the catalog, and
 * GitHub refuses a push of a file over 100 MB (it warns at 50, and
 * test/catalogSizeGuard.test.js budgets the catalog at 60). Transcripts
 * already work this way: the words are tracked JSON under
 * data/video_pipeline/transcripts/, and the catalog keeps a pointer.
 *
 * One file per article, data/seekingalpha/articles/<sa_id>.json. The
 * catalog row keeps the index (symbol, title, body_chars, raw_path) and
 * stores empty body_html / body_text so a later upsert cannot refill the
 * catalog. derived.sqlite is the wrong home: it is already against the
 * same 60 MB budget, and article text is source content, not an
 * interpretation.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'data', 'seekingalpha', 'articles');

function articleFile(saId) {
  return path.join(DIR, `${String(saId)}.json`);
}

function relPath(saId) {
  return path.join('data', 'seekingalpha', 'articles', `${String(saId)}.json`);
}

/**
 * Write the body and return the repo-relative path the catalog should store.
 *
 * @param {string} saId
 * @param {string} bodyHtml
 * @param {string} bodyText
 * @returns {string}
 */
function writeArticle(saId, bodyHtml, bodyText) {
  fs.mkdirSync(DIR, { recursive: true });
  const text = String(bodyText || '');
  const html = String(bodyHtml || '');
  fs.writeFileSync(articleFile(saId), JSON.stringify({
    sa_id: String(saId),
    body_html: html,
    body_text: text,
    body_chars: text.length,
  }));
  return relPath(saId);
}

/**
 * @param {string} saId
 * @returns {{sa_id: string, body_html: string, body_text: string, body_chars: number}|null}
 */
function readArticle(saId) {
  const file = articleFile(saId);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Body text for a catalog row. The column is empty after the split; the
 * file is the source.
 *
 * @param {{sa_id?: string, body_text?: string}} row
 * @returns {string}
 */
function bodyTextOf(row) {
  if (row && row.body_text) return String(row.body_text);
  const art = row && row.sa_id ? readArticle(row.sa_id) : null;
  return art && art.body_text ? String(art.body_text) : '';
}

function deleteArticle(saId) {
  const file = articleFile(saId);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

module.exports = {
  DIR,
  writeArticle,
  readArticle,
  bodyTextOf,
  deleteArticle,
  relPath,
};
