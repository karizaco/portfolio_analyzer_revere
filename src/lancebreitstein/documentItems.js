'use strict';

/**
 * The two dated-item documents: the monthly Top Opps summaries and the
 * "Sunday session" case notes. Both are a list of HEADINGS, each naming a
 * subject (usually a ticker) and a date, followed by bullets.
 *
 * TOP OPPS SUMMARY (Word, one page; july24- and september24-top-opps.pdf)
 *
 *   July ’24 Top Opps Dissected – Summary          the title: the MONTH
 *   TSLA (00:55-15:00)                             subject, no date, the video time range
 *   •                                              a bullet glyph on its own line
 *   TSLA daily breakout above $200 is ...          the bullet's text, wrapped over lines
 *   AAPL 7/3/24 (22:00-23:00)                      subject, a day, the range
 *   QQQ / IWM after 7/11 CPI Release (25:05-33:55) two tickers, then prose
 *   China 9/30/24 (14:00-14:25)                    a THEME, not a ticker
 *
 * CASE NOTES (Google Docs; 12-15-2019.pdf.pdf, 2-9-2020.pdf.pdf)
 *
 *   SUNDAY SESSION APRIL 2019                      the title -- and it LIES: the cases
 *                                                  in that file are Nov-Dec 2019
 *   TNDM – 11/8/2019                               subject – the case's own date
 *   -News of adverse event on FDA site ...         a bullet starts with '-'
 *
 * THE SUBJECT RULE
 *
 * The tickers of a heading are its LEADING run of all-caps tokens joined by
 * '/'. The position is structural, so a single letter is safe here (`X` is
 * US Steel, `I` is Intelsat) in a way it never is in prose. A heading that
 * starts with a mixed-case word (`China`) has no ticker; its first word is
 * kept as the theme. Everything here is RETROSPECTIVE: a review of moves
 * that already happened.
 */

const HEADING_RANGE = /^(.*?)\s*\((\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\)\s*$/;
const CASE_HEADING = /^(.+?)\s+[–—-]\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*$/;
const DAY_DATE = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/g;
const LEADING_TICKERS = /^((?:[A-Z][A-Z0-9.]{0,5})(?:\s*\/\s*[A-Z][A-Z0-9.]{0,5})*)(?=\s|$)/;
const BULLET_GLYPH = /^\s*[•●▪◦]\s*(.*)$/;

function pad2(value) {
  return String(value).padStart(2, '0');
}

function realDate(year, month, day) {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return '';
  return `${year}${pad2(month)}${pad2(day)}`;
}

/**
 * Every day-date a text names. A date without a year takes `year`.
 *
 * @param {string} text
 * @param {number|null} year
 * @returns {string[]} YYYYMMDD, in order of appearance, unique
 */
function datesIn(text, year) {
  const out = [];
  for (const match of String(text || '').matchAll(DAY_DATE)) {
    const [, m, d, y] = match;
    const fullYear = y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : year;
    if (!fullYear) continue;
    const date = realDate(fullYear, Number(m), Number(d));
    if (date && !out.includes(date)) out.push(date);
  }
  return out;
}

/**
 * The tickers and theme of a heading's subject.
 *
 * @param {string} subject
 * @returns {{tickers: string[], themes: string[]}}
 */
function subjectParts(subject) {
  const text = String(subject || '').trim();
  const match = LEADING_TICKERS.exec(text);
  if (match) {
    return { themes: [], tickers: match[1].split('/').map((t) => t.trim()).filter(Boolean) };
  }
  const word = /^([A-Za-z][\w&.-]*)/.exec(text);
  return { themes: word ? [word[1]] : [], tickers: [] };
}

function closeBullet(item, bullet) {
  const text = bullet.join(' ').replace(/\s+/g, ' ').trim();
  if (text) item.bullets.push(text);
}

function finishItem(item, year) {
  const text = item.bullets.join('\n');
  return {
    bullet_count: item.bullets.length,
    dates: datesIn(text, year),
    event_date: item.event_date,
    event_date_precision: item.event_date ? 'day' : '',
    heading: item.heading,
    ord: item.ord,
    subject: item.subject,
    text,
    themes: item.themes,
    tickers: item.tickers,
    video_end_sec: item.video_end_sec,
    video_start_sec: item.video_start_sec,
  };
}

/**
 * Parse a Top Opps summary.
 *
 * @param {string[]|string} pages
 * @param {object} [options]
 * @param {string} [options.month] - YYYYMM, the month the summary covers
 * @returns {{title: string, items: object[]}}
 */
function parseTopOpps(pages, options = {}) {
  const lines = (Array.isArray(pages) ? pages.join('\n') : String(pages || '')).split(/\r?\n/);
  const year = options.month ? Number(String(options.month).slice(0, 4)) : null;
  const items = [];
  let title = '';
  let item = null;
  let bullet = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const heading = HEADING_RANGE.exec(line);
    if (heading) {
      if (item) {
        closeBullet(item, bullet);
        items.push(finishItem(item, year));
      }
      bullet = [];
      const [, subject, sm, ss, em, es] = heading;
      const dates = datesIn(subject, year);
      const { tickers, themes } = subjectParts(subject);
      item = {
        bullets: [],
        event_date: dates[0] || '',
        heading: line,
        ord: items.length,
        subject: subject.trim(),
        themes,
        tickers,
        video_end_sec: Number(em) * 60 + Number(es),
        video_start_sec: Number(sm) * 60 + Number(ss),
      };
      continue;
    }
    if (!item) {
      if (!title) title = line;
      continue;
    }
    const glyph = BULLET_GLYPH.exec(raw);
    if (glyph) {
      closeBullet(item, bullet);
      bullet = glyph[1] ? [glyph[1]] : [];
      continue;
    }
    bullet.push(line);
  }
  if (item) {
    closeBullet(item, bullet);
    items.push(finishItem(item, year));
  }
  return { items, title };
}

/**
 * Parse a "Sunday session" case-notes document.
 *
 * @param {string[]|string} pages
 * @returns {{title: string, items: object[]}}
 */
function parseCaseNotes(pages) {
  const lines = (Array.isArray(pages) ? pages.join('\n') : String(pages || '')).split(/\r?\n/);
  const items = [];
  let title = '';
  let item = null;
  let bullet = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const heading = CASE_HEADING.exec(line);
    if (heading && line.length <= 60) {
      if (item) {
        closeBullet(item, bullet);
        items.push(finishItem(item, item.year));
      }
      bullet = [];
      const [, subject, m, d, y] = heading;
      const year = y.length === 2 ? 2000 + Number(y) : Number(y);
      const { tickers, themes } = subjectParts(subject);
      item = {
        bullets: [],
        event_date: realDate(year, Number(m), Number(d)),
        heading: line,
        ord: items.length,
        subject: subject.trim(),
        themes,
        tickers,
        video_end_sec: null,
        video_start_sec: null,
        year,
      };
      continue;
    }
    if (!item) {
      if (!title) title = line;
      continue;
    }
    if (line.startsWith('-')) {
      closeBullet(item, bullet);
      bullet = [line.slice(1).trim()];
      continue;
    }
    bullet.push(line);
  }
  if (item) {
    closeBullet(item, bullet);
    items.push(finishItem(item, item.year));
  }
  return { items, title };
}

module.exports = { datesIn, parseCaseNotes, parseTopOpps, subjectParts };
