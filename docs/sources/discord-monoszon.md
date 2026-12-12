# David Monoszon (Discord: calls about indexes)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/sources/discord.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9619-9682 (6858bf3) -->
## David Monoszon (davidmonoszon) -- calls about indexes, not positions (2026-11-26)

`⚡｜indexy` (1057197663285678241) in the same server, and he is the
dominant poster in it: **2,955 of the last 4,000 messages**,
2025-07 -> 2026-11. The ingest filters by his author id
(`621658520491655176`).

**HE PUBLISHES NO POSITION LIST AND NO SIZE** - he trades the index
futures intraday and says only "malý size". So this is NOT another
position source: what he publishes is a TAPE of CALLS about indexes,
sector ETFs and commodities, and those are scored against the
instrument (QQQ for the Nasdaq 100 future, SPY for the S&P 500 future,
GLD for gold).

| | |
|---|---|
| messages | **4,500** |
| readings | **90** - 69 forward, 15 retrospective, 6 live positions |
| measured precision | **88.4 %** (a hand-labelled sample of all 69) |
| 1-week hit rate | **57.4 %** against **63.2 %** for the same call on SPY |
| 1-month hit rate | **54.5 %** against **62.1 %** for the same call on SPY |

**SO HE DOES NOT BEAT THE INDEX EITHER**, and the excess at one week is
+0.07 pp with a 95 % interval of ±0.56 pp - indistinguishable from zero.
The same result Sevcik, T3Live and Benzinga give.

**HIS PARSER IS HIS OWN** (`src/discord/monoszon/`), because he writes
Czech, and six rules that are not the shared ones are the whole reason:

- **THE TENSE IS CARRIED BY THE VERB, NOT BY THE DIRECTION WORD.**
  "long" and "short" are nouns in Czech and do not conjugate. Measured
  over his 4,500 messages, **179** carry a subject and a direction word
  in the same sentence.
- **"BY" IS NOT A PAST TENSE.** "to by byl bearish scénář" is a
  SCENARIO, and Czech writes the conditional with "by".
- **A REGIME IS NOT A CALL**: "v bull marketu", "po ukončení bear
  marketu 2022", "v třetině komoditního bull cyklu".
- **"SHORT COVERING" IS A SQUEEZE, AND A SQUEEZE IS UP** - the two words
  are read together, and the Czech case ending rides on the noun
  ("short coveringu").
- **AN OPTION SPREAD REVERSES THE DIRECTION**: "já budu nakupovat put
  spready na SPX 6580" is a BEARISH call on SPX.
- **"SI" IS MATCHED CASE-SENSITIVELY AND NOTHING ELSE IS.** In Czech "si"
  is the reflexive pronoun, and a case-INSENSITIVE "SI" matched it on
  **421** messages. Every other instrument he writes in BOTH cases
  (`SPX` 105 caps / 173 lower, `NQ` 224 / 111).

**THE SUBJECT IS WHAT THE DIRECTION HANGS OFF**, and it is the one the
direction is NEAREST to.

**THE SCORING GATE IS IN THE DATA, NOT IN THE READER**: `claim_kind` is
`forward` (scored), `retrospective` (a fact) or `present` (a position he
holds, which has already had its move).

```bash
npm run discord:monoszon:readings   # his messages -> monoszon_readings
npm run discord:monoszon:outcomes   # the readings, priced and scored
```

The readings live in `monoszon_readings`, a table of their own: a
reading is not a trade, and it has no video. Pinned by
`test/discordMonoszon.test.js`, whose last test measures the precision
against the hand-labelled sample.
