'use strict';

/**
 * The Daily Report Card parser.
 *
 * WHAT A REPORT CARD IS (measured over 187 cards, 2018-07-11 .. 2020-10-13)
 *
 * A Google Docs render with a real text layer, so it is READ, not OCR'd:
 *
 *   7/11/2018 | F- | -$175k                     the header: date | grade | P&L
 *   GOAL: ...                                   the labelled sections
 *   SOLUTION: ...
 *   Segment / Grade / PTD Only / Sizing / In My / Favor / Comments
 *   Temp / -B / - / - / - / -Sleep just a touch off ...   the segment table
 *   9:30-11 / -A / -A / -A / -A / -...
 *   PREMARKET MENTAL STATE: ... GRADE: A  MISSED: None  OVERVIEW: ...
 *   MAIN TRADES:
 *   DXC: +$80k                                  a trade block: ticker, P&L, prose
 *   www.theonelanceb.com / 1                    the page footer (dropped)
 *
 * THE TRAPS, each measured
 *
 *   - The header is NOT always date | grade | P&L. 168 of 187 are; the
 *     rest swap the two (`3/11/2019 | +$5k | B`), drop the $ (`+20k`), put a
 *     space after the sign (`- $15k`), leave both empty (`6/12/2019 | |`),
 *     write `???`, wrap a split result over two lines
 *     (`(-$80k swing, +$40k` / `intraday)`), or carry no header at all
 *     (`3/26/2019` then prose). So the header is read by TOKEN SHAPE, not
 *     by position, and a P&L that holds two amounts is not summed: the
 *     raw text is kept and the number is left empty.
 *   - The segment table's middle columns change by era: `PTD Only` in one,
 *     `Selectivity` in another. The columns are read from the table's own
 *     header, never assumed.
 *   - The text layer emits the table one CELL per line, and a wrapped
 *     column name (`In My` / `Favor`) is two lines.
 *   - A trade block is a capitalised subject and a colon (`DXC: +$80k`,
 *     `BMY/CELG: ...`), and the section labels have the same shape
 *     (`GRADE: A`), so the labels are a closed list checked FIRST.
 */

const SECTION_LABELS = new Map([
  ['GOAL', 'goal'],
  ['SOLUTION', 'solution'],
  ['PREMARKET MENTAL STATE', 'premarket_mental_state'],
  ['GRADE', 'grade'],
  ['MISSED', 'missed'],
  ['OVERVIEW', 'overview'],
  ['MAIN TRADES', 'main_trades'],
  ['TRADES', 'trades'],
  ['NOTES', 'notes'],
  ['MARKET PLAYS', 'market_plays'],
  ['WHAT I LEARNED / IMPROVED UPON TODAY', 'learned'],
  ['WHAT I LEARNED/IMPROVED UPON TODAY', 'learned'],
  ['CHANGES I NEED TO MAKE FROM TODAY', 'changes'],
]);

/** Capitalised words that take a colon in the prose and are not a subject. */
const NON_SUBJECTS = new Set([
  'NOTE', 'NOTES', 'PS', 'EDIT', 'UPDATE', 'RULES', 'TLDR', 'EOD', 'AM', 'PM',
  'GOAL', 'GRADE', 'MISSED', 'SOLUTION', 'OVERVIEW', 'TODO', 'KEY', 'LESSON',
  // The card template's own placeholder ("TICKER: +$Xk"), left unfilled.
  'TICKER',
]);

/**
 * Subjects that are a THEME or a basket, not a listed symbol. They stay
 * on the trade block (the P&L is real) but are not reported as tickers.
 */
const THEME_WORDS = new Set(['OIL', 'WEEDS', 'METALS', 'MARKET', 'GOLD', 'BONDS', 'CRYPTO', 'SOLARS']);

