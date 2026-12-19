-- Derived tables. Tracked, in data/video_pipeline/derived.sqlite.
--
-- These used to live in state.sqlite. They were split out so neither
-- tracked file approaches GitHub's 100 MB limit. The catalog connection
-- ATTACHes this file (src/db/derivedStore.js), so an unqualified table
-- name still resolves here once the catalog no longer has the table.
--
-- REFERENCES to a catalog table are omitted: SQLite foreign keys do not
-- cross an ATTACH. The writer is what keeps the link honest.
--
-- Do NOT add these CREATE TABLEs back to schema.sql. whiteboard_worker.py
-- executes that file on every open, and an unqualified CREATE lands in
-- the catalog.

-- `transcript_segments` used to be declared here. It is the largest table in
-- the pipeline (698,450 rows, about 98 MB) and it is a CACHE of the transcript
-- JSON under data/video_pipeline/transcripts/ -- so it lives in its own,
-- untracked database file. See data/db/schema_transcript_segments.sql and
-- src/transcript/segmentStore.js: the tools ATTACH that file and their SQL is
-- unchanged, because an unqualified `transcript_segments` resolves to it.

CREATE TABLE IF NOT EXISTS trade_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    transcript_id INTEGER NOT NULL,
    -- The transcript segments this signal was read from. A signal can span
    -- more than one segment, so the span is recorded rather than a single
    -- index.
    segment_start_index INTEGER NOT NULL,
    segment_end_index INTEGER NOT NULL,
    event_time_sec REAL,
    ticker TEXT NOT NULL,
    -- buy / add / sell / trim / short / cover / hold / watch
    action TEXT NOT NULL DEFAULT '',
    -- bullish / bearish / neutral / mixed
    bias TEXT NOT NULL DEFAULT 'neutral'
        CHECK (bias IN ('bullish', 'bearish', 'neutral', 'mixed')),
    confidence_label TEXT NOT NULL DEFAULT '',
    confidence_score REAL,
    entry_price REAL,
    target_price_low REAL,
    target_price_high REAL,
    stop_price REAL,
    -- "today", "swing", "a few weeks" -- the horizon, when it was said.
    horizon_text TEXT NOT NULL DEFAULT '',
    -- A one-line summary of the reason, when one could be extracted.
    rationale TEXT NOT NULL DEFAULT '',
    -- The EXACT transcript text this signal was read from. A signal without
    -- its evidence is not checkable, so this is NOT NULL.
    evidence_text TEXT NOT NULL,
    -- Which extractor version produced this row, so a re-run with a changed
    -- parser can be told apart from the previous one.
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    -- forward | retrospective. A retrospective row is a call being GRADED
    -- ("I was bullish on X last week"), not a call being made, and the
    -- outcome scoring excludes it.
    --
    -- It is declared here AND added at runtime by the extractors
    -- ("ALTER TABLE trade_signals ADD COLUMN claim_kind TEXT"). The
    -- runtime ALTER is what migrated the existing catalogs; declaring it
    -- is what makes a FRESH clone correct -- without this, a fresh
    -- database has no such column until an extractor runs, and every
    -- aggregator query that reads it fails on the first run.
    --
    -- It sits AFTER created_at because that is where the ALTER put it in
    -- the tracked catalog, so a table created from this file has the same
    -- column order as the tracked one.
    claim_kind TEXT NOT NULL DEFAULT 'forward'
);


CREATE INDEX IF NOT EXISTS idx_trade_signals_video ON trade_signals(video_id);

CREATE INDEX IF NOT EXISTS idx_trade_signals_ticker_time
    ON trade_signals(ticker, event_time_sec);

CREATE INDEX IF NOT EXISTS idx_trade_signals_bias ON trade_signals(bias);

CREATE INDEX IF NOT EXISTS idx_trade_signals_parser ON trade_signals(parser_version);


-- The SETUPS the speaker described -------------------------------------
--
-- A setup is NOT a signal. The speaker does not disclose positions; he
-- describes setups and ideas -- "if it holds this level, long". A signal
-- is a trade-shaped sentence with a direction and a price; a setup is
-- the THING he is talking about, which may be talked about for ten
-- minutes, may be revisited, and may end up worked, failed, or
-- invalidated.
--
-- So this table is one row per (video, ticker), and the columns are the
-- lifecycle of that setup:
--
--   state          the state it is IN at the end of the video
--   states         every state it went through, in order
--   mentions       how many times he talked about it
--
-- The STATES are read off the words he uses:
--
--   new           "mam tady novou predikci"
--   running       "predikce bezi" -- still live
--   worked        "predikce vysla"
--   failed        "predikce nevisla"
--   invalidated   "predikce zneplatnena"
--   old           "byla stara" -- being reviewed
--
-- The CERTAINTY is how strongly he said it, and it is a separate scale
-- from the signal's confidence, because it is a different question:
--
--   certain / high / even / conditional / low / unknown
--
-- "conditional" is its own level and not a point between "high" and
-- "low". He says "podmineny long" as his DEFAULT form for a live
-- setup, so a scale that forced it onto that line would have to call it
-- either better or worse than a coin flip, and the corpus does not
-- support either.
CREATE TABLE IF NOT EXISTS sevcik_setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    transcript_id INTEGER NOT NULL,
    ticker TEXT NOT NULL,
    -- The name he SAID, which is not the ticker: "Tesla" for TSLA.
    spoken_name TEXT NOT NULL DEFAULT '',
    -- The state the setup is IN at the end of the video.
    state TEXT NOT NULL DEFAULT 'running'
        CHECK (state IN ('new', 'running', 'worked', 'failed',
                         'invalidated', 'old', 'open')),
    -- Every state it went through, in order, comma-separated.
    states TEXT NOT NULL DEFAULT '',
    -- How many times he talked about the setup.
    mentions INTEGER NOT NULL DEFAULT 0,
    -- The span of transcript segments the setup covers.
    segment_start_index INTEGER NOT NULL DEFAULT 0,
    segment_end_index INTEGER NOT NULL DEFAULT 0,
    event_time_sec REAL,
    -- The certainty scale.
    certainty_level TEXT NOT NULL DEFAULT 'unknown'
        CHECK (certainty_level IN ('certain', 'high', 'even',
                                    'conditional', 'low', 'unknown', 'stated')),
    certainty_confidence REAL,
    -- The word that carried the certainty, verbatim.
    certainty_marker TEXT NOT NULL DEFAULT '',
    -- A probability the speaker stated, when he stated one.
    probability REAL,
    -- He said he does not know the direction.
    direction_uncertain INTEGER NOT NULL DEFAULT 0,
    -- The setup was still live at the end of the video.
    still_running INTEGER NOT NULL DEFAULT 0,
    invalidated INTEGER NOT NULL DEFAULT 0,
    worked INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    -- The exact transcript sentences that mention the setup.
    evidence_text TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    -- Added by the setup extractor after the first schema. A video can hold
    -- the same ticker on more than one row (the segmenter splits a run), so
    -- there is no UNIQUE(video_id, ticker) -- the live table has 117 such
    -- pairs, and a unique constraint would refuse the copy.
    claim_kind TEXT,
    bias TEXT,
    is_prediction INTEGER
);


CREATE INDEX IF NOT EXISTS idx_sevcik_setups_video ON sevcik_setups(video_id);

CREATE INDEX IF NOT EXISTS idx_sevcik_setups_ticker ON sevcik_setups(ticker);

CREATE INDEX IF NOT EXISTS idx_sevcik_setups_state ON sevcik_setups(state);

CREATE INDEX IF NOT EXISTS idx_sevcik_setups_certainty
    ON sevcik_setups(certainty_level);


-- Sevcik TA evaluation feature store ------------------------------------
--
-- One row per scored claim (signal or setup) with event alignment, indicator
-- snapshot at claim time, regime labels, archetype, gap context, and optional
-- R-multiple simulation fields. Rebuilt by tools/analyzeSevcikTa.js.

CREATE TABLE IF NOT EXISTS sevcik_ta_features (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_row_id INTEGER,
    video_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    yahoo_symbol TEXT NOT NULL DEFAULT '',
    bias TEXT NOT NULL DEFAULT '',
    claim_kind TEXT NOT NULL DEFAULT '',
    claim_date TEXT NOT NULL DEFAULT '',
    executable_date TEXT NOT NULL DEFAULT '',
    alignment_confidence TEXT NOT NULL DEFAULT '',
    alignment_rule TEXT NOT NULL DEFAULT '',
    venue TEXT NOT NULL DEFAULT '',
    asof_date TEXT NOT NULL DEFAULT '',
    close REAL,
    rsi14 REAL,
    macd REAL,
    macd_signal REAL,
    macd_hist REAL,
    sma20 REAL,
    sma50 REAL,
    sma200 REAL,
    ema21 REAL,
    atr14 REAL,
    atr_pct REAL,
    bb_mid REAL,
    bb_upper REAL,
    bb_lower REAL,
    bb_bandwidth REAL,
    volume_z20 REAL,
    adx14 REAL,
    bar_count INTEGER NOT NULL DEFAULT 0,
    trend_regime TEXT NOT NULL DEFAULT '',
    vol_regime TEXT NOT NULL DEFAULT '',
    mtf_score REAL,
    mtf_label TEXT NOT NULL DEFAULT '',
    archetype TEXT NOT NULL DEFAULT '',
    gap_talk INTEGER NOT NULL DEFAULT 0,
    linguistic_gap_setup INTEGER,
    market_gap_observed INTEGER,
    real_gap INTEGER,
    has_gap INTEGER,
    gap_pct REAL,
    gap_direction TEXT NOT NULL DEFAULT '',
    gap_filled_5d INTEGER,
    r_multiple REAL,
    r_multiple_clipped REAL,
    mfe_r REAL,
    mae_r REAL,
    exit_reason TEXT NOT NULL DEFAULT '',
    stop_mode TEXT NOT NULL DEFAULT '',
    confidence_band TEXT NOT NULL DEFAULT '',
    hit_1w INTEGER,
    hit_1m INTEGER,
    return_1w REAL,
    return_1m REAL,
    aligned_return_1w REAL,
    aligned_return_1m REAL,
    feature_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(source, video_id, ticker, claim_date, executable_date, bias, source_row_id)
);


CREATE INDEX IF NOT EXISTS idx_sevcik_ta_features_ticker ON sevcik_ta_features(ticker);

CREATE INDEX IF NOT EXISTS idx_sevcik_ta_features_exec ON sevcik_ta_features(executable_date);

CREATE INDEX IF NOT EXISTS idx_sevcik_ta_features_arch ON sevcik_ta_features(archetype);

CREATE INDEX IF NOT EXISTS idx_sevcik_ta_features_trend ON sevcik_ta_features(trend_regime);


CREATE TABLE IF NOT EXISTS asym_articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL UNIQUE,
    -- The overall market assessment. The author calls this "Market
    -- Backdrop" in the current format and "Overall" in the older one.
    backdrop TEXT NOT NULL DEFAULT '',
    -- The index trend. "Overall Trend" now, "Index Trends" before.
    trend TEXT NOT NULL DEFAULT '',
    -- The new-highs/new-lows breadth reading.
    breadth TEXT NOT NULL DEFAULT '',
    -- The up/down momentum reading.
    momentum TEXT NOT NULL DEFAULT '',
    -- The per-cap-size breakdown, as JSON:
    --   {"trend":[{"cap":"Large Cap","state":"mixed"}], ...}
    cap_sizes TEXT NOT NULL DEFAULT '',
    -- The sectors in focus and the ones to avoid, as JSON:
    --   [{"sector":"Technology","tier":"primary","evidence":"..."}]
    sectors TEXT NOT NULL DEFAULT '',
    -- The plan sections, as JSON:
    --   [{"number":1,"title":"Market Posture","state":"...","body":[...]}]
    plan_sections TEXT NOT NULL DEFAULT '',
    -- The conditional scenarios, as JSON.
    scenarios TEXT NOT NULL DEFAULT '',
    -- The Bottom Line paragraph.
    bottom_line TEXT NOT NULL DEFAULT '',
    -- The indices the prose mentions. Context, not calls.
    index_tickers TEXT NOT NULL DEFAULT '',
    -- The parsed narrative paragraphs.
    paragraphs TEXT NOT NULL DEFAULT '',
    -- Which parser version produced this row, so a re-run with a changed
    -- parser can be told apart from the previous one.
    parser_version TEXT NOT NULL DEFAULT '',
    parsed_at TEXT NOT NULL DEFAULT (datetime('now'))
);


CREATE INDEX IF NOT EXISTS idx_asym_articles_backdrop ON asym_articles(backdrop);

CREATE INDEX IF NOT EXISTS idx_asym_articles_trend ON asym_articles(trend);


