---
paths:
  - "tools/download*.js"
  - "tools/redownload*.js"
  - "tools/retryOneDownload.js"
  - "tools/mediaRoot.js"
  - "tools/mediaVideoId.js"
  - "tools/*Media*.js"
  - "tools/prune*.js"
  - "tools/*720p*.js"
  - "tools/resetLostVideoRows.py"
  - "tools/inventoryLostVideos.py"
  - "tools/ledgerStatus.js"
  - "tools/reportPartialDownloads.py"
  - "tools/listOcrTargets.js"
  - "src/video/downloadCandidates.js"
  - "src/video/mediaRoots.js"
  - "src/video/known720pOnly.js"
  - "data/_lost_videos_ledger.json"
---

# Downloads and the media folders

- Every media tool resolves its folders through `mediaDirs()` (`tools/mediaRoot.js`), first match
  wins: `--media-root` → `MEDIA_ROOT` → `D:/projects/portfolio_analyzer_revere_media` if it exists →
  the machine's `data/video_pipeline/media_roots.json` → that default anyway. The configured folders
  are always searched. A new tool uses it; nothing hardcodes a drive.
- Resolution is checked with `ffprobe`, by height within ±4 px, never by file size or exact size.
- The format ladder decides a failed 1080p download (`--list-formats`): no format 137 → the video
  really has no 1080p, so 720p is right; 137 present → throttling, so requeue it and never take the
  720p copy. `tools/redownloadLostQmg.js` implements this.
- `src/video/known720pOnly.js` grows only after `--list-formats` shows nothing above 720p AND the user
  approves; never from an error message.
- `data/_lost_videos_ledger.json` decides what is still missing, not the live `download_path` (a
  reset clears it). Reset rows with `tools/resetLostVideoRows.py`, which writes a restore manifest.
- `.part` files are reported, never deleted (`tools/reportPartialDownloads.py`); match both id forms,
  because ids can start with an underscore.
- Keep 20 GB free on any disk you write to (the user's floor; `checkFreeSpace` in
  `tools/qmg_scan_daemon_support.js`).
- Background: `docs/infra/media-and-downloads.md`, `docs/infra/youtube.md`, `docs/media-roots.md`.
