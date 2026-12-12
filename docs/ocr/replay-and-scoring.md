# Scoring: the replay tool, its census and its readers

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `tools/evalParserReplay.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 6819-6914 (6858bf3) -->
## The replay tool is a surviving sample — `tools/evalParserReplay.js`

`node tools/evalParserReplay.js` replays the captured probe logs through the
**current** parser and scores it against `data/qmg_ground_truth.json`. It is the
offline counterpart to a re-scan: parser changes are measured in seconds
instead of ~12 min/video of EasyOCR.

**Its number is a SURVIVING SAMPLE, not a corpus-wide figure, and the tool now
says so on every run.** Three defects were fixed on 2026-10-29; before them the
number was quietly wrong.

| defect | what it did | fix |
|---|---|---|
| the ground truth was read by a local reimplementation | it only understood the array form, so the four dates whose GT is the object form `{tickers, crop}` — `20220323`, `20220427`, `20220428`, `20220510` — were **silently dropped**, 19 logs with real ground truth invisible | read it with `src/qmg/qmgGroundTruth.js`, the canonical reader |
| the ground truth was counted **once per log file** | a date with five logs contributed its tickers five times: the denominator was **2.17×** the truth, and "dates scored" was a count of log rows | count it **once per date**; pool the date's predictions across its logs |
| nothing reported how much of the corpus was reachable | 172 of 207 ground-truth logs (83%) never reached the scorer, and nothing said so | the tool prints a census, and prints the dates it could not measure |

**Why the missing logs cannot simply be included.** The probe logs only carry
per-word geometry (`ocr_words`) from commit `02e481f` (2026-10-18) onwards.
Without word positions the parser's column gate, panel gate, Filter B and its
in-column repair pass are all skipped, and it falls back to the legacy
lexicon + price-nearby path — a **different, weaker parser**. Measured on the
same word-bearing logs, forcing `words` to `[]` takes precision from
**89.4 % to 27.8 %**. So a wordless log is excluded, not scored on `ocr_text`
alone. Re-OCRing the **191 surviving snapshot PNGs** (covering 35 ground-truth
dates) is the only sound way to widen the sample; only `20230601` has neither
words nor a surviving snapshot.

**The surviving sample is not random.** It is the post-2026-10-18 crop
profile: 0 of 205 September logs carry `ocr_words`, 36 of 124 October ones do.
Any statistic derived from it describes the later crop/tuning era only.

The current figures (re-measured 2026-11-02, after the curated-alias
rescue, the SPXL seed fix, the nine 2023-era curated aliases, the left-edge
column fix, all three passes of the ground-truth audit, **the Filter B
rewrite**, the four 2022-era alias rows, the 16 pixel-verified seed rows,
**the five 2026-11-02 alias rows**, **the column gate's row-stack evidence**
and **the one-glyph column rule** — and **unchanged by the sixth 2026-11-02
alias row**, which came out of a production scan and not the corpus):

| root set | dates scored | recall | precision |
|---|---|---|---|
| default (8 probe roots) | 8 | **97.6 %** (83/85) | **100 %** (83/83) |
| `data/video_ocr_probe` + `data/video_scan_test/_rerun` | 17 | **88.1 %** (148/168) | **89.2 %** (148/166) |

(The attribution of every step is in § 'Filter B — the position-aware vertical
bound': the Filter B rewrite is +5 hits on each corpus, the four alias rows
are +4 on the wide corpus, the 16 seed rows are +2 on each, and the two
2026-11-02 rows are +1 on the wide corpus — see § 'Two more curated aliases'.
The `LI`/`FTCH` rows are +2 on **each** corpus and the `N → AI` row is +1 on
each — see § 'The LI row, and three more aliases'. The **column gate's row-stack
evidence** is +12 hits on the wide corpus and +0 on the default roots, and the
**one-glyph rule** is +0 hits and −1 false positive — see § 'The column gate —
price-alignment was the wrong evidence'. The `RGN → RGTI` row is **+0 on both
corpora**, because the corpus contains no `RGN` — see § *The 2023-era production
smoke scan*.)

(Before the nine 2023-era aliases: 66.3 % (59/89) / 95.2 % (59/62) on the default roots,
and 64.7 % (110/170) / 82.1 % (110/134) on the wide corpus. See § 'Nine more curated
aliases' and § 'The column test'. The jump from 79.8 % to 84.7 % is the ground-truth
audit, not a parser change — see § 'The Qullamaggie ground truth, verified against its
pixels'.)

**A number measured against a wrong ground truth is a number about the ground
truth.** The audit moved the default-roots denominator from 89 to 85 and the wide
one from 170 to 165, so the recall figures before and after it are not
comparable unless the ground truth is the same.

**The second pass of the ground-truth audit moved the wide corpus the same
way, and for the same reason** — 119/165 → 119/167, two more denominator
entries (`BOIL` and `SIGA` on 20220606) and no new hits. The hit count did not
move because 20220606's logs score 0 of 10 on that date, which is a weakness in
those logs rather than in the parser. **The default 8-root number did not move
at all**, because none of the five corrected dates is in that set.

**The third pass moved it in the opposite direction, and by one hit** —
119/167 → 120/168 on the wide corpus, the default roots unchanged. The single
hit is `20220331`'s `NEM`: the panel holds nine rows, the old ground truth said
eight, and the parser had been predicting `NEM` all along — so the ground truth
was counting a correct reading as a false positive. The two other changed
dates are not reachable by the sampler at all, so they cannot move the number.

**So a score has TWO denominators, and both of them decay.** The first is the
corpus the logs can reach; the second is the ground truth the score is measured
against. Quoting a recall without both is quoting a number whose meaning
changes every time either does.

`test/evalParserReplay.test.js` pins the *methodology* on synthetic fixtures —
the real corpus is untracked, so a test asserting the real numbers would fail
on a fresh clone.

**Do not quote the replay number without its census.** `node
tools/evalParserReplay.js --json` prints it in machine-readable form.

---

<!-- moved verbatim from CLAUDE.md lines 9354-9406 (6858bf3) -->
### The corpus holds TWO readers now, and the replay's number was a MIXTURE (2026-11-28)

**THE `position_table` SWEEP ADDED A SECOND READER TO THE CORPUS, and
the replay tool pooled the two.** A date's predictions are pooled as the
union of its logs -- and a date scanned once per reader has TWO
readings, not one reading contributed to by two scanners. Pooling them
made the **table reader's false positives count against the chart-stream
reader's score**.

**MEASURED over `data/video_scan_test/_rerun`, before the fix:**

| | hits | recall | precision |
|---|---|---|---|
| the chart-stream reader alone | 431/460 | 93.7 % | **78.9 %** |
| the table reader alone | 60/64 | 93.8 % | **84.5 %** |
| **the two pooled** | 432/460 | 93.9 % | **76.3 %** |

So the pooled precision is materially worse than **either** reader's own,
and it is worse **because of the mixing** -- not because either reader
got worse.

**A LOG'S READER IS ITS CAPTURES' `ticker_source`**, and the vocabulary
is the reader's own: 'position_table' for a frame the table reader
published, 'chart_stream' for a frame the legacy crop reader published.
An old log that predates the table reader has no `ticker_source` at all,
and it is a chart-stream reading. **And A LOG WHOSE CAPTURES CAME FROM
BOTH IS A MIXTURE** -- the scan tool's merge takes a table capture's own
holdings and a legacy capture's cluster consensus -- so it is its own
bucket, not one of the two.

**THE TOOL NOW REPORTS EACH READER'S OWN MEASUREMENT**, with its own
denominator, and says that the pooled number is a mixture:

```
recorded          : dates scored 54  recall 93.9%  (432/460)  precision 76.3%  (432/566)
  recorded / chart_stream  : dates 54  recall 93.7%  (431/460)  precision 78.9%  (431/546)
  recorded / position_table: dates  7  recall 93.8%  (60/64)  precision 84.5%  (60/71)
  recorded / mixed         : dates  2  recall 83.3%  (10/12)  precision 45.5%  (10/22)
```

**AND THE `rebuilt_current` ARM IS THE CHART-STREAM PARSER, ALWAYS**, so
its rows under `position_table` are NOT the table reader's own reading:
they say what the chart-stream parser makes of a table frame's words.
The tool says so on every run.

**AND THE POOLED TOTALS STILL COUNT THE GROUND TRUTH ONCE PER DATE**,
which is the rule the tool already had for counting it once per LOG --
counting it once per READER would double it for a date both read.

Pinned by `test/evalParserReplayReader.test.js`, on synthetic logs: the
real corpus is untracked, so a test asserting the real numbers would
fail on a fresh clone.
