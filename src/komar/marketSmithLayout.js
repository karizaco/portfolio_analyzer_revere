'use strict';

/**
 * MarketSmith screener geometry for Komar era-A sessions.
 *
 * Separate from the TradingView right-edge panel (`panelLayout.js`).
 * Era A (2022-01 -> ~2023-05) sometimes shows MarketSmith with a BOTTOM
 * screener table, not the right-hand holdings list.
 *
 * Header (author's screen): Symbol | Name | Type | Ind Group Rank |
 * Ind Risk Level | Ind Gr | % Chg YTD | Ind Mkt Val | Number of Stocks
 *
 * Fractions are deliberate placeholders measured from plan notes until
 * live frames pin them (`tools/extractKomarPanels.js` / a MarketSmith
 * crop pass). Wrong holdings are worse than missing ones -- production
 * wiring stays gated on fixtures + measure.
 */

const MARKETSMITH_ERAS = [
  {
    era: 'A',
    from: '20220101',
    to: '20230531',
    platform: 'MarketSmith',
    header: [
      'Symbol', 'Name', 'Type', 'Ind Group Rank', 'Ind Risk Level',
      'Ind Gr', '% Chg YTD', 'Ind Mkt Val', 'Number of Stocks',
    ],
    columns: [
      'symbol', 'name', 'type', 'ind_group_rank', 'ind_risk_level',
      'ind_gr', 'chg_ytd', 'ind_mkt_val', 'number_of_stocks',
    ],
    note: 'Bottom screener table; geometry distinct from TradingView right panel',
  },
];

/** Bottom-band crop as fractions of the frame (plan-default; re-pin on media). */
const MARKETSMITH_REGION = {
  left: 0.02,
  top: 0.62,
  width: 0.96,
  height: 0.36,
};

function marketSmithEraForDate(dateKey) {
  const date = String(dateKey || '');
  if (/^\d{8}$/.test(date)) {
    for (const era of MARKETSMITH_ERAS) {
      if (date >= era.from && date <= era.to) return era;
    }
  }
  return null;
}

function marketSmithRegionForFrame(dateKey, frame) {
  const era = marketSmithEraForDate(dateKey);
  if (!era) return null;
  const region = MARKETSMITH_REGION;
  const width = Number(frame && frame.width) || 0;
  const height = Number(frame && frame.height) || 0;
  if (width < 1 || height < 1) return null;
  return {
    left: Math.max(0, Math.floor(width * region.left)),
    top: Math.max(0, Math.floor(height * region.top)),
    width: Math.max(1, Math.floor(width * region.width)),
    height: Math.max(1, Math.floor(height * region.height)),
    era: era.era,
    columns: era.columns.slice(),
    header: era.header.slice(),
  };
}

function isMarketSmithHeaderRow(words) {
  const labels = (words || [])
    .map((word) => String(word.text || word || '').toLowerCase().replace(/[^a-z%]/g, ''))
    .filter(Boolean);
  if (!labels.length) return false;
  const joined = labels.join(' ');
  const hits = [
    joined.includes('symbol'),
    joined.includes('name'),
    joined.includes('type'),
    joined.includes('indgrouprank') || (joined.includes('ind') && joined.includes('rank')),
    joined.includes('chgytd') || joined.includes('%chgytd') || joined.includes('chgytd'),
  ].filter(Boolean).length;
  return hits >= 3;
}

module.exports = {
  MARKETSMITH_ERAS,
  MARKETSMITH_REGION,
  isMarketSmithHeaderRow,
  marketSmithEraForDate,
  marketSmithRegionForFrame,
};
