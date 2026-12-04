'use strict';

/**
 * The instruments KryptoSpace talks about, and what each is scored with.
 *
 * WHY A TABLE AND NOT THE SHARED TICKER FINDER
 *
 * The speakers say COIN NAMES in Czech, with Czech case endings --
 * "Bitcoin", "Bitcoinu", "bitcoinem", "Solaně", "Etherea" -- and the
 * project's ticker finders are built for symbols and for company names.
 * A coin is not a company and has no SEC registrant, so the table is the
 * source's own, and every row carries THREE things: the forms the speakers
 * use, what the instrument IS (the scope), and what it is SCORED WITH
 * (the proxy -- the Yahoo symbol; a bare "BTC" on Yahoo is the Grayscale
 * trust, so bitcoin is `BTC-USD`).
 *
 * THE COUNTS ARE MEASURED (2026-12-04, the 355 caption transcripts)
 *
 *   bitcoin 5,675   ether/ethereum ~2,960   solana 1,116   coinbase 518
 *   circle 286      hyperliquid 278          btc 166        uniswap 136
 *   xrp 105         tron 100                 chainlink 85   bnb 83
 *   S&P 77          cardano 60               mstr 29 + MicroStrategy 57
 *   zlato 275       krypto 4,063             trh 2,641      altcoin/alty ~259
 *
 * THE COLLISIONS ARE MEASURED TOO, and each one decided a row's shape:
 *
 *   "dot"      592 hits, 22 standalone -- it is "dotaz" (a question) and
 *              "doteď" (until now). Polkadot is matched by NAME, and the
 *              symbol only in CAPITALS ("DOT").
 *   "ada"      is "Adam", "Adame", "Adamem" (a co-host). Cardano by name,
 *              "ADA" in capitals only.
 *   "sol"      is the prefix of every Solana form. "SOL" in capitals only.
 *   "link"     is the Czech word for a link (84). Chainlink by name, "LINK"
 *              in capitals only.
 *   "ton"      is "tonoucí". "TON" in capitals only.
 *   "sui"      is also "Suite". "Sui"/"SUI" with a capital only.
 *   "hype"     is the English word "hype". "HYPE" in capitals only.
 *   "strategy" is the Czech "strategie". "Strategy" with a capital, and
 *              only in the English spelling, which the Czech word never takes.
 *   "pump", "optimism", "arbitrum", "maker", "sky" are Czech words or
 *              generic words here (pumpa, optimismus, arbitráž, Skype), and
 *              the instruments they could name are rare -- they are left out.
 *
 * "KRYPTO" AND "TRH" ARE MARKET READINGS, SCORED ON BITCOIN
 *
 * "krypto půjde dolů" and "trh spadne" are calls on the crypto market as a
 * whole. Bitcoin is that market's own index (it is ~60 % of it), so a
 * market reading is scored with `BTC-USD` and its scope says it is the
 * market, not the coin. "akciové trhy" -- the STOCK market -- is SPY.
 *
 * "ALTCOINY" ARE A BASKET, AND THE BASKET IS DEFINED WHERE IT IS PRICED
 *
 * There is no Yahoo symbol for "the altcoins". The proxy `ALTS` is a
 * placeholder the outcome stage resolves into a basket; until it does, an
 * altcoin reading is recorded and not scored.
 */

/**
 * @typedef {object} Subject
 * @property {string} subject  the canonical name (what the report shows)
 * @property {string} proxy    the symbol it is scored with ('' = not priceable yet)
 * @property {string} scope    crypto | crypto_market | crypto_sector | stock | market | commodity
 * @property {RegExp[]} forms  the spoken forms; a Unicode boundary is added around each
 * @property {string} note
 */

const L = '\\p{L}';

/**
 * A stem plus up to `n` letters of Czech case ending ("bitcoin" ->
 * "bitcoinu", "bitcoinem", "bitcoinů").
 *
 * @param {string} stem
 * @param {number} [n]
 * @returns {string}
 */
function stem(stem, n = 4) {
  return `${stem}${L}{0,${n}}`;
}

