'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Read a day's mood out of the StockTwits messages.
//
// For every symbol and every day it counts the messages, the platform's own
// labels and this project's own reading of the same texts, and writes the
// reading.
//
// THE NUMBER THAT MATTERS IS THE AGREEMENT
//
// The platform's label is a HUMAN label: the person who wrote the message
// tagged it Bullish or Bearish. This project's reader reads the same text
// with its own vocabulary. So the two can be COMPARED -- and the agreement
// is the measurement of the reader.
//
// A row with no labelled message has NO agreement number, and that is
// `null` rather than zero: an unmeasured agreement is not a disagreement.
//
// Usage:
//   node tools/extractStockTwitsReadings.js
//   node tools/extractStockTwitsReadings.js --symbol AAPL --json

const { openCatalog, replaceReadings } = require('../src/stocktwits/store');
const { readSentiment } = require('../src/stocktwits/sentiment');

const PARSER_VERSION = 'stocktwits-1';

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  symbol: (readFlag('--symbol') || '').toUpperCase(),
  json: argv.includes('--json'),
};

/**
 * The readings of one symbol.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} symbol
 * @returns {object[]}
 */
function buildReadings(db, symbol) {
  const rows = db.prepare(`
    SELECT message_id, created_date, sentiment_label, sentiment_own, body, likes
    FROM stocktwits_messages
    WHERE symbol = ? AND created_date <> ''
    ORDER BY created_date
  `).all(symbol);

  // The reader is applied to the STORED BODY, not to a stored reading. A
  // change to the vocabulary is then picked up by re-running the extractor
  // -- with no network and no re-fetch -- and the row that carries the
  // platform's label is the one that measures the change.
  const update = db.prepare('UPDATE stocktwits_messages SET sentiment_own = ? WHERE message_id = ?');

  const byDay = new Map();
  for (const row of rows) {
    const day = row.created_date;
    if (!byDay.has(day)) {
      byDay.set(day, {
        symbol,
        reading_date: day,
        messages: 0,
        labelled: 0,
        label_bullish: 0,
        label_bearish: 0,
        own_bullish: 0,
        own_bearish: 0,
        agree: 0,
        own_decided: 0,
        own_decided_agree: 0,
        top_message: '',
        top_message_likes: null,
        evidence_text: '',
      });
    }
    const reading = byDay.get(day);
    reading.messages += 1;

    const label = String(row.sentiment_label || '').toLowerCase();
    if (label === 'bullish') reading.label_bullish += 1;
    else if (label === 'bearish') reading.label_bearish += 1;
    if (label) reading.labelled += 1;

    const own = readSentiment(row.body).stance;
    if (row.sentiment_own !== own) update.run(own, row.message_id);
    if (own === 'bullish') reading.own_bullish += 1;
    else if (own === 'bearish') reading.own_bearish += 1;

    // The agreement is over the messages that carry BOTH a label and this
    // project's reading. A reader that says "neutral" has not agreed with
    // a label, and it counts as a disagreement -- which is the honest
    // reading of "how often does the reader agree".
    if (label) {
      reading.own_decided += (own === 'bullish' || own === 'bearish') ? 1 : 0;
      if (own === label) reading.agree += 1;
      if (own === 'bullish' || own === 'bearish') {
        reading.own_decided_agree += (own === label) ? 1 : 0;
      }
    }

    const likes = row.likes === null || row.likes === undefined ? null : Number(row.likes);
    const likesValue = likes && Number.isFinite(likes) ? likes : 0;
    const currentTop = reading.top_message_likes === null ? -1 : reading.top_message_likes;
    if (likesValue > currentTop) {
      reading.top_message = String(row.body || '');
      reading.top_message_likes = likes;
      reading.evidence_text = String(row.body || '');
    }
  }

  return [...byDay.values()].map((reading) => {
    const decided = reading.own_bullish + reading.own_bearish;
    return {
      ...reading,
      label_net: reading.labelled ? (reading.label_bullish - reading.label_bearish) / reading.labelled : null,
      own_net: decided ? (reading.own_bullish - reading.own_bearish) / decided : null,
      agreement: reading.labelled ? reading.agree / reading.labelled : null,
      precision: reading.own_decided ? reading.own_decided_agree / reading.own_decided : null,
      coverage: reading.labelled ? reading.own_decided / reading.labelled : null,
      parser_version: PARSER_VERSION,
    };
  });
}

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const symbols = options.symbol
    ? [options.symbol]
    : db.prepare('SELECT DISTINCT symbol FROM stocktwits_messages ORDER BY symbol').all().map((row) => String(row.symbol));

  const all = [];
  for (const symbol of symbols) all.push(...buildReadings(db, symbol));
  if (!options.json) replaceReadings(db, symbols, all);

  const labelled = all.reduce((sum, row) => sum + row.labelled, 0);
  const agree = all.reduce((sum, row) => sum + Math.round((row.agreement || 0) * row.labelled), 0);
  const decided = all.reduce((sum, row) => sum + row.own_decided, 0);
  const decidedAgree = all.reduce((sum, row) => sum + row.own_decided_agree, 0);

  const summary = {
    symbols: symbols.length,
    days: all.length,
    messages: all.reduce((sum, row) => sum + row.messages, 0),
    labelled,
    agreement: labelled ? agree / labelled : null,
    precision: decided ? decidedAgree / decided : null,
    coverage: labelled ? decided / labelled : null,
  };

  if (options.json) {
    console.log(JSON.stringify({ summary, readings: all }, null, 2));
  } else {
    console.log(`symbols ${summary.symbols}  days ${summary.days}  messages ${summary.messages}  labelled ${summary.labelled}`);
    console.log(summary.agreement === null
      ? 'no message carries a platform label yet, so there is no agreement to measure'
      : `agreement with the platform's own label: ${(summary.agreement * 100).toFixed(1)}%`);
    console.log(summary.precision === null
      ? 'the reader has not taken a side on any labelled message yet'
      : `precision when the reader takes a side: ${(summary.precision * 100).toFixed(1)}%  (coverage ${(summary.coverage * 100).toFixed(1)}%)`);
    for (const row of all.slice(-12)) {
      console.log(`  ${row.symbol.padEnd(8)} ${row.reading_date} msgs=${String(row.messages).padStart(3)} labelled=${String(row.labelled).padStart(3)} label_net=${row.label_net === null ? '-' : row.label_net.toFixed(2)} own_net=${row.own_net === null ? '-' : row.own_net.toFixed(2)} agreement=${row.agreement === null ? '-' : (row.agreement * 100).toFixed(0) + '%'}`);
    }
  }
  db.close();
}

main();


