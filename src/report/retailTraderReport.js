'use strict';

const {
  SOURCE_SHELL_CSS,
  renderCoverage,
  renderSourceHeader,
} = require('./sourceDashboardShell');

const REPORT_CSS = `
  :root { --source-accent:#a64e32; --green:#23755c; --red:#b14438; --gold:#a77c25; }
  .retail-kpis,.source-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(12rem,1fr)); gap:.75rem; margin:1.2rem 0; }
  .retail-kpi,.source-card,.event-card { background:#fbfaf6; border:1px solid #d8d4c9; padding:1rem; }
  .retail-kpi span,.source-card .label,.event-meta,.filter-label { display:block; color:#69716f; font: .68rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.08em; }
  .retail-kpi strong { display:block; margin-top:.3rem; font-size:1.6rem; font-variant-numeric:tabular-nums; }
  .source-card { text-align:left; color:inherit; font:inherit; cursor:pointer; transition:border-color .15s,transform .15s; }
  .source-card:hover,.source-card:focus-visible { border-color:#a64e32; transform:translateY(-1px); outline:none; }
  .source-card strong { display:block; margin:.35rem 0; font-size:1.05rem; }
  .source-card small { display:block; color:#69716f; font: .74rem/1.45 ui-monospace,Consolas,monospace; }
  .status-chip,.type-chip { display:inline-block; padding:.15rem .42rem; border:1px solid #d8d4c9; border-radius:999px; font: .67rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.04em; }
  .status-blocked { color:#9d352e; border-color:#c88982; }
  .status-partial,.status-not_started,.status-unknown { color:#87641c; border-color:#d6bd82; }
  .status-complete { color:#23755c; border-color:#8fbaa9; }
  .report-note { padding:.85rem 1rem; margin:1rem 0; background:#eee9dc; color:#485250; font-size:.88rem; }
  .filters { display:grid; grid-template-columns:repeat(auto-fit,minmax(10rem,1fr)); gap:.65rem; margin:1rem 0; }
  .filters label { display:grid; gap:.3rem; }
  .filters input,.filters select { min-width:0; padding:.55rem .65rem; border:1px solid #c9c4b8; border-radius:4px; background:#fbfaf6; color:#1e2829; font: .85rem system-ui,sans-serif; }
  .event-list { border-top:1px solid #d8d4c9; }
  .event-card { position:relative; margin:0; border-width:0 0 1px; padding:1rem 1rem 1rem 1.4rem; }
  .event-card::before { content:''; position:absolute; left:.35rem; top:1.3rem; width:.5rem; height:.5rem; border-radius:50%; background:#a64e32; }
  .event-card.event-position_snapshot::before { background:#35768b; }
  .event-card.event-trade_closed::before { background:#23755c; }
  .event-card.event-trade_open::before { background:#a77c25; }
  .event-top { display:flex; flex-wrap:wrap; align-items:center; gap:.45rem; }
  .event-top time { color:#69716f; font: .73rem ui-monospace,Consolas,monospace; }
  .event-top a { color:#1e2829; font-weight:700; text-decoration-color:#c9c4b8; }
  .event-top a:hover { color:#a64e32; }
  .event-card h3 { margin:.45rem 0 .25rem; font-size:1rem; }
  .event-summary { margin:.2rem 0 .55rem; color:#394443; font-size:.9rem; }
  .event-evidence { margin-top:.6rem; }
  .event-evidence summary { color:#69716f; cursor:pointer; font: .73rem ui-monospace,Consolas,monospace; }
  .event-evidence pre { max-height:18rem; overflow:auto; padding:.75rem; background:#f0ede5; white-space:pre-wrap; overflow-wrap:anywhere; font:.78rem/1.5 ui-monospace,Consolas,monospace; }
  .position-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(12rem,1fr)); gap:.45rem; margin:.6rem 0; }
  .position-row { padding:.55rem .65rem; border:1px solid #e0ddd4; font:.78rem/1.45 ui-monospace,Consolas,monospace; }
  .position-row strong { margin-right:.35rem; }
  .return-positive { color:#23755c; font-weight:700; }
  .return-negative { color:#b14438; font-weight:700; }
  .source-count { margin:.45rem 0 0; color:#69716f; font:.74rem ui-monospace,Consolas,monospace; }
  .empty-state { padding:2rem 1rem; border:1px dashed #c9c4b8; color:#69716f; text-align:center; }
  .load-more { display:block; margin:1rem auto; padding:.6rem 1rem; border:1px solid #a64e32; background:#fbfaf6; color:#1e2829; cursor:pointer; font: .78rem ui-monospace,Consolas,monospace; }
  .load-more:hover { background:#eee9dc; }
  @media(max-width:600px) { .event-card { padding-right:.25rem; } .retail-kpi strong { font-size:1.35rem; } }
`;

