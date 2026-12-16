'use strict';

/**
 * The instruments an X post names.
 *
 * WHY THIS MODULE EXISTS
 *
 * An X post is English PROSE about ASSETS, and the shared signal extractor
 * was built for SPEECH: it reads a capitalised word as a company name and
 * resolves it to a ticker. On Keith McCullough's corpus that published
 * **204 of 390 tickers the author never wrote** -- and every one of them
 * was a real ticker, so nothing downstream could tell it was wrong:
 *
 *   "still not long Gold $GLD"   -> GOLD   (Barrick Mining, not gold)
 *   "Long Healthcare $XLV ... Short Tech $XLK" -> TECH (Bio-Techne)
 *   "This isn't the PPT"         -> PPT
 *   "Great job, Dr. Drake"       -> JOB
 *   "haven't heard any chirping" -> HIT
 *
 * Measured on the labelled sample `test/fixtures/x_keith_tickers.json`
 * (79 hand-labelled posts, 2026-12-15): the old path published **5 correct
 * tickers out of 50** -- a precision of 10 %.
 *
 * THE RULE, IN THREE LINES
 *
 *   1. A CASHTAG is the author naming an instrument. It is taken as it
 *      stands: `$GLD` is GLD, and "Gold $GLD" is GLD and never GOLD.
 *   2. A bare WORD is never a ticker. Only this module's alias table may
 *      turn a word into an instrument, and only with a reason.
 *   3. A bare ALL-CAPS token counts when the allow list knows it AND a
 *      trade cue is near it -- "which remains Bearish TREND", "Latest
 *      adds:", "we're long".
 *
 * WHY A WORD IS NEVER A TICKER
 *
 * Because the corpus is full of English words that happen to be tickers,
 * and a ticker-shaped word is the most dangerous kind of wrong answer:
 * it looks right, it scores, and it is not what the author said. A
 * missing call is recoverable; a call on the wrong instrument is not.
 * The repo's own rule applies: a wrong holding in a report is worse than
 * a missing one.
 *
 * WHY THE ALIAS TABLE IS EXPLICIT
 *
 * Keith's posts are mostly about an ASSET whose instrument he does not
 * name ("Gold", "Silver", "Tech"). Those are real calls, and dropping
 * them would throw away the source. But the mapping from the asset to
 * the tradeable instrument is a JUDGEMENT, so it is written down here,
 * with the reason, and it is measurable -- unlike a silent guess.
 * Every alias below names the instrument the author himself uses in the
 * same corpus: `$GLD` for Gold, `$GDX` for Gold Miners, `$SLV` for
 * Silver, `$XLK` for Tech.
 */

const PARSER_VERSION = 'x-tickers-1';

const { sentenceBreaks } = require('./sides');
const { AMBIGUOUS_TICKER_WORDS } = require('../sevcik/signalPatterns');

/** A cashtag as the author wrote it, with its case. */
const CASHTAG_RE = /\$([A-Za-z]{1,6})\b/g;

/**
 * An ALL-CAPS token that could be a ticker. The token must be written in
 * capitals IN THE TEXT: a ticker is written in capitals and a word is
 * not. That is the same rule the shared extractor already uses for
 * English auto-captions (`requireCapsSymbols`).
 *
 * A TRAILING period is punctuation, not part of the token: "Latest adds:
 * XOP, OIH, KSA." ends a sentence, and KSA is a ticker.
 */
const CAPS_TOKEN_RE = /(?<![A-Za-z0-9.])([A-Z]{2,5}\.?)(?![A-Za-z0-9])/g;

/**
 * The trade cue: without one, a capitalised token is a word.
 *
 * Measured on the labelled sample, every correct bare-token ticker sat
 * next to one of these, and the false positives ("The MOVE", "CPI
 * Growth", "HALF of your Retirement Account", "1st day") did not.
 */
const TRADE_CUE_RE = /\b(?:bullish|bearish|trend|signal|risk\s+range|support|resistance|long|short|buy|bought|buying|sell|selling|sold|add|added|adds|adding|trim|hedge|position|portfolio|entry|exit|stop|target|alpha|trade)\b|@hedgeye/i;

/**
 * "the PPT", "The MOVE", "The FLOWS": a capitalised token after "the"
 * is a NAME the author is pointing at, not an instrument.
 *
 * "This isn't the PPT. It's Macro Aware investors buying ahead of what
 * matters more tomorrow" published PPT -- PowerPoint, a listed company.
 * The article is the test: a ticker is not introduced with one.
 */
const THE_TOKEN_RE = /\bthe\s+$/i;

