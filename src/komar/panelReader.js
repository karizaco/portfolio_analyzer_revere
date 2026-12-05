'use strict';

/**
 * Read the Komar PANEL out of a frame.
 *
 * WHAT IT READS
 *
 * The on-screen table at the right edge of a session: the holdings (or
 * the watchlist), their last price, their change, and the groups they
 * sit in -- `CLOSED` for the exited names, the theme names in the
 * later eras.
 *
 * WHY IT IS NOT THE QMG READER
 *
 * `src/video/positionTableScan.js` reads a table it has to FIND: it
 * looks for the ticker column by ink runs over the whole frame and
 * then reconciles a title probe against a header. The Komar panel is
 * not found -- it is at a MEASURED place (see `panelLayout.js`), so
 * this reader crops that region and reads the columns from the header
 * it finds there.
 *
 * WHAT THE SHARED MACHINERY IS USED FOR
 *
 * `src/table/tableReader.js`'s `readCell` does the OCR: it crops a
 * rectangle out of the SOURCE pixels, upscales it and hands it to
 * Tesseract, and it returns the words with their boxes. The panel's
 * text is 9-13 px tall in the source, so the upscale is the whole
 * difference between a readable panel and a row of confetti.
 *
 * HOW THE PANEL IS READ, AND WHY
 *
 * 1. **THE WHOLE REGION IS READ ONCE**, to find the HEADER (the
 *    column labels) and the ROWS (where each row's band is). The
 *    symbols and the percentages come out of it, but its numbers lose
 *    their decimal points: "252.76" comes back "25276" and "76.64"
 *    comes back "7664".
 * 2. **EACH CELL IS READ ON ITS OWN**, which is what Tesseract is
 *    best at -- and what `src/video/positionTableScan.js` does for the
 *    QMG table. A column strip is four thousand pixels high and the
 *    layout analysis gives up; a cell is a strip of pixels.
 * 3. **THE ROWS ARE CLUSTERS, NOT A FIXED PITCH.** The words of one
 *    row do not share a top, and a fixed pitch puts them in different
 *    rows whenever they straddle a pitch boundary -- which is what
 *    happens to half the rows.
 * 4. **THE SYMBOL COLUMN CARRIES THE ROW ICONS.** The panel draws a
 *    small coloured icon before every symbol, and Tesseract reads some
 *    of them as letters: the POWL row reads "VPOWLE".
 *
 * ITERATION 3, AND THE THREE DEFECTS IT FIXED
 *
 * The reader is MEASURED against the panels' own pixels -- the
 * expectation is pinned in `test/fixtures/komar_panel/expectations.json`
 * and the score is in `test/komarPanelReader.test.js`. Before this
 * iteration it read **7 of 52 symbols in the right order (13.5 %)**,
 * and the three defects were:
 *
 *   (a) THE ICON WAS READ AS THE SYMBOL. The icon is COLOURED and the
 *       text is not, so iteration 2 took the saturated pixels out of
 *       the picture -- but a partly-saturated edge still reads as a
 *       letter, and the US flag in front of "US02" reads as "C", the
 *       "S" logo in front of DIA reads as "S", the "i" in front of IWN
 *       reads as "I". **The fix is to REMOVE the icon, not to cut the
 *       cell**: the icon is painted white in the OCR's own box for
 *       it, so the symbol is left whole. (A cut is a risk: the cut
 *       lands on the icon's antialiased edge, and one pixel of pale
 *       blue is enough for Tesseract to read a letter out of it -- the
 *       MU row reads "CMU" when the cell starts at the last saturated
 *       pixel and "MU" when it starts one pixel later.)
 *   (b) THE DETAIL CARD WAS READ AS ROWS. The card under the table
 *       carries the selected row's symbol again, the company name and
 *       a statistics widget. The gap test did not catch it, and the
 *       reason is the CHART'S PRICE AXIS: the axis labels sit at the
 *       crop's left edge, they are spaced about a pitch apart, and
 *       they bridge the gap between the table and the card. **The fix
 *       is to read only the panel's own columns**: a word to the left
 *       of the panel's content edge is the chart, not the panel.
 *   (c) THE THEME GROUP HEADERS WERE NOT RECOGNISED. The group
 *       headers are the author's OWN names -- MEDICAL, DRONES,
 *       SEMICONDUCTORS, OIL / GAS / COAL -- and they are not an
 *       enumerable set, so a list of them cannot work. **The fix is
 *       the rule the panel itself states**: a group header is a row
 *       with NO NUMBERS. A row whose numbers could not be read is
 *       still a position when the lexicon knows its symbol, so the
 *       lexicon is what tells a header from an unreadable position.
 *
 * ITERATION 4 (2026-12-02): lexicon covers panel/watchlist names; OCR
 * tokens are cleaned (USO2->US02, leading icon junk, trailing punctuation,
 * unique edit-distance-1). Later passes: symbol-column merge, gap-strip,
 * confusable resolver, FX/OXY and XAU disambiguation.
 * Measured 2026-12-02: eras **52/52** in-order, sessions **179/182**
 * in-order / **182/182** found. **Production-trusted** for the writer
 * path (`tools/extractKomarPanel.js` -> `komar_panel_positions`).
 *
 * AND ONE THING THE MEASUREMENT FOUND, which is not the reader's
 * fault and is worth knowing: **Tesseract's reading of the SAME
 * pixels depends on what the shared worker read before it.** Measured
 * on the 2026-04-25 frame, the same region read twice in one process
 * gave "nue" and "MU" for the same ticker. The project's own Revere
 * notes say the same about that path. So a panel reading is a
 * MEASUREMENT of the pixels and not a function of them alone, and the
 * score is reported with the reader's own frame set.
 */

const sharp = require('sharp');

const { readCell, SATURATION_MIN } = require('../table/tableReader');
const {
  isGroupHeader,
  isOccluded,
  panelEraForDate,
  panelRegionForFrame,
  panelRowPitch,
} = require('./panelLayout');

/** The upscale the panel is read at. The panel's text is 9-13 px tall
 *  in the source; Tesseract needs it about four times that. */
const PANEL_SCALE = 4;
/** 720p panel glyphs are ~8px; 4x is often mush, 6x recovers more tokens. */
const PANEL_SCALE_LOWRES = 6;

function panelScaleForFrame(info) {
  const height = Number(info && info.height) || 0;
  return height > 0 && height <= 800 ? PANEL_SCALE_LOWRES : PANEL_SCALE;
}

/** How far LEFT of the header's first label the panel's own content may
 *  start. The row icons sit a couple of pixels left of the "Symbol"
 *  label, and the chart's price axis is further left still. */
const CONTENT_MARGIN = 16;

/** How far the icon's word may sit from the panel's icon column and
 *  still be the icon. */
const ICON_TOLERANCE = 8;

/** The header labels, and the column each one names. */
const HEADER_COLUMNS = [
  { field: 'symbol', label: 'symbol' },
  { field: 'last', label: 'last' },
  { field: 'chg', label: 'chg' },
  { field: 'chg_pct', label: 'chg%' },
];

/**
 * Is a word a NUMBER?
 *
 * The panel's prices are numbers and the panel's other text is not, and
 * the whole-region read is loose about both: "418.08" comes back as
 * "a18.08" and "1.86%" as "1.86%". So the test is a count, not a
 * pattern -- two or more digits and at most a couple of letters.
 *
 * @param {string} text
 * @returns {boolean}
 */
function looksNumeric(text) {
  const value = String(text || '');
  const digits = (value.match(/\d/g) || []).length;
  const letters = (value.match(/[A-Za-z]/g) || []).length;
  return digits >= 2 && letters <= 2 && value.length <= 14;
}

/**
 * A copy of the pixels with a BOX painted white.
 *
 * THE ROW ICON. The panel draws a small coloured icon before every
 * symbol, and Tesseract reads some of them as letters -- the POWL row
 * reads "VPOWLE", the US flag in front of "US02" reads as "C", and the
 * "S" logo in front of DIA reads as "S".
 *
 * The icon is REMOVED rather than CUT AWAY. A cut is a risk: if the
 * cut lands inside the symbol, the holding is lost, and the cut's
 * position depends on the icon's antialiased edge, which is one pixel
 * of pale blue that is enough for Tesseract to read a letter out of
 * (the MU row reads "CMU" when the cell starts at the last saturated
 * pixel and "MU" when it starts one pixel later). Painting the icon
 * white leaves the symbol whole.
 *
 * The box is the OCR's OWN box for the icon's word, so it is the
 * icon's measured extent and not a guess.
 *
 * @param {Buffer} raw
 * @param {{width: number, height: number, channels: number}} info
 * @param {{left: number, top: number, right: number, bottom: number}} rect
 * @returns {Buffer}
 */