const REPORT_SCRIPT = `
(() => {
  const data = JSON.parse(document.getElementById('retail-payload').textContent);
  const sourceSelect = document.getElementById('source-filter');
  const kindSelect = document.getElementById('kind-filter');
  const tickerInput = document.getElementById('ticker-filter');
  const searchInput = document.getElementById('text-filter');
  const fromInput = document.getElementById('date-from');
  const toInput = document.getElementById('date-to');
  const list = document.getElementById('event-list');
  const resultLabel = document.getElementById('result-count');
  const loadMore = document.getElementById('load-more');
  let visibleLimit = 100;

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined && value !== null) element.textContent = String(value);
    return element;
  }

  function displayDate(value) {
    if (!value) return 'Date unavailable';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [year, month, day] = value.split('-').map(Number);
      return new Date(year, month - 1, day).toLocaleDateString(undefined, { dateStyle: 'medium' });
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function renderSources() {
    const cards = document.getElementById('source-cards');
    for (const source of data.sources) {
      const card = node('button', 'source-card status-' + source.status);
      card.type = 'button';
      card.setAttribute('aria-label', 'Filter activity to ' + source.label);
      card.dataset.source = source.id;
      card.append(node('span', 'label', source.kind === 'x_account' ? 'X account' : 'Public trade log'));
      card.append(node('strong', '', source.label));
      card.append(node('span', 'status-chip status-' + source.status, source.status_label));
      card.append(node('small', '', source.summary || source.status_reason || 'No source records yet'));
      card.append(node('small', '', source.coverage_label || 'Coverage not measured'));
      cards.append(card);
    }
    cards.addEventListener('click', (event) => {
      const card = event.target.closest('[data-source]');
      if (!card) return;
      sourceSelect.value = card.dataset.source;
      visibleLimit = 100;
      renderEvents();
      document.getElementById('activity').scrollIntoView({ behavior: 'smooth' });
    });
  }

  function appendEvidence(parent, summary, text) {
    if (!text) return;
    const details = node('details', 'event-evidence');
    details.append(node('summary', '', summary || 'View source evidence'));
    details.append(node('pre', '', text));
    parent.append(details);
  }

  function renderEvent(event) {
    const card = node('article', 'event-card event-' + event.event_kind);
    const top = node('div', 'event-top');
    top.append(node('time', '', displayDate(event.event_date)));
    top.append(node('span', 'type-chip', event.type_label));
    top.append(node('span', 'type-chip', event.source_label));
    const link = node('a', '', event.url_label || event.source_label);
    link.href = event.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    top.append(link);
    card.append(top);
    card.append(node('h3', '', event.title));
    if (event.summary) card.append(node('p', 'event-summary', event.summary));

    if (Array.isArray(event.positions) && event.positions.length) {
      const positions = node('div', 'position-list');
      for (const position of event.positions) {
        const row = node('div', 'position-row');
        row.append(node('strong', '', position.ticker));
        row.append(node('span', '', [position.side, position.weight_pct === null ? '' : position.weight_pct + '%', position.shares === null ? '' : position.shares + ' shares', position.avg_cost === null ? '' : 'cost ' + position.currency + position.avg_cost]
          .filter(Boolean).join(' · ')));
        const verification = position.row_verified ? 'Row verified' : 'Unverified';
        const completeness = position.snapshot_complete ? 'Complete snapshot' : 'Partial snapshot';
        row.append(node('small', '', ' · ' + verification + ' · ' + completeness + (position.source ? ' · ' + position.source : '')));
        positions.append(row);
      }
      card.append(positions);
    }

    if (event.return_pct !== undefined && event.return_pct !== null) {
      const value = Number(event.return_pct);
      const returnClass = value >= 0 ? 'return-positive' : 'return-negative';
      const returnLine = node('p', 'event-summary');
      returnLine.append(node('strong', returnClass, (value > 0 ? '+' : '') + value + '% per trade'));
      if (event.held_trading_days !== null && event.held_trading_days !== undefined) {
        returnLine.append(node('span', '', ' · held ' + event.held_trading_days + ' trading days'));
      }
      if (event.bought_date) returnLine.append(node('span', '', ' · bought ' + event.bought_date));
      card.append(returnLine);
    }

    appendEvidence(card, event.evidence_label || 'Original post / source evidence', event.evidence);
    return card;
  }

  function filteredEvents() {
    const source = sourceSelect.value;
    const kind = kindSelect.value;
    const ticker = tickerInput.value.trim().toUpperCase();
    const text = searchInput.value.trim().toLowerCase();
    const from = fromInput.value;
    const to = toInput.value;
    return data.events.filter((event) => {
      if (source !== 'all' && event.source_id !== source) return false;
      if (kind !== 'all' && event.event_kind !== kind) return false;
      if (ticker && !String(event.ticker || '').toUpperCase().includes(ticker)
        && !(event.cashtags || []).some((tag) => String(tag).toUpperCase().includes(ticker))
        && !(event.positions || []).some((position) => String(position.ticker || '').toUpperCase().includes(ticker))) return false;
      const date = String(event.event_date || '').slice(0, 10);
      if (from && date && date < from) return false;
      if (to && date && date > to) return false;
      if (text) {
        const haystack = [event.title, event.summary, event.evidence, event.source_label, event.ticker]
          .concat((event.positions || []).map((position) => JSON.stringify(position))).join(' ').toLowerCase();
        if (!haystack.includes(text)) return false;
      }
      return true;
    });
  }

  function renderEvents() {
    const filtered = filteredEvents();
    list.replaceChildren();
    const visible = filtered.slice(0, visibleLimit);
    for (const event of visible) list.append(renderEvent(event));
    resultLabel.textContent = 'Showing ' + visible.length.toLocaleString() + ' of ' + filtered.length.toLocaleString() + ' matching records';
    loadMore.hidden = visible.length >= filtered.length;
    if (!visible.length) list.append(node('div', 'empty-state', 'No activity matches these filters. A missing record can mean the source has not been crawled or parsed yet.'));
  }

  const sourceOptions = [node('option', '', 'All sources')];
  sourceOptions[0].value = 'all';
  for (const source of data.sources) {
    const option = node('option', '', source.label);
    option.value = source.id;
    sourceOptions.push(option);
  }
  sourceSelect.replaceChildren(...sourceOptions);
  const kindLabels = [
    ['all', 'All activity'],
    ['x_post', 'X posts'],
    ['position_snapshot', 'Position snapshots'],
    ['trade_open', 'Trade entries'],
    ['trade_closed', 'Closed trades'],
  ];
  kindSelect.replaceChildren(...kindLabels.map(([value, label]) => {
    const option = node('option', '', label);
    option.value = value;
    return option;
  }));

  for (const input of [sourceSelect, kindSelect, tickerInput, searchInput, fromInput, toInput]) {
    input.addEventListener('input', () => { visibleLimit = 100; renderEvents(); });
    input.addEventListener('change', () => { visibleLimit = 100; renderEvents(); });
  }
  loadMore.addEventListener('click', () => { visibleLimit += 100; renderEvents(); });
  document.getElementById('kpi-posts').textContent = Number(data.metrics.x_posts || 0).toLocaleString();
  document.getElementById('kpi-positions').textContent = Number(data.metrics.position_rows || 0).toLocaleString();
  document.getElementById('kpi-sources').textContent = Number(data.metrics.sources_with_data || 0).toLocaleString() + ' / ' + Number(data.metrics.source_count || 0).toLocaleString();
  document.getElementById('kpi-sam').textContent = Number(data.metrics.sam_trades || 0).toLocaleString();
  renderSources();
  renderEvents();
})();
`;