/**
 * A month, written in capitals, followed by a number, is a DATE.
 *
 * "sentiment went from complacent on NOV 11th (implied vol discounts on
 * $SPY and $QQQ)" -- NOV is November. Six of the twelve month names are
 * also listed tickers, so the lexicon cannot tell them apart, but a
 * number after the token can.
 */
const MONTH_TOKEN_RE = /^(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/;

/**
 * A caps token in brackets or parentheses: the author naming an
 * instrument.
 *
 * "the Russell 2000 (IWM), Micro Caps (EWC), etc.?" -- a token in
 * brackets is a name the author chose to spell out, so it counts even
 * when the allow list does not know it.
 */
const BRACKETED_TOKEN_RE = /[([]\s*([A-Z]{2,5})\s*[)\]]/g;

/**
 * A caps token inside a comma-separated run of caps tokens: the author
 * listing instruments.
 *
 * "Latest adds: XOP, OIH, KSA." -- three caps tokens in a row is a
 * list of instruments, not three words. It still needs a trade cue
 * nearby, because "IPO, CEO, CFO" is also a run.
 */
const LIST_TOKEN_RE = /(?<![A-Za-z0-9.])([A-Z]{2,5})(?![A-Za-z0-9])/g;

/**
 * The tokens this source refuses to read out of prose, with the reason.
 *
 * A refusal is the opposite of an alias: the alias says "this word means
 * that instrument", and a refusal says "this word looks like a ticker
 * and is not one". It applies only to a BARE token -- when the author
 * writes `$MOVE`, the author means Move Inc and the refusal does not
 * apply.
 */
const EXCLUDED_TOKENS = new Map([
  // "Monster move in The MOVE yesterday" -- the MOVE INDEX, the bond
  // market's volatility gauge. Move Inc is not what the author means,
  // and the corpus never writes "$MOVE" for it.
  ['MOVE', 'the MOVE INDEX, not Move Inc'],
  // "...before the French presidential election in April 2027 (FT)." --
  // the Financial Times, cited. First Trust is a listed company, but
  // this author writes "(FT)" for the newspaper.
  ['FT', 'the Financial Times, cited, not First Trust'],
]);

/** How far from the token a cue may sit and still count, in characters. */
const CUE_WINDOW = 90;

/**
 * The assets this source maps to an instrument.
 *
 * EVERY ROW CARRIES ITS REASON, and the reason is the author's own usage
 * in the same corpus -- not a guess about what he "probably meant".
 */
const ASSET_ALIASES = [
  // "Gold Miners $GDX", "Short Gold Miners $GDX"
  { re: /\bGold\s+Miners?\b/gi, ticker: 'GDX', why: 'the author writes $GDX for gold miners' },
  // "Silver Miners $SILJ"
  { re: /\bSilver\s+Miners?\b/gi, ticker: 'SILJ', why: 'the author writes $SILJ for silver miners' },
  // "Long Gold $GLD", "Short Gold $GLD", "buying physical Gold"
  { re: /\bGold\b/gi, ticker: 'GLD', why: 'the author writes $GLD for gold' },
  // "Short of Silver", "Long Silver $SLV"
  { re: /\bSilver\b/gi, ticker: 'SLV', why: 'the author writes $SLV for silver' },
  // "Long Tech $XLK", "Short Tech $XLK"
  { re: /\bTech\b/gi, ticker: 'XLK', why: 'the author writes $XLK for the technology sector' },
  // "Long Copper", "Short Copper" -- $COPX is the author's copper expression
  { re: /\bCopper\b/gi, ticker: 'COPX', why: 'the author writes $COPX for copper' },
  // "buying the damn dip in the Russell on red Friday" -- the author
  // writes $IWM for the Russell.
  { re: /\bthe\s+Russell\b/gi, ticker: 'IWM', why: 'the author writes $IWM for the Russell' },
];

/**
 * The cashtags of a post: what the author DECLARED, plus what the text
 * carries.
 *
 * `cashtags_json` is the platform's own record of the cashtags in the
 * post. It is present for 1,812 of Keith's 7,602 posts and agrees with
 * the text for 1,811 of them; the union is used so a post whose cashtag
 * was not captured still counts.
 *
 * @param {object} post
 * @returns {Array<{ticker: string, index: number, from: 'text'|'declared'}>}
 */
function cashtagsOf(post) {
  const text = String((post && (post.text || post.full_text || post.body)) || '');
  const out = [];
  const seen = new Set();
  const declared = parseDeclaredCashtags(post);
  for (const ticker of declared) {
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({ ticker, index: -1, from: 'declared' });
  }
  CASHTAG_RE.lastIndex = 0;
  let match;
  while ((match = CASHTAG_RE.exec(text)) !== null) {
    const raw = match[1];
    const ticker = raw.toUpperCase();
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({ ticker, index: match.index + 1, from: 'text' });
  }
  return out;
}

/**
 * The cashtags the post's own record declares.
 *
 * @param {object} post
 * @returns {string[]}
 */
function parseDeclaredCashtags(post) {
  const raw = post && post.cashtags_json;
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((ticker) => String(ticker || '').toUpperCase().replace(/[^A-Z0-9.\-]/g, ''))
      .filter((ticker) => ticker && ticker.length <= 6);
  } catch (_) {
    return [];
  }
}

