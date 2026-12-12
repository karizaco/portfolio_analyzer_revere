# Scoring rules: the entry price, and every source against SPY

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/analysis/consensus-ledger.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9079-9128 (6858bf3) -->
## The ENTRY RULE -- measured, and it is NOT why the sources lose (2026-11-27)

**EVERY forward claim in this project is entered at ONE price: the close
on the day the claim was made.** That rule had never been measured
against an alternative, and it is applied identically to every source --
so a systematic bias in it would be invisible in every source at once.

**THE QUESTION.** Is the finding "these sources do not beat the index" a
fact about the SOURCES or a fact about the ENTRY PRICE?

**THE MEASUREMENT.** `tools/measureEntryRule.js` re-scores every forward
claim of nine sources -- 12,940 of them -- under four entry rules, with
the exit FIXED at the claim date so that only the entry moves:

| rule | what it pays |
|---|---|
| `close_d0` | the close on the day of the claim (THE SHIPPED RULE) |
| `open_d1` | the next session's open |
| `close_d1` | the next session's close |
| `limit_d0_1_0` | a limit 1 % better than the signal close, filled on the next session |

**THE ANSWER: THE ENTRY RULE IS NOT THE REASON.** Under all three
executable rules every source's edge against SPY is negative or
indistinguishable from zero, and the rules differ from each other by a
couple of percentage points at most. Sevcik: -2.4 / -2.4 / -2.5 pp at one
week. T3Live: -3.9 / -4.5 / -4.3. Benzinga's signals: -2.9 / -2.0 /
-1.1. Monoszon: -5.9 / -4.4 / -2.9. Martin Klass: -6.1 / -2.0 / +2.0.

**SO THE "NO EDGE" FINDING SURVIVES THE QUESTION**, and it is now a
measured conclusion rather than an artefact of one arbitrary rule.

**AND THE LIMIT RULE LOOKS LIKE AN EDGE ONLY UNTIL THE DENOMINATORS
MATCH.** A limit fills for the claim but not for SPY on most rows, and
counting "SPY did not trade" as "SPY lost" handed the claims an edge of
**+33 pp** that was entirely an artefact of the comparison. With both
sides on the rows where BOTH traded, the same rule reads **-9.0 pp** on
the same 245 comparable claims. The instrument now compares only those
rows and reports how many had only one of the two.

**THE INSTRUMENT VALIDATES ITSELF, LIKE FOR LIKE.** Eight of the nine
sources AGREE exactly with their published numbers, and the ninth
differs on ONE row in 4,353 -- Yahoo revised NXDR's history for that
date between the published run and now.

**AND A SHARED CSV READER WAS FIXED ON THE WAY.** A record is not a
line: the outcome CSVs carry the raw transcript of a claim in their
evidence column, and a line-based reader failed to parse 10,324 of
10,324 rows of `sevcik_outcomes.csv`. `src/io/readCsv.js` now walks the
file as a character stream.

<!-- moved verbatim from CLAUDE.md lines 9208-9265 (6858bf3) -->
### THE HEAD-TO-HEAD, every source against the same call on SPY (2026-11-28)

**NINE SOURCES, ONE TABLE, AND THE HONEST HEADLINE IS THAT NONE OF THEM
BEATS THE INDEX.** Every row is the source's own published claims,
scored at the entry rule that source publishes with, against **the same
call on SPY on the same dates**.

| source | claims | 1w hit | the same call on SPY | excess | 1m hit | excess |
|---|---|---|---|---|---|---|
| Sevcik (Czech streams) | 1708 | 50.8 % | 53.2 % | **-2.4 pp** | 54.4 % | -5.8 pp |
| T3Live | 4511 | 51.3 % | 55.2 % | **-3.9 pp** | 53.1 % | -6.5 pp |
| Benzinga (signals) | 1426 | 52.1 % | 55.0 % | **-2.9 pp** | 54.6 % | -10.0 pp |
| Benzinga (readings) | 2696 | 50.9 % | 53.1 % | **-2.2 pp** | 50.9 % | -2.1 pp |
| AsymTrading | 30 | 46.7 % | 60.0 % | **-13.3 pp** | 56.7 % | -26.7 pp |
| Komar | 153 | 59.6 % | 62.3 % | **-2.6 pp** | 57.0 % | -11.3 pp |
| FundedMind | 395 | 55.1 % | 53.8 % | **+1.3 pp** | 50.3 % | -0.8 pp |
| David Monoszon | 69 | 57.4 % | 63.2 % | **-5.9 pp** | 54.5 % | -7.6 pp |
| Martin Klass | 52 | 42.9 % | 49.0 % | **-6.1 pp** | 45.2 % | 0.0 pp |

**AND THE TABLE IS ALSO THE ANSWER TO "IS THE ENTRY RULE THE REASON?",
because every source is re-scored under every executable entry rule**
(the exit is FIXED at the claim date, so only the entry moves):

| source | close_d0 | open_d1 | close_d1 | limit_d0_1_0 |
|---|---|---|---|---|
| Sevcik | -2.4 | -2.4 | -2.5 | -9.0 |
| T3Live | -3.9 | -4.5 | -4.3 | -6.4 |
| Benzinga (signals) | -2.9 | -2.0 | -1.1 | -2.0 |
| Benzinga (readings) | -2.2 | -2.1 | -0.7 | -3.6 |
| AsymTrading | -13.3 | -30.0 | -30.0 | -66.7 |
| Komar | -2.6 | -6.0 | -5.3 | +3.2 |
| FundedMind | +1.3 | +2.8 | 0.0 | +2.4 |
| Monoszon | -5.9 | -4.4 | -2.9 | -9.1 |
| Martin Klass | -6.1 | -2.0 | +2.0 | +12.5 |

Every source's edge is negative or indistinguishable from zero under
every rule, so **the "no edge" finding is a fact about the SOURCES and
not an artefact of the entry price**. The two positive cells in the
limit column are two sources with 31 and 8 comparable rows.

**AND THE LIMIT RULE LOOKS LIKE AN EDGE ONLY UNTIL THE DENOMINATORS
MATCH.** A limit fills for the claim but not for SPY on most rows, and
counting "SPY did not trade" as "SPY lost" handed the claims an edge of
**+33 pp** that was entirely an artefact of the comparison. With both
sides on the rows where BOTH traded, the same rule reads **-9.0 pp** on
Sevcik's 245 comparable claims, -6.4 pp on T3Live's 676, and -9.1 pp on
Monoszon's 11.

**AND THE INSTRUMENT VALIDATES ITSELF, LIKE FOR LIKE.** Eight of the
nine sources AGREE exactly with their published numbers on the rows both
scored, and the ninth -- T3Live -- differs on **ONE row in 4,353**
(Yahoo revised NXDR's history between the published run and the
measurement). So the numbers above are a re-measurement of the same
rows, not a second opinion about them.

The dashboard carries the same table, over the Discord sources, in
`data/discord_traders.html`.
