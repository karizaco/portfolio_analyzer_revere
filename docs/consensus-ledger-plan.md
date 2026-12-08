# The cross-source consensus ledger: analysis and implementation plan

*Every number marked "measured" was taken on **2026-12-08** from the tracked
catalog and the derived database, or from a run of the tools described in
Appendix A. Nothing here is a plan to measure something later; it is a
report of what is already there.*

> **IMPLEMENTED 2026-12-08 — and four of this document's numbers were
> wrong.** The plan is kept as it was written, because the reasoning is
> still the reasoning, but the acceptance numbers in §2.2 and §4 were
> measured with the WRONG Discord input (actions instead of position
> episodes), without excluding retrospective claims, and with drendel and
> ariel merged into one family that the data says are independent.
>
> The implementation's measured numbers are **1,001 family-weighted
> clusters** (774 bullish / 227 bearish, 93 tickers, 681 with a conflict),
> and the verdict is that the consensus does **not** beat the index:
> 54.7 % at one week against SPY's 61.7 %, `no_clear_edge` at one week
> and `possible_negative_edge` at one month.
>
> **The record of what was built, and of every deviation from this
> document, is `docs/consensus-ledger-status.md`.**

---

## TL;DR

- **The ledger is a table every source writes into, and a table that
  aggregates it.** Nothing about the sources changes; each one keeps its own
  module and writes a row in a shared shape.
- **The corpus is already there.** 20,394 calls carry both a date and a
  direction, across 13 source groups, naming **1,420 distinct tickers** —
  and **332 of those tickers are named by two or more sources**. That is
  the corpus the ledger works on, and it exists today.
- **But the honest consensus is THIN, and the reason is independence.**
  At a five-day window, 153 consensus signals (one vote per source) fall to
  **61 signals across 29 tickers** once a source is only counted once per
  family. The project's own `assessEdge` needs n ≥ 30 before it will say
  anything at all, so 61 is barely above the floor.
- **A third of the consensus is an artefact.** Counting a Discord "exit" as a
  bearish CALL double-counts the opposite of the decision that opened the
  position. The `discord_episodes` table knows the entry direction
  (1,885 episodes: 1,477 long, 408 short); the raw action table does not.
- **So the plan is: a registry, an adapter layer, two tables, a scorer and a
  dashboard** — and a widening of the corpus, because a consensus of 29
  tickers cannot answer the question the ledger exists to answer.

---

## Part 1: What the app has today

### 1.1 The two tables that already do most of this

| table | rows | tickers | what it is |
|---|---:|---:|---|
| `derived.trader_exposures` | **8,226** | 596 | a CROSS-SOURCE projection of what a trader holds and does — and it already has the shape a ledger needs: `ticker`, `as_of_date`, `kind`, `side`, `size`, `ref_table`, `ref_id`, `note` |
| `derived.trade_signals` | **16,015** | 1,081 | every transcript call (Sevcik, T3Live, Benzinga, FundedMind, MartinLukkt), with `bias`, `action`, `confidence_score`, `evidence_text`, `claim_kind` |

**`trader_exposures` is the important discovery.** It is `trader_exposures`
built by `tools/buildTraderExposures.js`, it uses
`src/discord/shared/exposureKinds.js` (HOLDING / ACTION / IDEA / REGIME /
FOCUS_EPISODE), and it covers **only four Discord sources**: drendel,
clement, ariel-long, ariel-short.

So the ledger is not a new idea; it is an existing projection **narrowed to
one platform**. The shape, the kinds vocabulary, the `ref_table`/`ref_id`
evidence pointer and the rebuild-it-from-scratch discipline are all already
in the repository and already proven.

### 1.2 The call tables, and what each one calls an instrument

Measured across every table that holds a call. The columns are NOT the same
in any two of them, which is what makes an adapter layer necessary and not
optional:

| table | rows | tickers | the instrument column | the direction column | the date column |
|---|---:|---:|---|---|---|
| `trade_signals` | 16,015 | 1,081 | `ticker` | `bias` (bullish/bearish/neutral/mixed) | via JOIN `videos.upload_date` |
| `discord_trade_actions` | 6,305 | 456 | `ticker` | `action` (buy/sell/add/exit) | `posted_at` |
| `discord_positions` | 3,123 | 280 | `ticker` | `side` (long/short) | `as_of_date` |
| `discord_episodes` | 1,885 | — | `ticker` | **`direction` (±1)** | **`entry_date`** |
| `martinlukkt_trade_actions` | 2,363 | 68 | `ticker` | `kind` + `action` + `side` | — |
| `fundedmind_setups` | 1,205 | 10 | `ticker` | `kind` + `side` | — |
| `kryptospace_claims` | 930 | — | **`proxy_ticker`** | `stance` | `publish_date` |
| `komar_setups` | 213 | 73 | `ticker` | `action` + `bias` | — |
| `rdt_live_trades` | 154 | 81 | `ticker` | `action` + `side` + `kind` | `posted_at` |
| `telegram_signals` | 138 | 54 | `ticker` | `action` + `bias` | `posted_date` |
| `oconnell_positions` | 1,095 | 23 | `ticker` | — | `entry_date` |
| `copytrading_claims` | 6 | 5 | `ticker` | `action` + `bias` | — |

Four facts fall out of that table and they shape the whole plan:

1. **The instrument is not always `ticker`.** KryptoSpace calls it
   `proxy_ticker`, and it carries `scope` and `subject` beside it. An
   adapter per source is not a convenience; it is the only way the rows
   line up.
2. **The date is not always in the table.** `trade_signals` has no date
   column at all: 15,980 of its 16,015 rows (99.8 %) are dated by JOINing
   `videos.upload_date`, and 35 rows have no date and cannot be dated.
