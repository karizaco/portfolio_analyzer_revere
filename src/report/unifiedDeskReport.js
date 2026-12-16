'use strict';
const { escapeHtml } = require('./escapeHtml');




function renderUnifiedDeskReport(payload) {
  const data = JSON.stringify(payload).replace(/</g, '\\u003c');
  const css = `
:root { --paper:#f4f1e9; --ink:#1e2829; --muted:#69716f; --rule:#d8d4c9; --panel:#fbfaf6; --accent:#2f5d50; --long:#23755c; --short:#b14438; --gold:#a77c25; }
* { box-sizing:border-box; }
body { margin:0 auto; max-width:1500px; padding:1.5rem clamp(1rem,3vw,3rem) 4rem; background:var(--paper); color:var(--ink); font:16px/1.45 Georgia,'Iowan Old Style',serif; }
header { border-top:5px solid var(--accent); border-bottom:1px solid var(--rule); padding:1rem 0 1.2rem; display:grid; grid-template-columns:1fr auto; gap:1rem; align-items:end; }
.kicker { margin:0; color:var(--accent); font:700 .68rem ui-monospace,Consolas,monospace; letter-spacing:.14em; }
h1 { margin:.2rem 0; font-size:clamp(1.8rem,3.5vw,2.8rem); letter-spacing:-.03em; }
.meta { color:var(--muted); font:.8rem ui-monospace,Consolas,monospace; text-align:right; }
.note { margin:1rem 0; padding:.8rem 1rem; background:#eee9dc; color:#485250; font-size:.9rem; }
.kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(9rem,1fr)); gap:1px; background:var(--rule); border:1px solid var(--rule); margin:1.2rem 0; }
.kpi { background:var(--panel); padding:.9rem; }
.kpi span { display:block; color:var(--muted); font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; }
.kpi strong { font-size:1.55rem; font-variant-numeric:tabular-nums; }
.layout { display:grid; grid-template-columns:minmax(12rem,16rem) minmax(0,1fr); gap:1.2rem; }
.rail, .stage { background:var(--panel); border:1px solid var(--rule); }
.rail { padding:.6rem; max-height:75vh; overflow:auto; }
.person { display:block; width:100%; text-align:left; border:1px solid transparent; background:transparent; padding:.65rem .7rem; margin:0 0 .35rem; cursor:pointer; font:inherit; color:inherit; }
.person:hover, .person.active { border-color:var(--accent); background:#f0ede5; }
.person strong { display:block; }
.person small { color:var(--muted); font:.72rem ui-monospace,Consolas,monospace; }
.stage { padding:1rem; }
.tabs { display:flex; gap:.8rem; border-bottom:1px solid var(--rule); margin:0 0 1rem; flex-wrap:wrap; }
.tabs button { border:0; background:transparent; padding:.55rem .2rem; cursor:pointer; color:var(--muted); font:700 .75rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.06em; border-bottom:2px solid transparent; }
.tabs button.active { color:var(--ink); border-color:var(--accent); }
.filters { display:grid; grid-template-columns:repeat(auto-fit,minmax(10rem,1fr)); gap:.6rem; margin:0 0 1rem; }
.filters label { display:grid; gap:.25rem; font:.72rem ui-monospace,Consolas,monospace; color:var(--muted); text-transform:uppercase; letter-spacing:.05em; }
.filters input, .filters select { padding:.5rem .6rem; border:1px solid #c9c4b8; border-radius:4px; background:#fff; color:var(--ink); font:.85rem system-ui,sans-serif; }
table { width:100%; border-collapse:collapse; font-size:.86rem; }
th, td { text-align:left; padding:.45rem .5rem; border-bottom:1px solid var(--rule); vertical-align:top; }
th { color:var(--muted); font:700 .66rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.05em; }
td.num { font-variant-numeric:tabular-nums; white-space:nowrap; }
.side-long { color:var(--long); font-weight:700; }
.side-short { color:var(--short); font-weight:700; }
.chip { display:inline-block; border:1px solid var(--rule); padding:.1rem .35rem; border-radius:999px; font:.65rem ui-monospace,Consolas,monospace; }
details.evidence { margin-top:.2rem; }
details.evidence summary { cursor:pointer; color:var(--muted); font:.72rem ui-monospace,Consolas,monospace; }
details.evidence pre { white-space:pre-wrap; background:#f0ede5; padding:.55rem; max-height:10rem; overflow:auto; font:.75rem/1.4 ui-monospace,Consolas,monospace; }
.empty { padding:2rem 1rem; border:1px dashed var(--rule); color:var(--muted); text-align:center; }
.conflict { border-left:3px solid var(--gold); padding-left:.6rem; margin:.6rem 0; }
.conflict-self { color:var(--short); font-weight:700; margin-top:.2rem; }
.note-inline { color:var(--muted); font:.72rem ui-monospace,Consolas,monospace; }
.cov { display:inline-block; padding:.1rem .4rem; border-radius:999px; font:700 .62rem ui-monospace,Consolas,monospace; text-transform:uppercase; letter-spacing:.05em; }
.cov-complete { background:#d9e8df; color:var(--long); }
.cov-partial { background:#f0e6cc; color:#7a5c12; }
.cov-unknown { background:#eee3dd; color:#8a4335; }
.cov-blocked { background:#e6e4de; color:var(--muted); }
@media (max-width:900px) { .layout { grid-template-columns:1fr; } .rail { max-height:14rem; } header { grid-template-columns:1fr; } .meta { text-align:left; } }
`;

  // Client script kept as ordinary string (no nested template literals).
  const script = [
    '(() => {',
    "  const payload = JSON.parse(document.getElementById('desk-payload').textContent);",
    "  const state = { person: '', tab: 'books' };",
    '  const el = {',
    "    generated: document.getElementById('generated-at'),",
    "    asof: document.getElementById('asof-label'),",
    "    note: document.getElementById('coverage-note'),",
    "    kpis: document.getElementById('kpis'),",
    "    rail: document.getElementById('people-rail'),",
    "    panel: document.getElementById('panel'),",
    "    ticker: document.getElementById('f-ticker'),",
    "    side: document.getElementById('f-side'),",
    "    from: document.getElementById('f-from'),",
    "    to: document.getElementById('f-to'),",
    "    text: document.getElementById('f-text'),",
    '  };',
    "  el.generated.textContent = payload.generatedAt || 'unknown';",
    "  el.note.textContent = payload.note || '';",
    "  function norm(s){ return String(s||'').toLowerCase(); }",
    '  function inRange(date){',
    '    if (!date) return true;',
    '    if (el.from.value && date < el.from.value) return false;',
    '    if (el.to.value && date > el.to.value) return false;',
    '    return true;',
    '  }',
    '  function matchText(row){',
    '    const q = norm(el.text.value);',
    '    if (!q) return true;',
    '    return norm(row.evidence_text).includes(q) || norm(row.ticker).includes(q) || norm(row.source_id).includes(q);',
    '  }',
    '  function matchTicker(row){',
    "    const q = norm(el.ticker.value).replace(/^\\$/,'');",
    '    if (!q) return true;',
    '    return norm(row.ticker).includes(q);',
    '  }',
    '  function matchSide(row){',
    '    if (!el.side.value) return true;',
    '    return norm(row.side) === el.side.value;',
    '  }',
    '  function matchPerson(row){',
    '    if (!state.person) return true;',
    '    return row.person_key === state.person;',
    '  }',
    '  function filteredHoldings(){',
    '    return (payload.holdings||[]).filter(r => matchPerson(r) && matchTicker(r) && matchSide(r) && inRange(r.as_of_date) && matchText(r));',
    '  }',
    '  function filteredTrades(){',
    '    return (payload.trades||[]).filter(r => matchPerson(r) && matchTicker(r) && matchSide(r) && inRange(r.event_date) && matchText(r));',
    '  }',
    '  function escape(s){',
    "    return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');",
    '  }',
    '  function evidence(row){',
    '    if (!row.evidence_text && !row.url) return "";',
    "    return '<details class=\"evidence\"><summary>evidence</summary><pre>' + escape(row.evidence_text||'') + (row.url?('\\n'+escape(row.url)):'') + '</pre></details>';",
    '  }',
    '  function renderKpis(){',
    '    const h = filteredHoldings();',
    '    const t = filteredTrades();',
    '    const open = h.filter(x => x.still_open).length;',
    '    const people = new Set([...h,...t].map(x => x.person_key).filter(Boolean)).size;',
    '    const conf = (payload.conflicts||[]).length;',
    "    const items = [['Open holdings', open],['Holding rows', h.length],['Trade events', t.length],['People in view', people],['Conflicts', conf]];",
    "    el.kpis.innerHTML = items.map(([label,v]) => '<div class=\"kpi\"><span>'+label+'</span><strong>'+Number(v).toLocaleString('en-US')+'</strong></div>').join('');",
    '  }',
    '  function renderCoverage(){',
    '    const rows = (payload.coverage||[]).filter(c => !state.person || c.person_key===state.person);',
    "    if (!rows.length) return '<div class=\"empty\">No coverage rows.</div>';",
    "    let html = '<table><thead><tr><th>Person</th><th>Coverage</th><th>Holdings</th><th>Sized</th><th>Trades</th><th>Last event</th><th>What is known</th></tr></thead><tbody>';",
    "    html += '<tr><td colspan=\"7\" style=\"border:0;padding-bottom:.4rem\">'+window+'</td></tr>';",
    '    html += rows.map(c => {',
    "      const st = String(c.status||'unknown');",
    "      const fresh = (c.fresh_holdings==null) ? '' : ('<div class=\"chip\">'+Number(c.fresh_holdings||0)+' fresh</div>');",
    "      const window = (payload.freshnessDays) ? ('<span class=\"note-inline\">fresh = mentioned in the last '+Number(payload.freshnessDays)+' days</span>') : '';",
    "      return '<tr><td><strong>'+escape(c.person_key)+'</strong><div class=\"chip\">'+escape((c.channels||[]).join(', '))+'</div></td>'",
    "+ '<td><span class=\"cov cov-'+st+'\">'+escape(st)+'</span></td>'",
    "+ '<td class=\"num\">'+Number(c.holdings||0)+' ('+Number(c.open_holdings||0)+' open)'+fresh+'</td>'",
    "+ '<td class=\"num\">'+Number(c.sized_holdings||0)+'</td>'",
    "+ '<td class=\"num\">'+Number(c.trades||0)+'</td>'",
    "+ '<td class=\"num\">'+escape(c.lastEventAt||'—')+'</td>'",
    "+ '<td>'+escape(c.note||'')+'</td></tr>';",
    "    }).join('');",
    "    return html + '</tbody></table>';",
    '  }',
    '  function agreementRows(){',
    '    const byTicker = new Map();',
    '    for (const h of (payload.holdings||[])) {',
    "      if (!h.still_open || h.side !== 'long') continue;",
    "      const k = String(h.ticker||'').toUpperCase();",
    '      if (!k) continue;',
    '      if (!byTicker.has(k)) byTicker.set(k, new Map());',
    "      const fam = String(h.source_family||h.person_key||'');",
    '      if (!byTicker.get(k).has(fam)) byTicker.get(k).set(fam, h.person_key);',
    '    }',
    '    const out = [];',
    '    for (const [ticker, fams] of byTicker) {',
    '      if (fams.size < 2) continue;',
    '      out.push({ ticker, people: [...fams.values()].sort() });',
    '    }',
    '    return out.sort((a,b) => b.people.length - a.people.length || a.ticker.localeCompare(b.ticker));',
    '  }',
    '  function renderOverview(){',
    '    const agree = agreementRows();',
    "    let html = '<h3 style=\"margin:.2rem 0 .6rem;font-size:1rem\">Most agreed holdings</h3>';",
    "    if (!agree.length) html += '<div class=\"empty\">No ticker is held long by two or more families in this filter.</div>';",
    '    else {',
    "      html += '<table><thead><tr><th>Ticker</th><th>Families holding it long</th></tr></thead><tbody>';",
    "      html += agree.slice(0,60).map(a => '<tr><td><strong>'+escape(a.ticker)+'</strong></td><td>'+escape(a.people.join(', '))+'</td></tr>').join('');",
    "      html += '</tbody></table>';",
    '    }',
    "    html += '<h3 style=\"margin:1.4rem 0 .6rem;font-size:1rem\">Macro context</h3>';",
    "    const macro = payload.macro || { regimes: [], readings: [] };",
    "    if ((macro.regimes||[]).length) {",
    "      html += '<table><thead><tr><th>Regime</th><th>Person</th><th>Mentions</th><th>Last seen</th><th>Evidence</th></tr></thead><tbody>';",
    "      html += macro.regimes.slice(0,40).map(r => '<tr><td><span class=\"chip\">'+escape(r.tag)+'</span></td><td>'+escape(r.person_key)+'</td><td class=\"num\">'+Number(r.count||0)+'</td><td class=\"num\">'+escape(r.lastSeen||'')+'</td><td>'+escape(r.evidence||'')+'</td></tr>').join('');",
    "      html += '</tbody></table>';",
    '    }',
    "    if ((macro.readings||[]).length) {",
    "      html += '<table><thead><tr><th>Reading</th><th>Subject</th><th>Stance</th><th>Proxy</th><th>Evidence</th></tr></thead><tbody>';",
    "      html += macro.readings.slice(0,40).map(r => '<tr><td>'+escape(r.date||'')+'</td><td>'+escape(r.subject||'')+'</td><td class=\"side-'+(r.stance==='bullish'?'long':'short')+'\">'+escape(r.stance)+'</td><td>'+escape(r.ticker||'')+'</td><td>'+escape(r.evidence||'')+'</td></tr>').join('');",
    "      html += '</tbody></table>';",
    '    }',
    "    if (!(macro.regimes||[]).length) html += '<div class=\"empty\">No regime tags in the desk evidence.</div>';",
    "    html += '<p class=\"note\" style=\"margin-top:.8rem\">' + escape(macro.note || '') + '</p>';",
    '    return html;',
    '  }',
    '  function renderRail(){',
    '    const people = payload.people || [];',
    '    const cover = new Map((payload.coverage||[]).map(c => [c.person_key, c.status]));',
    "    let html = '<button type=\"button\" class=\"person '+(state.person?'':'active')+'\" data-person=\"\"><strong>All people</strong><small>'+people.length+' desks</small></button>';",
    '    html += people.map(p => {',
    "      const active = state.person===p.person_key ? ' active' : '';",
    "      return '<button type=\"button\" class=\"person'+active+'\" data-person=\"'+escape(p.person_key)+'\"><strong>'+escape(p.label||p.person_key)+'</strong><small>'+(p.open_holdings||0)+' open · '+(p.trades||0)+' trades · '+escape((p.channels||[]).join(', '))+'</small><small class=\"cov cov-'+String(cover.get(p.person_key)||'unknown')+'\">'+escape(String(cover.get(p.person_key)||'unknown'))+'</small></button>';",
    '    }).join(\'\');',
    '    el.rail.innerHTML = html;',
    "    el.rail.querySelectorAll('.person').forEach(btn => btn.addEventListener('click', () => {",
    "      state.person = btn.getAttribute('data-person') || '';",
    '      render();',
    '    }));',
    '  }',
    '  function renderBooks(){',
    "    const rows = filteredHoldings().slice().sort((a,b)=> String(b.as_of_date).localeCompare(a.as_of_date) || a.ticker.localeCompare(b.ticker));",
    "    if (!rows.length) return '<div class=\"empty\">No holdings in this filter. Missing is not zero — coverage may be incomplete.</div>';",
    "    let html = '<table><thead><tr><th>As of</th><th>Person</th><th>Ticker</th><th>Side</th><th>Size</th><th>Source</th><th>Flags</th></tr></thead><tbody>';",
    '    html += rows.slice(0,500).map(r => {',
    "      const size = r.qty_value==null ? '—' : (r.qty_value + (r.qty_basis==='weight_pct'?'%':''));",
    "      const flags = (r.still_open?'open ':'') + (r.row_verified?'verified ':'') + (r.snapshot_complete?'complete':'');",
    "      return '<tr><td class=\"num\">'+escape(r.as_of_date||'')+'</td><td>'+escape(r.person_key||'')+'<div class=\"chip\">'+escape(r.book_id||'')+'</div></td><td><strong>'+escape(r.ticker)+'</strong>'+evidence(r)+'</td><td class=\"side-'+escape(r.side)+'\">'+escape(r.side)+'</td><td class=\"num\">'+size+'</td><td>'+escape(r.source_id||'')+'</td><td>'+flags+'</td></tr>';",
    '    }).join(\'\');',
    "    return html + '</tbody></table>';",
    '  }',
    '  function renderTrades(){',
    "    const rows = filteredTrades().slice().sort((a,b)=> String(b.event_date).localeCompare(a.event_date) || a.ticker.localeCompare(b.ticker));",
    "    if (!rows.length) return '<div class=\"empty\">No trades in this filter.</div>';",
    "    let html = '<table><thead><tr><th>Date</th><th>Person</th><th>Ticker</th><th>Side</th><th>Event</th><th>Return</th><th>Source</th></tr></thead><tbody>';",
    '    html += rows.slice(0,800).map(r => {',
    "      const ret = r.return_pct==null ? '—' : Number(r.return_pct).toFixed(2);",
    "      const link = r.url ? (' · <a href=\"'+escape(r.url)+'\" target=\"_blank\" rel=\"noopener\">link</a>') : '';",
    "      return '<tr><td class=\"num\">'+escape(r.event_date||'')+'</td><td>'+escape(r.person_key||'')+'</td><td><strong>'+escape(r.ticker)+'</strong>'+evidence(r)+'</td><td class=\"side-'+escape(r.side)+'\">'+escape(r.side)+'</td><td><span class=\"chip\">'+escape(r.event)+'</span></td><td class=\"num\">'+ret+'</td><td>'+escape(r.source_id||'')+link+'</td></tr>';",
    '    }).join(\'\');',
    "    return html + '</tbody></table>';",
    '  }',
    '  function renderConflicts(){',
    '    const rows = (payload.conflicts||[]).filter(c => {',
    '      if (state.person && !(c.longs||[]).concat(c.shorts||[]).some(x => x.person_key===state.person)) return false;',
    "      if (el.ticker.value && !norm(c.ticker).includes(norm(el.ticker.value).replace(/^\\$/,''))) return false;",
    '      return true;',
    '    });',
    "    if (!rows.length) return '<div class=\"empty\">No long/short conflicts across people in view.</div>';",
    '    return rows.map(c => {',
    "      const longs = (c.longs||[]).map(x=>escape(x.person_key)).join(', ') || '—';",
    "      const shorts = (c.shorts||[]).map(x=>escape(x.person_key)).join(', ') || '—';",
    "      const self = (c.contradiction||[]).length",
    "        ? '<div class=\"conflict-self\">one desk holds it both ways: '+escape((c.contradiction||[]).join(', '))+'</div>'",
    "        : '';",
    "      return '<div class=\"conflict\"><strong>'+escape(c.ticker)+'</strong> · as-of '+escape(c.as_of||'mixed')+'<div>long: '+longs+'</div><div>short: '+shorts+'</div>'+self+'</div>';",
    "    }).join('');",
    '  }',
    '  function renderTimeline(){',
    "    const events = [",
    "      ...filteredHoldings().map(h => ({date:h.as_of_date, kind:'holding', label:(h.person_key+' '+h.side+' '+h.ticker), row:h})),",
    "      ...filteredTrades().map(t => ({date:t.event_date, kind:t.event, label:(t.person_key+' '+t.event+' '+t.side+' '+t.ticker), row:t})),",
    "    ].filter(e => e.date).sort((a,b)=> String(b.date).localeCompare(a.date));",
    "    if (!events.length) return '<div class=\"empty\">No dated events.</div>';",
    "    let html = '<table><thead><tr><th>Date</th><th>Kind</th><th>Event</th></tr></thead><tbody>';",
    "    html += events.slice(0,600).map(e => '<tr><td class=\"num\">'+escape(e.date)+'</td><td><span class=\"chip\">'+escape(e.kind)+'</span></td><td>'+escape(e.label)+evidence(e.row)+'</td></tr>').join('');",
    "    return html + '</tbody></table>';",
    '  }',
    '  function renderPanel(){',
    "    if (state.tab==='books') el.panel.innerHTML = renderBooks();",
    "    else if (state.tab==='trades') el.panel.innerHTML = renderTrades();",
    "    else if (state.tab==='conflicts') el.panel.innerHTML = renderConflicts();",
    "    else if (state.tab==='coverage') el.panel.innerHTML = renderCoverage();",
    "    else if (state.tab==='overview') el.panel.innerHTML = renderOverview();",
    '    else el.panel.innerHTML = renderTimeline();',
    '  }',
    '  function render(){',
    "    el.asof.textContent = (!el.from.value && !el.to.value) ? 'all dates' : ((el.from.value||'…')+' → '+(el.to.value||'…'));",
    '    renderKpis(); renderRail(); renderPanel();',
    '  }',
    "  document.querySelectorAll('.tabs button').forEach(btn => btn.addEventListener('click', () => {",
    "    state.tab = btn.getAttribute('data-tab');",
    "    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b===btn));",
    '    render();',
    '  }));',
    "  ['input','change'].forEach(ev => [el.ticker, el.side, el.from, el.to, el.text].forEach(node => node.addEventListener(ev, render)));",
    '  render();',
    '})();',
  ].join('\n');

  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
    '<title>Unified positions &amp; trades desk</title>',
    '<style>' + css + '</style></head><body>',
    '<header><div><p class="kicker">CROSS-SOURCE DESK</p>',
    '<h1>Positions &amp; trades</h1>',
    '<p style="color:var(--muted);max-width:40rem;margin:.3rem 0 0">One screen for books and fills. Calls without a holding/trade basis stay off this table.</p></div>',
    '<div class="meta"><div>Generated</div><strong id="generated-at"></strong>',
    '<div style="margin-top:.6rem">As-of filter</div><strong id="asof-label">all dates</strong></div></header>',
    '<p class="note" id="coverage-note"></p>',
    '<div class="kpis" id="kpis"></div>',
    '<div class="layout">',
    '<aside class="rail" id="people-rail" aria-label="People"></aside>',
    '<main class="stage">',
    '<div class="tabs" role="tablist">',
    '<button type="button" class="active" data-tab="books">Books</button>',
    '<button type="button" data-tab="trades">Trades</button>',
    '<button type="button" data-tab="overview">Overview</button>',
    '<button type="button" data-tab="coverage">Coverage</button>',
    '<button type="button" data-tab="conflicts">Conflicts</button>',
    '<button type="button" data-tab="timeline">Timeline</button>',
    '</div>',
    '<div class="filters">',
    '<label>Ticker<input id="f-ticker" placeholder="e.g. NVDA"/></label>',
    '<label>Side<select id="f-side"><option value="">any</option><option value="long">long</option><option value="short">short</option></select></label>',
    '<label>From<input id="f-from" type="date"/></label>',
    '<label>To<input id="f-to" type="date"/></label>',
    '<label>Text<input id="f-text" placeholder="evidence contains…"/></label>',
    '</div><div id="panel"></div></main></div>',
    '<script id="desk-payload" type="application/json">' + data + '</script>',
    '<script>' + script + '</script>',
    '</body></html>',
  ].join('\n');
}

module.exports = { renderUnifiedDeskReport, escapeHtml };