-- The MEDIA of a post: what was downloaded, and what is known about it.
--
-- This is a separate table from asym_posts rather than more columns there,
-- because asym_posts is the CORPUS -- what the publication published -- and
-- this is the state of the PIPELINE over that corpus. A paid post has a
-- corpus row and no media row, and a post whose media failed to download
-- has both, with the failure recorded here.
--
-- The signed Mux URL is deliberately NOT stored. It carries a token that
-- expires (measured: about 24 hours), so a stored URL would be a stale
-- promise. The URL is resolved at download time from media_upload_id, which
-- is permanent.
CREATE TABLE IF NOT EXISTS asym_media (
    -- The key is (video_id, kind), NOT video_id alone: a post can have BOTH a
    -- 1080p video and a 16 kHz MP3 of its audio, and with video_id alone
    -- the audio download OVERWROTE the video row and orphaned the MP4.
    video_id TEXT NOT NULL,
    -- The Mux media-upload id. The same one asym_posts carries; kept here so
    -- this table can be read on its own.
    media_upload_id TEXT NOT NULL DEFAULT '',
    -- video | audio. The AUDIO-only path keeps a 16 kHz mono MP3 instead
    -- of the 1920x1080 MP4, and the two are different files, so the row
    -- has to say which one it is holding.
    kind TEXT NOT NULL DEFAULT 'video',
    -- Where the MP4 is, relative to the repository root.
    file_path TEXT NOT NULL DEFAULT '',
    file_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    duration_sec REAL NOT NULL DEFAULT 0,
    -- pending | downloaded | error | missing
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT NOT NULL DEFAULT '',
    -- The transcript that was made from this media, and how much of it
    -- there is. The authoritative transcript row is in video_transcripts;
    -- these two columns exist so the report can join one table instead of
    -- two.
    transcript_path TEXT NOT NULL DEFAULT '',
    segment_count INTEGER NOT NULL DEFAULT 0,
    transcribed_at TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    downloaded_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (video_id, kind)
);


CREATE INDEX IF NOT EXISTS idx_asym_media_status ON asym_media(status);


-- The FRAMES of a post, and the sector table read out of them.
--
-- The Market Pulse video is a TradeStation SCREENCAST, and its
-- left-hand panel is a live table of the eleven GICS sectors with their
-- numbers. That table is the one piece of QUANTITATIVE market data in
-- this source that the written report does not carry -- the article
-- gives the author's picks, and this gives the measurements behind
-- them.
--
-- A frame is cheap to get: ffmpeg seeks into the remote MP4 with an
-- HTTP Range request, so one 1080p frame costs about six seconds and a
-- few megabytes instead of the 271 MB the whole video would.
--
-- The table SCROLLS, so one frame shows only part of the eleven rows.
-- Several frames are read per post and merged on the sector name,
-- which is why there is one row per (post, sector) and not per frame.
CREATE TABLE IF NOT EXISTS asym_frames (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    -- Which frame of the post this is, 0-based.
    frame_index INTEGER NOT NULL,
    -- Where in the video it was taken, in seconds.
    timestamp_sec REAL NOT NULL DEFAULT 0,
    -- The PNG, relative to the repository root.
    file_path TEXT NOT NULL DEFAULT '',
    file_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    -- remote | local. Whether the frame came off the CDN or off a video
    -- that was already on disk.
    source TEXT NOT NULL DEFAULT '',
    captured_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id, frame_index)
);


CREATE INDEX IF NOT EXISTS idx_asym_frames_video ON asym_frames(video_id);


-- The sector table, one row per (post, sector).
--
-- The values are the ones ON SCREEN: the 1-month rate of change and the
-- % Change column. The SIGN of the % Change is taken from the GLYPH
-- COLOUR rather than from the OCR, because the table renders positives
-- green and negatives red and the OCR loses the sign.
-- The OCR of a sector frame, cached.
--
-- Reading the table out of a frame is the slowest thing in this pipeline
-- and a frame does not change, so the reading is kept: keyed by the frame's
-- path, and valid only while the file is the same file (same size, same
-- mtime) and the parser is the same version.
CREATE TABLE IF NOT EXISTS asym_frame_ocr (
    frame_path TEXT PRIMARY KEY,
    file_bytes INTEGER NOT NULL DEFAULT 0,
    file_mtime INTEGER NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL DEFAULT '',
    rows_json TEXT NOT NULL DEFAULT '[]',
    confidence REAL NOT NULL DEFAULT 0,
    parsed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS asym_sectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    -- One of the eleven GICS sectors.
    sector TEXT NOT NULL,
    -- The "1 Mo ROC" column.
    roc_1mo REAL,
    -- The "% Change" column, signed.
    pct_change REAL,
    -- The "Rate of Change (1yr)" column, signed. The table carries
    -- three numbers per sector: 1-month ROC, day % Change, and 1-year
    -- ROC. The 1-year column is white text, so its sign comes from the
    -- glyph itself and is NOT taken from a colour band.
    roc_1yr REAL,
    -- The spread of the readings that produced the 1-year value.
    roc1yr_spread REAL NOT NULL DEFAULT 0,
    -- colour | ocr. Where the sign came from.
    sign_source TEXT NOT NULL DEFAULT '',
    -- The frame the row was read from.
    frame_path TEXT NOT NULL DEFAULT '',
    -- How many frames read this row.
    readings INTEGER NOT NULL DEFAULT 0,
    -- How many of those readings were COMPLETE -- the cell was read
    -- whole, last digit included. An incomplete reading cannot be
    -- compared with a complete one, so the complete ones are the
    -- canonical reading.
    complete_readings INTEGER NOT NULL DEFAULT 0,
    -- 1 when the value came from an incomplete reading, so it is a
    -- lower bound rather than a reading of the cell.
    approximate INTEGER NOT NULL DEFAULT 0,
    -- The spread of the readings that produced the value.
    change_spread REAL NOT NULL DEFAULT 0,
    frame_timestamp_sec REAL NOT NULL DEFAULT 0,
    confidence REAL,
    parser_version TEXT NOT NULL DEFAULT '',
    parsed_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id, sector)
);


CREATE INDEX IF NOT EXISTS idx_asym_sectors_video ON asym_sectors(video_id);

CREATE INDEX IF NOT EXISTS idx_asym_sectors_sector ON asym_sectors(sector);



-- The Market Monitor sheet behind each free post.
--
-- Every free Market Pulse links a Google Sheet whose first tab is a daily
-- breadth / momentum tape. The sheet is PUBLIC (CSV export needs no login),
-- and it is the measurement behind the written "Breadth: Positive" reading
-- the same way the TradeStation sector table is the measurement behind the
-- sector picks.
--
-- asym_monitor_sheets   one row per post that has a spreadsheet URL
-- asym_monitor_days     one row per (post, date) from that sheet
CREATE TABLE IF NOT EXISTS asym_monitor_sheets (
    video_id TEXT PRIMARY KEY,
    spreadsheet_id TEXT NOT NULL DEFAULT '',
    spreadsheet_url TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '',
    file_bytes INTEGER NOT NULL DEFAULT 0,
    row_count INTEGER NOT NULL DEFAULT 0,
    first_date TEXT NOT NULL DEFAULT '',
    last_date TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);


CREATE TABLE IF NOT EXISTS asym_monitor_days (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    -- The calendar day the row is about, YYYYMMDD.
    day TEXT NOT NULL,
    -- Small+ market-wide breadth / momentum.
    breadth_nh REAL,
    breadth_nl REAL,
    breadth_net REAL,
    momentum_up REAL,
    momentum_down REAL,
    momentum_net REAL,
    -- Per-group JSON: { tech: {nh,nl,up,down}, ... }.
    groups_json TEXT NOT NULL DEFAULT '',
    -- The MA colour cells for QQQ/SPY/MDY/IWM, as free text.
    indices_json TEXT NOT NULL DEFAULT '',
    source_row INTEGER NOT NULL DEFAULT 0,
    UNIQUE(video_id, day)
);


CREATE INDEX IF NOT EXISTS idx_asym_monitor_days_video ON asym_monitor_days(video_id);

CREATE INDEX IF NOT EXISTS idx_asym_monitor_days_day ON asym_monitor_days(day);


CREATE TABLE IF NOT EXISTS market_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    transcript_id INTEGER NOT NULL,
    -- What the reading is about.
    --   market      the index / the tape as a whole
    --   sector      a GICS sector ("Semiconductors")
    --   macro_event an event ("CPI", "the Fed")
    --   earnings_event an earnings event ("Nvidia", a date)
    scope TEXT NOT NULL DEFAULT 'market'
        CHECK (scope IN ('market', 'sector', 'macro_event', 'earnings_event')),
    -- The subject as it was said: "the Qs", "semis", "the 10-year".
    subject TEXT NOT NULL DEFAULT '',
    -- The tradeable proxy the reading is scored with: QQQ for "the Qs",
    -- SMH for "semis", '' when there is none.
    proxy_ticker TEXT NOT NULL DEFAULT '',
    -- bullish | bearish | neutral | mixed | watch
    stance TEXT NOT NULL DEFAULT 'neutral'
        CHECK (stance IN ('bullish', 'bearish', 'neutral', 'mixed', 'watch')),
    -- forward | retrospective | reported
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    -- recap | preview | setup | interview | sponsor
    section TEXT NOT NULL DEFAULT '',
    -- The horizon, when one was stated.
    horizon_text TEXT NOT NULL DEFAULT '',
    -- The event the reading is about, when it has one (YYYYMMDD).
    event_date TEXT NOT NULL DEFAULT '',
    event_time_sec REAL,
    -- The EXACT transcript text this reading was read from. NOT NULL, for
    -- the same reason trade_signals.evidence_text is: a reading you cannot
    -- point at is a reading you cannot check.
    evidence_text TEXT NOT NULL,
    -- Which extractor version produced this row.
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    -- One row per (video, subject, stance): a show that says "semis are
    -- the leadership" three times says it once, and the reader wants the
    -- stance, not the repetition.
    UNIQUE(video_id, scope, subject, stance, event_date, parser_version)
);


CREATE INDEX IF NOT EXISTS idx_market_readings_video ON market_readings(video_id);

CREATE INDEX IF NOT EXISTS idx_market_readings_scope ON market_readings(scope, stance);

CREATE INDEX IF NOT EXISTS idx_market_readings_subject ON market_readings(subject);


-- A SETUP is the author's stated intent: a ticker, a kind of setup, a
-- direction, and a thesis. It is NOT a position -- it is what he said he
-- was looking at, whether or not he ever took it.
--
-- The evidence rule is the project's standing one: a setup whose prose
-- could not be read is still a setup, and its `evidence_quality` says
-- so. A missing holding is better than a wrong one.
CREATE TABLE IF NOT EXISTS oconnell_setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    -- The company name he wrote beside the ticker, when he wrote one.
    company_name TEXT NOT NULL DEFAULT '',
    -- His own words for the setup: "200D SMA Reclaim", "PEG Continuation".
    setup_label TEXT NOT NULL DEFAULT '',
    -- The normalised vocabulary term: peg | relative_strength | breakout |
    -- base | earnings | russell | cannabis | ...
    setup_kind TEXT NOT NULL DEFAULT '',
    -- '' when he did not say a direction.
    direction TEXT NOT NULL DEFAULT ''
        CHECK (direction IN ('', 'long', 'short', 'neutral')),
    -- The thesis, as read from the page.
    thesis TEXT NOT NULL DEFAULT '',
    -- The exact text the thesis was read from. NOT NULL, for the same
    -- reason trade_signals.evidence_text is: a reading you cannot point
    -- at is a reading you cannot check.
    evidence_text TEXT NOT NULL DEFAULT '',
    evidence_page INTEGER NOT NULL DEFAULT 0,
    -- heading_only | prose
    evidence_quality TEXT NOT NULL DEFAULT 'heading_only'
        CHECK (evidence_quality IN ('heading_only', 'prose')),
    -- The section the setup was found under: "Technical Trading",
    -- "Watchlist", ...
    section TEXT NOT NULL DEFAULT '',
    horizon_text TEXT NOT NULL DEFAULT '',
    -- forward | retrospective | reported
    claim_kind TEXT NOT NULL DEFAULT 'forward'
        CHECK (claim_kind IN ('forward', 'retrospective', 'reported')),
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    -- One row per setup per document. The same setup running across
    -- documents is a different row on each -- that IS the timeline.
    UNIQUE(doc_id, ticker, setup_label)
);


CREATE INDEX IF NOT EXISTS idx_oconnell_setups_doc ON oconnell_setups(doc_id);

CREATE INDEX IF NOT EXISTS idx_oconnell_setups_ticker ON oconnell_setups(ticker);

CREATE INDEX IF NOT EXISTS idx_oconnell_setups_kind ON oconnell_setups(setup_kind);


