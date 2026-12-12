# Processes and machine safety (Windows)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `tools/processCensus.ps1`, `tools/killNodeProcesses.ps1`, `.claude/hooks/limit-processes.ps1`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 164-317 (6858bf3) -->
### Killing processes — "the node processes" means node.exe AND NOTHING ELSE

**THE RULE, and it is not negotiable by implication:** when the user says
"kill the node processes", that means **`node.exe` and nothing else**.
**Python is a different program** — it runs the MCP servers this
session's tools depend on (Deepgram, Finviz, FinanceKit, TradingView),
and it runs **yt-dlp**, which is what every download and metadata job
here is made of. Killing python by accident is not a recoverable
nuisance.

**USE THE HELPER, NOT AN AD-HOC `taskkill`:**

```bash
powershell -NoProfile -ExecutionPolicy Bypass -File tools/killNodeProcesses.ps1
```

It is built so the mistake cannot be made:

| | |
|---|---|
| the target is a **closed set** | `ValidateSet('node')` — a typo cannot widen it |
| it kills **only** `node.exe` | the name is the literal string; nothing else is ever passed to `taskkill` |
| it **never kills its own process tree** | the caller, its shell and everything above are *protected* — a helper that kills the caller kills the session |
| it does **not** use `/T` | a node worker owns python children (yt-dlp), and a tree kill would take them too. The orphans are **reported**, and whether they die is the user's call |
| it **prints what it killed** | every PID with its command line, before and after |

**To kill python, the user has to say so.** Not "kill the leftovers",
not "clean up" — **python**, by name. Until then it is off limits.

### A MEASUREMENT MUST NOT BE ABLE TO COUNT ITSELF

On 2026-11-13 a measurement reported **"5 yt-dlp processes"**. There
were **none**. The command that counted them matched **its own command
line** — the pattern `yt_dlp` was inside the measurement command — so it
counted itself, its bash wrapper and its powershell wrapper, and the
number was then reported as a fact about the machine.

**The rule: every claim about the machine's state comes from
`tools/processCensus.ps1`, which excludes its own process tree before
it counts anything.**

```bash
powershell -NoProfile -ExecutionPolicy Bypass -File tools/processCensus.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tools/processCensus.ps1 -Filter 'yt.dlp'
```

It prints how many processes it excluded and why, so the number it
reports is a number about the machine rather than about the measurement.

**And the reporting discipline that goes with it: quote what the tool
printed.** A count that was not read out of a tool's output is a guess,
and a guess presented as a measurement is the thing this section exists
to prevent.

Pinned by `test/processTools.test.js` — four tests, and the first one
starts a **real node process and a real python process**, runs the
helper, and asserts that the node died and **the python survived**.

**For the record, what this machine's memory actually is** (census,
2026-11-13): **Firefox 54 processes / 19.2 GB**, TradingView 25 / 5.9 GB,
Code 20 / 1.9 GB, chromium 34 / 928 MB — and the agent harness is
**"MiniMax Code.exe"**, not node.exe, which is why killing node processes
never ends the session.

### Process budget (Windows) — the guard, and the bug that made it a no-op

> **Dated:** the file count (98) and the `--test-concurrency=8` below are out of date. On 2026-12-12 there
> were 226 test files, and the runner passes 4 (`tools/runTests.js`), because 8 exceeds this guard's own
> limit (see `docs/infra/testing.md`).

**THE RULE: an agent must not fan out to many processes.** The machine is
24 cores and the user's own apps (Firefox, a trading terminal) hold most
of its memory. A run that starts ~100 node processes on top of that is
what "the machine is frozen" means.

**THE GUARD IS A HOOK**, `.claude/hooks/limit-processes.ps1`, wired into
`.claude/settings.json` as a PreToolUse check on Bash. It:

1. **refuses `npm test`** — the test runner starts **one process per test
   file**, and this repository has 98 of them, so the suite is ~97
   processes at once. (The runner now passes `--test-concurrency=8`; see
   § *Testing*.) `npm run test:benchmark` is allowed — it is ONE file.
2. **refuses any command while the project already has too many of its
   own processes running**: node ≥ 6, python ≥ 4. The harness's ~30 MCP
   and VSCode processes are not counted.
3. **always allows the cleanup commands** — `taskkill`, `Stop-Process`,
   `tasklist` — because a guard that blocks the command that fixes the
   situation it complains about is a deadlock.

**THE FIRST VERSION OF THIS HOOK DID NOTHING, for a week.** It was one
long `powershell -NoProfile -Command "..."` string in `settings.json`.
The harness runs a hook command **through the shell**, so bash expanded
`$inc`, `$_`, `$a`, `$p` and `$t` to empty strings before PowerShell saw
them; the script failed to parse, exited **1** instead of **2**, and a
hook that exits with anything other than 2 is a **non-blocking** error in
Claude Code. The file version had a second bug of its own: **`$input` is
a reserved PowerShell automatic variable**, so reading the hook's input
into it silently produced nothing.

