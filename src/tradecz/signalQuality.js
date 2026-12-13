'use strict';

/**
 * TradeCZ / Plecháč long-form Czech: is this evidence a PERSONAL call?
 *
 * WHY THIS EXISTS
 *
 * The shared Czech extractor (src/sevcik/signalExtractor.js) was written
 * for Sevcik's daily stream language -- short windows where a ticker and
 * a verb usually mean the speaker's own trade. TradeCZ is a long-form
 * podcast: the host narrates what *other people* bought, what smart
 * money screens show, and what the community is doing. Measured on a
 * 50-row stratified sample (2026-12-08), most emitted "signals" were not
 * personal calls. See data/tradecz_signal_audit.json and
 * docs/tradecz-quality-and-catalog.md.
 *
 * WHAT COUNTS AS A PERSONAL CALL
 *
 * First-person Czech about the host's own book or intent near the ticker:
 * "mám v portfoliu", "dokoupím", "bych si koupil", "osobně nakupuju".
 *
 * WHAT DOES NOT
 *
 *   * Named third parties (Buffett, Pelosi, GMZach, Steven Smart, ...)
 *   * Community / smart-money screens ("komunita nakupuje", "smart money")
 *   * Pure narrative (product sales, sector monologue, game releases)
 *   * Wrong-ticker OCR (RNA for a Bitcoin exchange rant, ...)
 *
 * The classifier is conservative: ambiguous evidence is NOT personal.
 * A false negative is cheaper than a false independent vote in consensus.
 */

/** claim_kind values this source may write; consensus keeps only personal. */
const PERSONAL_KINDS = new Set(['forward', 'retrospective']);
const NON_PERSONAL_KINDS = new Set([
  'other_person',
  'screen',
  'narrative',
  'false_positive',
  'ambiguous',
]);

/**
 * Third-party / screen phrasing. Czech + a few English proper names that
 * show up in the TradeCZ corpus.
 */
const OTHER_PERSON_PATTERNS = [
  /\bkomunita\s+nakupuj/i,
  /\bkomunita\s+prodáv/i,
  /\bsmart\s*money\b/i,
  /\bsmarty\s+prodáv/i,
  /\binsider/i,
  /\bprodával(?:a|i|y)?\b/i,
  /\bkupuje\s+[A-ZÁÉÍÓÚÝŽČŘŠĎŤŇ]/u, // "CSG kupuje Semotan" style is inverted; also:
  /\b(?:buffett|buffet|pelosi|pelosiv|gmzach|steven\s+smart|christopher\s+davis|michael\s+berry|tim\s+cook)\b/i,
  /\bchce\s+shortovat\b/i,
  /\bvšichni\s+chtěli\s+shortovat\b/i,
  /\bněkdo\s+ztrácí\b/i,
  /\btop\s+prodeje\b/i,
  /\btop\s+změny\b/i,
  /\bveřejných\s+portfoli/i,
  /\bsází\s+na\b/i,
];

const SCREEN_PATTERNS = [
  /\b750\s+veřejných\s+portfoli/i,
  /\bproj(?:e|i)\s+si\s+ostatní\s+portfolia/i,
  /\bukážeme\s+od\s+toho\s+low\b/i,
  /\bv\s+rámci\s+toho\s+profesionálního\b/i,
];

const PERSONAL_PATTERNS = [
  /\bjá\s+(?:jsem\s+)?(?:si\s+)?(?:koupil|nakoupil|dokoupil|přikoupil|prodal|zkrátil)/i,
  /\bjá\s+(?:osobně\s+)?(?:nakupuj|dokupuj|prodáv|držím|mám)/i,
  /\bosobně\s+(?:nakupuj|zvažuj|dokoup)/i,
  /\bmám(?:a)?\s+(?:ho|ji|to|je)?\s*(?:v\s+)?portfoli/i,
  /\bmám\s+[A-Za-z][A-Za-z0-9.-]{0,11}\s+v\s+portfoli/i,
  /\bv\s+(?:mém|svým|svém)\s+(?:risky\s+)?portfoli/i,
  /\bsoučástí\s+toho\s+mého\b/i,
  /\bbych\s+si\s+(?:dokoupil|koupil|přikoupil|přidal)/i,
  /\bdokoupím\s+si\b/i,
  /\bdokoupil(?:a)?\s+(?:jsem\s+)?(?:si\s+)?/i,
  /\bpřikoupil(?:a)?\s+(?:jsem\s+)?/i,
  /\bdo\s+(?:risky\s+)?portfolia\b/i,
  /\bmám\s+nakoupeno\b/i,
  /\bdržím\s+to,\s+co\b/i,
  /\bněco\s+málo\s+mám\b/i,
  /\bnemám\s+(?:ani\s+)?[A-Za-z]/i, // "nemám ani Mastercard" is personal (absence)
  /\bsi\s+ji\s+přidám\b/i,
  /\bjsem\s+sahal\b/i,
  /\bjsem\s+koupil\b/i,
];

