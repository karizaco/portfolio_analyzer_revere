'use strict';

// The eToro thesis reader.
//
// The theses are a copy trader's OWN words, and the parser's whole job is
// to pull a dated call out of them: an instrument, a side, and the year.
// The evidence is the trader's sentence, verbatim.

const test = require('node:test');
const assert = require('node:assert/strict');

const { findCompanies, findYear, parseTheses } = require('../src/copytrading/parser');

// The profile of a real copy trader, as the public API served it on
// 2026-12-08.
const PROFILE = [
  '📍 Being an early investor in NVIDIA (2022), before its 10x surge',
  '📍 Investing in Palantir (2024), before its 3x run',
  '📍 Buying the dip in CrowdStrike (2024) after the outage, leading to over 2x returns',
  '📍 Outperforming the S&P 500 by nearly 3x in 2023',
].join('\n');

test('a company name is resolved to its ticker', () => {
  const companies = findCompanies('Being an early investor in NVIDIA (2022), before its 10x surge');
  assert.deepEqual(companies.map((company) => company.ticker), ['NVDA']);
});

test('a thesis is a dated claim', () => {
  const { claims } = parseTheses(PROFILE);
  assert.equal(claims.length, 3);

  const nvidia = claims.find((claim) => claim.ticker === 'NVDA');
  assert.equal(nvidia.company_name, 'NVIDIA');
  assert.equal(nvidia.bias, 'bullish');
  assert.equal(nvidia.action, 'buy');
  assert.equal(nvidia.claim_year, 2022);
  // A year in the past is a call being GRADED, not a call being made.
  assert.equal(nvidia.claim_kind, 'retrospective');
  assert.match(nvidia.evidence_text, /early investor in NVIDIA/);
});

test('a thesis about the index is a reading, not a stock', () => {
  const { claims, readings } = parseTheses(PROFILE);
  assert.equal(readings.length, 1);
  assert.equal(readings[0].subject, 'spy');
  assert.equal(readings[0].claim_year, 2023);
  assert.equal(claims.some((claim) => claim.ticker === 'SPX'), false);
});

test('a thesis with no year is a call being made', () => {
  const { claims } = parseTheses('Always buying NVDA on the dip');
  assert.equal(claims.length, 1);
  assert.equal(claims[0].claim_kind, 'forward');
  assert.equal(claims[0].claim_year, null);
});

test('a year is read out of the sentence', () => {
  assert.equal(findYear('early investor in NVIDIA (2022)'), 2022);
  assert.equal(findYear('early investor in NVIDIA'), null);
});

test('a profile with no theses makes no claim', () => {
  const { claims, readings } = parseTheses('');
  assert.deepEqual(claims, []);
  assert.deepEqual(readings, []);
});

test('a strategy description is not a thesis', () => {
  // Willscuba's profile describes a strategy and names no dated call.
  const { claims } = parseTheses('My trading strategy consists of having more stable and pro value, over pro growth stocks.');
  assert.deepEqual(claims, []);
});
