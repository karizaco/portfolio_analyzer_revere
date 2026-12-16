'use strict';

/**
 * Read dates off a Lance Breitstein screen recording, and decide what a
 * video's dates are. Pure: OCR text in, candidates and a disposition out.
 *
 * What a frame can show (observed 2026-12-12 on the pilot frames):
 *
 *   clock      thinkorswim top bar, "Oct 5, 14:45:15" -- month and day, NO year
 *   bar        chart header, "D: 10/5/26" -- the candle under the cursor, which
 *              may be any historical bar (SMCI stream: clock Feb 25, bar 8/3/23)
 *   os_clock   the Windows taskbar, "4:05 PM 2/25/2024" -- a full date
 *   post       a tweet shown on screen, "11:32 AM · Sep 3, 2024" -- the video
 *              was recorded no EARLIER than this; it is not the recording date
 *
 * A clock in OnDemand (replay) mode is a `replay` date: the historical
 * example, never the session. File mtimes are download dates and are not read.
 */

const READER_VERSION = 'lanceb-screen-date-v2';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(Jan|Feb|Mar|Apr|May|Jun|Iun|lun|Jul|Aug|Sep|Sept|Oct|Oc|Nov|Dec)[a-z]*';

// One wrong glyph in the month name, which is what the title-bar clock gives
// at 1080p: "Apr" reads "ApS" or "Aer". The day that follows still has to be
// a real day, and a match that is already a month name wins.
const MONTH_FUZZY_RE = '[A-Za-z]{2,4}';

// The live chart's last bar trails the clock by a weekend or a holiday.
const MAX_BAR_LAG_DAYS = 4;

function monthIndex(name) {
  if (String(name).toLowerCase() === 'oc') return 10;
  if (['iun', 'lun'].includes(String(name).toLowerCase())) return 6;
  return MONTHS.indexOf(String(name).slice(0, 3).toLowerCase()) + 1;
}

/** The month a garbled title-bar word means, or 0. One edit at most. */
function fuzzyMonth(word) {
  const exact = monthIndex(word);
  if (exact > 0) return exact;
  const head = String(word).slice(0, 3).toLowerCase();
  if (head.length < 2) return 0;
  const hits = MONTHS.filter((month) => {
    if (head.length < 3) return month.startsWith(head) && month.length === head.length + 1;
    let edits = 0;
    for (let i = 0; i < 3; i += 1) if (head[i] !== month[i]) edits += 1;
    return edits <= 1;
  });
  return hits.length === 1 ? MONTHS.indexOf(hits[0]) + 1 : 0;
}

function isValidDate(year, month, day) {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return false;
  if (year == null) return day <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function ymd(year, month, day) {
  return `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

function dayNumber(year, month, day) {
  return Date.UTC(year, month - 1, day) / 86400000;
}

/** The top-bar clock: "Oct 5, 14:45:15"; OCR may lose the time or the t. */
function parseClock(text) {
  const source = String(text || '');
  const re = new RegExp(`\\b(${MONTH_FUZZY_RE}),?\\s*,?\\s*(\\d{1,2})\\b`, 'ig');
  let match = null;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    if (fuzzyMonth(m[1])) match = m;
  }
  if (!match) return null;
  const month = fuzzyMonth(match[1]);
  const day = Number(match[2]);
  if (!isValidDate(null, month, day)) return null;
  const time = /^\s*[,.]?\s*\d{1,2}[:\-.]\d{2}(?:[:\-.]\d{2})?/.exec(source.slice(match.index + match[0].length));
  return { day, month, raw: match[0] + (time ? time[0] : ''), role: 'clock' };
}

/** The chart header's bar date: "D: 10/5/26"; Tesseract reads the D as 0 or O. */
function parseBarDate(text) {
  const m = /(?:^|[\s|])[D0O]:\s*(\d{1,2})\/(\d{1,2})\/(\d{2})\b/.exec(String(text || ''));
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), 2000 + Number(m[3])];
  return isValidDate(year, month, day) ? { day, month, raw: m[0].trim(), role: 'bar', year } : null;
}

/** The Windows taskbar: "2/25/2024" (a four-digit year, nothing else on the line). */
function parseOsClock(text) {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(String(text || ''));
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isValidDate(year, month, day) ? { day, month, raw: m[0], role: 'os_clock', year } : null;
}

/** A tweet timestamp: "Sep 3, 2024". */
function parsePostDate(text) {
  const m = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2}),\\s*(20\\d{2})\\b`, 'i').exec(String(text || ''));
  if (!m) return null;
  const [month, day, year] = [monthIndex(m[1]), Number(m[2]), Number(m[3])];
  return isValidDate(year, month, day) ? { day, month, raw: m[0], role: 'post', year } : null;
}

