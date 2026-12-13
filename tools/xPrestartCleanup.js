'use strict';
const handle = String(process.argv[2] || '').toLowerCase();
if (!handle) process.exit(0);
const { openCatalog } = require('../src/db/catalog');
const db = openCatalog();
const a = db.prepare('SELECT account_id FROM x_accounts WHERE lower(handle) = ?').get(handle);
if (!a) { console.log('no account', handle); db.close(); process.exit(0); }
const now = new Date().toISOString();
db.exec('BEGIN IMMEDIATE');
const r = db.prepare(`UPDATE x_crawl_runs SET status='partial', finished_at=?, stop_reason='prestart_cleanup'
  WHERE account_id=? AND status='running'`).run(now, a.account_id);
const w = db.prepare(`UPDATE x_crawl_windows SET status='partial',
  stop_reason=CASE WHEN IFNULL(stop_reason,'')='' THEN 'prestart_cleanup' ELSE stop_reason END,
  updated_at=? WHERE account_id=? AND status='running'`).run(now, a.account_id);
db.exec('COMMIT');
console.log(`prestart cleanup runs=${r.changes} windows=${w.changes}`);
db.close();
