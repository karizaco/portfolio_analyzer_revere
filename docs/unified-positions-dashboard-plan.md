# Unified positions & trades desk — data model and visualization plan

*Status: implemented v1 (desk-1), 2026-12-11. `npm run desk` builds holdings/trades + `data/unified_desk.html`. Adapters: Discord episodes, X positions/episodes/actions, Sam, Komar. QMG/Revere OCR books still pending.* Implements the product gap: one screen for all
positions and trades across sources. Complements (does not replace) the
call-consensus ledger and per-source dashboards.*

*Updated 2026-12-15: the payload contract of §3.4 and the tabs of §4.2
are now shipped. `coverage` and `macro` exist, the Overview and Coverage
tabs exist, and the conflicts carry one row per person. See
"What changed on 2026-12-15" at the end of this document.*

---

## 1. Why this is not the consensus dashboard

| surface | question it answers | unit |
|---|---|---|
| **Consensus** (`data/consensus_dashboard.html`) | Did independent *opinions* agree on a ticker direction? | call / cluster |
| **Retail** (`data/retail_trader_dashboard.html`) | What did X + Sam publish recently? | post / trade event |
| **Per-source reports** | How is one desk covered and scored? | source-native rows |
| **Unified desk (this plan)** | Who is long/short *what*, opened/closed *when*, with evidence? | **holding** + **trade** |

Consensus is direction agreement. The desk is **books and fills**.

---

## 2. What the corpus already stores (by shape)

### 2.1 Holdings / snapshots (as-of books)

| source family | table(s) | grain | side / size | as-of |
|---|---|---|---|---|
| Qullamaggie OCR | scan logs → merged position lists / portfolio CSVs | video date × ticker | long book (weights sometimes) | session / upload date |
| Revere OCR | `portfolio_snapshots` / actions CSVs | portfolio × day × ticker | long/turbo books | whiteboard day |
| Discord posted books | discord position builders / exposures | trader × snapshot | long/short, weight | post date |
| Discord lifecycle | `discord_episodes` | trader × ticker × open | side, entry/exit weight & price | entry_date → exit_date |
| X text lists | `x_positions` | handle × post × ticker | side, weight_pct | as_of_date |
| X image OCR/vision | `x_positions` (+ image evidence) | same | richer when verified | snapshot post |
| Komar | `komar_setups` (+ panel OCR) | session × ticker | setup, not always size | session_date |
| Sam Swing | `data/sam_swing_trades/trades.jsonl` | trade row | entry/exit, return % | entry/exit dates |
| eToro / copytrading | `copytrading_positions` / claims | username × ticker | platform positions | scrape time |
| O’Connell | `oconnell_setups` | setup | often undated | weak for desk |

### 2.2 Trades / openings / closings

| source | table | what counts as a trade |
|---|---|---|
| Discord | `discord_episodes` (+ actions for audit) | open on entry_date; close on exit_date |
| X | `x_trade_actions`, `x_episodes` | text/image-derived open/close |
| Transcript desks | `trade_signals`, `*_trade_actions` | verbal buy/sell (claim, not fill) |
| Telegram signal clubs | `telegram_signals` | machine-shaped entries (TP/SL) |
| Revere/QMG | `portfolio_actions` / position_events | OCR-inferred ADD/TRIM/SELL |
| Sam | archive JSONL | closed trade with public P/L |

### 2.3 Calls that are *not* positions

Keep these **linked** but visually secondary on the desk:

- `source_calls` / `consensus_signals` — opinions
- `market_readings` (Benzinga) — macro/sector stance
- KryptoSpace `kryptospace_claims` — speaker-attributed crypto tape
- StockTwits labels — sentiment answer key

**Rule:** a call never becomes a holding without an explicit holding/trade basis (`episode`, `snapshot`, `action`, `ocr_book`).

---

## 3. Canonical projection (new derived layer)

One rebuildable table (or view family), same discipline as `source_calls`:

### 3.1 `desk_holdings` (point-in-time book rows)

