# Registering a channel

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/sources/channels.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 10051-10086 (6858bf3) -->
## One place to register a channel (2026-12-08)

Registering a source used to mean touching SIX places: the source's own
module, the Python worker's channel table, the worker's URL inference, the
transcript fetcher's defaults, a hard-coded `WHERE v.channel = '...'` in the
aggregator, and a batch of npm scripts. It now means ONE -- the source's
own module -- and everything else READS it.

* `src/sources/channels.js` assembles the channels from their OWN modules
  (`src/<source>/channel.js`), and `tools/exportChannels.js` writes
  `config/channels.json` from it.
* The **Python worker** reads `config/channels.json` -- it cannot require a
  JS module. The file is GENERATED, committed, and
  `test/channelRegistry.test.js` pins it to the modules, so it cannot drift.
* The **transcript fetcher** reads the caption languages, the Deepgram
  language and the VTT suffix from the channel's own module. Those facts
  MOVED there from the fetcher, which had been the second copy.
* The **aggregators** read the channel name from the channel's own module.
  The seven hard-coded `WHERE v.channel = '...'` literals are gone.
* The **quarantine** rule is the one thing that stays in the fetcher,
  because it is a FUNCTION and so cannot be a module constant. A channel
  with no rule of its own quarantines nothing -- and the rule that decides
  ("a channel that is not registered here MUST NOT fall back to Sevcik's
  settings") is kept: the defaults come from the channel itself or not at
  all.

```bash
npm run channels:export   # regenerate config/channels.json
npm run channels:check    # fail when it is stale
```

**WHAT IS LEFT**: the OCR channels (revere, qullamaggie) still have no
module of their own -- their facts are in `src/sources/channels.js` with a
note saying so -- and the 60 channel-flavoured npm scripts are still
per-source, because they are the interface rather than the registration.
