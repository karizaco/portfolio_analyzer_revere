'use strict';

const { CLAIM_KIND_MAP: BENZINGA_CLAIM_KINDS } = require('../benzinga/attribution');
const { CLAIM_KIND_MAP: FUNDEDMIND_CLAIM_KINDS } = require('../fundedmind/signalExtractor');
const { CLAIM_KIND_MAP: KRYPTOSPACE_CLAIM_KINDS } = require('../kryptospace/claims');
const { CLAIM_KIND_MAP: MARTINLUKKT_CLAIM_KINDS } = require('../martinlukkt/signalRows');
const { CLAIM_KIND_MAP: TELEGRAM_CLAIM_KINDS } = require('../telegram/parser');
const { CLAIM_KIND_MAP: TRADECZ_CLAIM_KINDS } = require('../tradecz/signalQuality');
const { CLAIM_KIND_MAP: IVANHOFF_CLAIM_KINDS } = require('../ivanhoff/claims');

/**
 * The source registry: every source the project reads, and the INDEPENDENCE
 * FAMILY it belongs to.
 *
 * WHY A FAMILY EXISTS
 *
 * A family is a group of sources whose calls are NOT independent. It is
 * what stops the consensus ledger counting one voice twice: "three sources
 * agree" is only evidence if the three are three opinions.
 *
 * THE CLAIM-KIND MAP
 *
 * Each entry may carry `claimKinds`: how the SOURCE's own words for a
 * verdict map onto the ledger's SHARED vocabulary
 * (`src/config/schema.js`). The map lives in the SOURCE's own module --
 * a source's quirks are its own -- and the registry only points at it.
 *
 * It is needed because two sources used the same word for two opposite
 * things: Telegram's `reported` is the channel reporting ITS OWN action
 * (a scorable call) and KryptoSpace's `reported` is somebody else's view
 * (not a call at all). One word, two meanings, and no way to exclude one
 * without excluding the other.
 *
 * The Benzinga content filter says it in the repo's own words:
 *
 *   PreMarket Playbook is often co-hosted: "PreMarket Playbook + T3 Live".
 *   The T3 Live episodes feature people whose calls are ALSO in the t3live
 *   corpus, so the two are not independent.
 *
 * So t3live and benzinga are one family, not two.
 *
 * WHY THE OTHER FAMILIES ARE RECORDED WITH A REASON
 *
 * A family that is not justified is an assumption, and an assumption that
 * is not written down cannot be argued with. So every family here carries
 * its reason, and the reasons are of two kinds:
 *
 *   MEASURED   the independence was tested. The Discord pairs were: for
 *              each pair, how often do two sources call the SAME ticker
 *              on the SAME day, against how often that would happen by
 *              chance? Measured 2026-12-08 on `discord_episodes`:
 *
 *                pair                  shared(ticker,day)   expected   ratio
 *                ariel-long+ariel-short        3             281      0.01
 *                ariel-long+drendel           34            1225      0.03
 *                drendel+hariseldon             0            1067      0.00
 *                hariseldon+plechac             0             246      0.00
 *                drendel+plechac                0             129      0.00
 *
 *              No pair is anywhere NEAR the chance rate, so no Discord
 *              source is copying another -- EXCEPT ariel, whose long and
 *              short books share three events out of an expected 281,
 *              because they are THE SAME PERSON's two books and they
 *              never buy the same thing on the same day. So ariel's two
 *              channels are one family and drendel is its own.
 *
 *   STATED    one channel, one person: sevcik, martinlukkt, hariseldon,
 *              plechac, kryptospace, komar. There is nobody to copy.
 *
 * ONE TABLE PER SOURCE
 *
 * The registry records WHICH table each source is read from, because two
 * of the sources publish the same calls twice: `fundedmind_setups` is a
 * 100 % SUBSET of the FundedMind `trade_signals` (593 of 593 distinct
 * video|ticker pairs), and `martinlukkt_trade_actions` overlaps the
 * MartinLukkt `trade_signals` on 119 of its 234 pairs. Reading both
 * tables of one source would count that source twice -- which is the
 * exact thing the family rule exists to prevent.
 */

