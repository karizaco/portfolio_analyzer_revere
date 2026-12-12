# Martin Klass (Discord, a Czech earnings digest)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/sources/discord.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9152-9171 (6858bf3) -->
## Martin Klass (`martinklass`) -- a daily digest of the earnings (2026-11-27)

Two channels of his own server, **1,013 messages** in all. The
`investování` channel posts the day's earnings and every one of those
messages reports what ALREADY HAPPENED, so those readings are RECORDED
(149) and NOT scored; only the **52 forward claims** are, with a
**measured precision of 75.0 %**.

**MEASURED.** 1 week **42.0 %** against **48.0 %** for the same call on
SPY; 1 month 44.2 % against 44.2 %. He does not beat the index. And the
number is late by construction: his forward readings are published AFTER
the news that moved the name.

**THE PARSER IS HIS OWN** (`src/discord/martinklass/`), because he writes
Czech: the HEADLINE decides the subject and the body cannot steal it;
the direction has to be in the subject's OWN SENTENCE; the commodities are
in Czech (zlato -> GLD, stribro -> SLV, ropa -> USO, psenice -> WEAT);
and the company names go through the SHARED matcher, which resolves some
names and not others.
