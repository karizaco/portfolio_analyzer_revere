'use strict';

/**
 * Score KryptoSpace's calls, per person, against BTC and against SPY.
 *
 * Only a forward claim with a named speaker and a priceable instrument is
 * scored. See src/kryptospace/outcomes.js for the exclusions and why.
 *
 * The entry is the close on the publisher's date. The horizons are +7 and
 * +30 calendar days. Crypto has a Saturday bar, so the week is a crypto
 * week; SPY snaps to the previous session. A call on bitcoin has zero
 * excess against BTC by construction -- the number that means something
 * for those rows is the excess against SPY.
 *
 * Usage:
 *   node tools/analyzeKryptospaceOutcomes.js
 *   node tools/analyzeKryptospaceOutcomes.js --json
 */

const path = require('node:path');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { analyseReadings, sameCallStats } = require('../src/discord/readingsAnalysis');
const { PARSER_VERSION } = require('../src/kryptospace/claims');
const {
  canonicalPerson,
  episodeTags,
  hitRateInterval,
  isScorable,
  trustTier,
} = require('../src/kryptospace/outcomes');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const OUTPUT_DIR = path.join(ROOT, 'data');

const CSV_COLUMNS = [
  'publish_date', 'person', 'trust_tier', 'sponsored', 'founder_interview', 'sponsor',
  'series', 'kind', 'subject', 'proxy_ticker', 'scope', 'stance',
  'event_date', 'yahoo_symbol', 'bias',
  'entry_price', 'price_1w', 'price_1m',
  'return_1w', 'return_1m', 'aligned_return_1w', 'aligned_return_1m',
  'spy_return_1w', 'spy_same_call_hit_1w', 'excess_aligned_1w',
  'spy_return_1m', 'spy_same_call_hit_1m', 'excess_aligned_1m',
  'btc_return_1w', 'btc_same_call_hit_1w', 'btc_excess_aligned_1w',
  'btc_return_1m', 'btc_same_call_hit_1m', 'btc_excess_aligned_1m',
  'hit_1w', 'hit_1m', 'price_status', 'evidence_text',
];

const BTC_COLUMNS = {
  '1w': { baselineHitKey: 'btc_same_call_hit_1w', excessKey: 'btc_excess_aligned_1w' },
  '1m': { baselineHitKey: 'btc_same_call_hit_1m', excessKey: 'btc_excess_aligned_1m' },
};

function bothBaselines(rows) {
  return {
    vs_spy: { '1w': sameCallStats(rows, '1w'), '1m': sameCallStats(rows, '1m') },
    vs_btc: {
      '1w': sameCallStats(rows, '1w', BTC_COLUMNS['1w']),
      '1m': sameCallStats(rows, '1m', BTC_COLUMNS['1m']),
    },
  };
}

function groupBy(rows, keyOf) {
  const out = {};
  for (const key of [...new Set(rows.map(keyOf).filter(Boolean))]) {
    out[key] = bothBaselines(rows.filter((row) => keyOf(row) === key));
  }
  return out;
}