-- A POSITION is what he actually held. It is a LOT, not a ticker: the
-- same ticker appears on several rows of the position log with different
-- cost basis and entry date, and those are different lots. Measured on
-- 20250910: MSOS is on four rows of the equities table.
--
-- So the key carries the lot, not the ticker.
CREATE TABLE IF NOT EXISTS oconnell_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    -- equity | option
    instrument TEXT NOT NULL DEFAULT 'equity'
        CHECK (instrument IN ('equity', 'option')),
    ticker TEXT NOT NULL,
    -- The option contract, for the options table: "01/15/27 5 Call (BTO)".
    contract TEXT NOT NULL DEFAULT '',
    -- The options table's own "Setup" column: "Rescheduling".
    setup_label TEXT NOT NULL DEFAULT '',
    change_pct REAL,
    underlying_change_pct REAL,
    option_change_pct REAL,
    cost_basis REAL,
    price REAL,
    gain_loss_pct REAL,
    -- The position-sizing stars: 1 small, 2 medium, 3 large.
    size_stars INTEGER NOT NULL DEFAULT 0,
    stop_price REAL,
    risk_pct REAL,
    r2_price REAL,
    -- ABOVE | BELOW
    sma20 TEXT NOT NULL DEFAULT '',
    sma50 TEXT NOT NULL DEFAULT '',
    beta REAL,
    delta REAL,
    -- YYYYMMDD
    entry_date TEXT NOT NULL DEFAULT '',
    trade_length_days INTEGER,
    -- The "Exits" column: the exits he has already taken on this lot.
    exits TEXT NOT NULL DEFAULT '',
    exit_date TEXT NOT NULL DEFAULT '',
    exit_price REAL,
    -- The identity of the lot, and the uniqueness key. It is a string
    -- rather than the columns themselves because a NULL cost basis
    -- never equals another NULL cost basis in a UNIQUE constraint.
    lot_key TEXT NOT NULL DEFAULT '',
    -- Which image the row was read from: the standalone screenshot, or
    -- the copy embedded in the PDF.
    source_image TEXT NOT NULL DEFAULT '',
    source_row INTEGER NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, lot_key)
);


CREATE INDEX IF NOT EXISTS idx_oconnell_positions_doc ON oconnell_positions(doc_id);

CREATE INDEX IF NOT EXISTS idx_oconnell_positions_ticker ON oconnell_positions(ticker);

CREATE INDEX IF NOT EXISTS idx_oconnell_positions_entry ON oconnell_positions(entry_date);


-- The position log's own summary blocks: the cash split, the trend model
-- and the running win rates. These are per DOCUMENT, not per position.
CREATE TABLE IF NOT EXISTS oconnell_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL UNIQUE,
    equity_count INTEGER NOT NULL DEFAULT 0,
    option_count INTEGER NOT NULL DEFAULT 0,
    cash_pct REAL,
    invested_pct REAL,
    -- The trend model reading: -3 .. +3.
    trend_model INTEGER,
    max_loss_stock_pct REAL,
    max_loss_options_pct REAL,
    win_rate_stock_pct REAL,
    win_rate_options_pct REAL,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);


-- The readings that are not about a ticker: the market, a sector, an
-- event. The same shape as `market_readings`, but its own table, because
-- that one carries a transcript foreign key.
CREATE TABLE IF NOT EXISTS oconnell_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    -- market | sector | macro_event | earnings_event
    scope TEXT NOT NULL DEFAULT 'market'
        CHECK (scope IN ('market', 'sector', 'macro_event', 'earnings_event')),
    subject TEXT NOT NULL DEFAULT '',
    proxy_ticker TEXT NOT NULL DEFAULT '',
    -- bullish | bearish | neutral | mixed | watch
    stance TEXT NOT NULL DEFAULT 'neutral'
        CHECK (stance IN ('bullish', 'bearish', 'neutral', 'mixed', 'watch')),
    claim_kind TEXT NOT NULL DEFAULT 'forward'
        CHECK (claim_kind IN ('forward', 'retrospective', 'reported')),
    section TEXT NOT NULL DEFAULT '',
    horizon_text TEXT NOT NULL DEFAULT '',
    event_date TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, scope, subject, stance, section)
);


CREATE INDEX IF NOT EXISTS idx_oconnell_readings_doc ON oconnell_readings(doc_id);

CREATE INDEX IF NOT EXISTS idx_oconnell_readings_scope ON oconnell_readings(scope, stance);


-- The OCR cache. An entry is used only while the file is the same file
-- (same size, same mtime) AND the parser version is unchanged -- so a
-- parser change invalidates the cache by itself, and a re-run over an
-- unchanged corpus costs seconds.
CREATE TABLE IF NOT EXISTS oconnell_ocr_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key TEXT NOT NULL,
    source_size INTEGER NOT NULL DEFAULT 0,
    source_mtime INTEGER NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(source_key, source_size, source_mtime, parser_version)
);

-- David Monoszon's CALLS -- and they are calls, not positions.
--
-- He publishes no position list and no size, so a reading fits neither
-- `discord_trade_actions` nor `discord_episodes`, and it has no video,
-- so it does not fit the shared `market_readings` either. The Clement
-- source is the precedent for a chat source with tables of its own.
--
-- The CLAIM KIND is the scoring gate, and it lives in the DATA rather
-- than in the reader:
--
--   forward        a call about the future -- SCORED
--   retrospective  a call about what already happened -- not scored
--   present        a position he holds right now -- not scored
--
-- Every row carries the EXACT sentence it was read from, for the same
-- reason `trade_signals.evidence_text` is NOT NULL: a call you cannot
-- point at is a call you cannot check.
CREATE TABLE IF NOT EXISTS monoszon_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'monoszon',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    -- What the reading is about.
    --   market      an index or the tape as a whole
    --   sector      a sector ETF
    --   commodity   gold, silver, oil
    --   crypto      bitcoin
    --   bond        the long bond
    --   stock       one of the few individual names he names
    scope TEXT NOT NULL DEFAULT 'market',
    -- The subject AS HE SAID IT: "NQ", "zlato", "SPX".
    subject TEXT NOT NULL DEFAULT '',
    -- The tradeable instrument it is scored with: QQQ for the Nasdaq
    -- 100 future, SPY for the S&P 500 future, GLD for gold.
    proxy_ticker TEXT NOT NULL DEFAULT '',
    -- bullish | bearish | mixed
    stance TEXT NOT NULL DEFAULT 'neutral',
    -- forward | retrospective | present
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    -- The horizon he stated: intraday | swing | 1w | 1m | 1y
    horizon TEXT NOT NULL DEFAULT '',
    horizon_text TEXT NOT NULL DEFAULT '',
    -- The price level he named, when he named one. It is NOT the entry:
    -- the price model enters at the close on the message date.
    level TEXT NOT NULL DEFAULT '',
    -- high | medium
    confidence TEXT NOT NULL DEFAULT 'medium',
    -- The EXACT sentence this reading was read from. NOT NULL.
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(message_id, subject, stance, claim_kind, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_monoszon_readings_date
    ON monoszon_readings(as_of_date, claim_kind);

CREATE INDEX IF NOT EXISTS idx_monoszon_readings_proxy
    ON monoszon_readings(proxy_ticker, as_of_date);

CREATE INDEX IF NOT EXISTS idx_monoszon_readings_message
    ON monoszon_readings(message_id);

-- Martin Klass's calls -- and they are READINGS, not trades. He publishes
-- no position list and no size, so there is nothing to price as a
-- holding. The claim kind is the scoring gate: `forward` is an
-- expectation and is scored, `reported` is a result that has already
-- happened and is recorded but NOT scored, because the price has already
-- moved by the time the claim is written.
CREATE TABLE IF NOT EXISTS martinklass_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'martinklass',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT 'market',
    subject TEXT NOT NULL DEFAULT '',
    proxy_ticker TEXT NOT NULL DEFAULT '',
    stance TEXT NOT NULL DEFAULT 'neutral',
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    horizon TEXT NOT NULL DEFAULT '',
    horizon_text TEXT NOT NULL DEFAULT '',
    confidence TEXT NOT NULL DEFAULT 'medium',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(message_id, subject, stance, claim_kind, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_martinklass_readings_date
    ON martinklass_readings(as_of_date, claim_kind);

CREATE INDEX IF NOT EXISTS idx_martinklass_readings_proxy
    ON martinklass_readings(proxy_ticker, as_of_date);

-- Discord position parse (created at runtime before this split).
CREATE TABLE IF NOT EXISTS discord_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    as_of_date TEXT NOT NULL,
    as_of_source TEXT NOT NULL DEFAULT '',
    account TEXT NOT NULL,
    sub_account TEXT NOT NULL DEFAULT '',
    side TEXT NOT NULL,
    ticker TEXT NOT NULL,
    weight_pct REAL,
    stated_price REAL,
    annotation TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    is_new INTEGER NOT NULL DEFAULT 0,
    snapshot_notes TEXT NOT NULL DEFAULT '',
    header TEXT NOT NULL DEFAULT '',
    long_exposure_pct REAL,
    short_exposure_pct REAL,
    cash_pct REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_discord_positions_date
    ON discord_positions(as_of_date, account, side, ticker);
CREATE INDEX IF NOT EXISTS idx_discord_positions_message
    ON discord_positions(message_id);

CREATE TABLE IF NOT EXISTS discord_trade_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    posted_at TEXT NOT NULL,
    kind TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    ticker_inferred INTEGER NOT NULL DEFAULT 0,
    price REAL,
    stop_price REAL,
    stop_text TEXT NOT NULL DEFAULT '',
    size_pct REAL,
    size_note TEXT NOT NULL DEFAULT '',
    fraction REAL,
    fraction_basis TEXT NOT NULL DEFAULT '',
    stated_result_pct REAL,
    atr_multiple REAL,
    verb TEXT NOT NULL DEFAULT '',
    -- The BOOK the action belongs to. Empty for the sources that have one
    -- book; plechac keeps a main book and a "risky" one, and the two are
    -- separate positions.
    account TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_discord_actions_ticker
    ON discord_trade_actions(source_name, ticker, posted_at);
CREATE INDEX IF NOT EXISTS idx_discord_actions_message
    ON discord_trade_actions(message_id);

CREATE TABLE IF NOT EXISTS discord_episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL,
    basis TEXT NOT NULL,
    account TEXT NOT NULL DEFAULT '',
    sub_account TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL,
    direction INTEGER NOT NULL,
    entry_date TEXT NOT NULL,
    entry_weight REAL,
    entry_price REAL,
    entry_price_at REAL,
    exit_date TEXT NOT NULL DEFAULT '',
    exit_weight REAL,
    exit_price REAL,
    exit_price_at REAL,
    exit_action TEXT NOT NULL DEFAULT '',
    return_pct REAL,
    priced INTEGER NOT NULL DEFAULT 0,
    still_open INTEGER NOT NULL DEFAULT 0,
    left_censored INTEGER NOT NULL DEFAULT 0,
    implied_open INTEGER NOT NULL DEFAULT 0,
    ambiguous_inverse INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_discord_episodes_ticker
    ON discord_episodes(source_name, ticker, entry_date);

-- =====================================================================
-- The Komar source ("MARKET UPDATE Premium"), read as DOCUMENTS and as
-- MEDIA.
--
-- WHY IT HAS ITS OWN TABLES
--
-- `videos` is named for YouTube and its `status` column is an OCR
-- pipeline's lifecycle; these files have no video id at all -- they are
-- local files on a disk. And `trade_signals` / `market_readings` both
-- carry a NOT NULL `transcript_id` that REFERENCES video_transcripts(id),
-- which a local file has no way of having.
--
-- So this source gets its own tables, the way O'Connell and
-- AsymTrading do, with namespaced ids (`komar_doc_*`, `komar_vid_*`).
--
-- WHY THE FILENAME DATE IS NOT THE SESSION DATE
--
-- `komar_20260408.pdf` is named 2026-04-08 and its own chrome says
-- 2025-04-08 -- in the title AND in the URL, two independent places.
-- The chrome wins, the filename is kept as a hint, and the
-- disagreement is recorded rather than silently resolved.
-- =====================================================================

-- One row per document in the corpus.
CREATE TABLE IF NOT EXISTS komar_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- The namespaced catalog id: `komar_doc_report_20260509`.
    doc_id TEXT NOT NULL UNIQUE,
    -- report | post | rule | lesson | summary | deck | unknown
    kind TEXT NOT NULL DEFAULT 'unknown',
    title TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    -- The session the document is about. YYYYMMDD.
    session_date TEXT NOT NULL DEFAULT '',
    -- How exact that date is: 'day' | 'month' | ''. A document that
    -- names only its month carries a month, and a consumer that
    -- wants only exact dates asks for precision 'day'.
    session_date_precision TEXT NOT NULL DEFAULT '',
    -- filename | chrome_title | chrome_url | content | unknown
    session_date_source TEXT NOT NULL DEFAULT '',
    -- The date in the filename, kept when it disagrees with the chrome.
    filename_date TEXT NOT NULL DEFAULT '',
    -- 1 when the filename date and the document's own date disagree.
    date_conflict INTEGER NOT NULL DEFAULT 0,
    -- The report number a weekly session carries: "226".
    report_number TEXT NOT NULL DEFAULT '',
    page_count INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL DEFAULT '',
    print_stamp TEXT NOT NULL DEFAULT '',
    -- The site's own chapter list, as JSON: ["12:35","41:04"].
    chapters_json TEXT NOT NULL DEFAULT '[]',
    -- The path RELATIVE to the corpus root. The corpus lives outside
    -- this repository, so an absolute path would name one machine's
    -- home directory in a tracked artifact.
    pdf_path TEXT NOT NULL DEFAULT '',
    pdf_bytes INTEGER NOT NULL DEFAULT 0,
    pdf_checksum TEXT NOT NULL DEFAULT '',
    -- 'primary' | 'machine_written'. The two summary PDFs are written
    -- BY A MACHINE ABOUT a video; they are a derived artifact and are
    -- never merged with the primary record.
    provenance TEXT NOT NULL DEFAULT 'primary',
    -- 'root' | '_finished'
    folder TEXT NOT NULL DEFAULT '',
    catalog_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_komar_documents_date ON komar_documents(session_date);

CREATE INDEX IF NOT EXISTS idx_komar_documents_kind ON komar_documents(kind);

CREATE INDEX IF NOT EXISTS idx_komar_documents_report ON komar_documents(report_number);

-- One row per video in the corpus.
CREATE TABLE IF NOT EXISTS komar_videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- The namespaced catalog id: `komar_vid_weekend_226_stocks_analysis`.
    video_id TEXT NOT NULL UNIQUE,
    -- weekend | midweek | daily | webinar | lesson | unknown
    kind TEXT NOT NULL DEFAULT 'unknown',
    series TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    -- The part of a weekly session: market_overview | my_portfolio |
    -- stocks_analysis | main | part_01 | part_02.
    part TEXT NOT NULL DEFAULT '',
    -- 1..3, the session order of the part.
    part_index INTEGER NOT NULL DEFAULT 0,
    -- The report number a weekly session carries: "226".
    report_number TEXT NOT NULL DEFAULT '',
    -- The session the video belongs to. YYYYMMDD.
    session_date TEXT NOT NULL DEFAULT '',
    -- How exact that date is: 'day' | 'month' | ''. A document that
    -- names only its month carries a month, and a consumer that
    -- wants only exact dates asks for precision 'day'.
    session_date_precision TEXT NOT NULL DEFAULT '',
    -- filename | pdf_chrome | report_number | report_number_over_filename | unknown
    session_date_source TEXT NOT NULL DEFAULT '',
    -- The date the video's OWN NAME carries, beside the date the
    -- session was given. They differ exactly once in the corpus:
    -- "January 14 2022 Weekend-Report 51" is the weekend after report
    -- 50 (8 January 2023), so the name's YEAR is a typo and the
    -- sequence's date is the one that is kept.
    filename_date TEXT NOT NULL DEFAULT '',
    -- 1 when the name's date and the session's date disagree by more
    -- than a fortnight.
    date_conflict INTEGER NOT NULL DEFAULT 0,
    -- The doc_id of the document that describes this session, when one
    -- does. This is the link that gives a video its date: a weekly
    -- session's videos are named after its report number, and only the
    -- document carries the date.
    session_doc_id TEXT NOT NULL DEFAULT '',
    has_video INTEGER NOT NULL DEFAULT 1,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    duration_sec REAL NOT NULL DEFAULT 0,
    audio_codec TEXT NOT NULL DEFAULT '',
    audio_channels INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    -- The change detector: "<bytes>:<mtime>". The media is 48 GB and is
    -- never committed, so a full checksum on every run is not
    -- affordable -- and the frame cache already uses size and mtime.
    content_key TEXT NOT NULL DEFAULT '',
    -- The path RELATIVE to the corpus root.
    media_path TEXT NOT NULL DEFAULT '',
    -- 'root' | '_finished'
    folder TEXT NOT NULL DEFAULT '',
    catalog_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_komar_videos_date ON komar_videos(session_date);

CREATE INDEX IF NOT EXISTS idx_komar_videos_kind ON komar_videos(kind);

CREATE INDEX IF NOT EXISTS idx_komar_videos_report ON komar_videos(report_number);


-- =====================================================================
-- Komar Phase 2: document-level extraction outputs.
--
-- The catalog says what files exist. These tables hold what the files
-- SAY: market card readings, deck notes and trade-log rows.
-- =====================================================================

-- The market card extracted from a report/post PDF.
CREATE TABLE IF NOT EXISTS komar_market_cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    -- the embedded image's own xref on that page
    image_xref INTEGER NOT NULL DEFAULT 0,
    image_width INTEGER NOT NULL DEFAULT 0,
    image_height INTEGER NOT NULL DEFAULT 0,
    market_text TEXT NOT NULL DEFAULT '',
    market_trend_nasdaq TEXT NOT NULL DEFAULT '',
    market_trend_sp500 TEXT NOT NULL DEFAULT '',
    market_trend_russell2000 TEXT NOT NULL DEFAULT '',
    -- up | flat | down | unknown
    trend_nasdaq_dir TEXT NOT NULL DEFAULT 'unknown',
    trend_sp500_dir TEXT NOT NULL DEFAULT 'unknown',
    trend_russell2000_dir TEXT NOT NULL DEFAULT 'unknown',
    -- The direction per horizon, as JSON: {"Mid":"up","Short":"down"}.
    -- The card prints two or three horizons and they can disagree,
    -- so the per-horizon reading is kept and the *_dir columns
    -- carry the LONGEST horizon shown.
    trend_by_horizon_json TEXT NOT NULL DEFAULT '{}',
    exposure_pct REAL,
    confidence REAL NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, page, image_xref)
);