```text
holding_id
parser_version
person_key          -- independence / identity (mccullough, plechac, ariel, …)
source_id           -- x:keithmccullough, discord:drendel, ocr:qullamaggie, …
source_family
book_id             -- optional sub-book (ariel-long, revere-GRO, …)
ticker
side                -- long | short | flat
qty_basis           -- weight_pct | shares | notional | unknown
qty_value           -- nullable
as_of_date          -- YYYY-MM-DD
as_of_basis         -- post_time | session_date | statement_date | scrape_time
still_open          -- 1/0 when known
confidence          -- 0..1 or enum
row_verified        -- 0/1 (X/Komar already use this idea)
snapshot_complete   -- 0/1
claim_kind          -- holding | reported_holding | inferred
evidence_text       -- short excerpt
ref_table, ref_id   -- pointer only (60 MB derived budget)
url                 -- optional deep link
```

### 3.2 `desk_trades` (lifecycle events)

```text
trade_id
parser_version
person_key, source_id, source_family, book_id
ticker, side
event               -- open | add | trim | close | stop | target_hit
event_date
price, weight_delta -- nullable
return_pct          -- when known (Sam, priced episodes)
still_open
evidence_text
ref_table, ref_id
url
```

### 3.3 Adapters (one module per source family)

Mirror `src/sources/adapters/*`:

| adapter | reads | emits |
|---|---|---|
| `qmgOcr` | latest production scan merges / GT-backed dates | holdings snapshots |
| `revereOcr` | portfolio_snapshots + actions | holdings + trades |
| `discordEpisodes` | discord_episodes | trades; open set → holdings |
| `xPositions` | x_positions, x_episodes, x_trade_actions | holdings + trades |
| `komar` | komar_setups dated | holdings/setups |
| `sam` | trades.jsonl | trades (+ optional open) |
| `telegram` | telegram_signals forward entries | trades (signal clubs) |
| `transcriptActions` | martinlukkt / fundedmind openings only | trades (labeled *claimed*) |
| `hedgeye` / podcast | future claims + any published book posts | mostly trades/calls; holdings only if explicit book |

**Independence:** `person_key` / `source_family` already decided in `src/sources/registry.js`. The desk **displays** multiple channels of one person under one person card; consensus still gets **one vote**.

### 3.4 “Current book” materialization

For each `(person_key, book_id)`:

1. Take latest `snapshot_complete=1` holding set if any.
2. Else replay `desk_trades` from first open (Discord episode style).
3. Else show *partial book* from incomplete snapshots with banner.

Never invent qty. Unknown size is first-class UI state.

---

## 4. Visualization: one screen

### 4.1 Information architecture

```text
┌─ Desk header ──────────────────────────────────────────────┐
│ As-of date (default: today) · People multi-select · Ticker │
│ Books only ☑ · Include claimed fills ☐ · Verified only ☐   │
└────────────────────────────────────────────────────────────┘
┌ KPIs ┐ open positions · people with books · trades 30d ·  │
│      │ conflicts (same ticker opposite sides) · coverage   │
└──────┴─────────────────────────────────────────────────────┘
┌ People rail ┐  ┌ Main stage (tabs) ─────────────────────────┐
│ avatar/name │  │ Overview | Books | Trades | Timeline |     │
│ open count  │  │ Conflicts | Macro context (optional)       │
│ last update │  │                                            │
│ channels    │  │                                            │
└─────────────┘  └────────────────────────────────────────────┘
┌ Evidence drawer (inline) ───────────────────────────────────┐
│ source item · media/transcript · raw extract · deep link    │
└─────────────────────────────────────────────────────────────┘
```

Reuse `src/report/sourceDashboardShell.js` visual language (editorial research desk).

### 4.2 Tabs

1. **Overview**  
   - Heatmap: people × sectors/tickers (net long/short count).  
   - “Most agreed holdings” (same ticker long in ≥2 **families**).  
   - “Conflicts” (long vs short across families inside N days).

2. **Books** (primary)  
   - Table: Person | Book | Ticker | Side | Size | As-of | Source | Verified.  
   - Group by person; expand channel provenance.  
   - Click row → evidence drawer.

3. **Trades**  
   - Chronological opens/closes/adds/trims.  
   - Filters: event type, person, ticker, claimed vs verified fill.  
   - Sam-style return chips when present.

4. **Timeline**  
   - Shared date axis (retail report pattern).  
   - Glyphs: snapshot ◆, open ▲, close ▼, call · (dimmed).  
   - Brush to set as-of for Books tab.

