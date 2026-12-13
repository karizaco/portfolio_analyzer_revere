'use strict';

const sharp = require('sharp');

// Reuse existing parsers and utilities
const {
  normalizeWhitespace,
  normalizeOcrFragment,
  extractHoldingsContent,
  normalizeHoldings
} = require('../normalize/cleanFields');

const {
  loadSeedLexiconSync,
  loadDecodeLexiconSync
} = require('../normalize/tickerScan');

const {
  resolveTickerToken,
  splitFusedTicker,
  splitFusedTickerExactPrefix,
  levenshtein,
} = require('../normalize/tickerFuzzyResolve');

const {
  hasPriceNear
} = require('../parse/parseChartStream');

const { LOW_CONFIDENCE_THRESHOLD } = require('../config/schema');

// Ticker pattern — must match the existing lexer.
//
// It is the SHARED one (`src/normalize/tickerExtraction.js`). It used to be
// declared here as well, which gave the whiteboard parser its own copy of
// the shape rule that decides what may be published as a ticker.
const { STRICT_TICKER_PATTERN } = require('../normalize/tickerExtraction');

// ---------- Whiteboard Window Detection (pixel analysis) ----------

const WB_BRIGHT_THRESHOLD = 220;
const WB_DARK_THRESHOLD = 40;
const WB_MIN_BRIGHT_RUN_FRACTION = 0.35;  // bright run spans 35%+ of frame width
const WB_BORDER_SEARCH_BAND = 6;          // px outside bright run to check for black border
const WB_MIN_WINDOW_AREA_PX2 = 40000;
const WB_Y_TOLERANCE = 15;               // row clustering tolerance in px

/**
 * Detect whiteboard window bounds in an OCR-resolution frame using pixel analysis.
 * The whiteboard is a bright (white) interior with a dark (black) border,
 * surrounded by a dark (chart) background.
 *
 * Returns { windowLeft, windowTop, windowWidth, windowHeight } in pixel coords
 * of the OCR-resolution frame, or null if no candidate found.
 */
async function detectWhiteboardWindow(framePath) {
  // Load at OCR resolution width (1280) to match ocr.words coordinates
  const TARGET_WIDTH = 1280;
  const { data, info } = await sharp(framePath)
    .grayscale()
    .resize({ width: TARGET_WIDTH, fit: 'contain' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  const buf = data;

  // Step 1: Per-row bright pixel counts
  const rowBrightCounts = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) {
      if (buf[y * width + x] >= WB_BRIGHT_THRESHOLD) count++;
    }
    rowBrightCounts[y] = count;
  }

  // Step 2: Per-column dark pixel counts
  const colDarkCounts = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    let count = 0;
    for (let y = 0; y < height; y++) {
      if (buf[y * width + x] <= WB_DARK_THRESHOLD) count++;
    }
    colDarkCounts[x] = count;
  }

  const brightRunThreshold = Math.floor(width * WB_MIN_BRIGHT_RUN_FRACTION);
  const borderDarkFraction = 0.08; // at least 8% of the column must be dark for a border

  // Step 3: Find candidate bright rows (interior of whiteboard)
  const brightRows = [];
  for (let y = 0; y < height; y++) {
    if (rowBrightCounts[y] >= brightRunThreshold) {
      brightRows.push(y);
    }
  }

  if (brightRows.length < 5) return null;  // need at least a few bright rows

  // Step 4: Find contiguous bright row ranges
  const ranges = [];
  let rangeStart = brightRows[0];
  let prev = brightRows[0];
  for (let i = 1; i <= brightRows.length; i++) {
    if (i === brightRows.length || brightRows[i] !== prev + 1) {
      // End of range
      if (brightRows[i - 1] - rangeStart >= 3) {  // min 4 rows
        ranges.push({ top: rangeStart, bottom: brightRows[i - 1] });
      }
      if (i < brightRows.length) rangeStart = brightRows[i];
    }
    if (i < brightRows.length) prev = brightRows[i];
  }

  // Step 5: For each bright range, check for dark border columns on left/right
  let bestArea = 0;
  let bestBounds = null;

  for (const range of ranges) {
    const candidateTop = range.top;
    const candidateBottom = range.bottom;
    const candidateHeight = candidateBottom - candidateTop + 1;

    // Find left border: scan columns from left until we find a dark column
    let windowLeft = 0;
    for (let x = 0; x < width; x++) {
      // Check if column x has enough dark pixels in the bright row range
      let darkInRange = 0;
      for (let y = candidateTop - WB_BORDER_SEARCH_BAND; y <= candidateBottom + WB_BORDER_SEARCH_BAND; y++) {
        if (y >= 0 && y < height && buf[y * width + x] <= WB_DARK_THRESHOLD) {
          darkInRange++;
        }
      }
      const totalInRange = candidateBottom - candidateTop + 1 + 2 * WB_BORDER_SEARCH_BAND;
      if (darkInRange / totalInRange >= borderDarkFraction) {
        windowLeft = x;
        break;
      }
    }

    // Find right border: scan columns from right until we find a dark column
    let windowRight = width - 1;
    for (let x = width - 1; x >= 0; x--) {
      let darkInRange = 0;
      for (let y = candidateTop - WB_BORDER_SEARCH_BAND; y <= candidateBottom + WB_BORDER_SEARCH_BAND; y++) {
        if (y >= 0 && y < height && buf[y * width + x] <= WB_DARK_THRESHOLD) {
          darkInRange++;
        }
      }
      const totalInRange = candidateBottom - candidateTop + 1 + 2 * WB_BORDER_SEARCH_BAND;
      if (darkInRange / totalInRange >= borderDarkFraction) {
        windowRight = x;
        break;
      }
    }

    const candidateWidth = windowRight - windowLeft + 1;
    const area = candidateWidth * candidateHeight;

    if (area > bestArea && candidateWidth >= 200 && candidateHeight >= 80) {
      bestArea = area;
      bestBounds = {
        windowLeft,
        windowTop: candidateTop,
        windowWidth: candidateWidth,
        windowHeight: candidateHeight
      };
    }
  }

  return bestBounds;
}