CREATE INDEX IF NOT EXISTS idx_komar_market_cards_doc ON komar_market_cards(doc_id);

-- The theme leaders read from the card's "High-potential themes" list.
CREATE TABLE IF NOT EXISTS komar_theme_leaders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    image_xref INTEGER NOT NULL DEFAULT 0,
    -- e.g. Semis, Data center, Software
    theme TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    -- position of ticker in that theme's list
    leader_index INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, page, image_xref, theme, ticker)
);

CREATE INDEX IF NOT EXISTS idx_komar_theme_leaders_doc ON komar_theme_leaders(doc_id);

CREATE INDEX IF NOT EXISTS idx_komar_theme_leaders_ticker ON komar_theme_leaders(ticker);

-- Notes extracted from deck pages (e.g. Trades-August-2025 per-trade slides).
CREATE TABLE IF NOT EXISTS komar_deck_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    heading TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL DEFAULT '',
    -- Open | Closed | Journaled (where present)
    trade_state TEXT NOT NULL DEFAULT '',
    -- parsed from "4.5 stars"
    stars REAL,
    -- A/B/C trade where present
    trade_grade TEXT NOT NULL DEFAULT '',
    quick_checklist_json TEXT NOT NULL DEFAULT '[]',
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, page)
);

CREATE INDEX IF NOT EXISTS idx_komar_deck_notes_doc ON komar_deck_notes(doc_id);

-- The row-level trade log table from Trades-August-2025 page 2.
--
-- The columns are the SHEET'S OWN 18 headers, measured off the pixels
-- on 2026-11-17 (the first shape was written from the plan's column
-- list, which guessed: the sheet has Avg. OPENING and Avg. CLOSE price
-- as two columns, one Risk Capital, MMTS Opening/close as words, and
-- W/L % beside W/L R -- no MARS column, no W%L flag). The table was
-- empty when the shape was corrected, so the old columns were dropped
-- rather than left as dead names; src/komar/schema.js performs that
-- reshape on an existing database only while the table has no rows.
CREATE TABLE IF NOT EXISTS komar_trade_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    row_index INTEGER NOT NULL DEFAULT 0,
    date_opened TEXT NOT NULL DEFAULT '',
    date_closed TEXT NOT NULL DEFAULT '',
    entry_type TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    avg_open_price REAL,
    avg_close_price REAL,
    stop_loss_price REAL,
    stop_loss_pct REAL,
    risk_capital_pct REAL,
    exit_type TEXT NOT NULL DEFAULT '',
    mmts_opening TEXT NOT NULL DEFAULT '',
    mmts_close TEXT NOT NULL DEFAULT '',
    wl_pct REAL,
    wl_r REAL,
    initial_rating REAL,
    after_close_rating REAL,
    review TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    -- The sheet's own arithmetic: W/L % IS the return on the average
    -- price, so a row can be checked against itself. A non-empty check
    -- means the row's own numbers disagree (measured: a misread avg
    -- close price), and `derived_fields` names the fields that were
    -- derived from that arithmetic rather than read off the sheet.
    reading_check TEXT NOT NULL DEFAULT '',
    derived_fields TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, page, row_index)
);

CREATE INDEX IF NOT EXISTS idx_komar_trade_log_doc ON komar_trade_log(doc_id);

CREATE INDEX IF NOT EXISTS idx_komar_trade_log_ticker ON komar_trade_log(ticker);

-- One row per transcribed Komar video.
--
-- The Komar corpus has no YouTube identity -- the files have no video
-- id -- so it gets its own table rather than going into the
-- `video_transcripts` table, which is the YouTube pipeline's. The
-- transcript TEXT is the record, and it is the committed JSON under
-- data/video_pipeline/transcripts/komar_<id>.json; this table is its
-- index: which provider, which language, how many segments, and the
-- checksum that makes a re-run idempotent.
--
-- The language is recorded because `language` selects the ACOUSTIC
-- MODEL: the same request pointed at the wrong model produces almost
-- no transcript at all, and a hard-coded language in the row hid that
-- for a whole corpus once.
CREATE TABLE IF NOT EXISTS komar_transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL UNIQUE,
    provider TEXT NOT NULL DEFAULT 'deepgram',
    language TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    transcript_path TEXT NOT NULL DEFAULT '',
    segment_count INTEGER NOT NULL DEFAULT 0,
    duration_sec REAL NOT NULL DEFAULT 0,
    -- The provider's own quality score, when it reports one.
    quality_score REAL,
    -- md5 of the transcript text, timing-independent. Two runs of the
    -- same provider over the same audio produce the same text.
    checksum TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_komar_transcripts_language ON komar_transcripts(language);

-- The WEEKEND-REPORT SUMMARY readings.
--
-- The two Summary PDFs are MACHINE-WRITTEN summaries of a video -- a
-- derived artifact, and the plan is explicit that they must be
-- labelled as one and never merged with the primary record. What they
-- carry that nothing else in the corpus does is a dated, curated,
-- per-ticker WATCHLIST with the author's verdict on each name.
--
-- `raw_subject` is the subject as the TEXT LAYER gave it: the
-- summary prints a filled square that renders as the letter "I" and
-- glues itself to the entry that follows, so "SBET" is read as
-- "ISBET". The reading is beside the raw form so it can be checked.
CREATE TABLE IF NOT EXISTS komar_summary_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 1,
    reading_index INTEGER NOT NULL DEFAULT 0,
    -- 'holding' for a ticker, 'market' for a commodity or a prose section
    kind TEXT NOT NULL DEFAULT '',
    section TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    raw_subject TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    verdict TEXT NOT NULL DEFAULT '',
    stance TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, page, reading_index)
);

CREATE INDEX IF NOT EXISTS idx_komar_summary_readings_doc ON komar_summary_readings(doc_id);

CREATE INDEX IF NOT EXISTS idx_komar_summary_readings_subject ON komar_summary_readings(subject);

-- The SETUPS: what the author SAID he was watching.
--
-- These are the calls, and they come from the transcripts (the corpus's
-- primary text) through the SHARED engine
-- (`src/sevcik/signalExtractor.js`, the same one the Sevcik, T3Live and
-- Benzinga extractors use) with the English name finder and the Komar
-- lexicon.
--
-- The table is the source's own because `trade_signals` is a YouTube
-- table whose rows carry a NOT NULL `transcript_id` that REFERENCES
-- `video_transcripts(id)`, and this corpus has no YouTube identity at
-- all: the files have no video id.
--
-- `evidence_text` is the rule the whole project follows: a signal
-- without the words it was read from cannot be checked.
CREATE TABLE IF NOT EXISTS komar_setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    -- The row of `komar_transcripts` this came from.
    transcript_id INTEGER NOT NULL DEFAULT 0,
    ticker TEXT NOT NULL,
    -- The name he SAID, which is not the ticker.
    spoken_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',
    bias TEXT NOT NULL DEFAULT '',
    strength REAL NOT NULL DEFAULT 0,
    -- 'forward' for a call, 'retrospective' for a review of a call that
    -- is already over.
    claim_kind TEXT NOT NULL DEFAULT '',
    confidence_label TEXT NOT NULL DEFAULT '',
    confidence_score REAL NOT NULL DEFAULT 0,
    entry_price REAL,
    target_price_low REAL,
    target_price_high REAL,
    stop_price REAL,
    horizon_text TEXT NOT NULL DEFAULT '',
    rationale TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL DEFAULT '',
    segment_start_index INTEGER NOT NULL DEFAULT 0,
    segment_end_index INTEGER NOT NULL DEFAULT 0,
    event_time_sec REAL NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id, segment_start_index, ticker)
);

CREATE INDEX IF NOT EXISTS idx_komar_setups_ticker ON komar_setups(ticker);

CREATE INDEX IF NOT EXISTS idx_komar_setups_video ON komar_setups(video_id);

