'use strict';

// The Telegram dashboard.
//
// One self-contained HTML file, no CDN and no fetched script, for the same
// reason the other source reports are: a dashboard that needs a network
// renders blank offline, and the point of one is that it can be opened.
//
// It answers the questions this source raises:
//
//   which CHANNEL a call came from   a desk, a signal channel and an empty
//                                    channel are three different things
//   what the channel said            every signal expands to the post it
//                                    came from, verbatim
//   what the market was told         the readings -- the crypto Fear &
//                                    Greed index -- are NOT calls and are
//                                    shown apart from them
//   how much is missing              the coverage funnel, with the reason
//                                    for every stage that is not complete

const { SOURCE_SHELL_CSS, renderCoverage, renderSourceHeader } = require('./sourceDashboardShell');

const KIND_LABELS = {
  desk: 'Desk',
  signal: 'Signal channel',
  community: 'Community',
};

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
 * A score as a percentage, or an em dash.
 *
 * @param {unknown} value
 * @returns {string}
 */
function pct(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '&mdash;';
  return `${(parsed * 100).toFixed(0)}%`;
}

/**
 * The bias of a signal, in words.
 *
 * @param {string} bias
 * @returns {string}
 */
function biasLabel(bias) {
  return { bullish: 'Bullish', bearish: 'Bearish', neutral: 'Neutral', mixed: 'Mixed' }[bias] || bias || '';
}

