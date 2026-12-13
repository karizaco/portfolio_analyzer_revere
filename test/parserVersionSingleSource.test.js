'use strict';

// The `parser_version` a row carries is what tells a re-run apart from the
// previous one -- and it is what the shared runner's purge deletes rows BY.
//
// So the string that names it must be DECLARED ONCE per source.
//
// The Discord tables had it in two files (`src/discord/schema.js` and
// `src/discord/sources.js`) and the Seeking Alpha crawl had it in two tools
// plus a bare literal in a third. Bumping one copy and not another leaves
// stale rows behind, or deletes live ones -- and neither is visible in the
// output, because the row is simply gone.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('the Discord parser version is declared once', () => {
  const schema = require('../src/discord/schema');
  const sources = require('../src/discord/sources');
  assert.ok(schema.PARSER_VERSION, 'the Discord rows must carry a parser version');
  assert.equal(schema.PARSER_VERSION, sources.PARSER_VERSION,
    'the schema and the source list must agree on the version the purge keys on');
});

test('the Seeking Alpha parser version is declared once', () => {
  const channel = require('../src/seekingalpha/channel');
  assert.ok(channel.PARSER_VERSION, 'the Seeking Alpha rows must carry a parser version');
  for (const tool of ['fetchSeekingAlpha.js', 'backfillSeekingAlphaShorts.js', 'rescanSeekingAlphaFull.js']) {
    const text = fs.readFileSync(path.join(ROOT, 'tools', tool), 'utf8');
    assert.ok(!/seekingalpha-full-\d/.test(text),
      `${tool} must not write the parser version as a literal`);
  }
});
