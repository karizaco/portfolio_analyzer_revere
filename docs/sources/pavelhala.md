# Pavel Hala / SpreadCharts

Pavel Hala's primary source is the public [SpreadCharts Research archive](https://app.spreadcharts.com/research).
The secondary source is the [@spreadcharts YouTube channel](https://www.youtube.com/@spreadcharts).
Both are grouped under the `pavelhala` independence family.

## Research article import

`npm run pavelhala:research` reads the public, anonymous research API and stores the paginated article
index in `pavelhala_articles`. It records a run in `pavelhala_research_runs`. Pagination is serial,
stops on an empty page, and is capped at 100 pages and 1,000 articles per run. Use `--page-limit` or
`--article-limit` on the Node command to set a lower limit; the caps cannot be raised.

The default import stores article metadata and the public listing description. To fetch each article's
public body, run `npm run pavelhala:research:full` (or pass `--include-details`). The importer removes
embedded image payloads, records the image count and alt text, and stores plain text only. When it
reaches “Get the premium version to continue reading the article”, it keeps only the text before that
gate. It does not request authenticated content or keep the premium continuation. A detail failure is
recorded on the article and does not discard the listing row. Re-imports update records by article id;
articles missing from a later listing are retained in the archive.

The importer writes to the derived store. Its source tables are declared in
`data/db/schema_derived.sql` and recorded under `data/derived/` after a production import is exported.
When public article text is fetched, `src/pavelhala/articleReadings.js` extracts explicit author
stances, stated model readings, forward forecasts and risk assessments into
`pavelhala_article_readings`. Each row retains its complete source sentence, subject label, direction,
claim timing, reading kind and parser version. Subjects are plain labels such as `Gold`, `Markets` and
`S&P 500`; the extractor does not invent proxy tickers. These interpretations are evidence-only and
do not enter the shared call ledger or consensus scoring.

On 2026-12-19, the production import fetched all 79 listed articles across five pages, with 79 detail
responses, zero errors, 58 public premium gates, and 288 embedded chart images omitted. The run was
complete and not truncated. Parser version 2 emitted 16 reading rows across 14 articles. Manual review
found 16/16 rows supported by their cited sentences. The review removed question-based, hypothetical
and near-miss signals, and corrected a stale-signal ordering problem from the first parser version.
This is observed candidate precision for the imported public excerpts only. Recall and channel-wide
quality are not measured. Focused tests cover these edge cases, negation, conditional forecasts,
retrospective holdings and subject scope.

## YouTube and transcripts

The channel is registered as `spreadcharts` in `src/pavelhala/channel.js`; the shared channel registry
exports the facts to `config/channels.json` for the Python catalog worker.

```powershell
npm run pavelhala:catalog
npm run pavelhala:transcripts
npm run pavelhala:signals
```

These commands use the existing catalog and transcript pipelines. Signal extraction uses the shared
English extractor with the English name finder and capitalized ticker-symbol gate. The ledger source
is `transcript:spreadcharts`, in the same `pavelhala` family as the research author.
Article text is not currently a second call feed, so shared consensus counts only the transcript
signals that survive the existing extractor. The English signal profile has not yet been measured on
this channel; annotate a representative sample before citing its precision or scorecard results.

## Implementation map

| layer | implementation |
| --- | --- |
| research identity and public API | `src/pavelhala/source.js`, `src/pavelhala/client.js` |
| article import, readings and run audit | `src/pavelhala/store.js`, `src/pavelhala/articleReadings.js`, `tools/fetchPavelHalaResearch.js` |
| YouTube identity, transcript defaults and English signal profile | `src/pavelhala/channel.js`, `src/pavelhala/signalExtractor.js`, `src/sources/channels.js` |
| source family and transcript ledger entry | `src/sources/registry.js` |
| derived schema | `data/db/schema_derived.sql`, `src/db/derivedStore.js` |