const CSS = `
  .tg-tables { width:100%; border-collapse:collapse; font-size:.86rem; }
  .tg-tables th, .tg-tables td { text-align:left; padding:.5rem .6rem; border-bottom:1px solid var(--rule); vertical-align:top; }
  .tg-tables th { color:var(--muted); font:700 .66rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .tg-tables td.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .tg-evidence { margin:0; white-space:pre-wrap; font-size:.82rem; color:var(--muted); }
  .tg-evidence summary { cursor:pointer; color:var(--ink); }
  .tg-chip { display:inline-block; border:1px solid var(--rule); padding:.1rem .4rem; margin:.1rem .15rem 0 0; font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .tg-chip-buy { border-color:#2f6b46; color:#2f6b46; }
  .tg-chip-sell { border-color:#a84234; color:#a84234; }
  .tg-chip-mixed { border-color:#8c6c31; color:#8c6c31; }
  .tg-stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px; background:var(--rule); border:1px solid var(--rule); margin:1rem 0; }
  .tg-stat { background:var(--panel); padding:.9rem; }
  .tg-stat span { display:block; color:var(--muted); font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
  .tg-stat strong { font-size:1.6rem; font-variant-numeric:tabular-nums; }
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
    ['Channels', stats.channels],
    ['Posts', stats.posts],
    ['Calls', stats.signals],
    ['Distinct names', stats.tickers],
    ['Readings', stats.readings],
    ['Reported claims', stats.reported],
  ];
  return `<div class="tg-stats">${cells.map(([label, value]) => `<div class="tg-stat"><span>${escapeHtml(label)}</span><strong>${Number(value || 0).toLocaleString('en-US')}</strong></div>`).join('')}</div>`;
}

/**
 * The channels this source follows and what it got from each.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderChannels(payload) {
  const rows = (payload.channels || []).map((channel) => `
    <tr>
      <td><a href="${escapeHtml(channel.source_url)}" target="_blank" rel="noopener">${escapeHtml(channel.handle)}</a>
        <div style="color:var(--muted);font-size:.76rem">${escapeHtml(channel.title || '')}</div></td>
      <td>${escapeHtml(KIND_LABELS[channel.kind] || channel.kind || '')}</td>
      <td class="num">${Number(channel.posts || 0).toLocaleString('en-US')}</td>
      <td class="num">${Number(channel.calls || 0).toLocaleString('en-US')}</td>
      <td>${escapeHtml(channel.first_post_at ? channel.first_post_at.slice(0, 10) : '')} &rarr; ${escapeHtml(channel.last_post_at ? channel.last_post_at.slice(0, 10) : '')}</td>
      <td>${escapeHtml(channel.status)}${channel.status_reason ? `<div style="color:var(--muted);font-size:.76rem">${escapeHtml(channel.status_reason)}</div>` : ''}</td>
    </tr>`).join('');
  return `<table class="tg-tables"><thead><tr><th>Channel</th><th>Kind</th><th>Posts</th><th>Calls</th><th>Published</th><th>State</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * Every call, with the post it came from.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderSignals(payload) {
  const rows = (payload.signals || []).map((signal) => `
    <tr>
      <td class="num">${escapeHtml(signal.posted_date || '')}</td>
      <td><strong>${escapeHtml(signal.ticker)}</strong>${signal.quote ? `<span style="color:var(--muted)">/${escapeHtml(signal.quote)}</span>` : ''}
        <div style="color:var(--muted);font-size:.76rem">${escapeHtml(signal.channel_handle || '')}</div></td>
      <td><span class="tg-chip tg-chip-${escapeHtml(signal.action || 'none')}">${escapeHtml(signal.action || 'no action')}</span>
        <span class="tg-chip tg-chip-${escapeHtml(signal.bias || 'mixed')}">${escapeHtml(biasLabel(signal.bias))}</span></td>
      <td class="num">${pct(signal.confidence_score)}</td>
      <td class="num">${signal.entry_price ?? '&mdash;'}</td>
      <td class="num">${signal.target_price_low ?? '&mdash;'}</td>
      <td class="num">${signal.stop_price ?? '&mdash;'}</td>
      <td>${escapeHtml(signal.claim_kind || '')}</td>
      <td><details><summary class="tg-evidence">${escapeHtml((signal.evidence_text || '').slice(0, 70))}${(signal.evidence_text || '').length > 70 ? '&hellip;' : ''}</summary>
        <p class="tg-evidence">${escapeHtml(signal.evidence_text || '')}</p>
        <div><a href="${escapeHtml(signal.post_url)}" target="_blank" rel="noopener">the post</a></div></details></td>
    </tr>`).join('');
  if (!rows) return '<p>No call has been read out of the posts yet.</p>';
  return `<table class="tg-tables"><thead><tr><th>Date</th><th>Instrument</th><th>Call</th><th>Confidence</th><th>Entry</th><th>Target</th><th>Stop</th><th>Claim</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The readings -- statements about the market, which are not calls.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderReadings(payload) {
  const rows = (payload.readings || []).map((reading) => `
    <tr>
      <td class="num">${escapeHtml(reading.posted_date || '')}</td>
      <td>${escapeHtml(reading.label || reading.subject)}</td>
      <td class="num">${reading.value ?? '&mdash;'}</td>
      <td>${escapeHtml(reading.scale || '')}</td>
      <td>${escapeHtml(reading.stance || '')}</td>
      <td>${escapeHtml(reading.channel_handle || '')}</td>
      <td><details><summary class="tg-evidence">${escapeHtml((reading.evidence_text || '').slice(0, 70))}${(reading.evidence_text || '').length > 70 ? '&hellip;' : ''}</summary>
        <p class="tg-evidence">${escapeHtml(reading.evidence_text || '')}</p></details></td>
    </tr>`).join('');
  if (!rows) return '<p>No reading has been read out of the posts yet.</p>';
  return `<table class="tg-tables"><thead><tr><th>Date</th><th>Subject</th><th>Value</th><th>Scale</th><th>Stance</th><th>Channel</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The names the calls are about.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderTickers(payload) {
  const rows = (payload.tickers || []).map((ticker) => `
    <tr><td><strong>${escapeHtml(ticker.ticker)}</strong></td>
      <td class="num">${Number(ticker.calls || 0).toLocaleString('en-US')}</td>
      <td>${escapeHtml(ticker.channels || '')}</td>
      <td>${escapeHtml(ticker.last_call || '')}</td></tr>`).join('');
  if (!rows) return '<p>Nothing has been called yet.</p>';
  return `<table class="tg-tables"><thead><tr><th>Instrument</th><th>Calls</th><th>Channels</th><th>Last call</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/**
 * The whole page.
 *
 * @param {object} payload
 * @returns {string}
 */
function renderTelegramReport(payload) {
  const source = payload.source || {};
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Telegram calls</title>
<style>${CSS}\n${SOURCE_SHELL_CSS}</style></head><body style="--source-accent:#2f6b8f">
${renderSourceHeader(source)}
<nav class="source-nav" aria-label="Source dashboard views"><a href="#activity">Activity</a><a href="#signals">Calls</a><a href="#readings">Readings</a><a href="#channels">Channels</a><a href="#coverage">Coverage</a></nav>
<div id="activity" class="source-section">
${renderStats(payload)}
<h2>The channels</h2>
${renderChannels(payload)}
<h2 id="signals">Every call</h2>
${renderSignals(payload)}
<h2 id="readings">What the channels said about the market</h2>
${renderReadings(payload)}
<h2 id="tickers">The names the calls are about</h2>
${renderTickers(payload)}
${renderCoverage(payload.coverage || [])}
</div>
</body></html>`;
}

module.exports = {
  KIND_LABELS,
  biasLabel,
  renderTelegramReport,
};
