'use strict';

/**
 * The vocabulary a Telegram post is read with.
 *
 * WHY IT IS HERE AND NOT IN src/sevcik/signalPatterns.js
 *
 * The shared vocabulary is the Sevcik channel's: it was built from a
 * spoken Czech stream, and its patterns are written for a TRANSCRIPT --
 * long sentences, a person talking for ten minutes. A Telegram post is
 * three lines, typed, and mostly in a channel's OWN shorthand ("XMR/USDT
 * 📈 BUY / Entry zone: 507.42 / TP1 567 / SL 438.56").
 *
 * So the vocabulary that reads those posts belongs to this source, and it
 * is here. What is shared -- the ticker arbiter, the outcome scoring, the
 * price cache -- is shared.
 *
 * THE RULE THAT IS ABSOLUTE
 *
 * A pattern never fires without an INSTRUMENT in the same post. "I am
 * bullish" says nothing about what to buy, so it is not a signal. This is
 * the same rule the Sevcik vocabulary has, and it is the rule that keeps a
 * signal wall from forming: a signal wall is worse than no signal, because
 * the report's whole value is that a signal means something.
 *
 * THE VOCABULARY IS DELIBERATELY CONSERVATIVE
 *
 * Every pattern below was written against a MEASURED corpus -- the four
 * channels in src/telegram/channel.js, ~80 posts read on 2026-12-08. A
 * pattern that fires on ordinary words is not added.
 */

/**
 * Directional language, and the bias it implies.
 *
 * `weight` is how strongly the phrase implies the bias. It feeds the
 * confidence score, not the bias itself.
 */
const BULLISH_PATTERNS = [
  // -- ENGLISH ------------------------------------------------------
  { pattern: /(?<![\p{L}\p{N}])(?:buy|buying|long|go\s+long|going\s+long|accumulate|accumulating)(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])bullish(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])breakout|breaking\s+out|break(?:ing)?\s+through|push(?:ing)?\s+through(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])(?:upside|room\s+to\s+run)(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])📈/gu, weight: 0.8 },
  // -- CZECH --------------------------------------------------------
  //
  // The Czech endings are spelled out, the way the Sevcik vocabulary spells
  // them, because a Czech word tail is a LETTER and the boundary has to
  // know it. "dlouh" needs its ending written down: "dlouhy", "dlouha",
  // "dlouhe", "dlouhych".
  { pattern: /(?<![\p{L}\p{N}])do\s+lon(?:gu|ů|em|g|ho|gh)?(?![\p{L}\p{N}])/giu, weight: 0.9 },
  { pattern: /(?<![\p{L}\p{N}])(?:kupuji|koupuji|nakoupuji|kupu|koupu|nakupu)(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])(?:kupil|koupil|nakoupil|kupila|koupila|nakoupila|kupil(?:i|o)|koupil(?:i|o))(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])(?:dlouh(?:y|ý|á|a|é|e|ého|ýho|yho|ym|ým))(?![\p{L}\p{N}])/giu, weight: 0.7 },
  // "prorazí", "proráží", "proražení" -- the Czech root with its háček and
  // its endings. The root is written as "pror" + a vowel, so "prodej" and
  // "prodat" cannot be read as it.
  { pattern: /(?<![\p{L}\p{N}])(?:pror[aá]\w*|prol[ou]m\w*|výstup\w*|rostouc\w*|r[uů]st\w*)/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])bullish(?![\p{L}\p{N}])/giu, weight: 0.5 },
];

/**
 * Bearish language, and the bias it implies.
 */
const BEARISH_PATTERNS = [
  // -- ENGLISH ------------------------------------------------------
  { pattern: /(?<![\p{L}\p{N}])(?:sell|selling|short|go\s+short|going\s+short)(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])bearish(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])(?:downside|room\s+to\s+fall)(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])📉/gu, weight: 0.8 },
  // -- CZECH --------------------------------------------------------
  { pattern: /(?<![\p{L}\p{N}])do\s+short(?:u|em|g|ho)?(?![\p{L}\p{N}])/giu, weight: 0.9 },
  { pattern: /(?<![\p{L}\p{N}])(?:prod[aá]m|prod[aá]me|prod[aá]vat|prod[aá]v[aá]m|nakoup?ám)(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])(?:prodal|prodala|prodali|prodalo|zshort(?:u|em)?)(?![\p{L}\p{N}])/giu, weight: 0.8 },
  { pattern: /(?<![\p{L}\p{N}])(?:prodej|pokles\w*|kles[aá]\w*|padaj\w*|sestup\w*|medi[aá]n\w*|nadhodnocen\w*)(?![\p{L}\p{N}])/giu, weight: 0.6 },
];

