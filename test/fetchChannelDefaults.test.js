'use strict';

// The transcript fetcher's channel configuration.
//
// THREE THINGS ARE PINNED HERE, AND EACH ONE COST SOMETHING:
//
//   1. A channel's subtitle languages are a LIST. The channel default is
//      a string ("en", "cs-orig,en"), and assigning it as-is made the
//      caption loop walk its CHARACTERS -- 'e' and 'n' -- so every video
//      came back "no captions" and ten videos were written to the
//      caption-less blacklist on 2026-11-12. A blacklist entry is
//      permanent: the runner never asks for that video again.
//
//   2. An UNKNOWN CHANNEL is an error. The defaults used to fall back to
//      Sevcik's, which means an unknown English channel is transcribed by
//      the CZECH acoustic model -- the failure docs/sources/sevcik.md records as
//      "15 useless segments instead of 881".
//
//   3. The caption-less verdict is read from what YouTube SAID. The
//      message is on stdout; reading stderr alone turns every genuinely
//      absent track into a failed fetch, and every failed fetch into a
//      blacklist entry.
//
// THE DEFAULTS LIVE IN THE CHANNEL MODULES NOW. This file used to pin a
// hard-coded table inside the fetcher; that was the second place a channel
// had to be registered. The fetcher now reads src/sources/channels.js, and
// these tests pin that contract instead of a private table.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'tools', 'fetchSevcikTranscripts.js'), 'utf8');

const { classifyMissingCaptions } = require('../tools/fetchSevcikTranscripts');
const { CHANNELS, transcriptDefaults } = require('../src/sources/channels');
const { SEVCIK_CHANNEL } = require('../src/sevcik/channel');
const { T3LIVE_CHANNEL } = require('../src/t3live/channel');
const { BENZINGA_CHANNEL } = require('../src/benzinga/channel');
const { MARTINLUKKT_CHANNEL } = require('../src/martinlukkt/channel');
const { FUNDEDMIND_CHANNEL } = require('../src/fundedmind/channel');
const { TRADECZ_CHANNEL } = require('../src/tradecz/channel');

// ─── The channel defaults ────────────────────────────────────────────────────

test('every channel default names a subtitle language LIST', () => {
  // The defaults are read in one place, and the string has to be split
  // there. If the split moves, this test has to move with it.
  const match = /if \(!options\.subLangs\.length\) \{([\s\S]*?)\n  \}/.exec(SOURCE);
  assert.ok(match, 'the subLangs default assignment was not found');
  assert.match(match[1], /\.split\(','\)/,
    'the channel default is assigned without being split into a list');
});

test('every registered channel has its own caption languages and model', () => {
  // The defaults are the channel modules' own facts, assembled by the
  // registry. Pinning the values here is what stops a silent drift of a
  // channel's language back into a hard-coded table.
  const expected = {
    [SEVCIK_CHANNEL]: { subLangs: 'cs-orig,en', deepgramLanguage: 'cs', vttSuffix: '' },
    [T3LIVE_CHANNEL]: { subLangs: 'en', deepgramLanguage: 'en', vttSuffix: '' },
    [BENZINGA_CHANNEL]: { subLangs: 'en', deepgramLanguage: 'en', vttSuffix: 'benzinga' },
    [MARTINLUKKT_CHANNEL]: { subLangs: 'en', deepgramLanguage: 'en', vttSuffix: 'martinlukkt' },
    [FUNDEDMIND_CHANNEL]: { subLangs: 'sk-orig,cs-orig,cs,en', deepgramLanguage: 'cs', vttSuffix: 'fundedmind' },
    [TRADECZ_CHANNEL]: { subLangs: 'cs-orig,cs', deepgramLanguage: 'cs', vttSuffix: 'tradecz' },
  };
  for (const [channel, want] of Object.entries(expected)) {
    const got = transcriptDefaults(channel);
    assert.ok(got, `channel ${channel} is registered with transcript defaults`);
    assert.equal(got.subLangs, want.subLangs, `${channel}.subLangs`);
    assert.equal(got.deepgramLanguage, want.deepgramLanguage, `${channel}.deepgramLanguage`);
    assert.equal(got.vttSuffix || '', want.vttSuffix, `${channel}.vttSuffix`);
  }
  // And the fetcher builds its table from the registry, not a private copy.
  assert.match(SOURCE, /for \(const entry of Object\.values\(CHANNEL_FACTS\)\)/);
  assert.match(SOURCE, /CHANNEL_DEFAULTS\[entry\.channel\]/);
});

