# Testing

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `tools/runTests.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 1139-1246 (6858bf3) -->
## Testing

> **Counts dated 2026-11-28.** On 2026-12-12 `test/` held 226 test files and `test/manual/` 36; the runner's
> concurrency is 4 (`tools/runTests.js`). The leftover lines `npm test # node --test test/*.test.js` and
> "197 tests, all passing (as of 2026-11-27)" below are older still.

```bash
npm test              # everything except the OCR benchmark (1,847 tests, ~4 min)
npm run test:benchmark  # test/qmgGroundTruth.test.js alone (EasyOCR; ~2-25 min, see below)
npm run test:all        # everything, benchmark included -- FAILS under contention
```

**THE SUITE RUNS 4 TEST FILES AT A TIME, NOT 174.** Node's test runner
starts **one process per test file**, and this repository has 174 of them
— so `node --test <all the files>` is ~173 node processes at once, a 7×
oversubscription of a 24-core machine. `tools/runTests.js` passes
`--test-concurrency=4`, and **4 IS NOT A TUNING CHOICE**: the project's
**own** process guard refuses a command while the project has node ≥ 6
or python ≥ 4 processes running (`.claude/hooks/limit-processes.ps1`).
A concurrency of 8 put the suite **above its own guard's limit**, and
the failures were the result. Override with `TEST_CONCURRENCY` — and
note that 6 or more puts the run above the guard's limit, which is what
`test/processGuardHook.test.js` asserts.

**AND THE SUITE HAS FILES THAT NEED THE MACHINE TO ITSELF, and the set
is LOAD-DEPENDENT.** Five of them run OCR and are named in the runner
(`SERIAL`): `oconnellGroundTruth`, `scanVideoWithOcr.e2e`,
`chartStream.e2e`, `komarWatchlist` and `panelFooterReader`.
`chartStream.e2e` was added 2026-12-16: at 946 seconds it was left in
the PARALLEL batch, where it starved every other file for sixteen
minutes and made the suite look like it took hours.
Others build a fresh-clone catalog, spawn workers, or measure the
process guard — and one of them failing in a parallel batch does not
mean it is broken.

**SO THE RUNNER RE-RUNS WHATEVER FAILED, ONE FILE AT A TIME, and the
run's verdict is the re-run's.** Measured 2026-11-28: a run at a
concurrency of 8 failed eight files, a run at 4 failed two, and a run at
4 on a quieter machine failed three — **and every one of them passed on
its own.** A fixed list would be a list of the failures that happened
once, so there is none: the re-run finds them.

**An AGENT MUST NOT RUN `npm test` ITSELF.** The process guard refuses
it by name — see § *Process budget*. But the runner behind it is
`tools/runTests.js`, and **calling it directly is not refused**: it does
not match the guard's `npm test` pattern, it caps the concurrency at 4,
it runs the OCR-bearing files serially, and it re-runs whatever failed
on its own. So the whole suite in one command is:

```bash
node tools/runTests.js                    # the whole suite, ~5 min with SKIP_E2E
SKIP_E2E=1 node tools/runTests.js         # ... without the two OCR end-to-end runs
node --test --test-concurrency=4 test/<file>.test.js   # one file
```

`SKIP_E2E=1` skips `chartStream.e2e` and `scanVideoWithOcr.e2e`. Both
fixtures stay on disk, so nothing is lost — a routine sweep is not about
OCR, and `chartStream.e2e` alone measured **946 seconds** (2026-12-16).
With `SKIP_E2E=1` the whole suite — 239 files plus three OCR-bearing
ones — measured **290 seconds**.

