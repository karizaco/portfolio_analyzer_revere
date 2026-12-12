-- The Seeking Alpha index, in its OWN database: data/seekingalpha/catalog.sqlite.
-- It used to live in the catalog (state.sqlite), which two computers write;
-- git cannot merge a SQLite file, so every merge dropped one side's rows.
-- Only the Seeking Alpha crawl writes this file. src/seekingalpha/catalogDb.js
-- opens it and applies this schema.

-- Seeking Alpha --------------------------------------------------------------
-- Index only. The article text is tracked JSON under
-- data/seekingalpha/articles/<sa_id>.json, the same split transcripts use:
-- the words are files, the catalog keeps a pointer. body_html and body_text
-- stay in the table so old upserts still parse, and writers must store them
-- empty. Filling them grows state.sqlite toward GitHub's 100 MB refusal.
CREATE TABLE IF NOT EXISTS seekingalpha_articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sa_id TEXT NOT NULL,
    -- news | article (analysis)
    content_type TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    author_name TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL DEFAULT '',
    publish_at TEXT NOT NULL DEFAULT '',
    publish_date TEXT NOT NULL DEFAULT '',
    -- primary symbol this row was fetched under
    symbol TEXT NOT NULL DEFAULT '',
    -- all tickers named on the article, pipe-separated
    tickers TEXT NOT NULL DEFAULT '',
    is_paywalled INTEGER NOT NULL DEFAULT 0,
    is_locked_pro INTEGER NOT NULL DEFAULT 0,
    summary_text TEXT NOT NULL DEFAULT '',
    body_html TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL DEFAULT '',
    body_chars INTEGER NOT NULL DEFAULT 0,
    raw_path TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    author_slug TEXT NOT NULL DEFAULT '',
    last_modified TEXT NOT NULL DEFAULT '',
    is_exclusive INTEGER NOT NULL DEFAULT 0,
    is_transcript INTEGER NOT NULL DEFAULT 0,
    is_mpw_locked INTEGER NOT NULL DEFAULT 0,
    -- bullish | bearish | neutral, from include=sentiments. Not a price target.
    sentiment_type TEXT NOT NULL DEFAULT '',
    sentiment_at TEXT NOT NULL DEFAULT '',
    -- Author's own summary bullets, newline-joined. Targets live in this prose.
    summary_bullets TEXT NOT NULL DEFAULT '',
    -- Theme slugs, pipe-separated (upgrade, deep-value, spin-off).
    themes TEXT NOT NULL DEFAULT '',
    primary_company TEXT NOT NULL DEFAULT '',
    primary_exchange TEXT NOT NULL DEFAULT '',
    UNIQUE(sa_id)
);

CREATE INDEX IF NOT EXISTS idx_sa_articles_symbol_date
    ON seekingalpha_articles(symbol, publish_date);
CREATE INDEX IF NOT EXISTS idx_sa_articles_date
    ON seekingalpha_articles(publish_date);

-- The sentiment index is created by ensureSeekingAlphaSchema, after the
-- column exists. Creating it here fails on a catalog that predates the column.

-- Ticker tags named on the article. A pipe of symbols drops the exchange
-- and the defunct flag, which is how a dead slug gets treated as live.
CREATE TABLE IF NOT EXISTS seekingalpha_article_tickers (
    sa_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    exchange TEXT NOT NULL DEFAULT '',
    is_defunct INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sa_id, symbol, role)
);
