# Documentation index

Every tracked doc, grouped by what you would read it for. The rules every session needs are in
`AGENTS.md`; read the docs below only when the task needs them. `test/docsStructure.test.js` fails
when a tracked doc is missing from this page.

## Start here

| doc | what it is |
| --- | --- |
| `AGENTS.md` | the shared rules for every agent (`CLAUDE.md` imports it) |
| `docs/architecture.md` | how the pipeline fits together: the flow, the stores, the sources, the shared layers |
| `docs/runbooks/second-computer.md` | the one-time steps on the restore computer, and what it writes from then on |
| `README.md` | the project for people: setup, sources, where things are |
| `docs/TODO.md` | what is still open |
| `STATUS.md` | where every source stands, generated from the tracked data by `node tools/buildStatus.js` |

## Infrastructure — `docs/infra/`

| doc | what it is |
| --- | --- |
| `docs/infra/data-layout.md` | the tracked data on two computers: one writer per file, the derived record, the Seeking Alpha index, the Discord payloads |
| `docs/infra/catalog.md` | the catalog: stored paths, migrations, the status column, fill-dates, the audit table |
| `docs/infra/media-and-downloads.md` | the media folders, the 2026-10-21 loss and the recovery, downloads and their ledger |
| `docs/infra/youtube.md` | yt-dlp clients, cookies, bot protection, throttling, rate limits |
| `docs/infra/processes.md` | killing processes, the census, the process guard, scan safety, EasyOCR threads |
| `docs/mcp-tradingview-ban.md` | the TradingView MCP server: at most one instance, started only through its singleton wrapper |
| `docs/infra/testing.md` | the test runner, serial files, the OCR benchmark |
| `docs/infra/shared-modules.md` | shared modules vs a source's own module |
| `docs/infra/captions-and-transcripts.md` | what a failed caption fetch means |
| `docs/infra/speech-to-text.md` | the speech-to-text providers (Deepgram, Speechmatics, Gladia, AssemblyAI, Cloudflare), the chain, keys, limits, the live check |
| `docs/infra/signal-extraction.md` | the shared transcript extractor: runs, roles, confidence, the tables |
| `docs/infra/confirmed-names.md` | the confirmed spoken-names table and its audits |
| `docs/infra/channel-registry.md` | registering a channel in one place |
| `docs/infra/source-onboarding.md` | a checklist for adding, measuring and operating a data source |
| `docs/media-roots.md` | configuring the media folders per machine (`media_roots.json`) |

## OCR — `docs/ocr/`

| doc | what it is |
| --- | --- |
| `docs/ocr/chart-stream-pipeline.md` | the Qullamaggie chart-stream pipeline: engines, stages, column detection, the accept path |
| `docs/ocr/chart-stream-prefilter-and-crop.md` | the prefilter and the era-conditional crop, as measured |
| `docs/ocr/chart-stream-aliases.md` | the curated alias table, row by row, and how to measure it |
| `docs/ocr/chart-stream-filters.md` | Filter B, the column gate, the one-glyph rule, the panel's own count |
| `docs/ocr/chart-stream-production-scans.md` | the production scans, and the batch stdout deadlock |
| `docs/ocr/clusterer.md` | the multi-frame clusterer and the video-level reading |
| `docs/ocr/qmg-ground-truth.md` | the Qullamaggie ground truth, verified against its pixels |
| `docs/ocr/replay-and-scoring.md` | the replay tool, its census, and its readers |
| `docs/ocr/position-table.md` | the TradingView positions-table reader and its sweep |
| `docs/ocr/qmg-video-dates-and-sweep.md` | video dates, and the sweep over the videos without ground truth |
| `docs/ocr/aggregation.md` | which field holds a capture's holdings; the probe-log layouts |
| `docs/qmg-positions-layout-findings.md` | the positions table's measured layout |
| `docs/qmg-ocr-crop-analysis.md` | the 2026-09-25 crop analysis |
| `docs/qmg-prefilter-comparison-2026-09-29.md` | the 2026-09-29 prefilter comparison |
| `docs/qmg-easyocr-statistical-analysis.md` | statistics over the saved EasyOCR rerun logs |
| `docs/qmg-multiframe-voting.md` | multi-frame raw OCR voting |
| `docs/qmg-ocr-remote-machine.md` | running Qullamaggie OCR on a remote machine |
| `docs/ocr-profile-catalog.md` | the OCR profiles |
| `docs/production-rollout.md` | the EasyOCR production rollout plan |
| `docs/lexicon-extension-proposal.md` | the seed lexicon extension proposal |

## Sources — `docs/sources/` and the source plans

