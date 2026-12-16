'use strict';

/**
 * The X (x.com) source CLI. See docs/x-source-plan.md.
 *
 *   init                         create the tables and folders
 *   add --handle H [--profile P] [--display-name NAME] [--person K] [--since YYYY-MM-DD] [--replies self|none] [--kinds setups,positions]
 *   list
 *   status --handle H [--json]
 *
 *   lookup --handle H                                   API, one user read ($0.01)
 *   estimate --handle H --budget-usd N --yes [--since D] [--until D]
 *                                                       API count requests ($0.01 each): posts and read cost per year
 *   crawl --route api --handle H --budget-usd N --yes [--since D] [--until D] [--unit year|month] [--max-posts N] [--incremental]
 *   crawl --route browser --handle H [--since D] [--until D] [--unit month|week] [--max-windows N] [--window-id ID]
 *         [--concurrency 1|2] [--headed|--headless] [--human] [--oldest-first] [--skip-if-covered N] [--query all|split|originals] [--report json]
 *                                                       free (the user's own session, no API credits). Default headless + moderate pace.
 *                                                       --human: one headed tab, slower jittered scrolls, reading pauses,
 *                                                       longer cool-downs, fatter rate reserve (fewer challenges).
 *                                                       originals asks only for posts that are not replies
 *   crawl --route agent --handle H                      print the agentic runbook / prompt and the import command
 *   browser-import-cookies [--file EXPORT.json] [--headed]
 *                                                       carry an existing X session into the profile: X_AUTH_TOKEN
 *                                                       and X_CT0 from .env (or a Cookie-Editor export), then check it
 *   browser-login                                       open the browser profile and log into X by hand (once)
 *
 *   import --handle H (--raw-dir DIR | --file FILE)     import raw captures or agent JSONL
 *   rebuild-index                                       rebuild the untracked index from the tracked archive
 *   media --handle H [--limit N]                        download the photos of archived posts
 *   ocr --handle H [--limit N]                          Tesseract OCR of downloaded photos (cached)
 *   vision --handle H --budget-usd N --yes [--limit N] [--provider minimax|anthropic] [--model M]
 *                                                       vision reading of portfolio/position screenshots (MiniMax by
 *                                                       default: MiniMax-M3.1-Flash, or --model MiniMax-M3)
 *   claims --handle H [--limit N] [--dry-run] [--json]  extract text claims (Phase 6) into x_signals
 *
 * Credentials come from .env (never printed): X_BEARER_TOKEN for the API,
 * X_AUTH_TOKEN + X_CT0 (the session cookies) for the browser, and
 * MINIMAX_API_KEY for the vision reader (ANTHROPIC_API_KEY with --provider anthropic).
 */

const path = require('node:path');

process.removeAllListeners('warning');

// When the agent shell or the user kills a long crawl, finish the run row so
// it does not stay "running" forever with a dead process.
const activeBrowserRun = { catalogDb: null, runId: null, account: null, rawDir: '' };
const BROWSER_LOCK = path.resolve(__dirname, '..', 'data', 'x_pipeline', '.browser.lock');

/**
 * Finish a crawl that was interrupted: run row, any windows still "running"
 * for that run, and the session lock. Without this, a SIGHUP leaves the DB
 * claiming the crawl is live and blocks the next start.
 */
function abandonActiveBrowserCrawl(why) {
  if (!activeBrowserRun.catalogDb || !activeBrowserRun.runId) return;
  const db = activeBrowserRun.catalogDb;
  const runId = activeBrowserRun.runId;
  const reason = String(why || 'abandoned').slice(0, 200);
  const now = new Date().toISOString();
  try {
    db.prepare(`
      UPDATE x_crawl_windows
      SET status = 'partial',
          stop_reason = CASE WHEN IFNULL(stop_reason, '') = '' THEN ? ELSE stop_reason END,
          updated_at = ?
      WHERE last_run_id = ? AND status = 'running'
    `).run(reason, now, runId);
  } catch (_) { /* best-effort */ }
  try {
    // eslint-disable-next-line global-require
    const reg = require('../src/x/registry');
    reg.finishRun(db, runId, {
      status: 'partial',
      stopReason: reason,
      account: activeBrowserRun.account,
      rawDir: activeBrowserRun.rawDir,
      command: process.argv.slice(2).join(' '),
    });
  } catch (_) { /* best-effort */ }
  try {
    const fs = require('node:fs');
    if (fs.existsSync(BROWSER_LOCK)) {
      const holder = JSON.parse(fs.readFileSync(BROWSER_LOCK, 'utf8'));
      if (!holder || !holder.pid || Number(holder.pid) === process.pid) {
        fs.rmSync(BROWSER_LOCK, { force: true });
      }
    }
  } catch (_) { /* best-effort */ }
  activeBrowserRun.runId = null;
}

function installCrawlExitHooks() {
  let exiting = false;
  const onSignal = (sig) => {
    if (exiting) return;
    exiting = true;
    abandonActiveBrowserCrawl(`signal_${String(sig).toLowerCase()}`);
    process.exit(130);
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    try { process.on(sig, () => onSignal(sig)); } catch (_) { /* Windows may lack SIGHUP */ }
  }
}
installCrawlExitHooks();

process.on('warning', () => {});

const { loadEnv } = require('../src/transcript/loadEnv');
const registry = require('../src/x/registry');
const { openIndex, rebuildIndex, markDeleted, DEFAULT_INDEX_PATH } = require('../src/x/indexStore');
const { DEFAULT_ARCHIVE_ROOT } = require('../src/x/archive');
const { DEFAULT_RAW_ROOT, listRawFiles, makeRunTag, normalizeEnvelope, readRaw } = require('../src/x/rawStore');
const { importRecords, filteredTotal } = require('../src/x/importer');
const { describeProblem, readCookieExport, sessionCookiesFromEnv } = require('../src/x/browser/cookies');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i += 1;
      }
    } else {
      out._.push(arg);
    }
  }
  return out;
}