const DATE_AT_START = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/;
const FOOTER = /^\s*www\.theonelanceb\.com\s*$/i;
const PAGE_NUMBER = /^\s*\d{1,3}\s*$/;
const SEGMENT_LABEL = /^\s*(temp|pre-?market|\d{1,2}(?::\d{2})?\s*-\s*\d{1,2}(?::\d{2})?|close|after\s*hours)\s*$/i;
const GRADE_TOKEN = /^([A-F])(\+\+|\+|-)?(\?)?$/;
const AMOUNT = /([+-])?\s*\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([kKmM])?(?![\w%])/g;
const SUBJECT_LINE = /^([A-Z][A-Z0-9.]{0,6}(?:\s*\/\s*[A-Z][A-Z0-9.]{0,6})*)\s*:\s*(.*)$/;
const KNOWN_COLUMNS = ['in my favor', 'ptd only', 'selectivity', 'sizing', 'grade'];

function pad2(value) {
  return String(value).padStart(2, '0');
}

function nextNonEmpty(lines, index) {
  for (let j = index + 1; j < lines.length; j += 1) {
    const t = lines[j].trim();
    if (t) return t;
  }
  return '';
}

/**
 * The amounts in a piece of text, in dollars. `+$80k` is 80000, `- $15k`
 * is -15000, `+$0` is 0.
 *
 * @param {string} text
 * @returns {number[]}
 */
