# Retail trader source dashboard

Build the local cross-source report with:

```bash
npm run retail:report
```

The generated page is `data/retail_trader_dashboard.html`. It combines enabled X accounts with Sam Swing Trades. Select a source card or use the timeline filters to inspect one source, a ticker, a record type, a date range, or matching post/evidence text. Each event links to its original X post or trade detail page.

## What the counts mean

- The archived-post KPI and account date ranges cover the local X index. The timeline includes the 100 newest posts per account, every extracted position snapshot, and all imported Sam trade rows.
- A zero parsed-position count means no structured position rows have been extracted for that account. It does not mean the account holds no positions.
- Position rows keep their row-verification and snapshot-completeness flags. Review the linked post and extraction evidence before treating a row as a confirmed holding.
- Sam results are the public log's per-trade percentages. They are not an account return. Entry dates appear only when verified from the linked detail page.
- Crawl and window statuses describe the latest local collection records. `Unknown` coverage means the total amount of source activity is not known.

The page reads the X registry and derived database, the tracked Sam trade archive, and the X post index. If the ignored X index is absent, the builder recreates it from the tracked archive. Building the report does not crawl sources. Refresh public source data through the relevant importer/crawler, then rebuild the page.
