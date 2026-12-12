const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const { PREFILTER_PROFILE_DEFAULT } = require('../config/schema');

const PREFILTER_WIDTH = 160;
const PREFILTER_HEIGHT = 90;

// Pure helper: extract a date the OCR engine read off the whiteboard so the
// scan log can record the *content* date separately from the filename/mtime
// date. Two patterns cover the corpus seen so far:
//   1. Long form  "THURSDAY, SEPTEMBER 8, 2026"  (DMI intro / agenda line)
//   2. Short form "TUE, 11/15/22"                (TALE OF THE TAPE header)
// Returns YYYYMMDD matching inferDateKey()'s shape, or null if nothing
// matched. Two-digit years are interpreted as 2000+YY when < 70 else 1900+YY
// (defensive — historical videos in this corpus are 2022-2026).
function extractObservedDate(ocrText) {
  if (!ocrText) {
    return null;
  }

  const longFormPattern = new RegExp(
    '\\b(?:MON(?:DAY)?|TUE(?:S)?(?:DAY)?|WED(?:NES)?(?:DAY)?|THU(?:R(?:S)?)?(?:DAY)?|FRI(?:DAY)?|SAT(?:UR)?(?:DAY)?|SUN(?:DAY)?)\\s*,?\\s+'
    + '(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|'
    + 'AUG(?:UST)?|SEP(?:TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\\s+'
    + '(\\d{1,2}),?\\s+(\\d{4})\\b',
    'i'
  );

  const longMatch = ocrText.match(longFormPattern);
  if (longMatch) {
    const day = Number(longMatch[2]);
    const year = Number(longMatch[3]);
    const monthName = longMatch[1].slice(0, 3).toUpperCase();
    const monthIndex = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
      .indexOf(monthName);
    if (monthIndex >= 0) {
      return formatDateKey(year, monthIndex + 1, day);
    }
  }

  const shortFormPattern = new RegExp(
    '\\b(?:MON|TUE|WED(?:NES)?|THUR(?:S)?|FRI|SAT(?:UR)?|SUN),?\\s+'
    + '(\\d{1,2})\\/(\\d{1,2})\\/(\\d{2,4})\\b',
    'i'
  );

  const shortMatch = ocrText.match(shortFormPattern);
  if (shortMatch) {
    const month = Number(shortMatch[1]);
    const day = Number(shortMatch[2]);
    const rawYear = Number(shortMatch[3]);
    const year = rawYear < 100 ? (rawYear < 70 ? 2000 + rawYear : 1900 + rawYear) : rawYear;
    return formatDateKey(year, month, day);
  }

  return null;
}

function formatDateKey(year, month, day) {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day > daysInMonth) {
    return null;
  }
  return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

