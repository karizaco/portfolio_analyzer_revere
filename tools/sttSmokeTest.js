'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Try every speech-to-text provider on the SAME short clip, side by side.
//
// WHY
//
// The providers' documentation leaves things only a real request can
// settle (src/transcript/stt/*.js marks them): Cloudflare's request size,
// nova-3 over Cloudflare's REST API, AssemblyAI's speaker labels in Czech,
// and what each provider answers when an account is out of credit. This
// runs one clip through each provider ON ITS OWN (no failover), so every
// provider's own answer is seen, and puts the results next to each other
// -- and next to an existing transcript of the same audio, when there is
// one.
//
// IT WRITES NOTHING IN THE REPOSITORY. The clip and every provider's
// segments go to a temp folder (printed at the end); the catalog and the
// transcript corpus are not touched. A key is never printed.
//
// IT COSTS MONEY: a 3-minute clip through five providers is a few cents.
//
// Usage:
//   node tools/sttSmokeTest.js --audio path/to/media.mp4 --language cs --seconds 180
//   node tools/sttSmokeTest.js --url https://.../episode.mp3 --language cs --diarize
//   node tools/sttSmokeTest.js --youtube UX1IRkmxIUo --start 600 --seconds 180 --language cs \
//     --compare data/video_pipeline/transcripts/UX1IRkmxIUo.json
//   node tools/sttSmokeTest.js ... --provider speechmatics,gladia --json

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { loadEnv } = require('../src/transcript/loadEnv');
const stt = require('../src/transcript/stt');
const { normalizeTranscript } = require('../src/transcript/transcriptNormalize');
const { downloadTo } = require('../src/media/httpDownload');
const { resolveFfmpegBin } = require('../src/video/ffmpegBin');

loadEnv();

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  audio: readFlag('--audio'),
  url: readFlag('--url'),
  youtube: readFlag('--youtube'),
  start: Number(readFlag('--start', '0')) || 0,
  seconds: Number(readFlag('--seconds', '180')) || 180,
  language: readFlag('--language', 'cs'),
  diarize: argv.includes('--diarize'),
  providers: readFlag('--provider'),
  compare: readFlag('--compare'),
  outDir: readFlag('--out-dir') || path.join(os.tmpdir(), `stt_smoke_${new Date().toISOString().replace(/[:.]/g, '-')}`),
  json: argv.includes('--json'),
};

/** Fetch the source media into the temp folder; returns its path. */
async function sourceMedia() {
  if (options.audio) {
    if (!fs.existsSync(options.audio)) throw new Error(`no such file: ${options.audio}`);
    return path.resolve(options.audio);
  }
  if (options.url) {
    const target = path.join(options.outDir, 'source.mp3');
    await downloadTo(options.url, target, { headers: { 'User-Agent': 'Mozilla/5.0 (stt-smoke-test)' } });
    return target;
  }
  if (options.youtube) {
    // ONE yt-dlp request for the audio of the clip's span only, with the
    // client the transcript fetcher uses.
    const end = options.start + options.seconds;
    const stem = path.join(options.outDir, 'source');
    const result = spawnSync(process.platform === 'win32' ? 'py' : 'python3', [
      '-3', '-m', 'yt_dlp', '--no-playlist', '-f', 'bestaudio/best',
      '--js-runtimes', 'node', '--extractor-args', 'youtube:player_client=visios', '--no-warnings',
      '--download-sections', `*${options.start}-${end}`,
      '-o', `${stem}.%(ext)s`, `https://www.youtube.com/watch?v=${options.youtube}`,
    ], { encoding: 'utf8' });
    const file = fs.readdirSync(options.outDir).find((name) => name.startsWith('source.'));
    if (!file) throw new Error(`yt-dlp fetched nothing: ${String(result.stderr || '').trim().split('\n').slice(-2).join(' ')}`);
    // The download already IS the clip.
    options.start = 0;
    return path.join(options.outDir, file);
  }
  throw new Error('give the audio: --audio FILE, --url URL or --youtube ID');
}

/** Cut the clip as the pipeline sends it: 16 kHz mono 48 kbps MP3. */
function cutClip(media) {
  const clip = path.join(options.outDir, 'clip.mp3');
  const result = spawnSync(resolveFfmpegBin(), [
    '-y', '-ss', String(options.start), '-t', String(options.seconds), '-i', media,
    '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', clip,
  ], { encoding: 'utf8' });
  if (result.status !== 0 || !fs.existsSync(clip)) {
    throw new Error(`ffmpeg could not cut the clip: ${String(result.stderr || '').trim().split('\n').slice(-2).join(' ')}`);
  }
  return clip;
}