function fail(message, code = 1) {
  console.error(`[x] ${message}`);
  process.exit(code);
}

/** node:sqlite DatabaseSync has no better-sqlite3 .transaction(); use BEGIN/COMMIT. */
function runImmediate(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }
}

function requireAccount(catalogDb, args) {
  if (!args.handle) fail('--handle is required');
  const account = registry.getAccount(catalogDb, String(args.handle));
  if (!account) fail(`@${args.handle} is not registered. Run: node tools/runXPipeline.js add --handle ${args.handle}`);
  return account;
}

/**
 * The accounts a whole-corpus run covers.
 *
 * `npm run x:claims` has no handle to pass, and a script that always
 * fails is a script nobody runs. With no --handle the run covers every
 * ENABLED account, which is what the script means.
 *
 * @param {import('node:sqlite').DatabaseSync} catalogDb
 * @returns {object[]}
 */
function enabledAccounts(catalogDb) {
  return registry.listAccounts(catalogDb).filter((account) => Number(account.enabled) === 1 && account.user_id);
}

/**
 * A hit, as the table stores it.
 *
 * The scoring engine answers with a BOOLEAN and the column is an
 * INTEGER, and node:sqlite refuses to bind a boolean: "Provided value
 * cannot be bound to SQLite parameter 10".
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function hitToInt(value) {
  if (value === null || value === undefined) return null;
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;
  return null;
}

function relative(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

/**
 * The X session cookies: from a Cookie-Editor export (--file) or from
 * .env (X_AUTH_TOKEN, X_CT0). Fails naming the cookies -- never a value.
 */
function sessionCookiesOrFail(args) {
  let result;
  if (args.file) {
    try {
      result = readCookieExport(String(args.file));
    } catch (error) {
      return fail(error.message);
    }
  } else {
    loadEnv();
    result = sessionCookiesFromEnv();
  }
  const problem = describeProblem(result);
  if (problem) fail(`the X session cookies are not usable -- ${problem}`);
  return result.cookies;
}

function apiClient() {
  loadEnv();
  // eslint-disable-next-line global-require
  const { createXApiClient } = require('../src/x/apiClient');
  return createXApiClient({
    bearerToken: process.env.X_BEARER_TOKEN,
    log: (line) => console.log(line),
  });
}

/**
 * The spending cap for an account, for TODAY.
 *
 * X bills a resource once per UTC DAY, so the cap is per account per UTC
 * day: a run that is interrupted and resumed, or a second run the same
 * day, must not start at $0. The day's spend so far is read from the
 * ledger and the budget starts there.
 *
 * @param {object} catalogDb
 * @param {object} args
 * @param {number} fallbackUsd
 * @param {object} [account]
 * @returns {object} the budget
 */
function budgetFrom(catalogDb, args, fallbackUsd, account) {
  // eslint-disable-next-line global-require
  const { createBudget } = require('../src/x/apiBudget');
  const budgetUsd = args['budget-usd'] === undefined ? fallbackUsd : Number(args['budget-usd']);
  if (!(budgetUsd >= 0)) fail('--budget-usd must be a number');
  let startingSpend = 0;
  let startingPosts = 0;
  if (account && account.account_id) {
    const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const spent = registry.apiSpendSince(catalogDb, account.account_id, dayStart);
    startingSpend = spent.usd;
    startingPosts = spent.posts;
    if (spent.usd > 0) {
      console.log(`[x] this account has already spent $${spent.usd.toFixed(3)} today (${spent.posts} posts); `
        + 'the budget starts there');
    }
  }
  return createBudget({
    budgetUsd,
    maxPosts: args['max-posts'] ? Number(args['max-posts']) : undefined,
    startingSpend,
    startingPosts,
  });
}

/**
 * Close a run, and record it in the shared `catalog_runs` table.
 *
 * @param {object} catalogDb
 * @param {number} runId
 * @param {string} status
 * @param {string} [stopReason]
 * @param {object} [account]
 * @param {string} [rawDir]
 */
