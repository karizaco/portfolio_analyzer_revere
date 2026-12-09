'use strict';

/**
 * Link setup posts into a lifecycle via reply/quote chains (Phase 8).
 */

const PARSER_VERSION = 'x-setup-life-3';

const STATE_CUES = [
  { state: 'triggered', re: /\b(?:triggered|filled|in\s+at|entered|working)\b/i },
  { state: 'stopped', re: /\b(?:stopped\s+out|stop\s+hit|invalidated)\b/i },
  { state: 'target', re: /\b(?:target\s+hit|took\s+profit|tp\s+hit|full\s+target)\b/i },
  { state: 'cancelled', re: /\b(?:cancelled|canceled|scratch|pass(?:ed)?\s+on|no\s+trigger)\b/i },
  { state: 'updated', re: /\b(?:update|moved\s+stop|trail(?:ing)?|add(?:ed)?)\b/i },
];

function stateFromText(text) {
  const source = String(text || '');
  const events = [];
  for (const row of STATE_CUES) {
    const flags = `${row.re.flags.replace(/g/g, '')}g`;
    const regex = new RegExp(row.re.source, flags);
    let match;
    while ((match = regex.exec(source)) !== null) {
      if (!isNegatedStateCue(source, match.index)) {
        events.push({ state: row.state, index: match.index, end: match.index + match[0].length });
      }
    }
  }
  events.sort((a, b) => b.index - a.index || b.end - a.end);
  return events.length ? events[0].state : 'open';
}

function isNegatedStateCue(text, index) {
  const before = String(text || '').slice(Math.max(0, index - 60), index);
  const boundary = /(?:[.!?;\n]|[,;]\s+(?:but|and|so|then|although|while)\b)/ig;
  let clauseStart = 0;
  let match;
  while ((match = boundary.exec(before)) !== null) clauseStart = match.index + match[0].length;
  const prefix = before.slice(clauseStart);
  if (/\bnot\s+only\b/i.test(prefix)) return false;
  return /\b(?:not|never|no\s+longer|didn't|did\s+not|wasn't|was\s+not|isn't|is\s+not|hasn't|has\s+not|haven't|have\s+not)\b(?:\s+\w+){0,3}\s*$/i.test(prefix);
}

/**
 * @param {object[]} setups - from extractSetupsFromPosts
 * @param {object[]} posts - raw posts with reply_to_post_id / quoted_post_id
 * @returns {object[]} setups with lifecycle fields
 */
function linkSetupLifecycles(setups, posts = []) {
  // Callers may load newest-first for display or pagination. Lifecycle
  // transitions must always be applied oldest-first.
  const orderedPosts = [...(posts || [])].sort((a, b) => (
    postTime(a).localeCompare(postTime(b))
      || String(a.id || a.post_id || '').localeCompare(String(b.id || b.post_id || ''))
  ));
  const byId = new Map(orderedPosts.map((p) => [String(p.id || p.post_id || ''), p]));
  const setupById = new Map();
  for (const setup of setups || []) {
    const rootId = String(setup.post_id || '');
    if (!setupById.has(rootId)) setupById.set(rootId, []);
    setupById.get(rootId).push({
      ...setup,
      history: [{ state: setup.state || 'open', post_id: setup.post_id, as_of_date: setup.as_of_date }],
    });
  }

  for (const post of orderedPosts) {
    const setupId = setupAncestorId(post, byId, setupById);
    if (!setupId) continue;
    const text = String(post.text || post.full_text || '');
    const state = stateFromText(text);
    // A reply in the setup thread is not necessarily a lifecycle update.
    if (state === 'open') continue;
    const date = String(post.created_at || post.posted_at || '').slice(0, 10);
    const rootSetups = setupById.get(setupId) || [];
    const targets = rootSetups.length > 1
      ? rootSetups.filter((setup) => mentionsTicker(text, setup.ticker))
      : rootSetups;
    // A generic reply cannot safely update one of several ideas in the same
    // root post. Require a ticker reference to avoid attaching it arbitrarily.
    if (!targets.length) continue;
    for (const setup of targets) {
      setup.history.push({ state, post_id: String(post.id || post.post_id || ''), as_of_date: date, evidence_text: text.slice(0, 160) });
      setup.state = state;
      setup.final_state = state;
      setup.updated_at = date;
      if (state === 'triggered' && !setup.triggered_at) setup.triggered_at = date;
      if (state === 'stopped' || state === 'target' || state === 'cancelled') {
        setup.closed_at = date;
      } else if (state === 'triggered' && setup.closed_at) {
        // A later explicit trigger starts a new cycle on this setup thread.
        setup.closed_at = '';
      }
    }
  }

  return [...setupById.values()].flat().map((s) => ({
    ...s,
    final_state: s.final_state || s.state || 'open',
    parser_version: PARSER_VERSION,
  }));
}

function mentionsTicker(text, ticker) {
  const escaped = String(ticker || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escaped ? new RegExp(`(?:\\$|\\b)${escaped}\\b`, 'i').test(String(text || '')) : false;
}

function postTime(post) {
  return String((post && (post.created_at || post.posted_at)) || '');
}

function parentPostId(post) {
  return String((post && (post.reply_to_post_id || post.in_reply_to_post_id || post.quoted_post_id)) || '');
}

/** Follow replies/quotes through intermediate posts to the setup root. */
function setupAncestorId(post, byId, setupById) {
  let parentId = parentPostId(post);
  const seen = new Set();
  while (parentId && !seen.has(parentId)) {
    if (setupById.has(parentId)) return parentId;
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) return '';
    parentId = parentPostId(parent);
  }
  return '';
}

module.exports = {
  PARSER_VERSION,
  linkSetupLifecycles,
  stateFromText,
};