So the rule was in the repository the whole time and nothing enforced it.
On 2026-11-13 a suite run was observed with 50+ `node.exe` alive while
the machine was reported as frozen.

**Three lessons, and they are the general ones:**

- **A hook's exit code IS its behaviour.** 2 blocks; 0 allows; anything
  else is a non-blocking error, and a script that fails to parse fails
  in exactly the way that looks like "the rule is off".
- **Never put a script in a shell-quoted string.** A file cannot be
  mangled by `$` expansion.
- **A rule that is not tested is a rule that is not there.** The guard is
  pinned by `test/processGuardHook.test.js` — eight tests that drive the
  script the way the harness does and assert the exit codes, including
  the branch that fires while other work is running.

**The hook cannot see what it is not told.** It counts node/python
processes whose command line names the repository, one of its tools, a
test path or one of its run trees — so a bare `node data/probe.js` is
not counted. The caps are a backstop, not a proof.

### Scan orchestration safety (Windows) — NEVER freeze the user's machine

Running `tools/scanAllGtVideos.js` or `tools/scanVideoWithOcr.js` against Quullamaggie chart-stream content without preparation has historically caused multi-hour freezes. The mechanism (root cause analysis in `enchanted-giggling-toucan.md` plan file):

1. `chart_stream` OCR pipeline does **24 Tesseract calls per video** (12 candidates × scale 3× + scale 4× in parallel), single shared worker → **8–15 min/video** on CPU.
2. The orchestrator's per-video kill timer **was 300 s** — every video hit SIGTERM mid-OCR. `scanAllGtVideos.js` now gives EasyOCR 40 minutes (the batch runner's budget) and keeps 300 s only for Tesseract. `superviseChild` kills the process tree, which is what stops the grandchildren; a timer that is shorter than the OCR still turns a sweep into a string of timeouts.
3. On Windows, `child.kill('SIGTERM')` does NOT reliably terminate the child's grandchildren (ffmpeg.exe + Tesseract WASM heap). They become **zombies**.
4. Parent moves to next video immediately; the new video's ffmpeg sample extraction stalls behind the zombie I/O. **No stdout appears for minutes → user-perceived "freeze" → user restarts their computer.**

**Hard rules before any sweep:**

- **Time ONE video first** with the exact flags the sweep will use. Confirm the log file appears at `data/video_scan_test/_rerun/<runTag>/ocr_probe/logs/<dateKey>_*.json` with non-empty captures. Only scale up after that.
- **Run in chunks of 5–10 videos**, never 40 in one shot. The user can monitor each chunk and abort if one hangs.
- **Pass `--parallel 4`** to the orchestrator. The worker pool is `runWithConcurrency` in `tools/scanAllGtVideos.js`. Default `--parallel 1` is ~6.7 h wall for a 40-video sweep.
- **Flag budget vs timeout**: EasyOCR at the default 12-frame budget does not fit 300 s (~60 s/frame). `scanAllGtVideos.js` gives EasyOCR 40 minutes and Tesseract 300 s. `--fps 1` is 4× denser than the tool's default 0.25; `--max-captures 3` will not finish in the Tesseract budget (Tesseract alone is ~6 min lower bound on the old dual-scale path).
- **After any timeout**, check for orphans: `tasklist | findstr ffmpeg.exe` and `tasklist | findstr node.exe`. Kill them before continuing. Clean up half-written `frames/` dirs (often 100s of MB each).
- **Do NOT `ls` or `Read` `data/video_scan_test/_rerun/` directly** — those directories hold hundreds-to-thousands of PNGs each. Use `Glob` with a pattern or delegate to an Explore agent. Listing them bloats context.
- **Do NOT run `tools/retry_age_restricted.py` without explicit user confirmation** — 138 sequential `yt-dlp` subprocesses, ~3.5 h worst case.

### EasyOCR — ALWAYS use `--low-cpu`

EasyOCR uses PyTorch + OpenCV + NumPy, each spawning multi-threaded thread pools. **Without `--low-cpu`, parallel scans saturate all CPU cores**, causing 10× slowdown (60s/frame → 600s/frame) and system freeze.

**Every EasyOCR command MUST include `--low-cpu`:**

```bash
# Batch runner
node tools/runQmgOcrBatch.js --dates d1,d2,... --low-cpu --parallel 4

# Individual scan
OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 KMP_DUPLICATE_LIB_OK=TRUE \
  node tools/scanVideoWithOcr.js ... --ocr-engine easyocr
```

`--low-cpu` in `runQmgOcrBatch.js` enforces `OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `KMP_DUPLICATE_LIB_OK=TRUE` and caps parallelism at `--parallel 2` max. There is no acceptable reason to omit it — the machine will freeze.

---
