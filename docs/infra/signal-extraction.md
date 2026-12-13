# The shared transcript signal extractor

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/sevcik/signalPatterns.js`, `src/transcript/extractRunner.js`. Index: `docs/README.md`.

### A `\p{L}` guard needs the `u` FLAG, or it is INERT (2026-12-13)

**The finding.** The word-boundary guards in this extractor are written as
`(?<![\p{L}\p{N}])` and `(?![\p{L}\p{N}])`, and they only work **with the
`u` flag**. Without it, `\p{L}` is not a Unicode property escape at all:
in a non-Unicode regex it matches the LITERAL characters `p`, `{`, `L`, `}`.

Measured:

```
/(?<![\p{L}\p{N}])get\b/.test("my target is at ")   -> true   (no u: the guard does nothing)
/(?<![\p{L}\p{N}])get\b/u.test("my target is at ") -> false  (u: the guard works)
```

So a pattern without `u` matches a word **inside** a longer word, which is
exactly what the guard exists to prevent.

**What it cost.** 46 regex literals across three files used `\p{L}` or
`\p{N}` without the flag, so their guards were inert:
`src/sevcik/signalPatterns.js` (43 -- the price roles, the action patterns
and the confidence patterns), `src/sevcik/certainty.js` (1) and
`src/telegram/symbols.js` (2). The direction patterns already carried `u`,
which is why the direction table behaved and the price table did not.

The clearest case: `BUY_AT_PRICE_PATTERN` matched the **"get" inside
"tarGET"**, so "my target is at 78" was read as an **entry** price and
"my stop loss is at 39.75" as an entry too.

**The fix.** All 46 carry the `u` flag now, and every one of them was
checked to compile with it (0 throw). The price roles, the action patterns
and the certainty patterns read what they were always meant to read.

**THE RULE, for the next pattern:** a regex that uses `\p{L}` or `\p{N}`
**must** carry the `u` flag. The flag order in the file is `giu`.

<!-- moved verbatim from CLAUDE.md lines 2390-2423 (6858bf3) -->
### A completed trade is not a live call (2026-11-09)

The T3Live test runs published this as a **bearish TSLA**:

> "I'm still in Tesla. Tesla did not give me a reason to get out of it. Tesla
> was a great trade. ... I used my tier system. I sold some."

The speaker was long, bullish about the name, and describing a tiered exit.
The direction came from "sold some" — a trade that was already over.

**"I sold some" and "I'm selling some" are different claims.** The first is
history and says nothing about where the price goes next. The second is a
call. The action patterns deliberately match both, because the report wants
to know what the speaker did with the name; but a completed trade cannot
carry a direction.

Measured on the T3Live corpus (3,190 signals): **258** had a past-tense sale
as their only direction evidence, and **144** of those were published as
forward claims and scored as predictions.

The fix splits the English action patterns on tense and marks the past ones
`completed: true`. `actionBias(action, completed)` and
`actionImpliesDirection(action, completed)` return `''` and `false` for a
completed action, so the window needs a live statement to be a call.

T3Live's signal count went **3,190 → 2,912**. **Sevcik is unchanged at 1,444**:
the change is English-only, and the Czech action patterns are a separate list
that was not touched. That asymmetry is the point — a fix to the shared
engine that moved one corpus and not the other has to say which one and why.

Pinned by `test/sevcikSignalExtractor.test.js` — four tests: a completed sale
is not a call, the action is still recorded, a live sale still is, and a
completed trade does not override a live direction.

<!-- moved verbatim from CLAUDE.md lines 2780-2899 (6858bf3) -->
### The extraction model — a RUN, not a window

The extractor is **rule-based on purpose**. Every rule is a claim about
English trading language that can be read, argued with, and measured, and the
same transcript always produces the same signals. A model-based extractor
would be better at some sentences and worse at others and nothing in the
output would say which — so a reading could not be checked against its
evidence. The evidence text is stored with every signal precisely so that a
human can disagree with a rule and see exactly what the rule saw.

**The transcript is cut into RUNS, one per ticker, and a run owns the speech
that follows the name until the next name.**

```text
"Let's talk about Tesla, TSLA. I am going to buy TSLA at 240, my target
 is 280. The stop loss is 225. Now for Nvidia, NVDA. I am bearish on it.
 The target is 120."

TSLA  "Let's talk about Tesla, TSLA. I am going to buy TSLA at 240,
       my target is 280. The stop loss is 225."