function finishRun(catalogDb, runId, status, stopReason = '', account = null, rawDir = '') {
  try {
    if (runId) {
      const now = new Date().toISOString();
      const reason = String(stopReason || status || 'run_finished').slice(0, 200);
      catalogDb.prepare(`
        UPDATE x_crawl_windows
        SET status = 'partial',
            stop_reason = CASE WHEN IFNULL(stop_reason, '') = '' THEN ? ELSE stop_reason END,
            updated_at = ?
        WHERE last_run_id = ? AND status = 'running'
      `).run(reason, now, runId);
    }
  } catch (_) { /* best-effort */ }
  registry.finishRun(catalogDb, runId, {
    status, stopReason, account, rawDir, command: process.argv.slice(2).join(' '),
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (!command || command === 'help' || args.help) {
    console.log(require('node:fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^'use strict';\s*\/\*\*?/, ''));
    return;
  }

  const catalogDb = registry.openCatalog();
  try {
    if (command === 'init') {
      openIndex().close();
      console.log(`[x] catalog tables ready in ${relative(registry.CATALOG_DB_PATH)}`);
      console.log(`[x] index ready at ${relative(DEFAULT_INDEX_PATH)} (untracked)`);
      console.log(`[x] archive root ${relative(DEFAULT_ARCHIVE_ROOT)} (tracked)`);
      return;
    }

    if (command === 'add') {
      if (!args.handle) fail('--handle is required');
      const account = registry.addAccount(catalogDb, {
        handle: String(args.handle),
        profile: args.profile ? String(args.profile) : undefined,
        displayName: args['display-name'] ? String(args['display-name']) : undefined,
        personKey: args.person ? String(args.person) : undefined,
        backfillSince: args.since ? String(args.since) : undefined,
        includeReplies: args.replies ? String(args.replies) : undefined,
        declaredKinds: args.kinds ? String(args.kinds) : undefined,
        userId: args['user-id'] ? String(args['user-id']) : undefined,
      });
      console.log(JSON.stringify(account, null, 2));
      return;
    }

    if (command === 'list') {
      const rows = registry.listAccounts(catalogDb);
      if (!rows.length) console.log('(no X accounts registered)');
      for (const row of rows) {
        console.log(`@${row.handle}  user=${row.user_id || '?'}  profile=${row.profile}  replies=${row.include_replies}`
          + `  since=${row.backfill_since || 'all'}${row.person_key ? `  person=${row.person_key}` : ''}`
          + `${row.tweet_count_at_lookup !== null ? `  posts_at_lookup=${row.tweet_count_at_lookup}` : ''}`);
      }
      return;
    }

    if (command === 'status') {
      const account = requireAccount(catalogDb, args);
      const status = registry.accountStatus(catalogDb, account.account_id);
      const indexDb = openIndex();
      const posts = account.user_id
        ? indexDb.prepare(`SELECT COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last,
            SUM(media_count > 0) AS with_media FROM x_posts WHERE user_id = ?`).get(account.user_id)
        : { n: 0 };
      indexDb.close();
      const payload = { account, posts, ...status };
      if (args.json) console.log(JSON.stringify(payload, null, 2));
      else {
        console.log(`@${account.handle} (user ${account.user_id || 'not resolved yet'})`);
        console.log(`  archived posts: ${posts.n}${posts.n ? ` (${posts.first} .. ${posts.last}, ${posts.with_media} with media)` : ''}`);
        console.log(`  API spend so far (estimate): $${status.api_spend_usd.toFixed(3)}`);
        for (const w of status.windows) {
          console.log(`  windows ${w.route}/${w.query_kind} ${w.status}: ${w.n} (posts seen ${w.seen || 0}${w.expected ? ` of ~${w.expected}` : ''})`);
        }
        for (const run of status.runs) {
          console.log(`  run ${run.id} ${run.route} ${run.status} ${run.started_at} seen=${run.posts_seen} new=${run.posts_new}`
            + ` filtered=${run.posts_filtered} $${Number(run.api_cost_usd_est).toFixed(3)}${run.stop_reason ? ` stop=${run.stop_reason}` : ''}`);
        }
      }
      return;
    }

    if (command === 'lookup') {
      const account = requireAccount(catalogDb, args);
      // eslint-disable-next-line global-require
      const { lookupAccount } = require('../src/x/crawlApi');
      const client = apiClient();
      const runId = registry.startRun(catalogDb, { accountId: account.account_id, route: 'api', runTag: makeRunTag('lookup', account.handle) });
      try {
        const updated = await lookupAccount({
          catalogDb, client, budget: budgetFrom(catalogDb, args, 0.05, account), account, runId, log: console.log,
        });
        finishRun(catalogDb, runId, 'ok', '', updated);
        console.log(JSON.stringify(updated, null, 2));
      } catch (error) {
        finishRun(catalogDb, runId, 'failed', error.message.slice(0, 300), account);
        throw error;
      }
      return;
    }

    if (command === 'estimate') {
      const account = requireAccount(catalogDb, args);
      if (!args.yes) fail('estimate makes paid count requests ($0.01 each). Add --yes (and --budget-usd, default 3).');
      // eslint-disable-next-line global-require
      const { estimate, lookupAccount, todayUtc, ARCHIVE_START } = require('../src/x/crawlApi');
      const client = apiClient();
      const budget = budgetFrom(catalogDb, args, 3, account);
      const runId = registry.startRun(catalogDb, { accountId: account.account_id, route: 'api', runTag: makeRunTag('estimate', account.handle) });
      try {
        let current = account;
        if (!current.user_id) current = await lookupAccount({ catalogDb, client, budget, account: current, runId, log: console.log });
        const since = String(args.since || current.backfill_since || ARCHIVE_START);
        const until = String(args.until || todayUtc());
        const result = await estimate({ catalogDb, client, budget, account: current, since, until, runId, log: console.log });
        registry.updateRun(catalogDb, runId, { api_cost_usd_est: budget.spent });
        finishRun(catalogDb, runId, result.complete ? 'ok' : 'partial', result.complete ? '' : 'budget', current);
        console.log(`\n@${current.handle} ${since} .. ${until} (exclusive)`);
        for (const [kind, data] of Object.entries(result.kinds)) {
          console.log(`  ${kind.padEnd(13)} ${String(data.total).padStart(7)} posts   query: ${data.query}`);
          for (const [year, n] of Object.entries(data.byYear).sort()) console.log(`      ${year}: ${n}`);
        }
        console.log(`  TOTAL ${result.posts} posts -> a full API backfill would cost about $${result.readCost}`
          + ` (at $${budget.pricing.post_read}/post; an upper bound)`);
        console.log(`  this estimate cost $${budget.spent.toFixed(2)} (${result.requests} count requests)`
          + `${result.complete ? '' : ' -- INCOMPLETE, the budget ran out'}`);
      } catch (error) {
        finishRun(catalogDb, runId, 'failed', error.message.slice(0, 300), account);
        throw error;
      }
      return;
    }

    if (command === 'browser-import-cookies') {
      // eslint-disable-next-line global-require
      const { importSession } = require('../src/x/crawlBrowser');
      // Headless unless --headed: nothing here needs a person at the window.
      const result = await importSession({ cookies: sessionCookiesOrFail(args), log: console.log, headless: !args.headed });
      console.log(JSON.stringify(result, null, 2));
      if (!result.loggedIn) {
        fail(`X did not accept the session (${result.stop_reason}). Copy fresh auth_token and ct0 values from a `
          + 'window where you are logged in, and do not log out of that window.', 3);
      }
      if (args.file) console.log('[x] the session is in the profile now -- delete the cookie export file.');
      return;
    }

    if (command === 'browser-login') {
      // eslint-disable-next-line global-require
      const { browserLogin } = require('../src/x/crawlBrowser');
      const result = await browserLogin({ log: console.log });
      if (!result.loggedIn) fail('login was not completed in time');
      return;
    }

    if (command === 'crawl') {
      const account = requireAccount(catalogDb, args);
      const route = String(args.route || 'api');
      if (route === 'agent') {
        printAgentInstructions(account);
        return;
      }
      if (route === 'api') {
        if (!args.yes) fail('an API crawl reads paid posts ($0.005 each). Run `estimate` first, then add --yes --budget-usd N.');
        if (args['budget-usd'] === undefined) fail('--budget-usd is required for an API crawl');
        loadEnv();
        if (!process.env.X_BEARER_TOKEN) fail('X_BEARER_TOKEN is not set (put it in .env -- see docs/x-source-plan.md)');
      }
      const runTag = makeRunTag(route, account.handle);
      const rawDir = path.join(DEFAULT_RAW_ROOT, runTag);
      const indexDb = openIndex();
      const runId = registry.startRun(catalogDb, { accountId: account.account_id, route, runTag, rawDir });
      try {
        if (route === 'api') {
          if (!args.yes) fail('an API crawl reads paid posts ($0.005 each). Run `estimate` first, then add --yes --budget-usd N.');
          if (args['budget-usd'] === undefined) fail('--budget-usd is required for an API crawl');
          // eslint-disable-next-line global-require
          const { crawlWindows, incrementalSince, lookupAccount, todayUtc } = require('../src/x/crawlApi');
          const client = apiClient();
          let current = account;
          const budget = budgetFrom(catalogDb, args, 0, current);
          if (!current.user_id) current = await lookupAccount({ catalogDb, client, budget, account: current, runId, log: console.log });
          let since = args.since ? String(args.since) : undefined;
          if (args.incremental) {
            since = incrementalSince(catalogDb, current) || current.backfill_since || undefined;
            if (!since) fail('nothing to increment from: no complete window yet. Run a backfill first.');
          }
          const until = String(args.until || todayUtc());
          if (since && since >= until) {
            console.log(`[x] already up to date (through ${since})`);
            finishRun(catalogDb, runId, 'ok', '', current, rawDir);
            return;
          }
          const result = await crawlWindows({
            catalogDb, indexDb, client, budget, account: current, runId, rawDir, since, until,
            unit: args.unit ? String(args.unit) : (args.incremental ? 'month' : 'year'), log: console.log,
          });
          finishRun(catalogDb, runId, result.status, result.stopReason, current, rawDir);
          console.log(JSON.stringify({ route: 'api', handle: current.handle, ...result, spent_usd: budget.spent, run_id: runId }, null, 2));
          return;
        }
        if (route === 'browser') {
          if (args.query !== undefined && !['all', 'split', 'originals'].includes(String(args.query))) {
            fail('--query is all, split, or originals');
          }
          // eslint-disable-next-line global-require
          const { crawlBrowserWindows } = require('../src/x/crawlBrowser');
          // eslint-disable-next-line global-require
          const { resolveBrowserPacing } = require('../src/x/browser/humanProfile');
          loadEnv();
          const session = sessionCookiesFromEnv();
          const pacing = resolveBrowserPacing({
            human: Boolean(args.human),
            concurrency: args.concurrency !== undefined ? Number(args.concurrency) : undefined,
            headed: args.headed ? true : undefined,
            headless: args.headless ? true : (args.headed ? false : undefined),
            'pause-ms': args['pause-ms'],
            'cooldown-ms': args['cooldown-ms'],
            'scroll-delta': args['scroll-delta'],
            'rate-reserve': args['rate-reserve'],
            'reading-every': args['reading-every'],
            'reading-pause-ms': args['reading-pause-ms'],
          });
          activeBrowserRun.catalogDb = catalogDb;
          activeBrowserRun.runId = runId;
          activeBrowserRun.account = account;
          activeBrowserRun.rawDir = rawDir;
          const report = await crawlBrowserWindows({
            catalogDb, indexDb, account, runId, rawDir,
            sessionCookies: session.missing.length || session.malformed.length ? [] : session.cookies,
            since: args.since ? String(args.since) : undefined,
            until: args.until ? String(args.until) : undefined,
            unit: args.unit ? String(args.unit) : undefined,
            maxWindows: args['max-windows'] ? Number(args['max-windows']) : undefined,
            windowId: args['window-id'] ? Number(args['window-id']) : undefined,
            human: pacing.human,
            pacing,
            headless: pacing.headless,
            concurrency: pacing.concurrency,
            queryMode: args.query === 'split' ? 'split' : (args.query === 'originals' ? 'originals' : 'all_own'),
            oldestFirst: Boolean(args['oldest-first']),
            // Skip windows already dense in the index (default on with --human deep backfill).
            skipIfCovered: args['skip-if-covered'] !== undefined
              ? Number(args['skip-if-covered'])
              : (args.human ? 200 : 0),
            log: args.report === 'json' ? (line) => console.error(line) : console.log,
          });
          activeBrowserRun.runId = null;
          finishRun(catalogDb, runId, report.status, report.stop_reason, account, rawDir);
          console.log(JSON.stringify(report, null, 2));
          if (report.status !== 'ok') process.exitCode = report.stop_reason === 'account_locked' ? 4 : 3;
          return;
        }
        fail(`unknown route ${route} (api | browser | agent)`);
      } catch (error) {
        finishRun(catalogDb, runId, 'failed', String(error.message).slice(0, 300), account, rawDir);
        throw error;
      } finally {
        indexDb.close();
      }
    }

    if (command === 'import') {
      const account = requireAccount(catalogDb, args);
      const files = args['raw-dir'] ? listRawFiles(path.resolve(String(args['raw-dir'])))
        : (args.file ? [path.resolve(String(args.file))] : fail('--raw-dir or --file is required'));
      const indexDb = openIndex();
      const runId = registry.startRun(catalogDb, { accountId: account.account_id, route: 'import', runTag: makeRunTag('import', account.handle) });
      const totals = { files: 0, seen: 0, new: 0, updated: 0, filtered: 0, invalid: 0, rejected: 0, otherUser: 0 };
      try {
        for (const file of files) {
          let current = registry.getAccount(catalogDb, account.account_id);
          const known = new Map(current.user_id ? [[current.handle, current.user_id]] : []);
          for (const envelope of readRaw(file)) {
            const { records, rejected } = normalizeEnvelope(envelope, { knownUsers: known });
            totals.rejected += rejected.length;
            // A post X says it no longer has is an OBSERVATION, and it is
            // recorded: a deletion that is not recorded is a deletion
            // nobody can see (and the compliance pass cannot honour).
            for (const item of rejected) {
              if (!item.post_id) continue;
              markDeleted(indexDb, item.post_id, { runId, source: envelope.route || '', detail: item.reason || '' });
            }
            const result = importRecords({ catalogDb, indexDb, account: current, records });
            current = registry.getAccount(catalogDb, account.account_id);
            totals.seen += result.seen;
            totals.new += result.new;
            totals.updated += result.updated;
            totals.filtered += filteredTotal(result.filtered);
            totals.invalid += result.invalid.length;
            totals.otherUser += result.otherUser;
            if (result.otherUser) {
              console.error(`[x] ${result.otherUser} post(s) belong to another user id and were not imported`);
            }
            if (result.identityError) console.error(`[x] ${result.identityError}`);
            for (const bad of result.invalid.slice(0, 3)) console.error(`[x] invalid ${bad.post_id}: ${bad.errors.join('; ')}`);
          }
          totals.files += 1;
        }
        registry.updateRun(catalogDb, runId, {
          posts_seen: totals.seen, posts_new: totals.new, posts_updated: totals.updated, posts_filtered: totals.filtered,
          posts_other_user: totals.otherUser, posts_rejected: totals.rejected,
        });
        finishRun(catalogDb, runId, 'ok', '', account);
        console.log(JSON.stringify(totals, null, 2));
      } finally {
        indexDb.close();
      }
      return;
    }

    if (command === 'rebuild-index') {
      const result = rebuildIndex();
      console.log(`[x] rebuilt the index from the archive: ${result.posts} posts`);
      return;
    }


    if (command === 'claims') {
      // eslint-disable-next-line global-require
      const { extractClaimsFromPost, PARSER_VERSION } = require('../src/x/textClaims');
      // eslint-disable-next-line global-require
      const { loadSevcikLexicon } = require('../src/sevcik/lexicon');
      // eslint-disable-next-line global-require
      const { ENGLISH_SYMBOL_STOPLIST } = require('../src/t3live/englishNames');
      // eslint-disable-next-line global-require
      const { xAllowList } = require('../src/x/tickers');
      // eslint-disable-next-line global-require
      const { attachDerived, ensureDerivedSchema, derivedPathFor, tableHome } = require('../src/db/derivedStore');
      attachDerived(catalogDb);
      ensureDerivedSchema(derivedPathFor(catalogDb));

      // WITH NO --handle, EVERY ENABLED ACCOUNT. The npm script has no
      // handle to pass, and a script that always fails is a script
      // nobody runs.
      const accounts = args.handle
        ? [requireAccount(catalogDb, args)]
        : enabledAccounts(catalogDb);
      if (!accounts.length) fail('no enabled account has a user_id. Run lookup first.');

      const lexicon = loadSevcikLexicon();
      const allow = xAllowList({ lexicon });
      const dry = args['dry-run'] || args.dryRun;
      const totals = [];

      for (const account of accounts) {
        const indexDb = openIndex();
        let posts = [];
        try {
          if (!account.user_id) fail(`@${account.handle} has no user_id yet. Run lookup first.`);
          const limit = args.limit ? Math.max(1, Number(args.limit)) : 0;
          // cashtags_json is the platform's OWN record of the cashtags in
          // the post. It is the instrument the author named, and without
          // it the extractor had to guess one out of the prose.
          const sql = `SELECT post_id AS id, post_id, created_at, text, handle, cashtags_json
                       FROM x_posts WHERE user_id = ? ORDER BY created_at DESC`
            + (limit ? ` LIMIT ${limit}` : '');
          posts = indexDb.prepare(sql).all(account.user_id);
        } finally {
          indexDb.close();
        }

          const claims = [];
          for (const post of posts) {
            claims.push(...extractClaimsFromPost(post, {
              lexicon,
              allow,
              handle: account.handle,
              symbolStoplist: ENGLISH_SYMBOL_STOPLIST,
            }));
          }

      if (!args['dry-run'] && !args.dryRun && claims.length) {
        // The confidence SCORE, added at runtime if the table was created
        // before it -- the same pattern as `src/sources/store.js`. Without
        // it the ledger read the LABEL as a number, got NaN, and every X
        // call sat in the ledger with no confidence at all.
        const sHome = tableHome(catalogDb, 'x_signals') || 'main';
        const haveSignalCols = new Set(catalogDb.prepare(`PRAGMA ${sHome}.table_info(x_signals)`).all().map((c) => c.name));
        if (!haveSignalCols.has('confidence_score')) {
          catalogDb.exec(`ALTER TABLE ${sHome}.x_signals ADD COLUMN confidence_score REAL`);
        }
        const stmt = catalogDb.prepare(`
          INSERT INTO derived.x_signals (
            account_id, handle, post_id, posted_at, as_of_date, ticker, bias, action,
            confidence, confidence_score, claim_kind, evidence_text, evidence_index, parser_version
          ) VALUES (
            @account_id, @handle, @post_id, @posted_at, @as_of_date, @ticker, @bias, @action,
            @confidence, @confidence_score, @claim_kind, @evidence_text, @evidence_index, @parser_version
          )
          ON CONFLICT(post_id, ticker, bias, claim_kind, evidence_index, parser_version) DO UPDATE SET
            evidence_text = excluded.evidence_text,
            confidence = excluded.confidence,
            confidence_score = excluded.confidence_score,
            action = excluded.action
        `);
        runImmediate(catalogDb, () => {
          // A FULL-HANDLE REPLACE, and it is not scoped to the parser
          // version: a run with the new rules must not leave the old
          // rules' rows behind. The old rules published 204 tickers the
          // author never wrote, and a row that survives a re-run is a
          // row the corpus can still be asked about.
          //
          // A LIMITED run touches only the posts it read, and only its
          // own parser version.
          if (!(Number(args.limit) > 0)) {
            catalogDb.prepare('DELETE FROM derived.x_signals WHERE handle = ?')
              .run(account.handle);
          } else {
            catalogDb.prepare('DELETE FROM derived.x_signals WHERE handle = ? AND parser_version = ?')
              .run(account.handle, PARSER_VERSION);
          }
          for (const row of claims) {
            stmt.run({
              account_id: account.account_id || '',
              handle: row.handle || account.handle,
              post_id: row.post_id,
              posted_at: row.posted_at || '',
              as_of_date: row.as_of_date || '',
              ticker: row.ticker,
              bias: row.bias || '',
              action: row.action || '',
              confidence: String(row.confidence ?? ''),
              confidence_score: row.confidence_score ?? null,
              claim_kind: row.claim_kind || 'forward',
              evidence_text: row.evidence_text || '',
              evidence_index: row.evidence_index || 0,
              parser_version: row.parser_version || PARSER_VERSION,
            });
          }
        });
      }

      if (args.json) console.log(JSON.stringify({ handle: account.handle, posts: posts.length, claims }, null, 2));
      else {
        console.log(`@${account.handle}: ${claims.length} claim(s) from ${posts.length} post(s) [${PARSER_VERSION}]`
          + `${dry ? ' (dry-run)' : ''}`);
        for (const row of claims.slice(0, 20)) {
          console.log(`  ${row.as_of_date || '?'}  ${row.ticker.padEnd(6)}  ${String(row.bias).padEnd(8)}  ${(row.evidence_text || '').slice(0, 80)}`);
        }
        if (claims.length > 20) console.log(`  ... and ${claims.length - 20} more`);
      }
        totals.push({ handle: account.handle, posts: posts.length, claims: claims.length });
      }

      if (args.json) {
        console.log(JSON.stringify({ totals }, null, 2));
      } else if (totals.length > 1) {
        console.log(`total: ${totals.reduce((n, t) => n + t.claims, 0)} claim(s) from ${totals.length} account(s)`);
      }
      return;
    }


    if (command === 'positions') {
      // eslint-disable-next-line global-require
      require('./x_pipeline/buildPositions').main();
      return;
    }

    if (command === 'setups') {
      const account = requireAccount(catalogDb, args);
      // eslint-disable-next-line global-require
      const { openIndex } = require('../src/x/indexStore');
      // eslint-disable-next-line global-require
      const { loadSevcikLexicon } = require('../src/sevcik/lexicon');
      // eslint-disable-next-line global-require
      const { ENGLISH_SYMBOL_STOPLIST } = require('../src/t3live/englishNames');
      // eslint-disable-next-line global-require
      const { extractSetupsFromPosts } = require('../src/x/setups');
      // eslint-disable-next-line global-require
      const {
        PARSER_VERSION: SETUP_LIFECYCLE_PARSER_VERSION,
        linkSetupLifecycles,
      } = require('../src/x/setupLifecycle');
      // eslint-disable-next-line global-require
      const { attachDerived } = require('../src/db/derivedStore');
      attachDerived(catalogDb);
      catalogDb.exec(require('node:fs').readFileSync(require('node:path').join(ROOT, 'data/db/schema_derived.sql'), 'utf8'));
      const indexDb = openIndex();
      let posts = [];
      try {
        const limit = args.limit ? Number(args.limit) : 0;
        const sql = `SELECT post_id AS id, post_id, created_at, text, handle,
                            in_reply_to_post_id, quoted_post_id
                     FROM x_posts WHERE user_id = ? ORDER BY created_at DESC`
          + (limit ? ` LIMIT ${limit}` : '');
        posts = indexDb.prepare(sql).all(account.user_id);
      } finally { indexDb.close(); }
      const lexicon = loadSevcikLexicon();
      for (const w of ENGLISH_SYMBOL_STOPLIST || []) lexicon.delete(w);
      const rawSetups = extractSetupsFromPosts(posts, { lexicon, handle: account.handle });
      const setups = linkSetupLifecycles(rawSetups, posts);
      if (!args['dry-run'] && !args.dryRun) {
        const stmt = catalogDb.prepare(`
          INSERT INTO x_setups (
            parser_version, account_id, handle, post_id, as_of_date, ticker, bias, side,
            trigger_price, stop_price, target_price, pattern, timeframe, state, final_state,
            triggered_at, closed_at, evidence_text, history_json
          ) VALUES (
            @parser_version, @account_id, @handle, @post_id, @as_of_date, @ticker, @bias, @side,
            @trigger_price, @stop_price, @target_price, @pattern, @timeframe, @state, @final_state,
            @triggered_at, @closed_at, @evidence_text, @history_json
          )
          ON CONFLICT(post_id, ticker, parser_version) DO UPDATE SET
            state = excluded.state,
            final_state = excluded.final_state,
            history_json = excluded.history_json,
            evidence_text = excluded.evidence_text
        `);
        const hasLimit = Number(args.limit) > 0;
        const deleteAccount = catalogDb.prepare('DELETE FROM x_setups WHERE handle = ?');
        const deletePost = catalogDb.prepare('DELETE FROM x_setups WHERE handle = ? AND post_id = ?');
        runImmediate(catalogDb, () => {
          if (!hasLimit) {
            // A full rebuild replaces every parser generation and removes
            // setups that the current parser no longer recognizes.
            deleteAccount.run(account.handle);
          } else {
            // A limited run only owns the posts it actually reprocessed.
            for (const postId of new Set(posts.map((post) => String(post.post_id || '')))) {
              if (postId) deletePost.run(account.handle, postId);
            }
          }
          for (const row of setups) {
            stmt.run({
              parser_version: row.parser_version || SETUP_LIFECYCLE_PARSER_VERSION,
              account_id: account.account_id || '',
              handle: account.handle,
              post_id: row.post_id,
              as_of_date: row.as_of_date || '',
              ticker: row.ticker,
              bias: row.bias || '',
              side: row.side || '',
              trigger_price: row.trigger_price,
              stop_price: row.stop_price,
              target_price: row.target_price,
              pattern: row.pattern || '',
              timeframe: row.timeframe || '',
              state: row.state || 'open',
              final_state: row.final_state || row.state || 'open',
              triggered_at: row.triggered_at || '',
              closed_at: row.closed_at || '',
              evidence_text: row.evidence_text || '',
              history_json: JSON.stringify(row.history || []),
            });
          }
        });

      }
      if (args.json) console.log(JSON.stringify({ handle: account.handle, posts: posts.length, setups }, null, 2));
      else {
        console.log(`@${account.handle}: ${setups.length} setup(s) from ${posts.length} post(s)`
          + `${args['dry-run'] || args.dryRun ? ' (dry-run)' : ''}`);
        for (const row of setups.slice(0, 15)) {
          console.log(`  ${row.as_of_date || '?'}  ${row.ticker.padEnd(6)}  ${String(row.bias).padEnd(8)}  ${row.final_state || row.state}  ${(row.evidence_text || '').slice(0, 60)}`);
        }
      }
      return;
    }

    if (command === 'outcomes') {
      const account = requireAccount(catalogDb, args);
      // eslint-disable-next-line global-require
      const { attachDerived, tableHome } = require('../src/db/derivedStore');
      // eslint-disable-next-line global-require
      const { scoreClaims, aggregateByHandle } = require('../src/x/outcomes');
      // eslint-disable-next-line global-require
      const { loadCachedCloses } = require('../src/discord/priceCache');
      attachDerived(catalogDb);
      catalogDb.exec(require('node:fs').readFileSync(require('node:path').join(ROOT, 'data/db/schema_derived.sql'), 'utf8'));
      const outcomeLimit = Number(args.limit) > 0 ? ` LIMIT ${Math.floor(Number(args.limit))}` : '';
      // THE TABLE IS NAMED WITH ITS HOME. `x_signals` lives in the
      // DERIVED file, and the CATALOG still carries an empty shadow of it
      // from before the tables moved. An unqualified name resolves to the
      // shadow, so this read found no claims at all and wrote no
      // outcomes -- which is why x_outcomes was empty.
      const xHome = tableHome(catalogDb, 'x_signals') || 'main';
      const claims = catalogDb.prepare(
        `SELECT * FROM ${xHome}.x_signals WHERE handle = ? ORDER BY as_of_date DESC${outcomeLimit}`
      ).all(account.handle);
      let priceAt = () => null;
      try {
        const path = require('node:path');
        const cacheDir = path.join(ROOT, 'data', 'price_cache', 'yahoo');
        const tickers = [...new Set(claims.map((c) => String(c.ticker || '').toUpperCase()).filter(Boolean))];
        tickers.push('SPY');
        const cache = loadCachedCloses(tickers, cacheDir);
        priceAt = (ticker, date) => {
          const series = cache.get(String(ticker || '').toUpperCase());
          if (!series || !date) return null;
          return series.get(String(date).slice(0, 10)) ?? null;
        };
      } catch (_) {
        // Outcomes still run; unpriced rows stay null.
      }
      const outcomes = scoreClaims(claims, priceAt);
      const byHandle = aggregateByHandle(outcomes);
      if (!args['dry-run'] && !args.dryRun) {
        const { PARSER_VERSION: X_OUTCOMES_PARSER_VERSION } = require('../src/x/outcomes');
        const oHome = tableHome(catalogDb, 'x_outcomes') || 'main';
        // The ALIGNED excess columns, added at runtime if the table was
        // created before them -- the same pattern as `src/sources/store.js`.
        const haveCols = new Set(catalogDb.prepare(`PRAGMA ${oHome}.table_info(x_outcomes)`).all().map((c) => c.name));
        for (const [name, ddl] of [['excess_aligned_1w', 'REAL'], ['excess_aligned_1m', 'REAL']]) {
          if (!haveCols.has(name)) {
            catalogDb.exec(`ALTER TABLE ${oHome}.x_outcomes ADD COLUMN ${name} ${ddl}`);
          }
        }
        const stmt = catalogDb.prepare(`
          INSERT INTO ${oHome}.x_outcomes (
            parser_version, handle, post_id, as_of_date, ticker, bias, claim_kind,
            return_1w, return_1m, hit_1w, hit_1m, spy_return_1w, spy_return_1m,
            excess_aligned_1w, excess_aligned_1m, live_vs_backfill, evidence_text
          ) VALUES (
            @parser_version, @handle, @post_id, @as_of_date, @ticker, @bias, @claim_kind,
            @return_1w, @return_1m, @hit_1w, @hit_1m, @spy_return_1w, @spy_return_1m,
            @excess_aligned_1w, @excess_aligned_1m, @live_vs_backfill, @evidence_text
          )
          ON CONFLICT(post_id, ticker, bias, parser_version) DO UPDATE SET
            return_1w = excluded.return_1w,
            return_1m = excluded.return_1m,
            hit_1w = excluded.hit_1w,
            hit_1m = excluded.hit_1m,
            excess_aligned_1w = excluded.excess_aligned_1w,
            excess_aligned_1m = excluded.excess_aligned_1m
        `);
        const hasLimit = Number(args.limit) > 0;
        const deleteAccount = catalogDb.prepare(`DELETE FROM ${oHome}.x_outcomes WHERE handle = ?`);
        const deletePost = catalogDb.prepare(`DELETE FROM ${oHome}.x_outcomes WHERE handle = ? AND post_id = ?`);
        runImmediate(catalogDb, () => {
          if (!hasLimit) {
            // Outcomes are derived and fully reproducible from x_signals.
            // Replacing the account also drops stale parser generations.
            deleteAccount.run(account.handle);
          } else {
            for (const postId of new Set(claims.map((claim) => String(claim.post_id || '')))) {
              if (postId) deletePost.run(account.handle, postId);
            }
          }
          for (const row of outcomes) {
            stmt.run({
              parser_version: row.parser_version || X_OUTCOMES_PARSER_VERSION,
              handle: account.handle,
              post_id: row.post_id || '',
              as_of_date: row.event_date || row.as_of_date || '',
              ticker: row.ticker || '',
              bias: row.bias || '',
              claim_kind: row.claim_kind || 'forward',
              return_1w: row.return_1w,
              return_1m: row.return_1m,
              // A hit is a BOOLEAN in the engine and an INTEGER in the
              // table, and node:sqlite refuses to bind a boolean at all:
              // "Provided value cannot be bound to SQLite parameter 10".
              hit_1w: hitToInt(row.hit_1w),
              hit_1m: hitToInt(row.hit_1m),
              spy_return_1w: row.spy_return_1w,
              spy_return_1m: row.spy_return_1m,
              excess_aligned_1w: row.excess_aligned_1w,
              excess_aligned_1m: row.excess_aligned_1m,
              live_vs_backfill: row.live_vs_backfill || '',
              evidence_text: row.evidence_text || '',
            });
          }
        });

      }
      if (args.json) console.log(JSON.stringify({ handle: account.handle, claims: claims.length, outcomes, byHandle }, null, 2));
      else {
        console.log(`@${account.handle}: ${outcomes.length} outcome(s) from ${claims.length} claim(s)`);
        for (const row of byHandle) {
          console.log(`  summary n=${row.n}`);
        }
      }
      return;
    }

    if (command === 'report') {
      // eslint-disable-next-line global-require
      const { attachDerived, tableHome } = require('../src/db/derivedStore');
      // eslint-disable-next-line global-require
      const { buildXReportPayload, renderXReportHtml } = require('../src/report/xReport');
      attachDerived(catalogDb);
      catalogDb.exec(require('node:fs').readFileSync(require('node:path').join(ROOT, 'data/db/schema_derived.sql'), 'utf8'));
      const handle = args.handle ? String(args.handle).replace(/^@/, '') : '';
      const where = handle ? 'WHERE handle = ?' : '';
      const params = handle ? [handle] : [];
      // THE TABLE IS NAMED WITH ITS HOME, for the same reason as the
      // outcomes run: the CATALOG carries an empty shadow of x_signals,
      // and an unqualified name reads the shadow.
      const q = (table) => {
        try {
          const home = tableHome(catalogDb, table) || 'main';
          return catalogDb.prepare(`SELECT * FROM ${home}.${table} ${where} ORDER BY 1 DESC LIMIT 5000`).all(...params);
        } catch (_) { return []; }
      };
      const payload = buildXReportPayload({
        accounts: handle
          ? [registry.getAccount(catalogDb, handle)].filter(Boolean)
          : registry.listAccounts(catalogDb),
        claims: q('x_signals'),
        setups: q('x_setups'),
        positions: q('x_positions'),
        episodes: q('x_episodes'),
        outcomes: q('x_outcomes'),
      });
      if (args.html) {
        const file = String(args.html);
        require('node:fs').writeFileSync(file, renderXReportHtml(payload));
        console.log(`wrote ${file}`);
      } else if (args.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        // A REPORT THAT WRITES NO FILE IS NOT A REPORT. `npm run
        // x:report` has no --html to pass, so it writes the default.
        const file = path.join(ROOT, 'data', 'x_report.html');
        require('node:fs').writeFileSync(file, renderXReportHtml(payload));
        console.log(`wrote ${relative(file)}`);
      }
      return;
    }

    if (command === 'media' || command === 'ocr' || command === 'vision') {
      // eslint-disable-next-line global-require
      const images = require('../src/x/images/runImages');
      const account = requireAccount(catalogDb, args);
      await images.run(command, { catalogDb, account, args, log: console.log });
      return;
    }

    fail(`unknown command ${command}. Run: node tools/runXPipeline.js help`);
  } finally {
    catalogDb.close();
  }
}

function printAgentInstructions(account) {
  console.log(`Agentic X crawl for @${account.handle}`);
  console.log('---------------------------------------');
  console.log('MODE A (default) -- Claude Code supervises the scripted browser crawler.');
  console.log('  Give Claude Code this runbook and the handle:');
  console.log('    tools/x_pipeline/agentic_runbook.md');
  console.log('  It runs one window at a time with:');
  console.log(`    node tools/runXPipeline.js crawl --route browser --handle ${account.handle} --max-windows 1 --report json`);
  console.log('  and acts on each JSON stop report. Post payloads never pass through the model.');
  console.log('');
  console.log('MODE B -- Claude drives the Playwright MCP browser itself (small gaps / diagnosis only).');
  console.log('    prompt:    tools/x_pipeline/agentic_prompt.md');
  console.log('    collector: tools/x_pipeline/collector.inpage.js');
  console.log('  It saves captured responses under data/x_pipeline/raw/<run>/ and you then import them:');
  console.log(`    node tools/runXPipeline.js import --handle ${account.handle} --raw-dir data/x_pipeline/raw/<run>`);
}

main().catch((error) => {
  console.error(`[x] failed: ${error && error.message ? error.message : error}`);
  process.exit(1);
});
