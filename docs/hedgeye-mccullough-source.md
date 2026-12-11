# Keith McCullough / Hedgeye source — status

*Registered and first-crawled 2026-12-11.*

## Identity

| | |
|---|---|
| person_key | `mccullough` |
| independence family | `mccullough` (one vote) |
| X | `@KeithMcCullough` → `x:keithmccullough` (user id `18378349`) |
| podcast | Hedgeye Podcasts → `podcast:hedgeye` (Apple id `1216703941`) |

## X crawl

- Lifetime posts at lookup: **282,849**
- Originals since 2019-01-01 (API count estimate): **~81,650** → full API backfill ≈ **$408**
- First paid API crawl: **~$15** budget → **2,619** new posts (Oct–Dec 2026 window; stopped on budget)
- Browser crawl: started for free depth; X search rate-limits apply (long holds)
- Index after crawl: ~2.7k+ Keith posts (expanding while browser runs)
- Claims (`x-claims-1`): **151** after English stoplist expansion (still some residual FP: PPT, H, POST, NOTE, TEAM…)
- Positions/actions/episodes from text: non-zero (see pipeline status)

Useful real signals already present: NVDA/INTC bearish TREND, CRWD/PLTR bullish TREND, JPM/MS, GOLD regime language, SPY commentary, #Quad4 macro.

## Podcast crawl

- Feed: `https://rss.buzzsprout.com/88009.rss`
- Catalogued: **623 audio episodes**, **2010-05-22 → 2026-12-08**
- Transcripts: **blocked** 2026-12-11 — Deepgram HTTP **402** (no credits)
- Claims table `podcast_claims`: empty until transcripts exist

## Commands

```bash
node tools/runXPipeline.js status --handle KeithMcCullough
node tools/runXPipeline.js crawl --route api --handle KeithMcCullough --budget-usd 25 --yes --since 2019-01-01
node tools/runXPipeline.js crawl --route browser --handle KeithMcCullough --since 2019-01-01 --unit month --query originals
node tools/runXPipeline.js claims --handle KeithMcCullough
node tools/runXPipeline.js positions --handle KeithMcCullough
node tools/catalogPodcasts.js --show hedgeye
node tools/fetchPodcastTranscripts.js --show hedgeye --language en --limit 2   # needs Deepgram credit
npm run consensus:calls
```

## Next

1. Top up Deepgram → batch-transcribe Hedgeye (cost ~$0.25–0.40/hour of audio; 623 eps is large — start with Real Conversations subset).
2. Hedgeye-specific claim rules: cashtag-first, Quad/G-I macro readings table, map “NAT GAS”→UNG, “Dr Copper”→copper proxy.
3. Continue browser backfill for 2019–2025 X history (or fund API).
4. Wire person card into unified desk (`docs/unified-positions-dashboard-plan.md`).
