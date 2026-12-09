'use strict';

// Build a no-network worklist for the next Benzinga caption-availability
// survey. Only high-value shows are included; Shorts, interviews, earnings
// calls and other quarantined content remain visible in the coverage report.
const fs = require('node:fs');
const path = require('node:path');
process.removeAllListeners('warning');
process.on('warning', () => {});
const { DatabaseSync } = require('node:sqlite');
const { classifyBenzingaVideo } = require('../src/benzinga/contentFilter');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data/video_pipeline/state.sqlite');
const OUT = path.join(ROOT, 'data/catalog_flat/benzinga_caption_priority.tsv');
const TARGET_SHOWS = new Set([
  'premarket_playbook', 'the_drift', 'stock_in_play', 'explainer', 'market_update',
]);

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const hasCaptionTable = Boolean(db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='video_caption_availability'",
).get());
const rows = db.prepare(`
  SELECT v.video_id, v.title, v.upload_date,
         ${hasCaptionTable ? "COALESCE(c.status, 'unknown')" : "'unknown'"} AS caption_status,
         ${hasCaptionTable ? "COALESCE(c.checked_at, '')" : "''"} AS caption_checked_at,
         COALESCE(t.provider, '') AS transcript_provider,
         l.duration_sec, l.live_status, l.listing_kind
  FROM videos v
  LEFT JOIN video_listing_entries l ON l.video_id=v.video_id AND l.channel='benzinga'
  LEFT JOIN video_transcripts t ON t.video_id=v.video_id
  ${hasCaptionTable ? 'LEFT JOIN video_caption_availability c ON c.video_id=v.video_id' : ''}
  WHERE v.channel='benzinga'
  ORDER BY v.upload_date DESC, v.video_id
`).all();
db.close();

const videos = new Map();
const facts = new Map();
for (const row of rows) {
  if (!videos.has(row.video_id)) videos.set(row.video_id, row);
  const old = facts.get(row.video_id) || { duration_sec: null, live_status: '', listing_kind: '' };
  if (row.duration_sec !== null && (old.duration_sec === null || row.duration_sec > old.duration_sec)) old.duration_sec = row.duration_sec;
  if (row.live_status && row.live_status !== 'NA') old.live_status = row.live_status;
  if (row.listing_kind && row.listing_kind !== 'shorts') old.listing_kind = row.listing_kind;
  facts.set(row.video_id, old);
}

const chosen = new Map();
const byShow = {};
for (const row of videos.values()) {
  const listing = facts.get(row.video_id) || {};
  const classification = classifyBenzingaVideo({
    title: row.title || '', ...listing,
  });
  if (!TARGET_SHOWS.has(classification.show) || row.caption_status !== 'unknown') continue;
  if (row.transcript_provider) continue;
  // A video can have several listing rows; keep one canonical worklist row.
  chosen.set(row.video_id, {
    video_id: row.video_id,
    title: row.title || '',
    upload_date: row.upload_date || '',
    show: classification.show,
  });
}

const work = [...chosen.values()].sort((a, b) => a.show.localeCompare(b.show) || a.video_id.localeCompare(b.video_id));
for (const row of work) byShow[row.show] = (byShow[row.show] || 0) + 1;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, `${work.map((row) => `${row.video_id}\t${row.upload_date}\t${row.show}\t${row.title}`).join('\n')}\n`, 'utf8');
console.log(JSON.stringify({
  generated_at: new Date().toISOString(),
  network_requests: 0,
  target_shows: [...TARGET_SHOWS],
  videos_to_probe: work.length,
  by_show: byShow,
  out: path.relative(ROOT, OUT).replace(/\\/g, '/'),
}, null, 2));