// ---------- Word Row Clustering ----------

/**
 * Group words into visual rows using Tesseract's native line field.
 * Tesseract's TSV `line` column already correctly groups words on the same
 * visual text line. We use it directly without re-clustering, which avoids
 * the problem of Y-tolerance merging unrelated adjacent lines.
 */
function clusterWordsIntoRows(words) {
  if (!words || !words.length) return [];

  // Use Tesseract's native line grouping directly
  const byLine = new Map();
  for (const w of words) {
    const lineNum = w.line;
    if (!byLine.has(lineNum)) byLine.set(lineNum, []);
    byLine.get(lineNum).push(w);
  }

  const rows = [];
  for (const [lineNum, lineWords] of byLine) {
    const yCenter = lineWords.reduce((s, w) => s + w.top + w.height / 2, 0) / lineWords.length;
    lineWords.sort((a, b) => a.left - b.left);  // sort by X
    rows.push({ lineNum, yCenter, words: lineWords });
  }

  rows.sort((a, b) => a.yCenter - b.yCenter);
  return rows;
}

// ---------- Keyword Row Finding ----------

function fuzzyMatchKeyword(text, pattern) {
  if (!text) return false;
  const upper = text.toUpperCase();
  const cleaned = normalizeOcrFragment(upper);
  return pattern.test(cleaned) || pattern.test(upper);
}

/**
 * Find rows containing any word that fuzzy-matches the given pattern.
 */
function findRowsByKeyword(rows, keywordPattern) {
  return rows.filter(row =>
    row.words.some(w => fuzzyMatchKeyword(w.text, keywordPattern))
  );
}

/**
 * Find the row cluster that contains a word matching the given keyword pattern.
 * Only matches whole words (no partial matches like "RG8" for "GRO").
 */
function findRowByKeyword(rows, keywordPattern) {
  for (const row of rows) {
    for (const w of row.words) {
      if (fuzzyMatchKeyword(w.text, keywordPattern)) {
        return row;
      }
    }
  }
  return null;
}

/**
 * Find all words matching a keyword pattern within a row.
 */
function findKeywordWordsInRow(row, keywordPattern) {
  return row.words.filter(w => fuzzyMatchKeyword(w.text, keywordPattern));
}

/**
 * Find the portfolio's action line, and the words on it that are instructions
 * rather than holdings.
 *
 * The action line ("* TURBO RVAB/REBAR: 1.51 ... ADD to SPXL SELL DELL
 * SMTC") is an instruction, not a holdings list. The section filter usually
 * keeps it out, but it asks whether a token's TEXT appears inside the
 * section — and that test cannot tell the holdings line's "SPXL" from the
 * action line's "SPXL". A token that appears in both places is admitted by
 * the action line, even when the holdings line is the one that means it.
 *
 * So the action line's words are excluded by POSITION: from the RVAB keyword
 * onwards, a word is action text. The holdings themselves sit to the LEFT of
 * the keyword and survive.
 */
function findActionLine(rows, holdingsRow, options = {}) {
  const { skipGroLabel = false } = options;
  const empty = { row: null, actionWords: new Set() };
  if (!holdingsRow) return empty;

  // The search starts one row below the holdings row. When the holdings row
  // is not one of `rows` — the Y-clustering fallback can build rows the
  // row-clustering did not — its index is -1 and the search starts at the
  // top, which is where the action line is in that layout.
  const idx = rows.indexOf(holdingsRow);
  for (let i = idx + 1; i < Math.min(idx + 4, rows.length); i += 1) {
    const row = rows[i];
    // Skip rows that contain the GRO label — the TURBO action row search can
    // accidentally match the GRO action row (RVAB below GRO HOLDINGS) when
    // Tesseract doesn't produce a distinct TURBO action row.
    if (skipGroLabel && findKeywordWordsInRow(row, /\bGRO\b/i).length > 0) continue;
    const keywords = findKeywordWordsInRow(row, /\b(RVAB|REBAR)\b/i);
    if (!keywords.length) continue;

    const cut = Math.min(...keywords.map((w) => w.left));
    const actionWords = new Set();
    for (const w of row.words) {
      if (w.left >= cut) actionWords.add(wordKey(w));
    }
    return { row, actionWords };
  }
  return empty;
}

/**
 * The key a word is identified by when it crosses between the row-clustering
 * and the Y-clustering: two clusters can hold the same word as two different
 * objects, so the position is what identifies it.
 */
function wordKey(word) {
  return `${word.left}:${word.top}`;
}

// ---------- Ticker Extraction from Row ----------

// ---------- Portfolio labels ----------

// The whiteboard labels the two portfolios "GRO" and "TURBO". Tesseract
// misreads them ("TURBO" → "TURBG"), and a misread label costs the WHOLE
// portfolio: the holdings row is never found, AND the section filter below
// fails open, which lets the action line's tickers (DELL, SMTC, BITO) in.
const PORTFOLIO_LABELS = ['GRO', 'TURBO'];

/**
 * Does this word name a portfolio label?
 *
 * One edit of tolerance, and only for a word long enough to BE the label.
 * A two-letter word is not a label, so "GR" (what "GRO" becomes when the O
 * is lost) is not accepted.
 */
function matchesPortfolioLabel(word, label) {
  const cleaned = String(word || '').replace(/[^A-Z]/gi, '').toUpperCase();
  if (!cleaned) return false;
  if (cleaned === label) return true;
  if (cleaned.length < 3) return false;
  if (Math.abs(cleaned.length - label.length) > 1) return false;
  return levenshtein(cleaned, label) === 1;
}