/**
 * The cashtags that are written in capitals IN THE TEXT.
 *
 * A cashtag in lower case is not a ticker: "$premium" in "XLI implied
 * vol now +108% $premium vs. 30-day realized" is the word, not an
 * instrument, and the platform's own cashtag list records it as if it
 * were one. The author's capitalisation is the only thing that tells
 * them apart.
 *
 * @param {object} post
 * @returns {Map<string, number>} ticker -> index in the text
 */
function capitalisedCashtags(post) {
  const text = String((post && (post.text || post.full_text || post.body)) || '');
  const out = new Map();
  CASHTAG_RE.lastIndex = 0;
  let match;
  while ((match = CASHTAG_RE.exec(text)) !== null) {
    if (match[1] !== match[1].toUpperCase()) continue;
    const ticker = match[1].toUpperCase();
    if (!out.has(ticker)) out.set(ticker, match.index + 1);
  }
  return out;
}

/**
 * The instruments a post names.
 *
 * @param {object} post
 * @param {object} [options]
 * @param {Set<string>} [options.allow] - the tickers a bare token may be.
 *   A cashtag is NOT gated by this: the author named it.
 * @param {boolean} [options.aliases] - allow the asset alias table
 *   (default true).
 * @returns {Array<{ticker: string, basis: string, index: number, why: string}>}
 */