/**
 * Action words, and the action they state.
 */
const ACTION_PATTERNS = [
  { action: 'buy', pattern: /(?<![\p{L}\p{N}])(?:buy|buying|long|go\s+long|accumulate)(?![\p{L}\p{N}])/giu },
  { action: 'buy', pattern: /(?<![\p{L}\p{N}])(?:kupuji|koupuji|nakoupuji|kupu|koupu|nakupu|kupil|koupil|nakoupil|kupila|koupila|nakupila|dlouh(?:y|ý|á|a|é|e|ého|ýho|yho))(?![\p{L}\p{N}])/giu },
  { action: 'sell', pattern: /(?<![\p{L}\p{N}])(?:sell|selling|short|go\s+short)(?![\p{L}\p{N}])/giu },
  { action: 'sell', pattern: /(?<![\p{L}\p{N}])(?:prod[aá]m|prod[aá]me|prod[aá]vat|prod[aá]v[aá]m|prodal|prodala|prodali|zshort(?:u|em|oval)?)(?![\p{L}\p{N}])/giu },
  { action: 'add', pattern: /(?<![\p{L}\p{N}])(?:add|adding|scale\s+in|dopln\w*|přid[aá]v\w*)(?![\p{L}\p{N}])/giu },
  { action: 'exit', pattern: /(?<![\p{L}\p{N}])(?:exit|exiting|close|closing|take\s+profit|výstup\s+z\s*pozice|uzavř\w*)(?![\p{L}\p{N}])/giu },
  { action: 'hold', pattern: /(?<![\p{L}\p{N}])(?:hold|holding|drž\w*|ponech\w*)(?![\p{L}\p{N}])/giu },
];

/**
 * THE PRICE ROLES.
 *
 * A channel that states an entry, a target and a stop is stating a PLAN.
 * A channel that states none of them is stating a THESIS, and the levels
 * are left empty rather than invented -- inventing a target a post never
 * gave puts a number into a portfolio report that the post does not support.
 */
const LEVEL_PATTERNS = {
  entry: [
    { pattern: /(?<![\p{L}\p{N}])entry(?:\s*zone|\s*price)?\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])vstup\w*\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])n[aá]kup(?:n?[íi]?\s*zona)?\s*[:=\-]?\s*([\d.,]+)/giu },
  ],
  target: [
    { pattern: /(?<![\p{L}\p{N}])tp\s*\d*\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])target(?:\s*\d+)?\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])c[ií]l\w*\s*[:=\-]?\s*([\d.,]+)/giu },
  ],
  stop: [
    { pattern: /(?<![\p{L}\p{N}])sl\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])stop[\s-]?loss\s*[:=\-]?\s*([\d.,]+)/giu },
    { pattern: /(?<![\p{L}\p{N}])stop\s*[:=\-]?\s*([\d.,]+)/giu },
  ],
  leverage: [
    { pattern: /(?<![\p{L}\p{N}])leverage\s*[:=\-]?\s*(\d+)\s*x?/giu },
    { pattern: /(?<![\p{L}\p{N}])p[aá]ka\s*[:=\-]?\s*(\d+)/giu },
  ],
};

/**
 * CONDITIONAL language. A conditional call is a weaker call: the channel
 * says what happens IF something holds, and the thing has not happened yet.
 */
const CONDITIONAL_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:jestliže|pokud|if|should|provided\s+that)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:bude\s+li|were\s+to)(?![\p{L}\p{N}])/giu,
];

/**
 * RETROSPECTIVE language. A post that says what ALREADY HAPPENED is being
 * graded, not graded-in-the-making, and the outcome scoring excludes it --
 * the same distinction the transcript extractors draw with `claim_kind`.
 */
const RETROSPECTIVE_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:klesl|klesla|klesli|klesl[ao]|vrostl|vyrostl|r[uů]stl|rostl|dos[aá]hl|dos[aá]hlo)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:fell|dropped|rose|rallied|closed\s+at|was\s+at)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:minul(?:ý|é|a|o|ých|y)\w*|lo[žz]ní\w*|loni|lo[žz]ník|předchoz\w*|včera)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:yesterday|last\s+(?:week|night|session))(?![\p{L}\p{N}])/giu,
];

/**
 * The subjects a post can be a READING about, and how the number is read.
 *
 * A reading is not a call. It is a statement about the market itself, and
 * it is scored against the market's own instrument -- the crypto Fear &
 * Greed index is scored against itself, not against SPY.
 */