3. **The direction is not always a direction.** `side` is a state ("he
   holds it long"); `action` is a verb ("he sold it"); `bias` is a stance.
4. **The exit trap.** `discord_trade_actions` mixes opening actions with
   exits, and an exit is the *opposite* of the decision that opened the
   position. `discord_episodes` has the entry side and the entry date
   (1,477 long / 408 short), which is what a ledger needs.

### 1.3 The scoring engine, and the bar a consensus has to clear

`src/sevcik/outcomeAnalysis.js` already scores a call and already has the
acceptance criteria this project uses:

- `scoreSignalOutcome(signal, prices)` → hits at 1 week and 1 month, from
  the close on the claim date.
- `isScorableSetup(setup)` → **excludes `retrospective`**, excludes
  `direction_uncertain`, and requires a clean `bullish`/`bearish` bias.
- `buildSpyBaseline(claims, provider, horizons)` → the index comparison.
- `assessEdge({n, hitRate, baseline})` → **`insufficient_n` below n = 30**;
  below n = 50 nothing is called an edge; an edge needs the hit rate to
  differ from the baseline by **0.08**.

Those thresholds are the ledger's budget. A consensus signal is scored by
the same engine, so a consensus of 61 signals is *barely* assessable and a
consensus of 29 tickers is a sample, not a finding.

---

## Part 2: What the corpus looks like

### 2.1 The overlap — 332 tickers that two or more sources name

Measured over the call tables above:

| tickers named by | count |
|---:|---:|
| 1 source only | 1,088 |
| **2 sources** | **231** |
| 3 sources | 64 |
| 4 sources | 29 |
| 5 sources | 8 |

**1,420 distinct tickers; 332 of them are named by two or more sources.**
That is the ledger's universe, and it is bigger than it looks: the
transcript family alone accounts for most of it.

The source pairs, by how many tickers they share:

| pair | tickers | | pair | tickers |
|---|---:|---|---|---:|
| discord + transcript | 260 | | discord + martinlukkt | 38 |
| martinlukkt + transcript | 67 | | komar + x | 20 |
| komar + transcript | 63 | | telegram + transcript | 13 |
| discord + komar | 52 | | komar + martinlukkt | 13 |
| discord + x | 46 | | discord + oconnell | 12 |
| transcript + x | 42 | | fundedmind + transcript | 10 |

### 2.2 The independence problem, which is the whole problem

`src/benzinga/contentFilter.js` says it in the repo's own words:

> PreMarket Playbook is often co-hosted: "PreMarket Playbook + T3 Live".
> The T3 Live episodes feature people whose calls are ALSO in the t3live
> corpus, so **the two are not independent**.

So thirteen source groups are really **ten families**. A "three sources
agree" that is really "two hosts who work together, plus one other" is two
and a half sources, and counting it as three is how a consensus ledger
manufactures a finding.

The measured effect:

| counting rule | consensus signals | bullish | bearish | tickers |
|---|---:|---:|---:|---:|
| one vote per SOURCE | **153** | 18 | 135 | 59 |
| one vote per FAMILY | **61** | 7 | 54 | 29 |

**Counting independence cuts the consensus by 60 %.** Four families take
part: `benzinga_t3live`, `sevcik`, `private_desk` (drendel + ariel) and
`tradecz` (Plecháč).

### 2.3 The skew, and what causes it

54 of 61 family-weighted signals are BEARISH. That is not a finding about
the market; it is an artefact of the input. `discord_trade_actions` counts
exits as actions, and an exit is bearish-shaped, so "two sources sold it"
is really "one source bought it, and both closed it".

The `discord_episodes` table is the correction: 1,885 position lifecycles
with an entry side (1,477 long, 408 short) and an entry date. **A ledger
must read the direction from the OPENING of a position, not from its
closing.** Where a source has episodes, use them; where it does not, the
adapter has to say which of its rows are openings.

---

## Part 3: The design

### 3.1 Two tables, and why two

**`source_calls` — the unified EVENT.** One row per call, in one shape.
Derived, so it is rebuilt rather than edited.

```sql
CREATE TABLE IF NOT EXISTS source_calls (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_id      TEXT NOT NULL,        -- 'discord:plechac', 'transcript:t3live'
    source_family  TEXT NOT NULL,        -- 'tradecz', 'benzinga_t3live'  <- INDEPENDENCE
    call_kind      TEXT NOT NULL,        -- 'call' | 'idea' | 'holding'
    ticker         TEXT NOT NULL,
    direction      TEXT NOT NULL DEFAULT '',   -- bullish | bearish | '' (undecided)
    action         TEXT NOT NULL DEFAULT '',   -- the source's own verb
    call_date      TEXT NOT NULL,        -- YYYY-MM-DD
    confidence     REAL,
    claim_kind     TEXT NOT NULL DEFAULT 'forward',  -- forward | reported | retrospective
    evidence_text  TEXT NOT NULL,
    ref_table      TEXT NOT NULL DEFAULT '',
    ref_id         INTEGER,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(source_id, ticker, call_date, action, parser_version)
);
```

**`consensus_signals` — the aggregation.** One row per (ticker, date,
direction) cluster.

```sql
CREATE TABLE IF NOT EXISTS consensus_signals (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version      TEXT NOT NULL,
    ticker              TEXT NOT NULL,
    signal_date         TEXT NOT NULL,
    direction           TEXT NOT NULL,      -- bullish | bearish
    family_count        INTEGER NOT NULL,   -- INDEPENDENT families that agreed
    source_count        INTEGER NOT NULL,   -- sources that agreed (>= family_count)
    conflicting_families INTEGER NOT NULL DEFAULT 0,
    confidence          REAL,
    ref_window_days     INTEGER NOT NULL DEFAULT 5,
    members_json        TEXT NOT NULL DEFAULT '[]',  -- which sources, with their evidence pointers
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(ticker, signal_date, direction, parser_version)
);
```

**Why not reuse `trader_exposures` as the ledger table?** Because it is a
**state** projection (who holds what, on a date) and the ledger is an
**event** projection (who said what, when). A holding is not a call, and
counting a holding as a call would make "two sources hold NVDA" look like
"two sources called NVDA" — which is exactly the kind of thing a signal
wall is made of. The two tables answer different questions and both are
useful; `trader_exposures` stays as it is, and becomes one of the inputs.

### 3.2 The registry

A small table and a small module:

```sql
CREATE TABLE IF NOT EXISTS source_registry (
    source_id     TEXT PRIMARY KEY,
    source_family TEXT NOT NULL,
    label         TEXT NOT NULL DEFAULT '',
    platform      TEXT NOT NULL DEFAULT '',   -- youtube | discord | x | podcast | web
    adapter       TEXT NOT NULL DEFAULT '',   -- the module that reads it
    enabled       INTEGER NOT NULL DEFAULT 1,
    note          TEXT NOT NULL DEFAULT ''
);
```

`src/sources/registry.js` holds the families and the adapters. **This is
also the fix for the six-place registration problem** documented in
`docs/benzinga-source-plan.md` §1.4 — see §4.5.

### 3.3 The four decisions, and what they should be

These are decisions about what "agreement" means in this corpus, and they
are the user's to make. Each is stated with the recommendation and the
measured reason.

**D1 — Does a HOLDING count as a call?** *No.* A holding is a state; a
call is an event. `call_kind` keeps them apart and only `call_kind =
'call'` enters the consensus. *Reason: the corpus has 2,961 holdings and
3,867 actions in `trader_exposures` alone; mixing them would double the
apparent agreement.*

**D2 — Does an IDEA count as bullish?** *No.* An "idea" (watchlist, focus,
"long pozici obchodovat nechci") is not a direction. *Reason: 1,239 ideas
in `trader_exposures`; and the StockTwits measurement already showed what
happens when a reader says "neutral" — it counted as a disagreement.*

**D3 — Only DECISIVE calls count.** A `neutral` or `mixed` bias is not a
side, so it is excluded from the tally and reported separately as
*undecided*. *Reason: `isScorableSetup` already refuses to score a call
without a clean bias, so a consensus built on undecided calls would be
scored by a different rule than it was counted by.*

**D4 — How close in time must two calls be to agree?** *Five days.* The
measured sensitivity:

| window | agreeing source-pairs | tickers with a consensus |
|---|---:|---:|
| 3 days | 1,172 (82.9 %) | 55 |
| **5 days** | **1,550 (80.6 %)** | **59** |
| 10 days | 2,508 (79.1 %) | 67 |

Five days is the project's own 1-week horizon (the outcome engine scores at
one week and one month), and the curve is flat: the choice is not
load-bearing.

