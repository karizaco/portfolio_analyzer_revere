# Sevcik (Czech prediction streams)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> Includes the usage notes of the former `README.md` (as of 2026-11-12).
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/infra/signal-extraction.md`, `docs/infra/confirmed-names.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 2250-2285 (6858bf3) -->
## The Sevcik source — a TRANSCRIPT source, not an OCR source (2026-11-04)

> **The 2026-11-05 update below supersedes two claims in this section.** The
> channel is read as **Czech**, not as a machine-translated English track, and
> the vocabulary is Czech rather than English. Read the section that follows
> this one first.

## The Sevcik source — a TRANSCRIPT source, not an OCR source (2026-11-04)

> **The 2026-11-14 bug, and the rule it is a case of.** The
> confirmed-symbol set was built from the confirmed-**name** table, so
> every name row's ticker became a confirmed symbol. The Benzinga
> batch added 64 name rows and the Czech corpus exploded from **1,508
> to 9,386 signals**. See § *The confirmed-symbol gate was the name
> table*.

`https://www.youtube.com/@davidsevcik-sved4697/streams` — daily ~1 h streams of
spoken trade commentary. This is the project's **fourth** data source and the
**first** one that is not an OCR source: there is no whiteboard and no chart
overlay, only a person talking about tickers and prices.

**It reuses the catalog, `state.sqlite` and the `videos` table, and it touches
none of the OCR code.** The pipeline is four stages, and each is a separate
tool so a stage can be re-run without re-doing the ones before it:

```text
catalog (existing)  →  transcripts  →  signals  →  aggregation
                       (fetch)        (extract)     (CSV + JSON + HTML)
```

| stage | tool | writes |
|---|---|---|
| transcripts | `tools/fetchSevcikTranscripts.js` | `data/video_pipeline/transcripts/<video_id>.json`, `video_transcripts`, `transcript_segments` |
| signals | `tools/extractSevcikSignals.js` | `trade_signals` |
| aggregation | `tools/aggregateSevcikSignals.js` | `data/sevcik_signals.csv`, `data/sevcik_daily_summary.csv`, `data/sevcik_ticker_summary.csv`, `data/sevcik_signals.json`, `data/sevcik_report.html` |

<!-- moved verbatim from CLAUDE.md lines 2349-2389 (6858bf3) -->
### The corpus, as of 2026-11-06 — the channel is FULLY READ

Every catalogued stream has a transcript, and every transcript has been through
the extractor. Measured, not estimated:

| stage | count |
|---|---|
| catalogued `davidsevcik` videos | 497 (2020-08-13 → 2026-11-04) |
| transcripts on disk | 491 |
| transcripts ingested (`video_transcripts`) | 491 (698,450 segments) |
| signals (`trade_signals`) | 1012 across 340 videos, 26 tickers |
| setups (`sevcik_setups`) | 2009 across 406 videos, 32 setup tickers |
| TA claims scored | 1279 |

The six streams with no transcript are the **quarantined non-market series**
(the "14 dní" challenge streams and similar). `src/sevcik/contentFilter.js`
drops them on purpose, and the fetch, the extractor and the aggregator all
apply the same filter, so they never enter the corpus.

**The stage order is outcomes → aggregate → ta, not aggregate → ta.**
The aggregate reads `data/sevcik_outcomes.json` and embeds it in the payload,
and the TA tool then re-embeds its summary and rebuilds the report. Run in the
wrong order the report keeps the PREVIOUS run's outcomes — which is what
happened on 2026-11-05: the panel said "Not scored yet" while the database held
68 outcome rows from an older, smaller corpus.

```bash
node tools/analyzeSevcikOutcomes.js    # prices, cached under data/price_cache/yahoo
node tools/aggregateSevcikSignals.js
node tools/analyzeSevcikTa.js
```

**What the claims actually score.** Over the 1,279 claims: **hit rate 1w 52.2 %**
(95 % CI 49.5–54.9 %), **hit rate 1m 54.6 %**, against a **SPY baseline of
58.4 %** on the same window — so the tool's own verdict is
`assess: no_clear_edge`, with 3 claims missing prices. The TA pass scores the
same 1279 claims at 53.3 % (primary bucket 54.0 %), and its 48 walk-forward
folds select an allow-bucket in only 4 of them. **The honest reading is that
this source is not yet shown to beat the index**, and the corpus is now large
enough (491 transcripts, 2020–2026) to say so rather than to hope for it.

<!-- moved verbatim from CLAUDE.md lines 2592-2779 (6858bf3) -->
### The confirmed spoken-names table grew on 2026-11-06

The matcher drops trailing vowels so "Applu" reaches "apple", but the
Czech endings that end in a **consonant** do not: "Amazonem" (instrumental),
"Trumpovi" (locative), "Teslech" (genitive plural), "AMDcko" (the Czech
shortening). The survey of the full corpus found 14 such forms, each checked
against the segment it came from, and each was added to
`config/ticker_names_confirmed.csv`.

Measured after the re-extract of the 66 affected videos:

| | before | after |
|---|---|---|
| signals | 1012 | **1015** (+3: DJT, SOFI, AMZN) |
| setups | 2009 | **2013** (+4 net) |

The gain is small because the extractor needs a DIRECTION next to the name,
and most of the new forms appear in descriptive contexts ("s Amazonem, ktery
investuje do Antropicu") rather than in trade-shaped sentences. The table is
still the right place for them: a future setup/signal that *does* name them
will now resolve.

Pinned by `test/sevcikCzechNames.test.js` -- "the case endings the first
stemmer missed also resolve".

### The vocabulary bugs, and what they cost (2026-11-06)

The vocabulary was built on a 12-stream corpus. On the full 491-transcript
corpus **150 of 491 videos produced ZERO signals**, and that was not because
the videos were quiet -- they are 30-60 minutes of chart commentary each.
Four defects explained it:

1. **`\w` does not match Czech diacritics.** `\w` is ASCII-only even under
   the `/u` flag, so `poklesov\w*` stopped before the `ý` in "poklesový" and
   **the whole pattern never fired**. "máme poklesový kanál" -- the way the
   speaker states a bearish call -- matched nothing. Every Czech word tail
   that ends in a diacritic was dead: `poklesov`, `klesajíc`, `rostouc`,
   `stoupajíc`, `shortov`, `longov`, `odmítnut`.
2. **The falling channel was in the BULLISH list.** "poklesový kanál" is a
   falling channel, and it was sitting in `BULLISH_PATTERNS`. So even once
   the `\w` bug was fixed, a falling channel read as a BULLISH call.
3. **The ASR drops the `g`.** "do Longu" is written "do Lon" in the
   transcript, and the pattern required the `g`. The single most common
   construction in the corpus did not match.
4. **There were no Czech BUY verbs.** The action table had the setup verbs
   ("do Longu" as an action) but not "kupuje" / "dokupuje" / "kupovat" /
   "sázím na", which is how he actually states a buy. "Berkshire masivně
   dokupuje Alphabet" and "jestli kupovat Google" produced nothing.

The fix, and the measured result over the whole corpus:

| | before | after |
|---|---|---|
| signals | 1012 | **1487** (+475) |
| tickers | 26 | **32** |
| videos with signals | 340 | **387** |
| videos with ZERO signals | **150** | **104** (-46) |
| TA claims scored | 1279 | **1734** |

**The hit rate went DOWN, and that is the honest result.** 1w 52.2 % ->
50.8 % (CI 48.4-53.1 %), 1m 54.6 % -> 53.8 %, against a SPY baseline of
57.9 %. The recovered claims are the descriptive ones -- "Berkshire dokupuje
Alphabet" is a statement about what Berkshire did, not a call on Alphabet --
so recovering them dilutes the average. A larger corpus that scores lower is
a more honest corpus than a small one that scored well by missing half the
channel.

The parser version moved `sevcik-signals-3` -> `sevcik-signals-4` (and on to
`-7` since), so every row says which vocabulary produced it. Pinned by
`test/sevcikSignalExtractor.test.js`
-- four new tests: the `\p{L}` tails, "do Lon", the Czech buy verbs, and a
Czech stream end to end.

**`sevcik-signals-7` (2026-12-13):** a stated CERTAINTY is no longer a
direction, and a role keyword governs the current-price marker. The
certainty words ("high conviction") were in `BULLISH_PATTERNS` at weight
1.0, so a sentence with no directional word at all was published as a
**bullish** holding at confidence 0.83. And the word-boundary guards in the
pattern tables were **inert** -- a regex that uses `\p{L}` without the `u`
flag does not match a property escape at all -- so "my target is at 78"
was read as an *entry* price. Both are in
`docs/infra/signal-extraction.md`; the measurement is in
`tools/measureParserChange.js`.

### The transcripts are versioned; the interpretations are not

The transcript TEXT is static: the same video always yields the same words.
So it is in git, and it is the only thing in this pipeline that is:

| in git | not in git |
|---|---|
| `data/video_pipeline/transcripts/*.json` (646 files) -- the normalised transcript | `data/sevcik_signals.csv`, `data/sevcik_setups.csv`, the daily/ticker summaries |
| `data/video_pipeline/transcripts/*.vtt` (503 files) -- the raw YouTube caption tracks | `data/sevcik_signals.json`, `data/sevcik_ta_features.*`, `data/sevcik_outcomes.*` |
| `data/video_pipeline/state.sqlite` -- the catalog | `data/sevcik_report.html` |

The split is the point. The VTTs are YouTube's own captions, so the Czech
source text is recoverable from the repository alone, and a re-parse is
reproducible on any machine. The signals, the setups, the TA evaluation and
the dashboard are **interpretations**: they change when the vocabulary
changes, and this file records that they changed (a parser version per row,
a table of numbers per change). Committing them would put every
interpreter's output in the history as if it were a fact about the video.
The videos themselves are never committed -- they are large and always
available on YouTube.




### The channel is CZECH — and that changes the strategy

This is the first thing to know about the source, and it is not visible from
the URL. The channel is in **Czech**, and YouTube publishes **two** caption
tracks for it:

| track | what it is |
|---|---|
| `cs-orig` | the original Czech audio |
| `en` | YouTube's **machine translation** of it |

**`cs-orig` is tried FIRST.** It used to be the other way round, on the
reasoning that the signal extractor reads **English trading vocabulary** —
"bullish", "target", "stop loss", "going to buy" — and that a machine
translation preserves the **TICKERS and the NUMBERS** (which is what a
signal is about) while putting them into the words the extractor
understands. **That reasoning expired when the extractor was taught Czech.**

Measured over the same 12 videos, the English patterns matched **nothing**:
0 bias segments, 0 horizon segments, 2 signals from 12 videos. The Czech
patterns matched 160 bias segments and 147 horizon segments.

The machine translation is also the **worse record of what was said**. It
keeps the tickers and the numbers, but it **rewrites the certainty words** —
and his hedging and his conviction live in the wording, not in the numbers.
A prediction that came true is worthless without knowing whether he called
it as a certainty or as a coin-flip.

The order is `--sub-lang cs-orig,en` and it is a flag, not a constant —
`--sub-lang en` reads the machine translation.

### The transcript providers, in order

1. **YouTube auto-captions** — free, no key, no upload, and the audio never
   leaves the machine.
2. **Speech-to-text** — Deepgram, Speechmatics, Gladia, AssemblyAI or
   Cloudflare Workers AI, in the order `STT_PROVIDERS` (or `--stt-provider`)
   gives (`docs/infra/speech-to-text.md`). Needs a key, uploads audio, costs
   money, and is the **only** way to reach the older videos, which carry no
   captions at all.

Captions are tried first **even when a speech-to-text key is configured**,
because they are free and instant. Speech-to-text is the fallback, not the
default. The provider (and the model) is recorded in the transcript file and
`video_transcripts.provider`, because the providers are not equally
trustworthy and a later reader has to know which one a signal came from.
(Until 2026-12-12 Deepgram was the only provider.)

**No key is ever logged.** Error bodies are redacted before they
are printed, because an error body can echo the request headers.

### The Deepgram `language` is a MODEL choice, not a hint — and it is read too late

**`language` selects the ACOUSTIC MODEL.** Pointing the wrong one at Czech
audio does not produce a worse transcript — it produces **no transcript**.
Measured on one real 50-minute stream (2026-11-04, `UX1IRkmxIUo`):

| `language` | result |
|---|---|
| `en` | **15 segments** of isolated words ("Earnings", "Netflix") |
| `cs` | **881 segments** of full sentences |

The English run was not "less accurate Czech". It was the English acoustic
model failing to find any speech in the audio, so it emitted the handful of
words it could recognise as English. **Every downstream measurement would
have been made on that.**

Two defects, both of which made the shipped catalog lie about what it
contains:

**1. The request ignored `.env`.** `REQUEST_PARAMS` was a module-level
`const`, so it froze at require time — and the caller requires
`deepgramClient` on line 51 and calls `loadEnv()` on line **56**. So the
environment was not loaded yet when the parameters were captured, and a
`DEEPGRAM_LANGUAGE` in `.env` never reached the request. The parameters are
now built **per call** (`requestParams()`).

**2. Every transcript row claimed to be English.** The row's language was
defaulted to `en` for any Deepgram transcript, whatever the request did. All
**15** rows of the shipped catalog said `en` for Czech audio. The rows now
carry the language the request used, and the 15 stale rows have been
corrected to `cs`.

**The rule: a row never claims a language the provider did not report.** An
empty string is honest; a wrong one is not.

Pinned by `test/sevcikDeepgramLanguage.test.js` — the default is Czech, the
parameters are read at call time, and the request asks for the shapes the
normalizer needs.

**The subtitle endpoint and the video endpoint throttle separately.** The
caption path answers **429** on its own, and a 429 on the subtitle endpoint
says nothing about the video endpoint. Captions are worth fetching later:
they are free, and Deepgram is not.

<!-- moved verbatim from CLAUDE.md lines 2900-2983 (6858bf3) -->
### The current state, and what is NOT done

> **Superseded:** this was the state on 2026-11-04/05 (15 streams, the caption endpoint throttled, no
> Deepgram key). By 2026-11-06 every catalogued stream had a transcript: see *The corpus, as of 2026-11-06 —
> the channel is FULLY READ*, earlier in this file.

| | |
|---|---|
| catalog | **15 real Sevcik streams** cataloged (2026-11-05) |
| schema + code | complete, **719 tests passing** |
| end-to-end | verified on a **synthetic** transcript — see below |
| real transcripts | **BLOCKED** — the YouTube *subtitle* endpoint returns `HTTP 429` for this IP |
| Deepgram | **not configured** — `DEEPGRAM_API_KEY` is not set |
| older caption-less videos | unreachable until a Deepgram key exists |

**The real-video smoke test the user asked for is still outstanding**, and it
is blocked on two things that were measured separately:

#### 1. The subtitle endpoint is throttled; the video endpoint is NOT

This is the important distinction, and it is easy to get wrong because
yt-dlp reports both as one failed command.

| operation | endpoint | measured 2026-11-04 |
|---|---|---|
| video metadata (`--print`) | the watch page | **works** — 2998 s, title, dates all read |
| caption LIST (`--list-subs`) | the watch page | **works** — `cs-orig`, `cs` and `en` all listed |
| the caption **URL** | `api/timedtext` | **HTTP 429**, with any user-agent |
| the caption download | `api/timedtext` | **HTTP 429** |
| the **AUDIO** download | the video endpoint | **works** — 42.4 MiB in 13 s at 3.1 MiB/s |

So the channel's captions **exist** (`cs-orig` is the original and `en` is
YouTube's machine translation), the metadata endpoint reads them fine, and
only the `timedtext` fetch is refused. The refusal is an IP-level Google
throttle: the response body is *"your computer or network may be sending
automated queries"*, and a browser user-agent does not change it.

**Cookies would probably fix it** — the project's own rule is that a
throttled YouTube session is fixed with fresh cookies from Firefox
Cookie-Editor. There is **no `youtube_cookies.txt`** on this machine and
no `YOUTUBE_COOKIES` in the environment, and the fetch tool passes
`--cookies` when `YOUTUBE_COOKIES` is set.

The project's rate-limit rule applies: **30–60 minutes of quiet** before
retrying. The backoff is `--rate-limit-attempts` (default 3) /
`--rate-limit-wait` (default 90 s).

#### 2. `DEEPGRAM_API_KEY` is not set

This needs the user. And the good news is that **only the API call is
missing** — the rest of the Deepgram path was measured end to end:

```text
yt-dlp -f bestaudio/best        →  42.4 MiB webm      ✓ works
ffmpeg -vn -ac 1 -ar 16000      →  18.0 MB mp3       ✓ works
POST api.deepgram.com/v1/listen →                     ✗ needs the key
```

So the moment a key exists, the older caption-less videos are reachable
without any further code work.

### What was verified instead, and what it does and does not prove

`test/sevcikEndToEnd.test.js` runs the whole chain — transcript file →
segments → signals → database → dashboard — on a **synthetic** transcript
written to look like what YouTube's machine translation of a Czech trading
stream produces. It exercises the chain and the output shape, and **it is
what found the four defects** the run model fixed (see § *The extraction
model*).

**It does not prove the extractor reads real Czech stream commentary**,
because no real transcript has been fetched yet.

### The extractor is deterministic, so a change to it is a change to the numbers

Every rule is in `signalPatterns.js`, and `parser_version` records which
version produced each row. A signal that changes without anyone noticing is a
wrong holding in a portfolio report, so the rules that matter are pinned by
`test/sevcikSignalExtractor.test.js` — **39 tests**, each worded as the claim
it makes, not as an implementation detail.

**And the CHAIN is pinned too**, by `test/sevcikEndToEnd.test.js` — **5
tests**. The chain is worth pinning separately because the individual stages
can each be right and the chain still wrong: all four defects above were
found by the chain and by **none** of the stage-level tests.

---

<!-- moved verbatim from CLAUDE.md lines 7940-8220 (6858bf3) -->
## The Sevcik channel is read in CZECH (2026-11-05)

Everything the section above says about reading an English machine
translation is **superseded**. The channel is read as **Czech**, and the
vocabulary, the price roles and the certainty scale are all Czech.

### Why the English track was wrong

The extractor was built for English trading vocabulary and the corpus is
Czech. Measured on the 12-stream corpus (10,847 segments), the English
patterns fired on **nothing**:

| what | segments matched (English patterns) |
|---|---|
| bias | **0** |
| action | 2 ("hold") |
| horizon | **0** |
| segments with a price | 10 (of 10,847) |

And the extractor produced **2 signals from 12 videos**. It was reading
Czech and understanding none of it.

Two things caused it, and both had to be fixed:

1. **The ticker was found as a SYMBOL.** The channel's speaker says company
   **NAMES** — "Tesla", "Apple", "Amazon" — not symbols. The symbol path
   matched 25,136 tokens in the corpus and the name path matched 269.
2. **The vocabulary was English.** "bullish", "target", "stop loss",
   "going to buy" do not appear in Czech speech.

### The Czech vocabulary (measured, not guessed)

| pattern | segments | what it states |
|---|---|---|
| `do Longu` / `do Long` | 89 | **the direction** — the dominant construction |
| `do shortu` / `do Short` | 49 | the bearish construction |
| `poklesový` / `klesající` + `kanál` | 62 | a falling channel — the direction is in the slope |
| `rostoucí` + `kanál` | 4 | a rising channel |
| `kanál` | 384 | **the LEVEL** — and the thing he calls a setup |
| `odraz` | 125 | the bounce off a level |
| `zóna` | 33 | the zone |
| `podmíněný` | 14 | the conditional call |
| `úroveň` | — | the level |

**"Long" is written two ways.** The Czech audio renders it as "Long" and as
"Lon" — "to je 50 do Lon, 50 do shortu" — and the transcript carries both.
Every direction pattern accepts both spellings.

### There are NO targets and NO stops in this channel

This is the most important finding, and it is the user's own instruction
("levels, not targets — yes, that is his problem, not yours"):

| word | occurrences | what they actually are |
|---|---|---|
| `cíl` (target) | **2** | a GOAL ("aby se to uměli sami bez země"), not a price |
| `stop` | 15 | 13 are inside `stoprocentně` (one hundred percent) or a metaphor about a red button |
| `vstup` (entry) | 6 | "investiční vstup", "vstupní částky" — never a price to buy at |

So the price roles are **LEVELS**, and the role table says so. The user said
it directly: a target price he never stated must not appear in a portfolio
report.

### THE `\b` BUG — every Czech pattern was DEAD

**JS's `\b` is ASCII-based even under the `/u` flag.** It is a boundary
between a WORD character and a NON-WORD one, and "word" means
`[A-Za-z0-9_]`. So the `\b` **after** a Czech word fails, because the last
character of "není" is "í", which is not an ASCII word character.

The measurement: **`/\b(?:není)\b/iu` does not match the string "není".**

Every Czech pattern in this project had that shape, so **every one of them
was dead** — the certainty scale, the setup states, and the direction
patterns. The fix is a Unicode lookaround:

```js
// WRONG -- the trailing \b fails after "í"
/\b(?:není)\b/iu

// RIGHT
/(?<![\p{L}\p{N}])(?:není)(?![\p{L}\p{N}])/iu
```

The same applies to `\w`, which is also ASCII-only: `\w*` does not match
the diacritics, so `zneplatn\w*` stopped at "zneplatn" and never reached
"zneplatněna". The fix is `[\p{L}\p{N}]*`.

**This is worth remembering for every non-English pattern in this project.**

### The name matcher, not the symbol matcher

`findTickers` now has **two** paths:

1. the **name** path — `findCzechCompanyNames`, which is position-based
   (a capitalised word that is NOT the first word of its sentence), and
2. the **symbol** path — for the handful of times he says one out loud
   ("SPCX", "NVDA", "PSX").

**The symbol path is gated to the CONFIRMED table.** The Sevcik lexicon has
10,485 tickers, and the SEC's list carries one- and two-letter registrants
that ordinary Czech speech is full of. Measured on three videos, the
ungated symbol path matched **187 distinct symbols**, and the top of the
list was **M:906, E:778, A:629, V:558, TAK:446, SE:383, P:363** — every
one of them a Czech letter or a word, not a company. "Předtím", "a", "se",
"tak", "el" are not tickers.

So a symbol token has to be one that was confirmed as a symbol before it
counts. The gate is a **parameter** (`confirmedSymbols`), not a constant,
so the generic English tests still exercise the ungated path.

### The SETUPS — what the speaker is talking about (2026-11-05)

A **setup** is not a signal. The speaker does not disclose positions; he
describes setups and ideas. A signal is a trade-shaped sentence; a setup is
the THING he is talking about, which may run for ten minutes, be revisited,
and end up worked, failed, or invalidated.

`src/sevcik/setupSegmenter.js` and the `sevcik_setups` table hold them.
The lifecycle is read off his own words:

| state | the words | measured |
|---|---|---|
| `new` | "mám tady novou predikci" | |
| `running` | "predikce běží" — still live | |
| `worked` | "predikce vyšla" | |
| `failed` | "predikce nevyšla" | |
| `invalidated` | "predikce zneplatněna" | |
| `old` | "byla stará" | |

**The setup segmenter uses the RUN model, not the nearest-ticker rule.**

The first version attached each "predikce" sentence to the ticker nearest to
it, within three segments. Measured on the corpus it attached setups to the
**wrong ticker** and dropped them **entirely**:

| video | "predikce" sentences | setups found (nearest-ticker) | setups found (run model) |
|---|---|---|---|
| `zRiyF6dDekA` (2026-10-23) | 14 | **0** | 4 |
| corpus total | 297 | 24 | **68** |

And it attached "MONETA" the evidence "byl by důkaz, že predikce vyšla.
Zatím běží predikce na **Airbag**." — the Airbag setup, on the Moneta row.

A run is ONE subject, so every "predikce" sentence in it belongs to that
run's ticker. There is no search for the nearest ticker — the run already
knows.

**The outcome words are markers too.** He very often reports an outcome
WITHOUT naming the thing — "A tady prodejce do Long byla zneplatněná" —
so a marker set of "predikce" alone would miss every one of those, and the
setup would stay "running" after he had killed it.

**"Still running" is about the END of the video, not the whole video.**

The column's own meaning — in the schema, in the aggregate rollups and in
the report's tile — is "the setup was still live at the end of the video".
The rule used to answer a DIFFERENT question: it asked whether the setup
had **ever** run.

```js
still_running: group.states.includes('running') || group.states.includes('new')
```

So a setup that ran and was then finished was still reported as live.
Measured on the 15-video corpus, **13 of 73** setups were misflagged:

| misflagged | why |
|---|---|
| 6 **failed** | ran, then "nevyšla" |
| 7 **invalidated** | ran, then "byla zneplatněná" |
| 7 **already worked** | ran, then "vyšla" |

and the report's "still running" tile claimed **66 of 73** setups were live
when the truth is **52**.

The answer is the **final** state, because that is the state the speaker
last asserted. "predikce běží" after "predikce vyšla" means it is running
now; "predikce vyšla" after "predikce běží" means it is finished. Both
directions were wrong, and both are now tested.

The states list was also **deduplicated**, which is why the bug was
possible: a setup stated `running`, `failed`, `running` was stored as
`['running', 'failed']` — its middle state gone, and its history
unreadable. The list now keeps its order and its repeats, so the final
state is knowable and the sequence is too.

Pinned by `test/sevcikSetupSegmenter.test.js` — the "ran and then failed",
"ran and then was invalidated", "worked and was not reopened", "worked and
was then reopened" cases, and the state-order case.

### The CERTAINTY scale (`src/sevcik/certainty.js`)

The user asked for a scale: "when he uses some words, that means higher
certainty. When he uses others, that is less certainty." The corpus shows
he never says "high conviction" — so the scale is built from what he
**does** say, and every count is measured over the 12-stream corpus.

| level | the words | count | why it is where it is |
|---|---|---|---|
| `certain` | "stoprocentně", "jistota" | 10 + 3 | see the negation rule below |
| `high` | "velmi silný signál", "silnější" | 26 + 6 | a stronger signal |
| `conditional` | "podmíněný" | 14 | **its own level** — see below |
| `even` | "50 na 50", "patová" | 14 + 2 | he says it is a coin flip |
| `low` | "nevím", "pravděpodobně", "asi" | 95 + 45 + 49 | a hedge |
| `unknown` | — | — | nothing said |

**"Jasný" is NOT a certainty marker on its own.** It appears 68 times, and
**66 of the 68 are the filler "Jasně!"** — "Of course!" — in chat replies
and acknowledgements. Only two are about a signal. So it counts only next
to the trading vocabulary: "jasný signál", "jasný long".

**A NEGATED "stoprocentně" is not certainty.** He says "stoprocentně" 10
times, and NINE of them are in a sentence that DISCLAIMS it:

> "Není to žádná stoprocentní jistota, nikdy to nebyla. Je to jenom
> počítání pravděpodobnosti."

("It is not a 100% certainty, never was. It is only counting probability.")

So the negation check is what stops that sentence reading as the strongest
confidence in the corpus. And the negation window has to stop at a
**SENTENCE** boundary, not a comma — the comma in that sentence separates
the negation from the word it negates, and splitting on it made the
negation invisible.

**"Conditional" is NOT a point between "high" and "low".** "podmíněný" is his
DEFAULT form for a live setup, not an apology for a weak one:

> "Takže to 10 Amazon nevypadá špatně, pokud se dostane nad tuto úroveň,
> Long. Prvikce je Long, podmíněná, pokud se dostane nad tuhletu horní
> hranu kanálu."

A scale that forced it onto the high-to-low line would have to call it either
better or worse than a coin flip, and the corpus supports neither. So it is
its own level.

**"Nevím" is about the DIRECTION.** 95 occurrences, and most are about
where the price goes ("nevím, kam půjdou akcie"), not about the strength of
the call. So it is reported as `direction_uncertain` — a separate flag from
the setup's own certainty.

### The Deepgram fallback, tested on caption-less videos

The channel's 808 streams go back to **August 2020**, and the older ones
carry **no captions at all**. Six were confirmed caption-less
(`A0iREjBJr38`, `RHEBWpdIOKM`, `elDgW4j9qHA`, `0oNmAlVVhcE`,
`qyRGpavYGCY`, `_ZvGYjhGEdc`) and three have their audio downloaded to
`data/video_pipeline/audio_sevcik/`.

**All three downloaded videos have now been transcribed end to end**, which
is what confirms the Deepgram path generalises rather than working once:

| video | date | segments | signals | setups |
|---|---|---|---|---|
| `A0iREjBJr38` | 2020-08-13 | 417 | 8 | 2 |
| `RHEBWpdIOKM` | 2020-08-18 | 561 | 10 | 1 |
| `elDgW4j9qHA` | 2020-08-27 | 435 | 4 | 2 |

The corpus is now **15 videos and 11,847 segments**: 129 signals, 73
setups, 24 tickers.

**`language=en` on Czech audio produced 15 useless segments; `cs` produced
881.** The `language` parameter is a hard ACOUSTIC filter, not a
translation request, so the wrong language does not translate — it
mis-hears. The default is `cs`. See § *The Deepgram `language` is a MODEL
choice, not a hint* above for the two defects that made the shipped
catalog claim `en` for every one of these.

**THE SUBTITLE ENDPOINT IS CURRENTLY RATE-LIMITED (429)**, so all 15
transcripts in the catalog came from Deepgram. That is the project's own
standing rule — 30–60 minutes of quiet before retrying — and the captions
are worth fetching later, because they are free and Deepgram is not.

### The `--video-id` flag was broken

`tools/fetchSevcikTranscripts.js` appended `AND video_id = ?` **after** the
`ORDER BY`, so every run that used the flag died with "near AND: syntax
error". The filter has to go before the ORDER BY.


## From the former README.md (usage notes, as of 2026-11-12)

<!-- moved verbatim from README.md lines 231-454 (6858bf3) -->
## Sevcik Prediction Streams (transcript source)

A fourth data source, and the **first one that is not an OCR source**: the
**Sevcik** channel (`https://www.youtube.com/@davidsevcik-sved4697/streams`),
whose daily stream videos carry **spoken** trade commentary rather than an
on-screen position list.

The QMG and Revere paths read **pixels**. This one reads **words**. It reuses
the catalog, the YouTube downloader and the same SQLite database, and adds a
transcript acquisition step, a signal extraction layer and a report.

### The channel is CZECH — and it is read in Czech

Sevcik streams in Czech, and the pipeline reads it **in Czech**. YouTube
publishes two subtitle tracks for the videos:

| track | what it is | why it is used |
|---|---|---|
| `cs-orig` | the original Czech | **the one that is read** |
| `en` | YouTube's **machine translation** | not used |

An earlier version read the English machine translation, on the reasoning
that the extractor understood English trading vocabulary. Measured on the
corpus, that was wrong: the English patterns fired on **nothing** — 0 bias
segments, 0 horizon segments, and 2 signals from 12 videos — because the
speaker says company **names** ("Tesla", "Apple", "Amazon") rather than
symbols, and because *bullish*, *target* and *stop loss* do not appear in
Czech speech.

So the vocabulary is Czech, and it is measured rather than guessed:

| what he says | segments | what it states |
|---|---|---|
| *do Longu* / *do Long* | 89 | **the direction** — the dominant construction |
| *do shortu* / *do Short* | 49 | the bearish construction |
| *poklesový kanál* | 62 | a falling channel — the direction is in the slope |
| *kanál* | 384 | **the level** — and the thing he calls a setup |
| *odraz* | 125 | the bounce off a level |
| *podmíněný* | 14 | the conditional call |

**There are no targets and no stops in this channel.** *cíl* (target)
appears twice and both are a goal, not a price; *stop* appears 15 times and
13 of them are inside *stoprocentně* ("one hundred percent"). The price
roles are therefore **levels** — which is what he actually says, and what
his setups are built on.

The language that was actually used is recorded in
`video_transcripts.language`, so a reader always knows.

### The provider order

| # | provider | cost | when it is used |
|---|---|---|---|
| 1 | **YouTube auto-captions** | free, no key, no upload | always tried first |
| 2 | **Speech-to-text** (Deepgram, Speechmatics, Gladia, AssemblyAI, Cloudflare) | needs a key, uploads the audio | the fallback |

Captions are tried first **even when a speech-to-text key is configured** —
they are free and instant. Speech-to-text is the only way to reach videos
that carry no captions at all, and it is the only part of this pipeline that
needs a credential. When every configured provider is out of credit the run
stops.

The provider that produced a transcript is recorded in
`video_transcripts.provider`, because the two are not equally trustworthy,
and the language is recorded in `video_transcripts.language`, so a reader
always knows what they are looking at.

**The speech-to-text `language` is an ACOUSTIC MODEL, not a hint.** Pointing the
wrong one at Czech audio does not produce a worse transcript — it produces
**no transcript**: on one real 50-minute stream, `language=en` returned 15
segments of isolated words and `language=cs` returned 881 segments of full
sentences. The default is `cs`, and the parameter is read at call time so a
`DEEPGRAM_LANGUAGE` in `.env` actually reaches the request.

### The extraction is deterministic

Every rule is a claim about English trading language, and they all live in
one file — [`src/sevcik/signalPatterns.js`](src/sevcik/signalPatterns.js).
The same transcript always produces the same signals.

The rules are deliberately **conservative**:

- a signal needs a **ticker** — *"I am bullish"* is a mood, not a call
- a price needs a **role** — a bare number is not an entry level unless
  something said *entry*, *buy at* or *target*
- a common English word is not a ticker unless it is written in **CAPS**
  (`ON`, `BE`, `ARM` and `NET` are real tickers *and* everyday words)
- a **negation reverses** the direction — *"not bullish"* is bearish
- a **history** is not a call, and a **disclaimer** is not a call

Every signal carries the **exact transcript text** it was read from. A
signal without its evidence cannot be checked against its source, and an
unchecked claim in a portfolio report is worth nothing.

### SETUPS — what he is talking about, and how sure he is

A **setup** is not a signal. The speaker does not disclose positions; he
describes **setups** and **ideas** — *"if it holds this level, long"*. A
signal is a trade-shaped sentence; a setup is the **thing** he is talking
about, which may run for ten minutes, be revisited, and end up worked,
failed, or invalidated.

The lifecycle is read off his own words:

| state | the words |
|---|---|
| `new` | "mám tady novou predikci" |
| `running` | "predikce běží" — still live |
| `worked` | "predikce vyšla" |
| `failed` | "predikce nevyšla" |
| `invalidated` | "predikce zneplatněna" |
| `old` | "byla stará" |

**"Still running" means still live at the END of the video**, not "ran at
some point". A setup that ran and was then finished — *"predikce běží"*
followed by *"predikce vyšla"* — is not live any more, and the
setup's final state is the one the speaker last asserted about it.

The **certainty** is a separate scale, and it is built from what he
**actually says** — he never says "high conviction":

| level | the words | count |
|---|---|---|
| `certain` | "stoprocentně", "jistota" | 10 + 3 |
| `high` | "velmi silný signál", "silnější" | 26 + 6 |
| `conditional` | "podmíněný" | 14 |
| `even` | "50 na 50", "patová" | 14 + 2 |
| `low` | "nevím", "pravděpodobně", "asi" | 95 + 45 + 49 |
| `unknown` | — | — |

Three findings, all measured over the corpus:

- **"Jasný" alone is not certainty.** It appears 68 times and **66 of them
  are the filler "Jasně!"** — "Of course!" — in chat replies. It counts
  only next to the trading vocabulary: "jasný signál".
- **A negated "stoprocentně" is not certainty.** He says it 10 times, and 9
  are in a sentence that *denies* it: *"Není to žádná stoprocentní jistota,
  nikdy to nebyla. Je to jenom počítání pravděpodobnosti."*
- **"Podmíněný" is its own level**, not a point between "high" and "low". It
  is his **default** form for a live setup, not an apology for a weak one.

### The transcript is cut into runs, one per ticker

A name owns the speech that **follows** it, until the next name:

```text
"Let's talk about Tesla, TSLA. I am going to buy TSLA at 240, my target
 is 280. The stop loss is 225. Now for Nvidia, NVDA. I am bearish on it.
 The target is 120."

TSLA  "Let's talk about Tesla, TSLA. I am going to buy TSLA at 240,
       my target is 280. The stop loss is 225."
NVDA  "Now for Nvidia, NVDA. I am bearish on it. The target is 120."
```

A fixed window around each mention was tried first and it was **wrong**: a
window spans the move from one name to the next, so the TSLA row carried
NVDA's price, the TSLA *stop* was labelled a *target*, and `short` bled onto
a ticker that was only being watched. A wrong price on a real holding is
worse than a missing one, so the run model replaced it.

A run is also **split where the speaker changed his mind**, so "I am
bullish on TSLA" followed by "actually I am going to short TSLA" is two
calls at two moments rather than one "mixed" row.

### Running it

```bash
# 1. Catalog the channel (the streams tab, not the videos tab)
npm run sevcik:catalog

# 2. Fetch transcripts (captions first, Deepgram as the fallback)
npm run sevcik:transcripts -- --limit 5

# 3. Extract the trade signals
npm run sevcik:signals

# 4. Aggregate and build the dashboard
npm run sevcik:aggregate
```

Outputs land in `data/`:

| file | what it is |
|---|---|
| `sevcik_signals.csv` | every signal, with its evidence |
| `sevcik_daily_summary.csv` | one row per stream |
| `sevcik_ticker_summary.csv` | one row per ticker |
| `sevcik_setups.csv` | every setup, with its lifecycle and its evidence |
| `sevcik_setup_daily_summary.csv` | one row per stream — how many setups, and what became of them |
| `sevcik_setup_ticker_summary.csv` | one row per ticker — how this source has talked about this name |
| `sevcik_signals.json` | the same, for the dashboard |
| `sevcik_report.html` | the dashboard — open it in a browser |

The dashboard is **one self-contained file**: no CDN, no network, no build
step. Every signal row expands to the transcript text it came from.

### Configuration

| variable | what it does |
|---|---|
| `STT_PROVIDERS` | the speech-to-text providers, in order (see `docs/infra/speech-to-text.md`) |
| `DEEPGRAM_API_KEY`, `SPEECHMATICS_API_KEY`, `GLADIA_API_KEY`, `ASSEMBLYAI_API_KEY`, `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | enable a provider (`.env.example` lists the rest) |
| `DEEPGRAM_MODEL` | Deepgram's model (default `nova-2`) |
| `STT_LANGUAGE` (old name `DEEPGRAM_LANGUAGE`) | the language when a tool names none (default `cs`); the channel's own `sttLanguage` wins |
| `YOUTUBE_COOKIES` | a cookie file, for the audio download |

The API key is read from the environment only. It is never written to a
file, never logged, and never included in an error message — the error text
goes into a log that gets committed.

> **The audio upload leaves the machine.** Every speech-to-text provider is a
> hosted service, so a stream's audio is uploaded to be transcribed. That is a deliberate
> consequence of using one, and it is worth being explicit about.

### Known friction: the subtitle endpoint throttles hard

The subtitle endpoint answers `HTTP Error 429: Too Many Requests` far more
readily than the video endpoint does — it is a lighter endpoint and yt-dlp
hits it once per language. The fetcher **retries with a growing wait**
(`--rate-limit-attempts`, `--rate-limit-wait`), but a persistent 429 means
the IP is throttled and the honest answer is to wait 30–60 minutes, as the
project's YouTube rules say.

---
