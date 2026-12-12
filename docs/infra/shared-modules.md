# Shared modules and source modules

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/architecture.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 318-359 (6858bf3) -->
### The shared modules stay shared, and a source's quirks stay in the source

`src/table/`, `src/video/`, `src/transcript/` and `src/normalize/` hold
the code and the parameters EVERY source uses. A source's own
peculiarity — its lexicon, its column names, its chart layout, its
vocabulary — lives in that source's own module (`src/komar/…`) and
reaches the shared code through a PARAMETER: the engine takes a
`lexicon`, a `nameFinderFn`, a `confirmedSymbols`, a `symbolStoplist`,
a `parserVersion`.

So when a behaviour is shared but only ONE source needs it, the switch
is a parameter in the shared module and the DECISION is the source's.
And the rule that governs both: **a change to a shared module needs a
measurement; a change to a source's own module needs that source's own
measurement.** What is forbidden is a source quietly changing what the
other sources get.

Two examples from the Komar source, which is where the distinction
earned its keep:

* The trade-log sheet's gridlines are **grey**, so the shared reader
  (which looks for near-black) finds none of them and the whole
  2048x1715 image reads as one cell. The fix is Komar's own
  `tradeLogLayout.js`: locate the grey lines, paint them near-black in
  a COPY of the pixels, and hand that copy to the shared reader, which
  is untouched.
* The corpus needs the **report number** to date a session that its own
  name leaves undated. That is `corpusCatalog.js`'s own rule and the
  corpus's own evidence — seven days a number, measured — and it is
  not a shared one.

And one shared module that is DATA rather than behaviour:
`src/normalize/marketTickers.js` loads `config/ticker_company_names.csv`
(the SEC's `company_tickers.json`, 10,411 symbols) for any reader that
needs to know **which readings are tickers at all**. Its rule, which
every consumer has to keep: **it is an ARBITER and never an
ALLOW-LIST.** The file is a SNAPSHOT, so a symbol it does not know is a
symbol that listed after it was generated — a miss means "no
preference", not "wrong", and a reader must not drop a name on it.
(Measured on the watchlist's 24 distinct names: all 24 are in it.)
Deciding what a source may REPORT is still that source's own allow-list.