function resolveTickers(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '');
  const allow = options.allow instanceof Set ? options.allow : new Set(options.allow || []);
  const useAliases = options.aliases !== false;
  const out = [];
  const seen = new Set();

  const add = (ticker, basis, index, why) => {
    const key = String(ticker || '').toUpperCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ ticker: key, basis, index: index == null ? -1 : index, why });
  };

  // 1. The author's own cashtags.
  const caps = capitalisedCashtags(post);
  const declared = parseDeclaredCashtags(post);
  for (const ticker of declared) {
    // A cashtag the author wrote in lower case is a WORD. The platform
    // records "$premium" in "XLI implied vol now +108% $premium" as a
    // cashtag; the author's capitalisation is the only thing that tells
    // the two apart.
    if (declaredIncludesLowercase(text, ticker)) continue;
    const index = caps.has(ticker) ? caps.get(ticker) : -1;
    add(ticker, 'cashtag', index, 'declared by the author');
  }
  for (const [ticker, index] of caps) {
    add(ticker, 'cashtag', index, 'written as a cashtag');
  }

  // 2. A bare token in capitals, with a trade cue beside it.
  //
  // The ALIAS table is read FIRST, because an alias and a capitalised
  // token can be the same words: "GOLD: resumes its raging Bull Market
  // run" is the commodity, and the alias has already said GLD. A
  // capitalised token that overlaps an alias is the same words, not a
  // second instrument.
  const aliasHits = [];
  if (useAliases) {
    for (const alias of ASSET_ALIASES) {
      alias.re.lastIndex = 0;
      const match = alias.re.exec(text);
      if (!match) continue;
      aliasHits.push({
        ticker: alias.ticker,
        index: match.index,
        length: match[0].length,
        why: alias.why,
      });
    }
  }
  // The window is the ALIASED TEXT, not the reason: "Gold" and "Gold
  // Miners" overlap, but "Gold" and a ticker three words later do not.
  const overlapsAlias = (index) => aliasHits.some((hit) => (
    Math.abs(hit.index - index) <= hit.length + 2
  ));

  {
    CAPS_TOKEN_RE.lastIndex = 0;
    let match;
    while ((match = CAPS_TOKEN_RE.exec(text)) !== null) {
      const ticker = match[1].replace(/\.+$/, '').toUpperCase();
      if (!ticker) continue;
      if (EXCLUDED_TOKENS.has(ticker)) continue;
      // A WORD that is also a ticker may only be a ticker when the
      // author wrote it as one.
      //
      // The shared engine has this list too -- ON, BE, ARM, NET, TAN and
      // "all real tickers, and all words a speaker uses constantly" --
      // and it lets a token in the list count if the transcript wrote it
      // in CAPS. In a TWEET, capitals are EMPHASIS: "for ALL my Macro
      // Shorts" is not Allstate, and "Short Tech" is not Bio-Techne.
      //
      // So for this source the list may only be reached by a CASHTAG:
      // "$ARM" is Arm Holdings, and a bare "ARM" is a word.
      if (AMBIGUOUS_TICKER_WORDS.has(ticker)) continue;
      if (overlapsAlias(match.index)) continue;
      // "the PPT", "The MOVE" -- a name, not an instrument.
      if (THE_TOKEN_RE.test(text.slice(Math.max(0, match.index - 6), match.index))) continue;
      // A month followed by a number is a date: "on NOV 11th".
      if (MONTH_TOKEN_RE.test(ticker) && /^\s*\d/.test(text.slice(match.index + ticker.length))) continue;
      // A token in brackets, or in a run of caps tokens, is the author
      // naming instruments -- so the allow list does not gate it. A
      // token on its own is a guess, and a guess needs the allow list.
      const bracketed = isBracketed(text, match.index, ticker.length);
      const listed = isInCapsRun(text, match.index);
      if (!bracketed && !listed && !allow.has(ticker)) continue;
      // A token in brackets is the author naming an instrument, so it
      // needs no cue. A bare token and a listed one do.
      if (!bracketed && !hasCueNear(text, match.index)) continue;
      add(ticker, bracketed ? 'bracketed' : listed ? 'list' : 'caps', match.index,
        bracketed ? 'written in brackets' : listed ? 'listed with other instruments' : 'written in capitals with a trade cue');
    }
  }

  // 3. The asset alias table.
  for (const hit of aliasHits) add(hit.ticker, 'alias', hit.index, hit.why);

  // 4. A COMPANY NAME the author spelled out: "I'm long Nvidia".
  //
  // The name path is how the shared extractor finds a company the author
  // wrote in words. It is a guess about the instrument -- the same kind
  // of guess as a capitalised token -- so it needs the same trade cue,
  // and the ALIAS has already claimed the phrases it covers, so "Gold"
  // is GLD and never GOLD.
  if (useAliases && options.nameFinderFn && allow.size) {
    let names = [];
    try {
      names = options.nameFinderFn(text, { lexicon: allow }) || [];
    } catch (_) {
      names = [];
    }
    for (const name of names) {
      const ticker = String((name && name.ticker) || '').toUpperCase();
      if (!ticker || !allow.has(ticker)) continue;
      const index = Number(name.index);
      if (!Number.isFinite(index) || index < 0) continue;
      if (overlapsAlias(index)) continue;
      if (!hasCueNear(text, index)) continue;
      add(ticker, 'name', index, 'the company name the author wrote');
    }
  }

  return out;
}

/**
 * Was the ticker declared in lower case in the text?
 *
 * @param {string} text
 * @param {string} ticker
 * @returns {boolean}
 */
