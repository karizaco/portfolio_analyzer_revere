'use strict';

// The StockTwits dashboard.
//
// One self-contained HTML file, no CDN and no fetched script, for the same
// reason the other source reports are: a dashboard that needs a network
// renders blank offline, and the point of one is that it can be opened.
//
// It answers the questions this source raises:
//
//   what the crowd said        the day's mood about every symbol, with the
//                              PLATFORM'S OWN label beside this project's
//                              own reading of the same messages
//   how good is the reader     the three numbers that say it: agreement
//                              (strict), precision (when it takes a side)
//                              and coverage (how often it takes one)
//   what the loudest said      the most-liked message of each day, which is
//                              the crowd's own emphasis
//   what is missing            the coverage funnel, with a reason for every
//                              stage that is not complete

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
 * A rate as a percentage, or an em dash when it was not measured.
 *
 * @param {unknown} value
 * @returns {string}
 */
function pct(value) {
  if (value === null || value === undefined) return '&mdash;';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '&mdash;';
  return `${(parsed * 100).toFixed(0)}%`;
}

/**
 * A net score, which runs from -1 to +1.
 *
 * @param {unknown} value
 * @returns {string}
 */
function net(value) {
  if (value === null || value === undefined) return '&mdash;';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '&mdash;';
  return `${parsed > 0 ? '+' : ''}${parsed.toFixed(2)}`;
}

const CSS = `
  .st-tables { width:100%; border-collapse:collapse; font-size:.86rem; }
  .st-tables th, .st-tables td { text-align:left; padding:.5rem .6rem; border-bottom:1px solid var(--rule); vertical-align:top; }
  .st-tables th { color:var(--muted); font:700 .66rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .st-tables td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .st-evidence { margin:0; white-space:pre-wrap; font-size:.82rem; color:var(--muted); }
  .st-evidence summary { cursor:pointer; color:var(--ink); }
  .st-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px; background:var(--rule); border:1px solid var(--rule); margin:1rem 0; }
  .st-stat { background:var(--panel); padding:.9rem; }
  .st-stat span { display:block; color:var(--muted); font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .st-stat strong { font-size:1.6rem; font-variant-numeric:tabular-nums; }
  .st-stat small { color:var(--muted); font-size:.7rem; display:block; }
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
    ['Symbols', stats.symbols, ''],
    ['Messages', stats.messages, ''],
    ['Labelled', stats.labelled, "the platform's own labels"],
    ['Agreement', pct(stats.agreement), 'strict: neutral counts as a miss'],
    ['Precision', pct(stats.precision), 'when the reader takes a side'],
    ['Coverage', pct(stats.coverage), 'how often it takes one'],
  ];
  return `<div class="st-stats">${cells.map(([label, value, note]) => `<div class="st-stat"><span>${escapeHtml(label)}</span><strong>${value}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ''}</div>`).join('')}</div>`;
}

/**
 * A day's mood, per symbol.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderReadings(payload) {
  const rows = (payload.readings || []).map((reading) => `
    <tr>
      <td><strong>${escapeHtml(reading.symbol)}</strong></td>
      <td class="num">${escapeHtml(reading.reading_date || '')}</td>
      <td class="num">${Number(reading.messages || 0)}</td>
      <td class="num">${Number(reading.labelled || 0)}</td>
      <td class="num">${net(reading.label_net)}</td>
      <td class="num">${net(reading.own_net)}</td>
      <td class="num">${pct(reading.agreement)}</td>
      <td class="num">${pct(reading.precision)}</td>
      <td class="num">${pct(reading.coverage)}</td>
      <td><details><summary class="st-evidence">${escapeHtml((reading.top_message || '').slice(0, 70))}${(reading.top_message || '').length > 70 ? '&hellip;' : ''}</summary>
        <p class="st-evidence">${escapeHtml(reading.top_message || '')}</p>
        <small>${Number(reading.top_message_likes || 0).toLocaleString('en-US')} likes</small></details></td>
    </tr>`).join('');
  if (!rows) return '<p>No reading has been derived from the messages yet.</p>';
  return `<table class="st-tables"><thead><tr><th>Symbol</th><th>Day</th><th>Messages</th><th>Labelled</th><th>Platform net</th><th>Our net</th><th>Agreement</th><th>Precision</th><th>Coverage</th><th>Most liked</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The symbols this source follows.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderSymbols(payload) {
  const rows = (payload.symbols || []).map((symbol) => `
    <tr>
      <td><a href="${escapeHtml(symbol.source_url)}" target="_blank" rel="noopener"><strong>${escapeHtml(symbol.symbol)}</strong></a>
        <div style="color:var(--muted);font-size:.76rem">${escapeHtml(symbol.name || '')}</div></td>
      <td>${escapeHtml(symbol.exchange || '')}</td>
      <td class="num">${Number(symbol.messages_seen || 0).toLocaleString('en-US')}</td>
      <td class="num">${Number(symbol.watchers || 0).toLocaleString('en-US')}</td>
      <td>${escapeHtml(symbol.first_message_at ? symbol.first_message_at.slice(0, 10) : '')} &rarr; ${escapeHtml(symbol.last_message_at ? symbol.last_message_at.slice(0, 10) : '')}</td>
      <td>${escapeHtml(symbol.status)}${symbol.status_reason ? `<div style="color:var(--muted);font-size:.76rem">${escapeHtml(symbol.status_reason)}</div>` : ''}</td>
    </tr>`).join('');
  if (!rows) return '<p>No symbol has been catalogued yet.</p>';
  return `<table class="st-tables"><thead><tr><th>Symbol</th><th>Exchange</th><th>Messages</th><th>Watchers</th><th>Seen</th><th>State</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The whole page.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderStockTwitsReport(payload) {
  const source = payload.source || {};
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>StockTwits crowd mood</title>
<style>${CSS}\n${SOURCE_SHELL_CSS}</style></head><body style="--source-accent:#7a4b8f">
${renderSourceHeader(source)}
<nav class="source-nav" aria-label="Source dashboard views"><a href="#activity">Activity</a><a href="#readings">Readings</a><a href="#symbols">Symbols</a><a href="#coverage">Coverage</a></nav>
<div id="activity" class="source-section">
${renderStats(payload)}
<h2 id="readings">A day's mood, per symbol</h2>
<p style="color:var(--muted);max-width:52rem">The platform's net is its own label counted over the messages it labelled; our net is this project's reader over the same messages. Agreement is the strict number, in which a reader that says "neutral" has not agreed.</p>
${renderReadings(payload)}
<h2 id="symbols">The symbols</h2>
${renderSymbols(payload)}
${renderCoverage(payload.coverage || [])}
</div>
</body></html>`;
}

module.exports = {
  renderStockTwitsReport,
};
