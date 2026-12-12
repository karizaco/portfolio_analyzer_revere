---
paths:
  - "src/sevcik/**"
  - "src/t3live/**"
  - "src/benzinga/**"
  - "src/transcript/**"
  - "src/fundedmind/**"
  - "src/martinlukkt/**"
  - "src/tradecz/**"
  - "src/kryptospace/**"
  - "src/podcast/**"
  - "src/podcasts/**"
  - "src/komar/**"
  - "src/asym/**"
  - "tools/fetch*Transcript*.js"
  - "tools/fetchDeepgramBatch.js"
  - "tools/fetchSttBatch.js"
  - "tools/sttSmokeTest.js"
  - "tools/fetchTranscriptChunks.js"
  - "tools/extract*.js"
  - "tools/aggregate*.js"
  - "tools/analyze*Outcomes*.js"
  - "tools/survey*Names*.js"
  - "tools/auditConfirmedNames.js"
  - "config/ticker_names*.csv"
---

# Transcripts and signal extraction

- Every source's extractor runs through `src/transcript/extractRunner.js`, which ALWAYS replaces a
  video's rows, also with zero rows: a video whose calls went away must lose its old rows.
- `parser_version` moves with every change to what the extractor reads: the vocabulary, the rules
  and the names table.
- Czech patterns: JS `\b` and `\w` are ASCII even with the `/u` flag, so a pattern ending in a Czech
  letter never matches. Use `(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])` and `[\p{L}\p{N}]*`.
- `config/ticker_names_confirmed.csv` is a NAME table, never a symbol table: a name row's ticker must
  not become a confirmed symbol (that once turned the Czech corpus from 1,508 into 9,386 signals).
  A row is a claim used by three languages: check the word against every corpus before adding it,
  deny a collision by its exact form, and audit with `node tools/auditConfirmedNames.js`.
- A signal needs a ticker and keeps its evidence text; a price needs a role; a completed trade
  ("I sold some") is not a call; history and disclaimers are not calls.
- Captions first: they are free. Speech-to-text costs money and goes through `src/transcript/stt/`
  only (never a provider's API from a tool): the provider is `STT_PROVIDERS` / `--stt-provider`
  (Deepgram, Speechmatics, Gladia, AssemblyAI, Cloudflare), the `language` selects the acoustic
  model and is passed per call (Czech audio needs `cs`, English `en`), and no key is ever logged.
  When every provider is out of credit (`allExhausted`), stop the run; do not retry per video.
  Record the `provider` and `model` that made a transcript; a diarized run never uses Whisper.
- A video goes on a caption-less list only on YouTube's own "no captions" answer
  (`classifyMissingCaptions` in `tools/fetchSevcikTranscripts.js`), never after a failed request.
- Run a source's outcome tool before its aggregator: the aggregate embeds the outcomes.
- Background: `docs/infra/signal-extraction.md`, `docs/infra/confirmed-names.md`,
  `docs/infra/captions-and-transcripts.md`, `docs/infra/speech-to-text.md`, and the source's
  `docs/sources/<source>.md`.
