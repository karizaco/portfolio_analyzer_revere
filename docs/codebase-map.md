# Codebase map

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: the short map in `AGENTS.md`; the per-source docs in `docs/sources/`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 1325-1407 (6858bf3) -->
## Codebase map

### Entry points
- `tools/whiteboard_worker.py` — catalog, screenshot, OCR worker (Python CLI)
- `tools/scanVideoWithOcr.js` — per-video OCR + capture (Node.js CLI)
- `tools/evalParserReplay.js` — replay the captured logs through the current parser and score it (see below)
- `tools/evalRevere.js` — score the Revere whiteboard path against `data/revere_ground_truth.json` (see below)
- `tools/scoreCurrentParser.js` — score the CURRENT parser against the Qullamaggie ground truth using the recorded OCR words of the newest log per date (no OCR runs)
- `tools/measureParserChange.js` — read the same transcripts through the OLD and the NEW transcript extractor side by side and print what changed (the instrument for a change to `src/sevcik/signalExtractor.js`)
- `tools/reparseCaptures.js` — re-parse a run’s recorded captures with the current parser and print each capture’s own reading (the per-capture view under the per-date one)
- `tools/aggregateScanResults.js` — merge scan output into `analysis.json`
- `tools/aggregateOcrTimeline.js` — merge into `timeline.json`
- `tools/viewTimeline.html` — interactive timeline viewer
- `tools/fetchSevcikTranscripts.js` — fetch Sevcik transcripts (captions → speech-to-text) (see below)
- `tools/extractSevcikSignals.js` — run the signal extractor over the stored transcripts (see below)
- `tools/aggregateSevcikSignals.js` — write the Sevcik CSVs, JSON and dashboard (see below)
- `data/compile_results.js` — build `tools/qmg_ocr_results.html` from every scan
  log on disk; the run-tag list is discovered, not hardcoded
### Offline analysis tools (no video, no OCR — seconds instead of minutes)
- `tools/reparseOcrLogs.js` — re-derive `merged_position_list` from the OCR already stored
  in scan logs; `--apply <sidecar>` to persist to exactly the logs a sidecar names,
  `--restore <sidecar>` to undo, `--gt` to score against ground truth
- `tools/compareColumnGate.js` — A/B the accept-path column gate against the GT
- `tools/compareMergeModes.js` — A/B the stored merged list against the multi-frame clusterer
- `tools/listOcrTargets.js` — videos on disk with a date, no GT, and no EasyOCR log yet

### OCR pipeline
- `src/ocr/ocrImage.js` — Tesseract wrapper; `chart-stream` profile crops overlay region
- `src/video/ocrScanLogic.js` — prefilter scoring, candidate building, screenshot logic
- `src/video/ocrScanArgs.js` — CLI argument parsing; `CHART_STREAM_REGION_FRACTION_DEFAULT`
- `src/parse/parseChartStream.js` — Qullamaggie position-list ticker extraction
- `src/parse/parseWhiteboardScreenshot.js` — GRO/TURBO/Revere whiteboard parser
- `src/video/imageHash.js` — full-frame pHash
- `src/video/imageHashRegion.js` — region-crop pHash (chart overlay)

### Normalization
- `src/normalize/tickerScan.js` — seed lexicon + strict ticker pattern
- `src/normalize/videoTypeClassifier.js` — whiteboard / chart_stream / DMI / tale_of_the_tape
- `src/normalize/repairHoldings.js` — Revere-only position repair

### Scoring (shared)
- `src/analysis/priceProvider.js` — the price fetch, the symbol rule and `finitePrice` (a missing price is null, never 0)
- `src/analysis/isoDate.js` — the dates, in one place: `toIsoDate` and `shiftIsoDate`
- `src/analysis/scoreAgainstPrices.js` — the prices ONE claim is scored against (entry + the two horizons, and the status that says which of them has not elapsed yet)
- `src/config/schema.js` — the shared column lists, and the verdict vocabulary the ledger speaks (`CLAIM_KINDS`, `SCORED_CLAIM_KINDS`)