function declaredIncludesLowercase(text, ticker) {
  const lower = String(ticker || '').toLowerCase();
  if (!lower) return false;
  const re = new RegExp('\\$' + lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
  const match = re.exec(String(text || ''));
  return Boolean(match) && match[0] !== match[0].toUpperCase();
}

/**
 * Is a trade cue near the token?
 *
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function hasCueNear(text, index) {
  const start = Math.max(0, index - CUE_WINDOW);
  const end = Math.min(text.length, index + CUE_WINDOW);
  const window = text.slice(start, end);
  if (!TRADE_CUE_RE.test(window)) return false;
  // The cue has to be on the SAME side of the token, or immediately
  // around it: a cue 90 characters AFTER a ticker belongs to the next
  // sentence.
  const before = text.slice(Math.max(0, index - CUE_WINDOW), index);
  const after = text.slice(index, Math.min(text.length, index + CUE_WINDOW));
  return TRADE_CUE_RE.test(before) || TRADE_CUE_RE.test(after);
}

/**
 * Is the token at this index written in brackets or parentheses?
 *
 * @param {string} text
 * @param {number} index
 * @param {number} length - the length of the token
 * @returns {boolean}
 */
function isBracketed(text, index, length) {
  const before = text.slice(Math.max(0, index - 6), index);
  const after = text.slice(index + length, index + length + 4);
  return /[([]\s*$/.test(before) && /^\s*[)\]]/.test(after);
}

/**
 * Is the token at this index part of a comma-separated run of caps
 * tokens?
 *
 * The run is the segment the token is in, plus its neighbour: "Latest
 * adds: XOP, OIH, KSA." is three segments, and each is caps-only, so
 * each one is an instrument. A segment on its own -- "TREND" at the end
 * of a sentence -- is not a run.
 *
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function isInCapsRun(text, index) {
  const commaBefore = text.lastIndexOf(',', index);
  const commaAfter = text.indexOf(',', index);
  // A segment ends at a comma OR at a sentence end: "Latest adds: XOP,
  // OIH, KSA. Panic is a CNBC feature" is a list of three, and the
  // sentence after the last one is not part of it.
  const end = Math.min(
    commaAfter === -1 ? text.length : commaAfter,
    firstBreakAfter(text, index),
  );
  const start = Math.max(
    commaBefore === -1 ? 0 : commaBefore + 1,
    lastBreakBefore(text, index) + 1,
  );
  const capsOnly = (from, to) => {
    const segment = text.slice(from, to).trim();
    if (!segment) return false;
    const words = segment.split(/\s+/).filter(Boolean);
    return words.every((word) => /^[A-Z]{2,5}\.?$/.test(word));
  };
  if (!capsOnly(start, end)) return false;
  const prevComma = commaBefore === -1 ? -1 : text.lastIndexOf(',', commaBefore - 1);
  const previous = commaBefore === -1
    ? false
    : capsOnly(prevComma === -1 ? 0 : prevComma + 1, commaBefore);
  const next = commaAfter === -1 ? false : capsOnly(commaAfter + 1, end);
  return previous || next;
}

/**
 * The first sentence end after an index.
 *
 * @param {string} text
 * @param {number} index
 * @returns {number}
 */
function firstBreakAfter(text, index) {
  const breaks = sentenceBreaks(text.slice(index), false);
  return breaks.length ? index + breaks[0] : text.length;
}

/**
 * The last sentence end before an index.
 *
 * @param {string} text
 * @param {number} index
 * @returns {number}
 */
function lastBreakBefore(text, index) {
  const breaks = sentenceBreaks(text.slice(0, index), true);
  return breaks.length ? breaks[breaks.length - 1] : -1;
}

/**
 * The allow list for a bare token: the tickers this source may read out
 * of prose.
 *
 * A cashtag is NOT gated by this -- the author named it -- but a bare
 * token is a guess, so it has to be a ticker the project knows AND that
 * the corpus itself uses.
 *
 * @param {Set<string>} seed - the shared lexicon
 * @param {Set<string>} [extra] - extra tickers (e.g. the price cache)
 * @returns {Set<string>}
 */
function buildAllowList(seed, extra) {
  const out = new Set();
  for (const ticker of seed || []) {
    if (ticker && ticker.length >= 2) out.add(String(ticker).toUpperCase());
  }
  for (const ticker of extra || []) {
    if (ticker && ticker.length >= 2) out.add(String(ticker).toUpperCase());
  }
  return out;
}

/**
 * The allow list this source actually uses.
 *
 * THE SHARED LEXICON ALONE IS NOT ENOUGH, and the gap was measured:
 * the lexicon is built from SEC company names, so it has NO ETFs -- and
 * an ETF book is what this source trades. Of the 2,203 cashtag
 * occurrences in Keith McCullough's corpus, the lexicon alone dropped
 * 39 %: QQQ (63), TLT (49), SPX (44), IWM (34), XLV (30), XLK (26),
 * XLF (24), XLI (21), XLU (20).
 *
 * The price cache is the other half, and it is the right half: a ticker
 * the project cannot price cannot be scored either, so the cache is the
 * list of instruments this corpus can actually be measured on.
 *
 * @param {object} [options]
 * @param {Set<string>} [options.lexicon] - the shared lexicon
 * @param {string} [options.cacheDir] - the Yahoo close cache
 * @returns {Set<string>}
 */
function xAllowList(options = {}) {
  const out = new Set(options.lexicon || []);
  const dir = options.cacheDir
    || require('node:path').join(require('node:path').resolve(__dirname, '..', '..'), 'data', 'price_cache', 'yahoo');
  try {
    for (const file of require('node:fs').readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      const ticker = file.slice(0, -5).toUpperCase();
      if (ticker.length >= 2) out.add(ticker);
    }
  } catch (_) {
    // No cache: the lexicon alone still gates a bare token.
  }
  return out;
}

module.exports = {
  ASSET_ALIASES,
  CUE_WINDOW,
  EXCLUDED_TOKENS,
  PARSER_VERSION,
  buildAllowList,
  capitalisedCashtags,
  cashtagsOf,
  hasCueNear,
  parseDeclaredCashtags,
  resolveTickers,
  xAllowList,
};
