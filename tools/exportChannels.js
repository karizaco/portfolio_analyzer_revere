'use strict';

// Write config/channels.json from the sources' own modules.
//
// The JSON exists because the Python worker cannot require a JS module. It
// is GENERATED, committed, and pinned by a test -- so it cannot drift from
// the modules without the test noticing.
//
// Run this after adding or changing a channel:
//
//   node tools/exportChannels.js
//   node tools/exportChannels.js --check   # exits 1 when the file is stale

const fs = require('node:fs');
const path = require('node:path');

const { toJson } = require('../src/sources/channels');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'config', 'channels.json');

const argv = process.argv.slice(2);
const check = argv.includes('--check');

function render() {
  return `${JSON.stringify(toJson(), null, 2)}\n`;
}

function main() {
  const next = render();
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (check) {
    if (current !== next) {
      console.error('config/channels.json is STALE -- run: node tools/exportChannels.js');
      process.exit(1);
    }
    console.log('config/channels.json is up to date');
    return;
  }
  if (current === next) {
    console.log('config/channels.json is already up to date');
    return;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, next, 'utf8');
  console.log(`wrote ${OUT}`);
}

main();
