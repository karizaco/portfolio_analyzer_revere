# The consensus ledger: what was built, and what it measured

*Implemented 2026-12-08. The plan is `docs/consensus-ledger-plan.md`; this
document is the record of what the implementation actually did, with every
number measured on 2026-12-08.*

---

## TL;DR

- **The ledger is built and it works.** 19 sources write into one table
  (`source_calls`), and one table aggregates it (`consensus_signals`). The
  consensus is scored with the project's own engine and its own verdict
  thresholds.
- **The verdict is that the consensus does NOT beat the index.** 1,001
  clusters, hit rate 54.7 % at one week and 53.3 % at one month, against
  SPY's 61.7 % and 69.7 % on the same days. `assessEdge` says
  **`no_clear_edge` at one week and `possible_negative_edge` at one
  month** — the consensus is slightly WORSE than the index, not better.
- **And the consensus is mostly one family.** 999 of the clusters involved
  the transcript family (t3live + Benzinga), which is 62 % of the corpus's
  calls. Remove it and 123 clusters are left, hitting 52.0 % — also
  `possible_negative_edge`. **The honest reading: the consensus is mostly
  "t3live, confirmed by one other source", and it does not beat simply
  being long on the same days.**
- **The implementation changed four things the plan had guessed.** They are
  listed in §3, and the biggest of them is that the plan's acceptance
  numbers (61 signals) were measured with the WRONG Discord input.

---

## 1. What was built

| phase | module | tool | npm |
|---|---|---|---|
| 0 | `src/sources/registry.js` | `tools/buildSourceCalls.js` (writes the registry) | — |
| 1 | `src/sources/callRow.js`, `src/sources/adapters/*.js` (8 adapters) | `tools/buildSourceCalls.js` | `npm run consensus:calls` |
| 2 | `src/sources/consensus.js` (pure) | `tools/buildConsensusSignals.js` | `npm run consensus:build` |
| 3 | `src/sources/outcomes.js` | `tools/analyzeConsensusOutcomes.js` | `npm run consensus:outcomes` |
| 4 | `src/report/consensusReport.js` | `tools/reportConsensus.js` | `npm run consensus:report` |

Tables: `source_registry` (catalog, configuration), `source_calls` and
`consensus_signals` (derived, rebuilt).

Tests: `test/consensus.test.js` (15) and `test/sourceRegistry.test.js`
(10) — 25 tests, all passing.

---

## 2. The measurements

### 2.1 The ledger

| | |
|---|---|
| sources registered | **19** |
| independence families | **14** |
| calls in the ledger | **20,646** |
| calls with a clean direction | **19,086** |
| calls with a date | **20,594** (52 undated) |
| distinct instruments | **1,326** |
| calls excluded as retrospective | **2,798** |

### 2.2 The consensus (5-day window, one vote per family)

| | |
|---|---|
| clusters | **1,001** (774 bullish / 227 bearish) |
| tickers | **93** |
| families taking part | **12** |
| clusters with a conflict inside the window | **681** (68 %) |
| cluster sizes (by independent families) | 950 of 2, 48 of 3, 3 of 4 |

Counting a **source** instead of a family: **1,390** clusters (1,048 /
342), 107 tickers, 983 conflicts. The difference — 1,390 against 1,001 — is
what independence costs.

### 2.3 Who is actually in the consensus

| family | clusters it takes part in |
|---|---|
| benzinga_t3live | **999** |
| sevcik | 725 |
| hariseldon | 141 |
| ariel | 123 |
| drendel | 118 |
| kryptospace | 67 |
| komar | 55 |
| fundedmind | 41 |
| martinlukkt | 19 |
| tradecz | 16 |
| realdaytrading | 12 |
| telegram | 5 |

**123 clusters do not involve the transcript family at all.**

### 2.4 The verdict

| | one week | one month |
|---|---|---|
| n (scored) | 1,001 | 1,001 |
| consensus hit rate | **54.7 %** | **53.3 %** |
| SPY on the same days | 61.7 % | 69.7 % |
| `assessEdge` | `no_clear_edge` | **`possible_negative_edge`** |

Without the transcript family: n = 123, hit rate 52.0 %, verdict
`possible_negative_edge`.

### 2.5 What the verdict means

The consensus's bullish half hits 59.5 % on days SPY was up 61.7 % of the
time — slightly below the index. Its bearish half hits 38.3 %, which is
exactly the complement of the baseline, i.e. **the mirror of random**.

So the reading is: **when independent sources agree, they agree about as
well as a coin flip, and the agreement itself carries no edge over simply
being long on the same days.** That is a real finding, and it is the
finding the ledger was built to look for.

---

## 3. What the implementation changed, and why

The plan's acceptance test was "reproduce the measured 61 family-weighted
signals". **It does not, and the plan's measurement was wrong.** Four
changes, each with its reason:

**3.1 The Discord input is the EPISODES, not the actions.** The plan's
measurement clustered `discord_trade_actions`, which mixes openings with
exits — and an exit is the opposite of the decision that opened the
position. `discord_episodes` carries the entry side and the entry date
(1,885 episodes: 1,477 long, 408 short). The plan flagged this as "the
exit trap"; the implementation fixes it at the adapter, where it belongs.
This alone accounts for most of the difference from 61.

