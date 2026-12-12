---
paths:
  - "src/parse/**"
  - "src/video/**"
  - "src/ocr/**"
  - "src/qmg/**"
  - "tools/scanVideoWithOcr.js"
  - "tools/scanAllGtVideos.js"
  - "tools/runQmg*.js"
  - "tools/qmg*.js"
  - "tools/evalParserReplay.js"
  - "tools/evalRevere.js"
  - "tools/reparse*.js"
  - "tools/*GroundTruth*.js"
  - "config/ticker_ocr_confusions*.csv"
  - "config/ticker_lexicon_*.csv"
  - "config/ticker_char_confusion.csv"
  - "data/qmg_ground_truth.json"
  - "data/revere_ground_truth.json"
---

# OCR: the Qullamaggie chart stream, the positions table, Revere's whiteboard

- EasyOCR is the chart-stream engine and runs single-threaded (`--low-cpu`, or the three thread
  variables, which `src/ocr/easyocrAdapter.js` also sets).
- The crop is ERA-CONDITIONAL (`src/video/chartStreamCrop.js`): `0.86,0.60,0.14,0.28` before
  2023-05-18 and `0.82,0.60,0.18,0.32` from it; an unknown date gets the sidebar crop. The same
  rectangle is the capture-dedup pHash region and the prefilter's region, so changing it moves all
  three. Never hardcode the OCR crop width: it is measured at runtime (`_cropWidth`).
- The prefilter runs at 160×90. Higher resolutions were measured on 2026-11-04 and none was cleanly
  better in both eras; its constants were fitted at 160×90, so a change needs a re-tune.
- The curated alias table (`config/ticker_ocr_confusions.csv`): a row is added only after the
  garbled token is located on the PIXELS of the frame it came from. A garbled form that is itself a
  real ticker is never a shared row; it goes in a date-scoped table (`layoutAliasEraForDate` in
  `src/video/chartStreamCrop.js`). Measure rows with `node tools/evalParserReplay.js --drop-aliases A,B`;
  never edit the shared table to measure.
- A false positive names the REPAIR's output: find the raw token in the log's `ocr_words` before
  keying an alias row.
- The seed lexicon is the ALLOW list and the chart-stream MATCH list: a holding missing from it is
  repaired into a neighbouring ticker and published WRONG.
- The cluster rule defaults to `corroborated+swallowed`. Its switches are resolved in one place,
  `resolveClusterRuleOptions` / `clusterRuleName` (`src/parse/parseChartStream.js`), shared by the scan
  tool, the replay tool and the batch runner.
- Score the video-level `merged_position_list` as well as the capture lists; they have disagreed on
  record, and the probe log does not carry the clusterer's input.
- `tools/evalParserReplay.js` scores a SURVIVING SAMPLE: quote its census and its denominators, per
  reader. Run `node tools/checkGroundTruthConsistency.js` before quoting a Qullamaggie recall.
- A frame's identity is its file and md5, not its label: `qmg_<date>_<n>.png` differs per run folder.
- A tool that spawns the scan tool uses `superviseChild()` (`tools/qmg_scan_daemon_support.js`) or
  `stdio: 'inherit'`; an undrained stdout pipe deadlocks the child.
- Revere's whiteboard: the match lexicon (seed + observed) says what a token may BE, the seed says
  what may be REPORTED; a correction needs a comma/slash group or capitals; the action line (from
  `RVAB`) is excluded by position.
- Background: `docs/ocr/` (start at `docs/ocr/chart-stream-pipeline.md`), `docs/sources/revere.md`.
