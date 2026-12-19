'use strict';

const crypto = require('node:crypto');

const PARSER_VERSION = 'pavelhala-article-readings-2';

// Subjects remain source text labels. There is deliberately no proxy ticker:
// "gold", "equities" and macro subjects are not stock symbols.
const SUBJECTS = [
  { subject: 'S&P 500', subject_kind: 'index', pattern: /\bS\s*&\s*P\s*500\b/i },
  { subject: 'Bitcoin', subject_kind: 'crypto', pattern: /\b(?:Bitcoin|BTC)\b/i },
  { subject: 'Gold', subject_kind: 'commodity', pattern: /\bGold\b/i },
  { subject: 'Silver', subject_kind: 'commodity', pattern: /\bSilver\b/i },
  { subject: 'US Dollar', subject_kind: 'currency', pattern: /\b(?:U\.?S\.?\s+)?Dollar\b|\bUSD\b/i },
  { subject: 'Euro', subject_kind: 'currency', pattern: /\b(?:Euro|EUR)\b/i },
  { subject: 'VIX', subject_kind: 'volatility', pattern: /\bVIX\b|\bvolatility\b/i },
  { subject: 'Oil', subject_kind: 'commodity', pattern: /\b(?:Oil|Brent|Crude)\b/i },
  { subject: 'Rates', subject_kind: 'rates', pattern: /\b(?:rates?|yields?)\b/i },
  { subject: 'Equities', subject_kind: 'asset_class', pattern: /\b(?:equities|stocks?)\b/i },
  { subject: 'Markets', subject_kind: 'market', pattern: /\bmarkets?\b/i },
];

function sentences(text) {
  const source = String(text || '');
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    return [...segmenter.segment(source)]
      .map((part, index) => ({ text: part.segment.trim(), sentence_index: index, offset: part.index }))
      .filter((part) => part.text);
  }
  return source.split(/(?<=[.!?])\s+/)
    .map((textPart, index) => ({ text: textPart.trim(), sentence_index: index, offset: 0 }))
    .filter((part) => part.text);
}

function subjectsIn(sentence) {
  const source = String(sentence || '');
  const found = [];
  for (const item of SUBJECTS) {
    const pattern = new RegExp(item.pattern.source, 'gi');
    let match;
    while ((match = pattern.exec(source)) !== null) {
      found.push({ ...item, start: match.index, end: match.index + match[0].length });
    }
  }
  return found.sort((left, right) => left.start - right.start || left.end - right.end);
}

function explicitStance(sentence) {
  const match = /\b(?:I(?:\s+am|'m|\s+remain|\s+turned|\s+became|\s+stayed|\s+was|\s+have\s+been)|we(?:\s+are|'re|\s+remain|\s+turned|\s+became|\s+were))\s+(bullish|bearish|neutral|mixed)\s+on\b/i.exec(sentence);
  if (!match) return null;
  const verb = /\b(?:turned|became)\b/i.test(match[0]) ? 'reported'
    : /\b(?:was|were|have been)\b/i.test(match[0]) ? 'retrospective' : 'current';
  return {
    direction: match[1].toLowerCase(),
    reading_kind: 'explicit_stance',
    claim_timing: verb,
    target_start: match.index + match[0].length,
  };
}

function modelReading(sentence) {
  // Questions, conditions and near misses do not state a model result. Also
  // avoid letting a later historical signal override the nearer stated result.
  if (/\?\s*$/.test(sentence)) return null;
  if (/\b(?:close to|nearly|almost)\b[^.!?]{0,55}\b(?:neutral|(?:(?:strong|weak)\s+)?(?:buy|sell))\b/i.test(sentence)) return null;
  if (/\b(?:if|unless|provided that|assuming|in the event)\b/i.test(sentence)) return null;
  if (/\b(?:conditions?|potential|possible)\b[^.!?]{0,70}\b(?:model|signal|reading)\b/i.test(sentence)) return null;
  const match = /\b(?:final\s+|preliminary\s+)?(?:model|reading|signal|outlook)\b.{0,90}?\b(neutral|(?:(?:strong|weak)\s+)?buy|(?:(?:strong|weak)\s+)?sell)\b/i.exec(sentence)
    || /\b(?:final|preliminary)\s+(?:reading|result)\b.{0,90}?\b(neutral|(?:(?:strong|weak)\s+)?buy|(?:(?:strong|weak)\s+)?sell)\b/i.exec(sentence);
  if (!match) return null;
  const cueStart = match.index + match[0].toLowerCase().lastIndexOf(match[1].toLowerCase());
  const precedingWords = sentence.slice(Math.max(0, cueStart - 90), cueStart);
  if (/\b(?:refus(?:ed|es)|fail(?:ed|s)?|not|no|never|without|didn't|doesn't|did not|does not)\b[^.!?]{0,55}$/i.test(precedingWords)) {
    return null;
  }
  const word = match[1].toLowerCase();
  return {
    direction: word.includes('buy') ? 'bullish' : word.includes('sell') ? 'bearish' : 'neutral',
    reading_kind: 'model_reading',
    claim_timing: 'reported',
    cue_start: match.index,
    cue_end: match.index + match[0].length,
  };
}

