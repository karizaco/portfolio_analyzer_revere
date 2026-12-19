# Ivanhoff Trades

Ivanhoff is a public Google Sheets workbook containing one trade log split across year tabs. The
source is the published workbook, not a Google account or the editable Sheets API:

[`Ivanhoff published workbook`](https://docs.google.com/spreadsheets/d/e/2PACX-1vS3tqDdPa7BCotZLrEKaPuNBKHVLGfFLsICRUIr4EPIKBi2qc9pMvjbZeqd4WW2hdcA0JtaJlu4k0Oy/pubhtml)

## Pipeline

The importer follows the repository's source pattern: a source-owned fetcher, parser, derived
tables, and a source adapter for the shared call ledger.

| layer | implementation |
| --- | --- |
| identity and URL | `src/ivanhoff/source.js` |
| published-tab discovery and CSV fetch | `src/ivanhoff/workbook.js` |
| CSV and instrument parsing | `src/ivanhoff/parser.js` |
| idempotent derived persistence | `src/ivanhoff/store.js` |
| shared call-ledger projection | `src/ivanhoff/adapter.js`, `src/ivanhoff/claims.js` |
| CLI | `tools/fetchIvanhoff.js` |
| tests | `test/ivanhoff.test.js` |

`/pubhtml` is read first to discover the current tab names and GIDs. Each selected tab is then
fetched through Google's published CSV endpoint, `/pub?output=csv&gid=...`. GIDs are not hardcoded,
because a republished workbook can change them. Fetches are serial and each response is checked for
the expected content type so an HTML error page is not silently stored as CSV.

## Running it

```text
npm run ivanhoff:fetch:dry       # fetch and parse; do not write data
npm run ivanhoff:fetch           # write raw CSVs and the derived projection
node tools/fetchIvanhoff.js --dry-run --json
node tools/fetchIvanhoff.js --dry-run --sheet 2025
node tools/fetchIvanhoff.js --dry-run --limit 2
```

The raw CSV snapshots are written to `data/ivanhoff/` on a real import. That directory is
intentionally ignored because it is reproducible from the published URL. Each sheet run stores its
CSV hash, source URL, row counts, date range, warnings, and parser version in
`ivanhoff_sheet_runs`. The normalized rows are stored in `ivanhoff_trade_legs`, keyed by
`<sheet name>:<published CSV row number>`. Re-running a sheet updates changed rows and removes rows
that disappeared from that sheet.

After a real import, export the derived record as usual:

```text
npm run derived:export
```

## Row and direction semantics

The workbook is a retrospective trade log. Every published row is retained as a trade leg; partial
exits are not merged because the exit price and result belong to that specific row. Entry and exit
dates are normalized to ISO dates. Month/day values use the tab year, with an entry in a later month
than its exit interpreted as a cross-year trade.

The parser records the raw symbol and the parsed contract fields. Direction is derived only when the
instrument makes it unambiguous:

- plain equity and call contracts are bullish;
- `short` and put contracts are bearish;
- an option-like symbol without a recognizable call/put marker is retained with a warning but has no
  direction;
- malformed dates and other incomplete fields remain visible in the derived table and are excluded
  from the ledger projection.

The recorded result is evidence from the source, not an input to direction. This prevents a
retrospective winning or losing result from changing what the source actually stated.

The adapter exposes only rows with a valid entry date and a resolved bullish/bearish direction. It
maps the source's `reported_trade` claim to the shared `reported` claim kind. The 2019 tab currently
has no dates, so its 152 rows are retained for source history but cannot be scored or projected into
the dated call ledger. The source is registered as one `ivanhoff` independence family: year tabs are
parts of one author's record, not independent sources.

The production import on 2026-12-19 fetched 4,128 rows across the eight year tabs, with no rejected
rows. Of those, 4,126 had a resolved direction, and 3,970 dated directional rows entered
`source_calls`. The FAQ tab is discovered but contains no trade header and is recorded as a
non-trade sheet. The import surfaced four malformed entry dates, one malformed exit date, two
source spelling aliases, two ambiguous option symbols, and one nonnumeric entry price; those are
deliberately visible rather than guessed.

The source is currently integrated with the call ledger. It is not yet integrated with the unified
positions desk, because the workbook's partial-exit rows need a separate lot/grouping policy before
they can safely be represented as one open position.
