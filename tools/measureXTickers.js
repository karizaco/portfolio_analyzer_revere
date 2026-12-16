'use strict';

/**
 * Measure the X ticker and side rules against the labelled sample.
 *
 *   node tools/measureXTickers.js [--json]
 *
 * THE SAMPLE
 *
 * `test/fixtures/x_keith_tickers.json` -- 79 hand-labelled posts from
 * Keith McCullough's X account (the only account in the corpus with a
 * labelled sample). Every row says which instruments the post names,
 * which side it states, and whether it says THIS account holds it.
 *
 * THE TWO PATHS
 *
 *   old -- the shared transcript extractor over the post, with the full
 *          lexicon and the English company-name finder. This is what
 *          published x-claims-1.
 *   new -- src/x/tickers.js (the instruments) + src/x/sides.js (the side).
 *
 * WHAT IS REPORTED
 *
 * Ticker precision and recall, side accuracy, and the count of
 * positions published with a side the post does not state. A score is
 * quoted with its denominator.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { loadSevcikLexicon } = require(path.join(ROOT, 'src/sevcik/lexicon'));
const { ENGLISH_SYMBOL_STOPLIST, findEnglishCompanyNames } = require(path.join(ROOT, 'src/t3live/englishNames'));
const { extractSignals } = require(path.join(ROOT, 'src/sevcik/signalExtractor'));
const { parseHoldingsFromPost } = require(path.join(ROOT, 'src/x/positions'));
const { resolveTickers, buildAllowList } = require(path.join(ROOT, 'src/x/tickers'));
const { sideFor, isOwnPosition } = require(path.join(ROOT, 'src/x/sides'));

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const fixturePath = path.join(ROOT, 'test/fixtures/x_keith_tickers.json');

/** The tickers the project can price -- an instrument nobody can price is not useful. */
function priceCacheTickers() {
  const dir = path.join(ROOT, 'data', 'price_cache', 'yahoo');
  try {
    return new Set(fs.readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5).toUpperCase()));
  } catch (_) {
    return new Set();
  }
}

function oldTickers(post, lexicon) {
  const segments = [{ start_sec: 0, end_sec: 0, text: String(post.text || ''), confidence: null }];
  const signals = extractSignals({
    segments,
    lexicon,
    videoId: String(post.post_id || ''),
    symbolStoplist: ENGLISH_SYMBOL_STOPLIST,
    nameFinderFn: findEnglishCompanyNames,
  }) || [];
  return signals.map((s) => s.ticker).filter(Boolean);
}

function main() {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const cases = fixture.cases || [];
  const lexicon = loadSevcikLexicon();
  for (const word of ENGLISH_SYMBOL_STOPLIST || []) lexicon.delete(word);
  const cache = priceCacheTickers();
  const allow = buildAllowList(lexicon, cache);

  let oldHit = 0; let oldMiss = 0; let oldFalse = 0;
  let newHit = 0; let newMiss = 0; let newFalse = 0;
  let truthCount = 0; let oldCount = 0; let newCount = 0;
  const errors = [];

  let sideCases = 0; let sideRight = 0;
  let newPositionsPublished = 0;
  let truthPositions = 0;

  for (const c of cases) {
    const truth = new Set(c.expect.tickers || []);
    for (const t of truth) truthCount++;

    const old = oldTickers(c, lexicon);
    // The NEW path, as it ships: no company-name finder (measured to add
    // zero tickers over 1,000 posts, at 133 seconds).
    const neu = resolveTickers(c, { allow });
    const newTickers = neu.map((h) => h.ticker);
    oldCount += old.length;
    newCount += newTickers.length;

    for (const t of old) {
      if (truth.has(t)) oldHit++; else { oldFalse++; errors.push({ kind: 'old-false', post: c.post_id, ticker: t, truth: [...truth] }); }
    }
    for (const t of truth) if (!old.includes(t)) oldMiss++;
    for (const t of newTickers) {
      if (truth.has(t)) newHit++; else { newFalse++; errors.push({ kind: 'new-false', post: c.post_id, ticker: t, truth: [...truth] }); }
    }
    for (const t of truth) if (!newTickers.includes(t)) {
      newMiss++;
      errors.push({ kind: 'new-miss', post: c.post_id, ticker: t, found: newTickers });
    }

    // The side, where the post states one.
    if (c.expect.side) {
      sideCases++;
      truthPositions++;
      const hit = neu.find((h) => h.ticker === c.expect.tickers[0]);
      const side = hit ? sideFor(c, hit).side : '';
      if (side === c.expect.side) sideRight++;
      else errors.push({ kind: 'side', post: c.post_id, want: c.expect.side, got: side, basis: hit ? sideFor(c, hit).basis : 'no_hit', truth: [...truth] });
    }

    // Positions published.
    newPositionsPublished += neu.filter((h) => sideFor(c, h).side && isOwnPosition(c, h)).length;
  }

  const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '%' : 'n/a');
  const baseline = fixture._baseline || {};
  const report = {
    sample: {
      posts: cases.length,
      labelled_instruments: truthCount,
      labelled_sides: sideCases,
    },
    tickers: {
      old: {
        published: oldCount,
        correct: oldHit,
        precision: pct(oldHit, oldCount),
        recall: pct(oldHit, truthCount),
      },
      new: {
        published: newCount,
        correct: newHit,
        precision: pct(newHit, newCount),
        recall: pct(newHit, truthCount),
      },
    },
    sides: {
      new: { cases: sideCases, correct: sideRight, accuracy: pct(sideRight, sideCases) },
      recorded_baseline: baseline.sides || null,
    },
    positions: {
      new_published: newPositionsPublished,
      truth: truthPositions,
      recorded_baseline: baseline.positions || null,
    },
  };

  if (asJson) {
    console.log(JSON.stringify({ report, errors }, null, 2));
    return;
  }
  console.log('=== X ticker + side measurement (Keith McCullough) ===');
  console.log(`sample: ${cases.length} posts, ${truthCount} labelled instruments, ${sideCases} labelled sides`);
  console.log('');
  console.log(`tickers  OLD  published ${String(oldCount).padStart(4)}  correct ${String(oldHit).padStart(4)}  precision ${report.tickers.old.precision.padStart(7)}  recall ${report.tickers.old.recall.padStart(7)}`);
  console.log(`tickers  NEW  published ${String(newCount).padStart(4)}  correct ${String(newHit).padStart(4)}  precision ${report.tickers.new.precision.padStart(7)}  recall ${report.tickers.new.recall.padStart(7)}`);
  console.log('');
  console.log(`sides    NEW  ${sideRight}/${sideCases} = ${report.sides.new.accuracy}   (recorded baseline: ${JSON.stringify(baseline.sides || null)})`);
  console.log('');
  console.log(`positions published  new ${newPositionsPublished}  (labelled truth ${truthPositions}; recorded baseline ${JSON.stringify(baseline.positions || null)})`);
  console.log('');
  const shown = errors.slice(0, 30);
  console.log(`errors (${errors.length} shown ${shown.length}):`);
  for (const e of shown) console.log('  ' + JSON.stringify(e));
}

if (require.main === module) main();

module.exports = { main };