/** The words of a text, for a rough agreement figure. */
function words(text) {
  return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Share of the reference's distinct words the candidate also has. */
function agreement(reference, candidate) {
  const want = new Set(words(reference));
  if (!want.size) return null;
  const got = new Set(words(candidate));
  let hit = 0;
  for (const word of want) if (got.has(word)) hit += 1;
  return Number((hit / want.size).toFixed(3));
}

/** The reference transcript's text over the clip's span, or ''. */
function referenceText(startSec) {
  if (!options.compare) return '';
  const body = JSON.parse(fs.readFileSync(options.compare, 'utf8'));
  const end = startSec + options.seconds;
  return normalizeTranscript(body)
    .filter((segment) => segment.end_sec > startSec && segment.start_sec < end)
    .map((segment) => segment.text)
    .join(' ');
}

async function main() {
  fs.mkdirSync(options.outDir, { recursive: true });
  const clipStart = options.start;
  const media = await sourceMedia();
  const clip = cutClip(media);
  const reference = referenceText(clipStart);

  const requested = options.providers ? stt.parseProviderList(options.providers) : [...stt.DEFAULT_ORDER];
  const rows = [];
  for (const name of requested) {
    const resolved = stt.resolveProviderChain({ requested: name, needDiarize: options.diarize, language: options.language });
    if (!resolved.chain.length) {
      rows.push({ provider: name, ok: false, skipped: resolved.skipped.map((s) => s.reason).join('; ') });
      continue;
    }
    const started = Date.now();
    // eslint-disable-next-line no-await-in-loop
    const result = await stt.transcribe(clip, {
      language: options.language,
      diarize: options.diarize,
      providers: name,
      state: stt.createRunState((line) => console.error(`[stt-smoke] ${line}`)),
      durationSec: options.seconds,
    });
    const row = {
      provider: name,
      ok: result.ok,
      model: result.model || '',
      seconds: Number(((Date.now() - started) / 1000).toFixed(1)),
    };
    if (result.ok) {
      const text = result.segments.map((segment) => segment.text).join(' ');
      row.segments = result.segments.length;
      row.words = words(text).length;
      row.speakers = new Set(result.segments.map((s) => s.speaker).filter((s) => s !== undefined)).size;
      row.agreement_with_reference = reference ? agreement(reference, text) : null;
      row.sample = text.slice(0, 160);
      fs.writeFileSync(path.join(options.outDir, `${name}.json`), JSON.stringify({
        provider: name, model: result.model, language: result.language, diarize: result.diarize, segments: result.segments,
      }, null, 2), 'utf8');
    } else {
      row.status = result.status || null;
      row.account_refused = Boolean(result.allExhausted);
      row.error = String(result.error || '').slice(0, 300);
    }
    rows.push(row);
  }

  if (options.json) {
    console.log(JSON.stringify({ clip, out_dir: options.outDir, language: options.language, diarize: options.diarize, reference_words: words(reference).length, rows }, null, 2));
    return;
  }
  console.log(`[stt-smoke] clip ${options.seconds}s, language=${options.language}, diarize=${options.diarize}`);
  if (reference) console.log(`[stt-smoke] reference: ${options.compare} (${words(reference).length} words over the clip)`);
  for (const row of rows) {
    if (row.skipped) {
      console.log(`  ${row.provider.padEnd(13)} skipped: ${row.skipped}`);
    } else if (row.ok) {
      console.log(`  ${row.provider.padEnd(13)} ok  ${row.model}  ${row.seconds}s  segments=${row.segments} words=${row.words}`
        + ` speakers=${row.speakers}${row.agreement_with_reference === null ? '' : ` agreement=${row.agreement_with_reference}`}`);
      console.log(`  ${''.padEnd(13)} "${row.sample}"`);
    } else {
      console.log(`  ${row.provider.padEnd(13)} FAILED${row.status ? ` (HTTP ${row.status})` : ''}${row.account_refused ? ' [account refused]' : ''}: ${row.error}`);
    }
  }
  console.log(`[stt-smoke] the clip and each provider's segments are in ${options.outDir}`);
}

main().catch((error) => {
  console.error(`[stt-smoke] failed: ${error && error.message ? error.message : error}`);
  process.exit(1);
});
