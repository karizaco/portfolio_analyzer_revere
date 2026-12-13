'use strict';

/**
 * Which tokens of a Telegram post are INSTRUMENTS.
 *
 * WHY THIS IS THE SOURCE'S OWN MODULE
 *
 * The channels here write instruments in three ways that no other source in
 * this project uses, and each one has to be read differently:
 *
 *   A PAIR      "XMR/USDT" -- a crypto pair, base and quote.
 *   A CASHTAG   "#BEAMX"  -- written the way a chart's ticker is written.
 *   A TOKEN     "AAPL"     -- a bare capitalised token, which may be a
 *                              ticker or an ordinary word.
 *
 * The Discord reader has a rule for the third case and it is the rule here
 * too: a bare token must be KNOWN. A ticker this list does not know is a
 * ticker that listed after the list was made, so a miss is "no preference",
 * never "wrong" (see src/normalize/marketTickers.js).
 *
 * WHAT COUNTS AS KNOWN
 *
 *   the market table  -- the SEC's own registrant list. It is an ARBITER:
 *                        it is the whole market, not an allow-list, so it
 *                        decides between readings and never refuses one.
 *   the seed lexicon  -- the project's allow-list for the OCR sources.
 *   the crypto list   -- this source's own. A crypto channel names coins
 *                        the SEC does not list, and the list is HERE rather
 *                        than in a shared module because a coin is not a
 *                        company and a channel's own coins are its own.
 *
 * THE THREE FORMS ARE NOT EQUALLY TRUSTED
 *
 * A pair and a cashtag are the writer MARKING an instrument. A bare token
 * is the writer using a word. So the first two are reported with
 * `explicit: true` and the third only when it is known -- and the report
 * and the outcome scoring can tell the difference.
 *
 * A PAIR IS ONE INSTRUMENT, NOT TWO
 *
 * "XMR/USDT" is Monero priced in Tether. The base is the instrument; the
 * quote is how it is priced. So the pair is read ONCE, and the bare tokens
 * inside it are not read again -- otherwise every pair would publish two
 * instruments, one of them a quote currency that is not an instrument at
 * all.
 */

const { loadMarketTickers } = require('../normalize/marketTickers');
const { loadSeedLexiconSync } = require('../normalize/tickerScan');

/**
 * The quote assets a pair can be written against.
 *
 * A coin can be a quote -- "ETH/BTC" -- so the crypto names are in here
 * even though a coin standing ALONE is an instrument.
 */
const QUOTES = new Set([
  'USDT', 'USDC', 'BUSD', 'TUSD', 'FDUSD', 'DAI', 'USD', 'EUR', 'GBP', 'CZK', 'TRY',
  'AUD', 'JPY', 'BTC', 'ETH', 'BNB',
]);

/**
 * The tokens that are a CURRENCY standing alone, and so are never an
 * instrument. A coin is not in here: "BTC bude r[uů]st" is a call on bitcoin.
 */
const CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'CZK', 'TRY', 'AUD', 'JPY', 'RUB', 'CHF',
  'USDT', 'USDC', 'BUSD', 'TUSD', 'FDUSD', 'DAI',
]);

/**
 * The coins this source's channels name. A coin is not a company and has no
 * SEC registrant, so the table is the source's own.
 */
const CRYPTO = new Set([
  'BTC', 'ETH', 'USDT', 'USDC', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'TRX', 'TON',
  'AVAX', 'DOT', 'MATIC', 'LINK', 'LTC', 'BCH', 'XLM', 'ATOM', 'NEAR', 'FIL', 'ETC',
  'UNI', 'APT', 'ARB', 'OP', 'SUI', 'SEI', 'TIA', 'INJ', 'RUNE', 'FTM', 'DYDX',
  'SNX', 'CRV', 'MKR', 'LDO', 'ALGO', 'VET', 'HBAR', 'ICP', 'XMR', 'BEAM', 'BEAMX',
  'PEPE', 'WIF', 'BONK', 'SHIB', 'JUP', 'PYTH', 'RNDR', 'FET', 'AGIX', 'OCEAN',
  'WLD', 'STX', 'KAS', 'IMX', 'GRT', 'ZEC', 'DASH', 'NEO', 'EOS', 'XTZ', 'THETA',
  'EGLD', 'FLOW', 'AXS', 'GALA', 'SAND', 'MANA', 'APE', 'CHZ', 'ENJ', '1INCH',
]);

