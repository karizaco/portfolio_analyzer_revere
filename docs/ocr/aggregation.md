# Aggregation: capture tickers and probe-log layouts

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/ocr/chart-stream-pipeline.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 2984-3025 (6858bf3) -->
## Aggregation and download plumbing (fixed 2026-10-29)

Five defects, all fixed together. Each is pinned by a test.

### Which field of a capture holds its holdings — `src/video/captureTickers.js`

The aggregator used to read `capture.tickers_from_bbox` for whiteboard captures.
**No writer emits that field at capture level**: across 677 probe logs / 1281
captures it is present in **zero**. The value the whiteboard parser actually
produces lives in `capture.parsed_observations[].tickers_from_bbox` — a strict
subset — and the full reading lives in `capture.tickers`.

Routing a capture's holdings by screen layout:

| layout | field | notes |
|---|---|---|
| `chart_stream` | `capture.chart_stream.position_list` | the column-filtered, per-frame reading |
| everything else | `capture.tickers` | the whiteboard/clusterer consensus |

The measured effect of getting this wrong: **269 captures with tickers / 52
unique tickers** → **271 / 56**. The four recovered tickers (`COPX`, `DVN`,
`MOS`, `NRGU`) are real Qullamaggie holdings, and two chart-stream captures
contribute at all for the first time. **Re-running the aggregator used to
regress the committed `data/analysis.json`** — that is what this fix stopped.

### The three probe-log directory layouts — `src/video/probeLogDirs.js`

A run tag's probe logs live under one of three layouts:

| layout | path | produced by |
|---|---|---|
| flat | `<date>/<tag>/ocr_probe/logs` | `scanVideoWithOcr.js` |
| doubled | `<date>/<tag>/<tag>/ocr_probe/logs` | `parallelOcrScan.py` |
| legacy root | `<date>/ocr_probe/logs` | the pre-Qullamaggie structure |

`tools/aggregateOcrTimeline.js` resolved only the flat layout, so it **could not
find the logs of any doubled-layout run** — every run with a committed
`timeline.json` uses the doubled layout, and the tool exited 1 with
"No probe logs found" before writing anything. Both aggregators now share one
list, in `src/video/probeLogDirs.js`, so they cannot drift apart again; the
first layout that exists wins.