// The label of a section header, e.g. "GRO HOLDINGS:" or "TURBO RVAB/REBAR:".
const SECTION_HOLDINGS_RE = /([A-Z]{2,6})\s+HOLDINGS\s*:/g;
const SECTION_RVAB_RE = /([A-Z]{2,6})\s+RVAB\b[^:\n]{0,16}:/g;

/**
 * Find where a labelled section starts in the OCR text.
 *
 * Returns the index of the header, or -1 when the section is not there.
 */
function findSectionStart(upper, label, kind) {
  const re = kind === 'rvab' ? SECTION_RVAB_RE : SECTION_HOLDINGS_RE;
  re.lastIndex = 0;
  let match = re.exec(upper);
  while (match !== null) {
    if (matchesPortfolioLabel(match[1], label)) return match.index;
    match = re.exec(upper);
  }
  return -1;
}

/**
 * Check if a ticker appears in the correct section of the OCR text.
 * Used by Mode A to distinguish GRO tickers from TURBO/SECTORS tickers
 * when they are all on the same merged OCR line.
 *
 * The section is found by its LABEL, so a misread label ("TURBG HOLDINGS:")
 * still delimits the section it should.
 */
function tickerInSection(ocrText, ticker, portfolio) {
  if (!ocrText || !ticker) return true;  // no text to check, accept
  const upper = ocrText.toUpperCase();
  const t = ticker.toUpperCase();

  // Find section boundaries
  const groPos = findSectionStart(upper, 'GRO', 'holdings');
  const turboPos = findSectionStart(upper, 'TURBO', 'holdings');

  if (portfolio === 'GRO') {
    // GRO tickers must appear between GRO HOLDINGS and either:
    // 1. TURBO HOLDINGS section, OR
    // 2. GRO RVAB/REBAR action line (starts with "* GRO RVAB")
    // The action line text ("BUY NET ADD to BE PLTR SELL LITE, NCLD DOCN") must NOT be included.
    if (groPos < 0) return true;  // can't find section, accept
    // Find the action line start (* GRO RVAB or * GRO RVAB/REBAR)
    const rvabPos = findSectionStart(upper, 'GRO', 'rvab');
    // Stop at whichever comes first: action line or TURBO HOLDINGS
    let sectionEnd = upper.length;
    if (rvabPos > groPos) sectionEnd = rvabPos;
    if (turboPos > groPos && turboPos < sectionEnd) sectionEnd = turboPos;
    const section = upper.slice(groPos, sectionEnd);
    return section.includes(t);
  } else if (portfolio === 'TURBO') {
    // TURBO tickers must appear between TURBO HOLDINGS and next section
    if (turboPos < 0) return true;  // can't find section, accept
    // The section ends at the portfolio's own action line, or at the next
    // '* ' line marker, whichever comes first. The action line does not
    // always start with '* ' — the OCR often reads it as a quote — so the
    // labelled header is the reliable end.
    const rvabPos = findSectionStart(upper, 'TURBO', 'rvab');
    const nextSection = upper.indexOf('* ', turboPos + 10);
    let sectionEnd = upper.length;
    if (rvabPos > turboPos) sectionEnd = rvabPos;
    if (nextSection > turboPos && nextSection < sectionEnd) sectionEnd = nextSection;
    const section = upper.slice(turboPos, sectionEnd);
    return section.includes(t);
  }
  return true;  // unknown portfolio, accept
}

function cleanTickerToken(token) {
  if (!token) return '';
  const cleaned = String(token)
    .replace(/^\(+|\)+$/g, '')
    .replace(/^[|\s]+|[|\s]+$/g, '')
    .replace(/^[^A-Z0-9]+|[^A-Z0-9.]+$/gi, '')
    // Strip trailing periods (e.g. "SMTC." → "SMTC") — Tesseract often
    // attaches sentence-ending punctuation to the last ticker in a row.
    .replace(/\.+$/, '');
  return cleaned.toUpperCase();
}

function isTickerShape(text) {
  if (!text) return false;
  const cleaned = cleanTickerToken(text);
  return STRICT_TICKER_PATTERN.test(cleaned) && cleaned.length >= 1;
}

/**
 * Tokenize a merged ticker group word into individual ticker candidates.
 * Tesseract merges comma-separated tickers into single words, e.g.
 * "SPYM,UPRO,TQQQ," or "PLTR,U,BE" or "HPE,AMD,SKHY,".
 *
 * It also loses the comma between two holdings, and renders the loss as
 * nothing at all ("TQQNCLD", "SPXLIBIT") or as a period ("LITE.OOCN").
 *
 * Every part is resolved against the MATCH lexicon (the seed plus the
 * observed tickers) and is only reported when it is on the ALLOW list (the
 * seed). A part with two equally close candidates is ambiguous, and is
 * dropped rather than guessed.
 *
 * Each candidate carries the RAW text it came from (`source`), because the
 * section filter has to run against the text as it was read: a corrected
 * ticker ("TGQQ" → "TQQQ") is not in the OCR text at all.
 */
function tokenizeMergedTickers(word, ctx) {
  const raw = word.text;
  // Split on commas first — commas always separate tickers in the list
  const commaTokens = raw.split(',');
  const result = [];

  for (const tok of commaTokens) {
    const cleaned = cleanTickerToken(tok.trim());
    if (!cleaned) continue;
    result.push(...expandTickerToken(cleaned, ctx));
  }

  return result;
}

/**
 * Expand one comma-separated token into its ticker candidates.
 */
