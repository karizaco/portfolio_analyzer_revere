# The X source: the instruments a post names, and the side it states

*Written 2026-12-15. The rules live in `src/x/tickers.js` and `src/x/sides.js`;
the measurement lives in `test/fixtures/x_keith_tickers.json` and is re-run by
`node tools/measureXTickers.js`.*

---

## Why this document exists

An X post is English PROSE about ASSETS. The shared transcript extractor
(`src/sevcik/signalExtractor.js`) was built for SPEECH: it reads a
capitalised word as a company name and resolves it to a ticker. That is
right for a transcript and **wrong for a tweet**, and on Keith McCullough's
account it published wrong instruments in the majority of its rows.

Every one of the wrong instruments was a REAL ticker, so nothing
downstream could tell it was wrong:

| the author wrote | the corpus published | what it actually is |
| --- | --- | --- |
| `still not long Gold $GLD` | `GOLD` | Barrick Mining, not gold |
| `Long Healthcare $XLV ... Short Tech $XLK` | `TECH` | Bio-Techne, not the sector |
| `This isn't the PPT` | `PPT` | a slide deck |
| `Great job, Dr. Drake` | `JOB` | a compliment |
| `haven't heard any chirping` | `HIT` | an idiom |
| `Bruno Bud` | `BUD` | a person's name |

Measured on the labelled sample: **204 of the 390 published tickers were
not the author's**. The rule that follows is the repo's own: *a wrong
holding in a report is worse than a missing one.*

---

## The measurement

`test/fixtures/x_keith_tickers.json` holds **82 hand-labelled posts** from
`@KeithMcCullough` (X user 18378349, 7,602 posts indexed
2026-01-04..2026-12-11). Every row says which instruments the post names,
which side it states, and whether it says THIS account holds it. Each row
carries the reason it was labelled that way.

`node tools/measureXTickers.js` runs the old path and the new path over
that sample and prints both.

| | before | after |
| --- | --- | --- |
| ticker precision | **38.4 %** (28 of 73 published) | **100 %** (69 of 69) |
| ticker recall | **40.6 %** (28 of 69) | **100 %** (69 of 69) |
| side accuracy | **0 of 5** | **5 of 5** |
| position rows published for the 82 posts | 8 | 15 |

The BEFORE ticker column is still recomputed live, because the shared
extractor it used has not changed. The BEFORE side and position columns
cannot be, because those modules were replaced -- they are recorded in the
fixture's `_baseline` block.

### What the rules did to the corpus

Measured on the corpus itself, 2026-12-15, after the rebuild:

| | before | after |
| --- | --- | --- |
| `x_signals` (claims) | 390 | **399** |
| `x_positions` (Keith, text) | 130 | **523** |
| `x_episodes` (Keith) | 206 | **379** |
| `x_outcomes` (scored claims) | **0** | **399** |
| calls in the ledger | 151 | **399** |
| consensus clusters he takes part in | **0** | **60** |

The claims went UP by 9 and the positions went up by 393, and both are
right: the old rules dropped the ETFs he actually trades (the lexicon has
no ETFs -- QQQ, TLT, XLV, XLK, HYG were all being thrown away) and the
old rules never read his side properly, so a short was published as a
long.

---

## The name finder is NOT used, and that is measured

`findEnglishCompanyNames` is how the shared extractor finds a company the
speaker said out loud. For a TRANSCRIPT that is the point. For a TWEET it
is a cost and nothing else.

Measured on 1,000 of Keith's posts (2026-12-15):

| | time | signals | distinct tickers |
| --- | --- | --- | --- |
| with the name path | **133 s** | 44 | 27 |
| without it | **0.19 s** | 43 | 27 |

**Zero tickers came from the name path, and it cost 700 times the
runtime.** So the X source does not use it: the symbol path finds what he
writes, because he writes ETFs and cashtags.

This also fixed a pipeline that had become unusable. A full claims run
over 7,602 posts took **23 minutes** before the change and **5 seconds**
after it.

---

## The rules

### The instrument (`src/x/tickers.js`)

