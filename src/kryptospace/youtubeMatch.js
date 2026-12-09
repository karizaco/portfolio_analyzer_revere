'use strict';

// Pair RSS episodes with their YouTube mirror, for the caption fallback.
//
// WHY THE PAIRING IS NOT BY ID
//
// The feed and YouTube share no identifier. What they share is the TITLE
// (usually) and the DURATION (almost always). Measured 2026-12-03 over 369
// episodes and 533 YouTube rows: 295 pair by exact title, 72 more by the
// first eight words (YouTube truncates long titles), and 2 do not pair.
//
// TWO THINGS THE LISTING DOES THAT A NAIVE PAIRING GETS WRONG
//
// 1. EVERY EPISODE IS ON YOUTUBE TWICE -- a video upload and a podcast
//    copy, same title, usually the same duration. So an episode pairs with
//    a LIST of ids, and the caption fetcher tries them in order: the newest
//    upload of a pair measured with no captions yet while its twin had them.
//
// 2. SOME EPISODES ARE RETITLED on YouTube ("Češi staví novou burzu na
//    Solaně" in the feed, "Češi staví novou kryptoburzu" on YouTube). The
//    third pass pairs those on duration within a few seconds plus a shared
//    vocabulary, and only when the candidate is UNIQUE -- a wrong pairing
//    would fetch another episode's captions and attribute its calls to the
//    wrong date.

const EXACT_DURATION_SLACK_SEC = 90;
const RETITLED_DURATION_SLACK_SEC = 5;
const RETITLED_MIN_JACCARD = 0.25;

/**
 * Fold a title for comparison: no diacritics, lower case, words only.
 *
 * @param {string} title
 * @returns {string}
 */
function normTitle(title) {
  return String(title || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function firstWords(text, n) {
  return text.split(' ').slice(0, n).join(' ');
}

function jaccard(a, b) {
  const sa = new Set(a.split(' ').filter((w) => w.length > 2));
  const sb = new Set(b.split(' ').filter((w) => w.length > 2));
  if (!sa.size || !sb.size) return 0;
  let both = 0;
  for (const w of sa) if (sb.has(w)) both += 1;
  return both / (sa.size + sb.size - both);
}

/**
 * Parse a flat listing written as `id<TAB>duration<TAB>...<TAB>title`.
 *
 * yt-dlp's `--print` with a literal "\t" passed through a shell writes the
 * two characters backslash-t, so both separators are accepted (the catalog
 * worker learned that the same way).
 *
 * @param {string} text
 * @param {string} tab - 'videos' | 'streams'
 * @returns {Array<{id: string, duration: number|null, title: string, tab: string}>}
 */
function parseListing(text, tab) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const sep = line.includes('\t') ? '\t' : '\\t';
    const fields = line.split(sep);
    if (fields.length < 3) continue;
    const id = fields[0].trim();
    if (!/^[\w-]{11}$/.test(id)) continue;
    const duration = Number(fields[1]);
    rows.push({ id, duration: Number.isFinite(duration) && duration > 0 ? duration : null, title: fields[fields.length - 1].trim(), tab });
  }
  return rows;
}

/**
 * Pair episodes with YouTube rows.
 *
 * @param {Array<{video_id: string, title: string, duration_sec: number|null}>} episodes
 * @param {Array<{id: string, duration: number|null, title: string, tab: string}>} youtubeRows
 * @returns {{
 *   matches: Map<string, {ids: string[], how: string}>,
 *   unmatchedEpisodes: string[],
 *   youtubeOnly: Array<object>
 * }}
 */
function matchEpisodes(episodes, youtubeRows) {
  const rows = youtubeRows.map((row) => ({ ...row, key: normTitle(row.title) }));
  const used = new Set();
  const matches = new Map();
  const unmatched = [];

  const durationOk = (row, ep, slack) => row.duration && ep.duration_sec
    && Math.abs(row.duration - ep.duration_sec) <= slack;

  const take = (ep, candidates, how) => {
    const ids = candidates.map((row) => row.id).filter((id, i, all) => all.indexOf(id) === i);
    candidates.forEach((row) => used.add(row.id));
    matches.set(ep.video_id, { ids, how });
  };

  // Pass 1 and 2: the title (whole, then the first eight words) plus the duration.
  const pending = [];
  for (const ep of episodes) {
    const key = normTitle(ep.title);
    const exact = rows.filter((row) => row.key === key && durationOk(row, ep, EXACT_DURATION_SLACK_SEC));
    if (exact.length) { take(ep, exact, 'exact'); continue; }
    const head = firstWords(key, 8);
    const prefix = rows.filter((row) => (row.key.startsWith(head) || head.startsWith(firstWords(row.key, 8)))
      && durationOk(row, ep, EXACT_DURATION_SLACK_SEC));
    if (prefix.length) { take(ep, prefix, 'prefix'); continue; }
    pending.push(ep);
  }

  // Pass 3: a retitled upload -- near-identical duration, a shared
  // vocabulary, and only ONE such candidate (twins of one upload count as
  // one candidate, because they share a title).
  for (const ep of pending) {
    const key = normTitle(ep.title);
    const candidates = rows.filter((row) => !used.has(row.id)
      && durationOk(row, ep, RETITLED_DURATION_SLACK_SEC)
      && jaccard(row.key, key) >= RETITLED_MIN_JACCARD);
    const titles = new Set(candidates.map((row) => row.key));
    if (candidates.length && titles.size === 1) take(ep, candidates, 'retitled');
    else unmatched.push(ep.video_id);
  }

  // Pass 4: EXTRA COPIES of an episode that already paired -- a retitled
  // re-upload of the same recording. They are added to that episode's
  // list as further caption candidates (never as its first choice), when
  // exactly one paired episode fits. A live STREAM is not attached here:
  // its duration is the unedited recording's, so it cannot be told apart
  // from a different episode by length, and it stays in `youtubeOnly`.
  for (const row of rows) {
    if (used.has(row.id) || row.tab === 'streams') continue;
    const fits = episodes.filter((ep) => matches.has(ep.video_id)
      && durationOk(row, ep, RETITLED_DURATION_SLACK_SEC)
      && jaccard(row.key, normTitle(ep.title)) >= RETITLED_MIN_JACCARD);
    if (fits.length === 1) {
      const entry = matches.get(fits[0].video_id);
      entry.ids.push(row.id);
      entry.extra_copies = (entry.extra_copies || 0) + 1;
      used.add(row.id);
    }
  }

  const youtubeOnly = rows.filter((row) => !used.has(row.id));
  return { matches, unmatchedEpisodes: unmatched, youtubeOnly };
}

module.exports = {
  EXACT_DURATION_SLACK_SEC,
  RETITLED_DURATION_SLACK_SEC,
  RETITLED_MIN_JACCARD,
  jaccard,
  matchEpisodes,
  normTitle,
  parseListing,
};
