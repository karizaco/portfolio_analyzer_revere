'use strict';

/**
 * plechac card-grid portfolio screenshot reader.
 *
 * The 2026-04-15 main book is a masonry grid of cards: ticker on top,
 * percentage directly below in the same column. The XTB POZICE / Overview
 * readers do not cover this layout (docs/TODO.md).
 *
 * Input is a frozen OCR word list (same contract as the other plechac
 * readers): { words: [{ text, left, top, width, height, confidence? }] }.
 *
 * A reading is published only when:
 *   1. a ticker-shaped token is found
 *   2. a percent token sits BELOW it in the same column (within x tolerance)
 *   3. weights that look like book shares sum near 100% (reported, not forced)
 */

const { marketTickerOf } = require('./symbols');

const TICKER_RE = /^[A-Z][A-Z0-9.\-]{0,6}$/;
const PERCENT_RE = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/;

function parsePercent(text) {
  const raw = String(text || '').replace(/\s+/g, '').replace(',', '.');
  const match = PERCENT_RE.exec(raw.replace(/%/g, '') + (String(text).includes('%') ? '%' : ''));
  // Accept bare numbers that look like weights when paired under a ticker.
  const bare = String(text || '').trim().replace(',', '.');
  const n = Number(bare.replace(/%/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 100) return null;
  // Prefer tokens that look like percentages (have % or a decimal).
  if (String(text).includes('%') || /\d[.,]\d/.test(String(text))) return n;
  // Whole numbers 1-99 are allowed (broker sometimes omits %).
  if (Number.isInteger(n) && n >= 1 && n <= 99) return n;
  return null;
}

function isTickerToken(text) {
  const t = String(text || '').replace(/[^A-Za-z0-9.\-]/g, '').toUpperCase();
  if (!TICKER_RE.test(t)) return false;
  if (t === 'ETF' || t === 'USD' || t === 'EUR' || t === 'TOTAL') return false;
  return t;
}

function centreX(word) {
  return word.left + (word.width || 0) / 2;
}

function centreY(word) {
  return word.top + (word.height || 0) / 2;
}

/**
 * @param {{words?: object[]}|object[]} ocr
 * @returns {{positions: object[], weight_sum: number|null, notes: string[]}}
 */
function readCardGrid(ocr) {
  const words = Array.isArray(ocr) ? ocr : (ocr && ocr.words) || [];
  const notes = [];
  if (!words.length) {
    return { positions: [], weight_sum: null, notes: ['no words'] };
  }

  const tickers = [];
  const percents = [];
  for (const word of words) {
    const ticker = isTickerToken(word.text);
    if (ticker) {
      tickers.push({ ...word, ticker });
      continue;
    }
    const pct = parsePercent(word.text);
    if (pct != null) percents.push({ ...word, pct });
  }

  // Median ticker width as a column-tolerance scale.
  const widths = tickers.map((w) => w.width || 40).sort((a, b) => a - b);
  const medianW = widths.length ? widths[Math.floor(widths.length / 2)] : 40;
  const xTol = Math.max(30, medianW * 0.9);
  const yMin = 8;
  const yMax = Math.max(80, medianW * 3);

  const usedPct = new Set();
  const positions = [];
  for (const ticker of tickers) {
    const tx = centreX(ticker);
    const ty = centreY(ticker);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < percents.length; i += 1) {
      if (usedPct.has(i)) continue;
      const pct = percents[i];
      const px = centreX(pct);
      const py = centreY(pct);
      const dx = Math.abs(px - tx);
      const dy = py - ty;
      if (dx > xTol) continue;
      if (dy < yMin || dy > yMax) continue;
      const score = dx + dy * 0.25;
      if (score < bestScore) {
        best = { index: i, pct: pct.pct, word: pct };
        bestScore = score;
      }
    }
    if (!best) continue;
    usedPct.add(best.index);
    const market = marketTickerOf(ticker.ticker) || ticker.ticker;
    positions.push({
      ticker: market,
      broker_ticker: ticker.ticker,
      weight_pct: best.pct,
      source: 'card_grid',
      evidence: `${ticker.ticker} ${best.pct}%`,
    });
  }

  // Merge duplicate tickers by summing weights (two exchange lines).
  const byTicker = new Map();
  for (const row of positions) {
    const prev = byTicker.get(row.ticker);
    if (!prev) {
      byTicker.set(row.ticker, { ...row });
      continue;
    }
    prev.weight_pct = Number(prev.weight_pct) + Number(row.weight_pct);
    prev.evidence = `${prev.evidence} | ${row.evidence}`;
  }
  const merged = [...byTicker.values()].sort((a, b) => b.weight_pct - a.weight_pct);
  const weightSum = merged.reduce((sum, row) => sum + Number(row.weight_pct || 0), 0);
  if (!merged.length) notes.push('no ticker/percent pairs');
  else if (weightSum < 85 || weightSum > 115) {
    notes.push(`weight_sum=${weightSum.toFixed(2)} outside 85-115; publish with caution`);
  }

  return {
    positions: merged,
    weight_sum: merged.length ? weightSum : null,
    notes,
  };
}

module.exports = {
  isTickerToken,
  parsePercent,
  readCardGrid,
};
