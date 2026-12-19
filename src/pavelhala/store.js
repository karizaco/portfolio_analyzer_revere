'use strict';

const { ensureDerivedTable } = require('../db/derivedStore');
const { PARSER_VERSION, RESEARCH_URL } = require('./source');
const { extractArticleReadings } = require('./articleReadings');

const RUN_SCHEMA = `CREATE TABLE IF NOT EXISTS pavelhala_research_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  articles_listed INTEGER NOT NULL DEFAULT 0,
  articles_saved INTEGER NOT NULL DEFAULT 0,
  details_fetched INTEGER NOT NULL DEFAULT 0,
  details_failed INTEGER NOT NULL DEFAULT 0,
  readings_extracted INTEGER NOT NULL DEFAULT 0,
  last_page INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  error_text TEXT NOT NULL DEFAULT '',
  parser_version TEXT NOT NULL
);

`;

const ARTICLE_SCHEMA = `CREATE TABLE IF NOT EXISTS pavelhala_articles (
  article_id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  article_url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '{}',
  public_text TEXT NOT NULL DEFAULT '',
  text_sha256 TEXT NOT NULL DEFAULT '',
  detail_status TEXT NOT NULL DEFAULT 'not_fetched',
  access_status TEXT NOT NULL DEFAULT 'not_fetched',
  paywall_gate INTEGER NOT NULL DEFAULT 0,
  chart_image_count INTEGER NOT NULL DEFAULT 0,
  image_alt_json TEXT NOT NULL DEFAULT '[]',
  detail_error TEXT NOT NULL DEFAULT '',
  listing_page INTEGER NOT NULL DEFAULT 0,
  first_seen_run_id INTEGER NOT NULL,
  last_seen_run_id INTEGER NOT NULL,
  fetched_at TEXT NOT NULL,
  parser_version TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pavelhala_articles_date
  ON pavelhala_articles(date, article_id);
CREATE INDEX IF NOT EXISTS idx_pavelhala_articles_detail
  ON pavelhala_articles(detail_status, date);`;

const READINGS_SCHEMA = `CREATE TABLE IF NOT EXISTS pavelhala_article_readings (
  reading_key TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  article_date TEXT NOT NULL,
  sentence_index INTEGER NOT NULL,
  subject TEXT NOT NULL,
  subject_kind TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('bullish', 'bearish', 'neutral', 'mixed')),
  reading_kind TEXT NOT NULL CHECK (reading_kind IN ('explicit_stance', 'model_reading', 'forecast', 'risk_assessment')),
  claim_timing TEXT NOT NULL CHECK (claim_timing IN ('current', 'reported', 'retrospective', 'forward', 'conditional')),
  horizon_text TEXT NOT NULL DEFAULT '',
  evidence_text TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pavelhala_article_readings_date
  ON pavelhala_article_readings(article_date, subject, direction);
CREATE INDEX IF NOT EXISTS idx_pavelhala_article_readings_article
  ON pavelhala_article_readings(article_id);`;

function ensureSchema(db) {
  const home = ensureDerivedTable(db, 'pavelhala_research_runs', RUN_SCHEMA);
  const runColumns = db.prepare(`PRAGMA ${home}.table_info(pavelhala_research_runs)`).all();
  if (!runColumns.some((column) => column.name === 'readings_extracted')) {
    db.exec(`ALTER TABLE ${scope(home)}pavelhala_research_runs
      ADD COLUMN readings_extracted INTEGER NOT NULL DEFAULT 0`);
  }
  ensureDerivedTable(db, 'pavelhala_articles', ARTICLE_SCHEMA);
  ensureDerivedTable(db, 'pavelhala_article_readings', READINGS_SCHEMA);
  return home;
}

function scope(home) {
  return home ? `${home}.` : '';
}

function articleUrl(articleId, slug) {
  return `${RESEARCH_URL}/en/${encodeURIComponent(String(articleId))}/${encodeURIComponent(String(slug))}`;
}

function beginResearchRun(db, startedAt = new Date().toISOString()) {
  const home = ensureSchema(db);
  const result = db.prepare(`
    INSERT INTO ${scope(home)}pavelhala_research_runs (started_at, parser_version)
    VALUES (?, ?)
  `).run(startedAt, PARSER_VERSION);
  return Number(result.lastInsertRowid);
}

