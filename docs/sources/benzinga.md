# Benzinga (a news channel, transcripts)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> Includes the usage notes of the former `README.md` (as of 2026-11-12).
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/benzinga-source-plan.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 8699-8961 (6858bf3) -->
## The Benzinga source — a NEWS channel, and mostly not trade calls (2026-11-12)

> **The 2026-11-13 update below supersedes two claims in this section.** The
> pilot's 35 transcripts and the 12,786-row catalog are a **surviving
> sample**: the transcript campaign has since taken the corpus to **845
> transcripts**, and the scale exposed two defect classes the pilot could
> not see — **the people the hosts address** and **the fragments of
> longer words**. See § *The corpus is 24× bigger, and the false
> positives were in the people*.

`https://www.youtube.com/@Benzinga` — the project's **seventh** source and
the third transcript source. English, like T3Live; a YouTube channel, like
T3Live and Sevcik. It reuses that pipeline end to end.

**THE CHANNEL IS A NEWS CHANNEL, AND THAT IS THE WHOLE PROBLEM.** Measured
on the full listing (12,786 catalogued videos, 2026-11-12):

| show | count | handled as |
|---|---|---|
| PreMarket Playbook / PreMarket Prep | ~2,400 | extract (the reason the source was added) |
| The Drift (Adam Mesh & Tom Sosnoff) | 21 | extract (options) |
| long-form commentary | ~3,600 | extract, scored at one month |
| setup clips | ~2,100 | extract |
| futures / market-update clips | ~770 | **readings only** — no ticker signals |
| earnings-call rebroadcasts | ~460 | quarantined (an event calendar, not calls) |
| Fed press conferences | ~68 | quarantined |
| CEO interviews, education, product pieces, Shorts | ~4,000 | quarantined |

So the content filter is an **ALLOW-LIST** (`src/benzinga/contentFilter.js`).
T3Live's deny-list would let the earnings calls through, and an earnings
call is management saying what THEIR business will do.

**THE THREE RULES THIS SOURCE NEEDS, and all three were measured.**

1. **ATTRIBUTION.** "Wedbush's Dan Ives remains very bullish on Tesla" is not
   Benzinga's call. The shared extractor published it as a bullish TSLA at
   confidence 0.83 (2026-11-11). Such a claim is now tagged `reported`
   (`src/benzinga/attribution.js`), kept with its evidence, and left out of
   the scoring — the same treatment a retrospective claim gets.
2. **OPTIONS DIRECTION.** "I'm going to sell some puts" is a **bullish**
   position. The shared extractor reads the verb, so it published a bearish
   CRWV. The Drift is an options show, so this is its normal vocabulary
   (`src/benzinga/options.js`).
3. **SECTIONS.** A recap is history, a preview is a prediction, and a
   sponsor's segment is neither (`src/benzinga/sections.js`).

**THE CEILING IS THE SPOKEN TICKERS, and no vocabulary work will raise it.**
Measured over the pilot corpus: a Drift episode has ~4,000 segments and only
**2.5 %** of them name a ticker. The host says "I'm buying here" and the
ticker is on the screen, not in the words. The 2014–2020 PreMarket Prep era
is worse: those hosts name companies in words ("Neri", "Apple"), so the
tickers come from the confirmed-names table and the older episodes read very
sparsely. `npm run benzinga:survey` prints the measurement per show.

**THE PILOT (35 videos, 2014 → 2026, dated and transcribed).**

| | |
|---|---|
| transcripts from YouTube captions | **34 of 35** (one caption-less) |
| signals | 81 from 29 videos, 32 tickers |
| market and sector readings | 135 from 36 videos |
| scored claims | 42 — 1w hit 50.0 %, same-call-on-SPY 58.3 %, excess −0.27 % [−2.51 %, +1.98 %] |

**THE READINGS HAVE THEIR OWN TABLE.** `trade_signals` is a ticker table, so
"the Nasdaq is going to gap up" and "semis are the leadership" have no
home in it. `market_readings` holds them, one row per (video, subject,
stance), each with the sentence it was read from. A reading's stance is the
direction word **near** the subject, because a caption is a rolling fragment
and a direction word anywhere in it does not belong to a subject anywhere in
it (`STANCE_WINDOW_CHARS`).

### The corpus is 24× bigger, and the false positives were in the people

