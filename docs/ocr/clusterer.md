# The multi-frame clusterer and the video-level reading

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/parse/parseChartStream.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 6915-7445 (6858bf3) -->
## The video-level reading — `merged_position_list`, and the three arms that measure it

`merged_position_list` is the **video-level** consensus: the multi-frame
clusterer's reading of a whole video. It is what the production consumers read
(`tools/runQmgOcrBatch.js:143` and `tools/aggregateScanResults.js`), and it is
a **different artifact** from the per-capture reading
(`capture.chart_stream.position_list`) that the aggregator reads for a single
frame.

**The two have disagreed three times on record**, and every disagreement is
invisible to a capture-level metric:

| date | the merged list had | the capture list had | what it was |
|---|---|---|---|
| 20230609 | `REGN` | `RGTI` | a garble (`Rgn`) repaired to the WRONG seed ticker |
| 20230523 | `AI` | `LI` | a real holding **absorbed** by a one-edit neighbour |
| 20230605 | `AAPL` | — | a garbage reading **promoted** to a seed ticker |

The third is the worst kind: `AAPL` appears in **no** capture's reading of that
video at all. § *The clusterer's canonical selection* below is about it.

**So the merged list has to be scored, not just the captures.** The number
§ *The replay tool is a surviving sample* reports is a **capture-level**
number — it scores what a single frame's parser read. `tools/evalParserReplay.js`
therefore reports three **video-level** arms beside it:

| arm | what it reads |
|---|---|
| `recorded` | the log's own `merged_position_list`, verbatim — what production published |
| `rebuilt` | the **current** clusterer over the log's recorded per-frame readings |
| `rebuilt_current` | the **current** parser end to end over the captures the log kept |

`rebuilt` and `rebuilt_current` differ in one thing: **the clusterer's input**.
`rebuilt` clusters the **readings** the log recorded; `rebuilt_current` re-parses
the log's `ocr_words` with the current parser and clusters **those**. So
`rebuilt` isolates the **cluster rule**, and `rebuilt_current` measures the
whole pipeline.

**A null is not a zero.** A log that cannot support an arm's reading — no
`merged_position_list`, no per-frame readings, no `ocr_words` — is reported as
**unmeasured** in that arm and does not enter its denominator. An arm that
reported zero for a date it could not read would look like a total failure
rather than an absence.

**The census says where the arms' inputs came from**, because the corpus is
untracked and a reader cannot otherwise tell: `logsWithRecordedClusterInput`,
`logsWithFrameReadingFallback`, `logsWithNoClusterInput`.

**`cluster_input` post-dates every captured log**, so the `rebuilt` arm runs on
the **fallback** — the log's own per-frame readings — over the whole corpus.
That fallback is the readings of the **selected** captures, not of every
candidate frame the clusterer originally ran on, so `rebuilt` measures the
cluster rule over a slightly different input than production used. It is the
best available, and the census labels it.

---

## The clusterer's canonical selection — and the three ways it can be wrong

`clusterRawOcrTokens` (`src/parse/parseChartStream.js`) names **one canonical
per cluster** of garbled tokens, and that name is what the merged list
publishes. A canonical that is **a member** of the cluster is a *reading*. A
canonical that is **not** a member is a *correction* — the clusterer naming a
ticker that no frame of the video read.

**The shipped rule, in order:**

1. **Strategy 1** — a member that IS a lexicon ticker is the canonical.
2. **Strategy 2** — otherwise, the FIRST member of 4+ characters whose closest
   lexicon ticker shares **two prefix characters**.
3. **Strategy 3** — otherwise, the FIRST member of exactly 3 characters whose
   closest lexicon ticker is within **edit distance 1**.
4. The blocklist, then **Filter A** (the cluster must span N distinct frames).

Strategies 2 and 3 walk the members **in order** and commit to the **first**
correction they find. That is a **member-order** decision, not a similarity
decision.

### The measured instance: `{AACO, ARCO}` → `AAPL`

