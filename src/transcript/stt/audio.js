'use strict';

// The audio side of speech-to-text: extract a video's audio once, measure
// it, and cut it into pieces for the providers that cannot take a long file.
//
// THE FORMAT
//
// MP3, 16 kHz, mono, 48 kbps. Every provider in `providers.js` accepts MP3,
// 16 kHz is what the providers recommend for speech, and at 48 kbps a
// three-hour stream is about 65 MB -- small enough to upload anywhere.
//
// WHY CHUNKS
//
// Two providers have a ceiling: Gladia refuses a file over 135 minutes, and
// Cloudflare's Workers AI documents no size limit for its Whisper model while
// its own tutorial cuts the audio to keep each request small. A chunk is cut
// with `-c copy` (no re-encode, so it is fast and loses nothing), and each
// chunk remembers where in the original it starts, so the timestamps can be
// put back on the original's clock.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { resolveFfmpegBin, resolveFfprobeBin } = require('../../video/ffmpegBin');

/**
 * Extract the audio track of a video as a 16 kHz mono MP3.
 *
 * @param {string} videoPath - the source video
 * @param {string} audioPath - where to write the audio
 * @param {object} [options]
 * @param {string} [options.ffmpegBin]
 * @param {number} [options.timeoutMs]
 * @returns {{ok: boolean, path: string, error?: string}}
 */
function extractAudio(videoPath, audioPath, options = {}) {
  const ffmpegBin = options.ffmpegBin || resolveFfmpegBin();
  fs.mkdirSync(path.dirname(audioPath), { recursive: true });

  const result = spawnSync(ffmpegBin, [
    '-y',
    '-i', videoPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-b:a', '48k',
    audioPath,
  ], { encoding: 'utf8', timeout: options.timeoutMs || 30 * 60 * 1000 });

  if (result.error) {
    return { ok: false, path: audioPath, error: result.error.message };
  }
  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim().split('\n').slice(-3).join(' ');
    return { ok: false, path: audioPath, error: stderr || `ffmpeg exited ${result.status}` };
  }
  if (!fs.existsSync(audioPath) || fs.statSync(audioPath).size === 0) {
    return { ok: false, path: audioPath, error: 'ffmpeg produced no audio' };
  }
  return { ok: true, path: audioPath };
}

/**
 * An audio file's length in seconds, or null when it cannot be measured.
 *
 * ffprobe is optional in the project (`resolveFfprobeBin` returns null when
 * it is missing), so a null here is "unknown", never "zero".
 *
 * @param {string} audioPath
 * @param {object} [options]
 * @param {string} [options.ffprobeBin]
 * @returns {number|null}
 */
function probeDurationSec(audioPath, options = {}) {
  const ffprobe = options.ffprobeBin || resolveFfprobeBin();
  if (!ffprobe || !fs.existsSync(audioPath)) return null;
  const result = spawnSync(ffprobe, [
    '-v', 'quiet',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    audioPath,
  ], { encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0) return null;
  const seconds = Number(String(result.stdout || '').trim());
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/**
 * Cut an audio file into pieces of at most `chunkSeconds`.
 *
 * The pieces are written next to each other in `outDir` and returned in
 * order, each with the second of the ORIGINAL at which it starts. MP3 frames
 * are about 26 ms long, so a cut lands within a frame of the asked-for time;
 * the offsets are measured from the pieces themselves (their real
 * durations, summed), not assumed, so that error does not accumulate over a
 * three-hour stream.
 *
 * @param {string} audioPath
 * @param {number} chunkSeconds
 * @param {object} [options]
 * @param {string} [options.outDir] - default: a sibling directory of the audio
 * @param {string} [options.ffmpegBin]
 * @param {string} [options.ffprobeBin]
 * @returns {{ok: boolean, chunks?: Array<{path: string, offsetSec: number}>, error?: string}}
 */
function splitAudio(audioPath, chunkSeconds, options = {}) {
  const seconds = Math.max(30, Math.floor(Number(chunkSeconds) || 0));
  const outDir = options.outDir
    || path.join(path.dirname(audioPath), `${path.basename(audioPath, path.extname(audioPath))}.chunks`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const ffmpegBin = options.ffmpegBin || resolveFfmpegBin();
  const pattern = path.join(outDir, 'part%04d.mp3');
  const result = spawnSync(ffmpegBin, [
    '-y',
    '-i', audioPath,
    '-f', 'segment',
    '-segment_time', String(seconds),
    '-c', 'copy',
    '-reset_timestamps', '1',
    pattern,
  ], { encoding: 'utf8', timeout: 30 * 60 * 1000 });
  if (result.error) return { ok: false, error: result.error.message };
  if (result.status !== 0) {
    const stderr = String(result.stderr || '').trim().split('\n').slice(-3).join(' ');
    return { ok: false, error: stderr || `ffmpeg exited ${result.status}` };
  }

  const files = fs.readdirSync(outDir).filter((name) => /^part\d{4}\.mp3$/.test(name)).sort();
  if (!files.length) return { ok: false, error: 'ffmpeg produced no chunks' };

  const chunks = [];
  let offset = 0;
  for (const name of files) {
    const file = path.join(outDir, name);
    chunks.push({ path: file, offsetSec: Number(offset.toFixed(3)) });
    const duration = probeDurationSec(file, options);
    // Without ffprobe the nominal length is the best there is; the last
    // chunk's length never matters, because nothing comes after it.
    offset += duration === null ? seconds : duration;
  }
  return { ok: true, chunks, dir: outDir };
}

/**
 * Remove the pieces `splitAudio` wrote.
 *
 * @param {{dir?: string}} split
 */
function removeChunks(split) {
  if (split && split.dir) fs.rmSync(split.dir, { recursive: true, force: true });
}

module.exports = {
  extractAudio,
  probeDurationSec,
  removeChunks,
  splitAudio,
};
