# KryptoSpace (a Czech crypto podcast)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/kryptospace-source.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9683-9738 (6858bf3) -->
## The KryptoSpace source -- a Czech crypto PODCAST (2026-12-03)

The project's first podcast. Full plan, measurements and status are in
`docs/kryptospace-source.md`. **The user's rules:** RSS then Deepgram;
ALWAYS fetch the YouTube captions too (the fallback when the Deepgram
account is exhausted); **every score is PER PERSON**, never per episode;
founder and partner interviews are INCLUDED (tagged, never quarantined);
be careful with YouTube throttling.

**THE FEED IS COMPLETE.** 369 episodes, `itunes:episode` 1–370 with only
#367 missing, 182 h of MP3, stable GUIDs. The catalog id is
`kryptospace_<uuid>` -- the GUID carries a dot and a slash, and the
transcript runner only registers `^[\w-]{6,}\.json$`.

**TWO TRANSCRIPT ROUTES, AND DEEPGRAM WINS.** `<id>.json` is the Deepgram
transcript (diarized, every segment with a `speaker`); `<id>.captions.json`
is the YouTube fallback, registered in `video_transcripts` only when
Deepgram has not run. `kryptospace_episodes.primary_provider` says which.
**On 2026-12-03 the Deepgram account answered HTTP 402** ("not enough
credits") -- the tool stops the whole run on 401/402/403, because that is
the account and not the episode.

**OLDER CAPTIONS CARRY NO ">>" TURN MARKERS AT ALL** (zero in every episode
from 2022 to early 2023; 90–210 in the 2026 ones). So a one-turn caption
transcript says nothing about how many people spoke, and it is given to the
host ONLY for a format that is solo (the news digest, the intro). A
two-person episode with no markers is `no_turn_markers` -- unattributed --
and only Deepgram's diarization can attribute it.

**A CALL SCORED TO THE WRONG PERSON IS WORSE THAN A CALL SCORED TO NO ONE.**
The caption attribution is a hidden-Markov model over turns (a `>>` is a
PROBABLE change of voice; a cough given its own turn flipped every later
turn under plain alternation), it only attributes a turn at posterior
≥ 0.8, and its accuracy is MEASURED by hiding each anchored turn in turn
(`node tools/measureKryptospaceSpeakers.js`). "Davide" is two different
people in two episodes, so only the episode's own participants are
candidates.

**YOUTUBE: ONE REQUEST PER VIDEO, AND STOP ON THE FIRST SIGN.** The caption
fetcher asks for `cs-orig` only (asking for `cs` too downloads a second,
identical track), waits 45–75 s between requests, refuses to start beside
another yt-dlp process or within an hour of a recorded throttle, and does
NOT silence yt-dlp's warnings -- "has no automatic captions" is printed
also when a missing PO token WITHHELD the captions (measured on this
channel's newest upload), and that is a failed request, not an absence.
Its throttle pattern deliberately avoids the shared bare `429\b`, which
matches a subtitle download line such as "429.12KiB".

**THE STORED-DEEPGRAM BUG, fixed in the shared normalizer.**
`normalizeTranscript(body, 'deepgram')` on a STORED transcript (`segments`,
no `results`) returned an EMPTY list -- and that is the path
`registerDiskTranscripts` and `loadSegments` take. All 405 Deepgram files
on disk normalized to nothing; the corpora worked only because the
untracked segments cache still held the rows. The shape now decides.
Pinned by `test/kryptospaceCatalog.test.js`.