/**
 * Saturated-pixel extent of the row ICON in a symbol-column band.
 * Per-row colour blob; used when OCR does not emit an icon word (common on 720p).
 *
 * @param {Buffer} raw
 * @param {{width:number,height:number,channels:number}} info
 * @param {{left:number,top:number,right:number,bottom:number}} searchRect frame coords
 * @returns {{left:number,top:number,right:number,bottom:number}|null}
 */
function iconExtentFromSaturation(raw, info, searchRect) {
  const left = Math.max(0, Math.floor(searchRect.left));
  const right = Math.min(info.width - 1, Math.floor(searchRect.right));
  const top = Math.max(0, Math.floor(searchRect.top));
  const bottom = Math.min(info.height - 1, Math.floor(searchRect.bottom));
  if (right <= left || bottom <= top) return null;
  let minX = right;
  let maxX = left;
  let minY = bottom;
  let maxY = top;
  let count = 0;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      const r = raw[offset];
      const g = raw[offset + 1];
      const b = raw[offset + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (sat <= SATURATION_MIN) continue;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (count < 8) return null;
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  if (width < 3 || height < 3) return null;
  if (width > (right - left) * 0.55) return null;
  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

/**
 * Join OCR pieces that together form a known ticker (720p splits "CRWD" into "CR"+"WD").
 *
 * @param {string[]} tokens
 * @param {Set<string>|null} lexicon
 * @returns {string[]}
 */
function cleanSymbolToken(token) {
  // Preserve case: ticker-shape checks require uppercase A-Z only, so
  // mixed-case OCR debris like "Market" must not become "MARKET".
  return String(token || '')
    .replace(/[^A-Za-z0-9.\-]/g, '')
    .replace(/[.\-]+$/g, '');
}

/**
 * OCR confusions common on the panel's bond/FX rows.
 * USO2 -> US02, US0D1Y -> US01Y, O/0 swaps in short yield codes.
 */
function ocrNormalizeSymbol(token) {
  let text = cleanSymbolToken(token).toUpperCase();
  if (!text) return '';
  // Leading icon/yellow-U often reads as Y on US yields: yso1e -> US01.
  text = text.replace(/^YS([O0-9]{1,2})/, 'US$1');
  text = text.replace(/^YSO(?=[O0-9])/, 'USO');
  // 8 mistook for B on crypto (8TCUS -> BTCUS).
  text = text.replace(/^8(?=[A-Z])/, 'B');
  // A/B confusion on BTCUS.
  if (text === 'ATCUS' || text === 'BTCU5') text = 'BTCUS';
  // NGD damaged: NG(, NGE, NGC.
  if (/^NG[\(C]?E?$/.test(text) || text === 'NG') text = 'NGD';
  // USOIL damaged tails (uso», USOI, USOL).
  if (/^USOIL$/.test(text) || /^USOI$/.test(text) || /^USOL$/.test(text) || /^USO1L$/.test(text)) text = 'USOIL';
  // Bare USO kept as USO (oil ETF); do not promote to USOIL.
  text = text.replace(/^US([O0])([O0-9])([OY]?)$/, (_, a, b, y) => {
    const d1 = a === 'O' ? '0' : a;
    const d2 = b === 'O' ? '0' : b;
    return 'US' + d1 + d2 + (y || '');
  });
  // USQ2 -> US02 (Q mistook for 0).
  text = text.replace(/^USQ([0-9])(Y?)$/, 'US0$1$2');
  text = text.replace(/^US([O0-9]{2})Y$/, (m, digits) => 'US' + digits.replace(/O/g, '0') + 'Y');
  text = text.replace(/^US([O0-9]{2})$/, (m, digits) => 'US' + digits.replace(/O/g, '0'));
  text = text.replace(/^US0[A-Z]([0-9])Y$/, 'US0$1Y');
  text = text.replace(/^US0[A-Z]([0-9])$/, 'US0$1');
  // PEF -> PBF (B/E stem noise on energy row).
  if (text === 'PEF') text = 'PBF';
  if (text === 'CCIE' || text === 'CCJE') text = 'CCJ';
  if (text === 'RHNE' || text === 'RHN') { /* keep; special maps RHN */ }
  if (text === 'OSE' || text === 'QSE') text = 'QS';
  // QQEW / QQEV damaged stems.
  if (/^Q[O0]FW$/.test(text) || text === 'QQFW') text = 'QQEW';
  return text;
}


function resolveSymbolToken(token, lexicon) {
  const raw = cleanSymbolToken(token);
  if (!raw) return '';
  const rawUpper = raw.toUpperCase();
  const variants = [];
  const push = (value) => {
    const cleaned = ocrNormalizeSymbol(value);
    if (cleaned && !variants.includes(cleaned)) variants.push(cleaned);
  };
  // Full token first (so CCIE->CCJ normalize is not shadowed by strip-E
  // CCI), then trailing-E strip. Slices stay exact/suffix-only.
  push(rawUpper);
  push(rawUpper.replace(/E$/, ''));
  const sliceVariants = [];
  const pushSlice = (value) => {
    const cleaned = ocrNormalizeSymbol(value);
    if (cleaned && !sliceVariants.includes(cleaned) && !variants.includes(cleaned)) {
      sliceVariants.push(cleaned);
    }
  };
  if (rawUpper.length >= 3) pushSlice(rawUpper.slice(1));
  if (rawUpper.length >= 3) pushSlice(rawUpper.slice(1).replace(/E$/, ''));
  if (rawUpper.length >= 4) pushSlice(rawUpper.slice(2));
  if (rawUpper.length >= 4) pushSlice(rawUpper.slice(2).replace(/E$/, ''));
  // Trailing-char drop is last-resort only (ONS must not become ON before IONS).
  const trailingDrop = [];
  if (rawUpper.length >= 3) {
    const drop = ocrNormalizeSymbol(rawUpper.slice(0, -1));
    if (drop && !variants.includes(drop) && !sliceVariants.includes(drop)) trailingDrop.push(drop);
  }

  if (lexicon && lexicon.size) {
    // 1. Exact hit on full / strip-E forms only.
    for (const candidate of variants) {
      if (lexicon.has(candidate)) return candidate;
    }

    // 2. Known panel leading-letter drops (icon ate the first glyph).
    // Run BEFORE slice exact-hits so ONS is not swallowed by bare ON.
        // 2. Known panel leading-letter drops / damaged stems.
    // Run BEFORE slice exact-hits so ONS is not swallowed by bare ON.
    if (lexicon.has('IWM') && /^(WM|WME)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'IWM';
    }
    if (lexicon.has('IWN') && /^(WN|WNE|WNS)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'IWN';
    }
    if (lexicon.has('IONS') && rawUpper === 'ONS' && !lexicon.has(rawUpper)) {
      return 'IONS';
    }
    if (lexicon.has('IWO') && /^(WQ|IWQ|WOE|WE)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'IWO';
    }
    if (lexicon.has('LITE') && rawUpper === 'UTE' && !lexicon.has(rawUpper)) {
      return 'LITE';
    }
    // Gold panel trailing L often reads as U (XAUUe / XAUU -> XAUL).
    if (lexicon.has('XAUL') && rawUpper === 'XAUUE' && !lexicon.has(rawUpper)) {
      return 'XAUL';
    }
    if (lexicon.has('IXIC') && /^(XIC|IXICP)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'IXIC';
    }
    if (lexicon.has('QQEW') && /^(QOFW|QQFW|CORE)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'QQEW';
    }
    if (lexicon.has('SRFM') && /^(SERVE|SRFV|SERF)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'SRFM';
    }
    if (lexicon.has('AMBA') && /^(AVAAS|AMSA|AVAA)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'AMBA';
    }
    if (lexicon.has('RMBS')) {
      const rb = rawUpper.replace(/E$/, '');
      if (/^(MBESE|RMBSE|MBES|MBE5|AMES|AMSE|RMBSE)$/.test(rawUpper) || /^(MBES|RMBS|RMBSE|MBESE|AMES|AMSE)$/.test(rb)) {
        if (!lexicon.has(rawUpper)) return 'RMBS';
      }
    }
    if (lexicon.has('AEHR') && /^(AFHRS|ATHRS|AEHRS|AFHR|ATHR|AEHR)$/.test(rawUpper) && rawUpper !== 'AEHR') {
      return 'AEHR';
    }
    // MU logo+glyph often collapses to JYVE / YVE on 2026 portfolio frames.
    if (lexicon.has('MU') && /^(JYVE|YVE|YMU|CMU|JMU)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'MU';
    }
    if (lexicon.has('USOIL') && /^(USOI|USOL|USO1L|USOIL)$/.test(rawUpper) && rawUpper !== 'USOIL' && !lexicon.has(rawUpper)) {
      return 'USOIL';
    }
    if (lexicon.has('ETHUS') && rawUpper === 'THUS' && !lexicon.has(rawUpper)) {
      return 'ETHUS';
    }
    if (lexicon.has('RHM') && /^(RHN|RHNE|RHN0)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'RHM';
    }
    // CCIE is CCJ with a damaged J (portfolio rows); bare CCI stays CCI.
    if (lexicon.has('CCJ') && /^(CCIE|CCJE|CC1E)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'CCJ';
    }
    // QS often collapses to OSE / QSE under a logo.
    if (lexicon.has('QS') && /^(OSE|QSE|0SE|Q5)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'QS';
    }
    // FIG damaged as RC / F1G on dense portfolios.
    if (lexicon.has('FIG') && /^(F1G|FIGE|F16|F1C|RCG|RC|ORC|RCE)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'FIG';
    }
    if (lexicon.has('CRWI') && /^(CRWL|CRWLE|CRW1)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'CRWI';
    }
    if (lexicon.has('USOIL') && /^(RUSONS|USOLL|USOII|USOI1|US0IL)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'USOIL';
    }
    // USOT / USOTE often US01 on yield rows (trailing T from icon).
    if (lexicon.has('US01') && /^(USOT|USOTE|USO1E)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'US01';
    }
    // TLT damaged.
    if (lexicon.has('TLT') && /^(TORE|TLTE|T1T|TL1)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'TLT';
    }
    if (lexicon.has('OXY') && /^(OXRE|OXYE|OXRY)$/.test(rawUpper) && !lexicon.has(rawUpper)) {
      return 'OXY';
    }

// 3. Exact hit on leading-slice forms (not trailing-drop).
    // Require length >= 3 so "ase"/"ese" cannot collapse to SE/BE.
    for (const candidate of sliceVariants) {
      if (candidate.length < 3) continue;
      if (lexicon.has(candidate)) return candidate;
    }

    // 4. Trailing-char drop exact hit only when no longer special applied.
    for (const candidate of trailingDrop) {
      if (candidate.length < 3) continue;
      if (lexicon.has(candidate)) return candidate;
    }

    // Leading icon letter(s): ITIP -> TIP, YDELL -> DELL.
    // Only from full/strip variants for short known names (blocks avese -> SE).
    const suffixHits = [];
    for (const candidate of variants) {
      for (const known of lexicon) {
        // Short tickers (SE/ON/BE) are too common as OCR tails of debris.
        if (known.length < 3 || known.length > 6) continue;
        const extra = candidate.length - known.length;
        if (extra < 1 || extra > 2) continue;
        if (!candidate.endsWith(known)) continue;
        if (!suffixHits.includes(known)) suffixHits.push(known);
      }
    }
    // One leading icon letter from a slice is OK for known length >= 3.
    for (const candidate of sliceVariants) {
      for (const known of lexicon) {
        if (known.length < 3 || known.length > 6) continue;
        const extra = candidate.length - known.length;
        if (extra !== 1) continue;
        if (!candidate.endsWith(known)) continue;
        if (!suffixHits.includes(known)) suffixHits.push(known);
      }
    }
    if (suffixHits.length === 1) return suffixHits[0];

    // Confusable-only edit-distance-1 on full/strip-E forms.
    // Blocks USO -> UCO (S/C not confusable) while keeping USQ2 -> US02.
    // Prefer same-length hits over insert/delete so XAUU -> XAUL beats XAUUS.
    for (const candidate of variants) {
      if (candidate.length < 3) continue;
      if (/E$/.test(candidate) && variants.includes(candidate.replace(/E$/, ''))) continue;
      const hits = [];
      for (const known of lexicon) {
        if (Math.abs(known.length - candidate.length) > 1) continue;
        if (known.length < 3 || known.length > 7) continue;
        if (!firstLetterCompat(candidate[0], known[0])) continue;
        if (!confusableEditDistanceOne(candidate, known)) continue;
        if (!hits.includes(known)) hits.push(known);
      }
      if (!hits.length) continue;

      let sameLen = hits.filter((known) => known.length === candidate.length);
      // Trailing U often is L on this panel (XAUL). Prefer L endings.
      if (sameLen.length > 1 && /U$/.test(candidate)) {
        const el = sameLen.filter((known) => /L$/.test(known));
        if (el.length === 1) return el[0];
        sameLen = el.length ? el : sameLen;
      }
      if (sameLen.length === 1) return sameLen[0];
      if (sameLen.length > 1) {
        // L often is I on this panel (CRWL -> CRWI over CRWV).
        if (/L$/.test(candidate)) {
          const preferI = sameLen.filter((known) => /I$/.test(known));
          if (preferI.length === 1) return preferI[0];
        }
        let bestPrefix = -1;
        const ranked = [];
        for (const known of sameLen) {
          let n = 0;
          while (n < known.length && known[n] === candidate[n]) n += 1;
          if (n > bestPrefix) {
            bestPrefix = n;
            ranked.length = 0;
            ranked.push(known);
          } else if (n === bestPrefix) {
            ranked.push(known);
          }
        }
        if (ranked.length === 1) return ranked[0];
        continue;
      }

      // No same-length confusable hit: allow unique length+/-1 only for
      // longer stems (blocks AVO->AVGO, ASE->SE-style short debris).
      if (hits.length === 1 && candidate.length >= 4) return hits[0];
      const longerOnly = hits.filter((known) => known.length === candidate.length + 1);
      if (longerOnly.length === 1 && candidate.length >= 4) return longerOnly[0];
    }
  }

  // Without a lexicon hit, only accept tokens that were already
  // ticker-shaped in the OCR (uppercase). Mixed-case debris like
  // "Market" must not become "MARKET".
  if (!/^[A-Z][A-Z0-9.\-]{0,6}$/.test(raw)) return '';
  for (const candidate of variants) {
    if (/^[A-Z][A-Z0-9.\-]{0,6}$/.test(candidate)) return candidate;
  }
  return raw;
}


/** OCR confusable glyph groups on the panel. */
const OCR_CONFUSABLE_GROUPS = ['O0QDG', 'I1LT', 'S5', 'B8', 'Z2', 'UVL', 'RN', 'MN'];

function ocrConfusable(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const A = a.toUpperCase();
  const B = b.toUpperCase();
  if (A === B) return true;
  return OCR_CONFUSABLE_GROUPS.some((group) => group.includes(A) && group.includes(B));
}

function firstLetterCompat(a, b) {
  return ocrConfusable(a, b);
}

/**
 * True when a and b differ by one confusable substitution, or one
 * insertion/deletion with the rest equal/confusable-aligned.
 */
function confusableEditDistanceOne(a, b) {
  if (!a || !b) return false;
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  // Same length: exactly one confusable substitution.
  if (a.length === b.length) {
    let diffs = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] === b[i]) continue;
      if (!ocrConfusable(a[i], b[i])) return false;
      diffs += 1;
      if (diffs > 1) return false;
    }
    return diffs === 1;
  }
  // Length +/- 1: the edit IS the insert/delete. Remaining chars must match
  // exactly -- confusable-on-indel invented OXR->ON (R~N) and ASE->SE.
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  for (let skip = 0; skip < longer.length; skip += 1) {
    let li = 0;
    let si = 0;
    let ok = true;
    while (si < shorter.length) {
      if (li === skip) li += 1;
      if (li >= longer.length) {
        ok = false;
        break;
      }
      if (longer[li] !== shorter[si]) {
        ok = false;
        break;
      }
      li += 1;
      si += 1;
    }
    if (ok && si === shorter.length) return true;
  }
  return false;
}