### 3.4 The scoring, and the acceptance bar

The consensus becomes a **pseudo-source**: a set of rows with a ticker, a
date and a direction, scored by the existing engine, against the existing
SPY baseline.

```js
// the consensus is scored exactly as a source is scored
const scored = consensusSignals.map((row) => scoreSignalOutcome(
  { bias: row.direction, ticker: row.ticker, upload_date: row.signal_date, source: 'consensus' },
  prices,
));
const edge = assessEdge({ n: scored.length, hitRate: hits / scored.length, baseline: spyBaseline });
```

**The acceptance bar is the repo's own:** `assessEdge` must not return
`insufficient_n`, which means **n ≥ 30**, and a "possible edge" needs
**n ≥ 50** and a **0.08** difference from the baseline. Measured family-
weighted n is **61** — above the bar, and barely.

**So the plan has a second half: widen the corpus.** The three sources added
on 2026-12-08 are exactly the widening: Telegram (138 calls, CZ/SK),
StockTwits (a labelled crowd signal for any symbol, so it can be a
*participant* rather than a source), and five CZ/SK podcast shows (1,391
episodes of Czech and Slovak investing speech). Each widens the overlap
with the transcript family, which is the family that carries the most
tickers.

---

## Part 4: The implementation, phase by phase

Each phase has a **measurement** as its acceptance test, in the repo's
style: a phase is done when a number moves, and the number is recorded.

### Phase 0 — The registry

* `src/sources/registry.js` + the `source_registry` table + the ten
  families, with the independence reason recorded per family.
* `tools/registerSources.js --check` — prints the registry and what does
  not match it (a channel with no family, a family with one member, a
  source with no adapter).
* **Acceptance:** every source in the corpus has a family; every family has
  a written reason; `assessEdge`-style nothing else changes.

### Phase 1 — The adapters and `source_calls`

* `src/sources/adapters/<source>.js` — one per source group. Each reads
  its own table and emits rows in the shared shape. **The vocabulary of a
  source stays in the source's own module**: the adapter decides what a
  "call" is for *that* source, and the shared table only carries what it
  can.
* `tools/buildSourceCalls.js` — rebuilds `source_calls`.
* **Acceptance:** `source_calls` reproduces the measured per-source counts
  in §1.2 (t3live 9,246 … rdt-live 114) and 20,394 calls with a date and
  a direction; **and** the Discord count is lower than the raw action
  count, because exits are no longer counted as bearish calls — the
  measured difference is the point.

### Phase 2 — The consensus

* `src/sources/consensus.js` — the clustering: one vote per family per
  (ticker, window, direction); a cluster needs **≥ 2 independent
  families**; conflicts are recorded, not discarded.
* `tools/buildConsensusSignals.js` — rebuilds `consensus_signals`.
* **Acceptance:** reproduces the measured **61 family-weighted signals**
  (7 bullish / 54 bearish, 29 tickers, 4 families) at a 5-day window, and
  the **153** source-weighted signals, and the 112 tickers where the two
  sides conflict inside the window. The conflicts are the more interesting
  number and they must be in the table.

### Phase 3 — The scoring

* `tools/analyzeConsensusOutcomes.js` — scores the consensus as a
  pseudo-source, builds the SPY baseline, and calls `assessEdge`.
* **Acceptance:** a verdict that is one of `assessEdge`'s own five, with
  n and the baseline printed beside it, and **no new scoring rule**. If the
  verdict is `insufficient_n`, that is the finding, and the answer is to
  widen the corpus, not to loosen the bar.

### Phase 4 — The dashboard