/** @type {Array<{subject:string, proxy:string, scope:string, ci:string[], cs:string[], note:string}>} */
const ROWS = [
  // --- the coins ------------------------------------------------------------
  { subject: 'bitcoin', proxy: 'BTC-USD', scope: 'crypto', ci: [stem('bitcoin'), 'btc'], cs: [], note: '5,675 + 166 mentions' },
  {
    subject: 'ethereum', proxy: 'ETH-USD', scope: 'crypto',
    // The captions spell it six ways: Ethereum, Etherea, Etheru, Etherum,
    // Etherium, Eter/Etr (the ASR's short form).
    ci: [stem('ether'), stem('ethereu', 3), 'etherum', stem('etheri', 3), stem('eter', 4), 'etr', 'etru'],
    cs: ['ETH'],
    note: '~2,960 mentions',
  },
  { subject: 'solana', proxy: 'SOL-USD', scope: 'crypto', ci: [stem('solan', 3)], cs: ['SOL'], note: '1,116 mentions' },
  { subject: 'xrp', proxy: 'XRP-USD', scope: 'crypto', ci: ['xrp', stem('rippl', 3)], cs: [], note: '105 + 31' },
  { subject: 'bnb', proxy: 'BNB-USD', scope: 'crypto', ci: ['bnb'], cs: [], note: '83; Binance the exchange is NOT BNB' },
  { subject: 'cardano', proxy: 'ADA-USD', scope: 'crypto', ci: [stem('cardan', 3)], cs: ['ADA'], note: '60' },
  { subject: 'dogecoin', proxy: 'DOGE-USD', scope: 'crypto', ci: [stem('dogecoin', 3), 'doge'], cs: [], note: '14 + 49 pepe-era memes' },
  { subject: 'chainlink', proxy: 'LINK-USD', scope: 'crypto', ci: [stem('chainlink', 3)], cs: ['LINK'], note: '85' },
  { subject: 'tron', proxy: 'TRX-USD', scope: 'crypto', ci: [stem('tron', 2)], cs: ['TRX'], note: '100' },
  { subject: 'litecoin', proxy: 'LTC-USD', scope: 'crypto', ci: [stem('litecoin', 3)], cs: ['LTC'], note: '37' },
  { subject: 'polkadot', proxy: 'DOT-USD', scope: 'crypto', ci: [stem('polkadot', 3)], cs: ['DOT'], note: '34' },
  { subject: 'avalanche', proxy: 'AVAX-USD', scope: 'crypto', ci: [stem('avalanch', 3), 'avax'], cs: [], note: '24' },
  // The Yahoo symbols below carry a number: the plain one is another coin.
  // They are verified by the outcome stage before anything is scored.
  { subject: 'hyperliquid', proxy: 'HYPE32196-USD', scope: 'crypto', ci: [stem('hyperliquid', 3)], cs: ['HYPE'], note: '278' },
  { subject: 'sui', proxy: 'SUI20947-USD', scope: 'crypto', ci: [], cs: ['Sui', 'SUI', 'Suiem', 'Suia'], note: '44; not "Suite"' },
  { subject: 'uniswap', proxy: 'UNI7083-USD', scope: 'crypto', ci: [stem('uniswap', 3)], cs: ['UNI'], note: '136' },
  { subject: 'pepe', proxy: 'PEPE24478-USD', scope: 'crypto', ci: ['pepe'], cs: [], note: '49' },
  { subject: 'aptos', proxy: 'APT21794-USD', scope: 'crypto', ci: ['aptos'], cs: [], note: '16' },
  { subject: 'ethena', proxy: 'ENA-USD', scope: 'crypto', ci: [stem('ethen', 2)], cs: ['ENA'], note: '23' },
  { subject: 'toncoin', proxy: 'TON11419-USD', scope: 'crypto', ci: [stem('toncoin', 2)], cs: ['TON'], note: 'not "tonoucí"' },
  { subject: 'monad', proxy: '', scope: 'crypto', ci: [stem('monad', 2)], cs: [], note: '19; launched 2025, no price series yet' },
  { subject: 'world liberty', proxy: '', scope: 'crypto', ci: ['world liberty', 'wlfi'], cs: [], note: '39; no price series yet' },

  // --- the crypto market as a whole, scored on bitcoin ----------------------
  {
    subject: 'krypto', proxy: 'BTC-USD', scope: 'crypto_market',
    ci: ['krypto', 'kryptem', 'krypta', 'kryptu', stem('kryptoměn', 3), stem('kryptotrh', 3), 'krypto trh' + `${L}{0,3}`],
    cs: [],
    note: '4,063; a market reading, scored on BTC-USD',
  },
  { subject: 'trh', proxy: 'BTC-USD', scope: 'crypto_market', ci: [stem('trh', 3), 'trzích'], cs: [], note: '2,641; in a crypto show "the market" is crypto' },
  { subject: 'altcoiny', proxy: 'ALTS', scope: 'crypto_sector', ci: [stem('altcoin', 4), 'alty', 'altů', 'altech', 'altíky', 'altíků'], cs: [], note: '~259; a basket' },

  // --- stocks the show discusses as crypto proxies --------------------------
  { subject: 'strategy', proxy: 'MSTR', scope: 'stock', ci: [stem('microstrateg', 3), 'micro strategy', 'mstr'], cs: ['Strategy', 'Strategyho', 'Strategym'], note: '57 + 29; the English spelling, capitalised only' },
  { subject: 'coinbase', proxy: 'COIN', scope: 'stock', ci: [stem('coinbas', 3)], cs: [], note: '518' },
  { subject: 'circle', proxy: 'CRCL', scope: 'stock', ci: [], cs: ['Circle', 'Circlu', 'Circlem', 'CRCL'], note: '286; listed 2025-06' },
  { subject: 'robinhood', proxy: 'HOOD', scope: 'stock', ci: [stem('robinhood', 3)], cs: [], note: '' },
  { subject: 'tesla', proxy: 'TSLA', scope: 'stock', ci: [stem('tesl', 3)], cs: [], note: '52' },
  { subject: 'nvidia', proxy: 'NVDA', scope: 'stock', ci: [stem('nvidi', 3)], cs: [], note: '37' },
  { subject: 'ibit', proxy: 'IBIT', scope: 'stock', ci: ['ibit'], cs: [], note: 'the bitcoin ETF' },

  // --- the stock market and the commodities ---------------------------------
  { subject: 'S&P 500', proxy: 'SPY', scope: 'market', ci: ['s&p(?: ?500)?', 'esenpí'], cs: [], note: '77' },
  { subject: 'nasdaq', proxy: 'QQQ', scope: 'market', ci: [stem('nasdaq', 2), stem('nasdak', 2), stem('nazdak', 2)], cs: [], note: '18 + ASR spellings' },
  { subject: 'akcie', proxy: 'SPY', scope: 'market', ci: [stem('akciov', 4)], cs: [], note: '"akciové trhy" -- the stock market' },
  { subject: 'zlato', proxy: 'GLD', scope: 'commodity', ci: ['zlato', 'zlata', 'zlatu', 'zlatem'], cs: [], note: '275; not the adjective "zlatý"' },
  { subject: 'stříbro', proxy: 'SLV', scope: 'commodity', ci: ['stříbro', 'stříbra', 'stříbru', 'stříbrem'], cs: [], note: '' },
];