function expandTickerToken(cleaned, ctx) {
  const source = cleaned;

  if (cleaned.includes('/')) {
    // Slash: could be ratio notation OR a misread comma.
    const slashParts = cleaned.split('/').map(p => cleanTickerToken(p.trim())).filter(Boolean);
    if (slashParts.length === 2) {
      const [first, second] = slashParts;
      const firstResolution = resolveTickerToken(first, ctx);
      const secondResolution = resolveTickerToken(second, ctx);
      if (firstResolution.ticker && secondResolution.ticker) {
        // Both are real tickers — accept both (ratio notation).
        return [
          candidate(first, firstResolution, source),
          candidate(second, secondResolution, source),
        ];
      }
      if (firstResolution.ticker) {
        // Treat slash as a misread comma — keep the first part, and try to
        // recover the second one, which may itself be two fused tickers.
        //
        // The slash has already proved that the second part holds a holding
        // of its own, so when it cannot be split any further its LEADING
        // ticker is still real: "UPRO/SPXLIBT" is UPRO, SPXL, and a
        // remainder the OCR lost the I off.
        const recovered = secondResolution.ticker
          ? [candidate(second, secondResolution, source)]
          : recoverFusedHoldings(second, ctx).map((p) => candidate(p.text, p.resolution, source));
        return [candidate(first, firstResolution, source), ...recovered];
      }
      if (secondResolution.ticker) {
        return [candidate(second, secondResolution, source)];
      }
      return [candidate(first, null, source), candidate(second, null, source)];
    }
    if (slashParts.length === 1 && slashParts[0]) {
      const resolution = resolveTickerToken(slashParts[0], ctx);
      return [candidate(slashParts[0], resolution, source)];
    }
    return [];
  }

  if (cleaned.includes('.')) {
    // A period is either a legitimate "XXX.YY" ticker (BRK.B) or the comma
    // between two holdings, read as a period ("LITE.OOCN").
    const dotParts = cleaned.split('.').map(p => cleanTickerToken(p.trim())).filter(Boolean);
    const legitimate = dotParts.length === 2 && dotParts[1].length <= 2;
    if (!legitimate && dotParts.length >= 2) {
      const out = [];
      for (const part of dotParts) {
        const resolution = resolveTickerToken(part, ctx);
        if (resolution.ticker) {
          out.push(candidate(part, resolution, source));
        } else {
          const split = splitFusedTicker(part, ctx);
          if (split) out.push(...split.map((p) => candidate(p.text, p.resolution, source)));
          else out.push(candidate(part, null, source));
        }
      }
      return out;
    }
  }

  const resolution = resolveTickerToken(cleaned, ctx);
  if (resolution.ticker) return [candidate(cleaned, resolution, source)];

  // The token may be several tickers fused together by the OCR.
  const split = splitFusedTicker(cleaned, ctx);
  if (split) return split.map((p) => candidate(p.text, p.resolution, source));

  return [candidate(cleaned, resolution, source)];
}

function candidate(text, resolution, source) {
  return { text, source, resolution };
}

/**
 * Recover the holdings a fused token holds.
 *
 * The full split comes first: every part of it resolves, so it is the
 * reading with the most evidence. Only when there is no such split does the
 * exact-prefix recovery run, and it recovers the leading ticker alone — the
 * one the OCR did read.
 */
function recoverFusedHoldings(token, ctx) {
  return splitFusedTicker(token, ctx) || splitFusedTickerExactPrefix(token, ctx) || [];
}

/**
 * Is this word written in capitals?
 *
 * The holdings list on the whiteboard is set in capitals. The chart drawn
 * beside it is not: its annotations are read as "rang", "by", "wal". A
 * standalone word that is not in capitals is chart ink, and a chart
 * annotation one edit away from a real ticker ("rang" → FANG, "wal" → HAL,
 * "by" → BE) is not a holding.
 *
 * This only gates the CORRECTION. A ticker the lexicon knows is accepted
 * whatever case the OCR gave it.
 */
function isUpperCaseWord(text) {
  return !/[a-z]/.test(String(text || ''));
}

/**
 * Turn one OCR word into accepted tickers.
 *
 * A word carrying a comma or a slash is a merged group: it is split, and
 * every part is resolved on its own. A standalone word is one ticker.
 */
function acceptWord({ word, portfolio, ocrText, ctx, accepted, rejected }) {
  const raw = word.text;
  const isMergedGroup = /[,\/]/.test(raw);

  if (isMergedGroup) {
    // For merged groups (e.g., "SPYM,UPRO,TQQQ,"), accept regardless of
    // colonRight. The colonRight threshold is only for standalone words (to
    // skip the GRO/HOLDINGS label). Merged ticker groups always start to the
    // right of the label.
    //
    // A merged group is a LIST of holdings, so a part of it that is one
    // edit away from a real ticker is that ticker — the list is the
    // evidence. A standalone word has no such evidence, so its correction
    // needs the capitals to stand in for it.
    const candidates = tokenizeMergedTickers(word, ctx);
    acceptCandidates({
      candidates, word, raw, portfolio, ocrText, accepted, rejected,
      allowCorrection: true,
    });
    return;
  }

  // Standalone ticker-shaped words on the label row — these are real tickers
  // (e.g., DOCN on 20260922) that Tesseract didn't merge with a group.
  // The section filter prevents SECTORS bleed (DASH, COPX, TAN, etc.).
  const cleaned = cleanTickerToken(raw);
  if (!cleaned) return;
  const candidates = expandTickerToken(cleaned, ctx);
  // A word that is not ticker-shaped is still worth expanding when it holds
  // two holdings the OCR ran together: "LITE.OOCN" is LITE and DOCN, with
  // the comma between them read as a period. Nothing else on the row splits
  // into tickers, so the expansion stays empty for the chart's ink.
  if (!isTickerShape(raw) && !candidates.some((c) => c.resolution && c.resolution.ticker)) return;
  acceptCandidates({
    candidates,
    word, raw, portfolio, ocrText, accepted, rejected,
    allowCorrection: isUpperCaseWord(raw),
  });
}