const READING_PATTERNS = [
  {
    subject: 'crypto_fear_greed',
    label: 'Crypto Fear & Greed Index',
    scale: '0-100',
    pattern: /(?<![\p{L}\p{N}])(?:crypto\s*)?fear\s*(?:&|and)\s*greed(?:\s*index)?(?![\p{L}\p{N}])/giu,
    value: [
      /(?<![\p{L}\p{N}])(?:klesl\s+na\s*[úu]rove[nň]|f(?:a|)ll\w*\s+to|dropped\s+to|na\s*[úu]rove[nň]|level\s+of)\s*(\d{1,3})(?![\p{L}\p{N}])/giu,
      /(?<![\p{L}\p{N}])(?:klesl\s+na\s*[úu]rove[nň]|f(?:a|)ll\w*\s+to|dropped\s+to)\s*(\d{1,3})(?![\p{L}\p{N}])/giu,
    ],
  },
];

/**
 * A PAST action, reported by the channel.
 *
 * "Nakoupil jsem další akcie do svého portfolia" -- I bought more stocks.
 * The action HAPPENED and the post reports it, which is a different claim
 * from a call being made now. The repo already has the distinction:
 * `claim_kind` is `forward` (a call being made), `reported` (the call was
 * made and is being reported) or `retrospective` (a call being graded, "I
 * was bullish last week"), and the outcome scoring treats them
 * differently.
 *
 * The CZECH forms are spelled out. A past-tense Czech verb is not a
 * prefix of anything else, so "prodal" is a word and "prodávají" is not:
 * the lookahead stops the second from being read as the first.
 */
const REPORTED_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:nakoupil|nakoupila|nakoupili|koupil|koupila|koupili|kupil|kupila)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:prodal|prodala|prodali|prodalo|zshortoval|zshortovala)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:rozebral|rozebrala|p[řr]ikoupil|p[řr]ikoupila|prohl[ií][žz]el|doporu[čc]il|uk[áa]zal|p[řr]edstavil)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:bought|sold|reviewed|shared|covered|watched|picked\s+up|added)(?![\p{L}\p{N}])/giu,
];

/**
 * The words that are LABELS in a post, not instruments.
 *
 * A post that writes "TP1 567" writes a LABEL and a number. "TP" and "SL"
 * are two to five capital letters, and the market table carries real
 * companies with those tickers -- so without this list a post about Monero
 * also publishes a call on whatever "TP" and "SL" happen to be.
 *
 * The list is this source's own, because the labels are this source's own
 * shorthand.
 */
const LEVEL_LABELS = new Set([
  // ENGLISH
  'ENTRY', 'ENTRYZONE', 'ENTRYPRICE', 'TARGET', 'TARGETS', 'STOP', 'STOPLOSS',
  'TP', 'TP1', 'TP2', 'TP3', 'TP4', 'SL', 'SL1', 'SL2', 'LEVERAGE', 'BUY', 'SELL',
  'LONG', 'SHORT', 'LONG1', 'SHORT1', 'RISK', 'REWARD', 'RR', 'POTENTIAL',
  // CZECH
  'VSTUP', 'VSTUPU', 'VSTUPEM', 'NAKUP', 'NAKUPU', 'CIL', 'CILE', 'CÍL', 'CÍLEM',
  'PAKA', 'PÁKA', 'STOP', 'STOPLEVEL', 'CILOVA', 'CÍLOVÁ',
]);

/**
 * The stance a Fear & Greed reading implies.
 *
 * The index is a FEAR index: 0 is extreme fear and 100 is extreme greed.
 * A falling index is a more fearful market, which is a BEARISH reading on
 * the crypto market, and a high one is a bullish one. The reading is the
 * number, and the stance follows from the scale rather than from the verb
 * -- "klesl na 10" and "is at 10" say the same thing about the market.
 *
 * @param {number} value
 * @returns {'bullish'|'bearish'|'neutral'}
 */
function stanceForFearGreed(value) {
  if (value <= 25) return 'bearish';
  if (value >= 75) return 'bullish';
  return 'neutral';
}

module.exports = {
  ACTION_PATTERNS,
  BULLISH_PATTERNS,
  LEVEL_LABELS,
  REPORTED_PATTERNS,
  BEARISH_PATTERNS,
  CONDITIONAL_PATTERNS,
  LEVEL_PATTERNS,
  READING_PATTERNS,
  RETROSPECTIVE_PATTERNS,
  stanceForFearGreed,
};




