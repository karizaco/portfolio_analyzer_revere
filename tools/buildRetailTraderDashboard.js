'use strict';

const fs = require('node:fs');
const path = require('node:path');

const registry = require('../src/x/registry');
const { DEFAULT_INDEX_PATH, openIndex, rebuildIndex } = require('../src/x/indexStore');
const { renderRetailTraderReport } = require('../src/report/retailTraderReport');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(ROOT, 'data', 'retail_trader_dashboard.html');
const SAM_ARCHIVE_PATH = path.join(ROOT, 'data', 'sam_swing_trades', 'trades.jsonl');
const POSTS_PER_ACCOUNT = 100;

function parseJson(value, fallback = []) {
  try {
    const parsed = JSON.parse(value || '');
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (_) {
    return fallback;
  }
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function statusLabel(run) {
  if (!run) return { status: 'not_started', label: 'No crawl yet' };
  if (run.status === 'ok') return { status: 'complete', label: 'Latest crawl complete' };
  if (run.status === 'partial' || run.status === 'running') return { status: 'partial', label: 'Latest crawl ' + run.status };
  if (run.status === 'blocked') return { status: 'blocked', label: 'Latest crawl blocked' };
  return { status: 'blocked', label: 'Latest crawl failed' };
}

function normalizeCashtags(value) {
  return parseJson(value, []).map((item) => {
    if (typeof item === 'string') return item.replace(/^\$/, '').toUpperCase();
    if (!item || typeof item !== 'object') return '';
    return String(item.tag || item.symbol || item.text || '').replace(/^\$/, '').toUpperCase();
  }).filter(Boolean);
}

function readSamArchive() {
  if (!fs.existsSync(SAM_ARCHIVE_PATH)) return [];
  return fs.readFileSync(SAM_ARCHIVE_PATH, 'utf8').split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line)];
    } catch (error) {
      throw new Error(`invalid Sam archive JSONL at line ${index + 1}: ${error.message}`);
    }
  });
}

function getAccountPosts(indexDb, account) {
  const where = account.user_id
    ? 'user_id = ? OR handle = ?'
    : 'handle = ?';
  const params = account.user_id
    ? [String(account.user_id), account.handle]
    : [account.handle];
  const totals = indexDb.prepare(`SELECT COUNT(*) AS count, MIN(created_at) AS first_post,
      MAX(created_at) AS last_post FROM x_posts WHERE ${where}`).get(...params);
  const posts = indexDb.prepare(`SELECT post_id, user_id, handle, created_at, kind, text, text_source,
      cashtags_json, media_count, fetched_via, fidelity FROM x_posts WHERE ${where}
      ORDER BY created_at DESC, post_id DESC LIMIT ?`).all(...params, POSTS_PER_ACCOUNT);
  return { totals, posts };
}

