'use strict';

const { parseCsvRecords } = require('../io/readCsv');
const { PARSER_VERSION } = require('./source');

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function text(value) {
  return String(value == null ? '' : value).trim();
}

function cellKey(value) {
  return text(value).toUpperCase().replace(/\s+/g, ' ');
}

function finiteNumber(value) {
  const raw = text(value).replace(/[$,]/g, '');
  if (!raw) return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

function percentNumber(value) {
  const raw = text(value);
  const match = /^([+-]?\d+(?:\.\d+)?)%$/.exec(raw);
  return match ? Number(match[1]) : null;
}

function monthDay(value) {
  const match = /^(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s*-?\s*(\d{1,2})$/i.exec(text(value));
  if (!match) return null;
  const month = MONTHS[match[1].slice(0, 3).toLowerCase()];
  const day = Number(match[2]);
  const daysInMonth = month ? new Date(Date.UTC(2024, month, 0)).getUTCDate() : 0;
  if (!month || day < 1 || day > daysInMonth) return null;
  return { month, day, sort: month * 100 + day };
}

function isoDate(year, md) {
  if (!md) return '';
  return `${year}-${String(md.month).padStart(2, '0')}-${String(md.day).padStart(2, '0')}`;
}

/**
 * Resolve a month/day token from a year tab.
 *
 * The tab name is the exit-year hint. An entry whose month/day is later than
 * its exit month/day belongs to the previous calendar year.
 */
function resolveDate(value, sheetYear, otherValue, role) {
  const md = monthDay(value);
  if (!md) return '';
  const year = Number(sheetYear);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return '';
  if (role === 'entry') {
    const other = monthDay(otherValue);
    return isoDate(other && md.sort > other.sort ? year - 1 : year, md);
  }
  return isoDate(year, md);
}

function tickerCandidate(rawSymbol) {
  const words = text(rawSymbol).toUpperCase().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = words[0] === 'SHORT' ? words[1] : words[0];
  return String(first || '').replace(/[^A-Z0-9.-]/g, '');
}

function validTicker(value) {
  return /^[A-Z][A-Z0-9.-]*$/.test(String(value || ''));
}

/**
 * Parse an Ivanhoff symbol without losing the original contract text.
 *
 * A source-specific parser is required here: normaliseTicker() cannot turn
 * "NVDA Jan16 $190 Calls" into both NVDA and its contract.
 */
function parseInstrument(rawSymbol) {
  const raw = text(rawSymbol);
  const upper = raw.toUpperCase();
  const warnings = [];
  const ticker = tickerCandidate(raw);
  const short = /^SHORT\s+/i.test(raw);
  const optionType = /\b(PUT|PUTS|PUTA)\b/i.test(raw) ? 'put'
    : /\b(CALL|CALLS|CALS)\b/i.test(raw) ? 'call' : '';
  const spread = /\bSPREADS?\b/i.test(raw) || /\d+(?:\.\d+)?\s*-\s*\$?\d+(?:\.\d+)?/.test(raw);
  const hasOptionShape = Boolean(optionType || /\$\s*\d+(?:\.\d+)?/.test(raw) || spread);
  const isKnownTicker = validTicker(ticker);

  if (!raw) warnings.push('missing_symbol');
  if (!isKnownTicker) warnings.push('invalid_underlying_candidate');
  if (hasOptionShape && !optionType) warnings.push('option_type_missing');
  if (/\bCALS\b|\bPUTA\b/i.test(raw)) warnings.push('source_typo_alias');
  if (short && !isKnownTicker) warnings.push('invalid_short_underlying');

  const direction = short || optionType === 'put' ? 'bearish'
    : optionType === 'call' ? 'bullish'
      : (!hasOptionShape && isKnownTicker ? 'bullish' : '');
  const instrumentKind = hasOptionShape ? 'option' : (isKnownTicker ? 'equity' : 'unknown');
  const expiryMatch = /\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z-]*\s*\d{1,2}\b/i.exec(raw);
  const strikes = [...raw.matchAll(/\$?\s*(\d+(?:\.\d+)?)\s*(?:-\s*\$?\s*(\d+(?:\.\d+)?))?/g)]
    .map((match) => ({ low: Number(match[1]), high: match[2] ? Number(match[2]) : Number(match[1]) }))
    .filter((match) => Number.isFinite(match.low));
  const strike = strikes.length ? strikes[strikes.length - 1] : null;

  return {
    ticker: isKnownTicker ? ticker : '',
    instrument_kind: instrumentKind,
    option_type: optionType,
    contract_text: isKnownTicker ? raw.slice(raw.toUpperCase().indexOf(ticker) + ticker.length).trim() : raw,
    expiry_text: expiryMatch ? expiryMatch[0] : '',
    strike_low: strike ? strike.low : null,
    strike_high: strike ? strike.high : null,
    direction,
    parse_status: warnings.some((warning) => warning === 'missing_symbol' || warning === 'invalid_underlying_candidate')
      ? 'rejected_symbol' : (warnings.length ? 'ambiguous_symbol' : 'ok'),
    warnings,
  };
}

function evidenceFor(row) {
  return [
    row.raw_symbol,
    row.entry_date_raw ? `entry ${row.entry_price_raw || row.entry_price} ${row.entry_date_raw}` : `entry ${row.entry_price_raw || row.entry_price}`,
    row.exit_date_raw ? `exit ${row.exit_price_raw || row.exit_price} ${row.exit_date_raw}` : `exit ${row.exit_price_raw || row.exit_price}`,
    row.result_raw,
    row.comments,
  ].filter(Boolean).join(' | ');
}

function findHeader(records) {
  for (let index = 0; index < records.length; index += 1) {
    const row = records[index] || [];
    if (cellKey(row[0]) === 'SYMBOL' && cellKey(row[1]) === 'ENTRY') return index;
  }
  return -1;
}

function isSubheader(row) {
  return cellKey(row[1]) === 'PRICE' && cellKey(row[2]) === 'DATE';
}

function normalizeRow(record, source) {
  const hasDates = source.has_dates;
  const expected = hasDates ? 7 : 5;
  const cells = [...record];
  while (cells.length < expected) cells.push('');
  if (cells.length > expected) {
    return { rejected: { source_row: source.source_row, raw_cells: cells, reason: 'too_many_columns' } };
  }

  const rawSymbol = text(cells[0]);
  if (!rawSymbol) return { skip: true };
  const entryPriceRaw = text(cells[1]);
  const entryDateRaw = hasDates ? text(cells[2]) : '';
  const exitPriceRaw = hasDates ? text(cells[3]) : text(cells[2]);
  const exitDateRaw = hasDates ? text(cells[4]) : '';
  const resultRaw = hasDates ? text(cells[5]) : text(cells[3]);
  const comments = hasDates ? text(cells[6]) : text(cells[4]);
  const instrument = parseInstrument(rawSymbol);
  const warnings = [...instrument.warnings];
  const entryPrice = finiteNumber(entryPriceRaw);
  const exitPrice = finiteNumber(exitPriceRaw);
  const resultPct = percentNumber(resultRaw);
  if (entryPrice == null) warnings.push('entry_price_not_numeric');
  if (exitPrice == null) warnings.push('exit_price_not_numeric');
  if (resultPct == null) warnings.push('result_not_percentage');

  const entryDate = hasDates ? resolveDate(entryDateRaw, source.sheet_year, exitDateRaw, 'entry') : '';
  const exitDate = hasDates ? resolveDate(exitDateRaw, source.sheet_year, '', 'exit') : '';
  if (hasDates && entryDateRaw && !entryDate) warnings.push('entry_date_unparsed');
  if (hasDates && exitDateRaw && !exitDate) warnings.push('exit_date_unparsed');

  const row = {
    row_key: `${source.sheet_name}:${source.source_row}`,
    sheet_name: source.sheet_name,
    sheet_gid: source.sheet_gid,
    source_row: source.source_row,
    raw_symbol: rawSymbol,
    ticker: instrument.ticker,
    instrument_kind: instrument.instrument_kind,
    option_type: instrument.option_type,
    contract_text: instrument.contract_text,
    expiry_text: instrument.expiry_text,
    strike_low: instrument.strike_low,
    strike_high: instrument.strike_high,
    entry_price: entryPrice,
    entry_price_raw: entryPriceRaw,
    entry_date: entryDate,
    entry_date_raw: entryDateRaw,
    exit_price: exitPrice,
    exit_price_raw: exitPriceRaw,
    exit_date: exitDate,
    exit_date_raw: exitDateRaw,
    result_pct: resultPct,
    result_raw: resultRaw,
    comments,
    direction: instrument.direction,
    parse_status: warnings.length ? (instrument.parse_status === 'ok' ? 'needs_review' : instrument.parse_status) : 'ok',
    parse_warnings_json: JSON.stringify(warnings),
    evidence_text: '',
    parser_version: PARSER_VERSION,
  };
  row.evidence_text = evidenceFor(row);
  return { row };
}

/**
 * Parse one published year tab. The FAQ tab intentionally produces no rows.
 *
 * @param {string} csvText
 * @param {{name: string, gid: string}} sheet
 * @returns {{rows: object[], rejected: object[], warnings: string[], has_dates: boolean}}
 */
function parseSheetCsv(csvText, sheet) {
  const records = parseCsvRecords(csvText);
  const sheetName = text(sheet && sheet.name);
  if (sheetName.toUpperCase() === 'FAQ') {
    return { rows: [], rejected: [], warnings: ['faq_sheet'], has_dates: false, row_count: records.length };
  }
  const headerIndex = findHeader(records);
  if (headerIndex < 0) {
    return { rows: [], rejected: [], warnings: ['trade_header_not_found'], has_dates: false, row_count: records.length };
  }
  const header = records[headerIndex];
  const hasDates = header.length >= 7;
  const sheetYear = /^\d{4}$/.test(sheetName) ? Number(sheetName) : 0;
  const rows = [];
  const rejected = [];
  const warnings = [];
  for (let index = headerIndex + 1; index < records.length; index += 1) {
    const record = records[index];
    if (!record || record.every((cell) => !text(cell)) || isSubheader(record)) continue;
    const result = normalizeRow(record, {
      has_dates: hasDates,
      sheet_name: sheetName,
      sheet_gid: String(sheet && sheet.gid || ''),
      sheet_year: sheetYear,
      source_row: index + 1,
    });
    if (result.skip) continue;
    if (result.rejected) rejected.push(result.rejected);
    else rows.push(result.row);
  }
  if (!rows.length && !warnings.includes('trade_header_not_found')) warnings.push('no_trade_rows');
  return { rows, rejected, warnings, has_dates: hasDates, row_count: records.length };
}

module.exports = {
  findHeader,
  finiteNumber,
  monthDay,
  parseInstrument,
  parseSheetCsv,
  percentNumber,
  resolveDate,
};
