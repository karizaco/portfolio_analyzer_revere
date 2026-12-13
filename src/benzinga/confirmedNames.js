'use strict';

/**
 * Benzinga spoken-name gate: reject common false positives from
 * surveyBenzingaNames candidate resolution (Phase 3 scale prep).
 *
 * A candidate that maps a conversational English word to a tiny SEC
 * registrant is noise. Confirmed names stay empty until a human review
 * list is checked in; the reject list is safe to ship immediately.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Spoken tokens that must never become tickers via name resolution. */
const REJECT_SPOKEN = new Set([
  'okay', 'good', 'one', 'people', 'chicago', 'everything', 'take', 'great',
  'tom', 'mesh', 'right', 'really', 'going', 'about', 'after', 'before',
  'first', 'last', 'next', 'today', 'tomorrow', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'market', 'markets', 'stock', 'stocks',
  'call', 'put', 'puts', 'calls', 'long', 'short', 'high', 'low', 'open',
  'close', 'volume', 'price', 'prices', 'trade', 'trades', 'trading',
  'show', 'guys', 'folks', 'team', 'name', 'names', 'thing', 'things',
  'kind', 'sort', 'way', 'ways', 'look', 'looks', 'looking', 'watch',
  'watching', 'see', 'seeing', 'come', 'coming', 'back', 'down', 'up',
]);

/**
 * Load optional confirmed spoken→ticker pairs from
 * config/benzinga_confirmed_names.csv (spoken,ticker).
 * Missing file → empty map (safe default).
 * @returns {Map<string, string>} lowercased spoken → ticker
 */
function loadBenzingaConfirmedNames(filePath) {
  const file = filePath || path.join(ROOT, 'config', 'benzinga_confirmed_names.csv');
  const out = new Map();
  if (!fs.existsSync(file)) return out;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [spoken, ticker] = line.split(',').map((c) => String(c || '').trim());
    if (!spoken || !ticker) continue;
    out.set(spoken.toLowerCase(), ticker.toUpperCase());
  }
  return out;
}

function isRejectedSpokenName(spoken) {
  const key = String(spoken || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  if (!key) return true;
  if (REJECT_SPOKEN.has(key)) return true;
  // Single very common English words with no capital form in speech.
  if (/^(the|and|for|with|from|this|that|have|been|were|was|are|is)$/i.test(key)) return true;
  return false;
}

/**
 * Filter name-finder hits before they become signals.
 * @param {object[]} names - from findEnglishCompanyNames
 * @param {Map<string,string>} [confirmed]
 */
function filterBenzingaNames(names, confirmed) {
  const conf = confirmed || loadBenzingaConfirmedNames();
  const out = [];
  for (const name of names || []) {
    const spoken = name.spoken || name.candidate || '';
    if (isRejectedSpokenName(spoken)) continue;
    const key = String(spoken).toLowerCase();
    if (conf.has(key)) {
      out.push({ ...name, ticker: conf.get(key), confirmed: true });
      continue;
    }
    // A name that resolved through the GENERATED SEC table arrives as a
    // CANDIDATE with no ticker -- it is a proposal for the confirmed
    // table to grow from, not a holding. A name that TIES arrives with
    // an `ambiguous` list and no ticker, because a wrong holding is
    // worse than a missing one. The shared resolver
    // (`src/sevcik/companyNames.js`) already refuses both, so the only
    // thing left to refuse here is a name with no ticker at all.
    //
    // It used to test `name.confirmed` -- a field the name finder never
    // set -- so it refused EVERY name, and the whole spoken-name path
    // published nothing.
    if (!name.ticker) continue;
    out.push(name);
  }
  return out;
}

module.exports = {
  REJECT_SPOKEN,
  loadBenzingaConfirmedNames,
  isRejectedSpokenName,
  filterBenzingaNames,
};