// Shared helper: turn a numeric timestamp (seconds) into HH:MM:SS so the probe
// log and the aggregator stay aligned. Lives next to formatDateKey because it
// is the time-axis sibling of the date-key helper.
function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00:00:00';
  }
  const seconds = Math.round(totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(remainder)}`;
}

// Pure helper: detect the "WHAT'S THE MARKET TREND?" intro card so it can be
// tagged on the capture without changing detectScreenLayout's classification
// rules. The intro card always contains the title + GROTECTION gauge legend
// and never contains the BULL CASE / HEADWINDS / BOTTOM LINE: blocks that
// appear on real Daily Market Insight / Tale of the Tape slides. We accept
// the OCR-dropped apostrophe ("WHATS THE MARKET TREND") as well.
//
// Also detects the Qullamaggie intro card: "PLEASE read this first -> qullamaggie.com"
// (OCR may misread as "gullamaggie.com" due to the stylized 'u'/'a' in the logo).
function detectIntroCard(ocrText) {
  if (!ocrText) {
    return false;
  }

  const upper = String(ocrText).toUpperCase();

  // Qullamaggie-style intro: "PLEASE READ THIS FIRST -> QULLAMAGGIE.COM"
  // (OCR variants: gullamaggie, qullamagle, qullamage)
  const qmgIntro = upper.includes('PLEASE READ THIS FIRST') || upper.includes('PLEASE READ THIS FIRS');
  if (qmgIntro && (upper.includes('QULLAMAGGIE') || upper.includes('GULLAMAGGIE') || upper.includes('GULLAMAGLE'))) {
    return true;
  }

  const hasTitle = upper.includes("WHAT'S THE MARKET TREND") || upper.includes('WHATS THE MARKET TREND');
  if (!hasTitle) {
    return false;
  }

  const realSlideNegatives = ['BULL CASE', 'BOTTOM LINE:', 'HEADWINDS', 'PORTFOLIO/RVAB:'];
  for (const negative of realSlideNegatives) {
    if (upper.includes(negative)) {
      return false;
    }
  }

  const introMarkers = ['THE GROTECTION GAUGE', 'CHARTS: OF INTEREST'];
  for (const marker of introMarkers) {
    if (upper.includes(marker)) {
      return true;
    }
  }

  return false;
}

// Tokens whose presence in OCR text is a strong positive signal that a frame
// is a "text-heavy screen" (Daily Market Insight, Tale of the Tape, etc.)
// rather than a stock-chart frame. Intentionally restricted to content-
// specific phrases: sidebar-shared terms like GROTECTION, MAG7, RAI100,
// 21/21, and HOLDINGS also appear on individual stock chart pages (the
// Revere website sidebar), so counting them as positive signals would let
// stock-chart pages through the keyword guard.
const TEXT_DENSITY_KEYWORDS = Object.freeze([
  'DAILY MARKET INSIGHT',
  'TALE OF THE TAPE',
  'MARKET STATE',
  'WHAT HAPPENED TODAY',
  'BOTTOM LINE'
]);

function splitIssueCodes(issueCodes) {
  return String(issueCodes || '')
    .split('|')
    .map((value) => value.trim())
    .filter(Boolean);
}

function scoreSnapshotCandidate(parsedRow) {
  const issues = splitIssueCodes(parsedRow.issue_codes);
  let score = 0;

  score += Array.isArray(parsedRow.gro_holdings) ? parsedRow.gro_holdings.length * 2 : 0;
  score += Array.isArray(parsedRow.turbo_holdings) ? parsedRow.turbo_holdings.length * 2 : 0;

  if (parsedRow.gro_metrics_raw) {
    score += 4;
  }

  if (parsedRow.turbo_metrics_raw) {
    score += 4;
  }

  if (parsedRow.bottom_line) {
    score += 4;
  }

  if (parsedRow.layout_type === 'legacy_focus' || parsedRow.layout_type === 'gro_turbo' || parsedRow.layout_type === 'gro_only') {
    score += 2;
  }

  if (parsedRow.parse_status === 'ok') {
    score += 4;
  }

  score += Number(parsedRow.ocr_confidence || 0) / 20;
  score -= issues.length * 2;

  return Number(score.toFixed(2));
}

// Canonical whiteboard scorer. Returns { total, components } so callers can
// see exactly which bucket pushed a frame over (or below) the threshold.
// Existing callers that only need the total should use scoreWhiteboardCandidate.
function scoreWhiteboardCandidateBreakdown(observationRows, ocrConfidence, ocrResult = null, options = {}) {
  const rows = Array.isArray(observationRows) ? observationRows : [];
  const groRow = rows.find((row) => row.portfolio === 'GRO') || null;
  const turboRow = rows.find((row) => row.portfolio === 'TURBO') || null;
  const prefilterProfile = String(options.prefilterProfile || PREFILTER_PROFILE_DEFAULT);
  const components = {
    chart_likeness: 0,
    keyword_guard: 0,
    ocr_confidence_bonus: 0,
    pair_bonus: 0,
    per_row_issues: 0,
    per_row_metrics: 0,
    text_density: 0
  };

  for (const row of rows) {
    let perRow = 0;
    if (row.metrics_raw) {
      perRow += 6;
    }

    if (row.metric_scalar) {
      perRow += 1;
    }

    if (row.metric_1) {
      perRow += 2;
    }

    if (row.metric_2) {
      perRow += 2;
    }

    if (row.action_text) {
      perRow += 1;
    }

    if (row.bottom_line) {
      perRow += 2;
    }

    components.per_row_metrics += perRow;
    components.per_row_issues -= splitIssueCodes(row.issue_codes).length * 2;
  }

  if (groRow && groRow.metrics_raw && turboRow && turboRow.metrics_raw) {
    components.pair_bonus = 4;
  }

  // Reward text-heavy OCR output even when the parser couldn't extract a
  // structured portfolio summary. Dominant signal for DAILY MARKET INSIGHT /
  // TALE OF THE TAPE style slides that don't have GRO HOLDINGS / TURBO RVAB.
  components.text_density = scoreTextDensity(ocrResult);

  // Defense-in-depth: chart-likeness penalty at the OCR-scoring stage too.
  if (ocrResult && ocrResult.stats) {
    components.chart_likeness = scoreChartLikeness(ocrResult.stats);
  }

  // Strong negative: text but ZERO whiteboard keywords = browser chrome +
  // chart labels. Without this guard, browser chrome alone produces enough
  // line/char density to mis-classify chart pages as tale_of_the_tape.
  // Chart-stream profile deliberately disables this guard: chart streams have
  // no DMI/ToTT keyword content (their value is in the position-list overlay
  // + pHash region-crop). Rely on chart-likeness + parseChartStream for the
  // signal instead.
  if (ocrResult && ocrResult.text && prefilterProfile === 'whiteboard') {
    const keywordHits = countKeywordHits(ocrResult.text);
    if (keywordHits === 0) {
      components.keyword_guard = -18;
    }
  }

  components.ocr_confidence_bonus = Number(ocrConfidence || 0) / 20;

  const total = Object.values(components).reduce((sum, value) => sum + value, 0);
  return { components, total: Number(total.toFixed(2)) };
}

// Backwards-compatible thin wrapper: returns just the numeric total so the
// existing call sites and tests (e.g. assert.ok(scoreWhiteboardCandidate(...) >= 20))
// keep working without modification. Accepts the same options bag as the
// breakdown form so chart-stream callers can pass { prefilterProfile }.
function scoreWhiteboardCandidate(observationRows, ocrConfidence, ocrResult = null, options = {}) {
  return scoreWhiteboardCandidateBreakdown(observationRows, ocrConfidence, ocrResult, options).total;
}

function countKeywordHits(text) {
  const upper = String(text || '').toUpperCase();
  let keywordHits = 0;
  for (const token of TEXT_DENSITY_KEYWORDS) {
    if (upper.includes(token)) {
      keywordHits += 1;
    }
  }
  return keywordHits;
}

// Pure helper: given an OCR result { text, lines }, score how "text-heavy"
// the frame is. Daily Market Insight pages yield ~20 OCR lines / 400 chars
// and 3+ keyword hits; stock-chart pages yield ~4 lines / 100 chars and 0
// hits. The delta between the two is the discriminator the previous scoring
// formula was missing.
function scoreTextDensity(ocrResult) {
  if (!ocrResult) {
    return 0;
  }

  const text = String(ocrResult.text || '');
  const lines = Array.isArray(ocrResult.lines) ? ocrResult.lines.length : 0;
  const compactText = text.replace(/\s+/g, '');
  const charCount = compactText.length;
  const keywordHits = countKeywordHits(text);

  const lineScore = lines * 1.5;
  const charScore = charCount / 50;
  const keywordScore = keywordHits * 4;
  const base = lineScore + charScore + keywordScore;

  // Without any TEXT_DENSITY_KEYWORDS hit, the line/char signal is just
  // browser chrome + chart-label noise. A stock-chart screenshot wrapped in
  // Google Chrome yields ~30 OCR lines / ~2300 chars → score 90, which
  // would otherwise swamp the keyword and chart penalties downstream.
  // Cap at 8 so non-whiteboard OCR cannot dominate.
  if (keywordHits === 0) {
    return Number(Math.min(base, 8).toFixed(2));
  }
  return Number(base.toFixed(2));
}

// Pure helper: given prefilter stats, return a positive bonus for text-like
// frames and a negative penalty for chart-like frames. Charts have roughly
// equal horizontal and vertical edge ratios (candles + oscillator + grid
// lines); text on a white background has mostly horizontal edges (text rows)
// and far fewer vertical edges.
function scoreChartLikeness(stats) {
  if (!stats) {
    return 0;
  }

  const horizontal = Number(stats.horizontalEdgeRatio || 0);
  const vertical = Number(stats.verticalEdgeRatio || 0);
  const totalEdgeDensity = horizontal + vertical;

  // Without enough edge activity to discriminate, return 0 (uniform scenes
  // are neither text nor chart).
  if (totalEdgeDensity < 0.05) {
    return 0;
  }

  const ratio = vertical / (horizontal + 0.01);

  if (ratio > 1.2) {
    // Chart-like: penalize, capped at -6.
    return -Math.min((ratio - 1.2) * 8, 6);
  }
  if (ratio < 0.7) {
    // Text-like: small positive bonus, capped at +2.
    return Math.min((0.7 - ratio) * 4, 2);
  }
  return 0;
}

function summarizeLumaBuffer(buffer, width, height, region) {
  let total = 0;
  let totalSquares = 0;
  let brightPixels = 0;
  let darkPixels = 0;
  let horizontalEdgeHits = 0;
  let verticalEdgeHits = 0;
  let horizontalComparisons = 0;
  let verticalComparisons = 0;
  // Qullamaggie position list sits in the bottom-right of the frame
  // (roughly x=1700-1920, y=600-1080 at 1080p, which is the right ~10%
  // and bottom ~45% of the frame). Count row density AND mid-tone density
  // (chart candle highlights) ONLY in that region to avoid the high-contrast
  // photo overlay in Google Drive etc.
  //
  // The `position_table` profile widens this rectangle upward, because the
  // 2023-era sidebar puts the table higher up the frame (measured x
  // 1606-1648, y 444-708 of 1920x1080 — docs/qmg-positions-layout-findings.md,
  // § 'Measured geometry per corpus frame').
  const tickerLeft = region && Number.isFinite(region.left) ? region.left : 0.85;
  const tickerTop = region && Number.isFinite(region.top) ? region.top : 0.55;
  const tickerColLeft = Math.floor(width * tickerLeft);
  const tickerColRight = width;
  const tickerRowTop = Math.floor(height * tickerTop);
  const tickerRowBottom = height;
  // Mid-tone density: count pixels in 51-150 brightness range within the
  // ticker region. The position list has ticker text (mid-tone) on dark
  // background; a clean Google Drive frame has almost no mid-tone pixels.
  let midToneTicker = 0;
  let totalTickerPixels = 0;
  // The ticker REGION's own area, and the mid-tone pixels inside it, counted
  // independently of the bright-pixel branch below.
  //
  // The comment above and the name `midToneRatioTicker` both describe "the
  // fraction of the ticker rectangle that is mid-tone" — but the counters in
  // the branch below cannot supply that: they are nested inside
  // `if (value >= 130)`, so `totalTickerPixels` counts only the region's
  // BRIGHT pixels and `midToneTicker` counts only those that are merely
  // bright (130-150). The ratio is therefore "of the bright pixels here, how
  // many are just-bright" — a different quantity, and one whose denominator is
  // 7 or 17 pixels at the prefilter's 160x90 scale.
  //
  // These two counters compute the quantity the name describes, WITHOUT
  // changing any existing number. `midToneRatioTickerRegion` is a DIAGNOSTIC:
  // nothing scores it yet, because doing so changes the scale of every tuned
  // constant in scoreFramePrefilter. tools/measurePrefilterRegion.js measures
  // what the corrected signal's ranking would be.
  let tickerRegionPixels = 0;
  let tickerMidTonePixels = 0;
  const rowTopsByCol = new Array(width).fill(0);
  let rowTransitions = 0;
  // Track leftmost & rightmost bright column for ticker-column detection.
  let leftmostBright = width;
  let rightmostBright = 0;

  for (let index = 0; index < buffer.length; index += 1) {
    const value = buffer[index];
    const rowIndex = Math.floor(index / width);
    const columnIndex = index - rowIndex * width;
    total += value;
    totalSquares += value * value;

    if (value >= 220) {
      brightPixels += 1;
    }

    if (value <= 96) {
      darkPixels += 1;
    }
    if (value >= 130) {
      // Track bright pixel column range (helps locate position list area)
      if (columnIndex < leftmostBright) leftmostBright = columnIndex;
      if (columnIndex > rightmostBright) rightmostBright = columnIndex;
      // Detect dark-to-bright transitions ONLY in the ticker column region.
      // This avoids the high-contrast photo overlay (Google Drive etc.)
      // from dominating the row-density score.
      if (rowIndex >= tickerRowTop && rowIndex < tickerRowBottom &&
          columnIndex >= tickerColLeft && columnIndex < tickerColRight) {
        totalTickerPixels += 1;
        if (value >= 51 && value <= 150) {
          midToneTicker += 1;
        }
        if (rowIndex > 0) {
          const above = buffer[(rowIndex - 1) * width + columnIndex];
          // Count BOTH dark→bright (top edges of white text) AND
          // bright→dark (bottom edges). A text row has a top transition
          // (dark→bright) and a bottom transition (bright→dark). Previously
          // only top edges were counted, giving rowDensity=3 for any dark
          // background with some bright pixels. Now we count both to
          // properly distinguish 3 rows of noise from 12 rows of text.
          if (above <= 110 && value >= 130) {
            rowTopsByCol[columnIndex] += 1;
          }
          if (above >= 130 && value <= 110) {
            rowTopsByCol[columnIndex] += 1;
          }
        }
      }
    }

    // The region's own area and its mid-tone content — every pixel, not just
    // the bright ones. See the comment on the counter declarations.
    if (rowIndex >= tickerRowTop && rowIndex < tickerRowBottom &&
        columnIndex >= tickerColLeft && columnIndex < tickerColRight) {
      tickerRegionPixels += 1;
      if (value >= 51 && value <= 150) {
        tickerMidTonePixels += 1;
      }
    }
  }

  for (let rowIndex = 0; rowIndex < height - 1; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < width - 1; columnIndex += 1) {
      const index = (rowIndex * width) + columnIndex;
      const current = buffer[index];
      const right = buffer[index + 1];
      const below = buffer[index + width];

      if (Math.abs(current - right) >= 24) {
        horizontalEdgeHits += 1;
      }

      if (Math.abs(current - below) >= 24) {
        verticalEdgeHits += 1;
      }

      horizontalComparisons += 1;
      verticalComparisons += 1;
    }
  }

  // Sum row tops across columns. Qullamaggie position list has ~10-15 rows
  // of white text on dark background, so totalRowTops should be high.
  let totalRowTops = 0;
  // multiColStripeCount: how many columns have ≥2 row-top transitions.
  // Position list has 3 spread columns (ticker + price + change) × 2-4
  // transitions each → 3 columns above threshold. Intro frames have 1 column
  // with many transitions but others at 0 → fewer columns above threshold.
  // This distinguishes "many columns with few transitions" (position list)
  // from "one column with many transitions" (intro/chart area).
  const STRIPE_THRESHOLD = 2;
  let multiColStripeCount = 0;
  for (const n of rowTopsByCol) {
    totalRowTops += n;
    if (n >= STRIPE_THRESHOLD) multiColStripeCount += 1;
  }

  const pixelCount = Math.max(buffer.length, 1);
  const meanLuma = total / pixelCount;
  const variance = Math.max((totalSquares / pixelCount) - (meanLuma * meanLuma), 0);

  const totalEdgeHits = horizontalEdgeHits + verticalEdgeHits;
  const totalComparisons = horizontalComparisons + verticalComparisons;

  return {
    brightRatio: brightPixels / pixelCount,
    darkRatio: darkPixels / pixelCount,
    edgeRatio: totalComparisons > 0 ? totalEdgeHits / totalComparisons : 0,
    horizontalComparisons,
    horizontalEdgeHits,
    horizontalEdgeRatio: horizontalComparisons > 0 ? horizontalEdgeHits / horizontalComparisons : 0,
    meanLuma,
    rowDensity: totalRowTops,
    multiColStripeCount: multiColStripeCount,
    brightColumnLeft: leftmostBright,
    brightColumnRight: rightmostBright,
    midToneRatioTicker: totalTickerPixels > 0 ? midToneTicker / totalTickerPixels : 0,
    // The quantity `midToneRatioTicker` is NAMED for: the fraction of the
    // ticker RECTANGLE that is mid-tone. It is a diagnostic until a wide
    // measurement says it should be scored — scoring it changes the scale of
    // every tuned constant in scoreFramePrefilter.
    midToneRatioTickerRegion: tickerRegionPixels > 0 ? tickerMidTonePixels / tickerRegionPixels : 0,
    tickerRegionPixels,
    stdDev: Math.sqrt(variance),
    verticalComparisons,
    verticalEdgeHits,
    verticalEdgeRatio: verticalComparisons > 0 ? verticalEdgeHits / verticalComparisons : 0
  };
}

async function analyzeFrameBeforeOcr(framePath, region, options = {}) {
  // The prefilter's working resolution. 160x90 is the pipeline's default and
  // every tuned constant in scoreFramePrefilter was fitted at that scale.
  //
  // It is also the scale at which the sidebar era's signals stop meaning
  // anything: the 2023-era ticker rectangle is 29x29 prefilter pixels, so
  // `midToneRatioTicker`'s denominator is 7 or 17, and the row/stripe signals
  // are inverted (measured 2026-11-02, docs/ocr/chart-stream-prefilter-and-crop.md § 'The prefilter's
  // rectangle'). The override exists so that ALTERNATIVE resolutions can be
  // MEASURED without changing what the pipeline does; the pipeline still
  // calls this with no options.
  const width = Number(options.width) > 0 ? Math.trunc(options.width) : PREFILTER_WIDTH;
  const height = Number(options.height) > 0 ? Math.trunc(options.height) : PREFILTER_HEIGHT;
  const { data, info } = await sharp(framePath)
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize({
      background: '#ffffff',
      fit: 'contain',
      height,
      width
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  return summarizeLumaBuffer(data, info.width, info.height, region);
}

/**
 * The prefilter's score, broken into its additive components.
 *
 * WHY A BREAKDOWN
 *
 * The prefilter's score is a sum of independently-tuned terms, and two of them
 * are SCALE-BOUND rather than scale-invariant: `rowDensityTarget` (150) and
 * `multiColStripeCountTarget` (3) are raw counts, so they mean different
 * things at every working resolution. A ranking can therefore be right or
 * wrong for reasons that only a per-term view exposes — a term that saturates
 * on one frame and not another moves the ranking by more than every other
 * term combined.
 *
 * `tools/sweepPrefilterResolution.js` measures the ranking at several
 * resolutions and has to say WHICH term does the damage, which a single
 * number cannot.
 *
 * The total is bit-identical to `scoreFramePrefilter`: the components are
 * summed in the same order the original function added them, so the floating
 * point result is the same value, not merely a close one.
 *
 * @returns {{components: object, total: number}}
 */
function scoreFramePrefilterBreakdown(stats, outputKind, profile = 'whiteboard', temporalDecay = Infinity, timestamp = undefined) {
  const table = PREFILTER_PROFILES[profile] || PREFILTER_PROFILES.whiteboard;
  const components = {
    bright: 0,
    dark: 0,
    edge: 0,
    stdDev: 0,
    rowDensity: 0,
    stripes: 0,
    midTone: 0,
    meanLumaFloor: 0,
    brightRatioFloor: 0,
    darkRatioFloor: 0,
    darkRatioCeil: 0,
    snapshotEdge: 0,
    chartLikeness: 0,
    temporal: 0
  };

  components.bright = Math.max(0, table.brightWeight - (Math.abs(stats.brightRatio - table.brightTarget) * table.brightSlope));
  components.dark = Math.max(0, table.darkWeight - (Math.abs(stats.darkRatio - table.darkTarget) * table.darkSlope));
  components.edge = Math.max(0, table.edgeWeight - (Math.abs(stats.edgeRatio - table.edgeTarget) * table.edgeSlope));
  components.stdDev = Math.max(0, table.stdDevWeight - (Math.abs(stats.stdDev - table.stdDevTarget) / table.stdDevSlope));

  // Row density: for chart_stream, the position list has many horizontal
  // text bands. Higher row density → better candidate. Linear-reward
  // formula: rowD / target capped at 1.0. (Previous formula subtracted
  // |rowD-target|/slope, which made the contribution 0 for any realistic
  // rowD given the unreachable target=150 / slope=0.05 in chart_stream.)
  if (table.rowDensityWeight > 0) {
    const rowD = Number(stats.rowDensity || 0);
    const target = Number(table.rowDensityTarget || 1);
    const fraction = target > 0 ? Math.min(1.0, rowD / target) : 0;
    components.rowDensity = table.rowDensityWeight * fraction;
  }

  // Multi-column stripe count: how many columns have ≥2 row-top transitions.
  // Position list has 3 spread columns (ticker + price + change) → 3 stripes.
  // Intro frames concentrate transitions in 1 column → 1 stripe. Weight 20
  // to help distinguish position-list frames from intro frames.
  if (table.multiColStripeCountWeight > 0) {
    const stripes = Number(stats.multiColStripeCount || 0);
    const target = Number(table.multiColStripeCountTarget || 3);
    const fraction = target > 0 ? Math.min(1.0, stripes / target) : 0;
    components.stripes = table.multiColStripeCountWeight * fraction;
  }

  // Mid-tone ratio in the ticker region: the position list has ticker text
  // (mid-tone gray) on dark background. A clean Google Drive frame has
  // almost no mid-tone pixels — the photo overlay is bright on a different
  // color background, not the same mid-tone range. We REWARD high mid-tone
  // ratio in the ticker rectangle.
  if (table.midToneWeight > 0) {
    const mtr = Number(stats.midToneRatioTicker || 0);
    // Linear reward: 0 mid-tone = 0 contribution, 1.0 mid-tone = full
    // weight. The position list reliably scores 0.5-0.85; Google Drive
    // and other distractions score < 0.05.
    components.midTone = table.midToneWeight * Math.min(1.0, mtr);
  }

  if (stats.meanLuma < table.meanLumaFloor) {
    components.meanLumaFloor = -table.meanLumaPenalty;
  }

  if (stats.brightRatio < table.brightRatioFloor) {
    components.brightRatioFloor = -table.brightRatioPenalty;
  }

  if (stats.darkRatio < table.darkRatioFloor) {
    components.darkRatioFloor = -table.darkRatioFloorPenalty;
  }

  if (stats.darkRatio > table.darkRatioCeil) {
    components.darkRatioCeil = -table.darkRatioCeilPenalty;
  }

  if (outputKind === 'snapshot') {
    components.snapshotEdge = Math.min(stats.edgeRatio * table.snapshotEdgeBoost, table.snapshotEdgeBoostCap);
  }

  // Defense-in-depth chart rejection: subtract a small chart-likeness
  // penalty so obvious candlestick frames fall below prefilterThreshold and
  // never reach OCR. Text-like frames receive a small boost. The penalty
  // is intentionally gentle (multiplier 1, not 5) because dense text
  // (Daily Market Insight pages) and tabular layouts (Tale of the Tape)
  // produce vertical-edge patterns that look chart-like but are NOT charts —
  // the keyword and chart penalties in scoreWhiteboardCandidate handle the
  // rest at the OCR stage.
  // Chart-stream profile inverts this: chart-likeness is a POSITIVE signal
  // because the content we want to OCR IS a candlestick frame. Boost instead
  // of penalize, but keep it bounded so wildly off-profile frames still drop.
  if (table.chartLikenessBoost > 0) {
    // scoreChartLikeness is negative for chart-like geometry. For chart_stream
    // (boost > 0) invert so chart-like frames contribute positively.
    components.chartLikeness = -scoreChartLikeness(stats) * (table.chartLikenessBoost / 6);
  } else {
    components.chartLikeness = scoreChartLikeness(stats);
  }

  // Temporal boost: frames near the start of the stream get a bonus that
  // decays to zero after `temporalDecay` seconds. QMG position lists are
  // most likely to change in the first 20–30 minutes of a stream.
  //
  // Chart-stream only: the heuristic is about QMG position lists, and
  // Revere whiteboard scans pick their capture by a completely different
  // signal. Applying it to whiteboard would silently re-rank every Revere
  // capture toward the first 30 minutes of the stream.
  if (isFinite(temporalDecay) && temporalDecay > 0
    && (profile === 'chart_stream' || profile === 'position_table')) {
    const tsCandidate = timestamp !== undefined ? timestamp : (stats && stats.timestamp);
    const ts = Number(tsCandidate);
    if (Number.isFinite(ts)) {
      const temporalBoost = Math.max(0, 1 - ts / temporalDecay) * 6;
      components.temporal = temporalBoost;
    }
  }

  const total = Object.values(components).reduce((sum, value) => sum + value, 0);
  return { components, total: Number(total.toFixed(2)) };
}

/**
 * Rank a series of values, "1224" style.
 *
 * Equal values share the AVERAGE of the ranks they span, and the ranks are
 * 1-based.
 *
 * @param {number[]} values
 * @returns {number[]} the rank of each value, in the input order
 */
function rankValues(values) {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => (a.value - b.value) || (a.index - b.index));
  const ranks = new Array(values.length).fill(0);
  let cursor = 0;
  while (cursor < indexed.length) {
    let end = cursor;
    while (end + 1 < indexed.length && indexed[end + 1].value === indexed[cursor].value) {
      end += 1;
    }
    const rank = ((cursor + end) / 2) + 1;
    for (let index = cursor; index <= end; index += 1) {
      ranks[indexed[index].index] = rank;
    }
    cursor = end + 1;
  }
  return ranks;
}

/**
 * Spearman's rho between two series.
 *
 * BOTH series are ranked first, which is the whole point of the statistic:
 * the formula `1 - 6·Σd²/(n(n²-1))` is a statement about RANKS, so feeding
 * it a raw measurement (a holding count, say) instead of that measurement's
 * rank is not an approximation — it is a different statistic, and it can
 * leave the [-1, 1] range entirely.
 *
 * Used here to ask whether the prefilter's ranking agrees with the number of
 * holdings each frame actually read. A NEGATIVE rho is GOOD: a low rank (a
 * frame the prefilter likes) should carry a high holding count.
 *
 * @param {Array<[number, number]>} pairs  [first, second] pairs
 * @returns {number|null} the correlation, or null for fewer than two pairs
 */
function spearman(pairs) {
  const n = pairs.length;
  if (n < 2) return null;
  const rankA = rankValues(pairs.map((pair) => pair[0]));
  const rankB = rankValues(pairs.map((pair) => pair[1]));
  let sumD2 = 0;
  for (let index = 0; index < n; index += 1) {
    sumD2 += (rankA[index] - rankB[index]) ** 2;
  }
  return 1 - (6 * sumD2) / (n * (n * n - 1));
}

function scoreFramePrefilter(stats, outputKind, profile = 'whiteboard', temporalDecay = Infinity, timestamp = undefined) {
  return scoreFramePrefilterBreakdown(stats, outputKind, profile, temporalDecay, timestamp).total;
}

// Prefilter score profiles. Each profile is a flat table of weights
// (positive contribution when the stat lands near its target), slopes
// (how fast the contribution falls off with distance), and floor/ceiling
// penalties. The whiteboard profile matches the original constants — every
// row mirrors the literal numbers that used to be hard-coded inside
// scoreFramePrefilter. The chart_stream profile inverts the bright/dark
// distribution (chart frames are dark on average), drops the meanLuma floor
// so a candlestick chart with mean luma ~70 still scores, and turns
// chart-likeness into a positive boost so the prefilter stops rejecting the
// very frames we want to OCR. prefilterThresholdDefault is the floor below
// which selectFramesForOcr considers the OCR budget "weak signal" — callers
// that drive scanVideoWithOcr use it to set minScore dynamically.
const PREFILTER_PROFILES = Object.freeze({
  whiteboard: Object.freeze({
    brightWeight: 12,
    brightTarget: 0.72,
    brightSlope: 24,
    darkWeight: 8,
    darkTarget: 0.08,
    darkSlope: 90,
    edgeWeight: 8,
    edgeTarget: 0.09,
    edgeSlope: 110,
    stdDevWeight: 6,
    stdDevTarget: 60,
    stdDevSlope: 10,
    meanLumaFloor: 140,
    meanLumaPenalty: 8,
    brightRatioFloor: 0.30,
    brightRatioPenalty: 12,
    darkRatioFloor: 0.01,
    darkRatioFloorPenalty: 4,
    darkRatioCeil: 0.35,
    darkRatioCeilPenalty: 8,
    snapshotEdgeBoost: 25,
    snapshotEdgeBoostCap: 2,
    chartLikenessBoost: -6,
    prefilterThresholdDefault: 14
  }),
  chart_stream: Object.freeze({
    // Chart frames: ~4% bright (axis labels, tickers in overlay), ~55% dark
    // (chart body + dark UI chrome), ~0.10 edge ratio, stdDev ~55.
    // The chart_stream prefilter prioritizes frames where the POSITION LIST
    // is visible (mid-tone density in the bottom-right rectangle). The
    // darkRatio/brightRatio/edgeRatio terms are de-weighted because they
    // match equally well on Google Drive overlays, browser tabs, and other
    // high-contrast distractions that obscure the position list.
    brightWeight: 4,
    brightTarget: 0.04,
    brightSlope: 30,
    darkWeight: 3,
    darkTarget: 0.55,
    darkSlope: 20,
    edgeWeight: 3,
    edgeTarget: 0.10,
    edgeSlope: 100,
    stdDevWeight: 3,
    stdDevTarget: 55,
    stdDevSlope: 12,
    // Row density: Qullamaggie position list has 10-15 rows of white text on
    // dark background. The total row-density score counts dark-to-bright
    // transitions across all columns. Linear reward: rowD / target. (The
    // previous |rowD-target|/slope formula was dead because target=150 was
    // unreachable; new linear formula treats it as a saturation point.)
    rowDensityWeight: 10,
    rowDensityTarget: 150,
    rowDensitySlope: 0.05,
    // Multi-column stripe count: how many columns have ≥2 row-top transitions.
    // Position list has 3 spread columns (ticker + price + change) → ~3 stripes.
    // Intro frames concentrate in 1 column → ~1 stripe. Replaces the old
    // maxColRowDensity metric which was measuring the wrong thing.
    multiColStripeCountWeight: 20,
    multiColStripeCountTarget: 3,
    // Mid-tone ratio in ticker region: ratio of pixels in brightness range
    // 51-150 (gray text) within the right-bottom ticker rectangle. A clean
    // Google Drive frame has < 1% mid-tone; a real position list frame
    // has 5-10% mid-tone from the ticker text rendering. This is the
    // strongest signal that the position list is visible.
    midToneWeight: 30,
    midToneTarget: 0.5,
    midToneSlope: 0.2,
    // Loosen the meanLuma gate: chart frames have mean luma 50–90 (dark UI
    // chrome dominates). Early-2022 QMG chart-stream videos can be very dark
    // (meanLuma ~13-17), so the floor is dropped to 30 (was 60, was 140).
    meanLumaFloor: 30,
    meanLumaPenalty: 6,
    // Don't reject for low brightRatio (we WANT dark frames) or for moderate
    // darkRatio (chart bodies are mostly dark).
    brightRatioFloor: 0.005,
    brightRatioPenalty: 6,
    darkRatioFloor: 0.20,
    darkRatioFloorPenalty: 4,
    darkRatioCeil: 0.92,
    darkRatioCeilPenalty: 6,
    snapshotEdgeBoost: 25,
    snapshotEdgeBoostCap: 2,
    // Positive boost: chart-likeness is GOOD. Score 0–6 instead of -6 to 0.
    chartLikenessBoost: 8,
    prefilterThresholdDefault: 8
  }),
  // The positions TABLE reader (src/video/positionTableScan.js). Same
  // content as chart_stream — a TradingView candlestick frame with the
  // position list in the right-hand panel — but read by a different
  // pipeline, so it gets its own profile.
  //
  // The one real difference is the ticker rectangle. chart_stream watches
  // the bottom-right corner, which is where the 2022-era floating panel
  // sits. The 2023-era SIDEBAR puts the table much higher up (measured
  // x 1606-1648, y 444-708 of 1920x1080 —
  // docs/qmg-positions-layout-findings.md, § 'Measured geometry per corpus
  // frame'), so the rectangle is
  // widened upward and leftward to cover both layouts.
  //
  // The weights are inherited from chart_stream rather than tuned from
  // scratch: the table reader validates its own input (it looks for a
  // title bar and refuses to claim a table it cannot identify), so the
  // prefilter only has to get the frames into the right neighbourhood.
  position_table: Object.freeze({
    brightWeight: 4,
    brightTarget: 0.04,
    brightSlope: 30,
    darkWeight: 3,
    darkTarget: 0.55,
    darkSlope: 20,
    edgeWeight: 3,
    edgeTarget: 0.10,
    edgeSlope: 100,
    stdDevWeight: 3,
    stdDevTarget: 55,
    stdDevSlope: 12,
    rowDensityWeight: 10,
    rowDensityTarget: 150,
    rowDensitySlope: 0.05,
    multiColStripeCountWeight: 20,
    multiColStripeCountTarget: 3,
    midToneWeight: 30,
    midToneTarget: 0.5,
    midToneSlope: 0.2,
    meanLumaFloor: 30,
    meanLumaPenalty: 6,
    brightRatioFloor: 0.005,
    brightRatioPenalty: 6,
    darkRatioFloor: 0.20,
    darkRatioFloorPenalty: 4,
    darkRatioCeil: 0.92,
    darkRatioCeilPenalty: 6,
    snapshotEdgeBoost: 25,
    snapshotEdgeBoostCap: 2,
    chartLikenessBoost: 8,
    // The rectangle the mid-tone and row-density signals are measured in.
    tickerRegion: Object.freeze({ left: 0.78, top: 0.28 }),
    prefilterThresholdDefault: 8
  }),
  // Tale of the Tape (ToTT) format: the Positions table sits in the
  // center-right of the frame (x≈50-87%, y≈58-97%), NOT the bottom-right
  // corner. The same chart-stream parser (position-list column + price alignment)
  // works once we OCR the right region. Prefilter stats also target this
  // center-right region instead of bottom-right.
  tale_of_the_tape: Object.freeze({
    // Stats region: center-right for ToTT position list
    // (x=50-87%, y=58-97% of frame — see tot_crop in ocrScanArgs.js)
    brightWeight: 3,
    brightTarget: 0.05,
    brightSlope: 30,
    darkWeight: 3,
    darkTarget: 0.52,
    darkSlope: 20,
    edgeWeight: 3,
    edgeTarget: 0.10,
    edgeSlope: 100,
    stdDevWeight: 3,
    stdDevTarget: 50,
    stdDevSlope: 12,
    // ToTT position list has similar row density to chart_stream
    rowDensityWeight: 8,
    rowDensityTarget: 100,
    rowDensitySlope: 0.05,
    multiColStripeCountWeight: 15,
    multiColStripeCountTarget: 3,
    midToneWeight: 25,
    midToneTarget: 0.45,
    midToneSlope: 0.2,
    // Looser meanLuma — ToTT slides can be brighter than chart_stream
    meanLumaFloor: 35,
    meanLumaPenalty: 6,
    brightRatioFloor: 0.005,
    brightRatioPenalty: 6,
    darkRatioFloor: 0.22,
    darkRatioFloorPenalty: 4,
    darkRatioCeil: 0.90,
    darkRatioCeilPenalty: 6,
    snapshotEdgeBoost: 20,
    snapshotEdgeBoostCap: 2,
    chartLikenessBoost: 6,
    prefilterThresholdDefault: 6
  })
});

function groupContiguousCandidates(candidates) {
  const windows = [];
  let currentWindow = [];
  const orderedCandidates = candidates
    .slice()
    .sort((left, right) => left.frameIndex - right.frameIndex);

  for (const candidate of orderedCandidates) {
    if (!currentWindow.length) {
      currentWindow = [candidate];
      continue;
    }

    const previous = currentWindow[currentWindow.length - 1];
    if ((candidate.frameIndex - previous.frameIndex) <= 1) {
      currentWindow.push(candidate);
      continue;
    }

    windows.push(currentWindow);
    currentWindow = [candidate];
  }

  if (currentWindow.length) {
    windows.push(currentWindow);
  }

  return windows;
}

function chooseBestWindow(windows) {
  if (!windows.length) {
    return [];
  }

  return windows
    .slice()
    .sort((left, right) => {
      if (right.length !== left.length) {
        return right.length - left.length;
      }

      const rightAverage = right.reduce((sum, row) => sum + row.score, 0) / right.length;
      const leftAverage = left.reduce((sum, row) => sum + row.score, 0) / left.length;
      if (rightAverage !== leftAverage) {
        return rightAverage - leftAverage;
      }

      return right[right.length - 1].timestamp - left[left.length - 1].timestamp;
    })[0];
}

function chooseBestCandidate(candidates) {
  if (!candidates.length) {
    return null;
  }

  return candidates
    .slice()
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }

      if (right.ocrConfidence !== left.ocrConfidence) {
        return right.ocrConfidence - left.ocrConfidence;
      }

      return right.timestamp - left.timestamp;
    })[0];
}

function selectFramesForOcr(prefilterRows, options = {}) {
  const {
    maxFrames = 60,
    minFrames = 12,
    minScore = 14,
    neighborRadius = 1,
    uniformSampleCount = 12
  } = options;

  if (!prefilterRows.length) {
    return [];
  }

  const validRows = prefilterRows.filter((row) =>
    Number.isFinite(Number(row.frameIndex))
    && Number.isFinite(Number(row.prefilterScore))
  );
  if (!validRows.length) {
    return [];
  }

  const rowsByIndex = new Map(validRows.map((row) => [row.frameIndex, row]));
  const sortedByScore = validRows
    .slice()
    .sort((left, right) => {
      if (right.prefilterScore !== left.prefilterScore) {
        return right.prefilterScore - left.prefilterScore;
      }

      return right.timestamp - left.timestamp;
    });
  // When the highest-scoring frame is below the configured minScore (common
  // for videos whose brightest scene is a low-contrast DAILY MARKET INSIGHT
  // slide), the dynamic threshold must drop with the best score rather than
  // staying clamped at minScore. Otherwise every frame falls below the cutoff
  // and dense-text trade-line slides get filtered out before OCR ever runs.
  // Floor the relaxed threshold at 60 % of minScore so we never go below a
  // sane minimum (e.g. completely black frames still get rejected).
  const bestScore = sortedByScore[0].prefilterScore;
  const relaxedFloor = minScore * 0.6;
  const dynamicThreshold = bestScore >= minScore
    ? Math.max(minScore, bestScore - 2)
    : Math.max(relaxedFloor, bestScore - 3);
  const thresholdRelaxed = bestScore < minScore;
  const thresholdSeeds = sortedByScore.filter((row) => row.prefilterScore >= dynamicThreshold);
  // Reserve a portion of the OCR budget for timeline-wide uniform sampling so
  // a long dense-text window that scores below the dynamic threshold still
  // gets OCR coverage. The remaining budget goes to the top-scoring seeds.
  // Without this carve-out, high-luma chart frames at the start of the video
  // can eat the entire OCR budget before the uniform-sampling backstop runs.
  // Densify the uniform sample when the threshold had to be relaxed (the luma
  // signal is weak overall — dense-text trade-line slides are short and need
  // tighter stride to be caught at all) OR when the video is short enough that
  // a 12-frame stride would be wider than ~20 s (a typical slide duration).
  let uniformReserve = 0;
  if (uniformSampleCount > 0) {
    const baseline = Math.max(uniformSampleCount, Math.floor(maxFrames * 0.25));
    // Compute how many uniform slots are needed to keep each stride under
    // ~10 s of video. Trade-line slides are typically visible for 30-90 s
    // so a stride wider than ~20 s risks missing them entirely.
    let strideBasedReserve = baseline;
    if (validRows.length > 0) {
      const sample = validRows[Math.min(1, validRows.length - 1)];
      const secondsPerStep = sample.frameIndex > 0
        ? sample.timestamp / sample.frameIndex
        : 4;
      const secondsPerStrideAtBaseline = (validRows.length / baseline) * secondsPerStep;
      if (secondsPerStrideAtBaseline > 10) {
        strideBasedReserve = Math.ceil(validRows.length / Math.max(1, Math.floor(10 / secondsPerStep)));
      }
    }
    if (thresholdRelaxed) {
      // When the luma signal is weak across the whole video (best prefilter
      // score < minScore), dense-text slides are likely missed by the seed
      // branch. Combine the doubled-baseline heuristic with the stride-based
      // heuristic and take the larger of the two.
      uniformReserve = Math.min(maxFrames, Math.max(baseline * 2, strideBasedReserve));
    } else {
      uniformReserve = Math.min(maxFrames, strideBasedReserve);
    }
  }
  const seedBudget = Math.max(0, maxFrames - uniformReserve);
  const seedTargetCount = Math.min(
    sortedByScore.length,
    Math.max(Math.min(thresholdSeeds.length, seedBudget), Math.max(0, minFrames - uniformReserve))
  );
  const selected = new Map();
  const seedRows = sortedByScore.slice(0, Math.min(seedTargetCount, seedBudget));

  for (const row of seedRows) {
    selected.set(row.frameIndex, row);
  }

  for (let distance = 1; distance <= neighborRadius && selected.size < seedBudget; distance += 1) {
    for (const row of seedRows) {
      for (const offset of [-distance, distance]) {
        if (selected.size >= seedBudget) {
          break;
        }

        const neighbor = rowsByIndex.get(row.frameIndex + offset);
        if (neighbor && !selected.has(neighbor.frameIndex)) {
          selected.set(neighbor.frameIndex, neighbor);
        }
      }
    }
  }

  // Defense in depth for short-duration whiteboard screens: also pick
  // uniformly-spaced frames across the whole timeline so a 4-second DMI
  // window that fell between the top-scoring clusters still gets sampled.
  // Without this, the top-scoring frames tend to cluster around the highest-
  // luma chart transitions, missing dense-text slides that score lower on
  // luma alone but high on text density once OCR runs.
  // The uniform sample is budgeted BEFORE the seed loop so it cannot be
  // starved by an early burst of high-scoring chart frames.
  if (uniformReserve > 0) {
    const totalRows = validRows.length;
    const stride = Math.max(1, Math.floor(totalRows / uniformReserve));
    for (let offset = 0; offset < totalRows && selected.size < maxFrames; offset += stride) {
      const row = validRows[offset];
      if (!selected.has(row.frameIndex)) {
        selected.set(row.frameIndex, row);
      }
    }
  }

  return [...selected.values()].sort((left, right) => left.frameIndex - right.frameIndex);
}

/**
 * Swap the best-scoring prefilter frame into a selected frame set.
 *
 * WHY THIS EXISTS
 *
 * `selectFramesForOcr` reserves its budget for a uniform time-stride, and
 * the stride-based reserve is sized to keep each stride under ~10 s of
 * video. For a long video that reserve alone fills the whole budget, so
 * the SEED branch never runs -- and the seed branch is the only part of
 * the selector that consults the prefilter score. The frames that get
 * OCR'd are therefore a blind stride, and `--prefilter-threshold` has no
 * effect at all.
 *
 * Measured on 20220218 (689 frames sampled at 0.25 fps, chart_stream
 * defaults): the 12 selected frames are a 228-second stride, and the
 * best-scoring frame in the video -- t=132 s, score 22.27 -- is not one
 * of them. Five of the twelve score below the profile's own absolute
 * threshold of 8, and the last four score below zero.
 *
 * WHAT IT DOES
 *
 * The frame the profile scored highest takes the slot of the LEAST legible
 * selected frame. The best frame is gated by the profile's threshold, with
 * the same 60 % relaxation `selectFramesForOcr` applies, so a video whose
 * frames all score low gets no swap.
 *
 * The eviction rule is "lowest score", NOT the table profile's "nearest
 * frame". The table profile's budget is 3 frames taken seconds apart, so
 * its nearest uniform frame is redundant with the best one; the
 * chart-stream frames are MINUTES apart, so no selected frame is redundant
 * with another, and the one that should give up its slot is the least
 * legible one.
 *
 * `selectedRows` is mutated in place and returned, so the caller keeps
 * its reference to the array it passes to the OCR stage.
 *
 * @returns {{swapped: boolean, evicted: object|null, index: number, threshold: number}}
 */
function swapInBestPrefilterFrame(selectedRows, bestRow, options = {}) {
  const minScore = Number(options.minScore || 0);
  const bestScore = Number(bestRow && bestRow.prefilterScore || 0);
  const effectiveThreshold = bestScore >= minScore ? minScore : minScore * 0.6;
  const noSwap = { swapped: false, evicted: null, index: -1, threshold: effectiveThreshold };
  if (!Array.isArray(selectedRows) || !selectedRows.length || !bestRow) return noSwap;
  if (selectedRows.some((row) => row.frameIndex === bestRow.frameIndex)) return noSwap;
  if (!(bestScore >= effectiveThreshold)) return noSwap;

  let evictIndex = 0;
  for (let index = 1; index < selectedRows.length; index += 1) {
    if (Number(selectedRows[index].prefilterScore || 0) < Number(selectedRows[evictIndex].prefilterScore || 0)) {
      evictIndex = index;
    }
  }
  const evicted = selectedRows[evictIndex];
  selectedRows[evictIndex] = bestRow;
  return { swapped: true, evicted, index: evictIndex, threshold: effectiveThreshold };
}

function inferDateKey(videoPath, explicitDateKey = '') {
  const normalizedExplicit = String(explicitDateKey || '').trim();
  if (/^20\d{6}$/.test(normalizedExplicit)) {
    return normalizedExplicit;
  }

  const fileName = path.basename(videoPath);
  const match = fileName.match(/(20\d{6})/);
  if (match) {
    return match[1];
  }

  const stats = fs.statSync(videoPath);
  const date = new Date(stats.mtimeMs);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function allocateOutputPath(outputRoot, outputKind, dateKey, suffix = null, basename = 'revere') {
  const safeBasename = String(basename || 'revere').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'revere';
  if (!['whiteboard', 'snapshot'].includes(outputKind)) {
    throw new Error(`Unsupported output kind: ${outputKind}`);
  }
  if (typeof outputRoot !== 'string' || !outputRoot.trim()) {
    throw new Error('outputRoot must be a non-empty path.');
  }
  const targetDirectory = path.join(outputRoot, outputKind === 'snapshot' ? 'snapshots' : 'screenshots');
  fs.mkdirSync(targetDirectory, { recursive: true });

  if (outputKind === 'snapshot') {
    const baseStem = `${safeBasename}_${dateKey}`;
    let candidatePath = path.join(targetDirectory, `${baseStem}.png`);
    if (!suffix && !fs.existsSync(candidatePath)) {
      return candidatePath;
    }

    let numericSuffix = Number.isFinite(suffix) ? suffix : 2;
    while (true) {
      candidatePath = path.join(targetDirectory, `${baseStem}_${numericSuffix}.png`);
      if (!fs.existsSync(candidatePath)) {
        return candidatePath;
      }
      numericSuffix += 1;
    }
  }

  const baseStem = `${dateKey}_ps`;
  let candidatePath = path.join(targetDirectory, `${baseStem}.png`);
  if (!suffix && !fs.existsSync(candidatePath)) {
    return candidatePath;
  }

  let numericSuffix = Number.isFinite(suffix) ? suffix : 2;
  while (true) {
    candidatePath = path.join(targetDirectory, `${baseStem}_${numericSuffix}.png`);
    if (!fs.existsSync(candidatePath)) {
      return candidatePath;
    }
    numericSuffix += 1;
  }
}

module.exports = {
  PREFILTER_PROFILES,
  PREFILTER_WIDTH,
  PREFILTER_HEIGHT,
  TEXT_DENSITY_KEYWORDS,
  allocateOutputPath,
  analyzeFrameBeforeOcr,
  chooseBestCandidate,
  chooseBestWindow,
  countKeywordHits,
  detectIntroCard,
  extractObservedDate,
  formatDuration,
  groupContiguousCandidates,
  inferDateKey,
  scoreChartLikeness,
  scoreFramePrefilter,
  scoreFramePrefilterBreakdown,
  scoreSnapshotCandidate,
  swapInBestPrefilterFrame,
  scoreTextDensity,
  scoreWhiteboardCandidate,
  scoreWhiteboardCandidateBreakdown,
  selectFramesForOcr,
  splitIssueCodes,
  rankValues,
  spearman,
  summarizeLumaBuffer
};
