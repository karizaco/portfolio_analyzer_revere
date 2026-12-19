# Portfolio Analyzer

A research pipeline that collects what traders say and hold, from YouTube streams, podcasts, X,
Discord, Telegram, newsletters and paid courses. It extracts the tickers and the direction of each
call, and scores the calls against the market and against the same call on SPY.

It began as OCR of two YouTube channels: Qullamaggie's chart-stream overlay and Revere's whiteboard.
It has since grown into transcript sources (Sevcik, T3Live, Benzinga, FundedMind, MartinLukkt, TradeCZ,
KryptoSpace and other podcasts), post sources (X, Discord traders, Telegram, StockTwits, eToro) and
document sources (AsymTrading, Seeking Alpha, O'Connell, Komar, Lance Breitstein), and a published
multi-sheet trade workbook (Ivanhoff). A cross-source
consensus ledger and a unified positions desk put them side by side.

- **How it fits together**: `docs/architecture.md`
- **Every doc**: `docs/README.md`
- **Rules for coding agents** (Claude Code, Codex, Copilot): `AGENTS.md`

## Setup

The tooling is Windows-first (Git Bash, PowerShell helpers).

1. **Node.js 24** (the code uses `node:sqlite`) and **Python 3** (`py -3` on Windows). Install the
   Python packages a tool needs as you use it: `yt-dlp` for YouTube, `easyocr` for chart-stream OCR,
   and `pip install -r requirements.txt` plus `playwright install chromium` for the Discord browser
   ingest. **ffmpeg** must be on `PATH`.
2. `npm install`. It also points git at the tracked hooks (`tools/githooks/`); check with
   `npm run hooks:check`.
3. Put API keys and sessions in `.env` (Deepgram, MiniMax, X, Discord). It is gitignored, and the
   pre-commit hook refuses to commit it.
4. `derived.sqlite` is built from its text record in `data/derived/` the first time a tool needs it;
   `npm run derived:status` shows whether it is in step.
5. Videos live outside the repository. Configure where on each machine: `docs/media-roots.md`.
6. On the second computer (the Seeking Alpha crawler), follow `docs/runbooks/second-computer.md` once.

## Everyday use

- **A source's pipeline**: each source has npm scripts named after it (`npm run sevcik:...`,
  `npm run benzinga:...`, `npm run komar:...`, `npm run ivanhoff:fetch:dry`, `npm run x:help`),
  described in its doc under
  `docs/sources/`.
- **Catalog a YouTube channel**:
  `node tools/runWhiteboardWorker.js catalog --channel <name> --source-url <url>`.
- **OCR batches**: `docs/runbooks/qmg-ocr-batch.md`. Read `docs/infra/processes.md` first: an OCR
  sweep can saturate the machine.
- **Where everything stands**: `STATUS.md`, regenerated with `node tools/buildStatus.js` (calls per
  source, catalog coverage, the X backfill, the derived record, the repository's size budgets).
- **Scoring**: `npm run consensus:calls`, `consensus:build`, `consensus:outcomes`, `consensus:report`
  (the consensus ledger); `npm run desk` (the unified positions desk).
- **Tests**: a file at a time, `node --test --test-concurrency=4 test/<file>.test.js`
  (`docs/infra/testing.md`).

## Where things are

| path | what |
| --- | --- |
| `src/<source>/` | one folder per source: identity (`channel.js`), vocabulary, parser |
| `src/db/`, `src/transcript/`, `src/video/`, `src/ocr/`, `src/parse/`, `src/normalize/` | the shared layers |
| `tools/` | the command-line tools, and `tools/githooks/` |
| `data/video_pipeline/state.sqlite` | the catalog (tracked) |
| `data/derived/` | the record of the interpretations; `derived.sqlite` is built from it |
| `data/video_pipeline/transcripts/`, `data/x_pipeline/archive/`, `data/seekingalpha/`, `data/discord_pipeline/raw/` | tracked text records |
| `data/ivanhoff/` | ignored, regenerable raw CSV snapshots; normalized rows are in the derived record |
| `config/` | lexicons, OCR confusion tables, confirmed names, `channels.json` |
| `docs/` | everything else (`docs/README.md`) |

Most generated reports (CSV, JSON, HTML dashboards) are written under `data/` and are not tracked;
`.gitignore` says which.
