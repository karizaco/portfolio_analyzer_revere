# YouTube: clients, cookies, throttling and rate limits

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/infra/media-and-downloads.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 42-148 (6858bf3) -->
### YouTube cookie sessions expire

YouTube session cookies in `youtube_cookies.txt` expire and become 0-byte files. When downloads fail with `"does not look like a Netscape format cookies file"`, re-export fresh cookies from Firefox Cookie-Editor and convert to Netscape format.

### YouTube downloads: use the visionOS client, not `tv`

Bot protection blocks the `tv` client even with valid cookies — it returns "Video unavailable" for ALL videos regardless of whether they exist. The visionOS (Apple Vision Pro API) client bypasses this.

**Always use these flags together:**
```bash
--extractor-args "youtube:player_client=visionos" --js-runtimes node
```

`--js-runtimes node` is required — without it, yt-dlp cannot execute the visionos player extraction and falls back to storyboard-only (no video). The `tv` client does not need the JS runtime, which is why it seemed to work until the bot-block kicked in.

**The client was renamed.** Older yt-dlp builds call it `visios`; builds from 2026.08 call it
`visionos` and print `Skipping unsupported client "visios"` for the old name. Always
check which name your build accepts:

```bash
py -3 -c "import yt_dlp.extractor.youtube._video as v; print(list(v.INNERTUBE_CLIENTS.keys()))"
```

`tools/downloadQmg1080p.js` probes this at runtime, so it works on either build.

**What fails:**
- `tv` client → "Video unavailable" (bot protection)
- `android` client → SABR-only formats, no MP4 streams
- `web_safari` client → "Video unavailable" (bot protection)

**What works:** `visionos` with `--js-runtimes node`

### Bot protection symptoms and diagnosis

| Symptom | yt-dlp message | Actual cause |
|---------|----------------|--------------|
| All videos return unavailable | `"Video unavailable"` | Bot protection on `tv` client — switch to `visionos` |
| Page needs reload | `"The page needs to be reloaded."` | Heavy bot/captcha — try again later |
| SABR formats only | `"Some formats have been skipped"` + no MP4 URLs | `android` client — switch to `visionos` |
| No JS runtime | `"No supported JavaScript runtime could be found"` | yt-dlp can't extract visionos without `--js-runtimes node` |
| Client name rejected | `"Skipping unsupported client \"visios\""` | yt-dlp build is new enough to want `visionos` |
| Cookie file error | `"does not look like a Netscape format"` | Cookie SID/`__Secure-3PSID` expired or malformed |
| Rate-limited | `"rate-limited by YouTube for up to an hour"` | Too many rapid requests — pause 30–60 min before retrying |

**Never assume a video is truly unavailable** just because yt-dlp returns "Video unavailable" — the `tv` client is almost always bot-blocked. Test with `visionos` before concluding a video is gone.

### YouTube rate-limiting

Running too many yt-dlp requests in rapid succession (catalog refresh, batch downloads) triggers YouTube rate-limiting:
```
ERROR: [youtube] VIDEO_ID: This content isn't available, try again later.
The current session has been rate-limited by YouTube for up to an hour.
```
- **Catalog refresh** is the biggest offender — one yt-dlp invocation per video with no built-in delay.
- **Batch downloads** with `--limit 200` are safer because each download takes 20–60s, naturally spacing requests.
- If rate-limited: **stop all YouTube activity for 30–60 minutes** before retrying.
- Do NOT run catalog refresh and batch downloads concurrently — they compete for the same rate-limit budget.
- The `--sleep-requests` yt-dlp flag does NOT help for catalog refresh (it runs a separate invocation per video).

### YouTube throttling: "age restriction" and "format not available"

**"Sign in to confirm your age" = a GENUINE age gate, not throttling.** An age
restriction needs a **logged-in, age-verified cookie session** — a fresh anonymous
cookie export will not help, and no amount of waiting will either. See
"Genuine age restrictions need a LOGGED-IN cookie session" below for the full
diagnostic; that section supersedes the older rule in this file.

**"Requested format is not available" = two different situations:**

| Situation | Cause | Action |
|---|---|---|
| On the known 720p-only videos (54 ids in `src/video/known720pOnly.js`) | Video genuinely has no 1080p upload | Download 720p (format 136) — these IDs are hardcoded |
| On any other video | YouTube THROTTLING — lying to block you | Do NOT download 720p. Leave in errored. Retry later with fresh cookies. |

**The known 720p-only video IDs live in `src/video/known720pOnly.js` (54). Do not add to that list from an error.** Fifteen were added on 2026-11-18 only after `--list-formats` showed no video format above 720p, and only with explicit approval. The original 39:

```
0Ew3DImAZlw, 1QtMVbPrKUw, 1X0J9XbF7I4, 3328puCDrks, 3w5BmkbsJpo,
4UWLcS4-lbI, 6XgAT5LW9Ks, 8uyENUhiW1c, AAs9-ZO33eA, A_0Sj3Hi9Jw,
Ab6bXsSfweo, Ax5a_ouJMKU, B1TCCDizExQ, BqGwSzbGS10, D4pnSkaFVb8,
FN20YOH_XRM, FcXJZ3Y98YU, MFew0xR3iv0, MSVE_HaH0qo, NDCSRLjr1-g,
Nlc2r-uz6Gg, O333thFuU40, PvL5_kwE0fI, R7nACKgTydc, SZ0QELUoCJ4,
SrIGW4fvzFE, UG1vfP9hCH0, UmAdr1cM3RY, V5ETDZgbnOs, gqzntxo4DdI,
jtyYLDlgdbE, l2olCkDuHGo, n8SWEpUNylE, o3IoaGLCxz4, oRX7YeTLdRg,
pomzmadhQV0, sUU3mXKLgok, ttKgeB-cZbY, u84s3-ehrw4
```

**Rule: NEVER add new IDs to that list based on "format unavailable" errors.** That error on a new video = throttling, not a signal to download 720p. A `--list-formats` check after a network change, plus explicit approval, is what justified the 2026-11-18 additions.

**480p/360p = never, under any circumstance.**

### Always check the catalog before answering video questions

When the user asks about new/undownloaded videos, **always run a fresh catalog fetch first** — never trust the local SQLite as current. Steps:

```bash
# Check for new uploads
python tools/whiteboard_worker.py catalog --channel <name> --source-url <url> --limit 5

# Then query SQLite for undownloaded rows
SELECT video_id, upload_date, title FROM videos
WHERE channel='<name>' AND (download_path IS NULL OR download_path = '')
ORDER BY upload_date DESC
```

Local SQLite is a snapshot — it changes daily as new uploads appear on YouTube.

<!-- moved verbatim from CLAUDE.md lines 160-163 (6858bf3) -->
### Video ID leading underscore bug

QMG video IDs can start with `_` (e.g. `_9o5_4iZ0zjI`). yt-dlp may truncate these. The download script handles this by using the full ID directly. If you see files named `_9o5_4iZ0zj` (truncated), rename with the full ID and update SQLite.
