'use strict';

/**
 * One writer for seekingalpha_articles, so a new column cannot be stored by
 * the fetch and forgotten by the rescan.
 *
 * Bodies stay empty in the catalog. The words live in
 * data/seekingalpha/articles/<sa_id>.json.
 */

const { ensureSeekingAlphaSchema } = require('./catalogSchema');

const UPSERT_SQL = `
  INSERT INTO seekingalpha_articles (
    sa_id, content_type, title, url, author_name, author_id,
    publish_at, publish_date, symbol, tickers,
    is_paywalled, is_locked_pro, summary_text, body_html, body_text, body_chars,
    raw_path, fetched_at, parser_version,
    author_slug, last_modified, is_exclusive, is_transcript, is_mpw_locked,
    sentiment_type, sentiment_at, summary_bullets, themes,
    primary_company, primary_exchange
  ) VALUES (
    @sa_id, @content_type, @title, @url, @author_name, @author_id,
    @publish_at, @publish_date, @symbol, @tickers,
    @is_paywalled, @is_locked_pro, @summary_text, @body_html, @body_text, @body_chars,
    @raw_path, @fetched_at, @parser_version,
    @author_slug, @last_modified, @is_exclusive, @is_transcript, @is_mpw_locked,
    @sentiment_type, @sentiment_at, @summary_bullets, @themes,
    @primary_company, @primary_exchange
  )
  ON CONFLICT(sa_id) DO UPDATE SET
    content_type=excluded.content_type,
    title=excluded.title,
    url=excluded.url,
    author_name=excluded.author_name,
    author_id=excluded.author_id,
    publish_at=excluded.publish_at,
    publish_date=excluded.publish_date,
    symbol=excluded.symbol,
    tickers=excluded.tickers,
    is_paywalled=excluded.is_paywalled,
    is_locked_pro=excluded.is_locked_pro,
    body_html=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_html ELSE seekingalpha_articles.body_html END,
    body_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_text ELSE seekingalpha_articles.body_text END,
    body_chars=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_chars ELSE seekingalpha_articles.body_chars END,
    summary_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.summary_text ELSE seekingalpha_articles.summary_text END,
    raw_path=excluded.raw_path,
    fetched_at=excluded.fetched_at,
    parser_version=excluded.parser_version,
    author_slug=CASE WHEN excluded.author_slug != '' THEN excluded.author_slug ELSE seekingalpha_articles.author_slug END,
    last_modified=CASE WHEN excluded.last_modified != '' THEN excluded.last_modified ELSE seekingalpha_articles.last_modified END,
    is_exclusive=excluded.is_exclusive,
    is_transcript=excluded.is_transcript,
    is_mpw_locked=excluded.is_mpw_locked,
    sentiment_type=CASE WHEN excluded.sentiment_type != '' THEN excluded.sentiment_type ELSE seekingalpha_articles.sentiment_type END,
    sentiment_at=CASE WHEN excluded.sentiment_at != '' THEN excluded.sentiment_at ELSE seekingalpha_articles.sentiment_at END,
    summary_bullets=CASE WHEN excluded.summary_bullets != '' THEN excluded.summary_bullets ELSE seekingalpha_articles.summary_bullets END,
    themes=CASE WHEN excluded.themes != '' THEN excluded.themes ELSE seekingalpha_articles.themes END,
    primary_company=CASE WHEN excluded.primary_company != '' THEN excluded.primary_company ELSE seekingalpha_articles.primary_company END,
    primary_exchange=CASE WHEN excluded.primary_exchange != '' THEN excluded.primary_exchange ELSE seekingalpha_articles.primary_exchange END
`;

const TICKER_SQL = `
  INSERT INTO seekingalpha_article_tickers (sa_id, symbol, role, company, exchange, is_defunct)
  VALUES (@sa_id, @symbol, @role, @company, @exchange, @is_defunct)
  ON CONFLICT(sa_id, symbol, role) DO UPDATE SET
    company=excluded.company,
    exchange=excluded.exchange,
    is_defunct=excluded.is_defunct
`;

function blank(value) {
  return value == null ? '' : String(value);
}

function flag(value) {
  return value ? 1 : 0;
}

/**
 * The catalog row a fetch or a rescan is about to store.
 * Bodies are forced empty: the caller passes body_chars, not the text.
 *
 * @param {object} item
 * @param {object} extras
 */
function articleCatalogParams(item, extras = {}) {
  const tickers = extras.tickers != null
    ? extras.tickers
    : (Array.isArray(item.tickers) ? item.tickers.join('|') : blank(item.tickers));
  return {
    sa_id: blank(item.sa_id),
    content_type: blank(extras.content_type != null ? extras.content_type : item.content_type),
    title: blank(extras.title != null ? extras.title : item.title),
    url: blank(extras.url != null ? extras.url : item.url),
    author_name: blank(item.author_name),
    author_id: blank(item.author_id),
    publish_at: blank(item.publish_at),
    publish_date: blank(extras.publish_date),
    symbol: blank(extras.symbol != null ? extras.symbol : item.symbol),
    tickers: Array.isArray(tickers) ? tickers.join('|') : blank(tickers),
    is_paywalled: flag(item.is_paywalled),
    is_locked_pro: flag(item.is_locked_pro),
    summary_text: blank(extras.summary_text),
    body_html: '',
    body_text: '',
    body_chars: Number(extras.body_chars) || 0,
    raw_path: blank(extras.raw_path),
    fetched_at: blank(extras.fetched_at),
    parser_version: blank(extras.parser_version),
    author_slug: blank(item.author_slug),
    last_modified: blank(item.last_modified),
    is_exclusive: flag(item.is_exclusive),
    is_transcript: flag(item.is_transcript),
    is_mpw_locked: flag(item.is_mpw_locked),
    sentiment_type: blank(item.sentiment_type),
    sentiment_at: blank(item.sentiment_at),
    summary_bullets: blank(item.summary_bullets),
    themes: blank(item.themes),
    primary_company: blank(item.primary_company),
    primary_exchange: blank(item.primary_exchange),
    ticker_tags: Array.isArray(item.ticker_tags) ? item.ticker_tags : [],
  };
}

function prepareArticleWriter(db) {
  ensureSeekingAlphaSchema(db);
  const upsert = db.prepare(UPSERT_SQL);
  const upsertTicker = db.prepare(TICKER_SQL);
  return {
    run(params) {
      const { ticker_tags: tags, ...row } = params;
      upsert.run(row);
      for (const tag of tags || []) {
        const symbol = blank(tag.symbol).toUpperCase();
        if (!symbol) continue;
        upsertTicker.run({
          sa_id: params.sa_id,
          symbol,
          role: blank(tag.role),
          company: blank(tag.company),
          exchange: blank(tag.exchange),
          is_defunct: flag(tag.is_defunct),
        });
      }
    },
  };
}

module.exports = {
  articleCatalogParams,
  prepareArticleWriter,
};