### Sevcik (transcript source)
- `src/sevcik/channel.js` — the channel's identity: logical name `davidsevcik`, handle `@davidsevcik-sved4697`, streams URL
- `src/sevcik/signalPatterns.js` — the whole vocabulary: directions, actions, confidence, horizons, price roles (see below)
- `src/sevcik/signalExtractor.js` — the deterministic extractor (see below)
- `src/transcript/transcriptNormalize.js` — provider-agnostic segment shape, provider inference, timing-independent checksum
- `src/transcript/stt/` — speech-to-text: `transcribe()` walks the configured providers (Deepgram, Speechmatics, Gladia, AssemblyAI, Cloudflare Workers AI), their accounts and the chunking; one adapter per provider (`docs/infra/speech-to-text.md`)
- `src/transcript/deepgramClient.js`, `src/transcript/deepgramKeys.js` — the old names, re-exporting `stt/deepgram.js`, `stt/audio.js` and `stt/keyPool.js`
- `tools/sttSmokeTest.js` — one clip through every provider, side by side, into a temp folder
- `src/report/sevcikReport.js` — the self-contained HTML dashboard

### T3Live (English transcript source — see § 'The T3Live source')
- `src/t3live/channel.js` — logical name `t3live`, handle `@t3live`, both listing URLs (`/streams`, `/videos`)
- `src/t3live/contentFilter.js` — show/host classification from the title. Current series: `actionable_swings`, `630club` (including the older `6:30 Club` spelling), `options_in_play`, `morning_call`, `daily_recap`. Older formats are series too: `market_wrap`, `how_to`, `watch_list`, `pro_desk`, `half_time`, `mid_day`, `red_dog`, `black_room`, `marketcast`, `situation_report`, `core_fx`, `conversations`, `morning_game_plan`, `wall_report`, `weekly_update`. A one-off title stays `other`.
- `src/t3live/englishNames.js` — English name finder, people/acronym stoplists, index phrases → ETF. Adjacent pairs are matched as ONE name, so "Goldman Sachs" is the company and not two unrelated words.
- `tools/extractT3liveSignals.js` / `tools/aggregateT3liveSignals.js` / `tools/analyzeT3liveOutcomes.js` - extract (parser `t3live-signals-5`), aggregate per show, score vs SPY
- `src/report/t3liveReport.js` — the dashboard (`data/t3live_report.html`), written by the aggregator; reads `t3live_outcome_summary.json` when it exists
- `tools/fetchTranscriptChunks.js` — serial, chunked, captions-only fetch over an id list; stops on a 429, and does not mistake a chunk of quarantined videos for one
- `tools/fetchSttBatch.js` (old name `tools/fetchDeepgramBatch.js`) — chunked speech-to-text runner over an id list, for the videos with no captions; resumable (skips ids with a transcript on disk), deletes the audio after each transcript, stops when a whole chunk lands nothing
- `tools/importFlatListing.js` — imports a flat `id<TAB>title` listing (no dates) into `videos`. It writes its `catalog_runs` row **before** the transaction that writes the rows, so an interrupted import still leaves a row; and it reads the listing the way the Python worker does (UTF-8 first, cp1252 fallback, one separator for the whole file). `--db` points it at a scratch catalog.
- `tools/surveyT3liveNames.js` — reports which spoken names resolve and which do not; writes `data/t3live_name_candidates.csv`. The rows the confirmed table has to grow.

### Benzinga (English transcript source — see § 'The Benzinga source')
- `src/benzinga/channel.js` — logical name `benzinga`, handle `@Benzinga`, both listing URLs (`/streams`, `/videos`)
- `src/benzinga/contentFilter.js` — the show taxonomy and the **allow-list**. The shows: `premarket_playbook`, `the_drift`, `stock_in_play`, `explainer`, `market_update` (readings only), and the quarantined `earnings_call`, `fed_presser`, `interview`, `partner_content`, `education`, `product_tutorial`, `short_clip`, `upcoming`, `other`. It also reads the air date out of a title, the partner out of "PreMarket Playbook + <partner>", and the tickers a title names.
- `src/benzinga/attribution.js` — is this claim somebody ELSE's opinion? A reported claim is tagged, not dropped.
- `src/benzinga/options.js` — the direction an options position implies (selling puts is BULLISH)
- `src/benzinga/sections.js` — which part of the show a claim was made in (recap / preview / setup / interview / sponsor)
- `src/benzinga/symbols.js` — the indicators ("20 DMA") and the index futures (ES, NQ) that are not holdings
- `src/benzinga/marketReadings.js` — what a show says about the MARKET, a SECTOR or a MACRO EVENT; the stance is the direction word near the subject
- `tools/extractBenzingaSignals.js` (parser `benzinga-signals-5`) / `tools/extractBenzingaReadings.js` (`benzinga-readings-1`) / `tools/aggregateBenzingaSignals.js` / `tools/analyzeBenzingaOutcomes.js`
- `src/report/benzingaReport.js` — the dashboard (`data/benzinga_report.html`)
- `tools/measureBenzingaSpeech.js` — how much of each show is SPOKEN tickers (the ceiling on recall)