/**
 * Accept or reject resolved ticker candidates.
 *
 * The section filter runs on the RAW text the candidate came from, not on the
 * resolved ticker: a corrected ticker ("TGQQ" → "TQQQ") is not in the OCR text
 * at all, so the corrected form would be rejected by every section.
 */
function acceptCandidates({ candidates, word, raw, portfolio, ocrText, accepted, rejected, allowCorrection }) {
  for (const { text, source, resolution } of candidates) {
    // The portfolio label is on the holdings row too, and it is not a holding.
    if (PORTFOLIO_LABELS.some((label) => matchesPortfolioLabel(text, label))) {
      rejected.push({ text, reason: 'PORTFOLIO_LABEL', word });
      continue;
    }

    if (resolution && resolution.status === 'corrected' && !allowCorrection) {
      // Corrected, but this word is not part of a holdings list, so there is
      // no evidence for the correction — only the chart's proximity.
      rejected.push({
        text,
        reason: resolution.reportable ? 'NOT_IN_LEXICON' : 'NOT_IN_ALLOWLIST',
        word,
      });
      continue;
    }

    if (!resolution || !resolution.ticker) {
      // Unknown or ambiguous. A token with a price next to it is taken at
      // face value; anything else is dropped — a wrong ticker in a portfolio
      // report is worse than a missing one.
      // The shape test is the cheap one, so it goes first: a token that could
      // never be a ticker should not cost a regex build (and an OCR token can
      // carry metacharacters that a naive pattern would choke on).
      if (STRICT_TICKER_PATTERN.test(text) && hasPriceNear(raw, text)) {
        accepted.push({ ticker: text, word, corrected: null });
        continue;
      }
      rejected.push({
        text,
        reason: resolution && resolution.status === 'ambiguous' ? 'AMBIGUOUS_TICKER' : 'NOT_IN_LEXICON',
        word,
        candidates: resolution ? resolution.candidates : undefined,
      });
      continue;
    }

    // Filter by section — prevents action-row bleed (LITE, NCLD, DOCN in the
    // GRO section) and SECTORS bleed (DASH, DELL, COPX, TAN, URNM, OIH).
    if (!tickerInSection(ocrText, source, portfolio)) {
      rejected.push({ text, reason: 'WRONG_SECTION', word });
      continue;
    }

    if (!resolution.reportable) {
      // A real ticker the allow list does not know. It is dropped rather
      // than reported, and recorded so the loss is visible.
      rejected.push({ text, reason: 'NOT_IN_ALLOWLIST', word });
      continue;
    }

    accepted.push({
      ticker: resolution.ticker,
      word,
      corrected: resolution.corrected ? text : null,
    });
  }
}

/**
 * Extract tickers from the GRO/TURBO HOLDINGS line using the colon boundary.
 *
 * Strategy:
 * 1. Find the "HOLDINGS:" word — its right edge marks the start of the ticker list
 * 2. Only accept words that share the GRO/TURBO keyword's Tesseract line number.
 *    This is critical because:
 *    - When Tesseract MERGES the label row with tickers below it, all share
 *      the same line number → GRO tickers are accepted (correct).
 *    - SECTORS tickers are on a different Tesseract line → rejected (correct).
 *    - Using y-distance (yDist) FAILS here because the merged row's yCenter
 *      (≈444, average of GRO at y~360 and tickers at y~529) makes SECTORS
 *      tickers seem close (yDist=6) and actual GRO tickers seem far (yDist=85).
 * 3. For words on the correct line, also enforce:
 *    - ticker.left >= colonRight + 80 (must be to the right of the label)
 *    - ticker.left + ticker.width <= maxRight
 */
