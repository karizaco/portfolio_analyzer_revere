# X (x.com)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/x-source-plan.md`. Index: `docs/README.md`.

## The instruments and the side (2026-12-15)

**An X post is English PROSE about ASSETS, and the shared transcript
extractor is built for SPEECH.** It reads a capitalised word as a company
name and resolves it to a ticker, which on this corpus published **204 of
390 tickers the author never wrote** — every one of them a real ticker,
so nothing downstream could tell it was wrong.

So the instruments and the side have their own modules:

| module | owns |
| --- | --- |
| `src/x/tickers.js` | WHICH instrument a post names: the author's own cashtags first, then a capitalised token with a trade cue, then an explicit alias table |
| `src/x/sides.js` | WHICH WAY it points, and WHOSE position it is |
| `src/x/positions.js` | the holdings rows and the episode lifecycle |
| `src/x/tradeActions.js` | the verbs: what the author did |

Both are measured against a hand-labelled sample of 82 posts
(`test/fixtures/x_keith_tickers.json`), and the method, the numbers and
the known gaps are in **`docs/sources/x-instruments.md`** — read that
before changing either module.

```bash
node tools/measureXTickers.js        # the instruments and the side
node tools/measureXHorizons.js        # the horizon sweep, 3 days to 60
```

---

<!-- moved verbatim from CLAUDE.md lines 9739-9875 (6858bf3) -->
## The X (x.com) source -- any account, two interchangeable routes (2026-11-20)

The full design and status are in `docs/x-source-plan.md`. The CLI is
`tools/runXPipeline.js` (`npm run x:help`).

**TWO ROUTES, ONE RECORD.**

