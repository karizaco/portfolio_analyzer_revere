# AGENTS.md — portfolio_analyzer_revere

<!-- The SHARED instructions for every coding agent: Claude Code imports this file from CLAUDE.md;
Codex and Copilot read it directly. Codex stops reading at 32 KiB, so this file stays under 30 KiB
(test/docsStructure.test.js). Rules only: measurements, history and deep-dives go to docs/. -->

A research pipeline that collects what traders say and hold — from YouTube, podcasts, X, Discord,
Telegram, newsletters and paid courses — extracts the tickers and the stated direction, and scores
the calls against the market.

- **Kinds of source**: OCR of video frames (Qullamaggie's chart overlay, Revere's whiteboard);
  transcripts (Sevcik, T3Live, Benzinga, FundedMind, MartinLukkt, TradeCZ, KryptoSpace, CZ/SK
  podcasts); posts (X, Discord servers, Telegram, StockTwits, eToro); documents and paid corpora
  (AsymTrading, Seeking Alpha, O'Connell, Komar, Lance Breitstein).
- **Stack**: Node.js 24 (`node:sqlite`), Python 3 (`py -3`; yt-dlp, EasyOCR, sqlite3), ffmpeg,
  Tesseract, sharp, speech-to-text (Deepgram, Speechmatics, Gladia, AssemblyAI or
  Cloudflare Workers AI, through `src/transcript/stt/`), SQLite. Windows, Git Bash.
- **Start here**: `docs/architecture.md` (how it fits together), `docs/README.md` (every doc).

## How to use these docs

- This file is what every session needs. Everything else is read **only when a task needs it**:
  the area rules in `.claude/rules/` (mirrored to `.github/instructions/`) and the docs in `docs/`
  — see *Where to look* below.
- Numbers in the docs are dated measurements and they decay. The catalog, the record files and the
  tools are the truth: re-measure before you quote a number, and quote what the tool printed.

## Critical rules

### The machine and its processes (Windows; the user's own apps hold most of the RAM)

- "Kill the node processes" means **node.exe and nothing else**, with
  `powershell -NoProfile -ExecutionPolicy Bypass -File tools/killNodeProcesses.ps1`.
  **Never kill python** unless the user names python: it runs yt-dlp and the MCP servers.
- Every claim about what is running comes from `tools/processCensus.ps1` (optionally `-Filter`),
  which excludes its own process tree. Quote its output; a count you did not read is a guess.
- Never fan out processes. The project guard refuses `npm test` and any command while the project
  runs 6+ node or 4+ python processes. Run tests file by file:
  `node --test --test-concurrency=4 test/<file>.test.js`. `test/processTools.test.js` kills
  node.exe: never run it beside other work.
- EasyOCR always runs single-threaded: `--low-cpu` for `tools/runQmgOcrBatch.js`, otherwise
  `OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 KMP_DUPLICATE_LIB_OK=TRUE`. Without it the machine freezes.
- OCR sweeps: time ONE video with the exact flags first, then chunks of 5–10. After a timeout, check
  for orphan `ffmpeg.exe`/`node.exe`. A slow scan means look at the machine, not cut `--max-frames`.
- Never `ls`/read `data/video_scan_test/_rerun/` or similar OCR trees (thousands of PNGs): use a glob.
  Do not run `tools/retry_age_restricted.py` without the user's go-ahead (hours of yt-dlp calls).
- Background: `docs/infra/processes.md`.

### Files, disks and media

- **Never scan the filesystem or other drives** (`find /c`, `D:`, `F:`, `P:`, "where did it go"
  sweeps) without the user approving that exact command. Investigation stays inside this repository;
  to find a backup, ask the user.
- The videos live **outside** the repository. Resolve their folders with `tools/mediaRoot.js`
  `mediaDirs()` (the restore computer: `D:/projects/portfolio_analyzer_revere_media`; the other one:
  its own `data/video_pipeline/media_roots.json`). Never hardcode a drive; never download into the
  git tree.
- Never infer a video's resolution from its file size: use `ffprobe` (compare the height within
  ±4 px; Revere's 1080p uploads are not 1920×1080). Never delete a video on a size guess.
- The download folders are not channel-exclusive: check `videos.channel` in SQLite before deleting.
  Parse ids from file names with `tools/mediaVideoId.js`, never a `^\d+_` regex.
- **Sparse checkout is disabled: never run `git sparse-checkout`.** It destroyed ~215 GB of video on
  2026-10-21. Change tracked files through `.gitignore`; materialise with `git checkout -- <path>`.
- Move media only with `tools/removeMovedMedia.js` (it deletes nothing without a verified copy).
- Background: `docs/infra/media-and-downloads.md`.

### YouTube

- yt-dlp: `--extractor-args "youtube:player_client=visionos" --js-runtimes node`. Older builds call
  the client `visios` (`tools/downloadQmg1080p.js` probes which one exists). `tv`, `android` and
  `web_safari` are blocked.
- "Video unavailable" does not mean gone. "Requested format is not available" on a video that is not
  in `src/video/known720pOnly.js` is throttling: leave it errored and retry later. Never take the
  720p copy instead, never add ids to that list from an error, never 480p/360p.
- "Sign in to confirm your age" on specific videos is a real age gate (it needs a logged-in cookie
  export). "rate-limited" on every request means stop all YouTube work for 30–60 minutes. Never run a
  catalog refresh and downloads at the same time.
- Before answering what is new or not downloaded, fetch the channel listing fresh: the SQLite is a
  snapshot.
- A video goes on a caption-less blacklist only on YouTube's own "no captions" answer, never after a
  failed request.
- Background: `docs/infra/youtube.md`, `docs/infra/captions-and-transcripts.md`.

### Git, the tracked data and secrets

Git cannot merge a SQLite file, so the tracked data has **one writer per file**:

| tracked | written by |
| --- | --- |
| `data/video_pipeline/state.sqlite` (the catalog; 60 MiB budget) | this computer (X, Discord, podcasts, transcripts) |
| `data/derived/` (the record of the untracked `derived.sqlite`) | this computer |
| `data/seekingalpha/catalog.sqlite`, `data/seekingalpha/articles/` | the Seeking Alpha crawl (the restore computer) |
| `data/discord_pipeline/raw/` (the Discord message payloads) | the Discord ingest tools |
| `data/video_pipeline/transcripts/`, `data/x_pipeline/archive/` (text records) | the fetch tools |

- Never resolve a merge by keeping one side's database whole: git drops the other side's rows. Merge
  table by table with `tools/mergeCatalogs.js`.
- When a crawl is writing the catalog, commit a backup-API snapshot of it
  (`git update-index --cacheinfo`), never the live file.
- `derived.sqlite` is **not tracked**. After writing derived rows: `npm run derived:export`, then
  commit all of it (`git add -A data/derived`). A pull rebuilds it (the post-merge hook);
  `npm run derived:status` says where things stand. Never `--force` without reading that status.
- The git hooks live in `tools/githooks/` and run once `npm install` (or `npm run hooks:install`) has
  set `core.hooksPath`. They enforce the budget, the derived record and the secrets. Never commit with
  `--no-verify`.
- Never commit `.env` (API keys, the X session), `data/seekingalpha/saCookies*.txt` or any cookie
  export, and never print a cookie or key value.
- Other agents work in this same tree: stage explicit paths (never `git add -A` at the root or
  `git commit -a`), never a bare `git stash`/`git stash pop`, and leave other people's uncommitted
  changes alone. Push, merge or open PRs only when the user says so.
- While another session works in the main checkout, work on a branch in a checkout of your own:
  `node tools/worktree.js create <branch>`, and `node tools/worktree.js remove <branch>` from the
  main checkout when done. Never `git worktree remove` a worktree with a link inside it: git deletes
  through the link. Pull into the main checkout with `node tools/worktree.js pull` (dry run with
  `--dry-run`), never `git pull --autostash`: autostash stashes and resets every modified file, the
  live catalog included. `docs/runbooks/parallel-sessions.md`.
- The other computer has one-time steps: `docs/runbooks/second-computer.md`.
- Background: `docs/infra/data-layout.md`, `docs/infra/catalog.md`.

### Code and measurement

- Shared modules (`src/table/`, `src/video/`, `src/transcript/`, `src/normalize/`) stay shared: a
  source's quirks live in its own `src/<source>/` module and reach shared code through parameters.
  A change to a shared module needs a measurement; a change to a source module needs that source's.
- A wrong holding in a report is worse than a missing one: never guess a ticker, a price's role or a
  date. A `parser_version` moves with every change to what an extractor reads.
- A measurement must not count itself, and a score is quoted with its denominator and census.
- Background: `docs/infra/shared-modules.md`.

## How it fits together

- **Catalog** (`state.sqlite`): every video, post, episode and article the sources list, plus the
  crawl state. Schema: `data/db/schema.sql`; opened with `openCatalog()` (`src/db/catalog.js`).
- **Text records** (tracked): transcripts, the X archive, Seeking Alpha articles, Discord payloads.
- **Interpretations** (`derived.sqlite`, record in `data/derived/`): signals, setups, readings,
  positions, outcomes, the cross-source consensus. Schema: `data/db/schema_derived.sql`; attached to
  the catalog as `derived`.
- **Per source**: `src/<source>/` holds its identity (`channel.js`), its vocabulary and its parser;
  `tools/` holds the commands. A channel is registered in its own module (`src/sources/channels.js`
  collects them; `npm run channels:export` writes `config/channels.json` for the Python worker).
- **Scoring**: outcome tools score calls against prices and against the same call on SPY; the
  consensus ledger (`src/sources/`) joins the sources by independence family.
- Detail and the source-by-source table: `docs/architecture.md`.

## Everyday commands

```bash
node --test --test-concurrency=4 test/<file>.test.js   # tests, a file at a time
npm run hooks:check                                    # are the git hooks active?
npm run derived:status                                 # derived.sqlite vs its record
npm run derived:export                                 # after writing derived rows
node tools/checkCatalogSize.js                         # the catalog budget
npm run status                                         # regenerate STATUS.md from the tracked data
node tools/worktree.js create <branch>                 # a branch in its own checkout
node tools/runWhiteboardWorker.js catalog --channel <name> --source-url <url>
powershell -NoProfile -ExecutionPolicy Bypass -File tools/processCensus.ps1
```

Per-source commands are in each source's doc (`docs/sources/`) and in `package.json`.

## Where to look

Read these only when the task needs them. `docs/README.md` lists every doc.

| task | read |
| --- | --- |
| Qullamaggie chart-stream OCR: crop, parser, aliases | `docs/ocr/chart-stream-pipeline.md`, `docs/ocr/chart-stream-prefilter-and-crop.md`, `docs/ocr/chart-stream-aliases.md`, `docs/ocr/chart-stream-filters.md` |
| scoring OCR: ground truth, replay, clusterer | `docs/ocr/qmg-ground-truth.md`, `docs/ocr/replay-and-scoring.md`, `docs/ocr/clusterer.md` |
| running OCR batches and sweeps | `docs/runbooks/qmg-ocr-batch.md`, `docs/ocr/chart-stream-production-scans.md`, `docs/ocr/qmg-video-dates-and-sweep.md` |
| the TradingView positions-table reader | `docs/ocr/position-table.md` |
| Revere's whiteboard | `docs/sources/revere.md` |
| transcripts: fetch, extract, name tables | `docs/infra/captions-and-transcripts.md`, `docs/infra/signal-extraction.md`, `docs/infra/confirmed-names.md` |
| speech-to-text providers, keys, the chain | `docs/infra/speech-to-text.md` |
| a particular source | `docs/sources/<source>.md` (and the older `docs/<source>-source-plan.md`) |
| X (x.com) crawling | `docs/sources/x.md`, `docs/x-source-plan.md` |
| Discord traders | `docs/sources/discord.md` and `docs/sources/discord-*.md` |
| scoring calls: entry rule, head-to-head, consensus | `docs/analysis/entry-rule-and-head-to-head.md`, `docs/analysis/consensus-ledger.md` |
| the catalog: migrations, status, fill-dates, audit | `docs/infra/catalog.md` |
| the tracked data, two computers, merges | `docs/infra/data-layout.md`, `docs/runbooks/second-computer.md` |
| downloads, media folders, the 2026-10-21 loss | `docs/infra/media-and-downloads.md` |
| YouTube clients, cookies, throttling | `docs/infra/youtube.md` |
| tests and the test runner | `docs/infra/testing.md` |
| processes, the guards, scan safety | `docs/infra/processes.md` |
| registering a channel | `docs/infra/channel-registry.md` |
| adding a data source | `docs/infra/source-onboarding.md`, `docs/infra/channel-registry.md` |
| finding a file | `docs/codebase-map.md` |
| working beside another session; pulling into the shared checkout | `docs/runbooks/parallel-sessions.md` |
| what is still open | `docs/TODO.md` |

## Editing these docs

- A rule goes in this file only if every session needs it. A rule for one part of the code goes in
  `.claude/rules/<area>.md` with a `paths:` list; run `node tools/syncAgentRules.js` to mirror it to
  `.github/instructions/` for Copilot. Everything else goes in `docs/`, listed in `docs/README.md`.
- Never put dated measurements here: put them in the topic's doc, with the date.
- Keep this file under 30 KiB and `CLAUDE.md` an import of it; `test/docsStructure.test.js` checks
  the sizes, that every path these files name exists, the docs index and the Copilot mirror.


## TradingView MCP — MAX 1 INSTANCE (2026-12-08)

TradingView MCP is allowed **only** via the singleton wrapper:

`tools/runTradingviewMcpSingleton.ps1` (default **max 1** process, `TV_MCP_MAX`).

**Forbidden:** raw `npx -y tradingview-mcp-server`, a second
`mcp_servers.tradingview-*` entry, or unbounded session spawns (that left
**38 orphan node.exe**).

- Codex points at the wrapper only — see `docs/mcp-tradingview-ban.md`
- Hook blocks raw spawns: `.claude/hooks/limit-processes.ps1`
- Cleanup: `powershell -NoProfile -ExecutionPolicy Bypass -File tools/killTradingviewMcp.ps1`

