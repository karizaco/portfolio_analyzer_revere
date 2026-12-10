'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { listItems, articleItem, withInclude } = require('../src/seekingalpha/client');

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

test('a full article request asks for sentiments', () => {
  assert.match(withInclude('/api/v3/articles/99'), /include=author,sentiments,primaryTickers,secondaryTickers/);
});

test('listItems keeps the summary, the themes, and the ticker tag', () => {
  const items = listItems({
    data: [{
      id: '4819988',
      type: 'article',
      attributes: {
        title: 'Castellum',
        publishOn: '2025-09-05T11:49:17-04:00',
        lastModified: '2025-09-05T11:49:17-04:00',
        isExclusive: true,
        isTranscript: false,
        summary: ['Organic growth is materializing.', 'Balance sheet improved.'],
        themes: { growth: { slug: 'growth' }, 'long-ideas': { slug: 'long-ideas' } },
      },
      relationships: {
        author: { data: { id: '7', type: 'author' } },
        primaryTickers: { data: [{ id: '513306', type: 'tag' }] },
        secondaryTickers: { data: [{ id: '9', type: 'tag' }] },
        sentiments: { data: [{ id: '659194', type: 'sentiment' }, { id: '659195', type: 'sentiment' }] },
      },
    }],
    included: [
      { id: '7', type: 'author', attributes: { nick: 'Ada', slug: 'ada' } },
      { id: '513306', type: 'tag', attributes: { name: 'CTM', company: 'Castellum, Inc.', exchange: 'NYSE', isDefunct: false } },
      { id: '9', type: 'tag', attributes: { name: 'OLD', company: 'Gone Co', exchange: 'OTC', isDefunct: true } },
      { id: '659194', type: 'sentiment', attributes: { type: 'neutral', createdAt: '2025-09-05T12:00:00-04:00' } },
      { id: '659195', type: 'sentiment', attributes: { type: 'neutral' } },
    ],
  }, 'CTM');
  const item = items[0];
  assert.equal(item.author_slug, 'ada');
  assert.equal(item.is_exclusive, 1);
  assert.equal(item.summary_bullets, 'Organic growth is materializing.\nBalance sheet improved.');
  assert.equal(item.themes, 'growth|long-ideas');
  assert.equal(item.primary_company, 'Castellum, Inc.');
  assert.equal(item.primary_exchange, 'NYSE');
  assert.equal(item.sentiment_type, 'neutral');
  assert.match(item.sentiment_at, /2025-09-05/);
  assert.deepEqual(item.ticker_tags.map((tag) => [tag.symbol, tag.role, tag.is_defunct]), [
    ['CTM', 'primary', 0],
    ['OLD', 'secondary', 1],
  ]);
});