function extractTickersNearLabel({ rows, labelRow, windowBounds, ctx, portfolio, ocrText, actionWords }) {
  if (!rows || !rows.length || !labelRow) {
    return { tickers: [], rejected: [] };
  }

  // Find the HOLDINGS colon position
  let colonRight = -1;
  for (const word of labelRow.words) {
    const cleaned = word.text.replace(/[^A-Z0-9:]/gi, '').toUpperCase();
    if (/^HOLDINGS?:?$/.test(cleaned) || cleaned === 'HOLD:') {
      const wordRight = word.left + word.width;
      if (wordRight > colonRight) colonRight = wordRight;
    }
  }
  if (colonRight < 0) {
    for (const word of labelRow.words) {
      const cleaned = word.text.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (PORTFOLIO_LABELS.some((label) => matchesPortfolioLabel(cleaned, label))) {
        const wordRight = word.left + word.width;
        if (wordRight > colonRight) colonRight = wordRight;
      }
    }
  }
  if (colonRight < 0) {
    // No standalone HOLDINGS word found — use the GRO label's right edge as
    // fallback. On this whiteboard layout, GRO is at x~440 and tickers start
    // at x~480, so GRO_right + 50 gives enough margin.
    let groRight = -1;
    for (const word of labelRow.words) {
      const cleaned = word.text.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (matchesPortfolioLabel(cleaned, 'GRO')) {
        groRight = word.left + word.width;
        break;
      }
    }
    colonRight = groRight > 0 ? groRight + 50 : (windowBounds ? windowBounds.windowLeft + 200 : 200);
  }

  let maxRight = windowBounds
    ? windowBounds.windowLeft + windowBounds.windowWidth - 10
    : Infinity;

  // If no window bounds, use a generous estimate.
  if (!windowBounds || maxRight === Infinity) {
    let groRight = -1;
    for (const word of labelRow.words) {
      const cleaned = word.text.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (matchesPortfolioLabel(cleaned, 'GRO')) { groRight = word.left + word.width; break; }
    }
    maxRight = groRight > 0 ? groRight * 3 : colonRight + 800;
  }

  // Also bound by TURBO label's left edge — TURBO comes after GRO,
  // so its left edge marks where the GRO section ends. This prevents
  // Mode A from accepting action-row tickers (LITE, NCLD, DOCN) that
  // Tesseract places to the right of GRO HOLDINGS within the GRO section.
  if (maxRight === Infinity) {
    let turboLeft = Infinity;
    for (const row of rows) {
      for (const word of row.words) {
        const cleaned = word.text.replace(/[^A-Z0-9]/gi, '').toUpperCase();
        if (matchesPortfolioLabel(cleaned, 'TURBO')) {
          turboLeft = Math.min(turboLeft, word.left);
        }
      }
    }
    if (turboLeft < Infinity) {
      maxRight = Math.min(maxRight, turboLeft - 20);
    }
  }

  const accepted = [];
  const rejected = [];

  // Two-mode extraction strategy:
  // Mode A — merged row: Tesseract merges the GRO/HOLDINGS label with tickers
  // into one OCR line (e.g., "GRO HOLDINGS: SPYM,UPRO,TQQQ,"). In this case,
  // the tickers are ON the same row as the label, to the right of colonRight.
  // Mode B — split row: Tesseract places the label on one row and tickers
  // on the next row. In this case, we scan the row below the label row.
  //
  // Implementation: scan both the merged row AND the next row, accept tickers
  // from whichever row produces valid results. Mode A is tried first.

  // Mode B: split row case — label on one row, tickers on the row below.
  // Mode A: merged row case — label and tickers on the same OCR line.
  // Mode B is tried first because it's cleaner and avoids SECTORS/Forex bleed.
  const labelRowIndex = rows.indexOf(labelRow);
  const nextRow = labelRowIndex >= 0 && labelRowIndex < rows.length - 1
    ? rows[labelRowIndex + 1]
    : null;

  // Mode B: try the row below the label row first (split row case).
  // If the label and tickers are on separate rows, Mode B gets ONLY the ticker row,
  // avoiding SECTORS/Forex words that Mode A (merged) accidentally includes.
  if (nextRow) {
    for (const word of nextRow.words) {
      if (actionWords && actionWords.has(wordKey(word))) continue;
      if (word.left < colonRight) continue;
      if (word.left + word.width > maxRight) continue;
      acceptWord({ word, portfolio, ocrText, ctx, accepted, rejected });
    }
  }

  // Mode A: if Mode B found fewer than 12 tickers, the frame probably has merged
  // groups that Mode B (next-row scan) can't see. Mode A scans the label row too.
  // Threshold of 12: Mode B in good frames finds 15-16 GRO tickers; if we got fewer,
  // run Mode A to catch merged groups (TNA, DOCN, LABU).
  if (accepted.length < 12) {
    for (const word of labelRow.words) {
      if (actionWords && actionWords.has(wordKey(word))) continue;
      if (word.left + word.width > maxRight) continue;
      acceptWord({ word, portfolio, ocrText, ctx, accepted, rejected });
    }
  }

  // Deduplicate
  const seen = new Set();
  const tickers = [];
  for (const { ticker } of accepted) {
    if (!seen.has(ticker)) {
      seen.add(ticker);
      tickers.push(ticker);
    }
  }

  return { tickers, rejected };
}

// ---------- Build Observation Row (matching existing schema) ----------

function buildObservationRow({ metadata, ocr, portfolio, holdingsTickers, actionText, actionTextRaw, bottomLine, bottomLineRaw, rawLines, windowBounds, holdingsRow, turboRow, issueCodes }) {
  const issues = issueCodes || [];

  if (!holdingsTickers || holdingsTickers.length === 0) {
    issues.push('MISSING_HOLDINGS');
  }
  if (!actionText) {
    issues.push('MISSING_ACTION_LINE');
  }
  if (!bottomLine) {
    issues.push('MISSING_BOTTOM_LINE');
  }
  if (ocr.confidence < LOW_CONFIDENCE_THRESHOLD) {
    issues.push('LOW_OCR_CONFIDENCE');
  }

  return {
    action_text: actionText || '',
    action_text_raw: actionTextRaw || '',
    actions: [],  // parsed separately if needed
    as_of_date: metadata.asOfDate || '',
    bottom_line: bottomLine || '',
    bottom_line_raw: bottomLineRaw || '',
    issue_codes: issues.join('|'),
    metric_1: '',
    metric_2: '',
    metric_scalar: null,
    metrics_raw: actionTextRaw || '',
    ocr_confidence: Number(ocr.confidence || 0).toFixed(2),
    ocr_profile: ocr.profileName || '',
    parse_status: issues.length ? 'review' : 'ok',
    portfolio,
    raw_lines: rawLines.join(' || '),
    sequence: metadata.sequence || '',
    source_file: metadata.fileName || '',
    // New bounding-box fields
    holdings_row_y: holdingsRow ? holdingsRow.yCenter : null,
    window_bbox: windowBounds ? {
      left: windowBounds.windowLeft,
      top: windowBounds.windowTop,
      width: windowBounds.windowWidth,
      height: windowBounds.windowHeight
    } : null,
    tickers_from_bbox: holdingsTickers || [],
    positional_parse: !!(holdingsRow && windowBounds)
  };
}

// ---------- Main Parser ----------

/**
 * Parse a whiteboard screenshot using per-word bounding boxes.
 * Falls back to text-only parsing if bounding boxes are unavailable.
 *
 * @param {object} options
 * @param {object} options.metadata - frame metadata
 * @param {object} options.ocr - OCR result with text, lines, words
 * @param {string} options.framePath - path to the OCR frame PNG (for window detection)
 */
