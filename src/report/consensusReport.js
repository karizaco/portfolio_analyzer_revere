'use strict';

// The consensus dashboard.
//
// One self-contained HTML file, no CDN and no fetched script, for the same
// reason the other source reports are: a dashboard that needs a network
// renders blank offline, and the point of one is that it can be opened.
//
// It answers the questions the ledger exists to answer:
//
//   does the consensus beat the index   the verdict, with n and the SPY
//                                       baseline beside it, and the same
//                                       verdict with the transcript family
//                                       removed -- because most of the
//                                       consensus IS the transcript family
//   who agreed                          every cluster, with the families
//                                       that made it and the evidence
//                                       pointer of each member
//   where they disagree                 the tickers where independent
//                                       families took opposite sides
//                                       inside the window

const { SOURCE_SHELL_CSS, renderCoverage, renderSourceHeader } = require('./sourceDashboardShell');

/**
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function pct(value) {
  if (value === null || value === undefined) return '&mdash;';
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${(parsed * 100).toFixed(1)}%` : '&mdash;';
}

const CSS = `
  .cs-verdict { border:1px solid var(--rule); background:var(--panel); padding:1.1rem 1.3rem; margin:1.2rem 0; }
  .cs-verdict h3 { margin:.2rem 0 .6rem; font-size:1.05rem; }
  .cs-verdict .cs-tag { display:inline-block; border:1px solid var(--rule); padding:.15rem .5rem; font:700 .68rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .cs-verdict .cs-tag.cs-edge { border-color:#2f6b46; color:#2f6b46; }
  .cs-verdict .cs-tag.cs-neg { border-color:#a84234; color:#a84234; }
  .cs-verdict .cs-tag.cs-flat { border-color:#8c6c31; color:#8c6c31; }
  .cs-tables { width:100%; border-collapse:collapse; font-size:.86rem; }
  .cs-tables th, .cs-tables td { text-align:left; padding:.5rem .6rem; border-bottom:1px solid var(--rule); vertical-align:top; }
  .cs-tables th { color:var(--muted); font:700 .66rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .cs-tables td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .cs-evidence { margin:0; white-space:pre-wrap; font-size:.82rem; color:var(--muted); }
  .cs-evidence summary { cursor:pointer; color:var(--ink); }
  .cs-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px; background:var(--rule); border:1px solid var(--rule); margin:1rem 0; }
  .cs-stat { background:var(--panel); padding:.9rem; }
  .cs-stat span { display:block; color:var(--muted); font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .cs-stat strong { font-size:1.6rem; font-variant-numeric:tabular-nums; }
  .cs-stat small { color:var(--muted); font-size:.7rem; display:block; }
  .cs-bull { color:#2f6b46; } .cs-bear { color:#a84234; }
`;

/**
 * The headline: the consensus against the index.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderVerdict(payload) {
  const outcome = payload.outcome || {};
  const verdict = outcome.verdict_1m || outcome.verdict_1w || 'not scored';
  const kind = verdict.includes('negative') ? 'cs-neg' : (verdict.includes('edge') ? 'cs-edge' : 'cs-flat');
  const without = outcome.without_transcript || {};
  return `<div class="cs-verdict">
    <h3>Does the consensus beat the index?</h3>
    <p><span class="cs-tag ${kind}">${escapeHtml(verdict)}</span></p>
    <p class="cs-tables" style="display:block">
      <span style="color:var(--muted)">n ${escapeHtml(outcome.n || 0)} signals &middot;
      hit rate 1w <strong>${pct(outcome.hit_rate_1w)}</strong> &middot; 1m <strong>${pct(outcome.hit_rate_1m)}</strong>
      &middot; the same call on SPY 1w <strong>${pct(outcome.baseline_1w)}</strong> &middot; 1m <strong>${pct(outcome.baseline_1m)}</strong></span>
    </p>
    <p style="color:var(--muted);max-width:52rem">Without the transcript family, which takes part in most of the clusters:
      <strong>n ${escapeHtml(without.n || 0)}</strong>, hit rate 1w <strong>${pct(without.hit_rate_1w)}</strong>,
      the same call on SPY <strong>${pct(without.baseline_1w)}</strong>,
      verdict <strong>${escapeHtml(without.verdict || 'not scored')}</strong>.</p>
  </div>`;
}

/**
 * The overview numbers.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderStats(payload) {
  const stats = payload.stats || {};
  const cells = [
    ['Signals', stats.signals, ''],
    ['Tickers', stats.tickers, ''],
    ['Families', stats.families, 'independent voices'],
    ['With a conflict', stats.conflicts, 'families disagreed inside the window'],
    ['Bullish', stats.bullish, ''],
    ['Bearish', stats.bearish, ''],
  ];
  return `<div class="cs-stats">${cells.map(([label, value, note]) => `<div class="cs-stat"><span>${escapeHtml(label)}</span><strong>${Number(value || 0).toLocaleString('en-US')}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ''}</div>`).join('')}</div>`;
}

/**
 * Which families actually take part, and how often.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderFamilies(payload) {
  const rows = (payload.families || []).map((family) => `
    <tr><td><strong>${escapeHtml(family.family)}</strong>
      <div style="color:var(--muted);font-size:.76rem">${escapeHtml(family.label || '')}</div></td>
      <td class="num">${Number(family.signals || 0)}</td>
      <td class="num">${Number(family.share || 0)}%</td>
      <td style="color:var(--muted);font-size:.78rem">${escapeHtml(family.reason || '')}</td></tr>`).join('');
  if (!rows) return '<p>No family has taken part yet.</p>';
  return `<table class="cs-tables"><thead><tr><th>Family</th><th>Signals</th><th>Share</th><th>Why it is one family</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * Every cluster, with the sources that made it.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderSignals(payload) {
  const rows = (payload.signals || []).map((signal) => `
    <tr>
      <td class="num">${escapeHtml(signal.signal_date || '')}</td>
      <td><strong>${escapeHtml(signal.ticker)}</strong></td>
      <td class="${signal.direction === 'bullish' ? 'cs-bull' : 'cs-bear'}">${escapeHtml(signal.direction || '')}</td>
      <td class="num">${Number(signal.family_count || 0)}</td>
      <td class="num">${Number(signal.source_count || 0)}</td>
      <td class="num">${Number(signal.conflicting_families || 0)}</td>
      <td>${(signal.members || []).map((member) => `<div style="font-size:.78rem"><strong>${escapeHtml(member.source_family)}</strong> &middot; ${escapeHtml(member.source_id)}
        <span style="color:var(--muted)">${escapeHtml(member.call_date || '')}</span></div>`).join('')}</td>
    </tr>`).join('');
  if (!rows) return '<p>No consensus has been built yet.</p>';
  return `<table class="cs-tables"><thead><tr><th>Date</th><th>Instrument</th><th>Side</th><th>Families</th><th>Sources</th><th>Against</th><th>Who</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The tickers where independent families disagreed.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderConflicts(payload) {
  const rows = (payload.conflicts || []).map((row) => `
    <tr><td><strong>${escapeHtml(row.ticker)}</strong></td>
      <td class="num">${escapeHtml(row.signal_date || '')}</td>
      <td class="${row.direction === 'bullish' ? 'cs-bull' : 'cs-bear'}">${escapeHtml(row.direction || '')}</td>
      <td class="num">${Number(row.conflicting_families || 0)}</td>
      <td>${escapeHtml(row.against || '')}</td></tr>`).join('');
  if (!rows) return '<p>No cluster had a conflict inside the window.</p>';
  return `<table class="cs-tables"><thead><tr><th>Instrument</th><th>Date</th><th>Consensus side</th><th>Against</th><th>Families that disagreed</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The whole page.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderConsensusReport(payload) {
  const source = payload.source || {};
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Cross-source consensus</title>
<style>${CSS}\n${SOURCE_SHELL_CSS}</style></head><body style="--source-accent:#2f6b8f">
${renderSourceHeader(source)}
<nav class="source-nav" aria-label="Source dashboard views"><a href="#activity">Activity</a><a href="#signals">Clusters</a><a href="#conflicts">Conflicts</a><a href="#families">Families</a><a href="#coverage">Coverage</a></nav>
<div id="activity" class="source-section">
${renderVerdict(payload)}
${renderStats(payload)}
<h2 id="families">Which families took part, and why each is one family</h2>
${renderFamilies(payload)}
<h2 id="signals">Every cluster</h2>
${renderSignals(payload)}
<h2 id="conflicts">Where independent families disagreed</h2>
${renderConflicts(payload)}
${renderCoverage(payload.coverage || [])}
</div>
</body></html>`;
}

module.exports = {
  renderConsensusReport,
};