test('an unknown channel is an error, and the known ones are named', () => {
  assert.match(SOURCE, /unknown channel/);
  assert.match(SOURCE, /known channels:/);
  // There must be NO fallback to another channel's settings.
  assert.doesNotMatch(SOURCE, /CHANNEL_DEFAULTS\[channel\]\s*\|\|/,
    'the defaults still fall back to another channel');
});

// ─── The VTT suffix ──────────────────────────────────────────────────────────
//
// The raw caption VTT is an intermediate: yt-dlp writes it, the tool reads
// it once, and the normalised JSON is the artifact. Benzinga's corpus is
// large enough that tracking its VTTs would add ~360 MB of dead weight,
// so its VTTs carry the channel in the name and are NOT tracked.
//
// The channel has to be IN THE NAME for that: a rule that matched every
// VTT would have changed T3Live's and Sevcik's policy too, and their VTTs
// ARE tracked.

test('suffixed channels keep channel name in the raw VTT', () => {
  const defaults = {
    [SEVCIK_CHANNEL]: '',
    [T3LIVE_CHANNEL]: '',
    [BENZINGA_CHANNEL]: 'benzinga',
    [MARTINLUKKT_CHANNEL]: 'martinlukkt',
    [FUNDEDMIND_CHANNEL]: 'fundedmind',
    [TRADECZ_CHANNEL]: 'tradecz',
  };
  for (const [channel, suffix] of Object.entries(defaults)) {
    const got = transcriptDefaults(channel);
    assert.ok(got, `channel ${channel} is registered`);
    assert.equal(got.vttSuffix || '', suffix, `${channel} vttSuffix`);
  }
});

test('the VTT is written with the channel suffix, and the JSON is not', () => {
  // The suffix is read from the channel's defaults. The JSON keeps the plain
  // name -- every tool looks it up that way.
  assert.match(SOURCE, /channelDefaults\(options\.channel\)\.vttSuffix/);
  assert.ok(SOURCE.includes('path.join(TRANSCRIPTS_DIR, `${videoId}.json`)'),
    'the JSON keeps its plain name');
});

test('a VTT ignore rule names one channel, and never every VTT', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  const rules = ignore.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('data/video_pipeline/transcripts/') && line.endsWith('.vtt'));
  assert.ok(rules.some((rule) => rule.includes('benzinga')), 'Benzinga has no VTT rule');
  for (const rule of rules) {
    assert.ok(!rule.endsWith('/*.vtt'),
      `a rule that matched every VTT would change the tracked channels too: ${rule}`);
    assert.match(rule, /captions\.[a-z0-9]+\.\*\.vtt/,
      `the rule must name one channel: ${rule}`);
  }
});

// ─── The caption-less verdict ──────────────────────────────────────────────

test('a genuinely absent caption track is "no captions"', () => {
  const stdout = '[info] There are no subtitles for the requested languages';
  assert.match(classifyMissingCaptions('en', stdout, '', false), /no captions/);
});

test('a failed request is a retry, not a blacklist entry', () => {
  const result = classifyMissingCaptions('en', '', 'ERROR: unable to download webpage', false);
  assert.match(result, /caption fetch failed/);
  assert.doesNotMatch(result, /no captions/);
});

test('a rate-limited endpoint is a wait, not a blacklist entry', () => {
  const result = classifyMissingCaptions('en', '', 'HTTP Error 429: Too Many Requests', false);
  assert.match(result, /rate limited/);
  assert.doesNotMatch(result, /no captions/);
});

test('the hyphen in "rate-limited" is matched', () => {
  const result = classifyMissingCaptions('en', '', 'This content isn\'t available. The current session has been rate-limited by YouTube.', false);
  assert.match(result, /rate limited/);
});

test('a failure whose DETAIL mentions captions is still a failure', () => {
  // The check has to come before the "no captions" test: the detail text
  // can contain the phrase itself.
  const result = classifyMissingCaptions('en', '', 'ERROR: could not fetch no captions manifest', false);
  assert.match(result, /caption fetch failed/);
  assert.doesNotMatch(result, /: no captions$/);
});

test('the registry exposes a transcript channel for every fetcher default', () => {
  const transcriptChannels = Object.values(CHANNELS)
    .filter((entry) => entry.transcript)
    .map((entry) => entry.channel)
    .sort();
  assert.deepEqual(
    transcriptChannels,
    [
      BENZINGA_CHANNEL,
      SEVCIK_CHANNEL,
      FUNDEDMIND_CHANNEL,
      MARTINLUKKT_CHANNEL,
      T3LIVE_CHANNEL,
      TRADECZ_CHANNEL,
    ].sort(),
  );
});