function makePayload(catalogDb, indexDb) {
  const accounts = catalogDb.prepare('SELECT * FROM x_accounts WHERE enabled = 1 ORDER BY account_id').all();
  const getLatestRun = catalogDb.prepare(`SELECT id, route, status, started_at, finished_at, posts_seen,
      stop_reason FROM x_crawl_runs WHERE account_id = ? ORDER BY started_at DESC, id DESC LIMIT 1`);
  const getWindowCounts = catalogDb.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'complete' THEN 1 ELSE 0 END) AS complete,
      SUM(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS blocked
    FROM x_crawl_windows WHERE account_id = ?`);
  const positionRows = accounts.length
    ? catalogDb.prepare(`SELECT account_id, handle, snapshot_post_id, as_of_date, as_of_basis, source,
        account_label, side, ticker, weight_pct, shares, avg_cost, market_value, gain_pct,
        snapshot_complete, row_verified, verify_detail, evidence_text
      FROM x_positions WHERE account_id IN (${accounts.map(() => '?').join(',')})
      ORDER BY as_of_date DESC, handle, ticker`).all(...accounts.map((account) => account.account_id))
    : [];

  const sources = [];
  const events = [];
  const coverage = [];
  const accountById = new Map(accounts.map((account) => [Number(account.account_id), account]));
  let totalPosts = 0;
  let totalPositionRows = 0;
  let sourcesWithData = 0;

  for (const account of accounts) {
    const label = account.display_name
      ? `${account.display_name} (@${account.handle})`
      : `@${account.handle}`;
    const { totals, posts } = getAccountPosts(indexDb, account);
    const postCount = Number(totals.count || 0);
    const latestRun = getLatestRun.get(account.account_id) || null;
    const windows = getWindowCounts.get(account.account_id) || { total: 0, complete: 0, blocked: 0 };
    const crawlState = statusLabel(latestRun);
    const accountPositions = positionRows.filter((row) => Number(row.account_id) === Number(account.account_id));
    const sourceId = `x:${account.account_id}`;
    const firstPost = totals.first_post ? String(totals.first_post).slice(0, 10) : '';
    const lastPost = totals.last_post ? String(totals.last_post).slice(0, 10) : '';

    totalPosts += postCount;
    totalPositionRows += accountPositions.length;
    if (postCount || accountPositions.length) sourcesWithData += 1;

    const reason = latestRun && latestRun.stop_reason
      ? `Last attempt ${latestRun.route} on ${String(latestRun.started_at).slice(0, 10)}: ${latestRun.stop_reason}.`
      : latestRun
        ? `Last attempt ${latestRun.route} on ${String(latestRun.started_at).slice(0, 10)}.`
        : 'No crawl attempt is recorded.';
    const coverageLabel = postCount
      ? `Archive ${firstPost} to ${lastPost} · ${postCount.toLocaleString()} posts`
      : 'No posts captured';
    sources.push({
      id: sourceId,
      kind: 'x_account',
      label,
      handle: account.handle,
      status: crawlState.status,
      status_label: crawlState.label,
      status_reason: reason,
      coverage_label: coverageLabel,
      summary: `${postCount.toLocaleString()} archived posts · ${Math.min(postCount, POSTS_PER_ACCOUNT).toLocaleString()} newest in timeline · ${accountPositions.length.toLocaleString()} parsed position rows`,
      post_count: postCount,
      first_post: firstPost,
      last_post: lastPost,
      positions: accountPositions.length,
      declared_kinds: account.declared_kinds || '',
      person_key: account.person_key || '',
    });

    let windowStatus = 'not_started';
    if (Number(windows.total) > 0) {
      if (Number(windows.complete) === Number(windows.total)) windowStatus = 'complete';
      else if (Number(windows.complete) > 0) windowStatus = 'partial';
      else if (Number(windows.blocked) > 0 || crawlState.status === 'blocked') windowStatus = 'blocked';
      else windowStatus = 'partial';
    }
    coverage.push({
      stage: `@${account.handle} · archived posts`,
      count: postCount,
      status: postCount ? 'unknown' : 'not_started',
      reason: postCount
        ? `Observed range ${firstPost} to ${lastPost}; the archive count is not a claim of complete account history.`
        : 'No captured posts; account activity is unknown.',
    });
    coverage.push({
      stage: `@${account.handle} · complete crawl windows`,
      count: Number(windows.complete || 0),
      denominator: Number(windows.total) > 0 ? Number(windows.total) : null,
      status: windowStatus,
      reason,
    });
    coverage.push({
      stage: `@${account.handle} · parsed position rows`,
      count: accountPositions.length,
      status: accountPositions.length ? 'partial' : 'not_started',
      reason: accountPositions.length
        ? 'Rows retain parser verification and snapshot completeness flags; inspect evidence before treating them as holdings.'
        : 'No structured position rows have been extracted. Holdings are unknown, not zero.',
    });

    for (const post of posts) {
      const cashtags = normalizeCashtags(post.cashtags_json);
      const body = String(post.text || '').trim()
        || (Number(post.media_count) ? `Post includes ${post.media_count} media item(s).` : '(No text captured)');
      const permalink = `https://x.com/${encodeURIComponent(account.handle)}/status/${encodeURIComponent(post.post_id)}`;
      events.push({
        id: `x-post:${post.post_id}`,
        source_id: sourceId,
        source_label: label,
        event_kind: 'x_post',
        type_label: 'X post',
        event_date: post.created_at,
        title: `@${post.handle || account.handle} · ${post.kind || 'post'}`,
        summary: body,
        url: permalink,
        url_label: 'Open original post',
        cashtags,
        ticker: cashtags.join(' '),
        evidence: `Post ID: ${post.post_id}\nCaptured via: ${post.fetched_via || 'unknown'}\nText fidelity: ${post.fidelity || 'unknown'}\nText source: ${post.text_source || 'unknown'}\n\n${body}`,
        evidence_label: 'Captured post and import metadata',
      });
    }
  }

  const postById = indexDb.prepare('SELECT handle, created_at, text FROM x_posts WHERE post_id = ?');
  const groupedPositions = new Map();
  for (const row of positionRows) {
    const key = `${row.account_id}:${row.snapshot_post_id}`;
    if (!groupedPositions.has(key)) groupedPositions.set(key, []);
    groupedPositions.get(key).push(row);
  }
  for (const [key, rows] of groupedPositions) {
    const accountId = Number(key.split(':', 1)[0]);
    const account = accountById.get(accountId);
    if (!account) continue;
    const label = account.display_name ? `${account.display_name} (@${account.handle})` : `@${account.handle}`;
    const post = postById.get(rows[0].snapshot_post_id) || null;
    const positions = rows.map((row) => ({
      ticker: row.ticker,
      side: row.side,
      weight_pct: finiteOrNull(row.weight_pct),
      shares: finiteOrNull(row.shares),
      avg_cost: finiteOrNull(row.avg_cost),
      currency: '$',
      row_verified: Number(row.row_verified) === 1,
      source: row.source,
      snapshot_complete: Number(row.snapshot_complete) === 1,
      verify_detail: row.verify_detail || '',
    }));
    const asOf = rows[0].as_of_date || (post && post.created_at) || '';
    const evidenceRows = rows.map((row) => `${row.ticker} (${row.side}) | source=${row.source} | verified=${Number(row.row_verified) === 1} | snapshot_complete=${Number(row.snapshot_complete) === 1}${row.verify_detail ? ` | ${row.verify_detail}` : ''}\n${row.evidence_text || ''}`).join('\n\n');
    events.push({
      id: `x-position:${key}`,
      source_id: `x:${account.account_id}`,
      source_label: label,
      event_kind: 'position_snapshot',
      type_label: 'Position snapshot',
      event_date: asOf,
      title: `${positions.length} position row${positions.length === 1 ? '' : 's'} recorded`,
      summary: post && post.text ? post.text : `Snapshot basis: ${rows[0].as_of_basis || 'unknown'} · source: ${rows[0].source || 'unknown'}`,
      url: `https://x.com/${encodeURIComponent(account.handle)}/status/${encodeURIComponent(rows[0].snapshot_post_id)}`,
      url_label: 'Open snapshot post',
      positions,
      ticker: positions.map((position) => position.ticker).join(' '),
      cashtags: positions.map((position) => position.ticker),
      evidence: `Snapshot post: ${rows[0].snapshot_post_id}\nAs-of date: ${asOf}\nAs-of basis: ${rows[0].as_of_basis || 'unknown'}\n\n${post && post.text ? `Original post:\n${post.text}\n\n` : ''}${evidenceRows}`,
      evidence_label: 'Position extraction and source evidence',
    });
  }

  const samRows = readSamArchive().sort((left, right) => String(right.sold_date).localeCompare(String(left.sold_date))
    || String(left.trade_id).localeCompare(String(right.trade_id)));
  const samLabel = 'Sam Swing Trades';
  const verifiedEntries = samRows.filter((row) => Number(row.detail_verified) === 1 && row.bought_date).length;
  const latestSamObservation = samRows.reduce((latest, row) => {
    const value = String(row.first_observed_at || '').slice(0, 10);
    return value > latest ? value : latest;
  }, '');
  sources.push({
    id: 'sam_swing_trades',
    kind: 'public_trade_log',
    label: samLabel,
    status: samRows.length ? 'partial' : 'not_started',
    status_label: samRows.length ? 'Trade log imported' : 'No trade rows imported',
    status_reason: 'This archive is refreshed by the Sam Swing Trades importer.',
    coverage_label: latestSamObservation ? `${samRows.length} trades · newest row first observed ${latestSamObservation}` : 'No trade log rows',
    summary: `${samRows.length.toLocaleString()} closed trades · ${verifiedEntries.toLocaleString()} entry dates verified`,
    trade_count: samRows.length,
    verified_entries: verifiedEntries,
  });
  if (samRows.length) sourcesWithData += 1;
  coverage.push({
    stage: 'Sam · imported closed trades',
    count: samRows.length,
    status: samRows.length ? 'unknown' : 'not_started',
    reason: samRows.length
      ? `Newest retained trade row was first observed ${latestSamObservation || 'on an unknown date'}; this is not a live check for newer trades.`
      : 'No public trade-log rows have been imported.',
  });
  coverage.push({
    stage: 'Sam · verified entry dates',
    count: verifiedEntries,
    denominator: samRows.length ? samRows.length : null,
    status: verifiedEntries === samRows.length && samRows.length ? 'complete' : verifiedEntries ? 'partial' : 'not_started',
    reason: `${verifiedEntries} of ${samRows.length} entry dates were verified against an individual trade detail page. Missing entry dates remain blank.`,
  });
  for (const row of samRows) {
    const detailEvidence = row.detail_verified && row.detail_evidence ? row.detail_evidence : 'Entry date has not been verified from the individual detail page.';
    events.push({
      id: `sam-trade:${row.trade_id}`,
      source_id: 'sam_swing_trades',
      source_label: samLabel,
      event_kind: 'trade_closed',
      type_label: 'Closed trade',
      event_date: row.sold_date,
      title: `${row.ticker} · closed trade`,
      summary: `Public log result: ${row.return_pct > 0 ? '+' : ''}${row.return_pct}% per trade · held ${row.held_trading_days} trading days`,
      url: row.trade_url,
      url_label: 'Open trade detail',
      ticker: row.ticker,
      return_pct: Number(row.return_pct),
      held_trading_days: Number(row.held_trading_days),
      bought_date: row.detail_verified ? row.bought_date : '',
      evidence: `${detailEvidence}\n\nAll-trades page row:\n${row.evidence_text || ''}\n\nParsers: list=${row.parser_version || 'unknown'}, detail=${row.detail_parser_version || 'not verified'}`,
      evidence_label: 'Trade detail and all-trades evidence',
    });
    if (row.detail_verified && row.bought_date) {
      events.push({
        id: `sam-entry:${row.trade_id}`,
        source_id: 'sam_swing_trades',
        source_label: samLabel,
        event_kind: 'trade_open',
        type_label: 'Trade entry',
        event_date: row.bought_date,
        title: `${row.ticker} · entry date`,
        summary: `Entry date verified from the linked detail page; closed ${row.sold_date}.`,
        url: row.trade_url,
        url_label: 'Open trade detail',
        ticker: row.ticker,
        bought_date: row.bought_date,
        evidence: detailEvidence,
        evidence_label: 'Verified trade detail evidence',
      });
    }
  }

  events.sort((left, right) => String(right.event_date).localeCompare(String(left.event_date))
    || left.source_label.localeCompare(right.source_label)
    || left.id.localeCompare(right.id));

  return {
    source: {
      id: 'retail-trader-sources',
      label: 'Retail Trader Sources',
      updatedAt: new Date().toISOString().slice(0, 10),
      accent: '#a64e32',
      description: 'A source-by-source research view of public trader posts, extracted holdings snapshots, and closed-trade disclosures. Each record links back to its evidence.',
      capabilities: ['X posts', 'position snapshots', 'closed trade log', 'evidence links'],
    },
    sources,
    coverage,
    events,
    metrics: {
      x_posts: totalPosts,
      position_rows: totalPositionRows,
      sources_with_data: sourcesWithData,
      source_count: sources.length,
      sam_trades: samRows.length,
    },
    sam_note: `The ${samRows.length} Sam records are closed trades from a public log. Their percentage is a per-trade result, not an account return. ${verifiedEntries} entry dates are verified against linked trade detail pages; other entry dates remain unknown.`,
  };
}

function main() {
  const catalogDb = registry.openCatalog();
  let rebuiltIndex = false;
  let indexedPosts = 0;
  if (!fs.existsSync(DEFAULT_INDEX_PATH)) {
    indexedPosts = rebuildIndex().posts;
    rebuiltIndex = true;
  }
  const indexDb = openIndex();
  try {
    const payload = makePayload(catalogDb, indexDb);
    const html = renderRetailTraderReport(payload);
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, html, 'utf8');
    console.log(JSON.stringify({
      output: path.relative(ROOT, OUTPUT_PATH).replace(/\\/g, '/'),
      x_accounts: payload.sources.filter((source) => source.kind === 'x_account').length,
      archived_x_posts: payload.metrics.x_posts,
      parsed_position_rows: payload.metrics.position_rows,
      sam_closed_trades: payload.metrics.sam_trades,
      timeline_events: payload.events.length,
      bytes: Buffer.byteLength(html),
      rebuilt_x_index: rebuiltIndex,
      indexed_posts_on_rebuild: rebuiltIndex ? indexedPosts : undefined,
    }, null, 2));
  } finally {
    indexDb.close();
    catalogDb.close();
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('[retail-trader-dashboard] ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = { makePayload, normalizeCashtags, parseJson };
