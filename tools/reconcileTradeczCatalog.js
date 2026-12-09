'use strict';

// Reconcile TradeCZ YouTube catalogue vs the podcast RSS catalogue.
//
// MEASURED 2026-12-08
//
//   YouTube @tradecz-petrplechac   40 videos (upload_date 2026-06-12 .. 2026-12-05)
//   podcast feed tradecz-plechac  425 episodes (all audio enclosures)
//   Same calendar day overlap:    39 / 40 YouTube rows
//   Title match:                  ~0 (YT titles are auto/garbled; feed titles are clean Czech)
//   Feed episodes in YT window:   63
//   Feed before YT window:        361
//
// So the feed is the FULL catalogue. YouTube is a PARTIAL mirror of recent
// episodes, useful because it carries free cs-orig captions. Days with a
// feed episode and no YT video are the Deepgram (or later caption) backlog.
//
// Usage:
//   node tools/reconcileTradeczCatalog.js
//   node tools/reconcileTradeczCatalog.js --json

const { openCatalog } = require('../src/db/catalog');
const { TRADECZ_CHANNEL } = require('../src/tradecz/channel');

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');

function digitsDate(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 8);
}

function main() {
  const db = openCatalog();
  const yt = db.prepare(`
    SELECT video_id, upload_date, title,
           CASE WHEN COALESCE(transcript_path,'') != '' THEN 1 ELSE 0 END AS has_tx
    FROM videos WHERE channel = ? ORDER BY upload_date
  `).all(TRADECZ_CHANNEL);

  const feed = db.prepare(`
    SELECT guid, title, publish_date, published_at, enclosure_url, media_kind,
           duration_sec, transcript_path, transcript_status
    FROM podcast_episodes WHERE show_key = 'tradecz-plechac' ORDER BY publish_date
  `).all();

  const feedByDate = new Map();
  for (const ep of feed) {
    const d = digitsDate(ep.publish_date || ep.published_at);
    if (!feedByDate.has(d)) feedByDate.set(d, []);
    feedByDate.get(d).push(ep);
  }
  const ytDates = new Set(yt.map((v) => v.upload_date));

  const sameDay = yt.filter((v) => feedByDate.has(v.upload_date)).length;
  const ytNoFeed = yt.filter((v) => !feedByDate.has(v.upload_date));
  const earliest = yt[0]?.upload_date || '';
  const latest = yt[yt.length - 1]?.upload_date || '';
  const feedInWindow = feed.filter((e) => {
    const d = digitsDate(e.publish_date || e.published_at);
    return d >= earliest && d <= latest;
  });
  const feedMissingYt = feedInWindow.filter((e) => !ytDates.has(digitsDate(e.publish_date || e.published_at)));
  const feedBefore = feed.filter((e) => digitsDate(e.publish_date || e.published_at) && digitsDate(e.publish_date || e.published_at) < earliest);
  const audio = feed.filter((e) => (e.media_kind || '') === 'audio' || /\.mp3/i.test(e.enclosure_url || '')).length;

  const report = {
    youtube: {
      channel: TRADECZ_CHANNEL,
      videos: yt.length,
      with_transcript: yt.filter((v) => v.has_tx).length,
      date_range: [earliest, latest],
      same_calendar_day_as_feed: sameDay,
      no_feed_same_day: ytNoFeed.map((v) => ({ date: v.upload_date, id: v.video_id, title: v.title })),
    },
    feed: {
      show_key: 'tradecz-plechac',
      episodes: feed.length,
      audio_enclosures: audio,
      date_range: [
        digitsDate(feed[0]?.publish_date || feed[0]?.published_at),
        digitsDate(feed[feed.length - 1]?.publish_date || feed[feed.length - 1]?.published_at),
      ],
      in_youtube_window: feedInWindow.length,
      before_youtube_window: feedBefore.length,
      in_window_dates_without_youtube: feedMissingYt.length,
      sample_missing_youtube: feedMissingYt.slice(0, 15).map((e) => ({
        date: digitsDate(e.publish_date || e.published_at),
        title: e.title,
        media_kind: e.media_kind,
      })),
    },
    conclusion: [
      'The RSS feed is the full catalogue (425 audio episodes).',
      'YouTube is a partial recent mirror with free cs-orig captions.',
      'Do not equate 40 YT videos with the 425-episode show.',
      'Backlog for ASR: feed episodes with audio and no YT caption mirror.',
    ],
  };

  db.close();
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`[tradecz-reconcile] YouTube ${report.youtube.videos} (tx ${report.youtube.with_transcript})  feed ${report.feed.episodes} (audio ${report.feed.audio_enclosures})`);
  console.log(`  YT range ${earliest}..${latest}  same-day feed hit ${sameDay}/${yt.length}`);
  console.log(`  feed in YT window ${report.feed.in_youtube_window}  before window ${report.feed.before_youtube_window}`);
  console.log(`  feed-in-window dates with no YT video: ${report.feed.in_window_dates_without_youtube}`);
  console.log('  conclusion:');
  for (const line of report.conclusion) console.log(`    - ${line}`);
}

main();
