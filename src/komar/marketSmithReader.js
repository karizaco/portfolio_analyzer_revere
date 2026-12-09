'use strict';

/**
 * Read a Komar MarketSmith bottom screener (stub).
 *
 * Geometry and header rules live in `marketSmithLayout.js`. Full OCR
 * wiring waits on pinned fixtures -- this module only exposes the
 * contract and a dry path that returns empty rows with notes when the
 * date is outside era A or no frame is supplied.
 */

const {
  isMarketSmithHeaderRow,
  marketSmithEraForDate,
  marketSmithRegionForFrame,
} = require('./marketSmithLayout');

/**
 * @param {string} framePath
 * @param {object} [options]
 * @param {string} [options.dateKey]
 * @param {{width:number,height:number}} [options.frameSize] - when pixels are not loaded yet
 * @returns {Promise<object>}
 */
async function readKomarMarketSmith(framePath, options = {}) {
  const notes = [];
  const dateKey = options.dateKey || '';
  const era = marketSmithEraForDate(dateKey);
  if (!era) {
    notes.push('date outside MarketSmith era A (or undated)');
    return {
      era: null,
      region: null,
      rows: [],
      header: [],
      notes,
      frame_path: framePath || '',
    };
  }

  const frameSize = options.frameSize || null;
  const region = frameSize
    ? marketSmithRegionForFrame(dateKey, frameSize)
    : null;
  if (!region) {
    notes.push('frame size required to crop MarketSmith region (stub; OCR not run)');
  } else {
    notes.push('MarketSmith OCR path not wired; region computed only');
  }

  return {
    era: era.era,
    region,
    rows: [],
    header: era.header.slice(),
    columns: era.columns.slice(),
    notes,
    frame_path: framePath || '',
  };
}

module.exports = {
  isMarketSmithHeaderRow,
  readKomarMarketSmith,
};