const PARSERS = { bar: parseBarDate, clock: parseClock, os_clock: parseOsClock, post: parsePostDate };

/**
 * One OCR'd region -> its date candidates.
 *
 * @param {string} region - top_bar | chart_header | taskbar | post
 * @param {string} text
 * @param {{ondemand?: boolean}} [flags] - the frame shows OnDemand replay
 */
function readRegion(region, text, flags = {}) {
  const parser = { chart_header: 'bar', post: 'post', taskbar: 'os_clock', top_bar: 'clock' }[region];
  if (!parser) throw new Error(`Unknown region: ${region}`);
  const found = PARSERS[parser](text);
  if (!found) return [];
  if (found.role === 'clock' && flags.ondemand) found.role = 'replay';
  return [found];
}

/**
 * The year a month/day clock falls in, given a bar of the same frame: the
 * year Y for which the bar is 0..MAX_BAR_LAG_DAYS days before the clock
 * (Y = bar year, or the next one across New Year). Null when none fits --
 * the cursor is on a historical bar.
 */
function yearFromBar(clock, bar) {
  for (const year of [bar.year, bar.year + 1]) {
    if (!isValidDate(year, clock.month, clock.day)) continue;
    const lag = dayNumber(year, clock.month, clock.day) - dayNumber(bar.year, bar.month, bar.day);
    if (lag >= 0 && lag <= MAX_BAR_LAG_DAYS) return year;
  }
  return null;
}

/**
 * Decide a video's date disposition from its frames.
 *
 * @param {object} input
 * @param {Array<{frame_id: string, candidates: object[]}>} input.frames
 * @param {{date: string, precision: string}} [input.filename] - the phase-1 hint
 * @param {boolean} [input.evergreen] - a lesson kind with no session date expected
 * @returns {object} disposition, recording_date, recording_precision,
 *   replay_date, year_source, evidence, conflicts
 */