**3.2 Retrospective calls are excluded, and the exclusion is reported.**
2,798 decisive calls are claims being GRADED ("I was bullish on X last
week"). The shared engine's `isScorableSetup` refuses to score them,
because the claim does not carry the date the call happened on — so a
consensus built on them would be counted by one rule and scored by another.
They stay in the ledger (they are what the sources said) and are excluded
from the consensus, and the tool prints how many it dropped.

**3.3 drendel and ariel are INDEPENDENT, and ariel's two books are ONE
person.** The plan assumed one `private_desk` family. Measured on the
corpus, for each Discord pair: how often do two sources call the SAME
ticker on the SAME day, against how often that would happen by chance?

| pair | shared | expected | ratio |
|---|---:|---:|---:|
| ariel-long + ariel-short | 3 | 281 | **0.01** |
| ariel-long + drendel | 34 | 1,225 | 0.03 |
| drendel + hariseldon | 0 | 1,067 | 0.00 |
| hariseldon + plechac | 0 | 246 | 0.00 |
| drendel + plechac | 0 | 129 | 0.00 |

No pair is anywhere near the chance rate, so **no Discord source is
copying another** — and ariel's two books share almost nothing because
they are the same trader's long and short books, which never buy the same
thing on the same day. So: `ariel` is one family, `drendel` is its own.
The registry records the measurement and the reason for every family, and
`test/sourceRegistry.test.js` pins the decisions that were measured.

**3.4 The Telegram channels are four sources, not one.** Plecháč's Telegram
channel is the same person as his Discord channel and as his podcast, so it
is in the `tradecz` family. A ledger that counted them as two voices would
manufacture its own finding.

**And a fifth thing, which is a design decision rather than a change:**
the ledger does NOT copy the evidence. The full evidence is already
tracked, in the source's own table, and copying it into a second tracked
file put the derived database at **63.7 MB against its 60 MB budget** --
the same failure the guard was written for. So a ledger row carries the
POINTER (`ref_table`, `ref_id`), which is what makes a claim checkable,
and a 240-character excerpt for the report to show without a join. That is
the precedent the corpus already sets: `trader_exposures` is a projection
over other tables and carries a truncated `note` beside its pointer. After
the change and a VACUUM: **56.5 MB**.

**And one bug worth recording**, because it is the kind that hides: the
first version of `source_calls` had a UNIQUE key that did not include the
evidence pointer, and it **silently dropped 894 of t3live's 9,246 rows**.
The table is now keyed on the evidence too, and the "one vote per source"
rule lives in the CONSENSUM, where it belongs — a table that quietly loses
a fifth of its rows cannot be audited.

---

## 4. What is NOT done

- **Phase 5, the six places.** The registry is in place, but the
  aggregators still hard-code `WHERE v.channel = '…'` (7 occurrences in 3
  files) and there are still 60 channel-flavoured npm scripts. Adding a
  source still touches six files. **Not done, and deliberately separate:**
  retiring them touches the existing reports, and the plan says that work
  is to be measured on its own.
- **The CZ/SK podcast transcripts.** Five shows are catalogued (1,391
  episodes, all with fetchable MP3s) and the TradeCZ podcast belongs to
  the `tradecz` family — **the moment it is transcribed, Plecháč's podcast
  and Plecháč's Discord and Plecháč's Telegram are one voice**, which is
  exactly what the registry is for. Not transcribed yet.
- **The X accounts.** Registered and ready; `x_signals` holds no rows.

> **Updated 2026-12-15.** The X accounts are no longer empty. Keith
> McCullough's account now contributes **399 calls** (2026-01-05 ..
> 2026-12-10) and takes part in **96 clusters** with `benzinga_t3live`
> and **20** with `sevcik`. The instruments came from
> `src/x/tickers.js`, which reads the author's own cashtags first;
> before that, 204 of the 390 published tickers were ones the author
> never wrote. See `docs/sources/x-instruments.md`.
>
> **AND THE CONSENSUS GOT WORSE WITH HIM IN IT.** Re-measured
> 2026-12-16, 994 clusters, 13 families:
>
> | | one week | one month |
> |---|---|---|
> | n (scored) | 994 | 994 |
> | consensus hit rate | **49.2 %** | **52.6 %** |
> | SPY on the same days | 53.8 % | 61.5 % |
> | `assessEdge` | `no_clear_edge` | **`possible_negative_edge`** |
>
> That is down from 54.7 % / 53.3 % on 2026-12-08, and the cause is
> the 248 extra clusters McCullough's calls take part in. It is the
> finding of §2.5 again and sharper: **a source that does not beat the
> index makes the agreement between sources less good, not better.**
> The numbers in the rest of this document were measured on 2026-12-08
> and are the BEFORE picture.
- **The conflict table is a count, not a report.** 681 clusters have a
  conflict inside the window, and the dashboard lists the tickers — but
  nothing yet MEASURES whether the conflicted ticker went up or down. That
  is the obvious next measurement: *when two independent families
  disagree, who is right?*

---

## 5. What to do next

1. **Measure the conflicts.** 681 clusters where independent families
   disagreed is a large, unused sample. "When they disagree, the family
   that was EARLIER is right" would be a real finding about lead and lag.
2. **Transcribe one podcast** (`tradecz-plechac`, 425 episodes) and watch
   the `tradecz` family's weight move — the ledger will show whether a
   second medium for the same person adds anything.
3. **The five-digit question the ledger cannot answer yet:** with 123
   clusters that do not involve the transcript family, and 87 of the 93
   tickers being transcript-driven, the consensus is still too close to
   one family to be a consensus. Widening means sources the corpus does
   not have — the CZ/SK podcasts are the obvious candidates, because they
   are a different ecosystem rather than another English channel.

