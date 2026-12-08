'use strict';

// The eToro copy-traders dashboard.
//
// One self-contained HTML file, no CDN and no fetched script, for the same
// reason the other source reports are: a dashboard that needs a network
// renders blank offline, and the point of one is that it can be opened.
//
// It answers the questions this source raises:
//
//   who these people are      the traders, their country, and whether the
//                             platform verifies them
//   what they claim           the theses each trader publishes about their
//                             own strategy -- the instrument, the side, the
//                             YEAR, and the trader's own sentence
//   what they hold            the positions, when the session has been
//                             taken
//   what is missing           the coverage funnel, with a reason for every
//                             stage that is not complete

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
  if (!Number.isFinite(parsed)) return '&mdash;';
  return `${(parsed * 100).toFixed(0)}%`;
}

const CSS = `
  .ct-tables { width:100%; border-collapse:collapse; font-size:.86rem; }
  .ct-tables th, .ct-tables td { text-align:left; padding:.5rem .6rem; border-bottom:1px solid var(--rule); vertical-align:top; }
  .ct-tables th { color:var(--muted); font:700 .66rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .ct-tables td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .ct-evidence { margin:0; white-space:pre-wrap; font-size:.82rem; color:var(--muted); }
  .ct-evidence summary { cursor:pointer; color:var(--ink); }
  .ct-about { white-space:pre-wrap; font-size:.84rem; color:var(--muted); max-width:46rem; }
  .ct-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px; background:var(--rule); border:1px solid var(--rule); margin:1rem 0; }
  .ct-stat { background:var(--panel); padding:.9rem; }
  .ct-stat span { display:block; color:var(--muted); font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .ct-stat strong { font-size:1.6rem; font-variant-numeric:tabular-nums; }
`;

/**
 * The overview numbers.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderStats(payload) {
  const stats = payload.stats || {};
  const cells = [
    ['Traders', stats.traders],
    ['With theses', stats.withTheses],
    ['Claims', stats.claims],
    ['Instruments', stats.tickers],
    ['Positions', stats.positions],
  ];
  return `<div class="ct-stats">${cells.map(([label, value]) => `<div class="ct-stat"><span>${escapeHtml(label)}</span><strong>${Number(value || 0).toLocaleString('en-US')}</strong></div>`).join('')}</div>`;
}

/**
 * The traders.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderAccounts(payload) {
  const rows = (payload.accounts || []).map((account) => `
    <tr>
      <td><a href="${escapeHtml(account.profile_url)}" target="_blank" rel="noopener"><strong>${escapeHtml(account.display_name || account.username)}</strong></a>
        <div style="color:var(--muted);font-size:.76rem">${escapeHtml(account.username)}</div></td>
      <td>${account.verified ? 'verified' : ''}</td>
      <td class="num">${Number(account.claims || 0)}</td>
      <td class="num">${Number(account.positions || 0)}</td>
      <td>${escapeHtml(account.status)}${account.status_reason ? `<div style="color:var(--muted);font-size:.76rem">${escapeHtml(account.status_reason)}</div>` : ''}</td>
      <td><details><summary class="ct-evidence">${escapeHtml((account.about_me || '').slice(0, 70))}${(account.about_me || '').length > 70 ? '&hellip;' : ''}</summary>
        <p class="ct-about">${escapeHtml(account.about_me || '')}</p></details></td>
    </tr>`).join('');
  if (!rows) return '<p>No trader has been catalogued yet.</p>';
  return `<table class="ct-tables"><thead><tr><th>Trader</th><th>Verified</th><th>Claims</th><th>Positions</th><th>State</th><th>What they say</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The claims.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderClaims(payload) {
  const rows = (payload.claims || []).map((claim) => `
    <tr>
      <td>${escapeHtml(claim.username || '')}</td>
      <td><strong>${escapeHtml(claim.ticker)}</strong>
        ${claim.company_name ? `<div style="color:var(--muted);font-size:.76rem">${escapeHtml(claim.company_name)}</div>` : ''}</td>
      <td class="num">${claim.claim_year ?? '&mdash;'}</td>
      <td>${escapeHtml(claim.bias || '')}</td>
      <td>${escapeHtml(claim.claim_kind || '')}</td>
      <td class="num">${pct(claim.confidence_score)}</td>
      <td><details><summary class="ct-evidence">${escapeHtml((claim.evidence_text || '').slice(0, 70))}${(claim.evidence_text || '').length > 70 ? '&hellip;' : ''}</summary>
        <p class="ct-evidence">${escapeHtml(claim.evidence_text || '')}</p></details></td>
    </tr>`).join('');
  if (!rows) return '<p>No thesis has been read out of a profile yet.</p>';
  return `<table class="ct-tables"><thead><tr><th>Trader</th><th>Instrument</th><th>Year</th><th>Side</th><th>Claim</th><th>Confidence</th><th>Their words</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The positions.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderPositions(payload) {
  const rows = (payload.positions || []).map((position) => `
    <tr>
      <td>${escapeHtml(position.username || '')}</td>
      <td><strong>${escapeHtml(position.ticker)}</strong>
        ${position.name ? `<div style="color:var(--muted);font-size:.76rem">${escapeHtml(position.name)}</div>` : ''}</td>
      <td>${escapeHtml(position.state || position.side || '')}</td>
      <td class="num">${position.weight_pct ?? '&mdash;'}</td>
      <td class="num">${position.open_price ?? '&mdash;'}</td>
      <td class="num">${position.pnl_pct ?? '&mdash;'}</td>
      <td class="num">${escapeHtml(position.as_of_date || '')}</td>
    </tr>`).join('');
  if (!rows) return '<p>No position has been read. The portfolio is behind a login: run <code>npm run etoro:login</code> and then <code>npm run etoro:positions</code>.</p>';
  return `<table class="ct-tables"><thead><tr><th>Trader</th><th>Instrument</th><th>State</th><th>Weight</th><th>Open</th><th>P&amp;L</th><th>As of</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The whole page.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderEToroReport(payload) {
  const source = payload.source || {};
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>eToro copy traders</title>
<style>${CSS}\n${SOURCE_SHELL_CSS}</style></head><body style="--source-accent:#8f6b2f">
${renderSourceHeader(source)}
<nav class="source-nav" aria-label="Source dashboard views"><a href="#activity">Activity</a><a href="#claims">Claims</a><a href="#positions">Positions</a><a href="#coverage">Coverage</a></nav>
<div id="activity" class="source-section">
${renderStats(payload)}
<h2 id="claims">The theses the traders publish about themselves</h2>
<p style="color:var(--muted);max-width:52rem">A thesis with a year is a dated call on a named stock, and it is scored from the year the trader named. The evidence is the trader's own sentence.</p>
${renderClaims(payload)}
<h2 id="positions">What they hold</h2>
${renderPositions(payload)}
<h2>The traders</h2>
${renderAccounts(payload)}
${renderCoverage(payload.coverage || [])}
</div>
</body></html>`;
}

module.exports = {
  renderEToroReport,
};