5. **Conflicts**  
   - Ticker-centric: who is long vs short and on what basis.

6. **Macro context** (optional strip)  
   - Latest Benzinga/Hedgeye macro readings *as context*, not holdings.  
   - Keith McCullough: Quad / growth-inflation regime tags when extracted.

### 4.3 Payload contract (builder → HTML)

```js
{
  generatedAt, asOfDate,
  coverage: [{ personKey, channels[], holdings, trades, lastEventAt, status }],
  people: [{ personKey, label, families[], channels[] }],
  holdings: [ /* desk_holdings rows */ ],
  trades: [ /* desk_trades rows */ ],
  conflicts: [{ ticker, asOf, longs[], shorts[] }],
  macro: [{ date, subject, stance, sourceId, evidence }], // optional
}
```

Builder: `tools/buildUnifiedDesk.js` → `data/unified_desk.html`  
Pure projection: `src/desk/projectHoldings.js`, `src/desk/projectTrades.js`  
Render: `src/report/unifiedDeskReport.js`

### 4.4 Interaction rules

- Missing ≠ zero (coverage status: complete | partial | unknown | blocked).  
- Every number opens evidence.  
- Claimed transcript fills badge differently from OCR books / Discord episodes.  
- One person, many channels → one rail entry, multi-source rows underneath.

---

## 5. Implementation phases

| phase | deliverable | exit check |
|---|---|---|
| **D0** | Inventory SQL: counts per source table that can feed desk | printed census committed in this doc after first run |
| **D1** | `desk_holdings` / `desk_trades` schema + replace helpers | schema tests; empty rebuild OK |
| **D2** | Adapters: discord episodes, x_positions, sam | fixture tests |
| **D3** | Adapters: QMG/Revere from existing aggregates | one dated book each |
| **D4** | HTML desk v1 (Books + Trades + filters) | `npm run desk:report` |
| **D5** | Conflicts + timeline + consensus deep links | manual QA on 3 people |
| **D6** | Hedgeye/Keith macro+ETF book rules | after X/podcast extractors land |
| **D7** | Komar, telegram, copytrading | optional |

Suggested npm:

```bash
npm run desk:build    # project tables
npm run desk:report   # data/unified_desk.html
```

---

## 6. Keith McCullough fit on this desk

| channel | expected desk contribution |
|---|---|
| **X @KeithMcCullough** | cashtag calls, chart images, occasional ETF/book language; macro regime language (Quad, G/I) |
| **Hedgeye Podcasts** | long-form macro + guest ideas; Real Conversations; not a daily position blotter |
| **Paid Hedgeye products** (out of scope unless licensed) | Macro Show slides / Portfolio Solutions ETF book — richest *true* holdings feed |

Until a published long-only ETF book is ingested, Keith’s desk card will be **trade/call heavy, holdings sparse** — and the UI must say so in coverage.

Person key: `mccullough`. Family: one vote across X + podcast.

---

## 7. Non-goals

- Not a broker blotter or tax lot system.  
- Not auto-trading.  
- Not merging correlated evidence into one fake size.  
- Not putting QMG OCR into consensus votes by accident.

---

## 8. First census command (D0)

```bash
node -e "/* open catalog+derived; count rows in discord_episodes, x_positions, x_signals, komar_setups, telegram_signals, source_calls */"
```

Run after Keith crawls land; paste counts into an appendix here.

---

## 9. What changed on 2026-12-15

The plan's payload contract (§3.4) and its two missing tabs (§4.2) are
now shipped, and the desk says what it knows instead of implying it
knows everything.