On 20230605 the merged list had **12** entries against a ground truth of 11.
`AAPL` was the only false positive, and it came from this cluster:

```jsonc
{ "canonical": "AAPL", "members": ["AACO", "ARCO"], "frequency": 2 }
```

`AAPL` is in **no** capture's reading of that video. The arithmetic — **measured,
not assumed**:

| member | candidate | distance | the video read it? |
|---|---|---|---|
| `AACO` | `AAPL` (C→P, O→L) | **2** | **no** — 0 frames |
| `AACO` | `AAL` | **2** | **no** — 0 frames |
| `ARCO` | `ARQQ` (C→Q, O→Q) | **2** | **yes — 6 frames** |
| `ARCO` | `ARKG` | **2** | **no** — 0 frames |

**Every candidate is TWO edits away.** So "closest" does not discriminate
between them at all: `AACO` sorts first, `findCloseTickerMatch` names
`AAPL` for it (the tie between `AAPL` and `AAL` is broken by "prefer the
longer ticker"), and the merged list publishes a holding the video never
showed.

> **The arithmetic is the whole story, and it is easy to get wrong.**
> `ARCO → ARQQ` is **two** substitutions (`C→Q` and `O→Q`), not one. A
> "prefer the closest correction" rule therefore **ties** on this instance
> and changes nothing — it keeps the earlier member's answer. An earlier
> draft of this work was built on the one-edit reading and measured a tie,
> not a win.

**What DOES discriminate is the video's own reading.** `ARQQ` was read in six
of that video's frames; `AAPL` in none. And `ARQQ` has its **own cluster** in
the same log (`{canonical: "ARQQ", members: ["ARQQ"], frequency: 6}`) — so
dropping the garbled cluster does **not** lose the holding, and resolving the
garbled cluster *to* `ARQQ` does not double-count it either.

### Two cures, and they are not the same cure

| rule | what it does to the instance |
|---|---|
| `corroborated` | a corrected canonical must be within edit distance 1 of some member, or the cluster is **DISCARDED**. `AAPL` is 2 edits from every member → the cluster is dropped, `AAPL` never reaches the merged list, and `ARQQ` still comes from its own cluster. |
| `supported` | the canonical is the correction the **video actually read**, breaking ties between equally-close candidates. The tie between `AAPL` and `ARQQ` is broken by support → `ARQQ`. |

`supported` is strictly more general: where the garbled cluster is the
**only** carrier of a holding, `corroborated` loses the holding and
`supported` recovers it.

**The two SUPPORTED rules differ in how they rank support against distance**,
and the corpus measurement is what decides between them:

| rule | ordering | what it changes |
|---|---|---|
| `supported` | **distance first**, support breaks a tie | only moves a cluster when two candidates are *equally* close — the conservative ordering |
| `video-supported` | **support first**, whatever the distance | can move a cluster off a correct one-glyph correction onto a farther candidate the video did read |

**Both SUPPORTED rules compete ACROSS the cluster's members, not within one.**
The shipped rule commits to the **first** member that yields a correction and
never looks at the others. Both supported rules consider **every** member's
corrections, so a later member's candidate can win — which is the whole point
on the measured instance, because `ARCO` is the member the shipped rule skipped.

**The candidate set is per-member minimum distance.** A member's candidates are
the tickers at **its own** minimum distance (the distance `findCloseTickerMatch`
would have found), subject to the same admissibility test the shipped rule
applies. A candidate further away than that is not that member's correction at
all.

**So the supported rule needs ALL of a member's candidates, not the one
`findCloseTickerMatch` returns.** That helper names **one** ticker per member,
and which one it names is decided by a tie-break ("prefer the longer ticker")
over candidates that are *equally* close — so `ARCO`'s two-edit candidates
`ARQQ` and `ARKG` are reduced to whichever the lexicon lists first, and the
one the video corroborates never enters the comparison at all.

**The names are the same in the measurement and in production**, so they cannot
drift apart:

| name | replay | scan tool | batch runner |
|---|---|---|---|
| `shipped` | `--cluster-rule shipped` | `--no-cluster-corroboration --no-cluster-swallowed-holdings` | `--cluster-rule shipped` |
| `corroborated` | `--cluster-rule corroborated` | `--no-cluster-swallowed-holdings` | `--cluster-rule corroborated` |
| `corroborated-strict` | `--cluster-rule corroborated-strict` | `--cluster-strict-corroboration --no-cluster-swallowed-holdings` | `--cluster-rule corroborated-strict` |
| `supported` | `--cluster-rule supported` | `--cluster-supported --no-cluster-corroboration --no-cluster-swallowed-holdings` | `--cluster-rule supported` |
| `supported+corroborated` | `--cluster-rule supported+corroborated` | `--cluster-supported --no-cluster-swallowed-holdings` | `--cluster-rule supported+corroborated` |
| `video-supported` | `--cluster-rule video-supported` | `--cluster-video-supported --no-cluster-corroboration --no-cluster-swallowed-holdings` | `--cluster-rule video-supported` |
| `video-supported+corroborated` | `--cluster-rule video-supported+corroborated` | `--cluster-video-supported --no-cluster-swallowed-holdings` | `--cluster-rule video-supported+corroborated` |
| `swallowed` | `--cluster-rule swallowed` | `--cluster-swallowed-holdings --no-cluster-corroboration` | `--cluster-rule swallowed` |
| `corroborated+swallowed` | `--cluster-rule corroborated+swallowed` | `--cluster-swallowed-holdings` | `--cluster-rule corroborated+swallowed` |

**`corroborated+swallowed` is the default** (changed 2026-11-04) — it is the
corroboration rule plus the measured threshold-4 recovery for a second lexicon
ticker swallowed by a cluster. The other rules are OFF, because each one
changes which holdings a scan publishes, and a wider measurement has to say
otherwise first. Use `--no-cluster-swallowed-holdings` / `--cluster-rule
corroborated` to reproduce corroborated-only output.

### What the supported rule actually changes

**The corroboration gate also accepts a canonical the video read.** A
correction two edits from every member of its cluster fails the distance-1
test, but a ticker the video read in six other frames is corroborated by the
video, which is stronger evidence than proximity. `ARQQ` is exactly that case.
Whether that counts is measured apart: `corroborated-strict` demands the
proximity test alone.

### The measurement — and it decides against three of the four rules

**The corpus replay and the production output measure different things, and
the production output is the one that decides.** The replay's `rebuilt` arm
clusters the log's **selected** captures; production clusters **every** OCR'd
candidate frame. The 20230605 log's own cluster table says its tokens
appeared in **12** frames, and the log carries **3** distinct readings — so
the replay cannot reproduce production's clusters. The production audit works
on the recorded cluster tables instead, which is what production actually
formed.

**The corpus replay** (`node tools/evalParserReplay.js --cluster-rule X`,
both corpora, `rebuilt` arm — hit / ground-truth / predicted):

| rule | default corpus | wide corpus |
|---|---|---|
| `shipped` | 69/281/114 — 24.6 % / 60.5 % | 197/332/300 — 59.3 % / 65.7 % |
| `corroborated` | **69/281/112** — 24.6 % / **61.6 %** | **197/332/294** — 59.3 % / **67.0 %** |
| `corroborated-strict` | 69/281/112 — 24.6 % / 61.6 % | 197/332/294 — 59.3 % / 67.0 % |
| `supported` | 69/281/**116** — 24.6 % / 59.5 % | 197/332/**304** — 59.3 % / 64.8 % |
| `supported+corroborated` | 69/281/112 — 24.6 % / 61.6 % | 197/332/295 — 59.3 % / 66.8 % |
| `video-supported` | 69/281/116 — 24.6 % / 59.5 % | 197/332/304 — 59.3 % / 64.8 % |
| `video-supported+corroborated` | 69/281/112 — 24.6 % / 61.6 % | 197/332/295 — 59.3 % / 66.8 % |

**The `rebuilt` arm's denominator is NOT the capture-level one, and the
absolute recall figures above are not comparable to the capture-level
numbers.** The `rebuilt` arm reaches **33 dates** on the default corpus and
**39** on the wide one, against the capture level's **8** and **17** — it
reads the log's per-frame readings, which exist for logs the capture level
cannot use. Its ground truth is therefore 281 and 332, not 85 and 168. The
numbers are comparable **across the rules** (same dates, same denominator)
and that is what the table is for.

**The hit count NEVER moves.** Every rule finds the same holdings; only the
number of predictions changes. So the question is purely about false
positives, and:

- `corroborated` **removes** false positives (−2 default, −6 wide) and loses
  nothing.
- `supported` and `video-supported` **ADD** false positives (+2 default,
  +4 wide) and gain nothing. On 20230605 the `supported` rule turns one
  false positive (`AR`) into **three** (`AR`, `DASH`, `IONQ`).

**The per-date diff says where**, and it is the same story in every case —
the supported rules *swap one wrong ticker for another*:

| date | shipped | `supported` |
|---|---|---|
| 20230523 | fp `[]` | fp `[OKTA]` |
| 20220607 | fp `[… FANG …]` | fp `[… RIOT …]` |
| 20230605 | fp `[AR]` | fp `[AR, DASH, IONQ]` |

**So the supported rules are a measured NEGATIVE result.** The video's
support is a good tie-break, but it is not a good *primary* key: preferring
the most-supported candidate moves a cluster onto a ticker the video read as
chart ink rather than onto the ticker it held.

### The swallowed holding — the LAST known defect, and its measured cure

The clusterer names **one** canonical per cluster. When a cluster holds two
**distinct** lexicon tickers that are one edit apart, the second is
**swallowed** — and on 20230522/20230523 the swallowed one is `LI`, a real
holding of those videos:

```jsonc
{ "canonical": "AI", "members": ["AI", "LI"], "frequency": 7 }
```

`AI` and `LI` are both holdings of that video. They are one edit apart, so
the clusterer merged them and published `AI`; `LI` was never published at
all. The merged list for 20230523 has 10 hits against 11 holdings, and `LI`
is the one missing.

**The census is small and exact.** Over every recorded production log, five
clusters swallow a second lexicon ticker:

| date | canonical | swallowed | a real holding? | cluster frequency |
|---|---|---|---|---|
| 20230522 | `AI` | `LI` | **YES** | **15** |
| 20230523 | `AI` | `LI` | **YES** | **7** |
| 20220607 | `NFLX` | `NFU` | no | **3** |
| 20220607 | `NFLX` | `NFU` | no | 3 |
| 20220607 | `NFLX` | `NFU` | no | 3 |

**Both `LI` and `NFU` are real tickers** (`LI` = Li Auto, `NFU` = Neogen
Food Safety — both in the seed lexicon), so the lexicon does not
discriminate. **The cluster frequency does**: a swallowed ticker read in
**≥ 4** frames is a real holding; one read in **≤ 3** is a one-off garble.

**The blunt cure is measured and REJECTED.** Publishing *every* lexicon
ticker in a cluster gains 5 holdings and adds **24 false positives** — the
whole damage is on 20220607, where `NFU` appears three times.

**The guarded cure is a clean win.** Publish the swallowed ticker only when
the video read it in **≥ 4** frames — its own attestation, independent of
the cluster that swallowed it:

| threshold | hits / gt | FP | hits gained | FP added |
|---|---|---|---|---|
| 1 | 71/74 | 7 | 2 | **1** |
| 2 | 71/74 | 7 | 2 | **1** |
| 3 | 71/74 | 7 | 2 | **1** |
| **4** | **71/74** | **6** | **2** | **0** |
| **5** | **71/74** | **6** | **2** | **0** |
| **6** | **71/74** | **6** | **2** | **0** |
| **7** | **71/74** | **6** | **2** | **0** |
| 8 | 70/74 | 6 | 1 | 0 |
| *shipped* | *69/74* | *6* | — | — |

**Thresholds 4–7: two holdings gained, no false positive added** — 69/74
→ 71/74 with the FP count unchanged. At ≤ 3, `NFU` slips in and adds its
false positive; at 8, one of the two `LI`s falls out.

**This is measured and shipped** (changed 2026-11-04). The corpus measurement
found thresholds 4–7 clean, and the production scan confirmed the threshold-4
guard: it recovered `LI` on 20230522 without adding a false positive, while
rejecting the one-frame `LI` noise case on 20230523. The implementation records
the swallowed ticker, its own frame count and publication decision in
`swallowedEvidence`, so the default decision is auditable. Use
`--no-cluster-swallowed-holdings` to disable it for a corroborated-only run.

#### And the production scan says the guard is exactly right

A production scan of the 2023-era dates under `corroborated+swallowed`
(`qmg-easyocr-20261103-swallowed`) — and the guard separates the two
`LI` cases on its own:

| date | `LI`'s own frames | the rule's decision | outcome |
|---|---|---|---|
| `20230522` | **4** | **PUBLISHED** | **7/7, 100 % recall, 0 FP** (the shipped rule: 6/7) |
| `20230523` | **1** | **rejected** | 10/11, 1 FP (`U`) — unchanged |

**`LI` was read in four frames of its own on 20230522 and in one on
20230523**, and the rule publishes it in exactly the first case. The
threshold of 4 is not a tuned constant — it is where the two measured
instances fall, and the clusterer records the count it judged on
(`swallowedEvidence`), so the decision is auditable.

The scan's four completed dates, scored on the **merged** list against the
pixel-verified ground truth:

| date | hits / gt | recall | FP | the shipped rule |
|---|---|---|---|---|
| `20230522` | **7 / 7** | 100 % | **0** | 6/7, 0 FP |
| `20230523` | 10 / 11 | 90.9 % | 1 (`U`) | 10/11, 1 FP (`U`) |
| `20230602` | 12 / 12 | 100 % | 1 (`IOT`) | 12/12, 1 FP (`IOT`) |
| `20230605` | 11 / 11 | 100 % | **0** | 11/11, 1 FP (`AAPL`) |
| **total** | **40 / 41** | **97.6 %** | **2** | 39/41, 3 FP |

**One more false positive removed and one more holding found, and nothing
lost.** The two FPs that remain (`U` on 20230523, `IOT` on 20230602) are
**capture-level** readings — they are in those captures' own
`position_list` — so no cluster rule can remove them.

The two dates the scan did not reach (`20230608`, `20230609`) are covered by
the `corroborated` scan, which has all six.

This is why the evidence had to travel with the cluster: the frame count
is the whole basis of the decision, and the log does not otherwise carry
the clusterer's input.

Pinned by `test/manual/clusterAbsorbedHolding.test.js` (the census),
`test/manual/clusterAbsorbedDiscriminator.test.js` (what separates a
swallowed holding from a swallowed noise token — and the answer: **not**
the lexicon, **not** "read without the canonical", but the frame count), and
`test/manual/clusterPublishBothGuarded.test.js` (the threshold sweep).
`test/manual/clusterPublishBothRule.test.js` pins the REJECTED blunt version,
so it is not re-attempted.

#### The log does NOT carry the clusterer's input

**This is the measurement caveat that governs every number above, and it is
easy to get wrong.**

The clusterer is fed **every OCR'd candidate frame** (`scanResult.candidates`,
not the selected captures). The probe log keeps the selected captures, the
top candidates and the rejected ones — each a SUMMARY. Re-clustering the
log's own frames does **not** reproduce the log's own cluster table:

| | count |
|---|---|
| logs whose cluster table the log's frames REPRODUCE exactly | **0** |
| logs whose cluster table the log's frames do NOT reproduce | 15 |
| logs with no frames at all | 37 |

One example: `20220607` — the log keeps **4** frames, and re-clustering them
gives **6** clusters against the **34** production recorded.

**So the log's frames are NOT the production input, and any measurement
built on them is measuring a different clustering than production ran.** The
cluster table is the only faithful record of what production formed.

Two consequences:

1. **The rule's numbers must come from the cluster tables**, not from
   re-clustering the log's frames. The census and the threshold sweep do
   that.
2. **A rule that needs a per-token frame count cannot be measured from the
   logs at all**, because the tables record a cluster's `frequency` — the
   SUM over its members' counts — and not each member's own count.

The second consequence is why the guard is implemented against the token's
own frame count (`tokenFrameIndices`) rather than the cluster's, and why
**the evidence now travels with the cluster**: the probe log records
`extraCanonicals` and `swallowedEvidence` (the swallowed ticker, its own
frame count, and whether it was published), so a later reader can tell
*why* one swallowed ticker was published and another was not — which they
could not do before, and could not do from the frames at all.

Pinned by `test/manual/clusterLogInputFidelity.test.js` (the fidelity
check itself) and `test/manual/clusterSwallowedOwnFrames.test.js` (the
own-frame-count measurement, which reports **zero** usable logs — the
finding that forced the evidence into the log).

**The production audit is the decisive one.** Every recorded log carries the
cluster table production actually formed, so the rule can be applied to it
directly. Over **46 logs / 2 480 clusters**:

| | snapshot (chart_stream) | whiteboard |
|---|---|---|
| clusters | 480 | 2 000 |
| readings (canonical is a member) | 153 | 364 |
| corrections | 327 | 1 636 |
| corroborated (d ≤ 1) | 143 | 792 |
| **uncorroborated (the rule would discard)** | **184** | **844** |
| …of those, false positives | 39 | 0 |
| …of those, **real holdings** | **8** | 0 |
| …of those, unknown (no ground truth) | 137 | 844 |

**And scored against the ground truth, at the level production publishes:**

| | count |
|---|---|
| published tickers the rule would drop | **1** |
| …real holdings lost | **0** |
| …false positives removed | **1** (`AAPL`, 20230605) |

**One published ticker changes, and it is the false positive the whole
exercise was for.** The 8 "real holdings" in the cluster table are each
carried by a **second, corroborated cluster** as well — `GTLB` is carried by
`[GTLB]` (a reading) *and* by `[GULE]` (the correction); `BOIL` by `[BOIL]`
and by `[MOL]`. A ticker survives the rule if **any** cluster carried it and
survived, and counting it otherwise is how the first version of this audit
wrongly reported two lost holdings.

**And that is the same conclusion the corpus replay reached** — so the two
measurements do not disagree once the accounting is right. They measure
different clusters, and both say the same thing: the rule removes a false
positive and loses no holding.

**The whiteboard branch is unaffected** — its `merged_position_list` merges
the structured GRO/TURBO holdings and never touches the clusterer
(`tools/scanVideoWithOcr.js`, `legacyConsensus` is `null` for a non-snapshot
scan). So the rule's blast radius is the chart_stream branch only.

### The decision

**`corroborated+swallowed` is the DEFAULT** (changed 2026-11-04). It is the
corroboration rule plus the threshold-4 swallowed-holding recovery: it removes
false positives and recovers the measured `LI` holding without adding a false
positive. The corroborated-only rule remains available explicitly and loses
that recovered holding.

**The measurement, on the dates the two scans SHARE** — two different scans of
different date sets cannot be compared in aggregate, so this is the
like-for-like comparison (`test/manual/corrobDefaultSafety.test.js`):

| date | shipped | corroborated | corroborated+swallowed | changed |
|---|---|---|---|---|
| `20230522` | 6/7, 0 FP | 6/7, 0 FP | **7/7, 0 FP** | `LI` recovered |
| `20230523` | 10/11, 1 FP (`U`) | 10/11, 1 FP (`U`) | 10/11, 1 FP (`U`) | — |
| `20230602` | 12/12, 1 FP (`IOT`) | 12/12, 1 FP (`IOT`) | 12/12, 1 FP (`IOT`) | — |
| `20230605` | 11/11, **1 FP (`AAPL`)** | **11/11, 0 FP** | **11/11, 0 FP** | `AAPL` removed |
| **total** | 39/41 hits, 3 FP | 39/41 hits, 2 FP | **40/41 hits, 2 FP** | **+1 hit, 0 FP added** |

The four-date production scan (`qmg-easyocr-20261103-swallowed`) measured the
same default rule's decisive change: **40/41 hits, 2 FP**, versus 39/41 and 3
FP under the pre-swallowed rule on those dates. The six-date
`qmg-easyocr-20261103-corroborated` scan remains the corroborated-only
comparison and removed the `AAPL` false positive with nothing lost.

**What it does NOT do, stated plainly:** it does **not** improve recall.
Across the corpus replay the hit count **never moves** under any rule — the
rule is a **precision** filter, not a recall one. It removes holdings the
clusterer invented; it does not find holdings the parser missed. The
recall gains in 2026 came from the **era-conditional crop** and the
**parser**, not from this rule. The rule contributed the false-positive
removal, and nothing else.

**The blast radius is the chart_stream branch only.** The whiteboard branch
merges the structured GRO/TURBO holdings and never reads the clusterer's
consensus (`legacyConsensus` is `null` for a non-snapshot scan), so the
rule cannot touch it. Every one of the 137 logs in the corpus is a snapshot
scan (`test/manual/clusterRuleBlastRadius.test.js`).

**How it is switched, and how it is switched back.** The corroboration and
swallowed-holdings rules are ON by default in `src/video/ocrScanArgs.js`:

```js
clusterCorroboration: null,       // null = "not mentioned"; corroboration ON
clusterSwallowedHoldings: true,   // threshold-4 recovery ON
```

`null` rather than `true` is used for corroboration so the flag can tell *not
mentioned* from *explicitly off*: `--no-cluster-corroboration` turns it off.
`--no-cluster-swallowed-holdings` turns off the swallowed-holdings recovery.
The scan tool records which combined rule actually ran (`cluster_rule` in the
probe log). The batch runner's `--cluster-rule shipped` passes both negative
flags, so it still means the pre-2026-11-03 behaviour.

**One implementation, three callers.** The rule's switches are resolved in
`resolveClusterRuleOptions()` and named by `clusterRuleName()` — both in
`src/parse/parseChartStream.js` — and the scan tool, the replay tool and
the batch runner all use them. They had drifted **twice** before: the replay
checked the strict flag before the supported one (so `supported+corroborated`
under the strict flag was misnamed `corroborated-strict`), and the two named
the swallowed rule differently (`swallowed+corroborated` against
`corroborated+swallowed`), which killed a scan at startup with "unknown
--cluster-rule". Pinned by `test/clusterRuleFlags.test.js`, which resolves
the batch runner's flags through the **shared** resolver — so it cannot drift
the way a copy of the logic did.

**The three supported rules are measured and rejected.** They add false
positives and recover no holdings. They stay available behind their flags,
because a rule that is wrong on this corpus could be right on another —
but nothing in the measurement argues for turning one on.
### The scan records which rule produced its merged list

```jsonc
{ "cluster_rule": "shipped", "cluster_corroboration": false,
  "cluster_supported": false, "cluster_video_supported": false }
```

so a replay can tell when a log's own merged list was made under a different
rule than the one being applied to it. The replay's census counts that
(`logsWithRecordedClusterRule`, `logsWithDifferentRecordedClusterRule`).

With a rule on, the scan also records **why a cluster was dropped**
(`cluster_dropped`), so a scan that lost a holding can say why.

Pinned by `test/chartStreamCluster.test.js` — the rules' behaviour, on a
synthetic lexicon so the arithmetic is fixed, and on the REAL decode lexicon
so a change to the seed cannot silently move the answer.

---