1. **A cashtag is the instrument.** `$GLD` is GLD, and "Gold $GLD" is GLD
   and never GOLD. The post's own `cashtags_json` is the platform's
   record of them, and the text is the fallback: they agree for 1,811 of
   Keith's 1,817 cashtag posts.
   A cashtag in LOWER case is a word, not an instrument -- "$premium" in
   "XLI implied vol now +108% $premium" is the word.
2. **A bare word is never a ticker.** Only the alias table may turn a
   word into an instrument, and only with a reason.
3. **A bare ALL-CAPS token counts** when the allow list knows it AND a
   trade cue is near it ("which remains Bearish TREND", "Latest adds:",
   "we're long"). A ticker is written in capitals and a word is not --
   **unless it is one of the shared engine's ambiguous words** (ON, BE,
   ARM, ALL, TECH, AI ...). Those are "all real tickers, and all words a
   speaker uses constantly". A transcript may write them in capitals; a
   **tweet writes capitals for EMPHASIS**: "for ALL my Macro Shorts" is
   not Allstate. So for this source the list is reached only by a
   **cashtag**: `$ARM` is Arm Holdings, a bare `ARM` is a word.
4. **A token in brackets, or in a comma-separated run of caps tokens, is
   the author naming instruments** -- "the Russell 2000 (IWM)", "Latest
   adds: XOP, OIH, KSA".
5. **A month followed by a number is a date** -- "on NOV 11th" is the
   eleventh of November.
6. **"the PPT" is a name, not an instrument** -- a ticker is not
   introduced with an article.

Measured on the corpus (2026-12-16): 1,255 bare-caps tokens pass the
lexicon and the cue, and the ambiguous list is **175 of them (13.9 %)**.
The cost is **one** real mention (a bare "MU" in a post whose only
cashtag was `$MSOS`); the other eight bare-caps `MU` hits were second
mentions in posts that already carried `$MU`.

### The asset alias table

Keith's posts are mostly about an ASSET whose instrument he does not
name, and dropping them would throw away the source. The mapping from
the asset to the instrument is a JUDGEMENT, so it is written down, with
the reason, and it is measurable:

| the author writes | the instrument | why |
| --- | --- | --- |
| Gold | `GLD` | he writes `$GLD` for gold |
| Gold Miners | `GDX` | he writes `$GDX` |
| Silver | `SLV` | he writes `$SLV` |
| Silver Miners | `SILJ` | he writes `$SILJ` |
| Tech | `XLK` | he writes `$XLK` for the technology sector |
| Copper | `COPX` | he writes `$COPX` |
| the Russell | `IWM` | he writes `$IWM` |

### The refusals

The opposite of an alias: a word that LOOKS like a ticker and is not
one. A refusal applies only to a BARE token -- when the author writes
`$MOVE`, the author means Move Inc.

| token | why it is refused |
| --- | --- |
| `MOVE` | the MOVE INDEX, the bond market's volatility gauge |
| `FT` | the Financial Times, cited: "April 2027 (FT)" |

### The side (`src/x/sides.js`)

A ticker says WHICH instrument. It says nothing about WHOSE position it
is or WHICH WAY it points, and the two rules that were missing are the
two that published wrong holdings.

1. **The cue that BINDS is the one before the instrument.** "I'm long
   $NBIS and short $TSLA here" has both cues in one clause; the cue
   before the ticker is the one that binds.
2. **"long-time" and "long term" are not long verbs.** "Our long-time
   Short Palladium $PALL continues to #Quad4 Crash" is a SHORT.
3. **A bare "short" opens a short.** It was not in the verb list at all.
4. **A position that is over is not a position.** "We're NO LONGER SHORT
   Gold" closes the short; it does not open one.
5. **A question is not a statement.** "Long $SPY Down? $SPDN yep" is a
   question and an answer.
6. **Somebody else's position is not this account's position.** "some of
   them are long $BIRK because they wear them" is a joke about other
   people, and it was published as an open long.
7. **"instead of $X" is the one he is NOT in.** "we remain long of Brent
   instead of WTI" -- the WTI mention is the instrument he is not in.