**THE PILOT'S 35 TRANSCRIPTS WERE A SURVIVING SAMPLE.** The transcript
campaign of 2026-11-13 took the Benzinga corpus to **845 transcripts**
(1,080 videos fetched, 99 % of them with captions), and the scale exposed
two defect classes the pilot could not see at all.

**THE PEOPLE THE HOSTS ADDRESS.** Benzinga's show brings its analysts on
by name, and **the names arrive as INITIALS** — and the symbol path
publishes on capitals alone, so every two-letter ticker in the lexicon is
a candidate for them:

| token | what the corpus says | signals |
|---|---|---|
| `AB` | "bring AB in here", "AB you're looking sharp" | 64 |
| `CC` | "we've had CC legator on this show a lot of times" | 16 |
| `SE` | "sure we're gonna I fine SE on here later too" | 7 |
| `BL` | "of my bearish BL process for the market as a whole" | 4 |
| `AG` | "resistance right now for our AG" | 3 |
| `BR` | "we're gonna BR Kenny on here too" — which is "**bring** Kenny" | 3 |
| `RC` | "RC the AL Royal Caribbean" — the ticker is RCL | 2 |
| `TP` | "TP and I sat down sometime in 2003 and decided that we would write a book" | 1 |

**100 published holdings that are PEOPLE.** `CC` and `AG` are also real
tickers, which is exactly why the list belongs to the **source** and not
to the lexicon: `BENZINGA_PEOPLE_AND_FRAGMENTS` in
`src/benzinga/symbols.js`.

**THE FRAGMENTS OF LONGER WORDS.** An auto-caption cuts a word, and the
cut lands on a ticker:

| token | what the corpus says | signals |
|---|---|---|
| `PS` | "the S PS in to the upside" — that is "**the S&P**" | 38 |
| `SM` | "it SM it for you, it Smooths it for you too" | 2 |
| `MF` | "morphic ticker MF which is skyrocketing" | 2 |
| `GD` | "if GD real simple, if GDP growth is 3 %" | 1 |
| `ET` | "good liquid ET uh uh ETF for AI" — "ETF", split | 1 |
| `OR` | "you go into the iwm OR into value stocks" — the word "or" | 1 |
| `VC` | "sometimes they were the VC money" — "venture capital" | 1 |

**47 more.** `DT`, `GL` and `CV` were left alone: one signal each, and
their evidence is too thin to call — "GL" reads as a real ticker the host
bought, and "DT" may be Dynatrace.

**THE LESSON IS ABOUT SCALE, NOT ABOUT THE RULE.** Every one of these
was invisible in the pilot, because the pilot's 35 transcripts did not
contain enough of the show to see a name addressed thirty times. **A
stoplist built from a small sample is a list of the false positives that
sample happened to contain.** The list is per-source and measured, and it
grows with the corpus.

**THE BROKER'S OWN TICKER WAS ALREADY HANDLED — BUT TWO THINGS WERE NOT.**

"Citigroup upgrading Pinterest to buy" publishes `C` — the broker's
ticker, not the subject's — and the attribution rule tags it `reported`,
so it is excluded from the scoring (`src/benzinga/attribution.js`).
That part was right.

**1. "JP MORGAN" IS JPMORGAN, NOT MORGAN STANLEY.** The name finder
cannot form the pair, because its token pattern starts with a capital
followed by a lower-case letter and **"JP" is all capitals** — so
"Morgan" alone reaches the confirmed row `morgan -> MS`. Measured:
**42 of the 106 MS signals name "JP Morgan"**, and 20 of them were
published as calls on Morgan Stanley. The fix remaps by the **name in
the window**, not by the token, so it is right even when the ticker was
mis-resolved.

**2. THE BROKER ACTION VERBS CAME IN EVERY TENSE BUT ONE.** The cue
matched "raised", "cut", "downgraded" — and the corpus writes the
present: "**raises** price Target", "**maintains** equal weight on
FedEx". Measured: 26 `forward` MS signals became 3.

**THE BROKER'S NAME IS SPELLED THE WAY THE ASR HEARD IT.** "Morgan
St Ley", "Morgan Stan", "a wild Fargo" — so the broker check is a list
of renderings per broker, not one spelling (`BROKER_SPELLINGS`).