function saveResearchPage(db, pageArticles, runId, fetchedAt = new Date().toISOString()) {
  const home = ensureSchema(db);
  const table = `${scope(home)}pavelhala_articles`;
  const readingsTable = `${scope(home)}pavelhala_article_readings`;
  const upsert = db.prepare(`
    INSERT INTO ${table} (
      article_id, date, title, slug, article_url, description, tags_json,
      public_text, text_sha256, detail_status, access_status, paywall_gate,
      chart_image_count, image_alt_json, detail_error, listing_page,
      first_seen_run_id, last_seen_run_id, fetched_at, parser_version
    ) VALUES (
      @article_id, @date, @title, @slug, @article_url, @description, @tags_json,
      @public_text, @text_sha256, @detail_status, @access_status, @paywall_gate,
      @chart_image_count, @image_alt_json, @detail_error, @listing_page,
      @run_id, @run_id, @fetched_at, @parser_version
    )
    ON CONFLICT(article_id) DO UPDATE SET
      date = excluded.date,
      title = excluded.title,
      slug = excluded.slug,
      article_url = excluded.article_url,
      description = excluded.description,
      tags_json = excluded.tags_json,
      public_text = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.public_text ELSE public_text END,
      text_sha256 = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.text_sha256 ELSE text_sha256 END,
      detail_status = CASE WHEN excluded.detail_status IN ('public', 'paywalled', 'error')
        THEN excluded.detail_status ELSE detail_status END,
      access_status = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.access_status ELSE access_status END,
      paywall_gate = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.paywall_gate ELSE paywall_gate END,
      chart_image_count = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.chart_image_count ELSE chart_image_count END,
      image_alt_json = CASE WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN excluded.image_alt_json ELSE image_alt_json END,
      detail_error = CASE WHEN excluded.detail_status = 'error'
        THEN excluded.detail_error WHEN excluded.detail_status IN ('public', 'paywalled')
        THEN '' ELSE detail_error END,
      listing_page = excluded.listing_page,
      last_seen_run_id = excluded.last_seen_run_id,
      fetched_at = excluded.fetched_at,
      parser_version = excluded.parser_version
  `);
  const deleteReadings = db.prepare(`DELETE FROM ${readingsTable} WHERE article_id = ?`);
  const insertReading = db.prepare(`
    INSERT INTO ${readingsTable} (
      reading_key, article_id, article_date, sentence_index, subject, subject_kind,
      direction, reading_kind, claim_timing, horizon_text, evidence_text, parser_version
    ) VALUES (
      @reading_key, @article_id, @article_date, @sentence_index, @subject, @subject_kind,
      @direction, @reading_kind, @claim_timing, @horizon_text, @evidence_text, @parser_version
    )
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const article of pageArticles || []) {
      const { readings: suppliedReadings, ...articleRow } = article;
      const detailStatus = ['public', 'paywalled', 'error'].includes(article.detail_status)
        ? article.detail_status : 'not_fetched';
      upsert.run({
        ...articleRow,
        article_url: articleUrl(article.article_id, article.slug),
        public_text: article.public_text || '',
        text_sha256: article.text_sha256 || '',
        detail_status: detailStatus,
        access_status: article.access_status || 'not_fetched',
        paywall_gate: Number(article.paywall_gate || 0),
        chart_image_count: Number(article.chart_image_count || 0),
        image_alt_json: article.image_alt_json || '[]',
        detail_error: String(article.detail_error || '').slice(0, 1000),
        run_id: Number(runId),
        fetched_at: fetchedAt,
        parser_version: PARSER_VERSION,
      });
      if (detailStatus === 'public' || detailStatus === 'paywalled') {
        deleteReadings.run(article.article_id);
        const readings = Array.isArray(suppliedReadings) ? suppliedReadings : extractArticleReadings(article);
        for (const reading of readings) insertReading.run(reading);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return (pageArticles || []).length;
}

function finishResearchRun(db, runId, result) {
  const home = ensureSchema(db);
  db.prepare(`
    UPDATE ${scope(home)}pavelhala_research_runs SET
      completed_at = @completed_at,
      status = @status,
      pages_fetched = @pages_fetched,
      articles_listed = @articles_listed,
      articles_saved = @articles_saved,
      details_fetched = @details_fetched,
      details_failed = @details_failed,
      readings_extracted = @readings_extracted,
      last_page = @last_page,
      truncated = @truncated,
      error_text = @error_text
    WHERE id = @id
  `).run({
    id: Number(runId),
    completed_at: result.completed_at || new Date().toISOString(),
    status: result.status || 'completed',
    pages_fetched: Number(result.pages_fetched || 0),
    articles_listed: Number(result.articles_listed || 0),
    articles_saved: Number(result.articles_saved || 0),
    details_fetched: Number(result.details_fetched || 0),
    details_failed: Number(result.details_failed || 0),
    readings_extracted: Number(result.readings_extracted || 0),
    last_page: Number(result.last_page || 0),
    truncated: result.truncated ? 1 : 0,
    error_text: String(result.error_text || '').slice(0, 2000),
  });
}

module.exports = {
  RUN_SCHEMA,
  ARTICLE_SCHEMA,
  READINGS_SCHEMA,
  articleUrl,
  beginResearchRun,
  ensureSchema,
  finishResearchRun,
  saveResearchPage,
};