/**
 * Trading jargon and non-instruments, measured on the corpus.
 *
 * The Discord reader has the same list and the same reason for it: a
 * capitalised word is a ticker only if the market does not use it for
 * something else. Three classes of word cost this source a false signal on
 * its first measured run (2026-12-08, 60 posts):
 *
 *   EMA      "4h EMA 200" -- a moving average, and EMA is a listed company.
 *   VIP      "VIP [c]lenov[e]" -- a paid membership, and the marketing word
 *            that surrounds every result announcement in the channel.
 *   USA      a country, in a sentence about the American market.
 *
 * A word in this list is never an instrument. It is not an allow-list of
 * what may be reported: it is a list of what a capitalised word can mean
 * when it is NOT an instrument.
 */
const JARGON = new Set([
  // Indicators and chart vocabulary
  'EMA', 'EMA8', 'EMA20', 'EMA50', 'EMA100', 'EMA200', 'SMA', 'RSI', 'ATR', 'MACD',
  'VWAP', 'POC', 'OBV', 'ADX', 'CCI', 'STOCH', 'WMA', 'DMA', 'HOD', 'LOD', 'OHLC',
  'FIB', 'FIBO', 'BOLL', 'BB', 'TRIX', 'DPO', 'VWAP', 'DIV',
  // Market and macro vocabulary
  'FOMC', 'CPI', 'PPI', 'GDP', 'NFP', 'PCE', 'VIX', 'IPO', 'ETF', 'SEC', 'FED',
  'EPS', 'PER', 'ROE', 'ROI', 'YTD', 'ATH', 'ATL', 'FOMO', 'FUD', 'HOD', 'EOD',
  'OTC', 'ATM', 'REIT', 'FX', 'IFO', 'FII', 'P/E', 'TTM', 'YOY', 'QOQ', 'MoM',
  // Membership, channel and site vocabulary
  'VIP', 'FAQ', 'TG', 'ID', 'API', 'URL', 'PDF', 'USD', 'EUR', 'CZK', 'SK',
  // Countries and markets, not instruments
  'USA', 'US', 'UK', 'EU', 'CZ', 'SK', 'DE', 'PL', 'AT', 'CH', 'FR', 'IT', 'ES',
  'AU', 'CA', 'JP', 'CN', 'HK', 'IN', 'BR', 'MX', 'RU', 'UA', 'TR',
  // Ordinary capitalised words that the corpus uses
  'PRO', 'VIP', 'OK', 'FAQ', 'KPI', 'BETA', 'ALPHA', 'GAMMA', 'DELTA', 'SIGMA',
]);

/**
 * The coin NAMES the channels write, and the symbol each one means.
 *
 * A crypto channel says "Bitcoin" and "Ethereum", not "BTC" and "ETH". The
 * KryptoSpace source has the same problem and solves it with a subjects
 * table (src/kryptospace/subjects.js) built from a spoken corpus; this one
 * is the Telegram table, written from a written corpus, and it is here
 * because the CHANNELS' vocabulary is theirs.
 *
 * The forms are Czech and English, because the corpus is Czech and the
 * channel names are often the English ones anyway.
 */
const NAMES = new Map([
  ['bitcoin', 'BTC'], ['bitcoinu', 'BTC'], ['bitcoiny', 'BTC'], ['bitcoinem', 'BTC'],
  ['ethereum', 'ETH'], ['ethereumu', 'ETH'], ['ether', 'ETH'], ['etherum', 'ETH'],
  ['solana', 'SOL'], ['solanu', 'SOL'], ['sol', 'SOL'],
  ['cardano', 'ADA'], ['litecoin', 'LTC'], ['dogecoin', 'DOGE'], ['monero', 'XMR'],
  ['ripple', 'XRP'], ['xrp', 'XRP'], ['polkadot', 'DOT'], ['chainlink', 'LINK'],
  ['tron', 'TRX'], ['toncoin', 'TON'], ['avalanche', 'AVAX'], ['uniswap', 'UNI'],
  ['stellar', 'XLM'], ['sui', 'SUI'], ['aptos', 'APT'], ['arbitrum', 'ARB'],
  ['optimism', 'OP'], ['cosmos', 'ATOM'], ['filecoin', 'FIL'], ['tezos', 'XTZ'],
  ['hedera', 'HBAR'], ['near', 'NEAR'], ['algorand', 'ALGO'], ['vechain', 'VET'],
  ['immutable', 'IMX'], ['pepe', 'PEPE'], ['shiba', 'SHIB'], ['zcasino', 'ZEC'],
  ['zcash', 'ZEC'], ['dash', 'DASH'], ['neo', 'NEO'], ['eos', 'EOS'], ['theta', 'THETA'],
  ['internet computer', 'ICP'], ['render', 'RNDR'], ['fetch', 'FET'], ['worldcoin', 'WLD'],
]);

