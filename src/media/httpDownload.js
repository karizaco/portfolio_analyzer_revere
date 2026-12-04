'use strict';

// Download one large file over HTTP, safely.
//
// WHY THIS IS A SHARED MODULE
//
// It was written for the AsymTrading video downloader
// (`tools/downloadAsymVideos.js`), where every rule below was found by a
// real failure. The KryptoSpace podcast needs the same download -- an MP3
// enclosure from a CDN -- and a second copy of this function would be the
// kind of copy that drifts: this repository has measured that happening
// to its transcript extractors. So it lives here, and both tools import
// it. The code is unchanged from the AsymTrading tool; only an optional
// `fetch` override was added, so a test can drive it without a network.
//
// FOUR THINGS THIS DOES THAT A PLAIN `fetch` DOES NOT
//
// 1. IT RESUMES. A partial file is continued with an HTTP Range request
//    rather than started again. A 271 MB download measured at 126 KB/s
//    takes 36 minutes, and a connection that dies at 90% must not throw
//    away 90% of it.
//
// 2. IT REPORTS PROGRESS. A download that prints nothing for 36 minutes
//    looks exactly like a freeze, and the only way to tell the two apart
//    is to print the bytes and the rate.
//
// 3. IT DETECTS A STALL. If no bytes arrive for STALL_MS, the request is
//    aborted and the error says so. A hung socket is otherwise
//    indistinguishable from a slow one.
//
// 4. IT CHECKS THE LENGTH. The response carries a Content-Length, and the
//    file has to end up that long. A body that ends early is a failure,
//    not a shorter file -- and a media probe alone would not notice,
//    because a truncated file still has a valid header.

const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');

/**
 * How often to report progress.
 *
 * A download that prints nothing for half an hour looks like a freeze,
 * and the only way to tell a slow download from a hung one is to say how
 * many bytes have arrived.
 */
const PROGRESS_MS = 5000;

/**
 * How long the connection may deliver NOTHING before the download is
 * called stalled.
 *
 * A slow link is fine; a link that has stopped is not, and without this
 * the two are indistinguishable.
 */
const STALL_MS = 90000;

/**
 * Download one file to disk, streaming it.
 *
 * The response is a web stream and the file can be hundreds of megabytes,
 * so it is piped rather than buffered: `arrayBuffer()` on a 645 MB video
 * would put 645 MB in memory.
 *
 * @param {string} url
 * @param {string} destination
 * @param {object} [options]
 * @param {boolean} [options.resume] - continue a partial file (default true)
 * @param {number} [options.stallMs] - abort after this long with no bytes
 * @param {(info: object) => void} [options.onProgress]
 * @param {Function} [options.fetch] - overrides the global fetch (tests)
 * @param {Record<string,string>} [options.headers] - extra request headers
 * @returns {Promise<{bytes: number, expected: number, resumed: boolean}>}
 */
async function downloadTo(url, destination, options = {}) {
  const stallMs = Number(options.stallMs) || STALL_MS;
  const fetchImpl = options.fetch || fetch;
  let offset = 0;
  if (options.resume !== false && fs.existsSync(destination)) {
    offset = fs.statSync(destination).size;
  }

  const headers = { ...(options.headers || {}), ...(offset > 0 ? { Range: `bytes=${offset}-` } : {}) };
  const response = await fetchImpl(url, { redirect: 'follow', headers });

  // A server that ignores the Range answers 200 with the WHOLE file, and
  // appending that to the partial file would corrupt it. So the response
  // code decides what happens: 206 means the range was honoured.
  const resumed = response.status === 206;
  if (offset > 0 && !resumed) {
    offset = 0;
  }
  if (!response.ok || !response.body) {
    throw new Error(`download failed: HTTP ${response.status}`);
  }

  // The total size of the file, from either header.
  const contentRange = response.headers.get('content-range') || '';
  const rangeTotal = /\/(\d+)\s*$/.exec(contentRange);
  const expected = rangeTotal
    ? Number(rangeTotal[1])
    : Number(response.headers.get('content-length') || 0) + offset;

  const sink = fs.createWriteStream(destination, { flags: resumed ? 'a' : 'w' });
  let written = offset;
  let lastTick = Date.now();
  let lastWritten = written;

  const reader = Readable.fromWeb(response.body);
  reader.on('data', (chunk) => {
    written += chunk.length;
    const now = Date.now();
    if (now - lastTick >= PROGRESS_MS) {
      const seconds = (now - lastTick) / 1000;
      const rate = (written - lastWritten) / seconds;
      if (options.onProgress) {
        options.onProgress({
          written,
          expected,
          rate,
          elapsedMs: now - lastTick,
        });
      }
      lastTick = now;
      lastWritten = written;
    }
  });

  // The stall detector.
  //
  // It used to be a timeout that each chunk "refreshed", which does not
  // work: refresh() on a timer that has been cleared does not restart it,
  // so the timer was dead after the first chunk and the detector could
  // never fire. It is now a CLOCK: the time of the last chunk is
  // remembered, and a periodic tick aborts the request when no chunk has
  // arrived for stallMs.
  const controller = new AbortController();
  let lastChunkAt = Date.now();
  reader.on('data', () => {
    lastChunkAt = Date.now();
  });
  const stallTimer = setInterval(() => {
    if (Date.now() - lastChunkAt > stallMs) controller.abort();
  }, Math.min(5000, stallMs));

  try {
    await pipeline(reader, sink, { signal: controller.signal });
  } catch (error) {
    clearInterval(stallTimer);
    if (error && error.name === 'AbortError') {
      throw new Error(`download stalled: no bytes for ${Math.round(stallMs / 1000)}s`);
    }
    throw error;
  }
  clearInterval(stallTimer);

  const bytes = fs.existsSync(destination) ? fs.statSync(destination).size : 0;
  if (expected > 0 && bytes !== expected) {
    throw new Error(`download incomplete: ${bytes} of ${expected} bytes`);
  }
  return { bytes, expected, resumed };
}

/**
 * The progress line: bytes arrived, bytes expected, and the rate.
 *
 * @param {string} prefix - e.g. "[asym-media] 20260101 asym_1"
 * @param {{written:number, expected:number, rate:number}} info
 * @returns {string}
 */
function progressLine(prefix, info) {
  const mb = (value) => (value / 1e6).toFixed(1);
  const pct = info.expected ? ` (${((info.written / info.expected) * 100).toFixed(0)}%)` : '';
  return `${prefix} ${mb(info.written)}/${mb(info.expected)} MB${pct}`
    + ` at ${(info.rate / 1e6).toFixed(2)} MB/s`;
}

module.exports = {
  PROGRESS_MS,
  STALL_MS,
  downloadTo,
  progressLine,
};
