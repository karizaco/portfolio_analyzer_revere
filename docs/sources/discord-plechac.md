# Petr Plechac (Discord: trades, portfolio screenshots)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/sources/tradecz.md`, `config/ticker_names_plechac.csv`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9266-9304 (6858bf3) -->
### The Overview view's MISREADS, read off the pixels (2026-11-28)

**FIVE OF THE 2025-12-22 BOOK'S HOLDINGS WERE OCR MISREADS, and the
picture says what they are.** The Overview view's ticker column carries
the COMPANY'S NAME under each ticker, so a reading can be checked
against the instrument it names -- and the crop of the column answers
the question the OCR could not.

| the OCR read | the picture says | the company | the market's symbol |
|---|---|---|---|
| `IQQEDE` | **IQQE.DE** | iShares MSCI Emerging Markets | IQQE.DE |
| `IOGPL` | **IOGP.L** | iShares Oil & Gas Producers UCITS ETF | IOGP.L |
| `IDUPL` | **IDUP.L** | iShares US Property Yield UCITS ETF | IDUP.L |
| `IDTLL` | **IDTL.L** | iShares $ Treasury UCITS ETF | IDTL.L |
| `FLXLDE` | **FLXI.DE** | Franklin Liberty | FLXI.DE |

**AND EVERY ONE OF THE FIVE WAS ALSO PROBED AGAINST YAHOO** -- because a
symbol the market does not have must not be invented, and all five
resolve with a price on 2025-12-19.

**SO THE SOURCE HAS ITS OWN PICTURE-READING CONFUSION TABLE**, in
`config/ticker_ocr_confusions_plechac.csv`, and it is SEPARATE from the
vocabulary because it answers a different question: **the vocabulary
says what the BROKER writes, and the confusion table says what the OCR
READS.** The table is applied only to a picture reading -- the trades
channel's spoken names never go through it.

**MEASURED: 81 OF THE 83 HOLDINGS NOW CARRY A SYMBOL YAHOO CAN PRICE.**
The two that do not are `RZUS.L` (1.07 %) and `DOC1` (0.73 %) -- 1.80 %
of the book -- and both were read off the pixels ("Digital Angel Corp"
for DOC1), and **Yahoo has no price series for either** under any
spelling that was tried. So they keep the broker's own spelling, which
is the honest state: a holding that cannot be priced is a holding that
cannot be scored, and a symbol the market does not have is a wrong
holding.

**AND A MISREAD AND THE LINE IT CAME FROM ARE ONE LINE**, so the merge
cannot add a holding's weight to itself.

<!-- moved verbatim from CLAUDE.md lines 9431-9618 (6858bf3) -->
### The 2025-12-22 XTB "Overview" table -- READ, and it carries the WEIGHT (2026-11-28)

**THE PREMISE WAS WRONG.** The open question was whether these pictures
carry a weight at all, and they do: they are the XTB "Overview" table,
and the weight is in a column called **"Allocation"** -- the same column
the Czech "POZICE" table calls "VAHA". The six pictures are ONE "My
Holdings" treemap and FIVE consecutive scroll positions of the Overview
table, which says "1-86 of 86".

**MEASURED: 83 HOLDINGS, ALL WITH A WEIGHT, AND THE BOOK ADDS UP** --
the weights sum to **98.27 %**, which is the broker's own book exactly
(the missing 1.57 % is the "$ Cash" row). 83 holdings out of 84 LINES,
because two of the lines are two exchange lines of one company.

**AND THE TWO LINES OF ONE HOLDING ADD, and the source's own vocabulary
is what tells them apart.** He holds the Amsterdam line and the Nasdaq
line of ASML, and both map to the market ticker ASML. The Overview
view's OCR DROPS THE DOT, so the Amsterdam line is read "ASMLAS" -- and
the vocabulary's keys ARE the broker's spellings, so "ASML.AS" and
"ASML" are two LINES while "ASMLAS" resolves to "ASML.AS" and is the
same line read badly. Two lines of one holding are ONE position and
their weights add, which is what closes the book's 0.31 % gap.

**AND THE SCROLL OVERLAP DOES NOT ADD, because it is the same line read
twice.** The five pictures are consecutive scroll positions of one table,
so six holdings appear in two of them -- and one line read twice is one
line, not two.

**AND THE OVERVIEW VIEW'S OCR LOSES THE DOT**, so "IDUSL" has to find its
way back to IDUS.L -- which is what the source's own vocabulary is for,
and why the lookup also tries a dot-insensitive match.

