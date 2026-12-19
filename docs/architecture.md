# Architecture

How the pipeline fits together: what flows where, where each thing is stored, who writes it, and
where each source's code and documentation live. The rules are in `AGENTS.md`; this page explains the
shape they protect. Index of every doc: `docs/README.md`.

## The flow

```text
 sources (YouTube, podcasts, X, Discord, Telegram, newsletters, paid corpora)
    │
    ├─► catalog  data/video_pipeline/state.sqlite      what exists, crawl state, run audit
    │
    ├─► text records (tracked)                          transcripts, X archive, Seeking Alpha
    │                                                   articles, Discord payloads
    ├─► media (never tracked, outside the repo)         videos, audio
    │
    └─► readers: OCR · transcript extractors · post and document parsers
            │
            ▼
        derived.sqlite (untracked build; record in data/derived/)
            signals · setups · readings · positions · episodes · outcomes
            │
            ├─► outcomes: each call scored against its price, and against the same call on SPY
            ├─► consensus ledger: every source's calls joined by independence family
            └─► reports: per-source dashboards, the unified positions desk
```

## The stores

| store | tracked | holds | written by | opened with |
| --- | --- | --- | --- | --- |
| `data/video_pipeline/state.sqlite` | yes, 60 MiB budget | the catalog: videos, podcast episodes, post indexes, Discord messages (text only), crawl windows, `catalog_runs`, `source_registry` | this computer | `openCatalog()` (`src/db/catalog.js`); the Python worker `tools/whiteboard_worker.py` |
| `data/derived/` and `data/video_pipeline/derived.sqlite` | the record yes, the database no | the interpretations (`DERIVED_TABLES` in `src/db/derivedStore.js`) | this computer | attached as `derived` by `openCatalog()`; `tools/derived_record.py` exports and rebuilds |
| `data/seekingalpha/catalog.sqlite`, `data/seekingalpha/articles/` | yes | the Seeking Alpha index and article text | the Seeking Alpha crawl (the restore computer) | `openSeekingAlphaDb()` (`src/seekingalpha/catalogDb.js`) |
| `data/video_pipeline/transcripts/` | yes | normalised transcripts (JSON; some channels also keep the caption VTT) | the transcript fetch tools | indexed by `video_transcripts`; the segment cache `data/video_pipeline/transcript_segments.sqlite` is untracked and rebuildable |
| `data/x_pipeline/archive/<user_id>/<YYYY>/<YYYY-MM>.jsonl` | yes | X posts (`x-post-1` records) | the X importer (`src/x/importer.js`) | the index `data/x_pipeline/x_index.sqlite` is untracked and rebuilt |
| `data/discord_pipeline/raw/<source>/<YYYY-MM>.jsonl` | yes | Discord message payloads | `tools/discord_pipeline/raw_store.py` | `createRawLookup()` (`src/discord/rawStore.js`) |
| `data/ivanhoff/` | no, regenerable | raw CSV snapshots of the published workbook's sheets | `tools/fetchIvanhoff.js` | `src/ivanhoff/store.js` writes the derived projection |
| `config/` | yes | lexicons, OCR confusion tables, confirmed names, `channels.json` (generated) | by hand; `npm run channels:export` | the tools |
| the media | never | videos and audio, outside the repository | the downloaders | `mediaDirs()` (`tools/mediaRoot.js`) |

Two computers work on this repository, and git cannot merge a SQLite file, so each tracked database
has one writer: `docs/infra/data-layout.md`, and the one-time steps on the other computer in
`docs/runbooks/second-computer.md`.

## The sources

