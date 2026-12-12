'use strict';

/**
 * The Discord message payloads (raw_json), read from the tracked files.
 *
 * The payloads moved out of state.sqlite: they were 23.8 of the catalog's
 * 58.5 MiB. tools/discord_pipeline/raw_store.py is the ONE writer of
 *
 *   data/discord_pipeline/raw/<source name>/<YYYY-MM>.jsonl
 *   {"id":"<discord_message_id>","posted_at":"<iso>","raw":{...}}
 *
 * and the catalog row keeps an empty raw_json. A row whose raw_json is still
 * set (an ingest that has not offloaded yet) is the newer payload, so it wins.
 *
 * A reader does
 *
 *   const raw = createRawLookup(db);
 *   const payload = JSON.parse(raw.jsonOf(row) || '{}');
 *
 * where row carries discord_message_id and either source_id or the source id
 * passed as the second argument.
 */

const fs = require('node:fs');
const path = require('node:path');

const RAW_DIR = path.resolve(__dirname, '..', '..', 'data', 'discord_pipeline', 'raw');

function readSource(rawDir, sourceName) {
  const out = new Map();
  const folder = path.join(rawDir, sourceName);
  if (!fs.existsSync(folder)) return out;
  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.jsonl')).sort()) {
    const text = fs.readFileSync(path.join(folder, file), 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line);
      out.set(String(entry.id), entry.raw);
    }
  }
  return out;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db the catalog, or a database
 *   it is attached to (then pass its schema name, e.g. 'catalog')
 * @param {{rawDir?: string, schema?: string}} [options]
 */
function createRawLookup(db, { rawDir = RAW_DIR, schema = '' } = {}) {
  if (schema && !/^\w+$/.test(schema)) throw new Error(`bad schema name: ${schema}`);
  const table = schema ? `${schema}.discord_sources` : 'discord_sources';
  const names = new Map(
    db.prepare(`SELECT id, name FROM ${table}`).all().map((row) => [Number(row.id), String(row.name)]),
  );
  const cache = new Map();
  function source(name) {
    if (!cache.has(name)) cache.set(name, readSource(rawDir, name));
    return cache.get(name);
  }
  return {
    /** The payload as a JSON string, '' when there is none. */
    jsonOf(row, sourceId = row && row.source_id) {
      if (row && row.raw_json) return String(row.raw_json);
      const name = names.get(Number(sourceId));
      if (!name || !row) return '';
      const raw = source(name).get(String(row.discord_message_id));
      return raw === undefined ? '' : JSON.stringify(raw);
    },
  };
}

module.exports = {
  RAW_DIR,
  createRawLookup,
};