**THE HEADER IS SPLIT OVER TWO BANDS** in the English view ("Ticker"
sits a line below the other column names) and the column names are
English: "Allocation" the weight, "Last" the price, "Avg Cost" the
average cost, "Unr. Gain %" the unrealised gain. **And the DAILY
CHANGE gets its own column**, because "1D Gain %" is today and it is
exactly what the treemap prints -- a reader that took the wrong
percentage column would publish a CHANGE as a weight.

**THE CUT-OFF ROW IS THE TRAP, and it is caught two ways.** Each
picture's last row is cut off by the image edge and the OCR reads its
numbers without their points ("0.78 %" as "78 %", "1.61 %" as "161 %").
So a weight outside (0, 100] is IMPOSSIBLE and the row is REJECTED,
and a weight that breaks the column's SORTED order is a misread and is
repaired by dividing it by 100 -- but only when that restores the
order. The repaired row is the one the next picture has right.

**AND THE PICTURES OF A MESSAGE ARE MERGED INTO ONE BOOK**, because they
do not all carry the same facts: the treemap reads the change and no
weight, and the table reads the weight.

### The 2026-04-15 treemap (2026-11-27)

The portfolio channel carries a TREEMAP of the whole book beside the XTB
table: a full-width picture divided into SECTOR groups, every leaf one
holding with the ticker, the day's CHANGE and the company name.

**THE PERCENTAGE IS THE DAILY CHANGE AND NOT THE WEIGHT** -- a weight
can never be negative and three leaves carry a negative percentage, the
header says "Denni zmena · velikost = hodnota v portfoliu" (the change
is printed, the size is drawn), and the sector's aggregate is a
weighted average of its leaves' changes and not their sum. **So the
treemap contributes NO weight**: its rows carry a NULL weight and the
daily change in the annotation.

**THE SIGN IS READ FROM THE LEAF'S COLOUR**, because the OCR loses the
broker's minus dash on 12 of the 64 leaves -- and the other OCR pass
loses the SAME one on the SAME leaves, so their agreement is not
evidence. Green rgb(26, 65, 45), red rgb(75, 31, 32), and a FLAT tile
rgb(45, 51, 59) where the glyph is the only witness.

**THE PICTURE HAD NEVER BEEN READ IN FULL**: the pipeline's OCR region
is the chart-stream overlay (the LEFT 70 %), and 30 % of the book was
outside it. The treemap is OCR'd whole now, and only for a picture
wider than 2000 px, because the whole-image OCR costs six minutes.

**MEASURED.** 65 of the screenshot's 96 positions, 7 of the 13 sector
labels, and the cross-check against the trade channel bounded to the
screenshot's date: the screenshot holds 63 names, the trade channel
named 62 by then, and **29 are in both**.

## Plechac (petrplechactradecz) -- a Czech private investor (2026-11-26)

Two channels in the shared TradeCZ server (guild `917782018992009256`):
`977152752838918144` ("realizované investice" - what he DID) and
`928591421500428319` ("akcie-a-etf" - what he THINKS). Both carry about
40 members each, so **the ingest filters by AUTHOR**:
`discord_sources.author_id` says whose messages a channel is about, and
empty means every author - which is what every other source here is.
That is also what keeps the catalog small: 2,045 of his messages against
the 14,100 in the two channels.

**HIS PARSER IS HIS OWN** (`src/discord/plechac/`), because he writes
Czech, and four rules that are not the shared ones are the whole reason:

- **THE LINE IS THE UNIT, NOT THE MESSAGE.** He writes a message as a
  list of statements, one per line, and a line of names CONTINUES the
  verb above it.
- **"BERU" PLUS A PROFIT IS A REDUCTION.** It is his most common verb
  and it means three things; **12** measured messages pair it with "zisk"
  or "profit", and every one of them is a REDUCTION. Reading them as
  buys would publish twelve wrong holdings.
- **A CLOSE OF A PART IS A TRIM**, so the position stays open afterwards.
- **`\b` IS ASCII AND CZECH BREAKS IT**: `/\bdokup\b/` MATCHES "dokupu"
  and `/\bcele\b/` NEVER MATCHES. Every pattern here uses a Unicode
  lookaround instead.

He keeps a main book and a "RISKY" one, and the book is a property of the
STATEMENT, not of the message. His confirmed names, and the symbols he
writes that are NOT the symbol Yahoo wants (`BRK` -> `BRK-B`, `RR` ->
`RR.L`), are in `config/ticker_names_plechac.csv`. `SAAS`, `AI`, `MSCI`
and the BROKERS (IBKR, XTB, Bitpanda, Alocano, eToro) are not holdings.

