'use strict';

/**
 * Link setup posts into a lifecycle via reply/quote chains (Phase 8).
 */

const PARSER_VERSION = 'x-setup-life-1';

const STATE_CUES = [
  { state: 'triggered', re: /\b(?:triggered|filled|in\s+at|entered|working)\b/i },
  { state: 'stopped', re: /\b(?:stopped\s+out|stop\s+hit|invalidated)\b/i },
  { state: 'target', re: /\b(?:target\s+hit|took\s+profit|tp\s+hit|full\s+target)\b/i },
  { state: 'cancelled', re: /\b(?:cancelled|canceled|scratch|pass(?:ed)?\s+on|no\s+trigger)\b/i },
  { state: 'updated', re: /\b(?:update|moved\s+stop|trail(?:ing)?|add(?:ed)?)\b/i },
];

function stateFromText(text) {
  for (const row of STATE_CUES) {
    if (row.re.test(text)) return row.state;
  }
  return 'open';
}

/**
 * @param {object[]} setups - from extractSetupsFromPosts
 * @param {object[]} posts - raw posts with reply_to_post_id / quoted_post_id
 * @returns {object[]} setups with lifecycle fields
 */
function linkSetupLifecycles(setups, posts = []) {
  const byId = new Map((posts || []).map((p) => [String(p.id || p.post_id || ''), p]));
  const setupById = new Map((setups || []).map((s) => [String(s.post_id), { ...s, history: [{ state: s.state || 'open', post_id: s.post_id, as_of_date: s.as_of_date }] }]));

  for (const post of posts || []) {
    const parentId = String(post.reply_to_post_id || post.in_reply_to_post_id || post.quoted_post_id || '');
    if (!parentId || !setupById.has(parentId)) continue;
    const text = String(post.text || post.full_text || '');
    const state = stateFromText(text);
    const setup = setupById.get(parentId);
    const date = String(post.created_at || post.posted_at || '').slice(0, 10);
    setup.history.push({ state, post_id: String(post.id || post.post_id || ''), as_of_date: date, evidence_text: text.slice(0, 160) });
    setup.state = state;
    setup.final_state = state;
    setup.updated_at = date;
    if (state === 'triggered' && !setup.triggered_at) setup.triggered_at = date;
    if (state === 'stopped' || state === 'target' || state === 'cancelled') {
      setup.closed_at = date;
    }
  }

  return [...setupById.values()].map((s) => ({
    ...s,
    final_state: s.final_state || s.state || 'open',
    parser_version: PARSER_VERSION,
  }));
}

module.exports = {
  PARSER_VERSION,
  linkSetupLifecycles,
  stateFromText,
};