-- The WATCHLIST SCREENSHOT read out of a daily or mid-week update.
--
-- The 2026 daily updates carry a TradingView screenshot of the author's
-- own watchlist: one chart per pane, each with the ticker, the date,
-- the change and the change percentage. It is a DATED market read of
-- the names he was watching -- the complement of `komar_setups`,
-- which is what he SAID, and of `komar_trade_log`, which is what he
-- HELD.
--
-- It is a WATCHLIST and not a position: nothing here says he owned
-- the name. The table is the source's own for that reason, and it
-- carries the geometry (row and column of the pane) because the
-- screenshot's rows are centred when they do not fill the screen's
-- width -- so (doc_id, row, column) and not (doc_id, row_index).
--
-- `chg` and `chg_pct` take their SIGN from the ink: the header prints
-- the sign on the change and none on the percentage, and the printed
-- minus is one pixel wide.
CREATE TABLE IF NOT EXISTS komar_watchlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 0,
    image_xref INTEGER NOT NULL DEFAULT 0,
    session_date TEXT NOT NULL DEFAULT '',
    -- The pane's grid position in the screenshot, in source pixels.
    row INTEGER NOT NULL DEFAULT 0,
    column INTEGER NOT NULL DEFAULT 0,
    ticker TEXT NOT NULL,
    -- The change in price, signed.
    chg REAL,
    -- The change percentage, signed.
    chg_pct REAL,
    -- The three readings the change crop produced, joined. The
    -- published value is the one two of them agreed on; the raw form
    -- is kept so that a wrong value can be traced to its OCR.
    raw TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(doc_id, row, column)
);

CREATE INDEX IF NOT EXISTS idx_komar_watchlist_doc ON komar_watchlist(doc_id);

CREATE INDEX IF NOT EXISTS idx_komar_watchlist_ticker ON komar_watchlist(ticker);

CREATE INDEX IF NOT EXISTS idx_komar_watchlist_date ON komar_watchlist(session_date);

-- On-screen TradingView panel rows (watchlist / portfolio) read from session frames.
-- Production-trusted on the pinned measurement set (eras 52/52 in-order, sessions
-- 179/182 in-order / 182/182 found as of 2026-12-02). Writer: tools/extractKomarPanel.js.
CREATE TABLE IF NOT EXISTS komar_panel_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL DEFAULT '',
    session_date TEXT NOT NULL DEFAULT '',
    frame_path TEXT NOT NULL DEFAULT '',
    frame_ts REAL,
    era TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT '',
    row_index INTEGER NOT NULL DEFAULT 0,
    group_name TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    last REAL,
    chg REAL,
    chg_pct REAL,
    occluded INTEGER NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id, frame_path, row_index, ticker)
);

CREATE INDEX IF NOT EXISTS idx_komar_panel_positions_video
    ON komar_panel_positions(video_id);

CREATE INDEX IF NOT EXISTS idx_komar_panel_positions_date
    ON komar_panel_positions(session_date);

CREATE INDEX IF NOT EXISTS idx_komar_panel_positions_ticker
    ON komar_panel_positions(ticker);




-- FundedMind session setups (paired from trade_signals)
--
-- One row per collapsed setup on a live desk video. Week Recap videos do
-- not create setup rows; they stamp recap_verdict / recap_evidence onto
-- setups whose session_date falls in the recap week.
CREATE TABLE IF NOT EXISTS fundedmind_setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    session_date TEXT NOT NULL DEFAULT '',
    host TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    start_sec REAL,
    end_sec REAL,
    entry_price REAL,
    stop_price REAL,
    targets_json TEXT NOT NULL DEFAULT '[]',
    ticker_from TEXT NOT NULL DEFAULT '',
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    score REAL NOT NULL DEFAULT 0,
    evidence_json TEXT NOT NULL DEFAULT '[]',
    events_json TEXT NOT NULL DEFAULT '[]',
    recap_verdict TEXT NOT NULL DEFAULT '',
    recap_evidence TEXT NOT NULL DEFAULT '',
    recap_video_id TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fundedmind_setups_video
    ON fundedmind_setups(video_id);

CREATE INDEX IF NOT EXISTS idx_fundedmind_setups_day
    ON fundedmind_setups(session_date);

CREATE INDEX IF NOT EXISTS idx_fundedmind_setups_ticker
    ON fundedmind_setups(ticker);

CREATE INDEX IF NOT EXISTS idx_fundedmind_setups_parser
    ON fundedmind_setups(parser_version);

-- martinlukkt: a trade he stated, one row per statement.
-- A row with no ticker is kept: the verb was read and the subject was not,
-- and dropping it would hide the miss. trade_signals gets only the rows
-- that name a ticker.
CREATE TABLE IF NOT EXISTS martinlukkt_trade_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    video_id TEXT NOT NULL,
    transcript_id INTEGER NOT NULL,
    segment_index INTEGER NOT NULL,
    event_time_sec REAL,
    session_date TEXT NOT NULL DEFAULT '',
    session_kind TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    action TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    ticker_from TEXT NOT NULL DEFAULT '',
    -- What the ASR wrote, beside what it resolves to. A row whose raw ticker
    -- is not the ticker is a correction, and a row whose ticker is empty is a
    -- mishearing the reader did not repair.
    raw_ticker TEXT NOT NULL DEFAULT '',
    resolve_why TEXT NOT NULL DEFAULT '',
    price REAL,
    stop_price REAL,
    verb TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_martinlukkt_actions_video
    ON martinlukkt_trade_actions(video_id);

CREATE INDEX IF NOT EXISTS idx_martinlukkt_actions_ticker
    ON martinlukkt_trade_actions(ticker);


-- X (x.com) interpretations -------------------------------------------------
--
-- See docs/x-source-plan.md. Derived from the tracked post archive
-- (data/x_pipeline/archive/) and the downloaded images. A reader version on
-- every row, evidence on every row.

-- One row per (image, reader). The OCR text and the vision reading of an
-- image. This table is ALSO the vision cache: a vision call costs money, so
-- its answer is tracked (a fresh clone must not pay for it again) and keyed
-- by (md5, reader, reader_version, model).
CREATE TABLE IF NOT EXISTS x_image_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    md5 TEXT NOT NULL,
    post_id TEXT NOT NULL,
    media_key TEXT NOT NULL DEFAULT '',
    account_id INTEGER,
    handle TEXT NOT NULL DEFAULT '',
    -- tesseract | vision
    reader TEXT NOT NULL,
    -- the prompt/parser version of that reader
    reader_version TEXT NOT NULL,
    -- the Claude model id for reader = vision, empty otherwise
    model TEXT NOT NULL DEFAULT '',
    -- chart | portfolio | watchlist | fill | text_screenshot | other | unknown
    image_class TEXT NOT NULL DEFAULT 'unknown',
    class_confidence REAL,
    legend_ticker TEXT NOT NULL DEFAULT '',
    legend_timeframe TEXT NOT NULL DEFAULT '',
    tickers_json TEXT NOT NULL DEFAULT '[]',
    -- the full reader output (vision: the structured JSON)
    reading_json TEXT NOT NULL DEFAULT '{}',
    -- ok | refused | error | skipped
    status TEXT NOT NULL DEFAULT 'ok',
    status_detail TEXT NOT NULL DEFAULT '',
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd_est REAL,
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (md5, reader, reader_version, model)
);

CREATE INDEX IF NOT EXISTS idx_x_image_readings_post ON x_image_readings(post_id);

-- One row per (snapshot post, account label, side, ticker): a holdings
-- listing as the post showed it. A vision row counts only when the OCR
-- words of the same image corroborate it (row_verified = 1).
CREATE TABLE IF NOT EXISTS x_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    account_id INTEGER NOT NULL,
    handle TEXT NOT NULL,
    snapshot_post_id TEXT NOT NULL,
    as_of_date TEXT NOT NULL,
    -- post_time | stated
    as_of_basis TEXT NOT NULL DEFAULT 'post_time',
    -- text_list | image_portfolio | image_vision
    source TEXT NOT NULL,
    account_label TEXT NOT NULL DEFAULT '',
    side TEXT NOT NULL DEFAULT 'long',
    ticker TEXT NOT NULL,
    weight_pct REAL,
    shares REAL,
    avg_cost REAL,
    market_value REAL,
    gain_pct REAL,
    snapshot_complete INTEGER NOT NULL DEFAULT 0,
    row_verified INTEGER NOT NULL DEFAULT 1,
    verify_detail TEXT NOT NULL DEFAULT '',
    image_md5 TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_x_positions_snapshot ON x_positions(snapshot_post_id);

CREATE INDEX IF NOT EXISTS idx_x_positions_ticker
    ON x_positions(account_id, ticker, as_of_date);


-- Sam Swing Trades public closed-trade log --------------------------------
--
-- One row per published closed trade. return_pct is the site's per-trade
-- return, net of commissions; it is not an account return. The site does not
-- publish position size or entry/exit prices in its all-trades table.