### KryptoSpace (Czech crypto PODCAST — see § 'The KryptoSpace source' and `docs/kryptospace-source.md`)
- `src/podcast/rssFeed.js` — the generic RSS reader (CDATA, entities, enclosures, the publisher's own date)
- `src/media/httpDownload.js` — the shared resumable download (moved verbatim from the AsymTrading downloader)
- `src/kryptospace/channel.js` — identity: `kryptospace`, the Podbean feed, `@KryptoSpaceCZ`, the `kryptospace_<uuid>` catalog id
- `src/kryptospace/contentFilter.js` — series / kind / participants / sponsors; NOTHING is quarantined
- `src/kryptospace/people.js` — the measured roster and the Czech case forms of each name (the vocative above all)
- `src/kryptospace/youtubeMatch.js` — episode ↔ YouTube copies (title + duration), for the caption fallback
- `src/kryptospace/turns.js` / `src/kryptospace/speakers.js` — turns, and who spoke each (per-person scoring)
- `tools/catalogKryptospace.js`, `tools/matchKryptospaceYoutube.js`, `tools/fetchKryptospaceTranscripts.js` (speech-to-text, diarized, primary), `tools/fetchKryptospaceCaptions.js` (YouTube, fallback), `tools/measureKryptospaceSpeakers.js`

### Ivanhoff (published workbook source — see `docs/sources/ivanhoff.md`)
- `src/ivanhoff/source.js` — source identity, published URL, family and parser version
- `src/ivanhoff/workbook.js` — discovers published tabs and fetches each tab's public CSV
- `src/ivanhoff/parser.js` — parses the year-tab layouts, dates, instruments, direction and warnings
- `src/ivanhoff/store.js` — idempotent writes to `ivanhoff_sheet_runs` and `ivanhoff_trade_legs`
- `src/ivanhoff/adapter.js` / `src/ivanhoff/claims.js` — dated, directionally resolved trade legs into the shared call ledger
- `tools/fetchIvanhoff.js` — `--dry-run`, `--json`, `--sheet` and `--limit` importer CLI
- `test/ivanhoff.test.js` — workbook discovery/fetch, parser, storage idempotency and ledger adapter tests

### Pavel Hala / SpreadCharts
- `src/pavelhala/source.js` / `client.js` — author identity, public paginated API, article detail parsing and premium-gate handling
- `src/pavelhala/store.js` — idempotent article archive and research run audit tables
- `src/pavelhala/channel.js` — `@spreadcharts` YouTube identity and English transcript defaults
- `src/pavelhala/signalExtractor.js` / `tools/extractPavelHalaSignals.js` — English transcript profile and source-specific signal runner
- `tools/fetchPavelHalaResearch.js` — article importer; metadata by default, public text with `--include-details`
- `src/sources/channels.js` / `src/sources/registry.js` — generated channel registration and transcript source family

### The shared transcript runner
- `src/transcript/extractRunner.js` — the ONE runner behind every source's extractor: register the transcripts on disk, select the videos, read the segments, extract, and **always** replace a video's rows. Two defects came from the copies it replaced: a video whose calls went to zero kept its old rows, and a quarantined video's rows were never cleared at all.

<!-- moved verbatim from CLAUDE.md lines 1901-1964 (6858bf3) -->
### Aggregation
- `src/video/captureTickers.js` — which field of a capture holds its holdings (see below)
- `src/video/probeLogDirs.js` — the three probe-log directory layouts (see below)
- `src/video/portablePaths.js` — makes the paths a probe log recorded portable for a committed artifact (see below)

### Download
- `src/video/downloadCandidates.js` — the 1080p candidate query + on-disk check + the JS half of the portable-path rule (see below)
- `src/video/videoStatus.js` — what each `videos.status` value means, who writes it, and the downloaders' work lists (see below)
- `tools/reportPartialDownloads.py` — reports the orphan `.part` files; never deletes (see below)
- `tools/reconcileCatalogStatus.js` — reconciles `videos.status` against the filesystem (see below)

### Catalog

- `tools/resolveUndatedDates.js` — dates the rows `fill-dates` could not, by reading the watch page and cross-checking it against the listing order (see below)

### Ground truth

- `tools/buildGroundTruthFixtures.js` — cuts the panel crops from the corpus and writes the fixture manifest (see below)
- `tools/checkGroundTruthConsistency.js` — checks `data/qmg_ground_truth.json` against the pinned pixels, the panel counts and the footers (see below)

### Data
- `data/video_pipeline/state.sqlite` — canonical SQLite database
- `data/db/schema.sql` — schema source of truth
- `config/ticker_lexicon_seed.csv` — ticker allowlist (Revere + Qullamaggie)
- `data/qmg_ground_truth.json` — the Qullamaggie ground truth; **verified against its pixels**, and checked by `tools/checkGroundTruthConsistency.js` (see below)
- `STATUS.md` — the measured current state (catalog counts, media on disk, the outstanding work) and the September 2026 OCR campaign history. Its numbers are a snapshot; § *Re-measuring* there has the commands that regenerate them.
  > **Superseded (2026-12-12):** `STATUS.md` is now generated from the tracked data by `node tools/buildStatus.js`; the hand-written page described here is `docs/history/status-2026-10-29.md`.

### Tests

The open items that are not blocked on an answer are in `docs/TODO.md` -- the panel reader's remaining defects, the day a Komar report was published, the lessons that carry no date, and the Deepgram word-split.

- `test/videoResolution.test.js` — the **mechanical ffprobe check**: every video the pipeline reads is at least 720p tall, and every file in `downloads_1080p` really is 1920×1080. It applies the rule CLAUDE.md states as a hand-applied rule, and it prints the census it found.
- `test/chartStreamPanelCount.test.js` — the panel's own footer count, and the two traps in reading it
- `test/chartStreamPrefilterRegion.test.js` — the prefilter measures the pixels the OCR will read
- `test/chartStreamCropCoverage.test.js` — the era rule, against the measured panel geometry
- `test/manual/qmgEraPrefilterScan.test.js` — the **manual** end-to-end suite: the real scanner, the real videos, the real EasyOCR pass (see § 'Testing')
- `test/manual/prefilterResolutionScan.test.js` — the prefilter's ranking at three working resolutions, against frames whose holdings are known (no OCR)
- `test/manual/productionCropRender.test.js` — renders **exactly** the image EasyOCR was shown, from the source video at a capture's timestamp
- `test/manual/panelFooterInCrop.test.js` — the production crop against the panel's own footer, cut out of the tracked fixture
- `test/sevcikSignalExtractor.test.js` — the Sevcik extractor's rules, each worded as the claim it makes
- `test/oconnellChannel.test.js` — the O'Connell source's identity and its namespaced catalog id, including the two documents on one date that must not share one
- `test/komarChannel.test.js` — the Komar source's identity, its namespaced ids and the slug rule
- `test/komarCorpusCatalog.test.js` — the Komar folder walk and the filename grammar
- `test/komarDocumentLayout.test.js` — what a Komar PDF *is*, and the date it says about itself
- `test/komarTradeLogLayout.test.js` — the trade-log sheet's grey grid, its 18 columns and its values
- `test/komarTradeLogSchema.test.js` — the trade-log table's shape, and the rule that a table with rows is never dropped
- `test/komarTradeLogTool.test.js` — the trade-log writer: rows are replaced, and every row carries its check
- `test/komarSummaryLayout.test.js` — the Weekend-Report Summary: the two formats, the square that reads as a letter, and the verdicts
- `test/komarTranscripts.test.js` — the transcript writer: the row records the language the request used, and a file with no row is re-registered rather than transcribed again
- `test/komarLexicon.test.js` — the corpus's own tickers, and the capitalised tokens that are the lesson rather than a holding
- `test/komarPanelLayout.test.js` — the panel's eras, its region as a fraction of every resolution, and the group headers
- `test/komarWatchlist.test.js` — the daily updates' watchlist screenshot: the half-pane grid, the shape guard, and the three pinned frames scored against the pixels (30 panes, 30 tickers, 28 changes)
- `test/manual/komarTradeLogRead.test.js` — the **manual** full read of the sheet (a Tesseract pass over every cell, 20 s)
- `test/oconnellIssueKinds.test.js` — the newsletter taxonomy, read from the masthead by font size
- `test/oconnellSetupLayout.test.js` — the setup headings, the direction, and the setup vocabulary
- `test/oconnellPositionLayout.test.js` — the position log's columns, the sign taken from the colour, the date, and the lot key
- `test/oconnellTableGrid.test.js` — the grid geometry on a synthetic table: the rules, the filled cells that are NOT rules, and the star count
- `test/sevcikEndToEnd.test.js` — the Sevcik **chain** (transcript → segments → signals → database → dashboard) on a synthetic Czech-stream transcript
- `test/sevcikTranscriptNormalize.test.js` — provider-agnostic normalization, provider inference, the timing-independent checksum
- `test/sevcikPipeline.test.js` — the three Sevcik tools against a scratch database
- `test/sevcikReport.test.js` — the dashboard's HTML and its numbers

---
