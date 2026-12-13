'use strict';

/**
 * Text claims from X posts (Phase 6 of docs/x-source-plan.md).
 *
 * Runs the shared English signal extractor (src/sevcik/signalExtractor.js)
 * over each post's text as a single synthetic transcript segment. Same
 * engine Benzinga/T3Live use; this module does not change shared vocabulary.
 *
 * Pure: no network, no database. Persistence is the CLI's job.
 */

const { extractSignals } = require('../sevcik/signalExtractor');

// 2 (2026-12-13): the shared engine's two changes -- a stated certainty is
// not a direction, and a role keyword governs the current-price marker.
const PARSER_VERSION = 'x-claims-2';

/**
 * @param {object} post
 * @param {object} options
 * @param {Set<string>} options.lexicon
 * @param {Set<string>} [options.symbolStoplist]
 * @param {Function} [options.nameFinderFn]
 * @param {string} [options.handle]
 * @returns {object[]}
 */
function extractClaimsFromPost(post, options = {}) {
  const text = String(
    (post && (post.text || post.full_text || post.body || post.content)) || ''
  ).trim();
  if (!text) return [];
  const lexicon = options.lexicon instanceof Set
    ? options.lexicon
    : new Set(options.lexicon || []);
  if (!lexicon.size) return [];

  const segments = [{ start_sec: 0, end_sec: 0, text, confidence: null }];
  const signals = extractSignals({
    segments,
    lexicon,
    videoId: String((post && (post.id || post.post_id)) || ''),
    symbolStoplist: options.symbolStoplist,
    nameFinderFn: options.nameFinderFn,
    confirmedSymbols: options.confirmedSymbols,
  }) || [];

  const postedAt = (post && (post.created_at || post.posted_at || post.createdAt)) || '';
  const postId = String((post && (post.id || post.post_id || post.postId)) || '');
  const handle = (post && (post.handle || post.author_handle || post.username)) || options.handle || '';

  return signals
    .filter((signal) => signal && (signal.ticker || signal.symbol))
    .filter((signal) => {
      const bias = signal.bias || '';
      return bias && bias !== 'neutral';
    })
    .map((signal, index) => ({
      parser_version: PARSER_VERSION,
      source: 'x',
      handle,
      post_id: postId,
      posted_at: postedAt,
      as_of_date: String(postedAt).slice(0, 10),
      ticker: signal.ticker || signal.symbol || '',
      bias: signal.bias || '',
      action: signal.action || '',
      confidence: signal.confidence != null ? signal.confidence : 'medium',
      claim_kind: signal.claim_kind || 'forward',
      evidence_text: signal.evidence_text || text.slice(0, 280),
      evidence_index: index,
      start_sec: signal.start_sec != null ? signal.start_sec : 0,
      end_sec: signal.end_sec != null ? signal.end_sec : 0,
    }));
}

function extractClaimsFromPosts(posts, options = {}) {
  const out = [];
  for (const post of posts || []) out.push(...extractClaimsFromPost(post, options));
  return out;
}

module.exports = {
  PARSER_VERSION,
  extractClaimsFromPost,
  extractClaimsFromPosts,
};