function resolveVideoDate({ frames = [], filename = null, evergreen = false }) {
  const full = []; // {date, source, frame_id}
  const partial = []; // {mmdd, frame_id}
  const replays = new Set();
  const posts = [];
  const clocks = [];
  const bars = [];

  for (const frame of frames) {
    const byRole = {};
    for (const c of frame.candidates || []) (byRole[c.role] = byRole[c.role] || []).push(c);
    for (const os of byRole.os_clock || []) full.push({ date: ymd(os.year, os.month, os.day), frame_id: frame.frame_id, source: 'os_clock' });
    for (const p of byRole.post || []) posts.push({ date: ymd(p.year, p.month, p.day), frame_id: frame.frame_id });
    for (const r of byRole.replay || []) replays.add(r.month * 100 + r.day);
    for (const clock of byRole.clock || []) clocks.push({ ...clock, frame_id: frame.frame_id });
    for (const bar of byRole.bar || []) bars.push({ ...bar, frame_id: frame.frame_id });
  }
  for (const clock of clocks) {
    const matches = bars.filter((bar) => yearFromBar(clock, bar) != null);
    if (matches.length) {
      for (const match of matches) {
        const year = yearFromBar(clock, match);
        full.push({
          date: ymd(year, clock.month, clock.day),
          frame_id: clock.frame_id,
          source: 'chart_live',
          support_frame_id: match.frame_id,
        });
      }
    } else {
      partial.push({
        frame_id: clock.frame_id,
        mmdd: `--${String(clock.month).padStart(2, '0')}${String(clock.day).padStart(2, '0')}`,
      });
    }
  }

  const result = {
    conflicts: [],
    disposition: 'no_date_observed',
    evidence: [],
    recording_date: '',
    recording_precision: '',
    replay_date: '',
    year_source: '',
  };
  if (replays.size === 1) {
    const [md] = replays;
    result.replay_date = `--${String(Math.floor(md / 100)).padStart(2, '0')}${String(md % 100).padStart(2, '0')}`;
  }

  const fullDates = [...new Set(full.map((f) => f.date))];
  const partialDays = [...new Set(partial.map((p) => p.mmdd))];
  // a month/day clock that disagrees with a full date is a conflict too
  const stray = partialDays.filter((md) => !fullDates.some((d) => `--${d.slice(4)}` === md));

  if (fullDates.length === 1 && !stray.length) {
    const date = fullDates[0];
    const mmdd = `--${date.slice(4)}`;
    const dateFrames = new Set([
      ...full.filter((item) => item.date === date)
        .flatMap((item) => [item.frame_id, item.support_frame_id].filter(Boolean)),
      ...partial.filter((item) => item.mmdd === mmdd).map((item) => item.frame_id),
    ]);
    const filenameConfirms = Boolean(filename && filename.precision === 'day' && filename.date === date);
    const taskbarAndClockAgree = frames.some((frame) => {
      const candidates = frame.candidates || [];
      const osClock = candidates.find((candidate) => candidate.role === 'os_clock' && ymd(candidate.year, candidate.month, candidate.day) === date);
      return osClock && candidates.some((candidate) => candidate.role === 'clock' && candidate.month === osClock.month && candidate.day === osClock.day);
    });
    Object.assign(result, {
      disposition: dateFrames.size >= 2 || filenameConfirms || taskbarAndClockAgree ? 'verified' : 'partial',
      evidence: [...dateFrames],
      recording_date: date,
      recording_precision: 'day',
      year_source: full.some((f) => f.source === 'os_clock') ? 'os_clock' : 'chart_live',
    });
  } else if (fullDates.length > 1 || (fullDates.length === 1 && stray.length)) {
    result.disposition = 'ambiguous';
    result.conflicts = [...fullDates, ...stray].map((value) => ({ value, why: 'frames_disagree' }));
    result.evidence = [...full, ...partial].map((f) => f.frame_id);
  } else if (partialDays.length === 1) {
    const mmdd = partialDays[0];
    const hint = filename && /^\d{8}$/.test(filename.date) && `--${filename.date.slice(4)}` === mmdd ? filename.date : '';
    const monthHint = filename && filename.precision === 'month' && /^\d{6}$/.test(filename.date)
      && filename.date.slice(4, 6) === mmdd.slice(2, 4) ? filename.date.slice(0, 4) : '';
    if (hint || monthHint) {
      Object.assign(result, {
        disposition: 'verified',
        evidence: partial.map((p) => p.frame_id),
        recording_date: hint || `${monthHint}${mmdd.slice(2)}`,
        recording_precision: 'day',
        year_source: 'filename',
      });
    } else {
      Object.assign(result, {
        disposition: 'partial',
        evidence: partial.map((p) => p.frame_id),
        recording_date: mmdd,
        recording_precision: 'month_day',
      });
    }
  } else if (partialDays.length > 1) {
    result.disposition = 'ambiguous';
    result.conflicts = partialDays.map((value) => ({ value, why: 'frames_disagree' }));
    result.evidence = partial.map((p) => p.frame_id);
  } else if (result.replay_date) {
    result.disposition = 'replay_only';
  } else if (evergreen) {
    result.disposition = 'evergreen';
  }

  if (result.recording_date && filename && /^\d{8}$/.test(filename.date) && filename.date !== result.recording_date) {
    result.conflicts.push({ value: filename.date, why: 'filename_disagrees' });
    result.disposition = 'ambiguous';
  }
  if (result.recording_date) {
    // Nothing on screen can be recorded before a post it shows.
    const late = posts.filter((p) => p.date > result.recording_date);
    for (const p of late) result.conflicts.push({ value: p.date, why: 'before_post_shown' });
    if (late.length) result.disposition = 'ambiguous';
  }
  result.posts = [...new Set(posts.map((p) => p.date))];
  return result;
}

module.exports = {
  MAX_BAR_LAG_DAYS,
  READER_VERSION,
  isValidDate,
  parseBarDate,
  parseClock,
  parseOsClock,
  parsePostDate,
  readRegion,
  resolveVideoDate,
  yearFromBar,
};