/** A pair: BASE/QUOTE, both capitalised runs. */
const PAIR = /\b([A-Z][A-Z0-9]{1,11})\/([A-Z]{2,6})\b/g;
/** A cashtag: #TICKER. */
const CASHTAG = /(?<![\p{L}\p{N}#])#([A-Z][A-Z0-9]{0,9})\b/gu;
/** A dollar ticker: $TICKER. */
const DOLLAR = /(?<![\p{L}\p{N}$])\$([A-Z][A-Z0-9.]{0,9})\b/gu;
/** A bare capitalised token. */
const TOKEN = /(?<![\p{L}\p{N}])[A-Z]{2,5}(?![\p{L}\p{N}])/gu;

let knownCache = null;

/**
 * The tokens a bare capitalised word may be.
 *
 * @param {object} [options]
 * @param {boolean} [options.includeSeed] - include the project's seed lexicon
 * @param {boolean} [options.includeMarket] - include the SEC market table
 * @returns {Set<string>}
 */
function loadKnownSymbols(options = {}) {
  const { includeSeed = true, includeMarket = true, universe = 'equity' } = options;
  const cacheKey = `${universe}|${includeSeed}|${includeMarket}`;
  if (knownCache && knownCache.has(cacheKey)) return knownCache.get(cacheKey);

  const out = new Set(CRYPTO);
  // A crypto desk's bare word is a coin. An equity desk's bare word is a
  // listed company -- and the market table is the WHOLE market, so a
  // crypto desk must not read it: "gap" is a price gap, not a ticker.
  if (universe !== 'crypto') {
    if (includeMarket) for (const ticker of loadMarketTickers()) out.add(ticker);
    if (includeSeed) {
      try {
        for (const ticker of loadSeedLexiconSync()) out.add(String(ticker).toUpperCase());
      } catch (error) {
        // The seed is optional for this reader: a missing seed narrows what a
        // bare token may be, and it must not take the reader down.
      }
    }
  }

  if (!knownCache) knownCache = new Map();
  knownCache.set(cacheKey, out);
  return out;
}

/**
 * The instruments a post names, in order of first appearance.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {Set<string>} [options.known] - the tokens a bare word may be
 * @returns {{symbol: string, quote: string, kind: string, explicit: boolean, raw: string}[]}
 */
function findSymbols(text, options = {}) {
  const source = String(text || '');
  const known = options.known || loadKnownSymbols();
  const found = new Map();
  const pairSpans = [];

  const add = (symbol, quote, kind, explicit, raw, at) => {
    const key = `${symbol}|${quote}`;
    if (found.has(key)) return;
    found.set(key, { symbol, quote, kind, explicit, raw, at });
  };

  for (const match of source.matchAll(PAIR)) {
    const [, base, quote] = match;
    if (!QUOTES.has(quote)) continue;
    pairSpans.push([match.index, match.index + match[0].length]);
    add(base, quote, 'pair', true, match[0], match.index);
  }

  for (const match of source.matchAll(CASHTAG)) {
    add(match[1], '', 'cashtag', true, match[0], match.index);
  }

  for (const match of source.matchAll(DOLLAR)) {
    add(match[1], '', 'dollar', true, match[0], match.index);
  }

  // A spoken coin NAME, in Czech or English. Matched on a word boundary so
  // "bitcoiny" does not also read as "BTC".
  for (const match of source.matchAll(/(?<![\p{L}\p{N}])([a-zA-Z]{3,18})(?![\p{L}\p{N}])/gu)) {
    const name = match[1].toLowerCase();
    const symbol = NAMES.get(name);
    if (!symbol) continue;
    add(symbol, '', 'name', true, match[0], match.index);
  }

  for (const match of source.matchAll(TOKEN)) {
    const token = match[0];
    if (!known.has(token)) continue;
    if (JARGON.has(token)) continue;
    // A currency standing alone is not an instrument.
    if (CURRENCIES.has(token)) continue;
    // A token that is already inside a pair is that pair's base or quote.
    if (pairSpans.some(([from, to]) => match.index >= from && match.index < to)) continue;
    add(token, '', 'token', false, match[0], match.index);
  }

  return [...found.values()]
    .sort((left, right) => left.at - right.at)
    .map(({ symbol, quote, kind, explicit, raw }) => ({ symbol, quote, kind, explicit, raw }));
}

module.exports = {
  CRYPTO,
  JARGON,
  NAMES,
  CURRENCIES,
  QUOTES,
  findSymbols,
  loadKnownSymbols,
};





