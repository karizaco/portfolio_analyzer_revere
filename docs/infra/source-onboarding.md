# Adding a data source

Use this checklist when adding a source. Keep source-specific identity, access rules, parsing and
quality measurements with that source; use the shared catalog, derived store and reporting code only
through their existing interfaces.

## Before ingestion

- [ ] Identify the author/account, canonical source URL, source type, and any secondary channels that
  belong to the same person or organization.
- [ ] Check public/authenticated access, published terms, robots or API guidance, rate limits, and
  what content is visible without an account. Do not collect material behind an access gate.
- [ ] Find the source's stable record ID, timestamps/time zone, pagination behavior, edit/deletion
  behavior, and how to distinguish a current call from a retrospective mention or holding.
- [ ] Choose the right home: source-owned code under `src/<source>/`, a command under `tools/`, and
  catalog state for discovery/crawl status versus derived tables for interpretations and evidence.
- [ ] Assign an independence family in `src/sources/registry.js` when the source contributes to
  consensus. Related accounts for one person should share the family.

## Build the importer and reader

- [ ] Preserve source identity and original evidence: stable IDs, dates, source URLs, exact relevant
  text or structured values, access status, parser version, and run-level counts/errors.
- [ ] Make imports repeatable by keying upserts to stable source IDs. Define how failed details,
  changed records, disappeared records and parser-version changes are handled.
- [ ] Keep extraction rules in `src/<source>/`; do not broaden shared parser behavior for a source's
  vocabulary or layout. Never infer a ticker, side, price role, date or subject from context alone.
- [ ] Separate explicit current stance, reported/retrospective position, conditional forecast,
  model reading, risk assessment and mere mention. Keep article interpretation out of the call
  ledger until its semantics and evidence have been audited.
- [ ] Add focused tests for stable IDs, access gates, missing/ambiguous fields, negation, subject
  scope, and positive and negative examples from the source.

## Measure and operate

- [ ] Build a labeled sample from the actual source. Report extracted supported rows over all
  extracted rows; state that this is candidate precision and do not imply recall unless omissions
  were also labeled.
- [ ] Run a dry-run first and inspect exact evidence. Then run a bounded production import, review
  run counts and errors, and expand only after the source behaves as expected.
- [ ] Verify idempotency by re-importing a small sample, and verify failed detail requests do not
  erase previously stored evidence.
- [ ] Document access limits, commands, storage, parser scope, measurements and remaining gaps in
  `docs/sources/<source>.md`; add it to `docs/README.md` and `docs/architecture.md` where applicable.
- [ ] Update generated channel configuration when needed. Export any changed derived rows to
  `data/derived/`; never commit a live SQLite database. Stage only the source files and data records
  belonging to this change.
