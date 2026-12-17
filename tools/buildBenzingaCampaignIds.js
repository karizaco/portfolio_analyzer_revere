'use strict';
// Build the id list for a transcript campaign: the allow-listed Benzinga
// shows, in the date range, minus the ones already transcribed.
//
// The list is written to data/catalog_flat/ so it can be inspected and
// resumed, and the ids are the ones the chunk runner takes.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { classifyBenzingaVideo } = require('../src/benzinga/contentFilter');

const argv = process.argv.slice(2);
const readFlag = (name, fallback = '') => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : (argv[i + 1] || fallback);
};
const FROM = readFlag('--from', '20230101');
const TO = readFlag('--to', '99999999');
const SHOWS = readFlag('--shows', 'premarket_playbook,the_drift,stock_in_play,market_update').split(',').map((s) => s.trim()).filter(Boolean);
const OUT = readFlag('--out', 'data/catalog_flat/benzinga_ids_calls.txt');
const INCLUDE_EXPLAINER = argv.includes('--include-explainer');

const db = new DatabaseSync('data/video_pipeline/state.sqlite', { readOnly: true });
const videos = db.prepare(
  `SELECT v.video_id, v.upload_date, v.title FROM videos v WHERE v.channel = 'benzinga'`,
).all().map((r) => ({ ...r }));
const listing = db.prepare(
  `SELECT video_id, duration_sec, live_status, listing_kind FROM video_listing_entries`,
).all().map((r) => ({ ...r }));
db.close();

const facts = new Map();
for (const row of listing) {
  const liveStatus = !row.live_status || row.live_status === 'NA' ? '' : row.live_status;
  const duration = row.duration_sec === null ? null : Number(row.duration_sec);
  const existing = facts.get(row.video_id);
  if (!existing) {
    facts.set(row.video_id, { duration_sec: duration, live_status: liveStatus, listing_kind: row.listing_kind || '' });
    continue;
  }
  existing.live_status = existing.live_status === 'was_live' ? 'was_live' : (liveStatus || existing.live_status);
  existing.listing_kind = existing.listing_kind || row.listing_kind;
  if (duration !== null && (existing.duration_sec === null || duration > existing.duration_sec)) {
    existing.duration_sec = duration;
  }
}

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
};
function titleDate(title) {
  const m = /(\d{1,2})\s+([A-Z][a-z]+),?\s+(\d{4})/.exec(title || '');
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}${String(MONTHS[m[2].toLowerCase()]).padStart(2, '0')}${m[1].padStart(2, '0')}`;
  const m2 = /\b([A-Z][a-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(title || '');
  if (m2 && MONTHS[m2[1].toLowerCase()]) return `${m2[3]}${String(MONTHS[m2[1].toLowerCase()]).padStart(2, '0')}${m2[2].padStart(2, '0')}`;
  return '';
}

const wanted = new Set(SHOWS);
if (INCLUDE_EXPLAINER) wanted.add('explainer');

const picked = [];
const byShow = {};
for (const video of videos) {
  const fact = facts.get(video.video_id) || {};
  const cls = classifyBenzingaVideo({
    title: video.title,
    duration_sec: fact.duration_sec,
    live_status: fact.live_status,
    listing_kind: fact.listing_kind,
  });
  if (!wanted.has(cls.show)) continue;
  const date = video.upload_date || titleDate(video.title);
  if (!date || date < FROM || date > TO) continue;
  // Already transcribed?
  if (fs.existsSync(path.join(__dirname, '..', 'data', 'video_pipeline', 'transcripts', `${video.video_id}.json`))) continue;
  picked.push({ id: video.video_id, show: cls.show, date });
  byShow[cls.show] = (byShow[cls.show] || 0) + 1;
}

picked.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), `${picked.map((p) => p.id).join('\n')}\n`, 'utf8');

console.log(`[benzinga-ids] ${picked.length} id(s) -> ${OUT}`);
console.log(`[benzinga-ids] by show: ${JSON.stringify(byShow)}`);
console.log(`[benzinga-ids] range ${FROM}..${TO}`);
