# Captions and transcripts: what a failed fetch means

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/infra/signal-extraction.md`, and `docs/infra/speech-to-text.md` for the paid
> transcription of what has no captions. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 2183-2249 (6858bf3) -->
## A failed caption fetch is NOT a video with no captions (2026-11-10)

The pipeline keeps a **caption-less list** per channel
(`data/catalog_flat/<channel>_no_captions.txt`) so a video with no caption
track is not re-requested on every pass. That list is a **BLACKLIST**: the
chunk runner filters it out of its pending set and never asks for the video
again.

**A wrong entry is therefore permanent, and it is expensive.** A video the
list wrongly excludes is not merely delayed — a later speech-to-text pass sends it
to a PAID transcription API for audio that YouTube will transcribe for free.

That is what happened to T3Live. Of **237** entries in
`data/catalog_flat/t3live_no_captions.txt`, **119 were wrong** — those
videos do have auto-captions and were fetched once during a bad window.
The tool reported every failure as "no captions", so the run's bad luck
became a permanent fact about the video.

**Two defects made it happen, and both are fixed:**

1. **The verdict was read from the wrong stream.** yt-dlp prints
   `[info] There are no subtitles for the requested languages` on
   **stdout**, and only its warnings on stderr. Reading stderr alone
   therefore classifies *every* genuinely absent caption track as a failed
   fetch — and, once the two were collapsed into one message, every failed
   fetch as an absent track.
2. **`--write-auto-subs` alone misses manual captions.** A video with
   hand-uploaded subtitles looks caption-less to a run that only asks for
   the automatic ones. Both flags are now passed.

**The rule, and it is the one that matters:** a video may be blacklisted
only on YouTube's own answer. `classifyMissingCaptions()`
(`tools/fetchSevcikTranscripts.js`) reports three things, and only the
first one is permanent:

| verdict | what it means | what to do |
|---|---|---|
| `no captions` | yt-dlp said the track is absent | blacklist it |
| `caption fetch failed (…)` | the REQUEST failed — bot check, cookie, network | retry, never blacklist |
| `rate limited (HTTP 429)` | the endpoint is throttling this IP | wait 30–60 min |

The blacklist entry now carries **the verdict that justified it**
(`id<TAB>reason`), so a reader can tell a video YouTube said has none from
one a run merely failed to fetch.

Pinned by `test/fetchCaptionClassification.test.js` — the verdicts, the
**stdout** reading (the case the first fix would have got backwards again),
and the fact that a failure's detail text can itself contain the phrase
"no captions" and must still not blacklist. `test/fetchTranscriptChunks.test.js`
pins the runner side: a failed fetch is never blacklisted, and an entry
carries its reason.

**Before trusting any caption-less list again, audit it.** The check is
cheap and it is the whole fix:

```bash
node -e "const fs=require('fs');const ids=[...new Set(fs.readFileSync('data/catalog_flat/t3live_no_captions.txt','utf8').split(/
?
/).map(s=>s.split('	')[0].trim()).filter(Boolean))];
let cap=0,stt=0,none=0;for(const id of ids){const f='data/video_pipeline/transcripts/'+id+'.json';
if(!fs.existsSync(f)){none++;continue;}try{const d=JSON.parse(fs.readFileSync(f,'utf8'));(d.provider==='youtube_auto'||d.provider==='manual')?cap++:stt++;}catch(e){none++;}}
console.log({unique:ids.length,nowHaveCaptions:cap,speechToText:stt,nothing:none});"
```

`nowHaveCaptions` above zero means the list holds entries the tool got
wrong.