| what | where | why |
| --- | --- | --- |
| `coverage` in the payload | `src/desk/coverage.js` | §4.4 says "Missing is not zero (coverage status: complete \| partial \| unknown \| blocked)". A row that says "mccullough long GLD, size unknown" is a MENTION, not a holding of a known size, and without a status the two read the same. |
| `macro` in the payload | `src/desk/macro.js` | §4.2's "Macro context" strip, and the plan's own line: "Keith McCullough: Quad / growth-inflation regime tags when extracted". The regimes are read out of the EVIDENCE the desk already holds, with the evidence attached. A regime is CONTEXT, never a holding. |
| the Overview tab | `src/report/unifiedDeskReport.js` | §4.2's Overview: the heatmap's simpler cousin -- the tickers held long by two or more FAMILIES, and the macro context. |
| the Coverage tab | `src/report/unifiedDeskReport.js` | the coverage table, and the status on every rail entry. |
| one row per person in a conflict | `tools/buildUnifiedDeskReport.js` | a person with three mentions of the same ticker on the same side is ONE side. The old code listed them three times, which read as three voices where there is one. |
| a contradiction inside one desk | `tools/buildUnifiedDeskReport.js` | a person long and short the same ticker is not a conflict with the world; it is a contradiction inside one desk, and it is reported as such. |
| the basis is chosen PER SOURCE | `src/sources/readings.js` | the "one basis per source" rule was applied to the WHOLE TABLE: because Drendel's is the only source with a snapshot reading, it answered "yes" and then read only Drendel's rows. Ariel, HariSeldon and Plechac vanished from the desk: **11 people became 4**. The policy itself now lives in ONE module, `src/sources/readings.js`, with the ledger's opposite choice (the events reading, for a CALL) beside the desk's (the state reading, for the BOOK), so the two cannot drift apart. |
| a NEW OPENING while a position is live is a NEW TRADE | `src/positions/episodes.js` | the shared builder folded it into the live episode, so the position kept its FIRST entry date and its LAST exit: a name that was sold and bought again looked like one long hold. Measured 2026-12-16: hariseldon had **168 openings of TSLA** and 105 episodes, drendel 20 openings of NBIS and 11 episodes, and the merged ones averaged **65.9 days**. After the fix the Discord episodes went **1,885 → 2,394** and the average hold fell to 25.2 days (ariel-long), 15.2 (drendel) and 7.9 (hariseldon). |
| `exit_date` means CLOSED | `src/positions/episodes.js` | it was filled with the MARK date for a position that was still open, so "exit_date is set" and "the position is closed" were two questions with the same answer. The Discord report counts `exit_date <> ''` as CLOSED episodes, so its hit rate was measured over positions that were still open. The mark price lives in `exit_price_at`, where it was always meant to be. |
| a statement of the OPPOSITE side closes the position that was open | `src/x/positions.js` | a mention is not an exit, but a reversal is: he was long and now he says he is short. Without it the desk showed Keith McCullough holding **both sides of 45 tickers at once**. |
| a trade is not a holding | `src/desk/adapters.js` | the X account publishes its positions twice -- the mentions and the trade verbs -- and reading both as holdings is how one side of a ticker came from a mention and the other from a trade. The action episodes are TRADES; the mention episodes are the HOLDINGS. |
| ONE position, ONE row | `src/desk/adapters.js` | a person can publish the same position in two media. The desk is a book view, so the same position must not appear twice; the richer reading wins. |
| the evidence and the freshness | `src/desk/adapters.js` | an episode knows the posts it came from but not their words. The X reading now carries the post's own words and its URL, and a holding is dated by its LAST MENTION, because an episode opened in January and never mentioned again is not a position today. |
| the evidence and the freshness | `src/desk/adapters.js` | an episode knows the posts it came from but not their words. The desk's evidence drawer said only "GLD long open 2026-12-10", and the macro context had nothing to read a regime tag from. The X reading now carries the post's words and its URL. |
| the as-of date is the LAST MENTION | `src/desk/adapters.js` | a holding dated by its first mention cannot say that the author stopped mentioning it. Keith has 332 open rows and only **42 mentioned in the last 30 days**; that is the scale of his book, and the date now shows it. |
| tests | `test/unifiedDesk.test.js` | the coverage contract, the conflict arithmetic, the regime extraction, and the payload keys. |

**The desk after the fixes (2026-12-16):** 394 holdings over 11 people
(one row per POSITION, not per mention), 4,653 trades, **22 conflicts of
which 1 is a contradiction** -- down from 56 conflicts and 45
contradictions before. Keith McCullough's both-sides tickers went
**45 → 35 → 0**: the flip rule closed them, and the remaining ones were
one side from a mention and the other from a trade.

**And the other X accounts needed their episodes built.** The adapter
reads `x_episodes`, and only Keith's had been built: the other four
accounts had `x_positions` rows from the image reader and no episodes,
so their verified image books never reached the desk. Running
`node tools/runXPipeline.js positions --handle <h>` for each of them is
what puts their books back.
