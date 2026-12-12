# The confirmed spoken-names table

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `config/ticker_names_confirmed.csv`, `tools/auditConfirmedNames.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 2286-2348 (6858bf3) -->
### The confirmed-symbol gate WAS the name table (2026-11-14)

**THE CZECH CORPUS WAS WRECKED BY THE BENZINGA NAME ROWS, and the
mechanism is a rule worth writing down.**

The confirmed-symbol set was built from the confirmed-**name** table:

```js
const confirmedSymbols = new Set(Object.values(loadConfirmedNames()));
```

A name row's **ticker** became a confirmed symbol. The Benzinga batch
added 64 name rows — `visa -> V`, `zillow -> Z`, `kroger -> KR`,
`citigroup -> C` — and the Czech corpus exploded from **1,508 to 9,386
signals**: a capital `V` at the start of a Czech sentence
("**V** kanálech Disscoredu přesně jedna alergity") published a holding
**4,562 times**.

**The confirmed table is a NAME table, not a symbol table.** A row whose
**spoken form is the ticker itself** (`nvda -> NVDA`) is a symbol
confirmation — the speaker said the ticker out loud. A row whose spoken
form is a company name is a **name** row, and its ticker must never
become a symbol.

| row | what it confirms | may its ticker be a symbol? |
|---|---|---|
| `nvda -> NVDA` | the speaker said "NVDA" | **yes** |
| `visa -> V` | the speaker said "Visa" | **no** — V is a Czech letter |
| `zillow -> Z` | the speaker said "Zillow" | **no** |
| `roku -> ROKU` | the speaker said "Roku" | **no** — `roku` is the Czech genitive of *rok* (a year) |

**TWO CZECH WORDS COLLIDE WITH NAME ROWS, and both are denied by exact
form** (the row stands; the Czech word is refused):

| word | what it is in Czech | uses | what it published |
|---|---|---|---|
| `roku` | the genitive of `rok` (a year) — "od roku 1930", since the year 1930 | 2,969 | `ROKU` |
| `eli` | a past-tense verb suffix — "zavřeli" (they closed), "zkoušeli" (they tried) | 266 | `LLY` |

**THE SYMBOL PATH ALSO RESPECTS THE DENIED STEMS**, so a confirmed row
whose spoken form is a Czech word cannot publish on the symbol path
either.

**Measured after the fix: 1,551 signals** (the pre-bug state was 1,508),
with `NVDA:164, AMZN:162, AMD:153` at the top. The 9,386-signal
explosion is gone, and the one remaining `V` is a legitimate holding
("Visa Visa máme předpoklad že Budeme obchodovat do longu" — Visa, we
have an assumption we'll trade long).

**The rule, and it is the general one:** *before adding a name row,
check the word against EVERY corpus, not just the one you are adding it
for.* The table is shared across three corpora and three languages.

Pinned by `test/confirmedNamesAudit.test.js`.

```bash
node tools/runWhiteboardWorker.js catalog --channel davidsevcik \
  --source-url https://www.youtube.com/@davidsevcik-sved4697/streams

