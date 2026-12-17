'use strict';

/**
 * Build X positions + episodes into derived tables (Phase 7.3).
 *
 *   node tools/x_pipeline/buildPositions.js --handle H [--limit N] [--dry-run] [--json]
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { loadEnv } = require('../../src/transcript/loadEnv');
const registry = require('../../src/x/registry');
const { openIndex, DEFAULT_INDEX_PATH } = require('../../src/x/indexStore');
const { loadSevcikLexicon } = require('../../src/sevcik/lexicon');
const { ENGLISH_SYMBOL_STOPLIST } = require('../../src/t3live/englishNames');
const { xAllowList } = require('../../src/x/tickers');
const {
  EPISODES_PARSER_VERSION,
  parseHoldingsFromPost,
  snapshotsFromPositions,
  episodesFromPartialSnapshots,
} = require('../../src/x/positions');
const { parseTradePost } = require('../../src/x/tradeActions');
const { episodesFromSnapshots, episodesFromActions } = require('../../src/positions/episodes');
const { attachDerived } = require('../../src/db/derivedStore');

loadEnv();

const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i += 1; }
    } else out._.push(a);
  }
  return out;
}

function runImmediate(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw error;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.handle) {
    console.error('Usage: node tools/x_pipeline/buildPositions.js --handle H [--limit N] [--dry-run] [--json]');
    process.exit(1);
  }
  const catalogDb = registry.openCatalog();
  attachDerived(catalogDb);
  const schema = fs.readFileSync(path.join(ROOT, 'data/db/schema_derived.sql'), 'utf8');
  catalogDb.exec(schema);

  const account = registry.getAccount(catalogDb, String(args.handle));
  if (!account) {
    console.error('Handle not registered: @' + args.handle);
    process.exit(1);
  }
  const indexDb = openIndex();
  const requestedLimit = Number(args.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.floor(requestedLimit)
    : 0;
  let posts = [];
  try {
    const sql = `SELECT post_id AS id, post_id, created_at, text, handle,
                        in_reply_to_post_id, quoted_post_id, cashtags_json
                 FROM x_posts WHERE user_id = ? ORDER BY created_at DESC`
      + (limit ? ` LIMIT ${limit}` : '');
    posts = indexDb.prepare(sql).all(account.user_id);
  } finally {
    indexDb.close();
  }

  const lexicon = loadSevcikLexicon();
  // Drop common stoplist noise from holdings parse
  for (const word of ENGLISH_SYMBOL_STOPLIST || []) lexicon.delete(word);
  // The allow list for a BARE token. A cashtag is not gated by it --
  // the author named that instrument.
  const allow = xAllowList({ lexicon });

  const positions = [];
  const actions = [];
  for (const post of posts) {
    positions.push(...parseHoldingsFromPost(post, {
      lexicon, allow, handle: account.handle, accountId: account.account_id,
    }));
    actions.push(...parseTradePost(post, { lexicon, allow, handle: account.handle }));
  }

  const processedPostIds = new Set(posts.map((post) => String(post.post_id || post.id || '')).filter(Boolean));
  const storedPositions = catalogDb.prepare('SELECT * FROM x_positions WHERE handle = ?').all(account.handle);
  const retainedPositions = storedPositions.filter((row) => (
    row.source !== 'text_list'
    || (limit > 0 && !processedPostIds.has(String(row.snapshot_post_id || '')))
  ));
  // Vision rows only count when OCR corroborated that row. Keep unverified
  // evidence in x_positions for review, but do not use it to create episodes.
  const allPositions = [
    ...retainedPositions.filter((row) => Number(row.row_verified) === 1),
    ...positions,
  ];

  const storedActions = catalogDb.prepare('SELECT * FROM x_trade_actions WHERE handle = ?').all(account.handle);
  const retainedActions = limit > 0
    ? storedActions.filter((row) => !processedPostIds.has(String(row.post_id || '')))
    : [];
  const allActions = [...retainedActions, ...actions];

  const snapshots = snapshotsFromPositions(allPositions);
  const completeSnapshots = snapshots.filter((snapshot) => snapshot.snapshot_complete);
  const partialSnapshots = snapshots.filter((snapshot) => !snapshot.snapshot_complete);
  const snapEpisodes = episodesFromSnapshots(completeSnapshots, {
    accountVibe: '__none__',
    includeVibe: false,
  });
  const chronologicalActions = [...allActions].sort((a, b) => (
    String(a.posted_at || a.as_of_date || a.session_date || '').localeCompare(String(b.posted_at || b.as_of_date || b.session_date || ''))
      || String(a.post_id || '').localeCompare(String(b.post_id || ''))
  ));
  // THE CHAIN IS PER (TICKER, SIDE): a long and a short of one name are
  // two positions, not one.
  //
  // It used to be per ticker alone, and the shared builder takes ONE
  // side for a group -- so every action episode for a ticker took the
  // side of its FIRST row, and a flip was lost. Measured on the corpus
  // (2026-12-16): Keith McCullough's AAPL had a long mention open from
  // 2026-02-05 and a short ACTION episode open from 2026-09-30, and the
  // desk showed him holding both.
  const actionGroups = new Map();
  for (const action of chronologicalActions) {
    if (!action.ticker) continue;
    const key = `${action.ticker}|${action.side || 'long'}`;
    if (!actionGroups.has(key)) actionGroups.set(key, []);
    actionGroups.get(key).push(action);
  }
  const actionEpisodes = [];
  for (const group of actionGroups.values()) {
    actionEpisodes.push(...episodesFromActions(group.map((a) => ({
      ...a,
      session_date: a.session_date || a.as_of_date,
      account: account.handle,
    })), { account: account.handle, side: group[0].side || 'long' }));
  }
  const partialEpisodes = episodesFromPartialSnapshots(partialSnapshots, chronologicalActions);
  const snapshotEpisodes = [...snapEpisodes, ...partialEpisodes];
  const actionOnlyEpisodes = actionEpisodes.filter((actionEpisode) => (
    !snapshotEpisodes.some((snapshotEpisode) => (
      snapshotEpisode.ticker === actionEpisode.ticker
      && snapshotEpisode.account === actionEpisode.account
      && snapshotEpisode.side === actionEpisode.side
      && snapshotEpisode.entry_date <= (actionEpisode.exit_date || '9999-12-31')
      && actionEpisode.entry_date <= (snapshotEpisode.exit_date || '9999-12-31')
    ))
  ));
  // A text mention can parse as both a holding and an action ("long TSLA",
  // "bought TSLA"). Keep the snapshot episode when their lifetimes overlap;
  // action episodes still capture trades for symbols absent from snapshots.
  const episodes = [...snapshotEpisodes, ...actionOnlyEpisodes];

  if (!args['dry-run'] && !args.dryRun) {
    const posStmt = catalogDb.prepare(`
      INSERT INTO derived.x_positions (
        parser_version, account_id, handle, snapshot_post_id, as_of_date, as_of_basis,
        source, account_label, side, ticker, weight_pct, shares, avg_cost, market_value,
        gain_pct, snapshot_complete, row_verified, verify_detail, image_md5, evidence_text
      ) VALUES (
        @parser_version, @account_id, @handle, @snapshot_post_id, @as_of_date, @as_of_basis,
        @source, @account_label, @side, @ticker, @weight_pct, @shares, @avg_cost, @market_value,
        @gain_pct, @snapshot_complete, @row_verified, @verify_detail, @image_md5, @evidence_text
      )
    `);
    const actStmt = catalogDb.prepare(`
      INSERT INTO derived.x_trade_actions (
        parser_version, account_id, handle, post_id, as_of_date, ticker, action, side,
        price, size_pct, evidence_text
      ) VALUES (
        @parser_version, @account_id, @handle, @post_id, @as_of_date, @ticker, @action, @side,
        @price, @size_pct, @evidence_text
      )
      ON CONFLICT(post_id, ticker, action, parser_version) DO UPDATE SET
        evidence_text = excluded.evidence_text
    `);
    const epStmt = catalogDb.prepare(`
      INSERT INTO derived.x_episodes (
        parser_version, account_id, handle, ticker, side, entry_date, exit_date,
        entry_weight, exit_weight, entry_price, exit_price, source, evidence_json
      ) VALUES (
        @parser_version, @account_id, @handle, @ticker, @side, @entry_date, @exit_date,
        @entry_weight, @exit_weight, @entry_price, @exit_price, @source, @evidence_json
      )
    `);

    runImmediate(catalogDb, () => {
      if (limit > 0) {
        const deleteTextPosition = catalogDb.prepare("DELETE FROM derived.x_positions WHERE handle = ? AND source = 'text_list' AND snapshot_post_id = ?");
        const deleteAction = catalogDb.prepare('DELETE FROM derived.x_trade_actions WHERE handle = ? AND post_id = ?');
        for (const postId of processedPostIds) {
          deleteTextPosition.run(account.handle, postId);
          deleteAction.run(account.handle, postId);
        }
      } else {
        // Text extraction owns only text rows. Image evidence remains intact.
        catalogDb.prepare("DELETE FROM derived.x_positions WHERE handle = ? AND source = 'text_list'").run(account.handle);
        catalogDb.prepare('DELETE FROM derived.x_trade_actions WHERE handle = ?').run(account.handle);
      }
      catalogDb.prepare('DELETE FROM derived.x_episodes WHERE handle = ?').run(account.handle);
      for (const row of positions) {
        posStmt.run({
          parser_version: row.parser_version,
          account_id: account.account_id || '',
          handle: account.handle,
          snapshot_post_id: row.snapshot_post_id,
          as_of_date: row.as_of_date,
          as_of_basis: row.as_of_basis,
          source: row.source,
          account_label: row.account_label || '',
          side: row.side,
          ticker: row.ticker,
          weight_pct: row.weight_pct,
          shares: row.shares,
          avg_cost: row.avg_cost,
          market_value: row.market_value,
          gain_pct: row.gain_pct,
          snapshot_complete: row.snapshot_complete,
          row_verified: row.row_verified,
          verify_detail: row.verify_detail,
          image_md5: row.image_md5,
          evidence_text: row.evidence_text,
        });
      }
      for (const row of actions) {
        actStmt.run({
          parser_version: row.parser_version,
          account_id: account.account_id || '',
          handle: account.handle,
          post_id: row.post_id,
          as_of_date: row.as_of_date,
          ticker: row.ticker,
          action: row.action,
          side: row.side || 'long',
          price: row.price,
          size_pct: row.size_pct,
          evidence_text: row.evidence_text,
        });
      }
      for (const row of episodes) {
        epStmt.run({
          parser_version: EPISODES_PARSER_VERSION,
          account_id: account.account_id || '',
          handle: account.handle,
          ticker: row.ticker,
          side: row.side || 'long',
          entry_date: row.entry_date || '',
          exit_date: row.exit_date || '',
          entry_weight: row.entry_weight != null ? row.entry_weight : null,
          exit_weight: row.exit_weight != null ? row.exit_weight : null,
          entry_price: row.entry_price != null ? row.entry_price : null,
          exit_price: row.exit_price != null ? row.exit_price : null,
          source: row.actions ? 'actions' : 'snapshots',
          evidence_json: JSON.stringify(row.actions || row.source_post_ids || []),
        });
      }
    });
  }

  const result = {
    handle: account.handle,
    posts: posts.length,
    positions: positions.length,
    actions: actions.length,
    episodes: episodes.length,
    dry_run: Boolean(args['dry-run'] || args.dryRun),
  };
  if (args.json) console.log(JSON.stringify({ ...result, sample_positions: positions.slice(0, 10), sample_episodes: episodes.slice(0, 10) }, null, 2));
  else {
    console.log(`@${account.handle}: ${positions.length} position row(s), ${actions.length} action(s), ${episodes.length} episode(s) from ${posts.length} post(s)`
      + `${result.dry_run ? ' (dry-run)' : ''}`);
  }
  catalogDb.close();
}

if (require.main === module) main();

module.exports = { main };

