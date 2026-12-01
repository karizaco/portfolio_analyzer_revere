'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { parsePost } = require('../src/discord/sleepers/parser');

const WEEK = `📈 **Týdenní srovnání 21. 11. → 28. 11. 2026**

Za uplynulý týden **Master portfolio** přidalo **+1,95 %** a od začátku roku je na **+19,77 %**. **Komplexní portfolio** přidalo **+2,40 %** a drží **+6,71 %**. **S&P 500** za stejný týden přidal **+5,58 %** a od začátku roku je na **+6,01 %**.`;

const DOWN_WEEK = `📈 **Týdenní srovnání 14. 11. → 21. 11. 2026**

Za uplynulý týden **Master portfolio** ztratilo **−2,20 %** a od začátku roku je na **+17,48 %**. **Komplexní portfolio** ztratilo **−4,57 %** a drží **+4,21 %**. **S&P 500** za stejný týden ztratil **−8,60 %** a od začátku roku je na **+0,40 %**.`;

test('a weekly comparison is the book and the index, and a comma is a decimal', () => {
  const row = parsePost(WEEK);
  assert.equal(row.kind, 'week');
  assert.equal(row.claim_kind, 'reported');
  assert.equal(row.period_start, '2026-11-21');
  assert.equal(row.as_of_date, '2026-11-28');
  assert.equal(row.master_period_pct, 1.95);
  assert.equal(row.master_ytd_pct, 19.77);
  assert.equal(row.komplex_period_pct, 2.4);
  assert.equal(row.komplex_ytd_pct, 6.71);
  assert.equal(row.spy_period_pct, 5.58);
  assert.equal(row.spy_ytd_pct, 6.01);
});

test('a unicode minus is a loss, not a missing sign', () => {
  const row = parsePost(DOWN_WEEK);
  assert.equal(row.master_period_pct, -2.2);
  assert.equal(row.komplex_period_pct, -4.57);
  assert.equal(row.spy_period_pct, -8.6);
});

test('a year that wraps takes the previous year for the start', () => {
  const row = parsePost('Týdenní srovnání 28. 12. → 4. 1. 2026\nMaster portfolio přidalo +1,00 % a od začátku roku je na +2,00 %. Komplexní portfolio přidalo +1,00 % a drží +2,00 %. S&P 500 za stejný týden přidal +1,00 % a od začátku roku je na +2,00 %.');
  assert.equal(row.period_start, '2025-12-28');
  assert.equal(row.as_of_date, '2026-01-04');
});

test('a dashboard day states both books and does not invent a ticker', () => {
  const row = parsePost('📈 **Dashboard 1. 10. 2026**\n\nDnes obě portfolia ztratila 0,31 %. Master portfolio je od začátku roku na +9,82 %, Komplexní portfolio na +6,74 %.');
  assert.equal(row.kind, 'day');
  assert.equal(row.as_of_date, '2026-10-01');
  assert.equal(row.master_period_pct, -0.31);
  assert.equal(row.komplex_period_pct, -0.31);
  assert.equal(row.master_ytd_pct, 9.82);
  assert.equal(row.komplex_ytd_pct, 6.74);
  assert.equal(row.spy_period_pct, null);
});

test('a morning memo is yesterday, and the year-to-date is not the day', () => {
  const row = parsePost('@everyone ☕ **Ranní souhrn trhu · 30. 11. 2026**\n\nS&P 500 v pátek přidal **+1,6 %** a Nasdaq **+2,3 %**. Moje Master portfolio je od začátku roku na **+19,77 %** proti **+6,01 %** u S&P 500.');
  assert.equal(row.kind, 'morning');
  assert.equal(row.as_of_date, '2026-11-30');
  assert.equal(row.spy_period_pct, 1.6);
  assert.equal(row.nasdaq_period_pct, 2.3);
  assert.equal(row.master_ytd_pct, 19.77);
  assert.equal(row.spy_ytd_pct, 6.01);
  assert.equal(row.claim_kind, 'reported');
});

test('the older morning header is the same memo', () => {
  const row = parsePost('📰 **Souhrn trhu 6. 11. 2026**\n\nS&P 500 ztratil **-4,4 %**, Nasdaq ztratil **-2,9 %**.');
  assert.equal(row.kind, 'morning');
  assert.equal(row.as_of_date, '2026-11-06');
  assert.equal(row.spy_period_pct, -4.4);
  assert.equal(row.nasdaq_period_pct, -2.9);
});

test('a video announcement is not a holding', () => {
  assert.equal(parsePost('@everyone Nvidia je za měsíc o 27 % níž. V novém videu ukazuji, proč nekupuji Coca-Colu. https://youtu.be/abc'), null);
});

test('an empty screenshot is not a reading', () => {
  assert.equal(parsePost(''), null);
  assert.equal(parsePost('   '), null);
});