8. **A cue binds only within its own brackets**, with one exception:
   a cue in another bracket binds when the instrument's own context
   holds NO cue at all.

   The reason is one post: *"After going Bullish (from years of being
   bearish) Software $BUG is printing new highs for us today."* The
   "bearish" is inside a parenthetical about the PAST, the ticker is
   outside it, and the last-cue-before-the-ticker rule made the
   parenthetical the side -- so a BULLISH name was published as a
   SHORT. The rule is not "ignore the cue in brackets", because
   *"The squeeze is a feature, not a bug (although we are long of $BUG)"*
   has the cue AND the ticker inside the same parenthesis, and it is a
   long. So: the cue and the instrument must be in the same bracket,
   unless the instrument's own bracket holds no cue, in which case the
   nearest cue anywhere binds (that is what makes *"I know CNBC is all
   over this today on $MSFT... but in case you care (my Bearish TREND
   Signal does)"* a short).

9. **"bullish" and "bearish" are DIRECTION words, not verbs.** They
   used to be in the short-verb list, which is how a parenthetical
   "bearish" became a position. They are read by a rule that knows
   about brackets, and they follow the same before-the-instrument
   ordering.

### The allow list

A bare token is a guess, so it has to be a ticker the project knows.
**The shared lexicon alone is not enough**: it is built from SEC company
names, so it has NO ETFs -- and an ETF book is what this source trades.
Of the 2,203 cashtag occurrences in Keith's corpus the lexicon alone
dropped 39 %: QQQ (63), TLT (49), SPX (44), IWM (34), XLV (30), XLK (26),
XLF (24), XLI (21), XLU (20).

The allow list is therefore the **lexicon plus the price cache**: a
ticker the project cannot price cannot be scored either, so the cache is
the list of instruments this corpus can actually be measured on.

---

## What is still open

- **Two labelled instruments are still missed**: `KSA` ("Latest adds:
  XOP, OIH, KSA") and `EWC` ("Micro Caps (EWC)"). Neither is in the
  lexicon or the price cache, and both are off-corpus instruments.
  The price cache is the thing to extend, not the parser.
- **The price cache is the binding constraint on what can be SCORED.**
  It ends 2026-11-25 and holds 1,563 tickers; Keith's corpus names
  instruments it does not have (`HYG`, `GRNY`, `BTAL`, `CLOX`, `QAT`,
  `PFIX`, `EWY`, `KRE`, `ZROZ`, `SPDN`, `MEME`, `IAK`). Only **262 of
  his 399 claims** can be scored at one week, and 196 at one month.
- **The alias table is a judgement and it is only as good as the
  corpus.** Each row names the instrument the author himself uses; a new
  alias needs the same evidence.
- **Only Keith has a labelled sample.** The other four X accounts
  (`boujeefinances`, `chickengenius`, `reddogt3`, `stocksavvyshay`) run
  the same rules, but nobody has labelled their posts.
- **A mention is not a position.** 326 open rows for Keith, of which
  **56 were mentioned in the last 30 days**. The desk says so in its
  coverage row; the corpus does not pretend the other 270 are positions.
- **A reversal is now representable.** A statement of the opposite side
  closes the position that was open, so the desk no longer shows Keith
  holding both sides of a name at once. His both-sides tickers went
  **45 → 35 → 0** (2026-12-16): the flip rule closed them, and the
  remaining ones were one side from a mention and the other from a
  trade -- a trade is not a holding, and the desk now reads the two
  readings for what they are. The rules and the shared builder's
  re-entry rule are in `docs/unified-positions-dashboard-plan.md` §9.
- **The open rows are a book now, not a pile of mentions**: 160 open
  rows, of which **36 were mentioned in the last 30 days**. The
  coverage row says `unknown` and the freshness count says how far
  apart they are.

---

## The measured accuracy, with the corpus as it now stands

Scored by the project's own engine (`src/x/outcomes.js`, `x-outcomes-2`),
399 claims, 2026-01-05 → 2026-12-10, against the same call on SPY on the
same rows:

| | n scored | hit rate | the same call on SPY | ALIGNED excess | verdict |
| --- | --- | --- | --- | --- | --- |
| one week (7 calendar days) | **273** of 399 | **54.2 %** (CI 48.3–60.0) | 54.9 % | **+0.86 pp** (CI −0.02 to +1.74) | `no_clear_edge` |
| one month (30 calendar days) | **225** of 399 | **55.6 %** (CI 49.0–61.9) | 56.0 % | **+2.24 pp** (CI +0.35 to +4.13) | `no_clear_edge` |

Bullish half 51.1 % (135), bearish half 57.2 % (138).

**TWO THINGS HAD TO BE FIXED BEFORE THAT NUMBER MEANT ANYTHING**, and
both were in the X module, not in the corpus:

1. **THE HORIZONS WERE NOT THE CORPUS'S.** The X source scored at 5 and
   21 **sessions**; every other source scores at 7 and 30 **calendar
   days** (`src/sources/outcomes.js`). A trading session is 7 calendar
   days on average but not exactly, and 21 sessions is 29 on average but
   not exactly -- so an X claim was not comparable with any other row in
   the ledger. It is 7 and 30 calendar days now, with the horizon date
   snapped to the last session on or before it, exactly as the shared
   price provider does.
2. **THE EXCESS WAS NOT ALIGNED.** The corpus stores
   `excess_aligned_1w` as `sign × (tickerReturn − spyReturn)`, with the
   sign the direction of the claim. The X module stored the RAW
   difference, so a bearish call that was RIGHT -- the ticker fell while
   SPY rose -- read as a negative excess. Fixing the sign moved the
   one-week excess from **−0.96 pp to +0.86 pp** and the one-month from
   **−2.49 pp to +2.24 pp**. The column is now `excess_aligned_1w`, the
   same name every other source uses.

### AND THE HORIZON MOVES THE ANSWER MORE THAN THE SOURCE DOES

`node tools/measureXHorizons.js` scores the SAME claims at every
horizon, with the same entry and the same baseline:

| horizon | scored | hit rate | SPY, same rows | ALIGNED excess | 95 % CI |
| --- | --- | --- | --- | --- | --- |
| 3 d | 273 | 55.3 % | 56.0 % | +0.92 pp | +0.34 to +1.50 |
| 7 d | 273 | 54.2 % | 54.9 % | +0.86 pp | −0.02 to +1.74 |
| 14 d | 269 | 58.7 % | 56.1 % | +1.80 pp | +0.55 to +3.05 |
| 21 d | 253 | 59.3 % | 57.3 % | +2.09 pp | +0.69 to +3.50 |
| 30 d | 225 | 55.6 % | 56.0 % | +2.24 pp | +0.35 to +4.13 |
| 45 d | 190 | 45.3 % | 52.6 % | −0.96 pp | −3.36 to +1.43 |
| 60 d | 179 | 41.3 % | 48.0 % | −2.35 pp | −5.10 to +0.40 |

Two readings, and they must be read together:

- **He looks best at two to four weeks**, and one week is the
  CONSERVATIVE horizon for him: the excess there is +0.86 pp with an
  interval that just includes zero, while at 21 and 30 days it is +2.09
  and +2.24 pp with intervals that do not. A source that only looks good
  over a month is a SLOW call, not a better one.
- **Past 45 days the excess turns negative**, and the cause is partly
  the data: the price cache ends 2026-11-25, so a 60-day horizon scores
  only claims from before October (the newest scored row walks backwards
  from 2026-11-25 to 2026-10-02). The horizon comparison is not clean,
  and the tool prints the row count and the newest row so that it is
  visible rather than assumed.

The project's own verdict vocabulary still says `no_clear_edge` at both
horizons, because `assessEdge` compares HIT RATES with a three-point
threshold. The paired excess is the more sensitive test, and it is
positive here -- which is a different statement from "he beats the
index", and it is the statement this corpus's other sources do not get.

---

## Commands

```bash
node tools/measureXTickers.js            # the measurement
node tools/measureXTickers.js --json     # with every error listed
node --test --test-concurrency=4 test/xTickers.test.js
node tools/runXPipeline.js claims   --handle KeithMcCullough
node tools/runXPipeline.js positions --handle KeithMcCullough
node tools/runXPipeline.js outcomes  --handle KeithMcCullough
```

The parser versions move with the rules: `x-claims-3`, `x-positions-3`,
`x-actions-3`, and the new `x-tickers-1`.