const NARRATIVE_PATTERNS = [
  /\bforward\s*p\s*\/?\s*e\b/i,
  /\bvaluace\b/i,
  /\bhra\s+vyjde\b/i,
  /\bplaystation\b/i,
  /\bhumanoid/i,
  /\bprodej\s+samotné\s+elektroniky\b/i,
  /\bsměnárna\b/i,
  /\bnakoupit\s+i\s+ten\s+bitcoin\b/i,
  /\bparamount|hulu|hbo\b/i,
];

/**
 * Classify one evidence string.
 *
 * @param {string} evidence
 * @param {{ ticker?: string, action?: string, bias?: string }} [meta]
 * @returns {{ kind: string, reason: string, personal: boolean }}
 */
function classifyTradeczEvidence(evidence, meta = {}) {
  const text = String(evidence || '');
  if (!text.trim()) {
    return { kind: 'false_positive', reason: 'empty evidence', personal: false };
  }

  for (const re of OTHER_PERSON_PATTERNS) {
    if (re.test(text)) {
      return { kind: 'other_person', reason: `matched ${re}`, personal: false };
    }
  }
  for (const re of SCREEN_PATTERNS) {
    if (re.test(text)) {
      return { kind: 'screen', reason: `matched ${re}`, personal: false };
    }
  }

  let personalHit = '';
  for (const re of PERSONAL_PATTERNS) {
    if (re.test(text)) {
      personalHit = String(re);
      break;
    }
  }

  // Valuation / avoid language with a bullish label is often inverted.
  if (personalHit && /\bnedokážu\b.*\bvyplatilo\s+kupovat\b/i.test(text)) {
    return { kind: 'ambiguous', reason: 'personal avoid language vs buy label', personal: false };
  }
  if (personalHit && /\bbudu\s+(?:se\s+)?vyhýbat\b/i.test(text)) {
    return { kind: 'ambiguous', reason: 'personal avoidance', personal: false };
  }

  if (personalHit) {
    // Absence statements are personal facts but not consensus buys.
    if (/\bnemám\s+(?:ani\s+)?/i.test(text) && (meta.bias === 'bullish' || meta.action === 'buy')) {
      return { kind: 'ambiguous', reason: 'personal absence tagged as buy', personal: false };
    }
    const kind = /\bměl|byl|jsem\s+(?:byl|měl)|včera|už\s+jsem/i.test(text)
      ? 'retrospective'
      : 'forward';
    return { kind, reason: `personal ${personalHit}`, personal: true };
  }

  for (const re of NARRATIVE_PATTERNS) {
    if (re.test(text)) {
      return { kind: 'narrative', reason: `matched ${re}`, personal: false };
    }
  }

  // Short third-person past without já.
  if (/\b(?:nakoupil|koupil|prodal|dokoupil)\b/i.test(text) && !/\bjá\b/i.test(text)) {
    return { kind: 'other_person', reason: 'third-person trade verb without já', personal: false };
  }

  return { kind: 'ambiguous', reason: 'no personal anchor', personal: false };
}

/**
 * Rewrite a signal's claim_kind from TradeCZ evidence.
 *
 * Personal calls keep forward/retrospective. Everything else is tagged so
 * consensus can exclude it while the ledger still stores the row.
 *
 * @param {object} signal
 * @returns {object}
 */
function applyTradeczQuality(signal) {
  const verdict = classifyTradeczEvidence(signal.evidence_text || signal.evidence || '', {
    ticker: signal.ticker,
    action: signal.action,
    bias: signal.bias,
  });
  if (verdict.personal) {
    // Keep extractor claim_kind if already retrospective/forward.
    const kind = signal.claim_kind === 'retrospective' ? 'retrospective' : (verdict.kind === 'retrospective' ? 'retrospective' : 'forward');
    return { ...signal, claim_kind: kind, quality_reason: verdict.reason };
  }
  return {
    ...signal,
    claim_kind: verdict.kind,
    quality_reason: verdict.reason,
    // Non-personal rows must not look "decisive" via a clean side alone.
    // Direction stays for debugging; consensus filters on claim_kind.
  };
}

/**
 * This source's own words for the ledger's shared vocabulary.
 *
 * The five long-form quality tags all mean the same thing to the ledger:
 * this is NOT the host's own call. They keep their own word in
 * `source_claim_kind`, and they map to `attributed`, which is not scored.
 *
 * @type {Record<string, string>}
 */
const CLAIM_KIND_MAP = {
  forward: 'forward',
  retrospective: 'retrospective',
  other_person: 'attributed',
  screen: 'attributed',
  narrative: 'attributed',
  false_positive: 'attributed',
  ambiguous: 'attributed',
};

module.exports = {
  CLAIM_KIND_MAP,
  classifyTradeczEvidence,
  applyTradeczQuality,
  PERSONAL_KINDS,
  NON_PERSONAL_KINDS,
};
