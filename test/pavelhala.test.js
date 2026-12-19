'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const { articleHtmlToPublicText, parseResearchPage } = require('../src/pavelhala/client');
const { extractArticleReadings } = require('../src/pavelhala/articleReadings');
const { ensureSchema, RUN_SCHEMA } = require('../src/pavelhala/store');

test('parses the public research listing and preserves stable article keys', () => {
  const page = parseResearchPage({
    researchData: {
      20261215: {
        date: '2026-12-15',
        description: 'A public summary',
        slug: 'gold-looks-ready-to-move',
        tags: { Metals: '#78909C' },
        title: 'Gold looks ready to move',
      },
    },
  }, 1);

  assert.equal(page.length, 1);
  assert.equal(page[0].article_id, '20261215');
  assert.equal(page[0].date, '2026-12-15');
  assert.equal(page[0].listing_page, 1);
});

test('keeps only public article text and omits embedded image payloads', () => {
  const parsed = articleHtmlToPublicText(
    '<p>Conditions are ripe for a gold rally.</p>'
      + '<img alt="seasonal chart" src="data:image/png;base64,SECRETIMAGE">'
      + '<p>Get the premium version to continue reading the article</p>'
      + '<p>SECRET PREMIUM TEXT</p>',
  );

  assert.equal(parsed.access_status, 'paywalled');
  assert.equal(parsed.paywall_gate, 1);
  assert.equal(parsed.chart_image_count, 1);
  assert.equal(parsed.image_alt_json, '["seasonal chart"]');
  assert.match(parsed.public_text, /Conditions are ripe for a gold rally/);
  assert.match(parsed.public_text, /\[chart image\]/);
  assert.doesNotMatch(parsed.public_text, /SECRET/);
});

test('extracts evidence-backed readings without inventing ticker proxies', () => {
  const readings = extractArticleReadings({
    article_id: '20261215',
    date: '2026-12-15',
    public_text: [
      'Conditions are ripe for a gold rally.',
      'If the Fed hikes rates more than 25 basis points, markets will tank.',
      'That is why I turned bullish on equities and Bitcoin in the short term.',
      'I expected a correction in the Dollar.',
      'The S&P 500 is coming dangerously close to a major correction territory.',
      'I am also long Bitcoin via ETF options.',
      'Yesterday the model was close to issuing a strong buy signal for the S&P 500.',
      'The model refused to flash a strong buy signal for the S&P 500.',
    ].join(' '),
  });

  const readingsBySubject = Object.groupBy(readings, (reading) => reading.subject);
  assert.equal(readingsBySubject.Gold[0].direction, 'bullish');
  assert.equal(readingsBySubject.Gold[0].claim_timing, 'forward');
  assert.equal(readingsBySubject.Markets[0].direction, 'bearish');
  assert.equal(readingsBySubject.Markets[0].claim_timing, 'conditional');
  assert.equal(readingsBySubject.Equities[0].claim_timing, 'reported');
  assert.equal(readingsBySubject.Bitcoin[0].direction, 'bullish');
  assert.equal(readingsBySubject['US Dollar'][0].direction, 'bearish');
  assert.equal(readingsBySubject['S&P 500'][0].reading_kind, 'risk_assessment');
  assert.equal(readingsBySubject.Rates, undefined);
  assert.equal(readings.filter((reading) => 'proxy_ticker' in reading).length, 0);
  assert.equal(readings.some((reading) => /(?:close to issuing|refused to flash) a strong buy signal/.test(reading.evidence_text)), false);
  assert.equal(readings.some((reading) => /long Bitcoin/.test(reading.evidence_text)), false);
});

test('rejects questions, conditional model states and near-miss signals', () => {
  const readings = extractArticleReadings({
    article_id: '20261025',
    date: '2026-10-25',
    public_text: [
      'Last week, my Bayesian model for the S&P 500 retraced to neutral territory after a strong sell signal two weeks ago.',
      'Why is it ignoring rates, and what completely ignored opportunity could outperform even gold and silver?',
      'I prescribed conditions for a potential signal failure, namely stocks continuing to drop while the model recycles back into neutral territory.',
      'If the model backs into neutral territory while the market falls further, that is non-confirmation.',
      'My Bayesian model for the S&P 500 came very close to a strong buy signal last week.',
    ].join(' '),
  });

  assert.equal(readings.length, 1);
  assert.equal(readings[0].subject, 'S&P 500');
  assert.equal(readings[0].direction, 'neutral');
  assert.equal(readings[0].reading_kind, 'model_reading');
});

test('adds the reading counter to an existing research run table', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("ATTACH DATABASE ':memory:' AS derived");
    const priorSchema = RUN_SCHEMA.replace('  readings_extracted INTEGER NOT NULL DEFAULT 0,\n', '');
    assert.notEqual(priorSchema, RUN_SCHEMA);
    db.exec(priorSchema.replace(
      'CREATE TABLE IF NOT EXISTS pavelhala_research_runs',
      'CREATE TABLE IF NOT EXISTS derived.pavelhala_research_runs',
    ));

    ensureSchema(db);

    const columns = db.prepare('PRAGMA derived.table_info(pavelhala_research_runs)').all();
    assert.ok(columns.some((column) => column.name === 'readings_extracted'));
  } finally {
    db.close();
  }
});