Pinned by `test/benzingaSignalRules.test.js` — the broker check, the
verb tenses, and the fact that the host's own call is still the host's
own call.

### AND THE CORPUS, SCORED AT LAST (2026-11-13)

The pilot's numbers were 42 claims and 94 readings, because the pilot
had 35 transcripts. The transcript campaign finished at **1,056 of 1,080
videos transcribed** (2 with no captions, 0 failures, and it stopped on a
rate limit, which is the rule), and the corpus is now **1,104
transcripts**:

| | claims | 1w hit | same call on SPY | excess |
|---|---|---|---|---|
| the signals | **1,426** | 51.9 % | 55.3 % | **+0.12 %** [−0.52 %, +0.76 %] |
| the readings | **2,779** | 50.6 % | 52.9 % | **−0.04 %** [−0.12 %, +0.05 %] |

**Neither is distinguishable from zero.** The source does not beat the
index, and the readings — the "market recap / sector analysis" the
channel exists for — are the *flatter* of the two. That is the honest
result, and it is the same result Sevcik and T3Live give.

**AND THAT IS AFTER THE FALSE POSITIVES WERE REMOVED.** The numbers
above are on the corpus with the 147 people-and-fragments removed and
the broker's tickers tagged, so they are the score of what the source
*actually* says — not of the noise it said around it.

**THE READINGS' PRECISION BAR, MEASURED.** A hand-labelled sample of 40
published readings (30 correct, 10 wrong) gives **75 %**, and the four
candidate stance rules measure out as:

| rule | sample precision | corpus readings |
|---|---|---|
| the shipped rule | 75.0 % | 4,371 |
| **`same-clause`** ← the default | **81.8 %** | **4,229** (−3 %) |
| `after-only` | 90.9 % | 2,985 (−32 %) |
| `same-clause+after` | 95.2 % | 2,908 (−33 %) |

