'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readFlag: readFlagFrom } = require('../src/io/readFlags');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { loadSevcikLexicon } = require('../src/sevcik/lexicon');
const { PAVELHALA_CHANNEL } = require('../src/pavelhala/channel');
const { PARSER_VERSION, extractPavelHalaSignals } = require('../src/pavelhala/signalExtractor');
const { attachSegments, runExtraction } = require('../src/transcript/extractRunner');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const argv = process.argv.slice(2);
const options = {
  limit: Number(readFlagFrom(argv, '--limit')) || 0,
  videoId: readFlagFrom(argv, '--video-id') || '',
  json: argv.includes('--json'),
  dryRun: argv.includes('--dry-run'),
};

function main() {
  if (!fs.existsSync(DB_PATH)) throw new Error(`No SQLite at ${DB_PATH}; run the catalog command first`);
  const lexicon = loadSevcikLexicon();
  const db = new DatabaseSync(DB_PATH);
  try {
    attachDerived(db);
    db.exec('PRAGMA busy_timeout = 30000');
    db.exec(fs.readFileSync(path.join(ROOT, 'data', 'db', 'schema.sql'), 'utf8'));
    attachSegments(db);

    const perVideo = [];
    const result = runExtraction(db, {
      channel: PAVELHALA_CHANNEL,
      videoId: options.videoId,
      limit: options.limit,
      dryRun: options.dryRun,
      parserVersion: PARSER_VERSION,
      label: 'pavelhala-signals',
      extract: (segments, video) => extractPavelHalaSignals({ segments, video, lexicon }),
      onVideo: (video, signals, segments) => {
        perVideo.push({
          video_id: video.video_id,
          upload_date: video.upload_date,
          title: video.title,
          provider: video.provider,
          segments: segments.length,
          signals: signals.length,
          tickers: [...new Set(signals.map((signal) => signal.ticker))].sort(),
        });
        console.log(`[pavelhala-signals] ${video.video_id} ${video.upload_date} `
          + `${segments.length} segments -> ${signals.length} signal(s)`
          + `${signals.length ? ` (${[...new Set(signals.map((signal) => signal.ticker))].join(' ')})` : ''}`);
      },
    });

    const summary = {
      videos: result.videos,
      signals: result.signals,
      parser_version: PARSER_VERSION,
      dry_run: options.dryRun,
      per_video: perVideo,
    };
    if (options.json) console.log(JSON.stringify(summary, null, 2));
    else console.log(`[pavelhala-signals] done: ${result.signals} signal(s) from ${result.videos} video(s)`);
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[pavelhala-signals] failed: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 1;
  }
}

module.exports = { main };
