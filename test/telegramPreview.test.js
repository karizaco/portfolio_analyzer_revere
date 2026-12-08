'use strict';

// The Telegram preview reader, against a trimmed copy of a REAL preview page.
//
// The fixture is two real message blocks, cut out of the preview of
// Crypto_Trading_Club on 2026-12-08, with the head (the channel's own
// metadata) and the pagination link kept. The reader is tested against the
// markup Telegram actually serves, not against a hand-written sample.

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { parsePreview, parseBeforeCursor, parseChannelMeta, htmlToText } = require('../src/telegram/preview');

const FIXTURE = path.resolve(__dirname, 'fixtures', 'telegram', 'preview_sample.html');

test('the preview reader finds the posts the page carries', () => {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const preview = parsePreview(html, { handle: 'Crypto_Trading_Club' });

  assert.equal(preview.posts.length, 2);
  const first = preview.posts[0];
  assert.equal(first.handle, 'Crypto_Trading_Club');
  assert.equal(first.message_id, 7267);
  assert.equal(first.published_at, '2026-11-25T11:26:13+00:00');
  assert.equal(first.published_date, '2026-11-25');
  assert.equal(first.post_url, 'https://t.me/Crypto_Trading_Club/7267');
  assert.ok(first.views > 0, 'the view count is read');
  assert.equal(first.forwarded, false);
});

test('the reader keeps the post text verbatim, with its line breaks', () => {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const preview = parsePreview(html, { handle: 'Crypto_Trading_Club' });
  const text = preview.posts[0].text;

  assert.match(text, /^XMR\/USDT/);
  assert.match(text, /Entry zone: 507\.42/);
  assert.match(text, /TP1 567/);
  assert.match(text, /SL 438\.56/);
  assert.match(text, /Leverage: 10x/);
  // The line breaks are real: the levels are on their own lines.
  assert.ok(text.includes('\n'));
});

test('the reader finds the channel\'s own metadata', () => {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const meta = parseChannelMeta(html);
  assert.match(meta.title, /Crypto Trading Club/);
  assert.ok(meta.description.length > 0);
});

test('the reader finds the back-cursor the page offers', () => {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const cursor = parseBeforeCursor(html);
  assert.match(cursor, /^\d+$/);
  const preview = parsePreview(html, { handle: 'Crypto_Trading_Club' });
  assert.equal(preview.before, cursor);
});

test('a page with no posts is an empty page, not an error', () => {
  const preview = parsePreview('<html><head><title>Telegram: View @X</title></head><body></body></html>', { handle: 'X' });
  assert.deepEqual(preview.posts, []);
  assert.equal(preview.before, '');
});

test('the reader is not fooled by a nested div inside the text', () => {
  const html = '<div class="tgme_widget_message js-widget_message" data-post="C/9">'
    + '<div class="tgme_widget_message_text js-message_text">a<div>inner</div>tail</div>'
    + '<time datetime="2026-01-02T03:04:05+00:00"></time></div>';
  const preview = parsePreview(html, { handle: 'C' });
  assert.equal(preview.posts.length, 1);
  assert.match(preview.posts[0].text, /^a/);
  assert.match(preview.posts[0].text, /tail/);
});

test('HTML becomes text with its entities decoded', () => {
  assert.equal(htmlToText('a &amp; b &lt;c&gt; &quot;d&quot;'), 'a & b <c> "d"');
});
