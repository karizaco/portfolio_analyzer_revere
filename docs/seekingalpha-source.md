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