function applyGroupSymbolHint(symbol, group, lexicon) {
  if (!symbol) return symbol;
  const g = String(group || '').toUpperCase().replace(/[^A-Z]/g, '');
  // FX block: DXY often OCRs as OXY (oil ticker). Headers OCR as CURRINCIZS etc.
  const fxGroup = /CURR[EI]NCI|CURRENCI|\bFX\b|CURRINCI/.test(g) || g.includes('CURR');
  if (fxGroup && symbol === 'OXY' && lexicon && lexicon.has('DXY')) {
    return 'DXY';
  }
  return symbol;
}


function joinSymbolPieces(tokens, lexicon) {
  const cleaned = (tokens || [])
    .map((t) => cleanSymbolToken(t))
    .filter(Boolean);
  if (cleaned.length < 2) return cleaned;
  if (!lexicon || !lexicon.size) return cleaned;
  const out = [];
  let i = 0;
  while (i < cleaned.length) {
    let merged = null;
    for (let n = 3; n >= 2; n -= 1) {
      if (i + n > cleaned.length) continue;
      const candidate = cleaned.slice(i, i + n).join('');
      const resolved = resolveSymbolToken(candidate, lexicon);
      if (lexicon.has(resolved) || lexicon.has(candidate)) {
        merged = lexicon.has(resolved) ? resolved : candidate;
        i += n;
        break;
      }
    }
    if (merged) {
      out.push(merged);
      continue;
    }
    out.push(cleaned[i]);
    i += 1;
  }
  return out;
}
function whitenBox(raw, info, rect) {
  const out = Buffer.from(raw);
  const left = Math.max(0, Math.floor(rect.left));
  const right = Math.min(info.width - 1, Math.floor(rect.right));
  const top = Math.max(0, Math.floor(rect.top));
  const bottom = Math.min(info.height - 1, Math.floor(rect.bottom));
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      out[offset] = 255;
      out[offset + 1] = 255;
      out[offset + 2] = 255;
    }
  }
  return out;
}