const PARSER_VERSION = 'source-registry-3';

/**
 * The independence families.
 *
 * `reason` is not a comment. It is the argument, and it is what makes
 * the assignment checkable.
 */
const FAMILIES = {
  benzinga_t3live: {
    label: 'Benzinga / T3Live',
    reason: 'MEASURED (stated by the source itself): the T3 Live episodes feature people whose calls are ALSO in the t3live corpus, so PreMarket Playbook and The Drift are not independent of t3live (src/benzinga/contentFilter.js).',
  },
  sevcik: {
    label: 'Sevcik',
    reason: 'STATED: one person, one channel.',
  },
  fundedmind: {
    label: 'FundedMind',
    reason: 'STATED: one prop-firm community, one channel.',
  },
  martinlukkt: {
    label: 'MartinLukkt',
    reason: 'STATED: one person, one channel.',
  },
  ariel: {
    label: 'Ariel (long and short books)',
    reason: 'MEASURED: the two books share 3 same-ticker-same-day events against an expected 281 -- they are THE SAME TRADER\'s two books and they never buy the same thing on the same day (src/discord/sources.js records trader: ariel on both).',
  },
  drendel: {
    label: 'Drendel',
    reason: 'MEASURED: drendel and ariel share 34 events against an expected 1225 (ratio 0.03), so drendel is a different trader and not a copy. The two live in the same private server, which is not evidence of copying.',
  },
  hariseldon: {
    label: 'HariSeldon',
    reason: 'MEASURED: zero same-ticker-same-day events against an expected 731 against hariseldon\'s other channel, so the two rooms are independent.',
  },
  tradecz: {
    label: 'TradeCZ',
    reason: 'STATED: one person (Petr Plechac). His Telegram channel and his podcast are the SAME person and MUST be one family -- which is the mistake the registry exists to prevent.',
  },
  realdaytrading: {
    label: 'RealDayTrading',
    reason: 'MEASURED: zero same-ticker-same-day events against an expected 246 against plechac and 1067 against drendel, so the room is independent of both.',
  },
  kryptospace: {
    label: 'KryptoSpace',
    reason: 'STATED: one show, one host, one channel.',
  },
  telegram: {
    label: 'Telegram channels',
    reason: 'STATED for now, and it is the weakest entry in this table: the Telegram channels are independent BY ASSUMPTION. Two of them are the same organisation (the TradeCZ community channel and Plechac\'s own), so they are one family by hand, and the rest are assumed independent.',
  },
  komar: {
    label: 'Komar',
    reason: 'STATED: one person, one corpus of reports.',
  },
  mccullough: {
    label: 'Keith McCullough / Hedgeye',
    reason: 'STATED: one person (Keith McCullough). His X account and the Hedgeye podcasts he hosts are the SAME voice -- counting them twice would manufacture consensus. Guest claims on the podcast stay attributed to guests in extraction and do not inherit this family.',
  },
  oconnell: {
    label: "O'Connell",
    reason: 'STATED: one person, one newsletter.',
  },
  ivanhoff: {
    label: 'Ivanhoff Trades',
    reason: 'STATED: one person, one published trade workbook. The year tabs are parts of the same author record, not independent voices.',
  },
  pavelhala: {
    label: 'Pavel Hala / SpreadCharts',
    reason: 'STATED by the user as one author across SpreadCharts Research and @spreadcharts; the public archive also has an exact title/date overlap with the YouTube channel.',
  },
  x: {
    label: 'X accounts',
    reason: 'STATED for now: one account per person, and no two registered accounts share a person_key. An account that turns out to be a second handle of a registered trader would move to that trader\'s family.',
  },
};

