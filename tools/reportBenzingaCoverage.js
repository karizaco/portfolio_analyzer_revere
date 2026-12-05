'use strict';

// Current Benzinga catalog coverage, with unknown caption state kept distinct
// from a confirmed absence of tracks.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { classifyBenzingaVideo } = require('../src/benzinga/contentFilter');

const ROOT = path.resolve(__dirname, '..');
const dbPath = path.resolve(process.argv[2] || path.join(ROOT, 'data/video_pipeline/state.sqlite'));
const outPath = path.join(ROOT, 'data/catalog_flat/benzinga_coverage.json');
const db = new DatabaseSync(dbPath, { readOnly: true });
const captionTable = Boolean(db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='video_caption_availability'",
).get());
const dateResolutionTable = Boolean(db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='video_date_resolution'",
).get());
const dateResolution = dateResolutionTable
  ? Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM video_date_resolution GROUP BY status').all().map((row) => [row.status, row.n]))
  : {};

const listingFacts = new Map();
for (const row of db.prepare(`
  SELECT video_id, duration_sec, live_status, listing_kind
  FROM video_listing_entries WHERE channel='benzinga'
`).all()) {
  const old = listingFacts.get(row.video_id);
  if (!old || (row.duration_sec || 0) > (old.duration_sec || 0)) listingFacts.set(row.video_id, row);
}

const videos = db.prepare(`
  SELECT v.video_id, v.title, v.upload_date, v.download_path,
         COALESCE(t.provider, '') AS transcript_provider,
         COALESCE(t.segment_count, v.transcript_segment_count, 0) AS transcript_segments,
         ${captionTable ? "COALESCE(c.status, 'unknown')" : "'unknown'"} AS caption_status,
         ${captionTable ? "COALESCE(c.track_count, 0)" : '0'} AS caption_tracks,
         ${captionTable ? "COALESCE(c.languages_json, '[]')" : "'[]'"} AS caption_languages,
         ${captionTable ? "COALESCE(c.checked_at, '')" : "''"} AS caption_checked_at
  FROM videos v
  LEFT JOIN video_transcripts t ON t.video_id=v.video_id
  ${captionTable ? 'LEFT JOIN video_caption_availability c ON c.video_id=v.video_id' : ''}
  WHERE v.channel='benzinga'
`).all();
db.close();

const byShow = {};
const byListingKind = {};
const counts = {
  total: videos.length,
  dated: 0, undated: 0, downloaded: 0, transcript: 0,
  caption_available: 0, caption_unavailable: 0, caption_refused: 0,
  caption_error: 0, caption_unknown: 0,
};
const providers = {};
for (const video of videos) {
  const fact = listingFacts.get(video.video_id) || {};
  const show = classifyBenzingaVideo({ title: video.title || '', ...fact }).show;
  const bucket = byShow[show] ||= { total: 0, dated: 0, undated: 0, captions_available: 0, captions_unavailable: 0, caption_unknown: 0, transcripts: 0 };
  bucket.total += 1;
  if (video.upload_date) { counts.dated += 1; bucket.dated += 1; }
  else { counts.undated += 1; bucket.undated += 1; }
  if (video.download_path) counts.downloaded += 1;
  if (video.transcript_provider || video.transcript_segments > 0) {
    counts.transcript += 1; bucket.transcripts += 1;
    if (video.transcript_provider) providers[video.transcript_provider] = (providers[video.transcript_provider] || 0) + 1;
  }
  if (video.caption_status === 'available') { counts.caption_available += 1; bucket.captions_available += 1; }
  else if (video.caption_status === 'unavailable') { counts.caption_unavailable += 1; bucket.captions_unavailable += 1; }
  else if (video.caption_status === 'refused') counts.caption_refused += 1;
  else if (video.caption_status === 'error') counts.caption_error += 1;
  else { counts.caption_unknown += 1; bucket.caption_unknown += 1; }
  const kind = fact.listing_kind || 'unknown';
  byListingKind[kind] = (byListingKind[kind] || 0) + 1;
}

const report = {
  generated_at: new Date().toISOString(),
  database: path.relative(ROOT, dbPath).replace(/\\/g, '/'),
  caption_schema_available: captionTable,
  date_resolution_schema_available: dateResolutionTable,
  counts,
  date_resolution_outcomes: dateResolution,
  transcript_providers: providers,
  by_listing_kind: byListingKind,
  by_show: byShow,
  notes: [
    'Caption unknown means no successful caption-availability probe has been stored; it does not mean no captions exist.',
    'Caption unavailable means YouTube explicitly reported no subtitle tracks.',
    'Caption refused and caption error remain separate from unavailable.',
  ],
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ...report, out: path.relative(ROOT, outPath).replace(/\\/g, '/') }, null, 2));
