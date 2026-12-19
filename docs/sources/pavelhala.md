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
The article source is catalogued for evidence, but its prose is not yet projected into calls. Tickers
and macro subjects often appear in chart images or historical reviews, so article mentions need a
source-specific extraction audit before they can enter the shared call ledger.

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
| article import and run audit | `src/pavelhala/store.js`, `tools/fetchPavelHalaResearch.js` |
| YouTube identity, transcript defaults and English signal profile | `src/pavelhala/channel.js`, `src/pavelhala/signalExtractor.js`, `src/sources/channels.js` |
| source family and transcript ledger entry | `src/sources/registry.js` |
| derived schema | `data/db/schema_derived.sql`, `src/db/derivedStore.js` |
