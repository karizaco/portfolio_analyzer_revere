# TradeCZ quality, catalogue truth, and next ops (2026-12-08)

## 1. Signal quality audit (n=50 / 91)

Stratified sample in `data/tradecz_signal_audit.json` (seed 42).

| Label | Count | Share |
|------|------:|------:|
| other_person | 13 | 26% |
| ambiguous | 10 | 20% |
| narrative | 7 | 14% |
| personal_clear | 7 | 14% |
| personal_soft | 7 | 14% |
| wrong_direction | 3 | 6% |
| false_positive | 3 | 6% |

**Personal row rate (clear+soft): 28%.**  
Roughly **72%** of raw Sevcik-extractor rows on TradeCZ long-form Czech are not host personal calls (third parties, screens, monologue, wrong tickers).

Examples of failure modes:

- `GMZach prodával Microsoft` → tagged sell MSFT
- `komunita nakupuje Google` → tagged buy GOOG
- Rockstar/PlayStation news window → tagged sell NFLX
- Bitcoin směnárna talk → tagged buy RNA

### Fix shipped

- `src/tradecz/signalQuality.js` classifies evidence and retags `claim_kind`
- `tools/extractSevcikSignals.js --channel tradecz` applies it on extract
- `src/sources/consensus.js` excludes `other_person|screen|narrative|false_positive|ambiguous` (plus existing `retrospective`)
- Ledger keeps all rows; consensus only scores personal forward calls

Re-run after code change:

```bash
node tools/extractSevcikSignals.js --channel tradecz
node tools/buildSourceCalls.js
node tools/buildConsensusSignals.js
```

## 2. Catalogue reconciliation (feed 425 vs YouTube 40)

```bash
node tools/reconcileTradeczCatalog.js
```

Measured:

| Corpus | Count | Notes |
|--------|------:|-------|
| YouTube `@tradecz-petrplechac` | 40 | free `cs-orig` captions; dates 2026-06-12 … 2026-12-05 |
| RSS `tradecz-plechac` | 425 | **all audio** enclosures |
| YT rows with same-day feed ep | 39/40 | titles do **not** match (YT titles garbled) |
| Feed eps in YT date window | ~63 | more than one ep per some days |
| Feed before YT window | ~361 | history not on the YT catalogue pull |

**Conclusion:** RSS is the full show catalogue. YouTube is a partial recent mirror used for free captions. Do not treat 40 as “the podcast is done.”

## 3. Deepgram / diarization pilot

Deepgram account was **HTTP 402 (no credit)** on 2026-12-08.  
`tools/fetchPodcastTranscripts.js` is ready (`npm run podcast:transcripts`).

Policy until credit exists:

1. Prefer YouTube `cs-orig` whenever a mirror exists (current 40).
2. After top-up, pilot **only** feed episodes in the YT window with **no** YT video (see reconcile `in_window_dates_without_youtube`), `--limit 2 --dry-run` first.
3. Do **not** bulk-transcribe 425 or other CZ shows until TradeCZ personal precision is re-measured ≥ acceptable bar on a new sample.

```bash
node tools/fetchPodcastTranscripts.js --show tradecz-plechac --dry-run --limit 2
```

## 4. Git size hygiene

Already true before TradeCZ:

- ~1 GB tracked transcript JSON
- `state.sqlite` / `derived.sqlite` each **>50 MB** (GitHub push warnings)

TradeCZ added ~13 MB of JSON — fine relative to the existing policy.

**Recommended next repo change (not done blindly mid-stream):**

1. Prefer **Git LFS** for `data/video_pipeline/*.sqlite` and optionally `data/video_pipeline/transcripts/*.json`, **or**
2. Stop versioning `derived.sqlite` (regenerate via `consensus:*` / extract pipelines) and keep a thinner catalog DB, **or**
3. Split catalogs by channel later.

Until one of those lands, avoid drive-by rewrites of giant sqlite blobs in unrelated PRs.

`.gitattributes` stub for LFS (enable only after `git lfs install` and team agreement):

```
# data/video_pipeline/state.sqlite filter=lfs diff=lfs merge=lfs -text
# data/video_pipeline/derived.sqlite filter=lfs diff=lfs merge=lfs -text
```

## 5. Expanding sources — hold criteria

Do **not** expand Patria / Cesta rentiéra / Brokeria / Seeking Alpha until:

1. TradeCZ re-extract + new 30–50 sample shows personal precision clearly improved
2. ASR budget (Deepgram) is intentional, not accidental
3. Each new source has a family entry and a quality note like this doc

Seeking Alpha RSS remains feasible (public per-symbol RSS) but is a **new family**, not tradecz.

## 6. Commands cheat sheet

```bash
npm run tradecz:catalog
npm run tradecz:transcripts
npm run tradecz:signals
npm run tradecz:reconcile
npm run podcast:transcripts   # needs Deepgram credit
npm run consensus:calls && npm run consensus:build
node --test test/tradeczSignalQuality.test.js
```

## Gate outcome after re-extract (2026-12-08)

`trade_signals` / `source_calls` for `transcript:tradecz` (91 rows):

| claim_kind | count |
|------------|------:|
| ambiguous | 42 |
| other_person | 32 |
| forward (kept for consensus) | 8 |
| narrative | 6 |
| retrospective | 3 |

Consensus clusters containing `transcript:tradecz`: **3** (was ~34 before the gate).  
`benzinga_t3live + tradecz` pair count dropped because most YouTube rows no longer vote; Discord/Telegram plechac still contribute to the family.

Also fixed: `toClaimKind()` in `src/sources/callRow.js` had collapsed every unknown kind to `forward`, which would have undone the tags. Quality tags now pass through.

Deepgram dry-run (2 newest feed episodes, after network): ~110 min audio, ~$0.47–$0.85 at listed nova-2 rates — **not spent** (`--dry-run`).