| doc | what it is |
| --- | --- |
| `docs/sources/revere.md` | Revere's whiteboard parser |
| `docs/sources/sevcik.md` | Sevcik's Czech streams |
| `docs/sources/t3live.md` | T3Live |
| `docs/sources/benzinga.md` | Benzinga |
| `docs/benzinga-source-plan.md` | the Benzinga plan and measurements |
| `docs/fundedmind-source-plan.md` | FundedMind, measured before the catalog |
| `docs/fundedmind-setup-pairing.md` | FundedMind's day-level setup pairing |
| `docs/martinlukkt-source-plan.md` | MartinLukkt, measured before the catalog |
| `docs/sources/tradecz.md` | TradeCZ, Petr Plechac's YouTube channel and podcast |
| `docs/tradecz-quality-and-catalog.md` | the TradeCZ quality gate and catalogue truth |
| `docs/sources/kryptospace.md` | KryptoSpace |
| `docs/kryptospace-source.md` | the KryptoSpace plan and status |
| `docs/sources/x.md` | X (x.com) |
| `docs/sources/x-instruments.md` | the X instrument and side rules, and their measurement |
| `docs/x-source-plan.md` | the X plan, the backfill and its lessons |
| `docs/hedgeye-mccullough-source.md` | Keith McCullough and the Hedgeye podcasts |
| `docs/sources/discord.md` | the Discord traders drendel and ariel |
| `docs/discord-traders.md` | the full Discord traders write-up |
| `docs/sources/discord-hariseldon.md` | HariSeldon |
| `docs/sources/discord-martinklass.md` | Martin Klass |
| `docs/sources/discord-plechac.md` | Petr Plechac on Discord: trades and portfolio screenshots |
| `docs/sources/discord-monoszon.md` | David Monoszon |
| `docs/sources/telegram-stocktwits-etoro.md` | Telegram, StockTwits, eToro and the CZ/SK podcast survey |
| `docs/telegram-stocktwits-etoro-podcasts.md` | the same sources: the build and its measurements |
| `docs/sources/asymtrading.md` | AsymTrading |
| `docs/seekingalpha-source.md` | Seeking Alpha |
| `docs/sources/oconnell.md` | O'Connell |
| `docs/oconnell-source-plan.md` | the O'Connell plan and measurements |
| `docs/sources/komar.md` | Komar |
| `docs/komar-source-plan.md` | the Komar plan and measurements |
| `docs/sources/lancebreitstein.md` | Lance Breitstein |
| `docs/lancebreitstein-source-plan.md` | the Lance Breitstein plan and measurements |
| `docs/sam-swing-trades-source.md` | Sam Swing Trades |
| `docs/sources/ivanhoff.md` | Ivanhoff's published multi-sheet trade workbook |
| `docs/sources/pavelhala.md` | Pavel Hala's SpreadCharts Research archive and YouTube channel |

## Analysis and dashboards

| doc | what it is |
| --- | --- |
| `docs/analysis/entry-rule-and-head-to-head.md` | the entry-price rule, and every source against the same call on SPY |
| `docs/analysis/consensus-ledger.md` | the cross-source consensus ledger |
| `docs/consensus-ledger-plan.md` | the consensus ledger's plan |
| `docs/consensus-ledger-status.md` | what the consensus ledger build measured |
| `docs/unified-positions-dashboard-plan.md` | the unified positions and trades desk |
| `docs/source-dashboard-pattern.md` | the per-source dashboard pattern |
| `docs/retail-trader-dashboard.md` | the retail trader dashboard |

## Runbooks

| doc | what it is |
| --- | --- |
| `docs/runbooks/second-computer.md` | the restore computer's one-time steps |
| `docs/runbooks/parallel-sessions.md` | working beside another session: a branch in its own checkout, and pulling into the shared one |
| `docs/runbooks/qmg-ocr-batch.md` | running Qullamaggie OCR batches in chunks |

## Reference and history

| doc | what it is |
| --- | --- |
| `docs/codebase-map.md` | the full map of files (the short one is in `AGENTS.md`) |
| `docs/history/claude-md-preamble.md` | the old CLAUDE.md's opening |
| `docs/history/readme-2026-11-12.md` | the old README's general sections |
| `docs/history/status-2026-10-29.md` | the old hand-written STATUS.md: the OCR queue on 2026-10-29 and the September 2026 OCR campaign |
| `docs/history/agents-md-only-sections-2026-12-12.md` | what only the old AGENTS.md had (partly superseded) |
| `docs/CODEX_MIGRATION.md` | the Codex migration notes (historical: AGENTS.md is now the shared core) |
| `docs/codex-migrated-memory/` | an agent's memory notes as of 2026-11-12 (historical) |
| `docs/handoff-2026-11-17.md` | a session handoff from 2026-11-17 (historical: the state of the tree and the scratch files that were left alone) |

## Where new material goes

- A rule every session needs → `AGENTS.md` (under 30 KiB).
- A rule for one part of the code → `.claude/rules/<area>.md` with a `paths:` list, then
  `node tools/syncAgentRules.js` (writes the Copilot copy in `.github/instructions/`).
- A measurement, a finding or a source's story → the topic's doc here, dated; add new docs to this
  index.
