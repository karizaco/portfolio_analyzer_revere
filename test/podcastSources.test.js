'use strict';

// The podcast registry, and the shared feed reader it depends on.
//
// The registry is a RECORD of what the feeds actually serve -- the episode
// counts and the date ranges in it were measured on 2026-12-08 -- so it is
// pinned here: a show that loses its feed, or one that is added without a
// language, is a change somebody has to make on purpose.

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { SHOWS, show, showKeys } = require('../src/podcasts/sources');
const { parseFeed } = require('../src/podcast/rssFeed');

const FIXTURE = path.resolve(__dirname, 'fixtures', 'kryptospace', 'feed_sample.xml');

test('every registered show is a usable source', () => {
  const keys = showKeys();
  assert.ok(keys.length >= 5, 'the registry is not empty');

  for (const key of keys) {
    const entry = show(key);
    assert.ok(entry, `${key} has an entry`);
    assert.match(entry.feed, /^https:\/\//, `${key} has an https feed`);
    assert.ok(entry.title, `${key} has a title`);
    assert.ok(['cs', 'sk', 'en'].includes(entry.language), `${key} has a known language`);
    assert.ok(entry.hosts, `${key} names its hosts`);
    assert.ok(entry.publisher, `${key} names its publisher`);
    assert.ok(entry.note && entry.note.length > 20, `${key} records what was measured`);
  }
});

test('the registry keys are stable and lowercase', () => {
  for (const key of showKeys()) {
    assert.equal(key, key.toLowerCase());
    assert.match(key, /^[a-z0-9-]+$/);
  }
});

test('the shared feed reader parses a real feed into the shape the catalogue writes', () => {
  const xml = fs.readFileSync(FIXTURE, 'utf8');
  const feed = parseFeed(xml);

  assert.ok(feed.items.length > 0, 'the feed carries items');
  const episode = feed.items[0];
  // These are the fields the catalogue writes, and they are the shared
  // reader's contract with every podcast source.
  assert.ok('guid' in episode);
  assert.ok('published_at' in episode);
  assert.ok('publish_date' in episode);
  assert.ok('enclosure_url' in episode);
  assert.ok('notes_text' in episode);
  assert.ok(feed.channel, 'the feed has a channel');
});

test('the feed reader refuses something that is not a feed', () => {
  assert.throws(() => parseFeed('<html><body>not a feed</body></html>'), /not an RSS feed/);
});