**THE DEFAULT IS `same-clause`** (the user's decision, 2026-11-14): the
rule that publishes 81.8 % clean readings for a 3 % loss. The
aggressive rules stay available and measured, and `shipped` stays
available for comparison. `--stance-rule` selects one.

**Why not "after the subject":** the subject is often the **object** of
the verb ("rates crashed *the market*", "*Treasury* rising"), so its
predicate comes before it. What separates a claim from a stray direction
word is the clause, not the order.

Pinned by `test/benzingaSignalRules.test.js` — the people, the
fragments, and the fact that the list does not take a real holding with
it.

**FOUR DEFECTS FIXED ALONG THE WAY, and each one was a live defect.**
- **The OCR downloaders were not channel-scoped.** The worker's queue took
  30 of 30 T3Live rows, and the 720p batcher took 16 of 30 T3Live/Sevcik
  rows. Both now filter on `OCR_CHANNELS` (`src/video/videoStatus.js`,
  mirrored in `tools/whiteboard_worker.py`).
- **An unregistered channel got SEVCIK's settings** — the Czech caption
  order and the Czech Deepgram model. The wrong model on English audio does
  not produce a worse transcript; it produces no transcript. An unknown
  channel is now an error.
- **`catalog` labelled an unrecognised YouTube URL `revere`.** A playlist
  URL carries no handle, so a Benzinga playlist would have been catalogued
  as Revere — and then downloaded by the OCR pipeline.
- **The extractors were copies, and the copies drifted.** The Sevcik copy
  replaced a video's rows only when the new run found signals, so a video
  whose calls went to zero kept its OLD rows from an OLD parser version:
  **8 rows from parser versions 3 and 4 survived on 4 videos**, and they
  were still aggregated and scored. There is now ONE runner
  (`src/transcript/extractRunner.js`) and it always replaces — including
  with zero rows.

**ONE BUG OF MY OWN, recorded because it is a trap.** The channel's default
subtitle languages are a STRING ("en", "cs-orig,en"). Assigning it to the
list without splitting made the caption loop walk its CHARACTERS — 'e' and
'n' — so every video came back "no captions", and ten videos were written to
the caption-less blacklist, which is permanent. The blacklist was deleted
and the videos refetched. Pinned by `test/fetchChannelDefaults.test.js`.

**THE RAW CAPTION VTT IS AN INTERMEDIATE, AND ONLY BENZINGA'S ARE
UNTRACKED.** yt-dlp writes the VTT, the tool reads it once, the normaliser
turns it into the JSON, and nothing downstream ever opens it. The JSON is
the artifact.

The VTTs are tracked for Sevcik and T3Live, and that is deliberate: they are
YouTube's OWN caption tracks, so the source text is recoverable from the
repository alone (§ *The transcripts are versioned*). Benzinga's corpus is
large enough that tracking its VTTs would add ~360 MB of dead weight, so
**its VTTs carry the channel in the name** —
`data/video_pipeline/transcripts/<id>.captions.benzinga.en.vtt` — and the
`.gitignore` rule names that one channel:

```
data/video_pipeline/transcripts/*.captions.benzinga.*.vtt
```

A rule that matched EVERY VTT would have changed the other two channels'
policy too, and the channel has to be in the NAME for the rule to be narrow.
The JSON's name is unchanged (`<id>.json`) — every tool looks it up that
way. Pinned by `test/fetchChannelDefaults.test.js`.

**A RE-FETCH IS NOT THE SAME FILE.** Measured 2026-11-12, the same T3Live
video fetched twice: the caption track changed from 404 to 458 segments and
the text changed with it ("I am Sammy Abasad" became "I am Sami Abu Sa'd").
YouTube regenerates its auto-captions, so the VTT a re-fetch produces is
**not** the VTT the tracked JSON was built from.

So the tracked JSON is the authoritative record of what the pipeline read —
not a convenience copy of something reproducible. That is why the VTTs are
tracked for Sevcik and T3Live (§ *The transcripts are versioned*: the
source text is recoverable from the repository alone), and why Benzinga's
are not: a second copy of a caption track that no longer exists in that
form, and that could differ from the JSON's source later, is dead weight
rather than provenance.

## From the former README.md (usage notes, as of 2026-11-12)

<!-- moved verbatim from README.md lines 608-709 (6858bf3) -->
## Benzinga (transcript source, English, a NEWS channel)

`https://www.youtube.com/@Benzinga` — the seventh source and the third
transcript source. It reuses the Sevcik/T3Live pipeline (catalog → captions →
signal extractor → aggregate → outcome scoring → dashboard); what differs is in
`src/benzinga/`.

**It is mostly NOT a trade-call channel, and the pipeline is built around
that.** Measured on the full listing (2026-11-12, 12,786 catalogued videos):

| show | count | what it is |
|---|---|---|
| PreMarket Playbook / PreMarket Prep | ~2,400 | the daily live show — the source's reason to exist |
| The Drift (Adam Mesh & Tom Sosnoff) | 21 | weekly, options |
| earnings-call rebroadcasts | ~460 | management speech — quarantined |
| Fed press conferences | ~68 | Fed speech — quarantined |
| long-form commentary | ~3,600 | Benzinga's own market pieces |
| futures/market-update clips | ~770 | news-anchor recaps — read for the market only |
| setup clips ("VIVS Stock in Play…") | ~2,100 | one ticker, a level |
| CEO interviews, education, product pieces, Shorts | ~4,000 | quarantined |

So the content filter is an **allow-list** (`src/benzinga/contentFilter.js`),
not T3Live's deny-list: a show that is not on the list is not transcribed and
not read.

### The three rules this source needs

1. **Attribution.** A news channel reports other people's opinions.
   "Wedbush's Dan Ives remains very bullish on Tesla" is not Benzinga's call,
   and the shared extractor published it as a bullish TSLA at confidence 0.83
   (measured). Such a claim is tagged `reported`, kept with its evidence, and
   left out of the scoring.
2. **Options direction.** "I'm going to sell some puts" is a **bullish**
   position — the seller is paid to buy the stock at the strike. The shared
   extractor reads the verb and calls it bearish. The Drift is an options
   show, so this is its normal vocabulary.
3. **Sections.** A recap of yesterday is history, a preview is a prediction,
   and a sponsor's segment is neither. The section is read off the transcript
   around the claim.

### The spoken-name gate was refusing EVERY name (2026-12-13)

The channel says company **names** ("Nvidia", "Goldman Sachs", "the S&P
500"), not ticker symbols, so the name path is what turns its speech into
holdings. The gate in front of it (`src/benzinga/confirmedNames.js`)
refused **every** name, because it tested a field the name finder never
sets:

```js
// Unconfirmed SEC resolutions stay out of the publish path.
if (name.ticker && !name.confirmed) continue;
```

`name.confirmed` does not exist, so the gate dropped 100 % of the names
instead of only the unconfirmed ones. Measured, before the fix:

```
names found  : [{"ticker":"SPY","spoken":"S&P 500"},{"ticker":"NVDA","spoken":"Nvidia"}]
after filter : []
```

**Why it mattered, and why it was urgent.** The shipped rows are
`benzinga-signals-2` (3,559 rows, 361 tickers) and the current tool is
`benzinga-signals-5`, so the next full run **purges the `-2` rows and
rewrites them with the filter active** -- most of those 361 tickers would
have disappeared.

**The fix is smaller than the gate.** The shared resolver
(`src/sevcik/companyNames.js`) already refuses the two cases that matter: a
name that resolves only through the *generated* SEC table comes back as a
**candidate** with no ticker, and a name that ties comes back with an
`ambiguous` list and no ticker. A wrong holding is worse than a missing
one, and both are already refused. So the gate now refuses a name with no
ticker, and nothing else -- the conversational filler list
(`REJECT_SPOKEN`) and the optional `config/benzinga_confirmed_names.csv`
override stay exactly as they were.

Pinned by `test/benzingaConfirmedNames.test.js` -- the regression test is
"a confirmed spoken name reaches the publish path".

### Market and sector readings

`trade_signals` is a ticker table, so "the Nasdaq is going to gap up" and
"semis are the leadership" have no home in it. They go into
`market_readings` (`src/benzinga/marketReadings.js`), one row per (video,
subject, stance), each carrying the sentence it was read from. The subjects
are the market, the eleven GICS sectors and the macro events, each with the
ETF it is scored against (SPY, QQQ, SMH, XLK, …).

### The pilot (2026-11-12)

35 videos across the shows and the eras (2014 → 2026), dated and transcribed:

| | |
|---|---|
| transcripts fetched from YouTube captions | **34 of 35** (one caption-less) |
| captions that carried a ticker | 2–5 % of segments |
| signals | 81 from 29 videos, 32 tickers |
| market and sector readings | 135 from 36 videos |
| scored claims | 42 (1 week: 50.0 % hit, 58.3 % for the same call on SPY, excess −0.27 % [−2.51 %, +1.98 %]) |

**The ceiling is the spoken tickers.** A Drift episode has ~4,000 segments
and only ~2.5 % of them name a ticker: the host says "I'm buying here" and
the ticker is on the screen, not in the words. A spoken-ticker extractor
cannot recover that, and no amount of vocabulary work will. `npm run
benzinga:survey` prints the measurement.

The 2014–2020 PreMarket Prep era is worse still: those hosts name companies
in words ("Neri", "Apple"), so the tickers come from the confirmed-names
table and the older episodes read very sparsely.

### Running it

```bash
npm run benzinga:catalog:streams    # the daily show and The Drift
npm run benzinga:catalog:videos      # the prerecorded tab
npm run benzinga:transcripts:chunks  # captions, 40 per chunk, stops on a 429
npm run benzinga:transcripts:deepgram # only for the caption-less ones
npm run benzinga:signals             # parser benzinga-signals-5
npm run benzinga:readings            # parser benzinga-readings-1
npm run benzinga:aggregate           # CSVs, JSON and the dashboard
npm run benzinga:outcomes            # scored against SPY
npm run benzinga:survey              # how much of each show is spoken tickers
```

**Do not catalog it per video.** The channel has 12,786 rows and a per-video
catalog is one request each; the flat listings are free.

**The OCR downloaders must never see these rows.** They are catalogued in the
same `videos` table as Revere and Qullamaggie, so both downloaders filter on
the channel (`src/video/videoStatus.js`, `OCR_CHANNELS`) — measured before the
fix: 30 of the worker's first 30 picks were T3Live rows.

**Only the JSON is tracked for this source.** The raw caption VTT is an
intermediate — yt-dlp writes it, the fetch tool reads it once, and the
normalised JSON is the artifact. Benzinga's VTTs carry the channel in the
name (`<id>.captions.benzinga.en.vtt`) so the `.gitignore` rule can name one
channel; at ~144 KB each the corpus would add ~360 MB. Sevcik's and T3Live's
VTTs stay tracked, as before.

---