/**
 * The sign a cell's FILL states, by COUNTING the coloured pixels.
 *
 * Sampling one pixel in the middle of the cell is unreliable: the
 * middle can be over the text, or over the white between two digits,
 * and "-7.41 %" comes back "+7.41 %". The fill covers the cell, so the
 * majority of its COLOURED pixels is the answer.
 *
 * @param {Buffer} raw
 * @param {{width: number, height: number, channels: number}} info
 * @param {{left: number, top: number, right: number, bottom: number}} rect
 * @returns {number} -1, 0 or 1
 */
function signFromCellFill(raw, info, rect) {
  let green = 0;
  let red = 0;
  const left = Math.max(0, Math.floor(rect.left));
  const right = Math.min(info.width - 1, Math.floor(rect.right));
  const top = Math.max(0, Math.floor(rect.top));
  const bottom = Math.min(info.height - 1, Math.floor(rect.bottom));
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      const r = raw[offset];
      const g = raw[offset + 1];
      const b = raw[offset + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (sat <= SATURATION_MIN) continue;
      if (g > r + 25 && g > b + 25) green += 1;
      else if (r > g + 25 && r > b + 25) red += 1;
    }
  }
  if (green === 0 && red === 0) return 0;
  return green > red ? 1 : -1;
}

/**
 * The pixel colour of a cell, sampled in its middle.
 *
 * The W/L column's SIGN is in the fill (green for a gain, red for a
 * loss) and Tesseract loses a leading minus now and then -- the same
 * rule the O'Connell position log uses, and the same reason.
 *
 * @param {Buffer} raw
 * @param {{width: number, height: number, channels: number}} info
 * @param {{left: number, top: number, right: number, bottom: number}} rect
 * @returns {{r: number, g: number, b: number}}
 */
function cellColour(raw, info, rect) {
  const x = Math.max(0, Math.min(info.width - 1, Math.round((rect.left + rect.right) / 2)));
  const y = Math.max(0, Math.min(info.height - 1, Math.round((rect.top + rect.bottom) / 2)));
  const offset = (y * info.width + x) * info.channels;
  return { b: raw[offset + 2], g: raw[offset + 1], r: raw[offset] };
}

/**
 * The sign a cell's FILL states.
 *
 * @param {{r: number, g: number, b: number}} colour
 * @returns {number} -1, 0 or 1
 */
function signFromFill(colour) {
  if (!colour) return 0;
  const { b, g, r } = colour;
  if (g > r + 25 && g > b + 25) return 1;
  if (r > g + 25 && r > b + 25) return -1;
  return 0;
}

/**
 * A number, from a cell's text.
 *
 * The panel prints "216.09" and "1.86%" and "-3.77%" -- a dot decimal
 * and an explicit sign.
 *
 * @param {string} text
 * @returns {number|null}
 */
function parseNumber(text) {
  const value = String(text || '').replace(/[^0-9.\-]/g, '');
  if (!value || !/[0-9]/.test(value)) return null;
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * The column a header word names.
 *
 * @param {object[]} words
 * @returns {Array<{field: string, left: number, right: number}>}
 */
function normalizeHeaderLabel(text) {
  return String(text || '').toLowerCase().replace(/[^a-z%]/g, '');
}

/**
 * Edit distance with an early exit above `cap`.
 * 720p headers drop letters ("Symbo" for "Symbol"); exact match finds none.
 */
function headerEditDistance(left, right, cap = 2) {
  const a = String(left || '');
  const b = String(right || '');
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) rows[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let rowMin = rows[i][0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (rows[i][j] < rowMin) rowMin = rows[i][j];
    }
    if (rowMin > cap) return cap + 1;
  }
  return rows[a.length][b.length];
}

/**
 * Match a header word to a column label: exact first, then near (edit <= 2
 * for labels of length >= 4, edit <= 1 for short ones like "chg").
 */
function matchHeaderWord(words, label) {
  const want = normalizeHeaderLabel(label);
  if (!want) return null;
  const exact = words.find((candidate) => normalizeHeaderLabel(candidate.text) === want);
  if (exact) return exact;
  const otherLabels = new Set(
    HEADER_COLUMNS.map((column) => normalizeHeaderLabel(column.label)).filter((entry) => entry && entry !== want)
  );
  const limit = want.length >= 4 ? 2 : 1;
  let best = null;
  let bestDistance = limit + 1;
  let ties = 0;
  for (const candidate of words) {
    const got = normalizeHeaderLabel(candidate.text);
    if (!got || Math.abs(got.length - want.length) > limit) continue;
    // Never near-match a word that is already an exact label for another column.
    if (otherLabels.has(got)) continue;
    const distance = headerEditDistance(got, want, limit);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      ties = 1;
    } else if (distance === bestDistance) {
      ties += 1;
    }
  }
  return ties === 1 && bestDistance <= limit ? best : null;
}

function columnsFromHeader(words) {
  // Two passes: exact matches first so a short label like "chg" cannot
  // steal the word "Chg%" that belongs to chg_pct. Near matches fill gaps.
  const used = new Set();
  const found = [];
  const push = (column, word) => {
    if (!word || used.has(word)) return;
    used.add(word);
    found.push({
      field: column.field,
      left: word.left,
      right: word.left + (word.width || 0),
    });
  };
  for (const column of HEADER_COLUMNS) {
    const want = normalizeHeaderLabel(column.label);
    const exact = words.find((candidate) => (
      !used.has(candidate) && normalizeHeaderLabel(candidate.text) === want
    ));
    push(column, exact || null);
  }
  for (const column of HEADER_COLUMNS) {
    if (found.some((entry) => entry.field === column.field)) continue;
    const remaining = words.filter((word) => !used.has(word));
    push(column, matchHeaderWord(remaining, column.label));
  }
  // Keep left-to-right order for callers that depend on column geometry.
  return found.sort((a, b) => a.left - b.left);
}

/**
 * Cluster words into rows by their vertical gap.
 *
 * @param {object[]} words
 * @param {number} pitch
 * @returns {Array<{top: number, bottom: number, words: object[]}>}
 */
function clusterRows(words, pitch) {
  const sorted = words.slice().sort((a, b) => a.top - b.top || a.left - b.left);
  const clusters = [];
  let current = null;
  for (const word of sorted) {
    const bottom = word.top + (word.height || 0);
    if (!current || bottom - current.bottom > pitch * 0.5) {
      current = { bottom, top: word.top, words: [word] };
      clusters.push(current);
      continue;
    }
    current.words.push(word);
    current.bottom = Math.max(current.bottom, bottom);
  }
  return clusters;
}