| source | what it is | code | doc |
| --- | --- | --- | --- |
| Qullamaggie | YouTube streams: OCR of the positions overlay and table | `src/parse/parseChartStream.js`, `src/video/`, `src/ocr/` | `docs/ocr/chart-stream-pipeline.md`, `docs/ocr/position-table.md` |
| Revere | YouTube: OCR of the GRO/TURBO whiteboard | `src/parse/parseWhiteboardScreenshotWithBoxes.js`, `src/normalize/` | `docs/sources/revere.md` |
| Sevcik | YouTube streams, Czech transcripts | `src/sevcik/` | `docs/sources/sevcik.md` |
| T3Live | YouTube, English transcripts | `src/t3live/` | `docs/sources/t3live.md` |
| Benzinga | YouTube news channel, English transcripts | `src/benzinga/` | `docs/sources/benzinga.md`, `docs/benzinga-source-plan.md` |
| FundedMind | YouTube transcripts | `src/fundedmind/` | `docs/fundedmind-source-plan.md`, `docs/fundedmind-setup-pairing.md` |
| MartinLukkt | YouTube transcripts | `src/martinlukkt/` | `docs/martinlukkt-source-plan.md` |
| TradeCZ / Petr Plechac | YouTube captions and a podcast; also Discord and Telegram | `src/tradecz/`, `src/discord/plechac/` | `docs/sources/tradecz.md`, `docs/sources/discord-plechac.md`, `docs/tradecz-quality-and-catalog.md` |
| KryptoSpace | Czech crypto podcast, speech-to-text with speakers | `src/kryptospace/`, `src/podcast/` | `docs/sources/kryptospace.md`, `docs/kryptospace-source.md` |
| CZ/SK podcasts, Hedgeye | podcasts | `src/podcasts/` | `docs/sources/telegram-stocktwits-etoro.md`, `docs/hedgeye-mccullough-source.md` |
| X | posts (Keith McCullough and other accounts) | `src/x/` | `docs/sources/x.md`, `docs/x-source-plan.md` |
| Discord traders | posts: drendel, ariel, HariSeldon, Plechac, Monoszon, Martin Klass, RealDayTrading | `src/discord/` | `docs/sources/discord.md`, `docs/sources/discord-*.md`, `docs/discord-traders.md` |
| Telegram, StockTwits, eToro | posts; StockTwits labels are the sentiment answer key | `src/telegram/`, `src/stocktwits/`, `src/copytrading/` | `docs/sources/telegram-stocktwits-etoro.md` |
| AsymTrading | Substack: written reports, videos, the sector table | `src/asym/` | `docs/sources/asymtrading.md` |
| Seeking Alpha | articles | `src/seekingalpha/` | `docs/seekingalpha-source.md` |
| O'Connell | paid newsletter PDFs and position logs | `src/oconnell/`, `src/newsletter/`, `src/table/` | `docs/sources/oconnell.md`, `docs/oconnell-source-plan.md` |
| Komar | paid membership: videos, documents, a trade log | `src/komar/` | `docs/sources/komar.md`, `docs/komar-source-plan.md` |
| Lance Breitstein | paid course corpus (daily report cards) | `src/lancebreitstein/` | `docs/sources/lancebreitstein.md`, `docs/lancebreitstein-source-plan.md` |
| Sam Swing Trades | a published trade table | `src/samSwingTrades/` | `docs/sam-swing-trades-source.md` |
| Ivanhoff Trades | one published multi-sheet closed-trade workbook | `src/ivanhoff/`, `tools/fetchIvanhoff.js` | `docs/sources/ivanhoff.md` |
| Pavel Hala / SpreadCharts | public research articles with evidence-only readings, and a YouTube transcript channel | `src/pavelhala/`, `tools/fetchPavelHalaResearch.js` | `docs/sources/pavelhala.md` |

## The shared layers

| layer | code | doc |
| --- | --- | --- |
| the databases | `src/db/` | `docs/infra/catalog.md`, `docs/infra/data-layout.md` |
| transcripts: normalise, speech-to-text (`stt/`: Deepgram, Speechmatics, Gladia, AssemblyAI, Cloudflare), the extract runner, the segment cache | `src/transcript/` | `docs/infra/signal-extraction.md`, `docs/infra/captions-and-transcripts.md`, `docs/infra/speech-to-text.md` |
| tickers and lexicons | `src/normalize/`, `config/` | `docs/infra/confirmed-names.md` |
| OCR and video frames | `src/ocr/`, `src/video/`, `src/parse/`, `src/table/` | `docs/ocr/` |
| channels and the source registry | `src/sources/channels.js`, `src/sources/registry.js` | `docs/infra/channel-registry.md` |
| prices and scoring | `src/analysis/` (`priceProvider.js`, `entryRule.js`) | `docs/analysis/entry-rule-and-head-to-head.md` |
| the consensus ledger | `src/sources/` (`consensus.js`, `outcomes.js`); `npm run consensus:calls` / `consensus:build` / `consensus:outcomes` / `consensus:report` | `docs/analysis/consensus-ledger.md` |
| the unified positions desk | `src/desk/`, `src/positions/`; `npm run desk` | `docs/unified-positions-dashboard-plan.md` |
| dashboards | `src/report/` | `docs/source-dashboard-pattern.md` |

The rule that keeps these layers usable by every source: a shared module takes a source's quirks as
parameters, and the source keeps them in its own module (`docs/infra/shared-modules.md`).