function forecastReading(sentence) {
  if (/\?\s*$/.test(sentence)) return null;
  const bullishPatterns = [
    /\b(?:conditions are ripe for|ripe for|ready for|ready to)\b.{0,90}\b(?:rally|breakout|break out|bounce|recovery|recover|rise|advance|move higher)\b/i,
    /\b(?:will|would|could|may|might|should|likely to|expected to|expect to)\s+(?:continue to\s+)?(?:rally|break out|breakout|bounce|recover|recovery|rise|advance|outperform|move higher|strengthen|soar)\b/i,
    /\bmost likely scenario\b.{0,70}\b(?:bounce|rally|recovery|rise)\b/i,
  ];
  const bearishPatterns = [
    /\b(?:will|would|could|may|might|should|likely to|expected to|expect to)\s+(?:continue to\s+)?(?:tank|crash|fall|drop|decline|correct|sell off|weaken|move lower)\b/i,
    /\b(?:expect|expected|anticipate|anticipating)\s+(?:a\s+)?(?:correction|sell[- ]?off|crash|decline|drop)\b/i,
    /\b(?:close|near|approaching|dangerously close)\b.{0,55}\b(?:correction|sell[- ]?off|crash|decline)\b/i,
    /\b(?:risk|threat)\s+of\b.{0,45}\b(?:correction|sell[- ]?off|crash|decline|drop)\b/i,
  ];
  const firstMatch = (patterns) => {
    for (const pattern of patterns) {
      const match = pattern.exec(sentence);
      if (match) return match;
    }
    return null;
  };
  const positive = firstMatch(bullishPatterns);
  const negative = firstMatch(bearishPatterns);
  if (Boolean(positive) === Boolean(negative)) return null;
  const match = positive || negative;
  return {
    direction: positive ? 'bullish' : 'bearish',
    reading_kind: /\b(?:close|near|approaching|dangerously close|risk|threat)\b/i.test(match[0])
      ? 'risk_assessment' : 'forecast',
    claim_timing: /\b(?:if|unless|provided that|in case)\b/i.test(sentence)
      ? 'conditional' : 'forward',
    cue_start: match.index,
    cue_end: match.index + match[0].length,
  };
}

function relevantSubjects(sentence, disposition) {
  if (Number.isInteger(disposition.target_start)) {
    let target = sentence.slice(disposition.target_start);
    const stop = /[,;]|\b(?:but|whereas|although|though|while)\b|\b(?:in|over|for)\s+(?:the\s+)?(?:short|medium|long)\s+term\b/i.exec(target);
    if (stop) target = target.slice(0, stop.index);
    return uniqueSubjects(subjectsIn(target));
  }
  const matches = subjectsIn(sentence);
  const preceding = matches.filter((item) => item.end <= disposition.cue_start);
  const overlapping = matches.filter((item) => item.start < disposition.cue_end && item.end > disposition.cue_start);
  const following = matches.filter((item) => item.start >= disposition.cue_end);
  const selected = preceding.length ? preceding[preceding.length - 1] : overlapping[0] || following[0];
  return selected ? [selected] : [];
}

function uniqueSubjects(items) {
  return [...new Map(items.map((item) => [item.subject, item])).values()];
}

function horizonIn(sentence) {
  const match = /\b(?:in|for|over|during)\s+(?:the\s+)?(?:short|medium|long)\s+term\b|\b(?:next|coming)\s+(?:\d+\s+)?(?:days?|weeks?|months?|quarters?)\b/i.exec(sentence);
  return match ? match[0] : '';
}

function readingKey(articleId, sentenceIndex, subject, direction, kind) {
  return crypto.createHash('sha256')
    .update([articleId, sentenceIndex, subject, direction, kind].join('\0'), 'utf8')
    .digest('hex');
}

/** Extract high-confidence, non-ticker market readings with exact evidence. */
function extractArticleReadings(article) {
  const articleId = String(article && article.article_id || '');
  const date = String(article && article.date || '');
  const output = [];
  for (const part of sentences(article && article.public_text)) {
    const disposition = explicitStance(part.text) || modelReading(part.text) || forecastReading(part.text);
    if (!disposition) continue;
    const subjects = relevantSubjects(part.text, disposition);
    if (!subjects.length) continue;
    const horizon = horizonIn(part.text);
    for (const item of subjects) {
      output.push({
        reading_key: readingKey(articleId, part.sentence_index, item.subject, disposition.direction, disposition.reading_kind),
        article_id: articleId,
        article_date: date,
        sentence_index: part.sentence_index,
        subject: item.subject,
        subject_kind: item.subject_kind,
        direction: disposition.direction,
        reading_kind: disposition.reading_kind,
        claim_timing: disposition.claim_timing,
        horizon_text: horizon,
        evidence_text: part.text,
        parser_version: PARSER_VERSION,
      });
    }
  }
  return output;
}

module.exports = {
  PARSER_VERSION,
  SUBJECTS,
  extractArticleReadings,
  forecastReading,
  modelReading,
  sentences,
  subjectsIn,
};