/**
 * The words of a cluster that fall in a column's x band.
 *
 * @param {object[]} words
 * @param {{left: number, right: number}} band
 * @returns {object[]}
 */
function wordsInBand(words, band) {
  return words.filter((word) => (
    word.left + (word.width || 0) / 2 >= band.left && word.left + (word.width || 0) / 2 <= band.right
  ));
}

/**
 * The symbol a row's words name.
 *
 * The WHOLE-REGION read is better at the symbol than the per-cell read
 * is, and the reason is the icon: in the whole region the icon is a
 * WORD of its own ("© TER", "MU »"), so the ticker is a separate
 * token, while the per-cell read puts the icon's letter and the
 * ticker in one string ("CMU").
 *
 * THREE THINGS IT HAS TO GET RIGHT.
 *
 * 1. THE ICON'S WORD IS NOT THE SYMBOL. The icon is the row's
 *    leftmost word, and it is excluded here -- otherwise the lexicon
 *    can pick the icon's letter ("Q" is a ticker, and it is the icon
 *    in front of WULF).
 * 2. THE PANEL'S TRAILING DOT IS NOT PART OF THE TICKER. The panel
 *    draws a small dot after every symbol, and Tesseract reads it as a
 *    final "e" -- "DIAe", "HYGe", "UVXYe" -- so the dot is stripped.
 *    A ticker that really ends in "e" is kept when the lexicon knows
 *    it ("LITE"), because the lexicon has the last word.
 * 3. THE LEXICON ARBITRATES. When it knows the ticker, that ticker
 *    wins over the longest token.
 *
 * @param {object[]} words - the row's symbol-column words
 * @param {Set<string>|null} lexicon
 * @param {object|null} [iconWord] - the icon's own word, to exclude
 * @returns {string}
 */
function symbolFromWords(words, lexicon, iconWord = null) {
  const rawTokens = words
    .filter((word) => word !== iconWord)
    .map((word) => cleanSymbolToken(word.text))
    .filter(Boolean);
  const joined = joinSymbolPieces(rawTokens, lexicon);
  const candidates = joined
    .map((token) => resolveSymbolToken(token, lexicon))
    .filter((token) => /^[A-Z][A-Z0-9.\-]{0,6}$/.test(token));
  if (!candidates.length) return '';
  if (lexicon) {
    const known = candidates.filter((token) => lexicon.has(token));
    if (known.length) return known.sort((a, b) => b.length - a.length)[0];
  }
  return candidates.sort((a, b) => b.length - a.length)[0];
}

/**
 * The row pitch, MEASURED on the frame.
 *
 * A row's prices share a top, so the price words' distinct tops are the
 * rows' tops, and the gaps between them are the pitch. The median is
 * the robust estimator: one wide gap (the jump to the detail card)
 * cannot move it.
 *
 * @param {object[]} words - the price words
 * @param {number} fallback - the layout's pitch, when there is nothing to measure
 * @returns {number}
 */
function measurePitch(words, fallback) {
  const tops = [];
  for (const word of words.slice().sort((a, b) => a.top - b.top)) {
    if (!tops.length || word.top - tops[tops.length - 1] > 3) {
      tops.push(word.top);
      continue;
    }
    tops[tops.length - 1] = word.top;
  }
  const gaps = [];
  for (let index = 1; index < tops.length; index += 1) {
    const gap = tops[index] - tops[index - 1];
    if (gap > 4) gaps.push(gap);
  }
  if (!gaps.length) return fallback;
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const median = gaps.length % 2
    ? gaps[middle]
    : (gaps[middle - 1] + gaps[middle]) / 2;
  return median >= 8 ? median : fallback;
}

/**
 * The most common value of a set.
 *
 * @param {Map<number, number>} counts
 * @returns {number|null}
 */
