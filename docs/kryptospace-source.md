# KryptoSpace — a Czech crypto podcast (source plan and status)

The project's first **podcast** source: every episode of *KryptoSpace* (host Petr
Lukáč), read into per-person market calls and scored against the price.

- Apple: <https://podcasts.apple.com/us/podcast/kryptospace/id1651669631>
- Czech directory: <https://ceskepodcasty.cz/podcast/krypto-space>
- Feed (found through Apple's lookup API): `https://feed.podbean.com/kryptospace/feed.xml`
- YouTube mirror: `@KryptoSpaceCZ`

## The user's rules (2026-12-03)

1. **RSS, then Deepgram.** The feed is the catalog; Deepgram (`cs`, diarized) is the
   primary transcript.
2. **Always fetch the YouTube captions too.** They are the fallback when the Deepgram
   account's limits are exhausted.
3. **Every score is per person**, never aggregated per episode.
4. **Founder and partner interviews are included.** Nothing is quarantined; sponsors and
   formats are tagged.
5. **Be careful with YouTube throttling.**

## What the source is (measured 2026-12-03)

| | |
|---|---|
| episodes in the feed | **369**, `itunes:episode` 1–370; only **#367** is missing |
| date range | 26 Oct 2022 → 3 Dec 2026, mostly Monday and Thursday |
| audio | **182.1 h**, 19.7 GB of MP3 on `mcdn.podbean.com` |
| GUID | `kryptospace.podbean.com/<uuid>`, unique and stable |
| publisher transcripts / chapters | **none** |
| YouTube | 368 of 369 episodes pair by title + duration; 136 have two or more copies |
| Substack | `kryptospace.substack.com`, free written "Týden v kryptu" (2023-04 → 2024-05) |

The feed is **complete**. Many podcast hosts cut their feed to the newest 100–300 items;
this one starts at episode #1.

### The series (`src/kryptospace/contentFilter.js`)

| series | episodes | what it is |
|---|---|---|
| `tyden_v_kryptu` | 110 | weekly news digest read by the host alone (2023-02 → 2025-10) |
| `hopium` | 39 | live market panel: Andy Kalvoda, Pavel "Homer" Přecechtěl, Ondra Surka |
| `pivot` | 22 | market series with **David Zábranský, Bybit's country manager**; all 22 link Bybit |
| `partner` | 1 | "TREZOR: …" |
| `intro` | 1 | episode #1 |
| `episode` | 196 | interviews (`…, říká X`), Adam Kracík's market episodes (32), host-led topics |

The roster of recurring people (`src/kryptospace/people.js`) is measured from titles and
show notes, and each person carries the Czech case forms speech uses, the vocative above all.

## The pipeline

```text
RSS feed ──► catalogKryptospace ──► videos (channel 'kryptospace') + kryptospace_episodes
                                        │
YouTube listing ──► matchKryptospaceYoutube ──► youtube_ids per episode
                                        │
            ┌───────────────────────────┴──────────────────────────┐
fetchKryptospaceTranscripts (PRIMARY)                 fetchKryptospaceCaptions (FALLBACK)
  enclosure MP3 → 16 kHz mono → Deepgram cs, diarized   one yt-dlp call per video, cs-orig
  <id>.json, every segment with `speaker`                <id>.captions.json
            └──────────────► video_transcripts (Deepgram wins) ◄────┘
                                        │
                       turns.js → speakers.js (who said it)
                                        │
                 claim reader → outcomes per PERSON (vs BTC and SPY)   ← claims built, outcomes not yet
```

```bash
npm run kryptospace:catalog            # the feed -> catalog (writes the catalog_runs row FIRST)
npm run kryptospace:youtube            # pair with YouTube (reads a listing on disk; --fetch takes one)
npm run kryptospace:transcripts:dry    # minutes and cost before a cent is spent
npm run kryptospace:transcripts        # Deepgram, diarized
npm run kryptospace:captions:dry
npm run kryptospace:captions           # YouTube captions, throttle-safe
npm run kryptospace:claims             # the calls, per turn and per person
node tools/measureKryptospaceSpeakers.js   # attribution coverage + leave-one-out accuracy
```

### Where the data lives

| what | where | tracked |
|---|---|---|
| one row per episode | `state.sqlite` → `videos` (`kryptospace_<uuid>`, status `pending`) | yes |
| metadata, notes, both routes' state | `derived.sqlite` → `kryptospace_episodes` | yes |
| who each diarized voice is | `derived.sqlite` → `kryptospace_speakers` | yes |
| the turns, and who spoke each | `derived.sqlite` → `kryptospace_turns` | yes |
| the calls read from the turns | `derived.sqlite` → `kryptospace_claims` | yes |
| Deepgram transcript (the record) | `data/video_pipeline/transcripts/<id>.json` | yes |
| caption transcript (the fallback) | `data/video_pipeline/transcripts/<id>.captions.json` | yes |
| raw VTT, MP3, feed snapshots, listings | `data/video_pipeline/{transcripts,audio_kryptospace,catalog}/` | no |

A `<id>.captions.json` is never picked up by the transcript runner's disk registration,
which only matches `^[\w-]{6,}\.json$`. The caption transcript reaches `video_transcripts`
only through `fetchKryptospaceCaptions.js`, and only when Deepgram has not run.

## Status (2026-12-03, 17:20)

- **Catalog:** 369 episodes, `catalog_runs` row 188.
- **YouTube pairing:** 368 of 369. Unpaired: #188 TVK#43. 29 YouTube uploads belong to no
  episode (18 videos, 9 live streams), listed in
  `data/video_pipeline/catalog/kryptospace_youtube/kryptospace_youtube_only.json`.
  HOPIUM#40 exists only on YouTube and is probably the missing #367.
- **Deepgram: BLOCKED.** The account answered `HTTP 402 ASR_PAYMENT_REQUIRED`: *"Project does
  not have enough credits for this request and does not have an overage agreement."* The tool
  stopped as designed. Episode #41 is marked `limit`, and the next run retries it.
  Full corpus estimate: 10,926 min, **$46.98–84.13** (the two nova-2 rates this repository
  quotes), plus diarization if the plan bills it separately.
- **Captions:** running at one request per 45–75 s. The 5-episode pilot fetched 5 of 5
  with no throttling.

## Status update (2026-12-04)

- **Captions: COMPLETE** — 355 of 369 episodes (173.5 h). 13 have no captions on YouTube (YouTube's
  own answer, on every copy), #188 has no YouTube copy, and #308's one DNS failure was retried and
  fetched. No throttling in ~17 hours of fetching (one request per 45–75 s).
- **Deepgram: still HTTP 402.** The transcriber now takes a **pool of accounts**
  (`DEEPGRAM_API_KEY`, `DEEPGRAM_API_KEY_2` … `_9`, or `DEEPGRAM_API_KEYS`, see
  `src/transcript/deepgramKeys.js`): an account that answers 401/402/403 is skipped and the same
  episode retried on the next one; the run stops only when every account has refused. Add a key to
  `.env` and re-run `npm run kryptospace:transcripts` — it resumes where it stopped.
- **The `>>` turn markers start on 2025-07-17 (#248)** and are on every episode from Q4 2025. No
  caption before that carries a single one — so for 2022 → mid-2025, a multi-person episode can only
  be attributed per person through Deepgram's diarization.

### What Deepgram is needed for (2026-12-04)

| scope | episodes | minutes | nova-2 at the two quoted rates |
|---|---|---|---|
| A — everything | 369 | 10,926 | $47 – $84 |
| B — everything but the solo news digest | 258 | 9,651 | $41 – $74 |
| C — only what captions cannot attribute (pre-2025-07 multi-voice, HOPIUM panels, caption-less) | 176 | 7,039 | $30 – $54 |

## Who said what — saved and checked (2026-12-04)

`node tools/attributeKryptospaceSpeakers.js` writes `kryptospace_turns` (one row per turn: person,
method, confidence) and, for a Deepgram episode, `kryptospace_speakers` (one row per voice).

**Two rules were wrong and were fixed by measurement:**

1. **"Host-only metadata" is not "solo".** 44 topic episodes had been given to the host whole. Their
   second-person-singular rate ("víš", "myslíš", "ty") was a median **12.2 per 1,000 words** against
   the news digest's **1.2** (max 4.4) — they are conversations. A host-only episode is now solo only
   below **3** per 1,000 words with no formal-dialogue cue; **6+** is a conversation (`unnamed_voice`);
   between is `possible_dialogue`. Both are unattributed.
2. **The title reader missed four guest shapes** — "Jedlinský: …", "Larry Čermák: …",
   "… s Tomášem Fantou z Rockaway X", "… s Johnnym z Kryptoplebs". Interviews went from 54 to 64. In
   the news series a "s <Name>" is a news subject ("s Vitalikem", "s Tronem") and is not read.

**The independent check — 86 hand-labelled turns** (`test/fixtures/kryptospace/speaker_labels.json`,
read from the tracked caption text; `src/kryptospace/labelCheck.js` replays it):

| | right | wrong | not decidable | precision |
|---|---|---|---|---|
| two-person market shows (PIVOT, Kracík) | 34 | 7 | 18 | 82.9 % |
| interviews, partner, topic | 19 | 1 | 2 | 95 % |
| HOPIUM panel | 4 | 0 | 1 | — |
| **all** | **57** | **8** | **21** | **87.7 %** |

Leave-one-out said 90.8 % on 726 anchors. **All eight errors are YouTube placing its `>>` off the real
change of voice** — at an episode's opening (the guest's greeting glued onto the host's turn) or in a
stretch whose parity flipped — and a higher posterior threshold does not remove them (three survive at
0.95). The speaking-style features are **rejected** (72 % on leave-one-out).

**So caption-attributed turns are a lower-trust tier**: per-person scores will report them apart from
the solo formats and (once it runs) Deepgram's voice-level attribution.

## The claim reader — built and measured (2026-12-04)

`src/kryptospace/claims.js` reads the calls. The tense is in the verb, which is what makes a
Czech sentence a call or a fact: "Bitcoin spadne" (perfective present) is a forward call,
"Bitcoin padá" is a description of now, "Bitcoin spadl" is what already happened. The captions
before mid-2025 carry no punctuation (180 of 355 transcripts are one "sentence"), so the reader
anchors on the verb and reads a window around it rather than splitting sentences.

A claim is one of seven kinds, and only `forward` is scored:

| kind | what it is | scored |
|---|---|---|
| `forward` | where the price is going | **yes** |
| `position` | what the speaker says he holds or does | no — measured at 60 % |
| `condition` | the verb is inside an IF clause | no |
| `reported` | somebody else's view ("JP Morgan říká") | no |
| `question` | the host asking | no |
| `present` / `retrospective` | now, or what already happened | no |

**The hand-labelled sample** (`test/fixtures/kryptospace/claimVerdicts.js`, 53 rows drawn
stratified over the rules, each read against its evidence): **34 correct, 9 wrong, 10 not a
call — 79 %** of the rows that are real calls. The 9 wrong rows are a verb attached to the wrong
instrument in the window. The floor the test pins is 70 %.

`node tools/extractKryptospaceClaims.js` writes `kryptospace_claims`, one row per
(episode, turn, subject, direction, kind), joined to the person the turn was attributed to.
Measured over the 355 caption transcripts: **930 claims, 149 of them forward.** Of those, **26**
are both attributed to a named person and have their subject in the verb's own window — the set
that can be scored today. The other 123 forward claims sit in turns the captions cannot name,
which is exactly what the Deepgram diarization (step 1, blocked on the 402) is for.

The instruments (`src/kryptospace/subjects.js`) carry the Czech case forms and the collisions the
survey measured: "dot" is "dotaz", "ada" is Adam, "link" is a link, so those tickers match only
in capitals. A market reading ("krypto", "trh") is scored on `BTC-USD`; "altcoiny" is a basket
with no price yet (`ALTS`).

## The outcomes — scored, and the interval straddles zero (2026-12-04)

`npm run kryptospace:outcomes` scores a forward claim only when a person is named, the subject
is in the verb's own window, and Yahoo has a price. That is **25 claims**. One altcoin-basket
claim has no price, and PEPE on 2023-04-24 had no price series yet, so **24** are scored. The
other **122** forward claims have no person and are not scored to anyone — pooling them would
be an episode score, which this source does not publish.

The entry is the close on the publisher's date. The YouTube live date is not in the catalog, so
it is not used. Horizons are +7 and +30 calendar days. Crypto has a Saturday bar, so the week
is a crypto week; SPY snaps to the previous session.

| | n | 1w hit | same call on SPY | excess vs SPY | 95 % CI |
|---|---|---|---|---|---|
| pooled named people | 24 | 54.2 % | 75.0 % | **+0.06 %** | [−3.0 %, +3.1 %] |
| Petr Lukáč | 13 | 53.8 % | 69.2 % | −0.25 % | [−5.5 %, +5.0 %] |
| the other five people | 1–3 each | — | — | the interval is the sample | — |

**The interval straddles zero.** That is the same honest result the other sources give, on a
sample that is too small to say more. At one month the pool is 37.5 % against SPY at 54.2 %,
excess −0.94 %. A call on bitcoin has zero excess against BTC by construction; the comparison
that means something is against SPY.

Six of the 24 are from a Bybit-tagged episode (included, and reported apart): 1w excess +2.1 %
[−0.4 %, +4.6 %]. No founder interview is in the scored set. The caption-model tier (17) and
the solo tier (7) both straddle zero.

## Speaker attribution — measured (first 23 transcripts, 2026-12-03)

The caption route can only attribute part of what is said, and it cannot attribute the
older two-person episodes at all. Measured on the first 23 caption transcripts:

| share of all transcript text | method |
|---|---|
| 9% | `solo_format` (news digest, intro), attributed to the host |
| 19% | `solo_inferred` (host-only episode, no sign of a second voice), attributed to the host |
| 17% | turn model (with style features) |
| **29%** | **`no_turn_markers`: two-person episodes whose captions carry no `>>`** |
| **20%** | **`unnamed_voice`: a voice nobody named** |
| 7% | uncertain (posterior below 0.8) |

**Older captions carry no `>>` at all**: zero in every episode from 2022 to early 2023,
90–210 in the 2026 ones. On those episodes only Deepgram's diarization can say who spoke.

Leave-one-anchor-out accuracy (each anchored turn hidden and re-predicted): **92% (12 of
13) on evidence alone, 81% (13 of 16) with the learned style.** The sample is small (35
anchors) and will be re-measured on the full caption corpus.

### The rules, and the failures that made them

- **A cough given its own turn** (`>> [odkašlání] >>`, PIVOT #369) flipped every later
  turn under a plain alternation rule. The caption model is therefore probabilistic: a
  `>>` is a probable change of voice, uninformative around non-speech tags, and a conflict
  is resolved at the least trustworthy boundary.
- **"Davide" is two people.** It is Zábranský on PIVOT and Tilšer in his interview, so only
  the episode's own participants are candidates.
- **The guest's first name** comes from the host's introduction ("s Davidem Tillšerem"),
  matched to the catalog's surname within two edits. The vocative is the evidence a
  conversation carries most.
- **The captions mishear the host** as "Petr Lukáš", which is in his roster forms.

## Shared changes this source made (each measured)

- `src/transcript/transcriptNormalize.js`: **a stored Deepgram transcript normalized to zero
  segments** through `normalizeTranscript(body, body.provider)`, the path the runner uses.
  All 405 Deepgram files on disk were affected; the corpora only worked because the
  untracked segments cache still held the rows. Fixed by shape: now 0 normalize to nothing,
  and all 289 with a catalog row match its segment count. Also carries an optional
  `speaker` label (only when the provider gave one).
- `src/transcript/deepgramClient.js`: a per-call `diarize` option (OFF by default), and the
  HTTP `status` on failure, so an exhausted account stops a run.
- `src/media/httpDownload.js`: the AsymTrading downloader's `downloadTo`, moved verbatim
  (resume, stall clock, length check) and shared, not copied.
- `tools/whiteboard_worker.py`: recognises the feed and `@KryptoSpaceCZ`, so they can never
  fall through to the worker's `'revere'` default (an OCR channel).

## What is NOT built yet

1. **The Czech crypto claim reader.** Subjects (coin names are written lowercase in Czech:
   "nekupovat bitcoin"), direction vocabulary for speech ("předpokládám, že to spíš půjde
   dolů"), reported speech ("lidi říkají…"), and Monoszon's tense, conditional and regime
   rules. It will be calibrated on the full caption corpus with a hand-labelled precision
   sample.
2. **Outcomes per person**: `BTC-USD`-style symbols (a bare `BTC` on Yahoo is a Grayscale
   trust), a BTC baseline beside SPY, and crypto's 7-day week.
3. **A Deepgram top-up**, which per-person scoring of the older episodes and the HOPIUM
   panel depends on.