function parseAmounts(text) {
  const out = [];
  const source = String(text || '');
  for (const match of source.matchAll(AMOUNT)) {
    const [whole, sign, digits, unit] = match;
    // A bare number with neither a $ nor a unit is not a P&L ("3 trades").
    if (!whole.includes('$') && !unit) continue;
    let value = Number(digits.replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;
    if (unit && /k/i.test(unit)) value *= 1000;
    if (unit && /m/i.test(unit)) value *= 1000000;
    if (sign === '-') value = -value;
    out.push(value);
  }
  return out;
}

/**
 * A grade token, normalised. `B?` is B with the author's own doubt kept.
 *
 * @param {string} token
 * @returns {{grade: string, uncertain: boolean}|null}
 */
function parseGrade(token) {
  const match = GRADE_TOKEN.exec(String(token || '').trim());
  if (!match) return null;
  return { grade: `${match[1]}${match[2] || ''}`, uncertain: Boolean(match[3]) };
}

/**
 * The header: the date line, plus the lines that continue it (a trailing
 * '|' or an unclosed parenthesis).
 *
 * @param {string[]} lines
 * @returns {{header: object|null, bodyStart: number}}
 */
function readHeader(lines) {
  const index = lines.findIndex((line) => DATE_AT_START.test(line));
  if (index === -1) return { bodyStart: 0, header: null };
  let raw = lines[index].trim();
  let next = index + 1;
  const open = (text) => (text.match(/\(/g) || []).length > (text.match(/\)/g) || []).length;
  while (next < lines.length && (/\|\s*$/.test(raw) || open(raw)) && !labelOf(lines[next])) {
    raw = `${raw} ${lines[next].trim()}`;
    next += 1;
    if (next - index > 3) break;
  }
  const [, m, d, y] = DATE_AT_START.exec(raw);
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const tokens = raw.replace(DATE_AT_START, '').split('|').map((t) => t.trim()).filter(Boolean);
  let grade = null;
  let gradeRaw = '';
  const pnlTokens = [];
  for (const token of tokens) {
    const parsed = parseGrade(token);
    if (parsed && !grade) {
      grade = parsed;
      gradeRaw = token;
    } else if (/\d/.test(token) && /[$kKmM]/.test(token)) {
      pnlTokens.push(token);
    } else if (!gradeRaw && /^[A-F]/.test(token) && token.length <= 4) {
      gradeRaw = token; // e.g. "C/A": kept raw, not normalised
    }
  }
  const pnlText = pnlTokens.join(' | ');
  const amounts = parseAmounts(pnlText);
  return {
    bodyStart: next,
    header: {
      date: `${year}${pad2(m)}${pad2(d)}`,
      grade: grade ? grade.grade : '',
      grade_raw: gradeRaw,
      grade_uncertain: grade ? grade.uncertain : false,
      pnl_note: amounts.length > 1 ? 'multiple_amounts' : (tokens.some((t) => /\?/.test(t) && !parseGrade(t)) ? 'unknown' : ''),
      pnl_text: pnlText,
      pnl_usd: amounts.length === 1 ? amounts[0] : null,
      raw,
    },
  };
}

/**
 * The section a line opens, or null.
 *
 * @param {string} line
 * @returns {{key: string, label: string, rest: string}|null}
 */
function labelOf(line) {
  const match = /^\s*([A-Z][A-Z /&']{1,60}?)\s*:\s*(.*)$/.exec(String(line || ''));
  if (!match) return null;
  const label = match[1].replace(/\s+/g, ' ').trim();
  const key = SECTION_LABELS.get(label);
  return key ? { key, label, rest: match[2].trim() } : null;
}

/**
 * The trade subject a line opens, or null.
 *
 * @param {string} line
 * @returns {{subject: string, tickers: string[], pnlText: string, pnlUsd: number|null, rest: string}|null}
 */
function subjectOf(line) {
  const match = SUBJECT_LINE.exec(String(line || '').trim());
  if (!match) return null;
  const subject = match[1].replace(/\s+/g, '');
  const parts = subject.split('/').filter(Boolean);
  if (parts.some((t) => NON_SUBJECTS.has(t))) return null;
  const tickers = parts.filter((t) => !THEME_WORDS.has(t));
  const themes = parts.filter((t) => THEME_WORDS.has(t));
  const rest = match[2].trim();
  // The P&L is the amount at the START of the rest: "+$80k", "-$10k", "+$0k....".
  const lead = /^[([]?\s*([+-]?\s*\$?\s*\d[\d,]*(?:\.\d+)?\s*[kKmM]?)/.exec(rest);
  const amounts = lead ? parseAmounts(lead[1]) : [];
  return {
    pnlText: lead ? lead[1].trim() : '',
    pnlUsd: amounts.length === 1 ? amounts[0] : null,
    rest,
    subject,
    themes,
    tickers,
  };
}

/**
 * The column names of a segment table, from the lines between "Segment"
 * and "Comments".
 *
 * The text layer wraps a header cell anywhere -- between words
 * (`In My` / `Favor`) and inside one (`Grad` / `e`, `Sizin` / `g`) -- so
 * the known names are matched with the spaces ignored, and an unknown
 * word falls back to one column per word.
 *
 * @param {string[]} headerLines
 * @returns {string[]}
 */
function readColumns(headerLines) {
  const words = headerLines.map((l) => l.trim().toLowerCase()).filter(Boolean).join(' ').split(/\s+/);
  const known = KNOWN_COLUMNS.map((name) => ({ name, squashed: name.replace(/\s+/g, '') }));
  const columns = [];
  let i = 0;
  while (i < words.length) {
    let matched = null;
    for (let j = words.length; j > i && !matched; j -= 1) {
      const squashed = words.slice(i, j).join('');
      const hit = known.find((k) => k.squashed === squashed);
      if (hit) matched = { end: j, name: hit.name };
    }
    if (matched) {
      columns.push(matched.name.replace(/\s+/g, '_'));
      i = matched.end;
    } else {
      columns.push(words[i]);
      i += 1;
    }
  }
  return columns;
}

/**
 * Parse one report card.
 *
 * @param {string[]|string} pages - the text of each page
 * @returns {{header: object|null, sections: object[], segments: object, trades: object[], issues: string[]}}
 */
function parseReportCard(pages) {
  const text = Array.isArray(pages) ? pages.join('\n') : String(pages || '');
  const raw = text.split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (FOOTER.test(raw[i])) {
      if (i + 1 < raw.length && PAGE_NUMBER.test(raw[i + 1])) i += 1;
      continue;
    }
    lines.push(raw[i].replace(/\s+$/, ''));
  }

  const issues = [];
  const { header, bodyStart } = readHeader(lines);
  if (!header) issues.push('no_header_date');

  const sections = [];
  const trades = [];
  const segments = { columns: [], rows: [] };
  let current = { key: 'preamble', label: '', lines: [] };
  let trade = null;
  let mode = 'prose';
  let tableHeader = [];
  let row = null;

  const closeProse = () => {
    if (trade) {
      trade.text = trade.lines.join('\n').trim();
      delete trade.lines;
      trades.push(trade);
      trade = null;
    }
    const body = current.lines.join('\n').trim();
    if (body || current.key !== 'preamble') {
      sections.push({ key: current.key, label: current.label, text: body });
    }
  };
  const closeRow = () => {
    if (row) {
      row.comment = row.commentLines.join(' ').replace(/\s+/g, ' ').trim();
      delete row.commentLines;
      segments.rows.push(row);
      row = null;
    }
  };

  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const label = labelOf(line);

    if (mode === 'table_header') {
      if (/^comments$/i.test(trimmed)) {
        segments.columns = readColumns(tableHeader);
        mode = 'table';
      } else {
        tableHeader.push(trimmed);
      }
      continue;
    }
    if (mode === 'table') {
      if (label) {
        closeRow();
        mode = 'prose';
      } else if (SEGMENT_LABEL.test(trimmed) && /^-/.test(nextNonEmpty(lines, i))) {
        // "close" can also be the last word of a wrapped comment; a real
        // row label is always followed by its first cell.
        closeRow();
        row = { cells: {}, commentLines: [], segment: trimmed.replace(/\s+/g, '') };
        row.pending = [...segments.columns];
        continue;
      } else if (row) {
        if (row.pending.length > 0) {
          if (!trimmed.startsWith('-') || trimmed.length > 8) {
            issues.push(`segment_cell_shape:${row.segment}`);
            row.pending = [];
          } else {
            row.cells[row.pending.shift()] = trimmed.slice(1).trim();
            continue;
          }
        }
        if (row.pending.length === 0) {
          row.commentLines.push(row.commentLines.length === 0 ? trimmed.replace(/^-/, '') : trimmed);
          continue;
        }
      } else {
        continue;
      }
    }

    if (/^segment$/i.test(trimmed) && mode === 'prose') {
      mode = 'table_header';
      tableHeader = [];
      continue;
    }
    if (label) {
      closeProse();
      current = { key: label.key, label: label.label, lines: label.rest ? [label.rest] : [] };
      continue;
    }
    const subject = subjectOf(line);
    if (subject && current.key !== 'goal' && current.key !== 'solution') {
      if (trade) {
        trade.text = trade.lines.join('\n').trim();
        delete trade.lines;
        trades.push(trade);
      }
      trade = {
        lines: [],
        ord: trades.length,
        pnl_text: subject.pnlText,
        pnl_usd: subject.pnlUsd,
        section: current.key,
        subject: subject.subject,
        themes: subject.themes,
        tickers: subject.tickers,
      };
      const after = subject.pnlText ? subject.rest.slice(subject.rest.indexOf(subject.pnlText) + subject.pnlText.length) : subject.rest;
      if (after.replace(/^[.\s]+/, '')) trade.lines.push(after.replace(/^[.\s]+/, ''));
      continue;
    }
    if (trade) trade.lines.push(line);
    else current.lines.push(line);
  }
  if (mode === 'table') closeRow();
  if (mode === 'table_header') issues.push('segment_table_unterminated');
  closeProse();

  // A card whose header carries no grade may state it in a GRADE section.
  if (header && !header.grade) {
    const gradeSection = sections.find((s) => s.key === 'grade');
    const parsed = gradeSection ? parseGrade(gradeSection.text.split(/\s/)[0]) : null;
    if (parsed) {
      header.grade = parsed.grade;
      header.grade_uncertain = parsed.uncertain;
      header.grade_source = 'grade_section';
    }
  }
  if (header && !header.grade_source) header.grade_source = header.grade ? 'header' : '';

  return { header, issues, sections, segments, trades };
}

module.exports = {
  SECTION_LABELS,
  THEME_WORDS,
  parseAmounts,
  parseGrade,
  parseReportCard,
  readColumns,
};