**THE RE-RUN PARSER WAS BROKEN, AND IT LOOKED LIKE A PASSING RUN.** The
runner's whole contention design is "whatever failed in the parallel
batch is re-run one file at a time, and the run's verdict is the
re-run's". It found nothing to re-run, because it parsed the TAP output
for `not ok N - <file>` — and **node's TAP reporter never writes a file
name**: run it with one failing file and the output is `not ok 1 -
failing test`, a test name. So the re-run never fired, and a run with a
real failure exited 1 with the message *"no file needed a re-run"*,
which says the opposite of what happened. The file IS in the block: every
failed test carries `location: 'C:\...\test\<file>.test.js:288:11'`.
Fixed 2026-12-16 by reading the `location:` line instead.

**AND `test/processTools.test.js` KILLS `node.exe`, so it must not run
beside anything of yours.** It is the test that starts a real node
process and a real python process, runs the kill helper, and asserts
that the node died and the python survived. **It took a sweep of mine
down mid-run on 2026-11-28**, and it left `src/asym/channel.js`
pointing at a dead localhost port, because another test rewrites that
tracked file in place (now fixed — see § *The AsymTrading source*).

1,847 tests, all passing (measured 2026-11-28; 174 test files, of
which one is the benchmark).

**A third suite exists, and it is MANUAL.** `test/manual/qmgEraPrefilterScan.test.js`
is the era-conditional crop and the era-conditional prefilter rectangle, run
through the **real production scanner** against the **real videos** — an EasyOCR
scan, 12–18 minutes per video. It lives in `test/manual/`, which the suite's
glob does not reach (`tools/runTests.js` reads the top level of `test/` only,
and `npm run test:all` globs `test/*.test.js`), so it never runs by accident:

```bash
node --test test/manual/qmgEraPrefilterScan.test.js
```

Its configuration is `test/manual/qmgEraPrefilterScan.config.json` (the
environment overrides it). It scores **two** readings per date — the merged
video-level consensus and the best single capture — because docs/ocr/clusterer.md records
those two disagreeing, and a capture-level metric would never have caught it.
Its assertions are **structural** (every date produced a log and a non-empty
reading); the recall numbers are **reported**, not asserted, because EasyOCR is
not deterministic and a test that fails on a bad OCR run is a test people learn
to ignore.

**The benchmark has to run on its own.** `test/qmgGroundTruth.test.js` is an
EasyOCR benchmark, and `node --test` runs the test *files* in
parallel — against the rest of the suite it fails, because four EasyOCR
benchmarks plus a dozen other files do not fit in one machine's memory and CPU
at once. On its own it reproduces the table below exactly (88.9% / 100% /
87.5% / 46.2%, overall 80.6%). `npm test` therefore skips it, and says so on
the first line of its output.

**Re-verified 2026-10-29 against the pinned fixtures**: the same four numbers,
all four cases passing, in 864 s. The frames are now md5-pinned, so this
number is a property of (code, frame) and the two must be quoted together.

**The wall clock is not the number.** The same four frames have been scored in
864 s, 40,053 s, 305 s and 151 s — EasyOCR swings by orders of magnitude on
the same file. Quote the per-case recall, not a duration.
npm test        # node --test test/*.test.js
197 tests, all passing (as of 2026-11-27).

### Ground-truth benchmark fixtures — read before trusting a recall number

`test/qmgGroundTruth.test.js` is the curated recall/precision benchmark. Two rules:

- **A snapshot must be at OCR resolution (≥1280px wide).** Several snapshot sets under
  `data/video_scan_20260917/.../snapshots/` were saved at the *prefilter sample width*
  (640×360). Cropping the chart-stream region out of one of those leaves a ~90×79px patch
  that OCRs to nothing, so the benchmark reports 0% recall for every case and looks like a
  total pipeline failure. The test now skips sub-1280px snapshots and prefers the widest
  candidate it finds.
- **The snapshot filename index is `captureIndex + 1`** (`qmg_20220606_2.png` is capture
  index 1). The ground truth is keyed by capture index.

The test also calls `closeWorker()` when it finishes — `ocrImage()` leaves a Tesseract worker
running, which keeps the event loop alive and hangs the process.

---
