# HariSeldon (Discord, a trade journal in English)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/sources/discord.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9129-9151 (6858bf3) -->
## HariSeldon (`hariseldon`) -- a trade journal in English (2026-11-27)

`verified-traders` in the `/r/RealDayTrading` server, and the source is
ONE account posting under FOUR names (`*HariSeldon*`, `Twitter:
RealDayTrading`, `HSeldon2020`, `OptionStalker`) -- the Reddit and
Twitter accounts are WEBHOOKS under his identity. **So the source needs a
DEDUPE**: measured, 97 of his 126 messages in the sample have a mirror
within 15 minutes, and the rule keeps the RICHER post.

**THE PRICE IS THE FIRST NUMBER AFTER THE TICKER, and that was MEASURED:**
within 5 % of the exit price in 101 of 110 entry/exit pairs, against 124
of 481 for the second number (a size or a strike). Four rules came out
of the measurement: ".98 profit per share" is 0.98 and not 98; a PROFIT
is not a price; an OPTION is not an equity (a spread's price is the
spread's, so an option action is recorded and NOT chained into an
episode); and the futures carry Yahoo's symbol (`/ES` is `ES=F`).

**MEASURED.** 3,000 messages, 194 mirrors dropped, 2,007 actions, **485
episodes**, hit rate **58.9 %** (CI 51.5-65.9), excess over SPY
**0.00 %**. **He is an intraday trader**: 285 of his 460 closed
episodes are same-day and the close-to-close model reads them as flat,
so they are counted apart.

<!-- moved verbatim from CLAUDE.md lines 9172-9207 (6858bf3) -->
### HariSeldon's OPTION LEGS, scored as directional claims (2026-11-28)

**HE TRADES OPTIONS, AND AN OPTION IS NOT A HOLDING.** His corpus is
3,000 messages, 2,007 actions and 485 episodes, and every episode so far
has been an EQUITY trade. So his option structures were never scored --
and they are a different kind of claim, because an option's price is the
option's and not the underlying's.

**THE RULE, AND IT IS THE SOURCE'S OWN MODULE**
(`src/discord/hariseldon/optionDirection.js`): an option leg is scored
as a **directional claim on the UNDERLYING**, because a spread is a
bounded bet and the question is whether the DIRECTION carries
information -- not whether the spread was a good trade. **And the
option's own price is not chained into an episode**: the price of a
spread is the spread's, so the option action is recorded and the
equity episodes are not disturbed.

**MEASURED over 521 directional opens:**

| | n | hit rate | the same call on SPY | edge | the mean excess |
|---|---|---|---|---|---|
| 1 week | 517 | **44.5 %** (CI 40.3-48.8) | 47.0 % | **-2.5 pp** | -0.18 pp (CI -0.65 to +0.29) |
| 1 month | 490 | **49.0 %** (CI 44.6-53.4) | 43.7 % | **+5.3 pp** | +0.49 pp (CI -0.60 to +1.58) |

So his option calls are **worse than the index at one week** and
indistinguishable from it at one month -- and the assessment the tool
writes is `possible_negative_edge` at both horizons, which is the
honest reading of an interval that straddles zero.

**AND THE DIRECTION IS DERIVED FROM THE STRUCTURE, not from the
underlying.** A CALL is bullish and a PUT is bearish; a spread's two
legs give the direction its larger exposure carries; and a call that
BUYS a put (a synthetic short) is bearish. The instrument's own
direction is not the call's direction, and the two have been confused
before in this project.
