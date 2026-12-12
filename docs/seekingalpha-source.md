# Seeking Alpha full-content source

## Auth
- `data/seekingalpha/saCookies.txt` (Cookie-Editor JSON, **gitignored**)
- Premium cookie `has_paid_subscription=true` still valid (re-checked 2026-12-09)

## Watchlist
- Canonical: `config/standing_watchlist.txt` (320 rows EXCHANGE:SYMBOL)
- SA default fetch: **US only** → 220 symbols (`--scope us`)
- Global 100: prefer OTC/ADR via `config/sa_global_to_otc.json` (manual-quality; auto bare-symbol lookup is unsafe)

## Full fetch results (2026-12-09)
- 220 US tickers, per-symbol 2 news + 2 analysis, sleep 900ms
- Run: stored 876, errors 0
- After hygiene: ~821 rows, 222 symbols, **0** earnings-call hijacks

## Why some rows were &lt;300 chars (NOT expired Premium)

Measured cause:

1. **List teaser bug (main):** analysis list returns `type=fullArticle` with teaser `content` (~2k HTML / ~200–300 plain). `isPaywalled`/`isLockedPro` stay **false**. Early fetch skipped `/articles/:id` when HTML length ≥ 400 → **191 teaser rows**.
2. **News vs article ID collision:** `/api/v3/news/:id` and `/api/v3/articles/:id` are **different namespaces**. Fetching a **news** id via `/articles/:id` returns an **unrelated** fullArticle (e.g. Adeia news → Petco WOOF 2023 transcript). Backfill briefly corrupted some rows; **hygiene deleted 18 hijacks**.
3. **Not throttling/expired premium:** live re-fetch of teaser ids returns full 5k–30k char bodies with same cookies. `isPaywalled=0` throughout.

### Fixes
- `tools/fetchSeekingAlpha.js`: always full-fetch non-news; news uses `newsById`
- `client.newsById` / `articleById` separated
- `tools/hygieneSeekingAlphaBodies.js` / `backfillSeekingAlphaShorts.js` / `repairSeekingAlphaBodies.js`
- Never overwrite a longer body with a shorter teaser

### Remaining short rows (~100 &lt;300)
Mostly thin news blurbs, rejected symbol-mismatched titles (multi-ticker listicles), or items where SA returns little content. Not a global paywall.

## Commands
```bash
npm run seekingalpha:fetch:dry
node tools/fetchSeekingAlpha.js --per-symbol 2 --sleep-ms 900
node tools/hygieneSeekingAlphaBodies.js
node tools/resolveSaGlobalOtcs.js --limit 25   # OTC pilot; review map before bulk
```


## Full-text rescan (after teaser bug fix)

```bash
# 1) If API returns captcha/403: open SA in browser (logged in), pass PX if asked,
#    re-export Cookie-Editor JSON → data/seekingalpha/saCookies.txt

# 2) Probe + rescan short/teaser rows only (safest)
node tools/rescanSeekingAlphaFull.js --dry-run
node tools/rescanSeekingAlphaFull.js --sleep-ms 1200

# 3) Full watchlist rescan (US + resolved OTC), chunked; stops on captcha
node tools/rescanSeekingAlphaFull.js --all-watchlist --chunk 15 --sleep-ms 1200
```

Stops immediately on captcha so we do not deepen the ban.

## Where the text lives

> **Updated 2026-12-12:** the Seeking Alpha INDEX is no longer in `state.sqlite` either. It is its own
> database, `data/seekingalpha/catalog.sqlite` (`src/seekingalpha/catalogDb.js`), which only the Seeking Alpha
> crawl writes, and `derived.sqlite` is no longer a tracked file (its record is `data/derived/`). The
> restore computer migrates once with `node tools/migrateSeekingAlphaCatalog.js --from <a copy of its old
> catalog>`; see `docs/runbooks/second-computer.md` and `docs/infra/data-layout.md`. The paragraphs below
> describe the 2026-12-09 layout.

Article bodies are not in `state.sqlite`. That file is the catalog, budgeted
at 60 MB (`test/catalogSizeGuard.test.js`) because GitHub refuses a file
over 100 MB. `derived.sqlite` is the other tracked database, and it is
already against the same budget, so the bodies do not go there either.

The split is the transcript one: one tracked JSON file per article at
`data/seekingalpha/articles/<sa_id>.json`. The catalog row keeps the index
(symbol, title, `body_chars`, `raw_path`) and stores `body_html` /
`body_text` empty. The API dump under `data/seekingalpha/raw/` stays
gitignored.

Two different things, both with `isPaywalled: false` and `isLockedPro: false`.

**Soft teaser, every 3rd symbol.** On a fresh burst, the first
`/api/v3/articles/:id` of symbol 3, 6, 9, … returns `isMpwLocked: true`
and **1.8–2.3k HTML** (median 2062). News calls are not affected. A retry
a few seconds later returns the full body. The phase resets when the
process stops: every run in this session hit it on the 3rd symbol, then
every 3rd after that. A 20s pause every 5 symbols did not move the phase,
so this is a request counter, not a clock. One symbol is 6 calls (news
list, analysis list, 2 news bodies, 2 analysis bodies); the teaser lands
on the first analysis body of every 3rd symbol, i.e. about every 18th call.

**Sticky session wall.** After ~60 symbols / ~28 minutes / ~360 calls, the
same teaser stuck. The control article (`4972285`, previously 30k HTML)
stayed at 2062 bytes across probes 15–75s apart, and was still locked
after the process had exited. That is the wall from the evening note.
Do not keep probing it — the probes hold the lock. Stop, wait several
minutes with no SA requests, then one probe. If it is still ~2k HTML,
re-export cookies after opening a full article in the browser.

A single teaser is not the wall. The wall is the control article staying
at ~2k HTML after the client has gone quiet.


## isMpwLocked — the real full-text gate (2026-12-09 evening)

After heavy fetching, every `/api/v3/articles/:id` response began returning:

- `isPaywalled: false`
- `isLockedPro: false`
- **`isMpwLocked: true`**
- `content` ≈ **2.0–2.1k HTML** (teaser only)

So the account still looks “Premium” via `has_paid_subscription`, but the
**multi-platform wall (MPW)** is locked and API content is truncated.

### What you must do to unlock full text again

1. In a normal browser, log into Seeking Alpha with this Premium account.
2. Open any **full analysis article** until you can scroll the whole body.
3. If a captcha/challenge appears, complete it.
4. Re-export Cookie-Editor **JSON** over `data/seekingalpha/saCookies.txt`
   (replace the file; do not paste into chat).
5. Probe:
   ```bash
   node tools/rescanSeekingAlphaFull.js --dry-run
   node -e "const {createClient}=require('./src/seekingalpha/client');(async()=>{const c=createClient();const r=await c.articleById('4972285');const a=r.json.data.attributes;console.log({mpw:a.isMpwLocked,len:(a.content||'').length});})();"
   ```
   Want: `isMpwLocked: false` and `content` length **>> 3000**.
6. Then rescan:
   ```bash
   node tools/rescanSeekingAlphaFull.js --sleep-ms 1200
   node tools/rescanSeekingAlphaFull.js --all-watchlist --chunk 12 --sleep-ms 1200
   ```

### Non-US names

Auto OTC resolve only safely found a few ADR-like slugs (`ABILF`, `FPLSF`,
`CMBT`). Bare local tickers often map to wrong US names or DEFUNCT slugs.
Prefer real OTC/ADR symbols on the standing list (e.g. already-present
`BYDDY`, `IMPUY`) or paste known ADR tickers into
`config/sa_global_to_otc.json`.
