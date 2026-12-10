'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { checkRepo, CATALOG_BUDGET_BYTES } = require('../tools/checkCatalogSize');

test('an oversized catalog file is reported', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-size-'));
  const dir = path.join(root, 'data', 'video_pipeline');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.sqlite'), Buffer.alloc(8));
  const big = path.join(dir, 'derived.sqlite');
  fs.writeFileSync(big, Buffer.alloc(1024));
  fs.truncateSync(big, CATALOG_BUDGET_BYTES + 1);
  fs.writeFileSync(path.join(root, '.gitignore'), '!data/video_pipeline/derived.sqlite\n');

  const problems = checkRepo(root);
  assert.ok(problems.some((line) => line.includes('derived.sqlite') && line.includes('over its')),
    problems.join('\n'));
});
