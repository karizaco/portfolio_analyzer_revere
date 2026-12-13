# The cross-source consensus ledger

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/consensus-ledger-plan.md`, `docs/consensus-ledger-status.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9976-10050 (6858bf3) -->
## The cross-source consensus ledger (2026-12-08)

One table every source writes into, and one table that aggregates it.
`docs/consensus-ledger-plan.md` is the plan and
`docs/consensus-ledger-status.md` is the record of what was built and
measured.

```bash
npm run consensus:calls      # every source -> source_calls
npm run consensus:build      # the clusters   -> consensus_signals
npm run consensus:outcomes   # score it against SPY, with the shared engine
npm run consensus:report     # data/consensus_dashboard.html
```

* `src/sources/` — `registry.js` (the families and the reasons),
  `callRow.js` (the shared shape), `adapters/` (one per source),
  `consensus.js` (the clustering, PURE), `outcomes.js` (the scoring),
  `store.js`
* Tables: `source_registry` (catalog), `source_calls` and
  `consensus_signals` (derived)
* **An INDEPENDENCE FAMILY is the unit of the consensus.** "Three sources
  agree" is only evidence if the three are three opinions. The families
  live in `src/sources/registry.js` and each one records WHY — measured
  or stated.

### The four rules, and where they bite

* **ONE TABLE PER SOURCE.** Two sources publish their calls twice:
  `fundedmind_setups` is a 100 % subset of the FundedMind `trade_signals`,
  and `martinlukkt_trade_actions` overlaps the MartinLukkt `trade_signals`
  on 119 of its 234 pairs. The registry records WHICH table each source is
  read from.
* **ONLY OPENINGS COUNT.** An action table contributes its OPENING actions
  and not its exits: an exit is the opposite of the decision that opened
  the position. The Discord sources are read through
  `discord_episodes`, which knows the entry side and the entry date.
* **ONLY DECISIVE CALLS.** A `neutral` or `mixed` bias is not a side, and
  it is stored with direction '' so it can be told apart from a call that
  had no side.
* **NO RETROSPECTIVE CALLS.** 2,798 of the decisive calls are claims being
  GRADED ("I was bullish on X last week"), and the shared engine's
  `isScorableSetup` refuses to score them. They stay in the ledger and
  are excluded from the consensus, and the tool prints how many it
  dropped.

### THE VERDICT VOCABULARY IS SHARED (2026-12-13)

The rule above was an **exclusion list** -- "retrospective, plus the five
TradeCZ tags" -- and **every kind the list did not name was scored**.

That is how three kinds of row became live, scorable calls:

| the row | what it is | what it was scored as |
|---|---|---|
| `plan` (153 rows) | an INTENTION -- "I am going to buy X" | a prediction |
| `present` (245) | a POSITION HELD RIGHT NOW | a prediction |
| `attributed` (654) | somebody ELSE's claim | the source's own call |

and the ledger made it worse by flattening them on the way in:
`toClaimKind` returned `'forward'` for anything it did not recognise, so
`plan` and `present` arrived as `forward` and were scored.

**Two sources used the same word for two opposite things.** Telegram's
`reported` is the channel reporting **its own** action ("nakoupil jsem
dals akcie") -- a scorable call, dated the day the post was written -- and
KryptoSpace's `reported` is **somebody else's** view ("JP Morgan tvrdí,
že Bitcoin poroste"), which is not a call at all. One word, two
meanings, and no way to exclude one without excluding the other.

**The fix has three parts.**

1. **The vocabulary is shared** (`src/config/schema.js`): `forward`,
   `reported`, `retrospective`, `attributed`, `plan`, `present`,
   `condition`, `question`. The SCORED ones are `forward` and
   `reported`, and the gate is now an **inclusion** list.
2. **A source's own word maps onto it**, and the map lives in the
   SOURCE's own module (`src/<source>/...`), with the registry entry
   pointing at it. The source's word is kept in `source_claim_kind`, so
   nothing is lost.
3. **A word nobody mapped is kept and not scored** -- so a new kind
   cannot silently vanish, and cannot be scored by accident.

**Measured, over the same database, the old ledger and the new one**
(the ledger's own corpus: 19,484 calls):

| | before | after |
|---|---|---|
| calls scored | 16,571 | **15,514** |
| `forward` | 15,992 | 15,506 |
| `reported` | 579 | **8** (the Telegram rows -- the channel's own action) |
| `plan` | (flattened to `forward`) | 153 |
| `present` | (flattened to `forward`) | 245 |
| `attributed` | (flattened to `forward`) | 654 |
| `condition` / `question` | (flattened) | 76 / 9 |
| **consensus signals** | **450** | **420** |

So **1,057 calls** left the scored set, and **30 of the 450 consensus
signals** were clusters that existed only because a plan, a position held
now, or somebody else's view had been treated as a call.

**WHAT THIS DOES NOT CHANGE:** the ledger still carries every row, and a
row's own word is still in `source_claim_kind`. Nothing is deleted; the
gate decides what is *scored*.

### The measured verdict

1,001 clusters, 774 bullish / 227 bearish, 93 tickers, 681 with a
conflict inside the window. Scored with the project's own engine and its
own thresholds: **hit rate 54.7 % at one week and 53.3 % at one month,
against SPY's 61.7 % and 69.7 % on the same days — `no_clear_edge` at one
week, `possible_negative_edge` at one month.**

**The consensus does not beat the index.** And 999 of the 1,001 clusters
involve the transcript family (t3live + Benzinga, which share hosts and
are ONE family), which is 62 % of the corpus's calls: remove it and 123
clusters are left, hitting 52.0 %. The honest reading is that the
consensus is mostly "t3live, confirmed by one other source".

### The independence measurements that decided the families

For each Discord pair: how often do two sources call the SAME ticker on
the SAME day, against how often that would happen by chance?

| pair | shared | expected | ratio |
|---|---:|---:|---:|
| ariel-long + ariel-short | 3 | 281 | **0.01** |
| ariel-long + drendel | 34 | 1,225 | 0.03 |
| drendel + hariseldon | 0 | 1,067 | 0.00 |
| hariseldon + plechac | 0 | 246 | 0.00 |

No pair is near the chance rate, so no Discord source is copying another,
and ariel's two books are the same trader's long and short books. So
`ariel` is one family and `drendel` is its own.