* `src/report/consensusReport.js` on the shared shell.
* Three views: **the agreement** (a ticker, the families, the dates — a
  timeline of markers colour-coded by direction), **the conflicts** (the
  tickers where the two sides disagree inside the window), and **the
  verdict** (the consensus against SPY, with n and the baseline).
* **Acceptance:** every claim on the page opens to the exact source row it
  came from — the same evidence rule every other report obeys.

### Phase 5 — The six places (optional, and separate)

`docs/benzinga-source-plan.md` §1.4 listed the places a source must be
registered, and they are still there, verified 2026-12-08:

| # | place | where |
|---|---|---|
| 1 | the source's own module | `src/<source>/channel.js` — 10 files |
| 2 | `CHANNEL_SOURCE_URLS` | `tools/whiteboard_worker.py:2972` |
| 3 | `infer_channel_from_url` | `tools/whiteboard_worker.py:2893` |
| 4 | `CHANNEL_DEFAULTS` | `tools/fetchSevcikTranscripts.js:86` |
| 5 | hard-coded channel filters | 7 occurrences of `WHERE v.channel = '…'` in `aggregateBenzingaSignals.js`, `aggregateT3liveSignals.js`, `aggregateSevcikSignals.js` |
| 6 | npm scripts | 60 channel-flavoured scripts |

The registry from Phase 0 can drive 2, 3, 4 and 6, and the aggregators can
read their channel from it, which retires 5. **Acceptance:** adding a
source touches ONE file, and the existing reports do not move.

---

## Part 5: The honest limits

1. **The consensus is thin.** 61 signals, 29 tickers, 4 families. That is
   above the project's own floor and below anything you would call a
   finding. **Widening the corpus is part of the work, not a follow-up.**
2. **The families are coarse.** Ten families, and the independence argument
   is written down for only one of them (Benzinga × T3Live). The others
   are "different channels, so independent", which is an ASSUMPTION. The
   Plecháč Discord channel and the Plecháč podcast are the SAME PERSON and
   would be counted as two families — **and that is a false consensus
   waiting to happen**. The registry must record people, not just channels.
3. **The 1,088 single-source tickers are not in the ledger at all.** That
   is correct for a consensus, but it means the ledger is NOT a summary of
   the corpus; it is a summary of the corpus's *overlap*.
4. **A consensus is not a truth.** Two sources agreeing is two opinions, and
   the corpus's own history shows why the family rule matters: a
   co-hosted show produces agreement that is not evidence.
5. **The direction of the ledger's own first verdict is already suspect.**
   54 of 61 signals bearish, before the exit trap is corrected — which is
   exactly why Phase 1's acceptance test is a count and not a feeling.

---

## Appendix A: The measurements

Every number above was taken with a script of this shape, against the
tracked catalog with the derived file attached:

```js
const { openCatalog } = require('./src/db/catalog');
const db = openCatalog({});
// the tables are in the ATTACHED file: qualify every name
db.prepare('SELECT ... FROM derived.trade_signals s JOIN main.videos v ...')
```

The three that matter:

| what | how |
|---|---|
| per-table rows, tickers, direction and date columns | `PRAGMA` via `pragma_table_info(name, 'derived')`, then `COUNT(*)`, `COUNT(DISTINCT ticker)` and a `MIN/MAX` on the date column |
| the overlap | a map ticker → set of sources, built from every call table, then the distribution of set sizes |
| the consensus | greedy clustering per ticker: an anchor call plus every unused same-direction call inside the window, excluding the anchor's own family; one vote per family |

The scripts are not in the repository — they were measurement scaffolding,
and the numbers they produced are what the plan's acceptance tests check.

## Appendix B: What the ledger reuses

| module | what it gives the ledger |
|---|---|
| `src/sevcik/outcomeAnalysis.js` | `scoreSignalOutcome`, `buildSpyBaseline`, `assessEdge`, `isScorableSetup` — the scoring and the bar |
| `src/analysis/priceProvider.js` | the price cache |
| `src/report/sourceDashboardShell.js` | the report chrome and the coverage funnel |
| `docs/source-dashboard-pattern.md` | the record contract: `{source, coverage, items, signals, readings, outcomes}` |
| `src/discord/shared/exposureKinds.js` | the kinds vocabulary: HOLDING / ACTION / IDEA / REGIME / FOCUS_EPISODE |
| `derived.trader_exposures` | the shape, and the proof that a cross-source projection is buildable here |
| `src/db/catalog.js` | opening the catalogue and the derived file |