/**
 * The compiled patterns, one per row; each finds every occurrence.
 *
 * @type {Array<{subject: Subject, ci: RegExp|null, cs: RegExp|null}>}
 */
const SUBJECTS = ROWS.map((row) => {
  const wrap = (alts) => `(?<![\\p{L}\\p{N}])(?:${alts.join('|')})(?![\\p{L}\\p{N}])`;
  return {
    subject: { subject: row.subject, proxy: row.proxy, scope: row.scope, note: row.note },
    ci: row.ci.length ? new RegExp(wrap(row.ci), 'giu') : null,
    cs: row.cs.length ? new RegExp(wrap(row.cs), 'gu') : null,
  };
});

/**
 * Every instrument mention in a text, in order.
 *
 * Overlapping matches (a longer form containing a shorter one) keep the
 * LONGER one: "krypto trh" is one mention, not "krypto" and "trh".
 *
 * @param {string} text
 * @returns {Array<{subject: Subject, index: number, end: number, form: string}>}
 */
function findSubjects(text) {
  const source = String(text || '');
  const hits = [];
  for (const entry of SUBJECTS) {
    for (const re of [entry.ci, entry.cs]) {
      if (!re) continue;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(source)) !== null) {
        hits.push({ subject: entry.subject, index: m.index, end: m.index + m[0].length, form: m[0] });
        if (m.index === re.lastIndex) re.lastIndex += 1;
      }
    }
  }
  hits.sort((a, b) => a.index - b.index || (b.end - b.index) - (a.end - a.index));
  const out = [];
  for (const hit of hits) {
    // One span is one mention. A second reading of the same words -- the
    // name and its ticker ("Chainlinku" read again as "LINK"), or a phrase
    // and the word inside it ("krypto trh" read again as "trh") -- is the
    // same mention, and the longer reading already won.
    if (out.some((kept) => hit.index < kept.end && kept.index < hit.end)) continue;
    out.push(hit);
  }
  return out;
}

module.exports = {
  ROWS,
  SUBJECTS,
  findSubjects,
};