-- Text claims from X posts (Phase 6). Written by tools/runXPipeline.js claims.
CREATE TABLE IF NOT EXISTS x_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    post_id TEXT NOT NULL,
    posted_at TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    bias TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',
    -- low | medium | high, from the shared engine
    confidence TEXT NOT NULL DEFAULT '',
    -- the shared engine's score, 0..1. This is what the ledger reads,
    -- and the transcript family writes the same shape.
    confidence_score REAL,
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    evidence_text TEXT NOT NULL DEFAULT '',
    evidence_index INTEGER NOT NULL DEFAULT 0,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(post_id, ticker, bias, claim_kind, evidence_index, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_x_signals_handle ON x_signals(handle);
CREATE INDEX IF NOT EXISTS idx_x_signals_ticker ON x_signals(ticker);
CREATE INDEX IF NOT EXISTS idx_x_signals_date ON x_signals(as_of_date);

CREATE TABLE IF NOT EXISTS sam_swing_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trade_id TEXT NOT NULL UNIQUE,
    ticker TEXT NOT NULL,
    bought_date TEXT NOT NULL DEFAULT '',
    sold_date TEXT NOT NULL,
    return_pct REAL NOT NULL,
    held_trading_days INTEGER NOT NULL CHECK (held_trading_days >= 0),
    detail_verified INTEGER NOT NULL DEFAULT 0 CHECK (detail_verified IN (0, 1)),
    detail_evidence TEXT NOT NULL DEFAULT '',
    detail_parser_version TEXT NOT NULL DEFAULT '',
    trade_url TEXT NOT NULL UNIQUE,
    source_page_url TEXT NOT NULL,
    first_observed_at TEXT NOT NULL,
    evidence_text TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sam_swing_trades_sold_date
    ON sam_swing_trades(sold_date, ticker);

CREATE INDEX IF NOT EXISTS idx_sam_swing_trades_ticker
    ON sam_swing_trades(ticker, sold_date);

-- Ivanhoff Trades published workbook -------------------------------------
--
-- The workbook is one source with several year tabs. Each published row is
-- retained as a trade leg because the author records partial exits as
-- separate rows. The result is source evidence, not an input to direction.

CREATE TABLE IF NOT EXISTS ivanhoff_sheet_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sheet_name TEXT NOT NULL UNIQUE,
    sheet_gid TEXT NOT NULL,
    sheet_kind TEXT NOT NULL DEFAULT 'trades',
    source_url TEXT NOT NULL,
    csv_url TEXT NOT NULL,
    raw_path TEXT NOT NULL DEFAULT '',
    csv_sha256 TEXT NOT NULL,
    file_bytes INTEGER NOT NULL DEFAULT 0,
    row_count INTEGER NOT NULL DEFAULT 0,
    parsed_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    first_date TEXT NOT NULL DEFAULT '',
    last_date TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL,
    parser_version TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ivanhoff_sheet_runs_gid
    ON ivanhoff_sheet_runs(sheet_gid);

CREATE TABLE IF NOT EXISTS ivanhoff_trade_legs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    row_key TEXT NOT NULL UNIQUE,
    sheet_name TEXT NOT NULL,
    sheet_gid TEXT NOT NULL,
    source_row INTEGER NOT NULL,
    raw_symbol TEXT NOT NULL,
    ticker TEXT NOT NULL DEFAULT '',
    instrument_kind TEXT NOT NULL DEFAULT 'unknown',
    option_type TEXT NOT NULL DEFAULT '',
    contract_text TEXT NOT NULL DEFAULT '',
    expiry_text TEXT NOT NULL DEFAULT '',
    strike_low REAL,
    strike_high REAL,
    entry_price REAL,
    entry_price_raw TEXT NOT NULL DEFAULT '',
    entry_date TEXT NOT NULL DEFAULT '',
    entry_date_raw TEXT NOT NULL DEFAULT '',
    exit_price REAL,
    exit_price_raw TEXT NOT NULL DEFAULT '',
    exit_date TEXT NOT NULL DEFAULT '',
    exit_date_raw TEXT NOT NULL DEFAULT '',
    result_pct REAL,
    result_raw TEXT NOT NULL DEFAULT '',
    comments TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL DEFAULT '',
    parse_status TEXT NOT NULL DEFAULT 'ok',
    parse_warnings_json TEXT NOT NULL DEFAULT '[]',
    evidence_text TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_entry_date
    ON ivanhoff_trade_legs(entry_date, ticker);

CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_exit_date
    ON ivanhoff_trade_legs(exit_date, ticker);

CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_ticker
    ON ivanhoff_trade_legs(ticker, entry_date);

-- Clement (cletibals) caption-derived posts and ideas.
CREATE TABLE IF NOT EXISTS clement_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'clement',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    as_of_source TEXT NOT NULL DEFAULT '',
    post_kind TEXT NOT NULL DEFAULT 'other',
    title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    image_count INTEGER NOT NULL DEFAULT 0,
    primary_attachment_id TEXT NOT NULL DEFAULT '',
    idea_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_clement_posts_date
    ON clement_posts(as_of_date, post_kind);
CREATE INDEX IF NOT EXISTS idx_clement_posts_message
    ON clement_posts(message_id);

CREATE TABLE IF NOT EXISTS clement_ideas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'clement',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'mention',
    theme TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    confidence TEXT NOT NULL DEFAULT 'medium',
    source TEXT NOT NULL DEFAULT 'caption',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_clement_ideas_date_ticker
    ON clement_ideas(as_of_date, ticker);
CREATE INDEX IF NOT EXISTS idx_clement_ideas_message
    ON clement_ideas(message_id);
CREATE INDEX IF NOT EXISTS idx_clement_ideas_ticker
    ON clement_ideas(ticker, as_of_date);

CREATE TABLE IF NOT EXISTS clement_daily_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'clement',
    message_id INTEGER,
    discord_message_id TEXT NOT NULL DEFAULT '',
    attachment_id TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    split_x INTEGER,
    split_frac REAL,
    split_method TEXT NOT NULL DEFAULT '',
    daily_buy_signal INTEGER,
    weekly_buy_signal INTEGER,
    above_rising_5dma INTEGER,
    traction_last_5 INTEGER,
    net_52w_hl_positive INTEGER,
    technical_theme TEXT NOT NULL DEFAULT '',
    focus_themes TEXT NOT NULL DEFAULT '',
    situational_awareness TEXT NOT NULL DEFAULT '',
    emotional_analysis TEXT NOT NULL DEFAULT '',
    left_ocr_path TEXT NOT NULL DEFAULT '',
    right_ocr_path TEXT NOT NULL DEFAULT '',
    image_path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_clement_daily_plans_date
    ON clement_daily_plans(as_of_date);

CREATE TABLE IF NOT EXISTS clement_watchlist_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    ticker TEXT NOT NULL,
    mentions INTEGER NOT NULL DEFAULT 0,
    long_ideas INTEGER NOT NULL DEFAULT 0,
    short_ideas INTEGER NOT NULL DEFAULT 0,
    focus_or_watch INTEGER NOT NULL DEFAULT 0,
    first_date TEXT NOT NULL DEFAULT '',
    last_date TEXT NOT NULL DEFAULT '',
    span_days INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clement_watchlist_ticker ON clement_watchlist_stats(ticker);

CREATE TABLE IF NOT EXISTS clement_theme_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    theme TEXT NOT NULL,
    mentions INTEGER NOT NULL DEFAULT 0,
    tickers TEXT NOT NULL DEFAULT '',
    first_date TEXT NOT NULL DEFAULT '',
    last_date TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- X trade actions (Phase 7)
CREATE TABLE IF NOT EXISTS x_trade_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    account_id TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    post_id TEXT NOT NULL,
    as_of_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    action TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'long',
    price REAL,
    size_pct REAL,
    evidence_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(post_id, ticker, action, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_x_trade_actions_handle ON x_trade_actions(handle);
CREATE INDEX IF NOT EXISTS idx_x_trade_actions_ticker ON x_trade_actions(ticker);

-- X position episodes (Phase 7)
CREATE TABLE IF NOT EXISTS x_episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    account_id TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'long',
    entry_date TEXT NOT NULL DEFAULT '',
    exit_date TEXT NOT NULL DEFAULT '',
    entry_weight REAL,
    exit_weight REAL,
    entry_price REAL,
    exit_price REAL,
    source TEXT NOT NULL DEFAULT '',
    evidence_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_x_episodes_handle ON x_episodes(handle);
CREATE INDEX IF NOT EXISTS idx_x_episodes_ticker ON x_episodes(ticker);

-- X setups lifecycle (Phase 8)
CREATE TABLE IF NOT EXISTS x_setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    account_id TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    post_id TEXT NOT NULL,
    as_of_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    bias TEXT NOT NULL DEFAULT '',
    side TEXT NOT NULL DEFAULT 'long',
    trigger_price REAL,
    stop_price REAL,
    target_price REAL,
    pattern TEXT NOT NULL DEFAULT '',
    timeframe TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'open',
    final_state TEXT NOT NULL DEFAULT 'open',
    triggered_at TEXT NOT NULL DEFAULT '',
    closed_at TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL DEFAULT '',
    history_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(post_id, ticker, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_x_setups_handle ON x_setups(handle);
CREATE INDEX IF NOT EXISTS idx_x_setups_ticker ON x_setups(ticker);

-- X claim outcomes (Phase 9)
CREATE TABLE IF NOT EXISTS x_outcomes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    handle TEXT NOT NULL DEFAULT '',
    post_id TEXT NOT NULL DEFAULT '',
    as_of_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    bias TEXT NOT NULL DEFAULT '',
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    return_1w REAL,
    return_1m REAL,
    hit_1w INTEGER,
    hit_1m INTEGER,
    spy_return_1w REAL,
    spy_return_1m REAL,
    -- The ALIGNED excess: sign * (ticker return - the same call on SPY),
    -- with the sign the DIRECTION of the claim. The same value and the
    -- same name every other source's outcome table uses
    -- (`excess_aligned_1w`).
    excess_aligned_1w REAL,
    excess_aligned_1m REAL,
    live_vs_backfill TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(post_id, ticker, bias, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_x_outcomes_handle ON x_outcomes(handle);

-- KryptoSpace podcast (src/kryptospace/) ------------------------------------
--
-- One row per RSS episode. The catalog row (`videos`, channel
-- 'kryptospace') stays small, because the catalog has a 60 MB budget; the
-- episode's metadata, its show notes and the state of its two transcript
-- routes live here.
--
-- TWO TRANSCRIPT ROUTES, and both are recorded (the user's rule,
-- 2026-12-03): Deepgram on the RSS enclosure is the PRIMARY (diarized, so a
-- call can be attributed to a person), and the YouTube Czech auto-captions
-- are ALWAYS fetched as well -- they are the fallback when the Deepgram
-- account is exhausted. `primary_provider` says which one
-- `video_transcripts` currently holds.
CREATE TABLE IF NOT EXISTS kryptospace_episodes (
    video_id TEXT PRIMARY KEY,
    guid TEXT NOT NULL,
    episode_number INTEGER,
    season_number INTEGER,
    episode_type TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    -- The instant (UTC) and the date the PUBLISHER wrote (its own offset).
    published_at TEXT NOT NULL DEFAULT '',
    publish_date TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER,
    enclosure_url TEXT NOT NULL DEFAULT '',
    enclosure_bytes INTEGER NOT NULL DEFAULT 0,
    enclosure_type TEXT NOT NULL DEFAULT '',
    notes_text TEXT NOT NULL DEFAULT '',
    notes_links_json TEXT NOT NULL DEFAULT '[]',
    -- The classification (src/kryptospace/contentFilter.js). Nothing is
    -- quarantined: a founder interview or a sponsored series is TAGGED.
    series TEXT NOT NULL DEFAULT '',
    series_number INTEGER,
    kind TEXT NOT NULL DEFAULT '',
    participants_json TEXT NOT NULL DEFAULT '[]',
    guests_json TEXT NOT NULL DEFAULT '[]',
    affiliations_json TEXT NOT NULL DEFAULT '[]',
    sponsor_links_json TEXT NOT NULL DEFAULT '[]',
    -- The YouTube mirror (src/kryptospace/youtubeMatch.js).
    youtube_ids_json TEXT NOT NULL DEFAULT '[]',
    youtube_match TEXT NOT NULL DEFAULT '',
    -- The Deepgram route.
    audio_bytes INTEGER,
    audio_duration_sec REAL,
    deepgram_status TEXT NOT NULL DEFAULT '',
    deepgram_error TEXT NOT NULL DEFAULT '',
    deepgram_path TEXT NOT NULL DEFAULT '',
    deepgram_segments INTEGER,
    deepgram_speakers INTEGER,
    deepgram_model TEXT NOT NULL DEFAULT '',
    deepgram_at TEXT NOT NULL DEFAULT '',
    -- The YouTube caption route.
    caption_status TEXT NOT NULL DEFAULT '',
    caption_error TEXT NOT NULL DEFAULT '',
    caption_youtube_id TEXT NOT NULL DEFAULT '',
    caption_language TEXT NOT NULL DEFAULT '',
    caption_path TEXT NOT NULL DEFAULT '',
    caption_segments INTEGER,
    caption_at TEXT NOT NULL DEFAULT '',
    -- Which route `video_transcripts` holds: 'deepgram', 'youtube_auto' or ''.
    primary_provider TEXT NOT NULL DEFAULT '',
    catalog_run_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_kryptospace_episodes_date ON kryptospace_episodes(publish_date);
CREATE INDEX IF NOT EXISTS idx_kryptospace_episodes_series ON kryptospace_episodes(series);

-- Who each diarized voice IS. Deepgram labels voices 0, 1, 2 per
-- recording and never names them; src/kryptospace/speakers.js names them
-- from the transcript's own evidence (a self-introduction, the host
-- addressing a guest by name) and records the evidence. A voice that
-- cannot be named stays unnamed (person = '') -- its calls are kept but
-- are not scored to anyone, because every score is PER PERSON.
CREATE TABLE IF NOT EXISTS kryptospace_speakers (
    video_id TEXT NOT NULL,
    speaker_label TEXT NOT NULL,
    person TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    confidence REAL,
    evidence TEXT NOT NULL DEFAULT '',
    talk_seconds REAL,
    segment_count INTEGER,
    parser_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (video_id, speaker_label)
);

-- Every turn of a KryptoSpace transcript, and who said it
-- (tools/attributeKryptospaceSpeakers.js). The claims are attributed to a
-- PERSON through this table, because every score in this source is per
-- person. A turn nobody can be named for keeps `person = ''` and its
-- `method` says why: `no_turn_markers` (older captions carry no ">>"),
-- `unnamed_voice` (a guest the episode's metadata does not name), or
-- `unattributed` (the model was not sure enough). The text is NOT stored
-- here -- it is in the tracked transcript, between the two segment indices.
CREATE TABLE IF NOT EXISTS kryptospace_turns (
    video_id TEXT NOT NULL,
    turn_index INTEGER NOT NULL,
    provider TEXT NOT NULL DEFAULT '',
    route TEXT NOT NULL DEFAULT '',
    start_sec REAL,
    end_sec REAL,
    segment_start_index INTEGER,
    segment_end_index INTEGER,
    speaker_label TEXT NOT NULL DEFAULT '',
    person TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    confidence REAL,
    text_chars INTEGER,
    parser_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (video_id, turn_index)
);

CREATE INDEX IF NOT EXISTS idx_kryptospace_turns_person ON kryptospace_turns(person);

-- The calls read out of a KryptoSpace transcript, one per
-- (episode, turn, subject, direction, kind).
--
-- A claim carries the TURN it was said in, and the turn carries the person
-- (kryptospace_turns), so every score downstream is per person. A turn that
-- could not be attributed has person = '' and its claims are kept and not
-- scored to anyone.
--
-- claim_kind is the scoring gate:
--   forward        a call about where the price goes        SCORED
--   position       what the speaker says he holds or does   recorded, not scored
--                  (measured precision 60 % -- too low to score)
--   condition      the verb is inside an IF clause          not a call
--   reported       somebody else's view                     not his call
--   question       the host asking                          not a call
--   present        a description of now                     already happened
--   retrospective  what the price did                       already happened
--
-- The evidence is the window the claim was read from, and it is NOT NULL:
-- a claim that cannot be read back against its words is not a claim.
CREATE TABLE IF NOT EXISTS kryptospace_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    video_id TEXT NOT NULL,
    episode_number INTEGER,
    publish_date TEXT NOT NULL DEFAULT '',
    turn_index INTEGER NOT NULL,
    char_index INTEGER NOT NULL DEFAULT 0,
    provider TEXT NOT NULL DEFAULT '',
    route TEXT NOT NULL DEFAULT '',
    -- Who said it, from kryptospace_turns. '' when the turn is unnamed.
    person TEXT NOT NULL DEFAULT '',
    attribution_method TEXT NOT NULL DEFAULT '',
    attribution_confidence REAL,
    subject TEXT NOT NULL DEFAULT '',
    subject_form TEXT NOT NULL DEFAULT '',
    -- window | anaphora. An anaphoric subject was not in the verb's own
    -- window; it is the last instrument the turn named, and it is scored
    -- apart because its precision was measured apart.
    subject_from TEXT NOT NULL DEFAULT 'window',
    proxy_ticker TEXT NOT NULL DEFAULT '',
    -- crypto | crypto_market | crypto_sector | stock | market | commodity
    scope TEXT NOT NULL DEFAULT '',
    -- bullish | bearish
    stance TEXT NOT NULL DEFAULT '',
    claim_kind TEXT NOT NULL DEFAULT '',
    -- will | may | if | expect | stance | doing | did | now
    modality TEXT NOT NULL DEFAULT '',
    negated INTEGER NOT NULL DEFAULT 0,
    rule TEXT NOT NULL DEFAULT '',
    direction_word TEXT NOT NULL DEFAULT '',
    horizon_text TEXT NOT NULL DEFAULT '',
    level_text TEXT NOT NULL DEFAULT '',
    certainty TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id, turn_index, subject, stance, claim_kind, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_kryptospace_claims_person
    ON kryptospace_claims(person, claim_kind);

CREATE INDEX IF NOT EXISTS idx_kryptospace_claims_date
    ON kryptospace_claims(publish_date, claim_kind);

-- Telegram signals and readings --------------------------------------------------
--
-- The INTERPRETATIONS of a Telegram post, and they are derived: they are
-- rebuilt by `tools/extractTelegramSignals.js` and can be dropped and
-- re-made at any time. The posts themselves are never rewritten.
--
-- They are their own tables rather than rows in `trade_signals`, for the
-- reason the O'Connell source is: `trade_signals` and `market_readings` are
-- TRANSCRIPT-shaped -- they carry a NOT NULL transcript_id that REFERENCES
-- video_transcripts(id) -- and a Telegram post has no transcript.
--
-- `telegram_signals` is a CALL: an instrument, a side, and the levels the
-- post gave. `telegram_readings` is a statement about the market ITSELF
-- (the crypto Fear & Greed index at a level), which is not a call on
-- anything and must not be scored as one.
CREATE TABLE IF NOT EXISTS telegram_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    channel_handle TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    posted_at TEXT NOT NULL DEFAULT '',
    posted_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    -- The quote of a pair: USDT for "XMR/USDT".
    quote TEXT NOT NULL DEFAULT '',
    -- pair | cashtag | dollar | token | name. How the writer MARKED the
    -- instrument, which is how a bare token and a cashtag are told apart.
    symbol_kind TEXT NOT NULL DEFAULT '',
    explicit_symbol INTEGER NOT NULL DEFAULT 0,
    -- buy | sell | add | exit | hold | ''. The action the post stated.
    action TEXT NOT NULL DEFAULT '',
    -- bullish | bearish | neutral | mixed.
    bias TEXT NOT NULL DEFAULT 'neutral',
    confidence_score REAL,
    entry_price REAL,
    target_price_low REAL,
    target_price_high REAL,
    stop_price REAL,
    leverage REAL,
    -- The call was conditional: the channel says what happens IF something
    -- holds, and it has not held yet.
    conditional INTEGER NOT NULL DEFAULT 0,
    -- forward | reported | retrospective, the same three the transcript
    -- sources use. A `reported` row is a call the channel is REPORTING
    -- ("nakoupil jsem další akcie"); a `retrospective` row is a call being
    -- GRADED ("loni jsem byl bullish na X"), and the outcome scoring
    -- excludes it.
    claim_kind TEXT NOT NULL DEFAULT 'forward'
        CHECK (claim_kind IN ('forward', 'retrospective', 'reported')),
    -- The EXACT post text this signal was read from. A signal without its
    -- evidence is not checkable, so this is NOT NULL.
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(channel_handle, message_id, ticker, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_telegram_signals_ticker
    ON telegram_signals(ticker, posted_date);

CREATE INDEX IF NOT EXISTS idx_telegram_signals_channel
    ON telegram_signals(channel_handle, posted_date);

CREATE TABLE IF NOT EXISTS telegram_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    channel_handle TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    posted_at TEXT NOT NULL DEFAULT '',
    posted_date TEXT NOT NULL DEFAULT '',
    -- crypto_fear_greed. The subject the reading is about.
    subject TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    -- The scale the value is on: 0-100 for the Fear & Greed index.
    scale TEXT NOT NULL DEFAULT '',
    value REAL,
    -- bullish | bearish | neutral.
    stance TEXT NOT NULL DEFAULT 'neutral',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(channel_handle, message_id, subject, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_telegram_readings_subject
    ON telegram_readings(subject, posted_date);


-- StockTwits daily readings ---------------------------------------------------
--
-- A day's mood about a ticker: how many messages, how many bullish, how
-- many bearish, and the net of them. This is a READING, not a call -- the
-- crowd is not a trader and the row says so -- and it is kept apart from
-- the call tables for the same reason `telegram_readings` is.
--
-- The readings carry the platform's own label count AND the project's own
-- reading count, because the interesting number in this table is the
-- AGREEMENT between them.
CREATE TABLE IF NOT EXISTS stocktwits_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    reading_date TEXT NOT NULL,
    messages INTEGER NOT NULL DEFAULT 0,
    labelled INTEGER NOT NULL DEFAULT 0,
    label_bullish INTEGER NOT NULL DEFAULT 0,
    label_bearish INTEGER NOT NULL DEFAULT 0,
    own_bullish INTEGER NOT NULL DEFAULT 0,
    own_bearish INTEGER NOT NULL DEFAULT 0,
    -- The net of the platform's labels: bullish minus bearish, over the
    -- labelled messages.
    label_net REAL,
    own_net REAL,
    -- How often the project's reader and the platform's label agreed, over
    -- the labelled messages. A reader that says "neutral" has not agreed,
    -- so this is the STRICT number.
    agreement REAL,
    -- How often the reader was RIGHT when it took a side, over the
    -- labelled messages it took a side on. A reader that is right 90 % of
    -- the time and speaks 5 % of the time is worth much less than one
    -- that is right 60 % of the time and speaks 60 %.
    precision REAL,
    -- How often the reader took a side at all, over the labelled
    -- messages.
    coverage REAL,
    -- The message with the most likes of the day: the crowd's own emphasis.
    top_message TEXT NOT NULL DEFAULT '',
    top_message_likes INTEGER,
    evidence_text TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(symbol, reading_date, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_stocktwits_readings_symbol
    ON stocktwits_readings(symbol, reading_date);


-- eToro claims ------------------------------------------------------------------
--
-- The theses a copy trader states about themselves, read out of their
-- profile: an instrument, a side, a year, and the evidence.
--
-- They are DERIVED, so they are rebuilt by the extractor and can be
-- dropped and re-made at any time. The profile itself is in the catalog.
CREATE TABLE IF NOT EXISTS copytrading_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    username TEXT NOT NULL,
    ticker TEXT NOT NULL,
    -- The company name the trader wrote, before it was resolved.
    company_name TEXT NOT NULL DEFAULT '',
    -- The action: buy | sell | hold.
    action TEXT NOT NULL DEFAULT '',
    -- bullish | bearish | neutral.
    bias TEXT NOT NULL DEFAULT 'neutral',
    -- The year the claim is about, when the trader gave one. A thesis with
    -- a year is a DATED call, and it is scored from that year.
    claim_year INTEGER,
    -- forward | reported | retrospective. A thesis about a year in the
    -- past is a call being GRADED; a thesis with no year is a call being
    -- made.
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    confidence_score REAL,
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(username, ticker, claim_year, evidence_text, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_copytrading_claims_ticker
    ON copytrading_claims(ticker, claim_year);

CREATE INDEX IF NOT EXISTS idx_copytrading_claims_username
    ON copytrading_claims(username);

-- The unified call table ---------------------------------------------------
--
-- ONE row per call, in ONE shape, from every source. The sources keep
-- their own modules and their own vocabulary; this table carries only
-- what they agree on, and each row says which source and which table it
-- came from, so a claim can always be opened to its evidence.
--
-- It is DERIVED: `tools/buildSourceCalls.js` rebuilds it, and the rows
-- are replaced rather than edited.
--
-- THE RULES THE ADAPTERS APPLY, AND WHY
--
--   call_kind     'call' counts in the consensus; 'idea' and 'holding'
--                 are stored but do NOT. A holding is a state and an idea
--                 is not a direction, and counting either would make
--                 agreement a measure of who holds the same popular names.
--   direction     'bullish' | 'bearish' only. A neutral or a mixed
--                 reading is not a side -- the same rule the StockTwits
--                 measurement taught: a reader that says "neutral" has
--                 not agreed with anything.
--   OPENINGS      for a source whose table records actions, only the
--                 action that OPENED a position counts. An 'exit' is the
--                 opposite of the decision that opened the position, and
--                 counting it as a bearish call is how a consensus comes
--                 out two-thirds bearish for no reason but bookkeeping.
CREATE TABLE IF NOT EXISTS source_calls (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    -- 'transcript:t3live', 'discord:drendel', 'podcast:kryptospace' ...
    source_id      TEXT NOT NULL,
    -- The INDEPENDENCE FAMILY. One vote per family.
    source_family  TEXT NOT NULL,
    -- 'call' | 'idea' | 'holding'
    call_kind      TEXT NOT NULL DEFAULT 'call',
    ticker         TEXT NOT NULL,
    direction      TEXT NOT NULL DEFAULT '',
    -- The source's own verb, kept: 'buy', 'open', 'long', 'setup' ...
    action         TEXT NOT NULL DEFAULT '',
    call_date      TEXT NOT NULL DEFAULT '',
    confidence     REAL,
    -- The SHARED verdict vocabulary (src/config/schema.js): forward |
    -- reported | retrospective | attributed | plan | present | condition |
    -- question. A source's own word is kept in `source_claim_kind`, and
    -- the ledger SCORES only `forward` and `reported`.
    claim_kind     TEXT NOT NULL DEFAULT 'forward',
    source_claim_kind TEXT NOT NULL DEFAULT '',
    evidence_text  TEXT NOT NULL DEFAULT '',
    -- The row this came from, so the evidence can be opened.
    ref_table      TEXT NOT NULL DEFAULT '',
    ref_id         INTEGER,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    -- The evidence pointer is part of the key, so TWO calls by one source
    -- on the same ticker on the same day are TWO rows and not one. The
    -- "one vote per source" rule belongs to the CONSENSUM, not to the
    -- table: an earlier version of this key dropped 894 of t3live's 9,246
    -- rows silently, and a table that quietly loses a fifth of its rows
    -- cannot be audited.
    UNIQUE(source_id, ticker, call_date, action, direction, ref_table, ref_id, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_source_calls_ticker_date
    ON source_calls(ticker, call_date);

CREATE INDEX IF NOT EXISTS idx_source_calls_source_date
    ON source_calls(source_id, call_date);

CREATE INDEX IF NOT EXISTS idx_source_calls_family_date
    ON source_calls(source_family, call_date);

-- The consensus ------------------------------------------------------------
--
-- One row per (ticker, date, direction) CLUSTER: a group of calls, from
-- two or more INDEPENDENT families, that agree on the same instrument and
-- the same side inside a window.
--
-- The conflicts are kept as well, because they are the more interesting
-- number: a ticker where two families disagree inside the window is where
-- the ledger earns its keep. `conflicting_families` counts them.
CREATE TABLE IF NOT EXISTS consensus_signals (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version       TEXT NOT NULL,
    ticker               TEXT NOT NULL,
    signal_date          TEXT NOT NULL,
    direction            TEXT NOT NULL,
    -- INDEPENDENT families that agreed -- the number that matters.
    family_count         INTEGER NOT NULL DEFAULT 0,
    -- Sources that agreed, which is >= family_count.
    source_count         INTEGER NOT NULL DEFAULT 0,
    conflicting_families INTEGER NOT NULL DEFAULT 0,
    -- The sources in the cluster, with their evidence pointers.
    members_json         TEXT NOT NULL DEFAULT '[]',
    window_days          INTEGER NOT NULL DEFAULT 5,
    created_at           TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(ticker, signal_date, direction, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_consensus_signals_ticker
    ON consensus_signals(ticker, signal_date);

CREATE INDEX IF NOT EXISTS idx_consensus_signals_date
    ON consensus_signals(signal_date);


-- Generic podcast claims (Hedgeye and other non-KryptoSpace shows)
-- KryptoSpace keeps kryptospace_claims (speaker + crypto scope).
CREATE TABLE IF NOT EXISTS podcast_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    show_key TEXT NOT NULL,
    episode_guid TEXT NOT NULL DEFAULT '',
    episode_id TEXT NOT NULL DEFAULT '',
    call_date TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',
    confidence REAL,
    claim_kind TEXT NOT NULL DEFAULT 'forward',
    person TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(show_key, episode_guid, ticker, direction, action, evidence_text, parser_version)
);

CREATE INDEX IF NOT EXISTS idx_podcast_claims_show_date
    ON podcast_claims(show_key, call_date);
CREATE INDEX IF NOT EXISTS idx_podcast_claims_ticker
    ON podcast_claims(ticker, call_date);

-- Unified desk projections (docs/unified-positions-dashboard-plan.md)
CREATE TABLE IF NOT EXISTS desk_holdings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    person_key TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL,
    source_family TEXT NOT NULL DEFAULT '',
    book_id TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'long',
    qty_basis TEXT NOT NULL DEFAULT 'unknown',
    qty_value REAL,
    as_of_date TEXT NOT NULL DEFAULT '',
    as_of_basis TEXT NOT NULL DEFAULT '',
    still_open INTEGER NOT NULL DEFAULT 1,
    confidence REAL,
    row_verified INTEGER NOT NULL DEFAULT 0,
    snapshot_complete INTEGER NOT NULL DEFAULT 0,
    claim_kind TEXT NOT NULL DEFAULT 'holding',
    evidence_text TEXT NOT NULL DEFAULT '',
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id INTEGER,
    url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(parser_version, source_id, book_id, ticker, side, as_of_date, ref_table, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_desk_holdings_person_date ON desk_holdings(person_key, as_of_date);
CREATE INDEX IF NOT EXISTS idx_desk_holdings_ticker ON desk_holdings(ticker, as_of_date);
CREATE INDEX IF NOT EXISTS idx_desk_holdings_source ON desk_holdings(source_id, as_of_date);

CREATE TABLE IF NOT EXISTS desk_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    person_key TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL,
    source_family TEXT NOT NULL DEFAULT '',
    book_id TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'long',
    event TEXT NOT NULL DEFAULT 'open',
    event_date TEXT NOT NULL DEFAULT '',
    price REAL,
    weight_delta REAL,
    return_pct REAL,
    still_open INTEGER NOT NULL DEFAULT 0,
    evidence_text TEXT NOT NULL DEFAULT '',
    ref_table TEXT NOT NULL DEFAULT '',
    ref_id INTEGER,
    url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(parser_version, source_id, book_id, ticker, side, event, event_date, ref_table, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_desk_trades_person_date ON desk_trades(person_key, event_date);
CREATE INDEX IF NOT EXISTS idx_desk_trades_ticker ON desk_trades(ticker, event_date);
CREATE INDEX IF NOT EXISTS idx_desk_trades_source ON desk_trades(source_id, event_date);

-- Lance Breitstein (docs/lancebreitstein-source-plan.md) -----------------
--
-- A paid course on a local folder (P:\courses_F\lanceBreitstein), so the
-- rows are the only tracked record of it and paths are RELATIVE to the
-- corpus root. Every table is keyed by a deterministic TEXT id and is
-- rewritten whole by tools/catalogLancebreitstein.js, so a re-run over an
-- unchanged corpus exports byte-identical records.

CREATE TABLE IF NOT EXISTS lanceb_documents (
    doc_id TEXT PRIMARY KEY,                 -- lanceb_doc_<kind>_<key>
    kind TEXT NOT NULL,                      -- report_card | case_notes | top_opps | handout | third_party | unknown
    title TEXT NOT NULL DEFAULT '',
    rel_path TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    checksum TEXT NOT NULL DEFAULT '',       -- md5
    page_count INTEGER NOT NULL DEFAULT 0,
    image_count INTEGER NOT NULL DEFAULT 0,
    text_chars INTEGER NOT NULL DEFAULT 0,   -- 0 = no text layer
    producer TEXT NOT NULL DEFAULT '',
    session_date TEXT NOT NULL DEFAULT '',   -- YYYYMMDD or YYYYMM
    session_date_precision TEXT NOT NULL DEFAULT '',  -- day | month | ''
    session_date_source TEXT NOT NULL DEFAULT '',     -- content | filename | ''
    filename_date TEXT NOT NULL DEFAULT '',
    date_conflict INTEGER NOT NULL DEFAULT 0,
    read_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS lanceb_videos (
    video_id TEXT PRIMARY KEY,               -- lanceb_vid_<kind>_<key>
    kind TEXT NOT NULL,                      -- see src/lancebreitstein/channel.js VIDEO_KINDS
    title TEXT NOT NULL DEFAULT '',
    rel_path TEXT NOT NULL,
    folder TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    fingerprint TEXT NOT NULL DEFAULT '',    -- size + md5 of the first and last MiB
    duration_sec REAL,
    width INTEGER,
    height INTEGER,
    video_codec TEXT NOT NULL DEFAULT '',
    has_audio INTEGER NOT NULL DEFAULT 0,
    lesson_number INTEGER,                   -- a numbered Magnum Opus lesson
    session_date TEXT NOT NULL DEFAULT '',   -- from the NAME for now; the screen dates it later
    session_date_precision TEXT NOT NULL DEFAULT '',
    session_date_source TEXT NOT NULL DEFAULT '',
    date_candidates_json TEXT NOT NULL DEFAULT '[]',  -- an ambiguous compact code's readings
    month_week INTEGER,                      -- "_october2026_w1" -> 1
    duplicate_of TEXT NOT NULL DEFAULT '',   -- the canonical copy's video_id
    duplicate_kind TEXT NOT NULL DEFAULT '', -- identical | same_content
    probe_error TEXT NOT NULL DEFAULT ''
);

-- One row per Daily Report Card: the header and the parse's own verdict.
CREATE TABLE IF NOT EXISTS lanceb_report_cards (
    doc_id TEXT PRIMARY KEY,
    card_date TEXT NOT NULL,                 -- YYYYMMDD, from the card's own header
    grade TEXT NOT NULL DEFAULT '',          -- A++ .. F-, '' when absent or not a grade
    grade_raw TEXT NOT NULL DEFAULT '',
    grade_uncertain INTEGER NOT NULL DEFAULT 0,  -- the author wrote "B?"
    grade_source TEXT NOT NULL DEFAULT '',   -- header | grade_section | ''
    pnl_usd REAL,                            -- the day's reported P&L; NULL when absent or ambiguous
    pnl_text TEXT NOT NULL DEFAULT '',
    pnl_note TEXT NOT NULL DEFAULT '',       -- multiple_amounts | unknown | ''
    header_raw TEXT NOT NULL DEFAULT '',
    goal TEXT NOT NULL DEFAULT '',
    segment_columns TEXT NOT NULL DEFAULT '',
    segment_count INTEGER NOT NULL DEFAULT 0,
    trade_count INTEGER NOT NULL DEFAULT 0,
    issues_json TEXT NOT NULL DEFAULT '[]',
    parser_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lanceb_report_cards_date ON lanceb_report_cards(card_date);

-- The card's labelled sections, in order. RETROSPECTIVE text: a journal.
CREATE TABLE IF NOT EXISTS lanceb_card_sections (
    doc_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    section TEXT NOT NULL,                   -- goal | solution | overview | learned | changes | ...
    label TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (doc_id, ord)
);

-- The per-segment self-grades. The middle columns change by era
-- (ptd_only vs selectivity); a column the card does not carry is ''.
CREATE TABLE IF NOT EXISTS lanceb_card_segments (
    doc_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    segment TEXT NOT NULL,                   -- Temp | 9:30-11 | 11-12 | 12-2 | 2-4
    grade TEXT NOT NULL DEFAULT '',
    ptd_only TEXT NOT NULL DEFAULT '',
    selectivity TEXT NOT NULL DEFAULT '',
    sizing TEXT NOT NULL DEFAULT '',
    in_my_favor TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (doc_id, ord)
);

-- The per-trade blocks: "DXC: +$80k" and the prose under it. A realised
-- result he REPORTED, not a forward call.
CREATE TABLE IF NOT EXISTS lanceb_card_trades (
    doc_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    card_date TEXT NOT NULL,
    subject TEXT NOT NULL,                   -- as written: "BMY/CELG", "ACB.T", "OIL"
    tickers TEXT NOT NULL DEFAULT '',        -- comma-separated symbols, themes removed
    themes TEXT NOT NULL DEFAULT '',         -- OIL, WEEDS, MARKET ...
    pnl_usd REAL,
    pnl_text TEXT NOT NULL DEFAULT '',
    section TEXT NOT NULL DEFAULT '',        -- the section the block sat in
    text TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (doc_id, ord)
);
CREATE INDEX IF NOT EXISTS idx_lanceb_card_trades_date ON lanceb_card_trades(card_date);
-- The dated items of the Top Opps summaries and the case notes: a heading
-- (subject, date, the video time range) and its bullets. RETROSPECTIVE.
CREATE TABLE IF NOT EXISTS lanceb_doc_items (
    doc_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    doc_kind TEXT NOT NULL,                  -- top_opps | case_notes
    heading TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    tickers TEXT NOT NULL DEFAULT '',        -- the heading's leading all-caps run
    themes TEXT NOT NULL DEFAULT '',         -- a mixed-case subject ("China")
    event_date TEXT NOT NULL DEFAULT '',     -- YYYYMMDD from the heading, or ''
    event_date_precision TEXT NOT NULL DEFAULT '',
    month TEXT NOT NULL DEFAULT '',          -- YYYYMM the document covers (top_opps)
    dates_json TEXT NOT NULL DEFAULT '[]',   -- day-dates the bullets name
    video_id TEXT NOT NULL DEFAULT '',       -- the dissection video the range points into
    video_start_sec INTEGER,
    video_end_sec INTEGER,
    bullet_count INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL DEFAULT '',           -- the bullets, one per line
    parser_version TEXT NOT NULL,
    PRIMARY KEY (doc_id, ord)
);
CREATE INDEX IF NOT EXISTS idx_lanceb_doc_items_date ON lanceb_doc_items(event_date);

-- Tickers named in the report cards' prose, confirmed by the corpus's own
-- trade subjects or the SEC list (src/lancebreitstein/mentions.js).
CREATE TABLE IF NOT EXISTS lanceb_card_mentions (
    doc_id TEXT NOT NULL,
    card_date TEXT NOT NULL,
    origin TEXT NOT NULL,                    -- section:<key> | trade:<ord> | segment:<ord>
    ticker TEXT NOT NULL,
    mention_count INTEGER NOT NULL DEFAULT 1,
    confirmed_by TEXT NOT NULL,              -- trade_subject | instrument | sec
    context TEXT NOT NULL DEFAULT '',
    parser_version TEXT NOT NULL,
    PRIMARY KEY (doc_id, origin, ticker)
);
CREATE INDEX IF NOT EXISTS idx_lanceb_card_mentions_ticker ON lanceb_card_mentions(ticker, card_date);
-- PHASE-3 EVIDENCE TABLES. These are written by tools/dateLancebVideos.js,
-- not by the catalog: a catalog run never deletes them. It only sets
-- `status` to 'stale' when the video they were read from is gone or its
-- fingerprint changed (src/lancebreitstein/schema.js markStaleEvidence).

-- One OCR reading of one screen region in one sampled frame.
CREATE TABLE IF NOT EXISTS lanceb_frame_dates (
    frame_id TEXT PRIMARY KEY,               -- <video_id>@<frame_sec>#<region>
    video_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL DEFAULT '',    -- lanceb_videos.fingerprint when read
    frame_sec REAL NOT NULL,
    region TEXT NOT NULL,                    -- top_bar | chart_header | taskbar | ondemand | post
    crop_json TEXT NOT NULL DEFAULT '{}',    -- {x,y,w,h} in source pixels
    ocr_engine TEXT NOT NULL DEFAULT '',     -- tesseract | easyocr
    raw_text TEXT NOT NULL DEFAULT '',       -- only the matched date snippet, not screen prose
    candidates_json TEXT NOT NULL DEFAULT '[]',  -- [{role, month, day, year?, raw}]
    reader_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'current'   -- current | stale
);
CREATE INDEX IF NOT EXISTS idx_lanceb_frame_dates_video ON lanceb_frame_dates(video_id);

-- The resolved date disposition of one video. Kept apart from
-- lanceb_videos.session_date (the FILENAME hint) on purpose.
CREATE TABLE IF NOT EXISTS lanceb_video_dates (
    video_id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL DEFAULT '',
    disposition TEXT NOT NULL,               -- verified | partial | ambiguous | replay_only | evergreen | no_date_observed | error
    recording_date TEXT NOT NULL DEFAULT '', -- YYYYMMDD | YYYYMM | --MMDD (no year)
    recording_precision TEXT NOT NULL DEFAULT '',  -- day | month | month_day | ''
    replay_date TEXT NOT NULL DEFAULT '',    -- an OnDemand date: the example, not the session
    year_source TEXT NOT NULL DEFAULT '',    -- chart_live | filename | doc_link | report_card | manual | ''
    evidence_json TEXT NOT NULL DEFAULT '[]',     -- the frame_ids behind the answer
    conflicts_json TEXT NOT NULL DEFAULT '[]',
    manual_reason TEXT NOT NULL DEFAULT '',  -- set when a label from config/ decided it
    error TEXT NOT NULL DEFAULT '',
    reader_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'current'   -- current | stale
);

-- Pavel Hala's public SpreadCharts research archive. The article body is
-- plain public text only; chart image payloads and anything after the
-- premium continuation gate are not stored.
CREATE TABLE IF NOT EXISTS pavelhala_research_runs (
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

CREATE TABLE IF NOT EXISTS pavelhala_articles (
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
    ON pavelhala_articles(detail_status, date);

-- Conservative, non-ticker observations from Pavel Hala's public article
-- prose. These remain evidence records until a separate review promotes a
-- supported reading to the shared call ledger.
CREATE TABLE IF NOT EXISTS pavelhala_article_readings (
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
    ON pavelhala_article_readings(article_id);
