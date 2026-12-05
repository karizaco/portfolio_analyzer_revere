# Sam Swing Trades source

The source page is <https://samswingtrades.com/trades/>. Its all-trades table
publishes one row for each closed trade with ticker, sell date, per-trade
return, and trading days held. The detail page linked from each ticker is kept
as the record's verification URL.

The archive snapshot in `data/sam_swing_trades/trades.jsonl` contains the 49
closed trades listed on the page when observed on 2026-11-29. The records are
also stored in `sam_swing_trades` in the derived SQLite database. Refresh the
snapshot and database with:

```powershell
node tools/fetchSamSwingTrades.js
```

To import the tracked snapshot without fetching the website:

```powershell
node tools/fetchSamSwingTrades.js --import-archive
```

On a checkout where the X accounts and trade rows have not yet been registered,
run `node tools/registerShortTermSources.js` to add both accounts and import the
tracked archive. This command is idempotent and does not contact X or the trade
site.

This source publishes closed trades only. Its FAQ says returns are per-trade,
net of commissions, and are not account returns. The all-trades table does not
publish trade size, entry/exit prices, or open positions; this importer does not
infer those fields. Holding duration is in trading days.