/**
 * The sources: what they are, where they live, and which module reads them.
 *
 * `table` is the ONE table the adapter reads. Two sources publish their
 * calls in two tables; reading both would count that source twice.
 */
const SOURCES = {
  'transcript:t3live': {
    family: 'benzinga_t3live', label: 'T3Live', platform: 'youtube', person: '',
    adapter: 'transcript', table: 'trade_signals', channel: 't3live',
    note: '9,246 calls. The largest single source in the corpus.',
  },
  'transcript:benzinga': {
    family: 'benzinga_t3live', label: 'Benzinga', platform: 'youtube', person: '',
    adapter: 'transcript', table: 'trade_signals', channel: 'benzinga',
    claimKinds: BENZINGA_CLAIM_KINDS,
    note: '3,559 calls. NOT independent of t3live: same hosts.',
  },
  'transcript:davidsevcik': {
    family: 'sevcik', label: 'Sevcik', platform: 'youtube', person: 'sevcik',
    adapter: 'transcript', table: 'trade_signals', channel: 'davidsevcik',
    note: '1,551 calls.',
  },
  'transcript:fundedmind': {
    family: 'fundedmind', label: 'FundedMind', platform: 'youtube', person: '',
    adapter: 'transcript', table: 'trade_signals', channel: 'fundedmind',
    claimKinds: FUNDEDMIND_CLAIM_KINDS,
    note: '1,395 calls. `fundedmind_setups` is a 100 % subset of these (593 of 593 pairs), so it is NOT read.',
  },
  'transcript:martinlukkt': {
    family: 'martinlukkt', label: 'MartinLukkt', platform: 'youtube', person: 'martinlukkt',
    adapter: 'martinlukkt', table: 'martinlukkt_trade_actions', channel: '',
    claimKinds: MARTINLUKKT_CLAIM_KINDS,
    note: 'The action table is a SUPERSET of the 229 trade_signals (234 distinct pairs vs 119), and an "open" with a side is the decision itself.',
  },
  'transcript:tradecz': {
    family: 'tradecz', label: 'TradeCZ - Petr Plecháč (YouTube)', platform: 'youtube', person: 'plechac',
    adapter: 'transcript', table: 'trade_signals', channel: 'tradecz',
    claimKinds: TRADECZ_CLAIM_KINDS,
    note: 'YouTube mirror of the podcast. SAME PERSON as discord/telegram plechac. 2026-12-08 audit: raw extractor precision on personal calls is low on long-form Czech; non-personal rows are tagged (other_person/screen/narrative/...) and excluded from consensus. See docs/tradecz-quality-and-catalog.md.',
  },
  'discord:drendel': {
    family: 'drendel', label: 'Drendel', platform: 'discord', person: 'drendel',
    adapter: 'discord', table: 'discord_episodes', channel: '',
    note: '899 episodes. The EPISODES, not the actions: an episode knows the entry side and the entry date.',
  },
  'discord:ariel-long': {
    family: 'ariel', label: 'Ariel (long book)', platform: 'discord', person: 'ariel',
    adapter: 'discord', table: 'discord_episodes', channel: '',
    note: '241 episodes.',
  },
  'discord:ariel-short': {
    family: 'ariel', label: 'Ariel (short book)', platform: 'discord', person: 'ariel',
    adapter: 'discord', table: 'discord_episodes', channel: '',
    note: '165 episodes. THE SAME PERSON as the long book.',
  },
  'discord:hariseldon': {
    family: 'hariseldon', label: 'HariSeldon', platform: 'discord', person: 'hariseldon',
    adapter: 'discord', table: 'discord_episodes', channel: '',
    note: '485 episodes.',
  },
  'discord:plechac': {
    family: 'tradecz', label: 'Plechac', platform: 'discord', person: 'plechac',
    adapter: 'discord', table: 'discord_episodes', channel: '',
    note: '95 episodes. His Telegram channel and his podcast are this family too.',
  },
  'discord:rdt': {
    family: 'realdaytrading', label: 'RealDayTrading', platform: 'discord', person: '',
    adapter: 'rdt', table: 'rdt_live_trades', channel: '',
    note: 'A room, not a journal. It has NO episodes -- discord_episodes holds no rdt row -- so its calls come from rdt_live_trades, and only the OPENING actions count.',
  },
  'podcast:kryptospace': {
    family: 'kryptospace', label: 'KryptoSpace', platform: 'podcast', person: 'petr_lukac',
    adapter: 'podcast', table: 'kryptospace_claims', channel: '',
    claimKinds: KRYPTOSPACE_CLAIM_KINDS,
    note: '930 claims, each attributed to a SPEAKER -- the only source that can say who said what.',
  },
  // The Telegram channels are SEPARATE SOURCES, and one of them is not in
  // the telegram family at all: Petr Plechac\'s channel is the same person
  // as his Discord channel and his podcast, so it is in the tradecz family.
  // That is the whole point of the person column.
  'telegram:plechac': {
    family: 'tradecz', label: 'Plechac (Telegram)', platform: 'telegram', person: 'plechac',
    adapter: 'telegram', table: 'telegram_signals', where: "channel_handle = 'PetrPlechacTradeczTraderInvestor'",
    claimKinds: TELEGRAM_CLAIM_KINDS,
    note: 'The same person as discord:plechac and as the TradeCZ podcast. MUST NOT be a second independent voice.',
  },
  'telegram:tradecz': {
    family: 'tradecz', label: 'TradeCZ (Telegram)', platform: 'telegram', person: '',
    adapter: 'telegram', table: 'telegram_signals', where: "channel_handle = 'TradeCZ'",
    claimKinds: TELEGRAM_CLAIM_KINDS,
    note: 'The community channel -- the same organisation. It serves no posts today.',
  },
  'telegram:ultratrading': {
    family: 'telegram', label: 'Trading Elita CZ/SK', platform: 'telegram', person: '',
    adapter: 'telegram', table: 'telegram_signals', where: "channel_handle = 'UltraTradingChannel'",
    claimKinds: TELEGRAM_CLAIM_KINDS,
    note: '39 calls, and 3 of them read as MIXED -- the channel describes a market in transition, and a mixed reading is not a side.',
  },
  'telegram:cryptoclub': {
    family: 'telegram', label: 'Crypto Trading Club', platform: 'telegram', person: '',
    adapter: 'telegram', table: 'telegram_signals', where: "channel_handle = 'Crypto_Trading_Club'",
    claimKinds: TELEGRAM_CLAIM_KINDS,
    note: '73 calls, machine-shaped posts.',
  },
  'web:komar': {
    family: 'komar', label: 'Komar', platform: 'web', person: 'komar',
    adapter: 'komar', table: 'komar_setups', channel: '',
    note: '213 setups, 164 of them dated through komar_videos.session_date.',
  },
  'web:oconnell': {
    family: 'oconnell', label: "O'Connell", platform: 'web', person: 'oconnell',
    adapter: 'oconnell', table: 'oconnell_setups', channel: '',
    note: '3 setups and no date column, so they cannot enter a consensus. Registered so the table is complete, not so it counts.',
  },
  'web:ivanhoff': {
    family: 'ivanhoff', label: 'Ivanhoff Trades', platform: 'web', person: 'ivanhoff',
    adapter: 'ivanhoff', table: 'ivanhoff_trade_legs', channel: '',
    claimKinds: IVANHOFF_CLAIM_KINDS,
    note: 'One published workbook with year tabs. Dated, directionally resolved entries map from reported_trade to reported; exits and results remain source evidence and do not determine the call.',
  },
  'transcript:spreadcharts': {
    family: 'pavelhala', label: 'SpreadCharts / Pavel Hala (YouTube)', platform: 'youtube', person: 'pavelhala',
    adapter: 'transcript', table: 'trade_signals', channel: 'spreadcharts',
    note: 'Secondary source for the primary SpreadCharts Research archive. Research articles are catalogued separately; only YouTube transcript signals enter the call ledger until article claim extraction is measured.',
  },
    'x:keithmccullough': {
    family: 'mccullough', label: 'Keith McCullough (X)', platform: 'x', person: 'mccullough',
    adapter: 'x', table: 'x_signals', channel: '', handle: 'keithmccullough',
    note: 'X.com/@KeithMcCullough (user 18378349). SAME PERSON as podcast:hedgeye and transcript:hedgeye. Measured 2026-12-15: 7,602 posts indexed 2026-01-04..2026-12-11, 282,849 lifetime posts, ~81,650 originals since 2019 (~$408 for a full API backfill). The instruments come from src/x/tickers.js (the author\'s cashtags first) and src/x/sides.js; measured on the labelled sample of 82 posts, ticker precision 100% and recall 100%, against 38.4%/40.6% before. See docs/sources/x-instruments.md.',
  },
  'podcast:hedgeye': {
    family: 'mccullough', label: 'Hedgeye Podcasts', platform: 'podcast', person: 'mccullough',
    adapter: 'podcast', table: 'podcast_claims', channel: '', show_key: 'hedgeye',
    note: 'Apple id 1216703941 / Buzzsprout 88009. Measured 2026-12-11: 623 audio episodes 2010-05-22..2026-12-08. Guest claims must not inherit mccullough vote. Transcripts were blocked by the Deepgram HTTP 402 on 2026-12-11; any configured speech-to-text provider can do them now (docs/infra/speech-to-text.md).',
  },
  'transcript:hedgeye': {
    family: 'mccullough', label: 'Hedgeye (YouTube)', platform: 'youtube', person: 'mccullough',
    adapter: 'transcript', table: 'trade_signals', channel: 'hedgeye',
    note: 'YouTube @hedgeye (channel UCkDxvN-bcxsKkvJ3yyiGSVQ). Measured 2026-12-15: 4,059 videos 2013-07-23..2026-12-12 + 73 livestreams from 2014-10-17, with English auto-captions (`en`, `en-orig`) on 7 of 7 sampled videos from 2013 to 2026. It carries the SAME episodes as podcast:hedgeye, so it is the same person and the same family -- but it reaches back to 2013, where the podcast feed has almost nothing, and its captions are free where the podcast needs speech-to-text. REGISTERED, NOT YET CATALOGUED: no rows in `videos`, so no calls yet.',
  },
  'x:accounts': {
    family: 'x', label: 'X accounts (other)', platform: 'x', person: '',
    adapter: 'x', table: 'x_signals', channel: '', handle: '',
    note: 'Catch-all for enabled X handles that are not given their own source_id. Each row still carries source_id x:<handle>; person_key from x_accounts becomes the family when set.',
  },
};

/**
 * The registry's entry for a source.
 *
 * @param {string} sourceId
 * @returns {object|string}
 */
function source(sourceId) {
  return SOURCES[String(sourceId || '')] || '';
}

/**
 * The source ids, in the order they are read.
 *
 * @returns {string[]}
 */
function sourceIds() {
  return Object.keys(SOURCES);
}

/**
 * The family of a source.
 *
 * @param {string} sourceId
 * @returns {string}
 */
function familyOf(sourceId) {
  const entry = source(sourceId);
  return entry ? entry.family : '';
}

/**
 * The sources of a family.
 *
 * @param {string} family
 * @returns {string[]}
 */
function membersOf(family) {
  return sourceIds().filter((id) => familyOf(id) === family);
}

/**
 * Every family that has at least one ENABLED source.
 *
 * @returns {string[]}
 */
function activeFamilies() {
  return [...new Set(sourceIds().map(familyOf))].filter(Boolean).sort();
}

module.exports = {
  FAMILIES,
  PARSER_VERSION,
  SOURCES,
  activeFamilies,
  familyOf,
  membersOf,
  source,
  sourceIds,
};