node tools/fetchSevcikTranscripts.js --limit 3
node tools/extractSevcikSignals.js
node tools/aggregateSevcikSignals.js
```

<!-- moved verbatim from CLAUDE.md lines 2424-2591 (6858bf3) -->
### The confirmed spoken-names table had no English names (2026-11-09)

The table was grown from the **Czech** corpus, so an English stream resolved
almost nothing. Measured across **811 T3Live transcripts**: only **19**
tickers came back, and **1,357** spoken names were reported as candidates and
dropped. The Options In Play series produced almost no signals for exactly
this reason — the names were being **found and thrown away**, not missed.

Two defects, both fixed:

1. **Two words are one name.** "Goldman Sachs" read as two words matches
   several registrants and neither word identifies the company. Adjacent
   pairs are now tried first and the pair wins only when it resolves and the
   single words do not, so a pair never shadows a name that already works.
2. **The candidates were not confirmed.** The table now carries the English
   names, each row checked against its transcript context. Two of them
   resolved to the WRONG ticker through the SEC list — "morgan stanley" →
   EDD, "chase" → WHLT, "baba" → BABB — and the confirmed row is what
   overrides that.

`tools/surveyT3liveNames.js` writes `data/t3live_name_candidates.csv` with
the frequency and the sentences each name was said in, so the table is grown
from what the corpus says rather than from what someone assumed. The noise
words — Red, Dog, Trader, China, Team, Well, Good, Make, Take — are
deliberately NOT confirmed; each one is a real ticker in some registrant's
name and none of them is a company here.

The 25-video sample went from **12** resolved names to **23**.

### FOUR CONFIRMED ROWS WERE WRONG, and each one published a wrong holding (2026-11-13)

A confirmed row is a **claim**: "when the host says X, the ticker is Y." A
wrong claim is not a missed holding — it is a **wrong** holding, on every
mention, and the row's own note made it look checked. The Benzinga names
survey exposed four, and they were corrupting **143 published signals**
across three channels:

| spoken | was | the registrant it pointed at | is | signals affected |
|---|---|---|---|---|
| `goldman sachs`, `goldman`, `sachs` | `GJS` | *STRATS(SM) Trust for Goldman Sachs Group Securities, Series 2006-2* | **`GS`** (GOLDMAN SACHS GROUP INC) | 56 t3live, 1 benzinga, 1 sevcik |
| `iron` | `IRHO` | *Iron Horse Acquisition II Corp.* — a blank-check shell | **`IREN`** (IREN Ltd) | 17 t3live |
| `rocket` | `RCKT` | *ROCKET PHARMACEUTICALS, INC.* | **`RKLB`** (Rocket Lab Corp) | 18 t3live |
| `maria`, `mario`, `mary`, `marie` | `MARA` | *MARA Holdings* — via the Czech **stem** | **nothing** | 41 t3live, 9 sevcik |

**The four have three DIFFERENT mechanisms, and that is the lesson —
a name table cannot be audited by reading it.**

**1. A registrant that merely CONTAINS the company's name.** `GJS` is a
structured product whose registrant contains "Goldman Sachs", so the
longest-match search found it. **The SEC list offers `GS` for the same
spoken name** and the row chose the trust. `tools/auditConfirmedNames.js`
finds this class by asking whether the registrant is a trust / series /
ABS / fund / acquisition shell — no trading show means any of those when
it says a company's name.

**2. A row whose own NOTE contradicts its ticker.** `rocket,RCKT` carried
the note *"Rocket Labs, the space company"* — and `RCKT` is Rocket
**Pharmaceuticals**, which this corpus never mentions. The note was right
and the ticker was wrong, and nothing compared them.

**3. THE CZECH STEM COLLAPSES ENGLISH GIVEN NAMES ONTO A REAL ROW.** This
is the subtle one. `stemName` drops trailing vowels to bridge a Czech case
ending ("Applu" → "apple"), so:

```text
mara  -> "mar"      maria -> "mar"      mario -> "mar"
mary  -> "mar"      marie -> "mar"
```

The real `mara -> MARA` row is keyed on that stem, so **every one of those
given names resolved to the crypto miner.** The T3Live hosts greet each
other constantly — "Mario how you doing", "he works with Rob and Maria" —
197 "Mario" and 23 "Maria" in those transcripts.

**The denial has to be by EXACT FORM, not by stem**, and that distinction
*is* the fix: `isDeniedSpokenStem()` tests the stem **and** the folded
exact form, so denying `maria` leaves `mara` resolving as before. Denying
the stem `mar` would have taken the real holding with it.

#### "Iron" is IREN, and the corpus is what proves it

The row said "the ore miner" and pointed at a SPAC. Three independent
pieces of evidence settle what the hosts mean:

- **The peer group.** "NBIS, CIFR, Iron are three names that I would
  watch" — Nebius and Cipher Mining, which is exactly IREN's cohort.
- **The price.** The corpus trades `$50`/`$54` calls on it; IREN closed
  **46.03** on 2026-01-09 and **56.85–61.20** on 2026-05-07/08. `IRHO` is
  pinned at **9.85–10.07** on near-zero volume — nobody trades $50 calls
  on it.
- **The trades.** "Iron was my best trade this week… it was on my go-to
  list."

**A company word inside a FIXED PHRASE is not the company.** Once `iron`
resolves to a tradeable stock, the options vocabulary collides with it:
**"iron condor"**, "iron butterfly", "Iron Man", "iron it out". Measured:
**30 of Benzinga's 39** `iron` mentions are one of those phrases, and
**222 of T3Live's 1,164**.

So the rejection is on the words that **FOLLOW** the token, never on the
token itself — a rule keyed on the word alone would reject the company
too. `ENGLISH_PHRASE_COLLISIONS` in `src/t3live/englishNames.js` holds
`name -> the words that may not follow it`, and it is shared by every
English source (T3Live, Benzinga, AsymTrading).

#### The audit tool, and the one check that is not automatable

```bash
node tools/auditConfirmedNames.js          # the heuristics, with the SEC list's own candidates
node tools/surveyBenzingaNames.js          # what resolves, what is only a candidate
```

The audit **reports, it does not decide** — it prints the registrant and
the alternatives the SEC list offers, because a row it flags is a row to
**read** before changing. Two of its six flags (`btc`, `spy`) are correct
rows whose registrants genuinely are trusts.

**What no heuristic catches is mechanism 3**, because the row it corrupts
(`mara -> MARA`) is *correct*: the damage is in a DIFFERENT spoken form
reaching it through the stemmer. That only shows up in a survey of what
the corpus actually resolved — which is why
`tools/surveyBenzingaNames.js` reports the spoken forms beside the
ticker, and why the survey's `MARA spoken as "Maria | Mary | Mario"` line
is what found it.

**Every parser version moved**, because the names table is an extractor
input exactly as the vocabulary is: `sevcik-signals-5` → `-6`,
`t3live-signals-3` → `-4`, `benzinga-signals-1` → `-2`,
`asym-signals-1` → `-2`. Pinned by `test/confirmedNamesAudit.test.js` —
seven tests, one per mechanism, including that the phrase test reads the
text *after* the token and that every confirmed ticker is one the SEC
list knows.

#### What the fix was worth, measured on the published signals

| | before | after |
|---|---|---|
| `GJS` (the trust) | 56 t3live + 1 sevcik + 1 benzinga | **0** |
| `IRHO` (the SPAC) | 17 t3live | **0** |
| `RCKT` (the pharma) | 18 t3live | **0** |
| `MARA` (from a given name) | 41 t3live + 9 sevcik | 30 t3live + 7 sevcik |
| `GS` — the bank, recovered | 3 t3live | **98** t3live + 3 sevcik + 1 benzinga |
| `IREN` — recovered | — | **17** t3live |
| `RKLB` — recovered | 1 t3live | **20** t3live + 3 sevcik |

**106 wrong holdings removed, 138 real ones recovered.** The corpus
totals barely move, and that is the honest shape of this fix: it changed
*which* holdings are published, not how many.

**The recovered holdings score like real holdings, which is the point.**
Against the T3Live corpus average of **49.7 %** at one week:

| ticker | scored | 1w hit | avg return 1w |
|---|---|---|---|
| `GS` | 76 | 47.4 % | −0.08 % |
| `RKLB` | 15 | 40.0 % | +1.05 % |
| `IREN` | 12 | 33.3 % | **−8.92 %** |

`IREN` is the interesting one: the host's IREN calls **lost 8.9 % on
average**. Before the fix that was invisible — the published ticker was a
SPAC pinned at $9.85, so the calls scored a coin flip on a stock that
never moves. **A wrong ticker does not merely add noise; it converts a
measurable loss into an unmeasurable one.**

Sevcik's own numbers barely move (1w **50.6 %** [48.3–53.0] against a SPY
baseline of 57.4 %, `assess: no_clear_edge`), which is what a fix worth
2 false positives and 3 recovered holdings should look like.