async function parseWhiteboardScreenshotWithBoxes({ metadata, ocr, framePath }) {
  // Guard: if no words data, fall back gracefully
  if (!ocr || !ocr.words || ocr.words.length === 0) {
    // Return null to signal fallback needed
    return null;
  }

  const words = ocr.words;
  const text = ocr.text || '';
  const upper = text.toUpperCase();

  // Step 1: Detect whiteboard window bounds (pixel analysis)
  let windowBounds = null;
  if (framePath) {
    try {
      windowBounds = await detectWhiteboardWindow(framePath);
    } catch (err) {
      // The window is a bound, not the reading. A frame whose pixels cannot
      // be measured still has its OCR words, so the parse continues. The
      // failure used to be silent, which made a missing frame look identical
      // to "no window on this frame".
      console.warn(`[whiteboard] window detection failed for ${framePath}: ${err && err.message ? err.message : err}`);
    }
  }

  // Step 2: Cluster words into rows
  const rows = clusterWordsIntoRows(words);
  if (rows.length === 0) return null;

  // Step 3: Find the GRO HOLDINGS row
  // Strategy: A GRO label must be on the SAME row as HOLDINGS (not just nearby).
  // The "RVAB/REBAR" row contains GRO but no HOLDINGS — skip it.
  // Fallback: when Tesseract merges all content into 1-2 lines (e.g., 20260923),
  // cluster by Y-coordinate and find GRO/TURBO/HOLDINGS rows independently.
  const holdingsKeywords = ['HOLDINGS', 'HOLD', 'HLDGS', 'HOLDING'];
  let groHoldingsRow = null;
  let turboHoldingsRow = null;

  // Primary: look for rows with both GRO and HOLDINGS
  for (const row of rows) {
    const rowWords = row.words.map(w => w.text.replace(/[^A-Z]/gi, '').toUpperCase());
    const hasGro = rowWords.some(w => matchesPortfolioLabel(w, 'GRO'));
    const hasHoldings = rowWords.some(w => holdingsKeywords.some(hk => w.includes(hk)));
    const hasTurbo = rowWords.some(w => matchesPortfolioLabel(w, 'TURBO'));
    if (hasGro && hasHoldings) { groHoldingsRow = row; continue; }
    if (hasTurbo && hasHoldings) { turboHoldingsRow = row; }
  }

  // Fallback Y-coordinate clustering when Tesseract gave only 1-3 "rows"
  if (!groHoldingsRow && rows.length <= 3) {
    // Cluster by Y-coordinate with a 60px gap threshold
    const WORD_Y_CLUSTER_GAP = 60;
    const sortedWords = [...words].sort((a, b) => {
      const ya = a.top + a.height / 2;
      const yb = b.top + b.height / 2;
      return ya - yb;
    });
    const yRows = [];
    let currentRow = [];
    let currentYCenter = null;
    for (const w of sortedWords) {
      const wy = w.top + w.height / 2;
      if (currentYCenter === null || Math.abs(wy - currentYCenter) <= WORD_Y_CLUSTER_GAP) {
        currentRow.push(w);
        currentYCenter = currentYCenter === null ? wy : (currentYCenter * (currentRow.length - 1) + wy) / currentRow.length;
      } else {
        currentRow.sort((a, b) => a.left - b.left);
        yRows.push({ yCenter: currentYCenter, words: currentRow });
        currentRow = [w];
        currentYCenter = wy;
      }
    }
    if (currentRow.length > 0) {
      currentRow.sort((a, b) => a.left - b.left);
      yRows.push({ yCenter: currentYCenter, words: currentRow });
    }

    // Find GRO and HOLDINGS rows by keyword search
    let groYRow = null, turboYRow = null, holdingsYRow = null;
    for (const r of yRows) {
      const rw = r.words.map(w => w.text.replace(/[^A-Z]/gi, '').toUpperCase());
      if (rw.some(w => matchesPortfolioLabel(w, 'GRO'))) groYRow = r;  // independent of TURBO
      if (rw.some(w => matchesPortfolioLabel(w, 'TURBO'))) turboYRow = r;  // independent of GRO
      if (rw.some(w => holdingsKeywords.some(hk => w.includes(hk)))) holdingsYRow = r;
    }

    // Pair GRO with nearest HOLDINGS row above it
    if (groYRow && holdingsYRow) {
      const pair = yRows.filter(r => r.yCenter >= holdingsYRow.yCenter && r.yCenter <= groYRow.yCenter + 10);
      if (pair.length > 0) groHoldingsRow = pair[0];
      else if (groYRow) groHoldingsRow = groYRow; // fallback: use GRO row
    } else if (groYRow) {
      // No HOLDINGS row found — use GRO row as best effort
      groHoldingsRow = groYRow;
    }

    // Pair TURBO with nearest HOLDINGS row above it (or use TURBO-only row)
    if (turboYRow && holdingsYRow) {
      const pair = yRows.filter(r => r.yCenter >= holdingsYRow.yCenter && r.yCenter <= turboYRow.yCenter + 10);
      if (pair.length > 0) turboHoldingsRow = pair[0];
      else if (turboYRow) turboHoldingsRow = turboYRow;
    } else if (turboYRow) {
      // No HOLDINGS row found — use TURBO row as best effort
      turboHoldingsRow = turboYRow;
    }
  }

  // Step 4: Find the TURBO HOLDINGS row
  // If GRO and TURBO are on the same row as each other (Tesseract merged them),
  // use the same row. Otherwise look for TURBO+HOLDINGS below GRO.
  if (!turboHoldingsRow && groHoldingsRow) {
    const groIndex = rows.indexOf(groHoldingsRow);
    // First: check if TURBO+HOLDINGS is on the same row as GRO+HOLDINGS
    if (groIndex >= 0) {
      const rowWords = rows[groIndex].words.map(w => w.text.replace(/[^A-Z]/gi, '').toUpperCase());
      const hasTurbo = rowWords.some(w => matchesPortfolioLabel(w, 'TURBO'));
      const hasHoldings = rowWords.some(w => holdingsKeywords.some(hk => w.includes(hk)));
      if (hasTurbo && hasHoldings) {
        turboHoldingsRow = rows[groIndex];
      }
    }
    // Second: look for TURBO+HOLDINGS below GRO
    if (!turboHoldingsRow) {
      for (let i = groIndex + 1; i < rows.length; i++) {
        const rowWords = rows[i].words.map(w => w.text.replace(/[^A-Z]/gi, '').toUpperCase());
        const hasTurbo = rowWords.some(w => matchesPortfolioLabel(w, 'TURBO'));
        const hasHoldings = rowWords.some(w => holdingsKeywords.some(hk => w.includes(hk)));
        if (hasTurbo && hasHoldings) {
          turboHoldingsRow = rows[i];
          break;
        }
      }
    }
  }

  // Step 5: Load the lexicons for ticker validation
  //
  //   match — what a token MAY be: the seed plus the observed tickers. A real
  //           ticker the seed does not know resolves to ITSELF here rather
  //           than to a neighbouring seed ticker (CRH must not become CRM,
  //           which is a different instrument).
  //   allow — what may be REPORTED: the seed.
  let lexicon = new Set();
  let matchLexicon = { tickers: [], tickerSet: new Set() };
  try {
    const { tickers } = loadSeedLexiconSync();
    lexicon = new Set(tickers);
    matchLexicon = loadDecodeLexiconSync();
  } catch (error) {
    // An empty allow-list does not mean "no holdings". It means every ticker
    // is dropped at the allow gate, and the report looks like an empty
    // portfolio. A missing or unreadable lexicon is a broken run, not a reading.
    throw new Error(`whiteboard parser could not load the ticker lexicon: ${error.message}`);
  }
  const ctx = {
    matchTickers: matchLexicon.tickers,
    matchSet: matchLexicon.tickerSet,
    allowSet: lexicon,
  };

  // Step 6: Find the action lines. This has to happen BEFORE the holdings
  // are extracted: the action line's words are excluded from the holdings
  // scan, and that exclusion is by position.
  const groAction = findActionLine(rows, groHoldingsRow);
  const turboAction = findActionLine(rows, turboHoldingsRow, { skipGroLabel: true });

  // Step 7: Extract GRO tickers — scan all rows within ±30px of the label row
  const groTickers = groHoldingsRow
    ? extractTickersNearLabel({
      rows, labelRow: groHoldingsRow, windowBounds, ctx,
      portfolio: 'GRO', ocrText: ocr.text, actionWords: groAction.actionWords,
    }).tickers
    : [];

  // Step 8: Extract TURBO tickers
  const turboTickers = turboHoldingsRow
    ? extractTickersNearLabel({
      rows, labelRow: turboHoldingsRow, windowBounds, ctx,
      portfolio: 'TURBO', ocrText: ocr.text, actionWords: turboAction.actionWords,
    }).tickers
    : [];

  // Step 9: Find BOTTOM LINE
  const bottomLineRow = findRowByKeyword(rows, /\bBOTTOM\b.*\bLINE\b/i);
  let bottomLine = '';
  let bottomLineRaw = '';
  if (bottomLineRow) {
    const blText = bottomLineRow.words.map(w => w.text).join(' ');
    bottomLineRaw = blText;
    const match = blText.match(/BOTTOM\s+LINE\s*:?\s*(.*)/i);
    bottomLine = match ? match[1].trim() : blText;
  }

  // Step 10: Action text (the RVAB/REBAR row below the holdings row)
  const groActionText = groAction.row ? groAction.row.words.map(w => w.text).join(' ') : '';
  const turboActionText = turboAction.row ? turboAction.row.words.map(w => w.text).join(' ') : '';

  // Step 11: Build observation rows matching existing schema
  const groIssues = [];
  if (!groTickers.length) groIssues.push('MISSING_GRO_HOLDINGS');
  if (!groActionText) groIssues.push('MISSING_GRO_ACTION_LINE');

  const turboIssues = [];
  if (!turboTickers.length) turboIssues.push('MISSING_TURBO_HOLDINGS');
  if (!turboActionText) turboIssues.push('MISSING_TURBO_ACTION_LINE');

  const rawLines = (ocr.lines || []).length > 0 ? ocr.lines : text.split('\n').map(l => l.trim()).filter(Boolean);

  const groRow = buildObservationRow({
    metadata,
    ocr,
    portfolio: 'GRO',
    holdingsTickers: groTickers,
    actionText: '',  // not parsing metrics here
    actionTextRaw: groActionText,
    bottomLine,
    bottomLineRaw,
    rawLines,
    windowBounds,
    holdingsRow: groHoldingsRow,
    turboRow: null,
    issueCodes: groIssues
  });

  const turboRow = buildObservationRow({
    metadata,
    ocr,
    portfolio: 'TURBO',
    holdingsTickers: turboTickers,
    actionText: '',
    actionTextRaw: turboActionText,
    bottomLine,
    bottomLineRaw,
    rawLines,
    windowBounds,
    holdingsRow: turboHoldingsRow,
    turboRow: null,
    issueCodes: turboIssues
  });

  return [groRow, turboRow];
}

module.exports = {
  parseWhiteboardScreenshotWithBoxes,
  // Exported for testing
  detectWhiteboardWindow,
  clusterWordsIntoRows,
  extractTickersNearLabel
};
