'use strict';

/**
 * The numbers a Sleepers post actually states.
 *
 * Three templates, and a post that is none of them is not a reading:
 *
 *   Týdenní srovnání 21. 11. → 28. 11. 2026
 *   Master portfolio přidalo +1,95 % ... od začátku roku je na +19,77 %.
 *   Komplexní portfolio přidalo +2,40 % a drží +6,71 %.
 *   S&P 500 za stejný týden přidal +5,58 % ... na +6,01 %.
 *
 *   Dashboard 1. 10. 2026
 *   Dnes obě portfolia ztratila 0,31 %. Master portfolio je od začátku
 *   roku na +9,82 %, Komplexní portfolio na +6,74 %.
 *
 *   Ranní souhrn trhu · 30. 11. 2026
 *   Souhrn trhu 6. 11. 2026
 *   S&P 500 v pátek přidal +1,6 % a Nasdaq +2,3 %.
 *   Moje Master portfolio je od začátku roku na +19,77 % proti +6,01 %
 *   u S&P 500.
 *
 * A video announcement is not parsed. Neither is an empty message, which
 * is a screenshot.
 */

const { PARSER_VERSION, SOURCE_NAME } = require('./sources');

const PERCENT = /([+−-]?\d+(?:[.,]\d+)?)\s*%/g;
const DATE = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/;
const RANGE = /(\d{1,2})\.\s*(\d{1,2})\.\s*(?:→|->|–|-)\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/;

function iso(day, month, year) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function percent(token) {
  if (!token) return null;
  const negative = token.includes('-') || token.includes('−');
  const digits = token.replace(/[^\d.,]/g, '').replace(',', '.');
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  return negative ? -Math.abs(value) : value;
}

/**
 * The percent tokens in a slice, in order.
 *
 * @param {string} text
 * @returns {number[]}
 */
function percents(text) {
  const out = [];
  PERCENT.lastIndex = 0;
  let match;
  while ((match = PERCENT.exec(text)) !== null) {
    const value = percent(match[1]);
    if (value != null) out.push(value);
  }
  return out;
}

/**
 * The first percent after a label, and the one after that.
 *
 * The week and the year-to-date are the first two percents after the
 * book's name. A label that is not in the text contributes nothing.
 *
 * @param {string} text
 * @param {RegExp} label
 * @returns {{period: number|null, ytd: number|null}}
 */
function pairAfter(text, label) {
  const found = label.exec(text);
  if (!found) return { period: null, ytd: null };
  const slice = text.slice(found.index, found.index + 180);
  const values = percents(slice);
  return { period: values[0] ?? null, ytd: values[1] ?? null };
}

function base(message, kind, asOf) {
  return {
    parser_version: PARSER_VERSION,
    source_name: SOURCE_NAME,
    message_id: message.message_id ?? null,
    discord_message_id: message.discord_message_id || '',
    posted_at: message.posted_at || '',
    channel: message.channel || '',
    kind,
    as_of_date: asOf,
    period_start: '',
    period_end: asOf,
    master_period_pct: null,
    master_ytd_pct: null,
    komplex_period_pct: null,
    komplex_ytd_pct: null,
    spy_period_pct: null,
    spy_ytd_pct: null,
    nasdaq_period_pct: null,
    claim_kind: 'reported',
    evidence_text: (message.content || '').replace(/\s+/g, ' ').trim().slice(0, 500),
  };
}

function parseWeek(text, message) {
  if (!/Týdenní srovnání/i.test(text)) return null;
  const range = text.match(RANGE);
  if (!range) return null;
  const endYear = Number(range[5]);
  const endMonth = Number(range[4]);
  const startMonth = Number(range[2]);
  const startYear = startMonth > endMonth ? endYear - 1 : endYear;
  const row = base(message, 'week', iso(range[3], endMonth, endYear));
  row.period_start = iso(range[1], startMonth, startYear);
  const master = pairAfter(text, /Master portfolio/i);
  const komplex = pairAfter(text, /Komplexní portfolio/i);
  const spy = pairAfter(text, /S&P 500/i);
  row.master_period_pct = master.period;
  row.master_ytd_pct = master.ytd;
  row.komplex_period_pct = komplex.period;
  row.komplex_ytd_pct = komplex.ytd;
  row.spy_period_pct = spy.period;
  row.spy_ytd_pct = spy.ytd;
  return row;
}

function parseDashboard(text, message) {
  const header = text.match(/Dashboard\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i);
  if (!header) return null;
  const row = base(message, 'day', iso(header[1], header[2], header[3]));
  const both = text.match(/obě portfolia\s+(přidala|ztratila)\s+([+−-]?\d+(?:[.,]\d+)?)\s*%/i);
  if (both) {
    let value = percent(both[2]);
    if (value != null && /ztratila/i.test(both[1]) && value > 0) value = -value;
    row.master_period_pct = value;
    row.komplex_period_pct = value;
  }
  const masterYtd = text.match(/Master portfolio je od začátku roku na\s+([+−-]?\d+(?:[.,]\d+)?)\s*%/i);
  const komplexYtd = text.match(/Komplexní portfolio na\s+([+−-]?\d+(?:[.,]\d+)?)\s*%/i);
  if (masterYtd) row.master_ytd_pct = percent(masterYtd[1]);
  if (komplexYtd) row.komplex_ytd_pct = percent(komplexYtd[1]);
  return row;
}

function dayMove(text, label) {
  const found = label.exec(text);
  if (!found) return null;
  const window = text.slice(found.index, found.index + 120);
  const first = window.match(/([+−-]?\d+(?:[.,]\d+)?)\s*%/);
  if (!first) return null;
  const between = window.slice(0, first.index);
  // The year-to-date sits in the next sentence. It must not steal the
  // day's move, and the day's move must not be read as the year.
  if (/od začátku roku|proti/i.test(between)) return null;
  return percent(first[1]);
}

function parseMorning(text, message) {
  const header = text.match(/(?:Ranní souhrn trhu|Souhrn trhu)\s*[·.]?\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i);
  if (!header) return null;
  const row = base(message, 'morning', iso(header[1], header[2], header[3]));
  row.spy_period_pct = dayMove(text, /S&P 500/i);
  row.nasdaq_period_pct = dayMove(text, /Nasdaq/i);
  const ytd = text.match(/Master portfolio[\s\S]{0,80}?od začátku roku na\s+\*{0,2}\s*([+−-]?\d+(?:[.,]\d+)?)\s*%/i);
  const spyYtd = text.match(/proti\s+\*{0,2}\s*([+−-]?\d+(?:[.,]\d+)?)\s*%\s*\*{0,2}\s*u S&P 500/i);
  const day = text.match(/Master portfolio\s+(přidalo|ztratilo)\s+\*{0,2}\s*([+−-]?\d+(?:[.,]\d+)?)\s*%/i);
  if (ytd) row.master_ytd_pct = percent(ytd[1]);
  if (spyYtd) row.spy_ytd_pct = percent(spyYtd[1]);
  if (day) {
    let value = percent(day[2]);
    if (value != null && /ztratilo/i.test(day[1]) && value > 0) value = -value;
    row.master_period_pct = value;
  }
  return row;
}

/**
 * @param {string} content
 * @param {object} [message]
 * @returns {object|null}
 */
function parsePost(content, message = {}) {
  const text = String(content || '');
  if (!text.trim()) return null;
  const withText = { ...message, content: text };
  return parseWeek(text, withText)
    || parseDashboard(text, withText)
    || parseMorning(text, withText);
}

module.exports = {
  parsePost,
  percent,
};