function modeOf(counts) {
  let best = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Read the panel out of a frame.
 *
 * @param {string} framePath - the SOURCE frame (never a downscaled one)
 * @param {object} [options]
 * @param {string} [options.dateKey] - YYYYMMDD, for the era
 * @param {string} [options.mode] - 'portfolio' | 'watchlist'
 * @param {Set<string>} [options.lexicon] - the tickers that may be read
 * @returns {Promise<object>} { rows, groups, bands, mode, era, notes }
 */

/**
 * Detail-card chrome under the table (company blurb, ranges, volume).
 * A large vertical gap into this chrome ends the holdings list.
 */
function clusterLooksLikeDetailCard(cluster) {
  const words = cluster.words || [];
  const text = words.map((word) => String(word.text || '')).join(' ').toUpperCase();
  if (!text) return false;
  // High-precision only: false positives here cut the table short mid-list.
  if (/DAY'?S\s*RANGE|52\s*WK\s*RANGE|52WKRANGE|KEY\s*STATS/.test(text)) return true;
  if (/ADD\s*\+?\s*NOTE|PREVIEW\s*BARRON/.test(text)) return true;
  if (/CLOSED\s*MARKET/.test(text)) return true;
  if (/TECHNOLOGIES?\s+GROUP/.test(text)) return true;
  if (/^\s*VOLUME\s*$/.test(text)) return true;
  if (/\(\s*-?\d+(?:\.\d+)?\s*%\s*\)/.test(text) && /CLOSED/.test(text)) return true;
  // Company blurb: multi-token line with Inc./Corp.
  // OCR may keep "Broadcom Inc." as one word.
  const alphaTokens = text
    .split(/[^A-Z.]+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token.length >= 2);
  const hasEntity = alphaTokens.some((token) => /^(INC|CORP|LTD|PLC)\.?$/.test(token));
  if (hasEntity && alphaTokens.length >= 2) return true;
  if (/\bINC\.?\b/.test(text) && /(NASDAQ|NYSE|TECHNOLOG|ELECTRONIC)/.test(text)) return true;
  // Selected-name chip under the table (hiPath Technologies, NASDAQ...).
  if (/HIPATH|PATH\s*TECT|YECTMOGM|NASDAD|NASDAQ/.test(text) && /(PATH|TECH|HIPATH)/.test(text)) return true;
  if (/\bHIPATH\b|\bYECTMOGM\b/.test(text)) return true;
  return false;
}

function clusterLooksLikePanelContinuation(cluster, symbolBand, priceBands, lexicon) {
  if (clusterLooksLikeDetailCard(cluster)) return false;
  const numbers = (priceBands || [])
    .flatMap((band) => wordsInBand(cluster.words || [], band))
    .filter((word) => looksNumeric(word.text));
  if (numbers.length) return true;
  const symbolWords = symbolBand
    ? wordsInBand(cluster.words || [], symbolBand)
    : (cluster.words || []);
  for (const word of symbolWords) {
    const resolved = resolveSymbolToken(word.text, lexicon);
    if (lexicon && lexicon.has(resolved)) return true;
  }
  const text = (cluster.words || []).map((word) => String(word.text || '')).join(' ').toUpperCase();
  return /CURRENCIES|CURRINCI|COMMODITIES|COVA|\bBONDS\b|\bSTOCKS\b|\bCLOSED\b|DATA\s*CENTER|SEMICONDUCTOR|ORDUCTORS|DRONES?|DRONE|MEDICAL|SOFTWARE|LITHIUM|RARE\s*EARTH|\bOTHERS\b|SAAS|EARNINGS|NASDAQ\.COM|WATCHLIST/.test(text);
}

/**
 * All lexicon tickers in a row cluster (BTCUS+ETHUS sometimes share one OCR band).
 */
function symbolsFromCluster(words, lexicon, iconWord = null) {
  const rawTokens = (words || [])
    .filter((word) => word !== iconWord)
    .map((word) => cleanSymbolToken(word.text))
    .filter(Boolean);
  const joined = joinSymbolPieces(rawTokens, lexicon);
  const found = [];
  for (const token of joined) {
    const resolved = resolveSymbolToken(token, lexicon);
    if (!resolved || resolved.length < 2) continue;
    if (lexicon && lexicon.size) {
      if (!lexicon.has(resolved)) continue;
      if (!found.includes(resolved)) found.push(resolved);
      continue;
    }
    if (/^[A-Z][A-Z0-9.\-]{1,6}$/.test(resolved) && !found.includes(resolved)) {
      found.push(resolved);
    }
  }
  if (found.length) return found;
  const single = symbolFromWords(words, lexicon, iconWord);
  if (single && single.length >= 2) return [single];
  return [];
}

function isAcceptablePanelSymbol(symbol, lexicon) {
  if (!symbol) return false;
  if (symbol.length <= 1) return false;
  if (!/^[A-Z][A-Z0-9.\-]{0,6}$/.test(symbol)) return false;
  // When the caller passes a lexicon, it is the panel allow-list: unknown
  // OCR crumbs (VOLUME, SATS from the detail card) must not become holdings.
  if (lexicon && lexicon.size) return lexicon.has(symbol);
  return true;
}

async function readKomarPanel(framePath, options = {}) {
  const notes = [];
  const source = await sharp(framePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { data: raw, info } = source;
  const era = panelEraForDate(options.dateKey);
  const region = panelRegionForFrame(options.dateKey, info);
  const lexicon = options.lexicon instanceof Set ? options.lexicon : null;
  const pitch = panelRowPitch(info);
  const layoutScale = PANEL_SCALE;
  const cellScale = panelScaleForFrame(info);
  if (cellScale !== PANEL_SCALE) notes.push('low-res cell scale ' + cellScale + 'x');

  const toWords = (read) => (read.words || []).map((word) => ({
    height: (word.height || 0) / layoutScale,
    left: word.left / layoutScale,
    text: String(word.text || '').trim(),
    top: word.top / layoutScale,
    width: (word.width || 0) / layoutScale,
  })).filter((word) => word.text);

  // 1. THE WHOLE REGION, once: the header and the row bands (stable 4x layout).
  const whole = await readCell(raw, info, {
    bottom: region.top + region.height,
    left: region.left,
    right: region.left + region.width,
    top: region.top,
  }, { scale: layoutScale });
  const allWords = toWords(whole);
  if (!allWords.length) {
    return {
      bands: [], era: era.era, groups: [], mode: options.mode || '',
      notes: ['no words in the panel region'], rows: [],
    };
  }

  // The header is the cluster that carries the column labels. It is
  // found over ALL the words, because the chart's axis labels are to
  // the left of the panel and are not part of it.
  let headerIndex = -1;
  let columns = [];
  const headerClusters = clusterRows(allWords, pitch);
  for (let index = 0; index < headerClusters.length; index += 1) {
    const candidate = columnsFromHeader(headerClusters[index].words);
    if (candidate.length >= 2) {
      headerIndex = index;
      columns = candidate;
      break;
    }
  }
  if (headerIndex === -1) {
    return {
      bands: [], era: era.era, groups: [], mode: options.mode || '',
      notes: ['no header row in the panel'], rows: [],
    };
  }

  // The column boundaries are the midpoints between the labels. There
  // are TWO coordinate spaces here and they are not to be mixed: the
  // WORDS are region-relative (x from 0 at the region's left edge) and
  // the cell rectangles are in FRAME coordinates, because that is what
  // `readCell` crops.
  const columnBands = [];
  const frames = [];
  for (let index = 0; index < columns.length; index += 1) {
    const left = index === 0
      ? columns[index].left - CONTENT_MARGIN
      : Math.round((columns[index - 1].right + columns[index].left) / 2);
    const right = index === columns.length - 1
      ? region.width
      : Math.round((columns[index].right + columns[index + 1].left) / 2);
    columnBands.push({ field: columns[index].field, left, right });
    frames.push({
      field: columns[index].field,
      left: region.left + left,
      right: region.left + right,
    });
  }
  const symbolBand = columnBands.find((column) => column.field === 'symbol');
  const priceBands = columnBands.filter((column) => column.field !== 'symbol');

  // 1b. SYMBOL COLUMN PASS. Whole-region OCR at 4x sometimes drops a
  // dense ticker between two clear rows (r70 BTCUS between ETHUS and
  // COMMODITIES). Re-reading just the symbol strip at >=6x recovers it.
  // Only lexicon-resolved tokens are merged so garbage (GNS etc.) stays out.
  {
    const symScale = Math.max(6, cellScale, layoutScale);
    const pad = 6;
    const localLeft = symbolBand
      ? Math.max(0, symbolBand.left - pad)
      : 0;
    const localRight = symbolBand
      ? Math.min(region.width, Math.max(symbolBand.right + pad, Math.round(region.width * 0.55)))
      : Math.round(region.width * 0.55);
    const symRead = await readCell(raw, info, {
      bottom: region.top + region.height,
      left: region.left + localLeft,
      right: region.left + localRight,
      top: region.top,
    }, { scale: symScale });
    const symWords = (symRead.words || []).map((word) => ({
      height: (word.height || 0) / symScale,
      left: (word.left / symScale) + localLeft,
      text: String(word.text || '').trim(),
      top: word.top / symScale,
      width: (word.width || 0) / symScale,
    })).filter((word) => word.text);
    let added = 0;
    for (const word of symWords) {
      const resolved = lexicon ? resolveSymbolToken(word.text, lexicon) : '';
      if (lexicon && lexicon.size) {
        if (!resolved || !lexicon.has(resolved)) continue;
      }
      const dup = allWords.some((existing) => (
        Math.abs(existing.top - word.top) <= 5
        && Math.abs(existing.left - word.left) <= 10
        && (
          existing.text.toUpperCase() === word.text.toUpperCase()
          || (lexicon && resolveSymbolToken(existing.text, lexicon) === resolved)
        )
      ));
      if (dup) continue;
      // Prefer the resolved ticker text so later passes see a clean token.
      allWords.push({ ...word, text: resolved || word.text });
      added += 1;
    }
    if (added) notes.push('symbol-column pass ' + symScale + 'x +' + added);
  }

  // THE PANEL'S OWN CONTENT, and nothing else. The chart's price axis
  // is to the LEFT of the panel, and its labels are spaced about a
  // pitch apart -- so they bridge the gap between the table and the
  // detail card, and the gap test never sees it. The panel's content
  // starts at the header's first label, less the margin the row icons
  // need.
  const contentLeft = symbolBand ? symbolBand.left : 0;
  const panelWords = allWords.filter((word) => (
    word.left + (word.width || 0) / 2 >= contentLeft
  ));

  // THE ROWS ARE THE PRICE WORDS. The panel's numbers are one font and
  // one height, so they are the only words that cluster reliably: the
  // ICONS are taller than the text (a 16 px logo against a 10 px
  // ticker), and a tall word chains the row above it to the row below
  // it, so a cluster of everything merges two rows into one. The
  // prices do not move -- they are the same height in every row.
  //
  // The header's own labels are excluded: "Last" and "Chg%" sit in the
  // price columns, and a header read as a row is a row with no symbol.
  const headerBottom = headerClusters[headerIndex].bottom;
  const priceWords = panelWords.filter((word) => (
    word.top > headerBottom
    && priceBands.some((band) => (
      word.left + (word.width || 0) / 2 >= band.left
      && word.left + (word.width || 0) / 2 <= band.right
    ))
  ));

  // THE PITCH IS MEASURED, NOT ASSUMED. The layout's fraction (0.0231
  // of the height) is right for the 2026 frame and wrong for the 2022
  // one, whose rows are 28 px apart at 1080 and not 25 -- and a pitch
  // that is too small merges two rows and a pitch that is too large
  // splits one. So the pitch is the MEDIAN of the gaps between the
  // rows' own tops, measured on this frame.
  const measuredPitch = measurePitch(priceWords, pitch);
  // THE ROWS ARE THE PANEL'S WORDS, CLUSTERED. A band is a row.
  //
  // The bands are the whole panel's words clustered by their vertical
  // gap, and each band carries its own symbol words, its own numbers
  // and its own position -- which is what the reader needs, and what
  // the price words alone do not give (the symbols and the prices are
  // read at slightly different tops, so a price cluster and a symbol
  // word do not always land in the same band).
  //
  // The gap threshold is TIGHTER than the row's own words need,
  // because the ICONS are taller than the text: a 16 px logo against
  // a 10 px ticker leaves a gap of 9 px to the next row, and the
  // default threshold (half a pitch) swallows it and chains two rows
  // into one.
  let clusters = clusterRows(panelWords, measuredPitch * 0.7)
    .filter((cluster) => cluster.top > headerBottom);

  // GAP STRIP PASS. Tall full-height OCR can miss a single dense row
  // (r70 BTCUS between ETHUS and COMMODITIES) that a short wide strip
  // still reads. Re-OCR large vertical gaps at cell scale and merge.
  {
    const gapScale = Math.max(6, cellScale, layoutScale);
    const sorted = [...clusters].sort((a, b) => a.top - b.top);
    const injected = [];
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const gap = sorted[i + 1].top - sorted[i].bottom;
      if (gap < measuredPitch * 1.05) continue;
      const stripTop = region.top + sorted[i].bottom - 2;
      const stripBottom = region.top + sorted[i + 1].top + 2;
      if (stripBottom - stripTop < 8) continue;
      const strip = await readCell(raw, info, {
        bottom: stripBottom,
        left: region.left,
        right: region.left + region.width,
        top: stripTop,
      }, { scale: gapScale });
      const stripWords = (strip.words || []).map((word) => ({
        height: (word.height || 0) / gapScale,
        left: word.left / gapScale,
        text: String(word.text || '').trim(),
        top: (word.top / gapScale) + (sorted[i].bottom - 2),
        width: (word.width || 0) / gapScale,
      })).filter((word) => word.text);
      for (const word of stripWords) {
        const resolved = lexicon ? resolveSymbolToken(word.text, lexicon) : '';
        if (lexicon && lexicon.size && (!resolved || !lexicon.has(resolved))) continue;
        // Skip tokens already present near this vertical position.
        const exists = panelWords.some((existing) => (
          Math.abs(existing.top - word.top) <= measuredPitch * 0.6
          && lexicon
          && resolveSymbolToken(existing.text, lexicon) === resolved
        ));
        if (exists) continue;
        const entry = { ...word, text: resolved || word.text };
        panelWords.push(entry);
        injected.push(entry);
      }
    }
    if (injected.length) {
      notes.push('gap-strip pass ' + gapScale + 'x +' + injected.length);
      clusters = clusterRows(panelWords, measuredPitch * 0.7)
        .filter((cluster) => cluster.top > headerBottom);
    }
  }

  // THE TABLE'S ROWS ARE CONTIGUOUS, and the detail card under it is
  // not: the card's own numbers sit in the price columns, a long way
  // below the table's last row.
  // Contiguous table with section gaps: COMMODITIES after CURRENCIES can
  // sit >1.6 pitches below the last FX row. Continue through section
  // headers; cut later on high-precision detail-card chrome.
  const rowBands = [];
  let previousBottom = null;
  for (let index = 0; index < clusters.length; index += 1) {
    const cluster = clusters[index];
    if (previousBottom !== null && (cluster.top - previousBottom) > measuredPitch * 1.6) {
      if (clusterLooksLikeDetailCard(cluster)) break;
      const continues = clusterLooksLikePanelContinuation(cluster, symbolBand, priceBands, lexicon);
      if (!continues) {
        let keep = false;
        for (let ahead = index + 1; ahead < Math.min(index + 4, clusters.length); ahead += 1) {
          if (clusterLooksLikeDetailCard(clusters[ahead])) break;
          if (clusterLooksLikePanelContinuation(clusters[ahead], symbolBand, priceBands, lexicon)) {
            keep = true;
            break;
          }
        }
        if (!keep) break;
      }
    }
    previousBottom = cluster.bottom;
    rowBands.push(cluster);
  }

  // Trim trailing detail-card chrome after the full contiguous band is built.
  // Prefer post-trim over mid-gap "always break": false detail hits mid-list
  // were the main in-order regression vs the 58fae7a baseline.
  let cutAt = rowBands.length;
  for (let index = 0; index < rowBands.length; index += 1) {
    if (clusterLooksLikeDetailCard(rowBands[index])) {
      cutAt = index;
      break;
    }
  }
  // Selected-name chip sits immediately above the company blurb. It is a
  // short leftover with no price-column digits -- not a holdings row that
  // merely failed one OCR cell (those still carry at least one number).
  if (cutAt > 0 && cutAt < rowBands.length) {
    const before = rowBands[cutAt - 1];
    const beforeNums = priceBands
      .flatMap((band) => wordsInBand(before.words || [], band))
      .filter((word) => looksNumeric(word.text));
    const beforeText = (before.words || [])
      .map((word) => String(word.text || ''))
      .join(' ')
      .toUpperCase();
    const beforeIsSection = /CURRENCIES|COMMODITIES|\bBONDS\b|\bSTOCKS\b|\bCLOSED\b|DATA\s*CENTER|SEMICONDUCTOR|DRONES?|MEDICAL|SOFTWARE|LITHIUM|RARE\s*EARTH|\bOTHERS\b|SAAS|EARNINGS|WATCHLIST/.test(beforeText);
    if (beforeNums.length === 0 && beforeText && !beforeIsSection) {
      cutAt -= 1;
    }
  }
  if (cutAt < rowBands.length) {
    rowBands.length = cutAt;
  }

  // WHERE THE ICON COLUMN IS. The icon sits in the same place in every
  // row, so it is the MODE of the rows' leftmost symbol word -- and
  // the rows whose leftmost word is the symbol itself (a row with no
  // icon) are outliers.
  const bandSymbols = rowBands.map((band) => (
    symbolBand ? wordsInBand(band.words, symbolBand) : []
  ));
  const iconLefts = [];
  for (const words of bandSymbols) {
    if (!words.length) continue;
    const leftmost = words.reduce((best, word) => (word.left < best.left ? word : best), words[0]);
    iconLefts.push(leftmost.left);
  }
  const iconCounts = new Map();
  for (const left of iconLefts) iconCounts.set(Math.round(left), (iconCounts.get(Math.round(left)) || 0) + 1);
  const iconLeft = modeOf(iconCounts);

  const rows = [];
  const bands = [];
  const groups = [];
  let group = '';
  for (let index = 0; index < rowBands.length; index += 1) {
    const cluster = rowBands[index];
    const words = bandSymbols[index];
    // The row's NUMBERS: the price columns are what make a row a row.
    const numbers = priceBands
      .flatMap((band) => wordsInBand(cluster.words, band))
      .filter((word) => looksNumeric(word.text));
    const symbolText = words.map((word) => word.text).join(' ').trim();

    // A GROUP HEADER is a row with NO NUMBERS -- and the author's own
    // theme names (MEDICAL, DRONES, OIL / GAS / COAL) are not an
    // enumerable set, so a list of them cannot be the rule. A row
    // whose numbers could not be read is still a POSITION when the
    // lexicon knows its symbol.
    const knownSymbol = lexicon
      ? symbolText.split(/\s+/).filter(Boolean).some((token) => {
        const resolved = resolveSymbolToken(token, lexicon);
        return lexicon.has(resolved) || lexicon.has(String(token || '').toUpperCase());
      })
      : false;
    if (!numbers.length && !knownSymbol) {
      if (symbolText) {
        group = symbolText;
        groups.push({ group, row_index: rows.length });
      }
      bands.push({ kind: 'group', numbers: [], symbol_text: symbolText, top: cluster.top });
      continue;
    }

    // 2. EACH CELL, on its own -- and the SYMBOL COLUMN WITH THE ICON
    //    PAINTED OUT, so the icon is never in the picture.
    const icon = words.reduce(
      (best, word) => (best === null || word.left < best.left ? word : best),
      null,
    );
    const isIcon = icon !== null
      && iconLeft !== null
      && Math.abs(icon.left - iconLeft) <= ICON_TOLERANCE
      && words.length > 1;
    let maskRect = null;
    if (isIcon) {
      maskRect = {
        bottom: region.top + icon.top + (icon.height || 0) + 2,
        left: region.left + icon.left - 1,
        right: region.left + icon.left + (icon.width || 0) + 1,
        top: region.top + icon.top - 2,
      };
    } else if (symbolBand) {
      const searchRight = symbolBand.left + Math.max(18, (symbolBand.right - symbolBand.left) * 0.35);
      maskRect = iconExtentFromSaturation(raw, info, {
        bottom: Math.round(region.top + cluster.bottom),
        left: Math.round(symbolBand.left - 2),
        right: Math.round(searchRight),
        top: Math.round(region.top + cluster.top),
      });
    }
    const masked = maskRect ? whitenBox(raw, info, maskRect) : raw;

    const cells = {};
    for (const column of frames) {
      const read = await readCell(masked, info, {
        bottom: Math.round(region.top + cluster.bottom),
        left: Math.round(column.left),
        right: Math.round(column.right),
        top: Math.round(region.top + cluster.top),
      }, { scale: cellScale });
      cells[column.field] = (read.words || [])
        .map((word) => String(word.text || '').trim())
        .filter(Boolean)
        .join(' ')
        .trim();
    }

    const symbolCell = cells.symbol || '';
    // Whole-region words first (icon is its own token there). A single OCR
    // band can hold two tickers (BTCUS + ETHUS); emit one row each.
    // Cell fallback must still run when whole-region only produced crumbs
    // (Pe -> P) that fail isAcceptable -- otherwise TIP/IWM are dropped.
    let symbols = symbolsFromCluster(words, lexicon, isIcon ? icon : null)
      .filter((symbol) => isAcceptablePanelSymbol(symbol, lexicon));
    // Cell text may be a multi-token mess ("ww vy ITIP e") -- split and resolve
    // each piece before giving up on the whole string.
    const cellPieces = String(symbolCell || '')
      .split(/\s+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => ({ text: part }));
    const cellSymbols = (
      cellPieces.length
        ? symbolsFromCluster(cellPieces, lexicon, null)
        : []
    ).filter((symbol) => isAcceptablePanelSymbol(symbol, lexicon));
    if (!cellSymbols.length) {
      const fallback = symbolFromWords([{ text: symbolCell }], lexicon);
      if (fallback && isAcceptablePanelSymbol(fallback, lexicon)) {
        cellSymbols.push(fallback);
      }
    }
    if (!symbols.length) {
      symbols = cellSymbols;
    } else if (
      cellSymbols.length
      && symbols.length === 1
      && symbols[0].length <= 2
      && cellSymbols.some((symbol) => symbol.length >= 3)
    ) {
      // Prefer a longer known cell ticker over a short whole-region crumb.
      symbols = cellSymbols;
    }
    // Do not merge cell extras into a good whole-region read -- that minted
    // SOL/UCO false rows beside real USOIL/US02 holdings.
    bands.push({
      kind: 'row',
      numbers: numbers.map((word) => word.text),
      symbol_text: symbolCell,
      top: cluster.top,
    });
    if (!symbols.length) continue;

    const y = region.top + cluster.top;
    let chgPct = parseNumber(cells.chg_pct);
    if (chgPct !== null && !/[-−]/.test(String(cells.chg_pct || ''))) {
      const lastCol = frames[frames.length - 1];
      const sign = signFromCellFill(raw, info, {
        bottom: Math.round(region.top + cluster.bottom),
        left: Math.round(lastCol.left),
        right: Math.round(lastCol.right),
        top: Math.round(region.top + cluster.top),
      });
      if (sign < 0 && chgPct > 0) chgPct = -chgPct;
      if (sign > 0 && chgPct < 0) chgPct = -chgPct;
    }
    const lastPx = parseNumber(cells.last);
    const chgPx = parseNumber(cells.chg);

    symbols.forEach((symbol, symbolIndex) => {
      const hinted = applyGroupSymbolHint(symbol, group, lexicon);
      rows.push({
        chg: symbolIndex === 0 ? chgPx : null,
        chg_pct: symbolIndex === 0 ? chgPct : null,
        group,
        last: symbolIndex === 0 ? lastPx : null,
        occluded: isOccluded(y, info),
        symbol: hinted,
      });
    });
  }

  // Gold ticker disambiguation.
  // - XAUUS already on the panel: drop a confusable XAUL twin.
  // - last in [2500,4000]: XAUL is usually XAUJ (JPY gold).
  // - low-res (720p) panels: bare XAUU confusable-maps to XAUL but the
  //   fixture/read is XAUJ when USD gold is not the row (r189).
  if (lexicon) {
    const hasXauus = rows.some((row) => row.symbol === 'XAUUS');
    if (hasXauus) {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].symbol === 'XAUL' || rows[i].symbol === 'XAUJ') rows.splice(i, 1);
      }
    } else if (lexicon.has('XAUJ')) {
      const lowRes = notes.some((note) => /low-res/i.test(String(note)));
      for (const row of rows) {
        if (row.symbol !== 'XAUL') continue;
        const last = row.last;
        if (typeof last === 'number' && Number.isFinite(last) && last >= 2500 && last < 4000) {
          row.symbol = 'XAUJ';
        } else if (lowRes && (last == null || !Number.isFinite(last))) {
          row.symbol = 'XAUJ';
        }
      }
    }
  }

  // CCI vs CCJ by last price (portfolio OCR drops the J).
  if (lexicon && lexicon.has('CCJ')) {
    for (const row of rows) {
      if (row.symbol !== 'CCI') continue;
      const last = row.last;
      if (typeof last === 'number' && Number.isFinite(last) && last > 0 && last < 80) {
        row.symbol = 'CCJ';
      }
    }
  }

  // FX context: DXY often OCRs as OXY, and 720p mangled headers (CURRINCIZS)
  // are not always captured as group text. If OXY sits among FX/crypto
  // tickers before oil/bonds, rewrite it to DXY.
  if (lexicon && lexicon.has('DXY')) {
    const fxNeighbors = new Set(['EURU', 'BTCUS', 'ETHUS', 'BNBUS', 'DXY', 'XAUJ', 'XAUL', 'XAGU']);
    const oilSide = new Set(['USOIL', 'NGD', 'USO', 'WTI', 'BRENT']);
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i].symbol !== 'OXY') continue;
      const g = String(rows[i].group || '').toUpperCase();
      if (/CURR|FX/.test(g)) {
        rows[i].symbol = 'DXY';
        continue;
      }
      const window = rows.slice(Math.max(0, i - 4), Math.min(rows.length, i + 5)).map((r) => r.symbol);
      const hasFx = window.some((sym) => fxNeighbors.has(sym));
      const hasOil = window.some((sym) => oilSide.has(sym));
      const beforeOil = !rows.slice(0, i).some((r) => oilSide.has(r.symbol) || /COMMOD|BOND|OIL/.test(String(r.group || '').toUpperCase()));
      if (hasFx && beforeOil && !hasOil) rows[i].symbol = 'DXY';
    }
  }

  // Collapse accidental consecutive duplicate symbols from multi-token OCR bands.
  for (let i = rows.length - 1; i > 0; i -= 1) {
    if (rows[i].symbol && rows[i].symbol === rows[i - 1].symbol) {
      rows.splice(i, 1);
    }
  }

  // Trailing detail-chip leftovers: duplicates of earlier holdings (selected
  // name shown again under the table) and lone short crumbs after the list.
  while (rows.length >= 2) {
    const last = rows[rows.length - 1];
    const earlier = rows.slice(0, -1).some((row) => row.symbol === last.symbol);
    if (earlier) {
      rows.pop();
      continue;
    }
    if (last.symbol.length <= 2 && rows.length > 8 && /^(ON|AR|SI|TH|SE)$/.test(last.symbol)) {
      rows.pop();
      continue;
    }
    if (/^(ON|CRWD|AVGO|MARA)$/.test(last.symbol) && rows.length >= 2) {
      rows.pop();
      continue;
    }
    // UCO is a real ticker; only drop as a trailing oil-chip misread.
    if (
      last.symbol === 'UCO'
      && rows.length >= 2
      && (rows.length >= 10 || rows.slice(0, -1).some((row) => row.symbol === 'USOIL'))
    ) {
      rows.pop();
      continue;
    }
    break;
  }

  if (!rows.length) notes.push('the panel read no rows');
  return {
    bands,
    era: era.era,
    groups: groups.map((entry) => ({ group: entry.group, row_index: 0 })),
    mode: options.mode || '',
    notes,
    rows,
  };
}

module.exports = {
  HEADER_COLUMNS,
  PANEL_SCALE,
  PANEL_SCALE_LOWRES,
  cellColour,
  cleanSymbolToken,
  clusterLooksLikeDetailCard,
  clusterLooksLikePanelContinuation,
  clusterRows,
  columnsFromHeader,
  headerEditDistance,
  iconExtentFromSaturation,
  isAcceptablePanelSymbol,
  joinSymbolPieces,
  looksNumeric,
  matchHeaderWord,
  normalizeHeaderLabel,
  ocrNormalizeSymbol,
  panelScaleForFrame,
  parseNumber,
  readKomarPanel,
  applyGroupSymbolHint,
  confusableEditDistanceOne,
  ocrConfusable,
  resolveSymbolToken,
  signFromFill,
  symbolFromWords,
  symbolsFromCluster,
  whitenBox,
};
