'use strict';

const SOURCE_PAGE_URL = 'https://samswingtrades.com/trades/';
const PARSER_VERSION = 'sam-swing-trades-table-v2';
const DETAIL_PARSER_VERSION = 'sam-swing-trades-detail-v1';

const MONTHS = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (match, digits) => String.fromCodePoint(Number(digits)))
    .replace(/&#x([0-9a-f]+);/gi, (match, digits) => String.fromCodePoint(parseInt(digits, 16)));
}

function cellText(html) {
  return decodeEntities(String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDate(value) {
  const match = String(value || '').trim().match(/^([A-Za-z]{3})\w*\s+(\d{1,2}),\s*(\d{4})$/);
  if (!match) throw new Error('unrecognized trade date: ' + value);
  const month = MONTHS[match[1].slice(0, 3).toLowerCase()];
  if (!month) throw new Error('unrecognized trade month: ' + value);
  return match[3] + '-' + month + '-' + match[2].padStart(2, '0');
}

function tradeHref(cell) {
  const match = String(cell || '').match(/<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1/i);
  if (!match) throw new Error('trade row has no ticker link');
  const url = new URL(decodeEntities(match[2]), SOURCE_PAGE_URL);
  if (url.hostname !== 'samswingtrades.com' || !url.pathname.startsWith('/trades/')) {
    throw new Error('unexpected trade URL: ' + url.href);
  }
  return url.href;
}

function parseTradesPage(html, options = {}) {
  const observedAt = String(options.observedAt || new Date().toISOString().slice(0, 10));
  const rows = [...String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const trades = [];

  for (const row of rows) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => cell[1]);
    if (cells.length !== 4) continue;

    const soldLabel = cellText(cells[0]);
    const ticker = cellText(cells[1]).toUpperCase();
    const returnLabel = cellText(cells[2]);
    const heldLabel = cellText(cells[3]);
    if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker)) continue;

    const returnMatch = returnLabel.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
    const heldMatch = heldLabel.match(/(\d+)\s*d\b/i);
    if (!returnMatch || !heldMatch) {
      throw new Error('incomplete trade row for ' + ticker + ': ' + [soldLabel, returnLabel, heldLabel].join(' | '));
    }

    const tradeUrl = tradeHref(cells[1]);
    const tradeId = new URL(tradeUrl).pathname.replace(/\/+$/, '').split('/').pop();
    trades.push({
      trade_id: tradeId,
      ticker,
      sold_date: parseDate(soldLabel),
      return_pct: Number(returnMatch[1]),
      held_trading_days: Number(heldMatch[1]),
      trade_url: tradeUrl,
      source_page_url: SOURCE_PAGE_URL,
      first_observed_at: observedAt,
      evidence_text: [soldLabel, ticker, returnLabel, heldLabel].join(' | '),
      parser_version: PARSER_VERSION,
    });
  }

  if (!trades.length) throw new Error('no closed-trade rows found at ' + SOURCE_PAGE_URL);
  const ids = new Set();
  for (const trade of trades) {
    if (ids.has(trade.trade_id)) throw new Error('duplicate trade id: ' + trade.trade_id);
    ids.add(trade.trade_id);
  }
  return trades;
}

function parseTradeDetailsPage(html, trade) {
  const text = cellText(html);
  const boughtMatch = text.match(/\bBought\s+([A-Za-z]{3,9}\s+\d{1,2},\s*\d{4})\b/i);
  const soldMatch = text.match(/\bSold\s+([A-Za-z]{3,9}\s+\d{1,2},\s*\d{4})\b/i);
  const heldMatch = text.match(/\bDays\s+held\s*\(trading\)\s*(\d+)\b/i);
  if (!boughtMatch || !soldMatch || !heldMatch) {
    throw new Error('trade detail page is missing a labelled buy, sell, or held-days field: ' + trade.trade_url);
  }

  const boughtDate = parseDate(boughtMatch[1]);
  const soldDate = parseDate(soldMatch[1]);
  const heldTradingDays = Number(heldMatch[1]);
  if (soldDate !== trade.sold_date) throw new Error('detail sold date disagrees with all-trades row: ' + trade.trade_url);
  if (heldTradingDays !== Number(trade.held_trading_days)) {
    throw new Error('detail held-days value disagrees with all-trades row: ' + trade.trade_url);
  }
  if (boughtDate > soldDate) throw new Error('detail bought date is after sold date: ' + trade.trade_url);

  return {
    ...trade,
    bought_date: boughtDate,
    detail_verified: true,
    detail_evidence: `Bought ${boughtMatch[1]} | Sold ${soldMatch[1]} | ${heldTradingDays} trading days`,
    detail_parser_version: DETAIL_PARSER_VERSION,
  };
}

module.exports = {
  DETAIL_PARSER_VERSION,
  PARSER_VERSION,
  SOURCE_PAGE_URL,
  parseTradeDetailsPage,
  parseTradesPage,
};