NVDA  "Now for Nvidia, NVDA. I am bearish on it. The target is 120."
```

**A window around each mention was tried first, and it was WRONG.** A window
of ±2 segments spans the move from one name to the next, and it blended two
calls into one. The measured damage on a 10-segment synthetic transcript:

| defect | what the window produced |
|---|---|
| the TSLA row carried NVDA's price | `stop_price` 225 on TSLA, and NVDA got TSLA's stop |
| the TSLA **stop** was labelled a **target** | `target_price_low` 280 AND 225 — one of them wrong |
| `short` (NVDA's) bled onto AAPL | AAPL published as `action=short, bias=bearish` when the text said "I am watching it" |
| one call produced three rows | TSLA emitted 3× with growing evidence, so the aggregate said TSLA was called three times |

**A wrong price on a real holding is worse than a missing one**, so the
window was replaced by the run model. A run is built by a single linear scan:
the first ticker of a segment owns the run-up to it ("I am going to buy TSLA
at 240" — the verb introduces TSLA), and every other ticker owns the text
from itself to the next one.

### A run is SPLIT where the speaker changed his mind

A run can hold two calls about one name: "I am bullish on TSLA" and "actually
I am going to short TSLA". Those are two calls at two moments, and publishing
them as one "mixed" row loses the timeline.

So the run is split at a segment whose **direction conflicts** with the
direction already established. A segment that adds no direction of its own
("the stop loss is 225") does **not** split the run — it belongs to the call
before it. A reversal therefore produces two rows, and a run that keeps
talking about one name produces one.

### The rules the extractor makes

All of them live in `src/sevcik/signalPatterns.js`, so they can be read and
argued with in one place.

- **A signal needs a TICKER.** "I am bullish" says nothing about what to
  buy, so it is not a signal.
- **A price needs a ROLE.** "$45" next to a ticker is not an entry level
  unless something said "entry", "buy at" or "target". A price with no role
  is **not recorded** — guessing a role puts a wrong number in a report.
- **The role keyword CLOSEST to the price wins.** The roles are tried in the
  order they are declared, but that order is **not** the order they appear in
  the text: "I am going to buy TSLA at 240, my target is 280. The stop loss
  is 225" has "target" before "stop", so a first-match-wins search labelled
  the STOP price 225 a target. Every role's match position is compared and
  the nearest one wins.
- **A common English word is not a ticker unless it is written in CAPS.** ON,
  BE, ARM, NET and TAN are real tickers AND words a speaker uses constantly.
- **A negation reverses the direction.** "Not bullish" is bearish.
- **A target implies bullish when no current price is known.** "The first
  target is around 78" is an upside claim, because a target is by definition
  a price the price is expected to move *toward*, and nobody states a
  downside level as "my target".
- **History and disclaimers are not calls.** "I was bullish on X" is history.
- **The horizon is the MOST SPECIFIC one, not the first one.** "Let's talk
  about Tesla today … this is a swing trade" states "today" first and means a
  swing; the patterns carry a `specificity` weight for exactly this.

### The confidence score

The score is the **strength of the language**, not a model's opinion:

```text
conviction = max(direction_strength, action_strength)
score      = conviction * 0.8 + 0.1 (has a price)
```

and a **stated confidence CAPS** the score (low → ≤ 0.45, high → +0.15).

**Adding the direction and the stated confidence together was rejected.** They
are both statements of how strong the speaker believes the call is, so they
are combined by taking the **stronger** of them. Adding them would let "maybe
I am bullish" score higher than "I am bullish", because "maybe" is both a
low-confidence marker and a direction word.

### The three tables

| table | holds |
|---|---|
| `video_transcripts` | one row per video: provider, language, path, segment count, checksum |
| `transcript_segments` | the normalized segments: `start_sec`, `end_sec`, `text`, `confidence` |
| `trade_signals` | the signals: ticker, action, bias, confidence, entry/target/stop, **evidence_text** |

**`evidence_text` is NOT NULL, and that is the point.** A signal without its
evidence is not checkable, and a portfolio report of unchecked claims is worth
nothing. Every row can be read against the words it came from.

The checksum (`transcriptChecksum`) **ignores timing**, so the same audio
produces the same checksum even when the caption timings shift — which is
what makes "has this transcript changed?" a meaningful question.

### The extractor writes a `parser_version` on every row

`sevcik-signals-1` is on every signal row, so a re-run with a changed parser
can be told apart from the previous one. A re-run **replaces** the signals of
the videos it processed and only those — it never deletes the signals of
videos it did not reach, so a partial run cannot lose work.
