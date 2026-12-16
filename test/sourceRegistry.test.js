'use strict';

// The source registry.
//
// The registry is where INDEPENDENCE is decided, and a family that is not
// justified is an assumption. So the tests here are mostly about the
// REASONS being there, and about the decisions that were MEASURED being
// pinned -- so that nobody can quietly merge two independent voices, or
// split one voice in two, without the test noticing.

const test = require('node:test');
const assert = require('node:assert/strict');

const { FAMILIES, SOURCES, activeFamilies, familyOf, membersOf, sourceIds } = require('../src/sources/registry');

test('every source belongs to a family that exists', () => {
  for (const sourceId of sourceIds()) {
    const family = familyOf(sourceId);
    assert.ok(family, `${sourceId} has a family`);
    assert.ok(FAMILIES[family], `${sourceId}'s family ${family} is defined`);
  }
});

test('every family carries the argument for it', () => {
  for (const [family, entry] of Object.entries(FAMILIES)) {
    assert.ok(entry.label, `${family} has a label`);
    assert.ok(entry.reason && entry.reason.length > 20, `${family} records WHY it is one family`);
    // The reason has to say whether it was measured or stated: an
    // assumption that is not labelled as one cannot be argued with.
    assert.match(entry.reason, /MEASURED|STATED/, `${family} says whether it was measured or stated`);
  }
});

test('a family with no source is not a family', () => {
  const used = new Set(sourceIds().map(familyOf));
  for (const family of Object.keys(FAMILIES)) {
    assert.ok(used.has(family), `${family} has at least one source`);
  }
});

test('the source ids are unique and stable', () => {
  const ids = sourceIds();
  assert.equal(new Set(ids).size, ids.length, 'no source is listed twice');
  for (const id of ids) {
    assert.match(id, /^[a-z]+:[A-Za-z0-9_.-]+$/, `${id} reads as platform:name`);
  }
});

test('MEASURED: ariel\'s two books are ONE family', () => {
  // They are the same trader's long book and short book. Measured: they
  // share 3 same-ticker-same-day events against an expected 281, because
  // they never buy the same thing on the same day.
  assert.equal(familyOf('discord:ariel-long'), familyOf('discord:ariel-short'));
  assert.equal(familyOf('discord:ariel-long'), 'ariel');
});

test('MEASURED: drendel and ariel are INDEPENDENT', () => {
  // Same private server, but 34 shared events against an expected 1225:
  // a ratio of 0.03. Being in one server is not evidence of copying.
  assert.notEqual(familyOf('discord:drendel'), familyOf('discord:ariel-long'));
});

test('MEASURED: t3live and Benzinga are ONE family', () => {
  // The Benzinga content filter says it: the T3 Live episodes feature
  // people whose calls are ALSO in the t3live corpus.
  assert.equal(familyOf('transcript:t3live'), familyOf('transcript:benzinga'));
  assert.equal(familyOf('transcript:t3live'), 'benzinga_t3live');
});

test('Keith McCullough X and Hedgeye podcast are ONE family', () => {
  assert.equal(familyOf('x:keithmccullough'), familyOf('podcast:hedgeye'));
  assert.equal(familyOf('x:keithmccullough'), 'mccullough');
});

test('the Hedgeye YouTube channel is the SAME family as its podcast and its X', () => {
  // The channel carries the SAME EPISODES as the podcast -- "Protect the
  // Pile Episode 34" is Buzzsprout 20225243 AND YouTube 4AjbrpS-rXM --
  // so the three media are one voice. Counting them as three would
  // manufacture consensus out of one man's morning.
  assert.equal(familyOf('transcript:hedgeye'), familyOf('podcast:hedgeye'));
  assert.equal(familyOf('transcript:hedgeye'), familyOf('x:keithmccullough'));
  assert.equal(familyOf('transcript:hedgeye'), 'mccullough');
  // And the channel's own facts are in its own module, not in the
  // registry's note.
  const hedgeye = require('../src/hedgeye/channel');
  assert.equal(hedgeye.HEDGEYE_PERSON_KEY, 'mccullough');
  assert.equal(hedgeye.HEDGEYE_HANDLE, '@hedgeye');
  assert.equal(hedgeye.HEDGEYE_CHANNEL, 'hedgeye');
  assert.ok(hedgeye.HEDGEYE_SOURCE_URL.includes('@hedgeye'));
});

test('the same PERSON is one family, whatever the platform', () => {
  // Plechac is on Discord and on Telegram, and his podcast is registered
  // against the same family. Counting him twice is the mistake the
  // registry exists to prevent.
  assert.equal(familyOf('discord:plechac'), familyOf('telegram:plechac'));
  assert.equal(familyOf('discord:plechac'), 'tradecz');
});

test('the families that take part are the ones with sources', () => {
  const active = activeFamilies();
  assert.ok(active.length >= 10, `the corpus has ${active.length} families`);
  for (const family of active) {
    assert.ok(membersOf(family).length >= 1, `${family} has members`);
  }
});

test('every source names the module that reads it, and ONE table', () => {
  for (const sourceId of sourceIds()) {
    const entry = SOURCES[sourceId];
    assert.ok(entry.adapter, `${sourceId} names its adapter`);
    assert.ok(entry.table, `${sourceId} names the ONE table it is read from`);
    assert.ok(entry.platform, `${sourceId} names its platform`);
  }
});