function renderRetailTraderReport(payload) {
  const source = payload.source || {};
  const serialized = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(source.label || 'Retail trader sources')}</title>
<style>${SOURCE_SHELL_CSS}\n${REPORT_CSS}</style></head>
<body style="--source-accent:#a64e32">
${renderSourceHeader(source)}
<nav class="source-nav" aria-label="Retail source dashboard views"><a href="#overview">Overview</a><a href="#activity">Activity</a><a href="#coverage">Coverage</a></nav>
<main>
  <section id="overview" class="source-section" aria-labelledby="overview-heading">
    <div class="section-heading"><p class="source-kicker">CROSS-SOURCE VIEW</p><h2 id="overview-heading">Captured activity</h2></div>
    <div class="retail-kpis" aria-label="Source totals">
      <div class="retail-kpi"><span>Archived X posts</span><strong id="kpi-posts">—</strong></div>
      <div class="retail-kpi"><span>Parsed position rows</span><strong id="kpi-positions">—</strong></div>
      <div class="retail-kpi"><span>Sources with data</span><strong id="kpi-sources">—</strong></div>
      <div class="retail-kpi"><span>Sam closed trades</span><strong id="kpi-sam">—</strong></div>
    </div>
    <p class="report-note">The feed combines posts, holdings snapshots, and closed trades. These are different kinds of evidence. Sam’s percentage is a per-trade result, not an account return; X posts and position rows are not scored as equivalent performance.</p>
    <p class="report-note">The timeline shows the 100 newest posts for each X account, every extracted position snapshot, and all imported Sam trade rows. Post totals and date ranges on the source cards cover the full local archive.</p>
    <div id="source-cards" class="source-cards" aria-label="Filter by source"></div>
    <div id="sam-summary" class="report-note">${escapeHtml(payload.sam_note || '')}</div>
  </section>
  <section id="activity" class="source-section" aria-labelledby="activity-heading">
    <div class="section-heading"><p class="source-kicker">EVIDENCE TIMELINE</p><h2 id="activity-heading">Activity across sources</h2></div>
    <div class="filters" aria-label="Filter timeline">
      <label><span class="filter-label">Source</span><select id="source-filter"></select></label>
      <label><span class="filter-label">Record type</span><select id="kind-filter"></select></label>
      <label><span class="filter-label">Ticker</span><input id="ticker-filter" type="search" placeholder="NVDA"></label>
      <label><span class="filter-label">Search evidence</span><input id="text-filter" type="search" placeholder="Search post text"></label>
      <label><span class="filter-label">From</span><input id="date-from" type="date"></label>
      <label><span class="filter-label">To</span><input id="date-to" type="date"></label>
    </div>
    <p id="result-count" class="source-count" aria-live="polite"></p>
    <div id="event-list" class="event-list" role="feed" aria-label="Source activity"></div>
    <button id="load-more" class="load-more" type="button">Load 100 more records</button>
  </section>
  ${renderCoverage(payload.coverage || [])}
</main>
<script id="retail-payload" type="application/json">${serialized}</script>
<script>${REPORT_SCRIPT}</script>
</body></html>`;
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

module.exports = { renderRetailTraderReport };
