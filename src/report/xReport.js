'use strict';

/**
 * X source dashboard payload (Phase 9).
 * HTML shell mirrors retail trader report style — data only here.
 */

function buildXReportPayload(input = {}) {
  const accounts = input.accounts || [];
  const claims = input.claims || [];
  const setups = input.setups || [];
  const positions = input.positions || [];
  const episodes = input.episodes || [];
  const outcomes = input.outcomes || [];
  const byHandle = input.byHandle || [];

  const handles = new Set([
    ...accounts.map((a) => a.handle),
    ...claims.map((c) => c.handle),
    ...setups.map((s) => s.handle),
  ].filter(Boolean));

  return {
    generated_at: new Date().toISOString(),
    title: 'X (Twitter) source dashboard',
    summary: {
      accounts: handles.size || accounts.length,
      claims: claims.length,
      setups: setups.length,
      positions: positions.length,
      episodes: episodes.length,
      outcomes: outcomes.length,
    },
    accounts: [...handles].sort().map((handle) => {
      const c = claims.filter((row) => row.handle === handle).length;
      const s = setups.filter((row) => row.handle === handle).length;
      const p = positions.filter((row) => row.handle === handle).length;
      const o = outcomes.filter((row) => row.handle === handle);
      const hits = o.filter((row) => row.hit_1w === 1).length;
      const scored = o.filter((row) => row.hit_1w === 0 || row.hit_1w === 1).length;
      return {
        handle,
        claims: c,
        setups: s,
        positions: p,
        outcomes: o.length,
        hit_rate_1w: scored ? Number((hits / scored).toFixed(3)) : null,
      };
    }),
    by_handle: byHandle,
    sample_claims: claims.slice(0, 25),
    sample_setups: setups.slice(0, 25),
    sample_outcomes: outcomes.slice(0, 25),
  };
}

function renderXReportHtml(payload) {
  const p = payload || buildXReportPayload();
  const rows = (p.accounts || []).map((a) => (
    `<tr><td>@${esc(a.handle)}</td><td>${a.claims}</td><td>${a.setups}</td>`
    + `<td>${a.positions}</td><td>${a.outcomes}</td>`
    + `<td>${a.hit_rate_1w == null ? '—' : (a.hit_rate_1w * 100).toFixed(1) + '%'}</td></tr>`
  )).join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(p.title)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:24px;background:#0b0f14;color:#e7ecf3}
table{border-collapse:collapse;width:100%;margin-top:16px}
th,td{border:1px solid #243041;padding:8px 10px;text-align:left}
th{background:#151b24}
.summary span{display:inline-block;margin-right:16px;padding:6px 10px;background:#151b24;border-radius:6px}
</style></head><body>
<h1>${esc(p.title)}</h1>
<p class="summary">
<span>accounts ${p.summary.accounts}</span>
<span>claims ${p.summary.claims}</span>
<span>setups ${p.summary.setups}</span>
<span>positions ${p.summary.positions}</span>
<span>episodes ${p.summary.episodes}</span>
<span>outcomes ${p.summary.outcomes}</span>
</p>
<p>Generated ${esc(p.generated_at)}</p>
<table><thead><tr><th>Handle</th><th>Claims</th><th>Setups</th><th>Positions</th><th>Outcomes</th><th>Hit 1w</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6">(no accounts)</td></tr>'}</tbody></table>
</body></html>`;
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = {
  buildXReportPayload,
  renderXReportHtml,
};
