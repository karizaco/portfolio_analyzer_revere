'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { htmlToText } = require('../src/seekingalpha/htmlText');

test('htmlToText decodes named curly quotes and ellipsis', () => {
  assert.equal(
    htmlToText('&rsquo;&lsquo;&rdquo;&ldquo;&ndash;&mdash;&hellip;'),
    '’‘”“–—…'
  );
});

test('htmlToText does not double-decode escaped entities', () => {
  assert.equal(
    htmlToText('&amp;lt;b&amp;gt;'),
    '&lt;b&gt;'
  );
});

test('htmlToText leaves invalid numeric entities unchanged without throwing', () => {
  assert.equal(htmlToText('&#999999999;'), '&#999999999;');
  assert.equal(htmlToText('&#x110000;'), '&#x110000;');
  assert.equal(htmlToText('&#xD800;'), '&#xD800;');
});

test('htmlToText decodes decimal and hexadecimal curly apostrophes', () => {
  assert.equal(htmlToText('it&rsquo;s'), 'it’s');
  assert.equal(htmlToText('it&#x2019;s'), 'it’s');
});

test('htmlToText leaves unknown named entities unchanged', () => {
  assert.equal(htmlToText('&foo;'), '&foo;');
});

test('htmlToText still strips HTML tags', () => {
  assert.equal(
    htmlToText('<p>Hello <strong>world</strong></p>'),
    'Hello world'
  );
});

test('htmlToText decodes decimal apostrophe entities', () => {
  assert.equal(htmlToText('it&#39;s'), "it's");
});
