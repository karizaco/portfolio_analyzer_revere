'use strict';

/**
 * The Telegram rows, and how they are written.
 *
 * THE LAYERS
 *
 *   telegram_channels  the CATALOGUE: what the channel is and how much of
 *                      it has been seen. It lives in the catalog database
 *                      (data/video_pipeline/state.sqlite) with the other
 *                      catalogues, because it describes the SOURCE.
 *   telegram_posts     the INGESTED layer: what each post said, verbatim.
 *                      Also in the catalog, beside the messages.
 *   telegram_signals   the INTERPRETATION: the calls the posts make. These
 *   telegram_readings  are DERIVED, so they are rebuilt by the extractor
 *                      and can be dropped and re-made at any time.
 *
 * WHY THE POSTS ARE NEVER REWRITTEN
 *
 * A post's text does not change, so re-fetching it must not change what is
 * stored. Only what grows -- the view count -- is updated, and the time the
 * post was first seen is kept. A row that could be rewritten by a re-fetch
 * could not be trusted as evidence.
 */

const { CATALOG_DB_PATH, openCatalog: openSharedCatalog } = require('../db/catalog');

/**
 * Open the catalog with the Telegram tables in it.
 *
 * The opening itself is shared (src/db/catalog.js): the catalog schema is
 * executed on every open and the derived file is attached, so the
 * interpretations live beside the catalogue without any tool's SQL
 * changing.
 *
 * @param {object} [options]
 * @param {string} [options.path] - another catalog
 * @param {boolean} [options.readOnly] - do not rewrite the derived schema
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openCatalog(options = {}) {
  return openSharedCatalog(options);
}

/**
 * Write the catalogue row of a channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} channel
 * @returns {void}
 */
function saveChannel(db, channel) {
  db.prepare(`
    INSERT INTO telegram_channels (
      handle, title, kind, language, description, subscribers, source_url,
      first_message_id, last_message_id, first_post_at, last_post_at,
      posts_seen, status, status_reason, last_fetch_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(handle) DO UPDATE SET
      title = excluded.title,
      kind = excluded.kind,
      language = excluded.language,
      description = excluded.description,
      subscribers = excluded.subscribers,
      source_url = excluded.source_url,
      first_message_id = excluded.first_message_id,
      last_message_id = excluded.last_message_id,
      first_post_at = excluded.first_post_at,
      last_post_at = excluded.last_post_at,
      posts_seen = excluded.posts_seen,
      status = excluded.status,
      status_reason = excluded.status_reason,
      last_fetch_at = excluded.last_fetch_at
  `).run(
    channel.handle,
    channel.title || '',
    channel.kind || '',
    channel.language || '',
    channel.description || '',
    channel.subscribers ?? null,
    channel.source_url || '',
    channel.first_message_id ?? null,
    channel.last_message_id ?? null,
    channel.first_post_at || '',
    channel.last_post_at || '',
    channel.posts_seen || 0,
    channel.status || 'pending',
    channel.status_reason || '',
    channel.last_fetch_at || '',
  );
}

/**
 * Write the posts of a channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object[]} posts
 * @param {string} observedAt - when the fetch happened
 * @returns {number} how many rows changed
 */
function savePosts(db, posts, observedAt) {
  const insert = db.prepare(`
    INSERT INTO telegram_posts (
      channel_handle, message_id, published_at, published_date, author_name,
      text, views, forwarded, post_url, evidence_text, first_observed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_handle, message_id) DO UPDATE SET
      views = excluded.views
  `);
  let changes = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const post of posts || []) {
      const result = insert.run(
        post.handle,
        post.message_id,
        post.published_at || '',
        post.published_date || '',
        post.author_name || '',
        post.text || '',
        post.views ?? null,
        post.forwarded ? 1 : 0,
        post.post_url || '',
        post.evidence_text || post.text || '',
        observedAt,
      );
      changes += Number(result.changes || 0);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return changes;
}

/**
 * Replace the signals of a channel.
 *
 * A re-run REPLACES: a parser that no longer finds a call must not leave
 * the old row behind, or the report keeps scoring a call the parser has
 * stopped reading.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} channelHandle
 * @param {object[]} signals
 * @returns {number} how many rows were written
 */
function replaceSignals(db, channelHandle, signals) {
  db.prepare('DELETE FROM telegram_signals WHERE channel_handle = ?').run(channelHandle);
  const insert = db.prepare(`
    INSERT INTO telegram_signals (
      parser_version, channel_handle, message_id, posted_at, posted_date,
      ticker, quote, symbol_kind, explicit_symbol, action, bias,
      confidence_score, entry_price, target_price_low, target_price_high,
      stop_price, leverage, conditional, claim_kind, evidence_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of signals || []) {
      insert.run(
        row.parser_version,
        channelHandle,
        row.message_id,
        row.posted_at || '',
        row.posted_date || '',
        row.ticker,
        row.quote || '',
        row.symbol_kind || '',
        row.explicit_symbol ? 1 : 0,
        row.action || '',
        row.bias || 'neutral',
        row.confidence_score ?? null,
        row.entry_price ?? null,
        row.target_price_low ?? null,
        row.target_price_high ?? null,
        row.stop_price ?? null,
        row.leverage ?? null,
        row.conditional ? 1 : 0,
        row.claim_kind || 'forward',
        row.evidence_text || '',
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return (signals || []).length;
}

/**
 * Replace the readings of a channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} channelHandle
 * @param {object[]} readings
 * @returns {number}
 */
function replaceReadings(db, channelHandle, readings) {
  db.prepare('DELETE FROM telegram_readings WHERE channel_handle = ?').run(channelHandle);
  const insert = db.prepare(`
    INSERT INTO telegram_readings (
      parser_version, channel_handle, message_id, posted_at, posted_date,
      subject, label, scale, value, stance, evidence_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of readings || []) {
      insert.run(
        row.parser_version,
        channelHandle,
        row.message_id,
        row.posted_at || '',
        row.posted_date || '',
        row.subject,
        row.label || '',
        row.scale || '',
        row.value ?? null,
        row.stance || 'neutral',
        row.evidence_text || '',
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return (readings || []).length;
}

module.exports = {
  CATALOG_DB_PATH,
  openCatalog,
  replaceReadings,
  replaceSignals,
  saveChannel,
  savePosts,
};