async function main() {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 30000');
  attachDerived(db);
  const claims = db.prepare(`
    SELECT c.*, e.kind AS episode_kind, e.series, e.affiliations_json
      FROM kryptospace_claims c
      JOIN kryptospace_episodes e ON e.video_id = c.video_id
     WHERE c.parser_version = ?
  `).all(PARSER_VERSION);
  db.close();

  const coverage = {
    claims: claims.length,
    forward: claims.filter((row) => row.claim_kind === 'forward').length,
    forward_named: claims.filter((row) => row.claim_kind === 'forward' && row.person).length,
    scorable: claims.filter(isScorable).length,
    held_out: {
      no_person: claims.filter((row) => row.claim_kind === 'forward' && !row.person).length,
      anaphora: claims.filter((row) => row.claim_kind === 'forward' && row.person && row.subject_from !== 'window').length,
      unpriced: claims.filter((row) => row.claim_kind === 'forward' && row.person && row.proxy_ticker === 'ALTS').length,
      not_forward: claims.filter((row) => row.claim_kind !== 'forward').length,
    },
  };

  const scorable = claims.filter(isScorable).map((row) => {
    const tags = episodeTags({ ...row, kind: row.episode_kind });
    return {
      id: row.id,
      date: row.publish_date,
      subject: row.subject,
      proxy_ticker: row.proxy_ticker,
      scope: row.scope,
      stance: row.stance,
      claim_kind: row.claim_kind,
      horizon: row.horizon_text,
      confidence: row.certainty,
      evidence_text: row.evidence_text,
      person: canonicalPerson(row.person),
      trust_tier: trustTier(row.attribution_method),
      attribution_method: row.attribution_method,
      series: row.series,
      episode_kind: row.episode_kind,
      ...tags,
    };
  });

  if (!scorable.length) {
    console.log('[kryptospace-outcomes] no scorable claim -- nothing to score');
    return;
  }

  const payload = await analyseReadings({
    sourceName: 'kryptospace',
    logPrefix: '[kryptospace-outcomes]',
    readings: scorable,
    coverage,
    entryRuleNote: 'close on the publisher\'s date; the YouTube live date is not in the catalog, so it is not used.'
      + ' Horizons are +7 and +30 calendar days. Crypto has a Saturday bar; SPY snaps to the previous session.',
    outputJson: path.join(OUTPUT_DIR, 'kryptospace_outcomes.json'),
    outputCsv: path.join(OUTPUT_DIR, 'kryptospace_outcomes.csv'),
    csvColumns: CSV_COLUMNS,
    extraBaselines: [{ symbol: 'BTC-USD', prefix: 'btc' }],
    rowFields: (reading) => ({
      person: reading.person,
      trust_tier: reading.trust_tier,
      publish_date: reading.date,
      sponsored: reading.sponsored ? 1 : 0,
      founder_interview: reading.founder_interview ? 1 : 0,
      sponsor: reading.sponsor,
      series: reading.series,
      kind: reading.episode_kind,
    }),
    extraSummary: (outcomes) => ({
      note: 'The headline is per person. The pooled line is a pool of named people, not of episodes.'
        + ' A call on bitcoin has zero excess against BTC by construction; its excess against SPY is the comparison.',
      pooled_named_people: bothBaselines(outcomes),
      by_person: groupBy(outcomes, (row) => row.person),
      by_trust: groupBy(outcomes, (row) => row.trust_tier),
      by_sponsor: {
        sponsored: bothBaselines(outcomes.filter((row) => row.sponsored)),
        not_sponsored: bothBaselines(outcomes.filter((row) => !row.sponsored)),
      },
      founder_interviews: bothBaselines(outcomes.filter((row) => row.founder_interview)),
      hit_rate_interval_1w: hitRateInterval(
        outcomes.filter((row) => row.hit_1w === true).length,
        outcomes.filter((row) => row.hit_1w === true || row.hit_1w === false).length,
      ),
    }),
  });

  if (!payload || process.argv.includes('--json')) return;
  const line = (label, stats) => {
    const w = stats.vs_spy['1w'];
    const b = stats.vs_btc['1w'];
    console.log(`[kryptospace-outcomes] ${label.padEnd(22)} n=${String(w.n).padStart(3)}`
      + ` hit=${w.hit_rate} vs SPY ${w.spy_same_call_hit_rate} excess ${w.mean_excess_aligned} ci ${JSON.stringify(w.excess_ci95)}`
      + ` | vs BTC excess ${b.mean_excess_aligned}`);
  };
  console.log('[kryptospace-outcomes] held out:', JSON.stringify(coverage.held_out));
  line('pooled named people', payload.pooled_named_people);
  for (const [person, stats] of Object.entries(payload.by_person)) line(person, stats);
  for (const [tier, stats] of Object.entries(payload.by_trust)) line(`trust:${tier}`, stats);
  line('sponsored', payload.by_sponsor.sponsored);
  line('not sponsored', payload.by_sponsor.not_sponsored);
}

main().catch((error) => {
  console.error(`[kryptospace-outcomes] ${error.stack || error.message}`);
  process.exitCode = 1;
});