- **The paid API** (`X_BEARER_TOKEN`) and **the browser** (a persistent
  profile carrying the user's own X session, free of API credits) both emit
  the canonical `x-post-1` record (`src/x/postRecord.js`).
- Both go through ONE importer (`src/x/importer.js`). `test/xRouteEquivalence.test.js`
  pins that the same post normalizes identically by either route.
- **The agentic mode** is Claude Code supervising the browser crawler
  (`tools/x_pipeline/agentic_runbook.md`). Post payloads never pass through
  the model.

**THE REPLY POLICY IS THE USER'S DECISION.** Collect own posts, own quotes
and own thread replies (tweetstorms). **Never collect replies to other people,
and never reposts.** The importer enforces it, and `include_replies` accepts
only `self` or `none`.

**WHERE THE DATA LIVES**, and why it is not in the catalog (the 60 MB budget):

| what | where | tracked |
|---|---|---|
| accounts, runs, windows, API ledger | `state.sqlite` `x_*` tables | yes |
| the posts (the record) | `data/x_pipeline/archive/<user_id>/<YYYY>/<YYYY-MM>.jsonl`, deterministic | **yes** |
| the index | `data/x_pipeline/x_index.sqlite`, rebuilt by `rebuild-index` | no |
| raw captures, images | `data/x_pipeline/raw/`, `data/x_pipeline/media/` | no |
| image readings and vision positions | `derived.sqlite` `x_image_readings`, `x_positions` | yes |
| the browser profile (X session cookies) | **outside the repository** (`X_BROWSER_PROFILE_DIR`) | never |

**THE TRAPS, each pinned by a test:**

- **An X id is a 64-bit snowflake, larger than 2^53.** It is a STRING
  everywhere. The id encodes its own timestamp, and `created_at` is checked
  against it.
- **The API's `text` is truncated** for a long post. The full text is in
  `note_tweet`, which is always requested.
- **History needs date windows.** The user timeline stops at the 3,200 newest
  posts, so the backfill uses full-archive search per window. A window is
  `complete` only when its route reached its natural end. **Windows never end
  after today**, because re-reading an open window is paid twice.
- **The API is paid per post RETURNED** ($0.005, `config/x_api_pricing.json`).
  `estimate` prices a backfill with $0.01 count requests first. The budget
  guard stops BEFORE a page that could cross `--budget-usd`, and the window
  keeps its page token.
- **The login wall moved.** A logged-out search redirects to
  `/i/jf/onboarding/web?redirect_after_login=…` (measured 2026-11-20), so any
  login, onboarding or signup URL, or `redirect_after_login`, means
  `login_required`.
- **Do not copy x_unsub's post-type test.** `[data-testid="retweet"]` is the
  button on EVERY post. A repost is the social-context line ("… reposted").
- **The browser crawler stops hard** on a login wall, a challenge, a 429, an
  error page or a locked account, and never retries tighter. **One crawl per
  X session**, enforced by `src/x/lock.js`: the process guard cannot see
  Chromium.
- **The crawl runs HEADLESS, with at most TWO tabs** (the user's choices,
  2026-11-22). `--headed` shows the window. `--concurrency 2` opens a second
  tab in the same browser and session, and the cap is clamped in
  `src/x/browser/pacing.js`.
  - A headless Edge differs from a headed one only in its user agent
    (`HeadlessChrome/`). The client hints, `sec-ch-ua` and
    `navigator.webdriver` were measured identical, so the crawler sends the
    browser's own user agent with that one word corrected.
- **X's search allowance is 50 pages per 15 minutes per ACCOUNT**, and ONE
  tab fetches about 146 (measured 2026-11-22). So the allowance bounds a
  crawl, and a second tab only drains it faster.
  - Every SearchTimeline response carries `x-rate-limit-remaining` and
    `x-rate-limit-reset`. The rate gate holds the scrolling at a reserve of 10
    until the reset, so the crawl slows down before X answers 429 and leaves
    the user some searches.
  - A hold longer than 16 minutes stops the crawl with `rate_limited` and the
    reset as its retry time.
  - A stop on one tab ends the session for both. The other tab's window is
    left `blocked` (`sibling_stop`), never `complete`.
- **A `blocked` window is still to do.** `pendingWindows` returns everything
  that is not `complete`. It used to leave `blocked` out, and since a window
  still covers its range, a stopped window was then a permanent gap.
- **`--query split`** searches originals (`-filter:replies`) and self-replies
  (`filter:replies to:H`) instead of every post. Replies to other people are
  then never fetched; they were 83 % of @BoujeeFinances's posts. A complete
  `all_own` window still covers its range for both split kinds.
- **The X session is NOT a login.** X answered the crawler's own login with
  "We've temporarily limited your login" (2026-11-21), because Playwright's
  `--enable-automation` marks the browser as a bot. Instead:
  - the session cookies (`X_AUTH_TOKEN`, `X_CT0` in `.env`), copied by the
    user from a browser where they are logged in, are injected into the
    profile;
  - `browser-import-cookies` checks that X accepts them;
  - the crawler launches with `--enable-automation` removed;
  - a cookie value is never printed, and a cookie export inside the
    repository is refused.
- **`.env` holds the X token, the X session and the MiniMax key.** It is
  ignored, `test/xGitPolicy.test.js` asserts it was never tracked, and a
  local `.git/hooks/pre-commit` refuses a commit that stages it.
- **The vision reader is PAID** (`--yes` and `--budget-usd` are required).
  It is **MiniMax** by default (`MINIMAX_API_KEY`; `MiniMax-M3.1-Flash`, or
  `--model MiniMax-M3`), because the user chose not to use the Claude API
  (2026-11-21). `--provider anthropic` keeps the Claude reader.
  - MiniMax documents no schema-constrained output, so the schema travels
    in the instructions and the answer is validated in
    `src/x/images/visionMinimax.js`. A wrong type is an error, never a
    half-read row.
  - MiniMax can report an error inside an HTTP 200 (`base_resp`: 1004
    auth, 1008 balance); it is mapped to 401/402 and stops the run.
  - Measured: a synthetic three-row portfolio was read exactly, for
    $0.0004 per image in 7 s.
  - Each image is read once per (md5, reader version, model) and stored in
    `x_image_readings`.
  - A vision position row counts only when the same image's Tesseract OCR
    corroborates it (`row_verified`, `src/x/images/crossCheck.js`).

**THE 12-MONTH BACKFILL IS DONE (2026-11-25)** for @RedDogT3 (5,187 own
posts), @StockSavvyShay (9,182), @BoujeeFinances (1,569) and @chickengenius
(125), all windows complete, committed (`3af5d78`, `e4ed36d`). The driver is
`tools/x_pipeline/runBrowserBackfill.js`; the full result and lessons are in
`docs/x-source-plan.md` § *The 12-month backfill result*.

- **The computer sleeping pauses the crawl**, and the first page after a wake
  always fails. The driver detects the sleep (a wall-clock jump), waits 5
  minutes and does not count it as a failure; a session that completed a
  window restarts the error count. Pinned by `test/xBrowserBackfill.test.js`.
- **A `partial` window is retried and completes** (X cuts a busy week short
  when the allowance is nearly used).
- **`--query split` FAILED its live check: do NOT use it.** Its self-reply
  search missed 6 of @chickengenius's 11 thread continuations.
  `tools/x_pipeline/checkSplitQuery.js` re-crawls a finished range into a
  scratch catalog/index/archive (the real ones are only read) and diffs the
  archives; any fix to split mode must pass it.
- **Misclassified replies:** 24 archived `original`/`quote` posts sit inside
  another conversation with no reply fields (about 5 are probably replies to
  other people). Fix the classifier before scoring.
- **Commit the catalog from a snapshot** (`VACUUM INTO` a scratch file, check
  `integrity_check`, then `git update-index --cacheinfo`) whenever a crawl may
  be writing to it, and stage explicit paths only.