```bash
npm run discord:plechac:positions   # his messages -> _trade_actions / _episodes
npm run discord:positions           # the English traders' builder, then his
```

The rows carry `source_name = 'plechac'` and each builder deletes only
its own source's rows, so a rebuild of either leaves the other alone.
Pinned by `test/discordPlechac.test.js`.

**HE WRITES IN FOUR CHANNELS, AND TWO OF THEM CARRY HIS PORTFOLIO.**

| source | channel | what it is |
|---|---|---|
| `plechac-trades` | 977152752838918144 | what he DID - 266 messages |
| `plechac-talk` | 928591421500428319 | what he THINKS - 1,779 messages |
| `plechac-portfolia` | 1104753899610583050 | **the portfolio state** - 50 messages |
| `plechac-komodity` | 987078000426237982 | his commodity trades - 1,783 messages, back to 2022 |

The `komodity` channel reaches **two years before** the trades channel
starts, and the import's max-id watermark skipped that tail: 4,097
messages had to be fetched by hand.

**THE PORTFOLIO CHANNEL CARRIES HIS BROKER'S OWN SCREEN**, and the image
is the record: a position's SIZE is a thing only the screenshot carries.
The images live in `data/discord_pipeline/media/<source>/<message_id>/`
and `discord_attachments` ties each one to its message.

**THE READABLE FORMAT IS THE XTB `POZICE` TABLE**, and it is read whole:
15 positions whose weights add up to **exactly 100.00 %** - which is the
table's own `Celkem` row saying so. Four things had to be right, and each
was measured:

- **THE HEADER IS LEFT-ALIGNED AND THE NUMBERS ARE RIGHT-ALIGNED**, so
  the anchor is the column's CENTRE and a value belongs to the NEAREST
  one; a range built from the header's left edge drops a number that
  sits 20 px to the left of it.
- **THE BROKER'S MINUS SIGN IS NOT READ** ("-24,53 $" comes back as
  "~24,53 $"), so the SIGN of the P&L comes from the prices.
- **THE PRINTED P&L % IS MISREAD** on that very screenshot (three of
  fifteen rows), so the P&L is DERIVED and the row is CHECKED against its
  own arithmetic (`value = units x price`). A row that does not add up is
  `unverified` and its cost is not published.
- **THE LOGO IS NOT A TICKER**, so the ticker is taken from the column
  the header defines.

**THE VENDOR WRITES THE EXCHANGE AND YAHOO WRITES ITS OWN NAME FOR IT.**
The broker says `RHM XETRA`, `IDUS.LSE`, `IGLN.UK`; Yahoo says
`RHM.DE`, `IDUS.L`, `IGLN.L` - and measured 2026-11-26, every `.XETRA`
and `.LSE` form 404s on Yahoo and every equivalent resolves. The
translation lives in `normalizeTickerSymbol()`
(`src/analysis/priceProvider.js`), where the symbol that is FETCHED is
decided, so there is ONE implementation.

```bash
npm run discord:attachments         # the screenshots -> media/ + discord_attachments
npm run discord:plechac:portfolios  # the XTB table -> discord_positions
```

Pinned by `test/discordPlechacPortfolio.test.js`, against the FROZEN
EasyOCR words of his 2026-05-22 screenshot (no OCR in the test).

**AND EVERY TICKER WAS PROBED AGAINST YAHOY, because a BARE TICKER CAN
BE A DIFFERENT COMPANY.** Measured 2026-11-26: `EVO` on Yahoo is
**Evotec SE**, not the Evolution AB he trades (`EVO.ST`); `BTC` is the
**Grayscale Bitcoin Mini Trust**, not bitcoin (`BTC-USD`); `LVMH` is
`MC.PA`; and `3CP.F` is **Xiaomi** (`1810.HK`), not BYD (`1211.HK`). A
wrong instrument is a wrong price on a real holding.

**AND THE TOKEN HAS TO CARRY THE VENDOR'S SUFFIX.** The broker writes
`IGLN.UK` and `NGAS.UK`, and a token that stopped at the dot read only
the TAIL -- so `IGLN.UK` was published as the holding `UK`, which Yahoo
resolves to Ucommune International. `UUUU` is NOT a misread: it is Energy
Fuels Inc, the small uranium and gas company he writes about.
