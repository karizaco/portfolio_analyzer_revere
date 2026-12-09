'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { listItems, articleItem } = require('../src/seekingalpha/client');

test('htmlToText strips tags and keeps words', () => {
  const text = htmlToText('<p>Wall Street was <b>lower</b>.</p><p>Second para.</p>');
  assert.match(text, /Wall Street was lower/);
  assert.match(text, /Second para/);
});

test('listItems reads news payload shape', () => {
  const items = listItems({
    data: [{
      id: '1', type: 'news',
      attributes: { title: 'Hello', publishOn: '2026-12-08T12:00:00-05:00', content: '<p>Body</p>', isPaywalled: false },
      relationships: {},
    }],
    included: [],
  }, 'NVDA');
  assert.equal(items.length, 1);
  assert.equal(items[0].sa_id, '1');
  assert.equal(items[0].symbol, 'NVDA');
  assert.match(items[0].body_html, /Body/);
});

test('articleItem reads full article payload', () => {
  const item = articleItem({
    data: {
      id: '99', type: 'article',
      attributes: { title: 'Nvidia note', content: '<p>Full long body content here for testing.</p>', publishOn: '2026-12-01T10:00:00-05:00', uri: '/article/99-nvidia-note' },
      relationships: {},
    },
    included: [],
  }, 'NVDA');
  assert.equal(item.sa_id, '99');
  assert.match(item.url, /seekingalpha.com/);
  assert.match(item.body_html, /Full long body/);
});
