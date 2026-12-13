# Speech-to-text: the providers, the chain, and what each one needs

> Written 2026-12-12, when the project stopped depending on Deepgram alone. The provider facts below
> were read from each provider's own documentation that day; the ones marked **unverified** are
> settled only by a real request (`tools/sttSmokeTest.js`). Prices and limits change: re-read the
> provider's page before quoting one. Index: `docs/README.md`.

## Why there is more than one provider

Every audio source without captions went to Deepgram, and when its accounts answered HTTP 402
(2026-12-03 KryptoSpace, 2026-12-08 TradeCZ, 2026-12-11 McCullough) every one of them stopped. The
transcription is now asked of `src/transcript/stt/` (`transcribe()`), and the provider is
configuration: a provider that is down or out of credit is a line in `.env`, not a change to a tool.

YouTube's captions stay FIRST wherever a source has them: they are free and the audio never leaves
the machine. Speech-to-text is the fallback (Sevcik, T3Live, Benzinga, MartinLukkt, TradeCZ,
FundedMind) or the only route (KryptoSpace's diarized route, the podcasts, Komar, AsymTrading).

## The chain

- **Order**: `STT_PROVIDERS` in `.env` (comma-separated), or a tool's `--stt-provider` for one run.
  Unset, it is `deepgram,assemblyai,speechmatics,gladia,cloudflare`. An unknown name is an error.
- **A provider with no key is skipped**, so listing one costs nothing until it has a key.
- **Accounts**: every provider takes several, tried in order: `P_API_KEY`, `P_API_KEY_2` ..
  `P_API_KEY_9`, or a comma-separated `P_API_KEYS` (Cloudflare pairs `CLOUDFLARE_API_TOKEN_n` with
  `CLOUDFLARE_ACCOUNT_ID_n`). A key is named by its variable in every log line, never printed.
- **What moves the file on**:

| what happened | what the chain does |
| --- | --- |
| the transcript came back | it is returned with `provider` and `model` |
| an account refused (credit, key) | the next account; when all refused, the provider is exhausted for the run, and the next provider |
| the service failed (5xx, 429, timeout, transport) after its own retries | the next provider, for this file only |
| the request was refused (400/422, a rejected job) | this file fails; no other provider is paid for the same audio |
| every provider exhausted, or none configured | `allExhausted`: the tool STOPS the run |

- **Diarized runs** (KryptoSpace, the podcasts) leave out what cannot label speakers (Cloudflare's
  Whisper). With no provider left, the run stops and says why.
- **The catalog**: `video_transcripts.provider` accepts every provider from catalog migration 12
  (`tools/whiteboard_worker.py`). A tool checks the catalog BEFORE uploading anything
  (`src/transcript/stt/catalogProviders.js`); on a catalog that predates it, run
  `node tools/runWhiteboardWorker.js init` once.

## What each provider is (read 2026-12-12)

| | Deepgram | Speechmatics | Gladia | AssemblyAI | Cloudflare Workers AI |
| --- | --- | --- | --- | --- | --- |
| request | one POST, raw MP3 | multipart job (`config` + `data_file`), poll, fetch `json-v2` | upload, create job, poll | upload raw bytes, create transcript, poll | one POST per chunk, base64 audio in JSON |
| key header | `Token` | `Bearer` (key bound to its region, default `eu1`) | `x-gladia-key` | `authorization` (no Bearer) | `Bearer` token + account id |
| Czech | `cs`, nova-2 | `cs`, `standard`/`enhanced` (melia-1 takes no vocabulary) | `cs` on `solaria-1` only | `cs` on `universal-2` only | `cs` (Whisper) |
| speakers | yes | yes (`S1`, `UU` unknown) | yes | yes; Czech **unverified** | no (Whisper); `@cf/deepgram/nova-3` yes, **unverified** over REST |
| ticker terms | `keywords`/`keyterm` | `additional_vocab` (≤1000) | `custom_vocabulary` | `keyterms_prompt` (≤200 on universal-2) | `initial_prompt` text |
| length | — | upload < 1 GB | **≤ 135 min**: chunked at 130 min | ≤ 2.2 GB upload, ≤ 10 h | undocumented: chunked at 600 s |
| out of credit | 402 | undocumented: 401/402/403 treated as the account | undocumented: 401/402/403 or a credit/wallet message | "account balance is negative" (status undocumented); 401 key; 403 is a burst limit, NOT the account | free plan fails after 10,000 neurons a day (≈ 3.5 h of Whisper), until 00:00 UTC |
| price per audio hour | ≈ $0.26 (nova-2) | $0.45 standard, $0.75 enhanced; $100 free | €0.28 solaria-1; €50 free | ≈ $0.15 + $0.02 diarization + $0.05 terms; $50 free | ≈ $0.03 Whisper; nova-3 ≈ $0.31 |

The ticker terms are OFF unless a source passes them: a ticker list makes a model hear tickers in
ordinary speech (measured on Komar, `test/deepgramKeyterms.test.js`). Only Komar's `--keyterms`
sends them.

## The canonical result

`transcriptNormalize.js` turns each provider's response into
`{ start_sec, end_sec, text, confidence, speaker? }`:

- **Speechmatics**: the word and punctuation items are grouped into sentences (punctuation glued by
  `attaches_to`), one voice per segment.
- **Gladia / AssemblyAI**: the utterances (AssemblyAI's times are milliseconds).
- **Whisper**: its segments; `confidence` stays null (`avg_logprob` is not a word confidence).
- **Speakers** are numbered 0, 1, 2 in the order they first speak, whoever labelled them. `UU`
  (Speechmatics' unknown voice) keeps a label of its own. Chunked audio numbers each chunk's voices
  apart (`chunk × 1000 + label`): one voice in two chunks is two labels, never two voices in one.
- **A stored transcript** (`segments`) is read by its shape, whatever its `provider` says.

## The live check

Once a provider has a key, run one clip through every provider before using it on a corpus:

```bash
node tools/sttSmokeTest.js --youtube UX1IRkmxIUo --start 600 --seconds 180 --language cs \
  --compare data/video_pipeline/transcripts/UX1IRkmxIUo.json
node tools/sttSmokeTest.js --url <a KryptoSpace episode MP3> --seconds 180 --language cs --diarize
```

It writes only to a temp folder, prints each provider's segments, words, speakers and its word
agreement with the existing transcript, and shows every provider's own refusal. Record what it
settles here, with the date.

## Files

| file | what |
| --- | --- |
| `src/transcript/stt/index.js` | `transcribe()`, the chain, chunking |
| `src/transcript/stt/providers.js` | the registry, the order, `TRANSCRIPT_PROVIDERS` |
| `src/transcript/stt/{deepgram,speechmatics,gladia,assemblyai,cloudflare}.js` | one adapter each |
| `src/transcript/stt/keyPool.js`, `http.js`, `audio.js` | accounts, retries and polling, ffmpeg |
| `src/transcript/stt/catalogProviders.js` | the catalog check before a paid run |
| `tools/sttSmokeTest.js` | the side-by-side live check |
| `test/sttProviders.test.js`, `test/sttAdapters.test.js`, `test/sttNormalize.test.js`, `test/transcriptProviderMigration.test.js` | the tests (no network) |
