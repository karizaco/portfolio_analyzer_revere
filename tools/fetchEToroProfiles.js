'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Fetch the public profiles of the copy traders this project follows.
//
// The profile API is public and needs no login, so this is a plain HTTP
// fetch per trader. The PORTFOLIO and the performance are behind a login
// and are a separate tool (`npm run etoro:positions`).
//
// A trader whose profile does not answer is recorded with status
// `blocked` and the reason -- the account was renamed, or eToro closed the
// profile. That is a MEASUREMENT, not a failure.
//
// Usage:
//   node tools/fetchEToroProfiles.js
//   node tools/fetchEToroProfiles.js --username marineladobreva --json

const { fetchProfile, normalizeProfile } = require('../src/copytrading/etoro');
const { INVESTORS, usernames } = require('../src/copytrading/sources');
const { openCatalog, saveAccount } = require('../src/copytrading/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--username') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  json: argv.includes('--json'),
};

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const wanted = options.only.length ? options.only : usernames();
  const rows = [];

  for (const username of wanted) {
    const entry = INVESTORS[username] || {};
    const observedAt = new Date().toISOString();
    let row = {
      username,
      display_name: entry.label || '',
      country: null,
      about_me: '',
      about_me_short: '',
      strategy_id: null,
      verified: 0,
      account_status: null,
      is_pro_investor: 0,
      profile_url: `https://www.etoro.com/people/${username}`,
      gcid: null,
      first_observed_at: observedAt,
      status: 'pending',
      status_reason: '',
      last_fetch_at: observedAt,
    };
    try {
      const json = await fetchProfile(username);
      row = { ...row, ...normalizeProfile(json), status: 'ok', status_reason: '' };
    } catch (error) {
      row.status = 'blocked';
      row.status_reason = error.message;
    }
    saveAccount(db, row);
    rows.push(row);
  }

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    for (const row of rows) {
      console.log(`${row.username.padEnd(18)} ${String(row.status).padEnd(8)} ${(row.display_name || '').padEnd(24)} theses=${(row.about_me || '').length} chars`);
      if (row.status_reason) console.log(`    ${row.status_reason}`);
    }
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
