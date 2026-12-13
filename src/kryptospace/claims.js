'use strict';

/**
 * The calls made on KryptoSpace, read out of spoken Czech.
 *
 * WHAT A CLAIM IS
 *
 * A statement about where an instrument's price is going, made by a
 * PERSON -- the claim carries the turn it was said in, and the turn carries
 * the speaker (src/kryptospace/speakers.js). Every score is per person.
 *
 * THE TENSE IS IN THE VERB, AND THAT IS THE WHOLE READER
 *
 * Czech marks the future with the verb's ASPECT, so the direction word and
 * its tense come together:
 *
 *   "Bitcoin spadne"   perfective present   = WILL fall      -> forward
 *   "Bitcoin padá"     imperfective present = IS falling     -> present
 *   "Bitcoin spadl"    past                 = fell           -> retrospective
 *
 * Measured over the 355 caption transcripts (2026-12-04): of 6,906
 * sentences that name an instrument, 167 carry a future direction verb,
 * 227 a present one and 298 a past one. Most of what the show says about
 * prices is news and description, and only the forward part is a call.
 *
 * THE CAPTIONS BEFORE MID-2025 HAVE NO PUNCTUATION
 *
 * 180 of the 355 caption transcripts are ONE "sentence" each -- YouTube's
 * auto-captions added no full stops until 2025 (100 % of 2022-2024 text,
 * 28 % of 2025, 2 % of 2026). So the reader does not split sentences: it
 * anchors on the direction verb and reads a WINDOW around it, cut at a
 * sentence end only where the transcript has one.
 *
 * WHAT IS NOT A CALL, each with its own `claim_kind`, kept and not scored:
 *
 *   condition      "když Bitcoin klesne, tak oni se napákujou" -- the verb
 *                  is inside the IF clause; it is the condition, not a call
 *   reported       "JP Morgan tvrdí, že Bitcoin poroste" -- somebody else's view
 *   question       "myslíš, že Solana půjde nahoru?" -- the host asking
 *   present        "Bitcoin roste" -- a description of now
 *   retrospective  "Solana vyrostla" -- what happened
 *
 * The consequence of a condition IS a call ("pokud prorazí 100, tak
 * půjde na 120"), and it is kept as `forward` with `modality = 'if'`, so
 * the outcome stage can score it with or without the conditionals.
 *
 * THE SUBJECT
 *
 * The instrument is the one NEAREST the verb, within the window. A future
 * verb usually FOLLOWS its subject ("Bitcoin spadne") and a position or an
 * expectation usually PRECEDES its object ("nakupuju Solanu", "čekám
 * korekci na Bitcoinu"), so the side that is not the usual one is
 * penalised. When the window names no instrument and the call is forward
 * ("myslím, že to půjde nahoru"), the last instrument the same speaker
 * named in the same turn is taken, and the claim says so
 * (`subject_from = 'anaphora'`) -- its precision is measured apart.
 */

const { findSubjects } = require('./subjects');
const { readCertainty } = require('../sevcik/certainty');

// 2 (2026-12-13): a call that STATES A TARGET is no longer refused (the
// verb was refused whenever a number followed it, which is exactly when
// the speaker gives the level), a level belongs to its own CLAUSE and not
// to the next instrument, a percentage and a bare four-digit year are not
// levels, and the condition opener accepts the ASCII "kdyz" the ASR writes.
const PARSER_VERSION = 'kryptospace-claims-2';

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
/** Up to `n` intervening words. */
const GAP = (n) => `(?:\\s+[\\p{L}\\p{N}]+){0,${n}}?\\s+`;

const UP_ADV = 'nahoru|výš|výše|vejš';
const DOWN_ADV = 'dolů|dolu|níž|níže|níž';

const UP_INF = 'růst|vyrůst|stoupat|stoupnout|vystřelit|vyletět|odrazit|prorazit|posílit|posilovat|pumpnout|překonat|vyskočit|jít nahoru|jít výš|jít výše';
const DOWN_INF = 'spadnout|klesnout|klesat|padat|propadnout|oslabit|oslabovat|dumpnout|zkorigovat|krvácet|jít dolů|jít dolu|jít níž';

const ATH = '(?:nov\\p{L}*\\s+)?(?:all[ -]?time[ -]?high\\p{L}*|ath|maxim\\p{L}*|ajťák\\p{L}*)';

const UP_NOUN = `růst\\p{L}{0,2}|rally|pump\\p{L}{0,3}|bull\\s?run\\p{L}{0,2}|alt\\s?season\\p{L}{0,2}|altsezón\\p{L}{0,2}|${ATH}|odraz\\p{L}{0,2}|breakout\\p{L}{0,2}`;
const DOWN_NOUN = 'pokles\\p{L}{0,2}|propad\\p{L}{0,2}|korekc\\p{L}{0,2}|výplach\\p{L}{0,2}|dump\\p{L}{0,2}|bear\\s?market\\p{L}{0,2}'
  + '|krach\\p{L}{0,2}|kapitulac\\p{L}{0,2}|výprodej\\p{L}{0,2}|dno|dna';

const MODALS = 'může|můžou|mohou|muže|mohl|mohla|mohlo|mohli|měl|měla|mělo|měli|by|bysme|bychom|začne|začnou|chce';
const EXPECT = 'čekám|očekávám|předpokládám|tipuju|tipuji|vidím|čeká nás|čekají nás|přijde|přijdou|dojde k|čekal bych|očekával bych|tipnul bych|tipoval bych|očekávám osobně';
const NOT_EXPECT = 'nečekám|neočekávám|nepředpokládám|nevidím';

/**
 * The direction rules. Each one carries its TENSE (`kind`) and its
 * direction; `priority` decides between two rules that match the same
 * words (a longer, more specific rule wins over a shorter one).
 *
 * @type {Array<{name: string, re: RegExp, stance: string, kind: string, modality: string, negated?: boolean, priority: number, objectFirst?: boolean}>}
 */
const RULES = [
  // --- forward, indicative (perfective present = future) -------------------
  { name: 'future_verb', stance: 'bullish', kind: 'forward', modality: 'will', priority: 5,
    re: `${B}(?:poroste|porostou|vyroste|vyrostou|vyletí|vystřelí|stoupne|stoupnou|posílí|odrazí|prorazí|pumpne|pumpnou|překoná|překonají|vyskočí)${E}` },
  { name: 'future_verb', stance: 'bearish', kind: 'forward', modality: 'will', priority: 5,
    re: `${B}(?:spadne|spadnou|klesne|klesnou|propadne|propadnou|oslabí|dumpne|dumpnou|zkoriguje|zkorigujou)${E}` },
  { name: 'future_go', stance: 'bullish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:půjde|půjdou|půjdeme|pude)${GAP(1)}(?:${UP_ADV})${E}` },
  { name: 'future_go', stance: 'bearish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:půjde|půjdou|půjdeme|pude)${GAP(1)}(?:${DOWN_ADV})${E}` },
  { name: 'future_be', stance: 'bullish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:bude|budou|budem|budeme)${GAP(1)}(?:růst|stoupat|posilovat|pumpovat)${E}` },
  { name: 'future_be', stance: 'bearish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:bude|budou|budem|budeme)${GAP(1)}(?:klesat|padat|oslabovat|dumpovat|krvácet)${E}` },
  { name: 'future_look', stance: 'bullish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:se\\s+)?podív(?:á|áme|ají)(?:\\s+se)?${GAP(2)}(?:${UP_ADV})${E}` },
  { name: 'future_look', stance: 'bearish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:se\\s+)?podív(?:á|áme|ají)(?:\\s+se)?${GAP(2)}(?:${DOWN_ADV})${E}` },
  { name: 'future_ath', stance: 'bullish', kind: 'forward', modality: 'will', priority: 6,
    re: `${B}(?:udělá|uděláme|udělají|udělaj|dosáhne|dosáhneme|uvidíme|trefí|trefíme)${GAP(2)}${ATH}${E}` },

  // --- forward, negated ----------------------------------------------------
  { name: 'future_negated', stance: 'bullish', kind: 'forward', modality: 'will', negated: true, priority: 5,
    re: `${B}(?:nespadne|nespadnou|neklesne|neklesnou|nepropadne)${E}` },
  { name: 'future_negated', stance: 'bearish', kind: 'forward', modality: 'will', negated: true, priority: 5,
    re: `${B}(?:neporoste|neporostou|nevyroste|nevyrostou|nevystřelí|nevyletí)${E}` },
  { name: 'future_negated', stance: 'bearish', kind: 'forward', modality: 'will', negated: true, priority: 6,
    re: `${B}(?:nepůjde|nepůjdou)${GAP(2)}(?:${UP_ADV})${E}` },
  { name: 'future_negated', stance: 'bullish', kind: 'forward', modality: 'will', negated: true, priority: 6,
    re: `${B}(?:nepůjde|nepůjdou)${GAP(2)}(?:${DOWN_ADV})${E}` },
  { name: 'future_negated', stance: 'bearish', kind: 'forward', modality: 'will', negated: true, priority: 6,
    re: `${B}(?:nebude|nebudou)${GAP(2)}(?:růst|stoupat)${E}` },
  { name: 'future_negated', stance: 'bullish', kind: 'forward', modality: 'will', negated: true, priority: 6,
    re: `${B}(?:nebude|nebudou)${GAP(2)}(?:klesat|padat)${E}` },

  // --- forward, modal ("může jít nahoru", "by mohl spadnout") --------------
  { name: 'modal', stance: 'bullish', kind: 'forward', modality: 'may', priority: 7,
    re: `${B}(?:${MODALS})${GAP(2)}(?:jít|jet|letět)${GAP(1)}(?:${UP_ADV})${E}` },
  { name: 'modal', stance: 'bearish', kind: 'forward', modality: 'may', priority: 7,
    re: `${B}(?:${MODALS})${GAP(2)}(?:jít|jet|letět)${GAP(1)}(?:${DOWN_ADV})${E}` },
  { name: 'modal', stance: 'bullish', kind: 'forward', modality: 'may', priority: 6,
    re: `${B}(?:${MODALS})${GAP(1)}(?:${UP_INF})${E}` },
  { name: 'modal', stance: 'bearish', kind: 'forward', modality: 'may', priority: 6,
    re: `${B}(?:${MODALS})${GAP(1)}(?:${DOWN_INF})${E}` },

  // --- forward, an expectation ("čekám korekci") ---------------------------
  { name: 'expect', stance: 'bullish', kind: 'forward', modality: 'expect', priority: 4, objectFirst: true,
    re: `${B}(?:${EXPECT})${GAP(2)}(?:${UP_NOUN})${E}` },
  { name: 'expect', stance: 'bearish', kind: 'forward', modality: 'expect', priority: 4, objectFirst: true,
    re: `${B}(?:${EXPECT})${GAP(2)}(?:${DOWN_NOUN})${E}` },
  { name: 'expect_negated', stance: 'bearish', kind: 'forward', modality: 'expect', negated: true, priority: 4, objectFirst: true,
    re: `${B}(?:${NOT_EXPECT})${GAP(3)}(?:${UP_NOUN})${E}` },
  { name: 'expect_negated', stance: 'bullish', kind: 'forward', modality: 'expect', negated: true, priority: 4, objectFirst: true,
    re: `${B}(?:${NOT_EXPECT})${GAP(3)}(?:${DOWN_NOUN})${E}` },

  // --- forward, a stance ("jsem bullish na Bitcoin", "to je bullish pro …") -
  // "bull market" / "bear market" is a REGIME, not a call. "medvědí službu"
  // is an idiom, and "bull trap" is a pattern. "býčí vlna" and "bullish
  // zpráva" describe a period or a piece of news, not a view.
  { name: 'stance', stance: 'bullish', kind: 'forward', modality: 'stance', priority: 3, objectFirst: true,
    re: `${B}(?:bullish|býčí|býčím|optimistick\\p{L}{0,3})${E}(?!\\s+(?:market\\p{L}*|trh\\p{L}*|run\\p{L}*|cykl\\p{L}*|fáz\\p{L}*|trap\\p{L}*|vln\\p{L}*|zpráv\\p{L}*|sezón\\p{L}*|season\\p{L}*|obdob\\p{L}*|predikc\\p{L}*))` },
  { name: 'stance', stance: 'bearish', kind: 'forward', modality: 'stance', priority: 3, objectFirst: true,
    re: `${B}(?:bearish|medvědí|pesimistick\\p{L}{0,3})${E}(?!\\s+(?:market\\p{L}*|trh\\p{L}*|run\\p{L}*|cykl\\p{L}*|fáz\\p{L}*|služb\\p{L}*|trap\\p{L}*))` },

  // --- the speaker's own position (first person) ---------------------------
  { name: 'position', stance: 'bullish', kind: 'position', modality: 'doing', priority: 5, objectFirst: true,
    re: `${B}(?:nakupuju|nakupuji|nakupujem|nakupujeme|dokupuju|dokupuji|dokupujeme|akumuluju|akumuluji|akumulujeme|přikupuju|přikupuji)${E}` },
  { name: 'position', stance: 'bullish', kind: 'position', modality: 'will', priority: 5, objectFirst: true,
    re: `${B}(?:nakoupím|nakoupíme|dokoupím|dokoupíme|přikoupím)${E}` },
  { name: 'position', stance: 'bullish', kind: 'position', modality: 'will', priority: 6, objectFirst: true,
    re: `${B}(?:budu|budeme)${GAP(1)}(?:nakupovat|dokupovat|akumulovat|přikupovat)${E}` },
  { name: 'position', stance: 'bullish', kind: 'position', modality: 'doing', priority: 6, objectFirst: true,
    re: `${B}(?:(?:jsem|jsme)\\s+(?:v\\s+)?long\\p{L}{0,2}|(?:mám|máme)\\s+long\\p{L}{0,2})${E}` },
  { name: 'position', stance: 'bullish', kind: 'position', modality: 'did', priority: 6, objectFirst: true,
    re: `${B}(?:(?:jsem|jsme)${GAP(1)}(?:nakoupil|dokoupil|přikoupil|navýšil|nabral)\\p{L}{0,2}|(?:nakoupil|dokoupil|přikoupil|navýšil|nabral)\\p{L}{0,2}\\s+(?:jsem|jsme))${E}` },
  { name: 'position', stance: 'bearish', kind: 'position', modality: 'doing', priority: 5, objectFirst: true,
    re: `${B}(?:prodávám|prodáváme|odprodávám|odprodáváme|shortuju|shortuji)${E}` },
  { name: 'position', stance: 'bearish', kind: 'position', modality: 'will', priority: 5, objectFirst: true,
    re: `${B}(?:prodám|prodáme|odprodám|odprodáme)${E}` },
  { name: 'position', stance: 'bearish', kind: 'position', modality: 'will', priority: 6, objectFirst: true,
    re: `${B}(?:budu|budeme)${GAP(1)}(?:prodávat|odprodávat|shortovat)${E}` },
  { name: 'position', stance: 'bearish', kind: 'position', modality: 'doing', priority: 6, objectFirst: true,
    re: `${B}(?:(?:jsem|jsme)\\s+(?:v\\s+)?short\\p{L}{0,2}|(?:mám|máme)\\s+short\\p{L}{0,2})${E}` },
  { name: 'position', stance: 'bearish', kind: 'position', modality: 'did', priority: 6, objectFirst: true,
    re: `${B}(?:(?:jsem|jsme)${GAP(1)}(?:prodal|odprodal|shortnul)\\p{L}{0,2}|(?:prodal|odprodal|shortnul)\\p{L}{0,2}\\s+(?:jsem|jsme))${E}` },

  // --- present: a description of now ---------------------------------------
  { name: 'present', stance: 'bullish', kind: 'present', modality: 'now', priority: 2,
    re: `${B}(?:roste|rostou|stoupá|stoupají|posiluje|posilujou|posilují|pumpuje|pumpujou)${E}` },
  { name: 'present', stance: 'bullish', kind: 'present', modality: 'now', priority: 3,
    re: `${B}(?:jde|jdou|letí|lítá|leze|lezou)${GAP(1)}(?:${UP_ADV})${E}` },
  { name: 'present', stance: 'bearish', kind: 'present', modality: 'now', priority: 2,
    re: `${B}(?:padá|padají|padaj|klesá|klesají|klesaj|oslabuje|krvácí|dumpuje|dumpujou)${E}` },
  { name: 'present', stance: 'bearish', kind: 'present', modality: 'now', priority: 3,
    re: `${B}(?:jde|jdou|letí|padá)${GAP(1)}(?:${DOWN_ADV})${E}` },

  // --- retrospective: what happened ----------------------------------------
  { name: 'past', stance: 'bullish', kind: 'retrospective', modality: 'did', priority: 2,
    re: `${B}(?:(?:vy)?rost(?:l|la|lo|li|ly)|vyletěl\\p{L}{0,2}|vystřelil\\p{L}{0,2}|stoupl\\p{L}{0,2}|odrazil\\p{L}{0,2}|prorazil\\p{L}{0,2}|posílil\\p{L}{0,2}|pumpnul\\p{L}{0,2}|vyskočil\\p{L}{0,2}|překonal\\p{L}{0,2})${E}` },
  { name: 'past', stance: 'bullish', kind: 'retrospective', modality: 'did', priority: 3,
    re: `${B}(?:šel|šla|šlo|šli|šly)${GAP(1)}(?:${UP_ADV})${E}` },
  { name: 'past', stance: 'bullish', kind: 'retrospective', modality: 'did', priority: 3,
    re: `${B}(?:udělal|udělala|udělalo|udělali|dosáhl|dosáhla|trefil|trefila)${GAP(3)}${ATH}${E}` },
  { name: 'past', stance: 'bearish', kind: 'retrospective', modality: 'did', priority: 2,
    re: `${B}(?:spadl\\p{L}{0,2}|klesl\\p{L}{0,2}|padal\\p{L}{0,2}|propadl\\p{L}{0,2}|oslabil\\p{L}{0,2}|dumpnul\\p{L}{0,2}|vypláchl\\p{L}{0,2})${E}` },
  { name: 'past', stance: 'bearish', kind: 'retrospective', modality: 'did', priority: 3,
    re: `${B}(?:šel|šla|šlo|šli|šly)${GAP(1)}(?:${DOWN_ADV})${E}` },
].map((rule) => ({ ...rule, re: new RegExp(rule.re, 'giu') }));

/** An IF-clause opener: the verb that follows it, before a "tak", is the condition. */
const CONDITION_OPENER = new RegExp(`${B}(?:když|kdyz|kdyby|kdybys|kdybychom|pokud|jestli|jestliže|jakmile|ať už|v momentě,? kdy|ve chvíli,? kdy)${E}`, 'giu');
/** The word that ends an IF clause and opens its consequence. */
const CONSEQUENCE_OPENER = new RegExp(`${B}(?:tak|pak|potom|takže)${E}`, 'giu');

/**
 * Somebody ELSE's view. Third-person verbs of saying and expecting, and the
 * people a speaker quotes. "čeká nás" (awaits us) is NOT one of them.
 */
const REPORTED = new RegExp(`${B}(?:tvrdí|tvrdil\\p{L}?|říká|říkají|říkal\\p{L}?|řekl\\p{L}?|předpovídá|předpovídají|predikuje|predikoval\\p{L}?|predikce\\p{L}?`
  + '|očekává|očekávají|čeká(?!\\s+nás)|čekají(?!\\s+nás)|odhaduje|odhadují|myslí si|myslej si|si myslí|věří|píše|píšou|napsal\\p{L}?'
  + '|podle\\s+(?!mě|mne|mýho|mého|toho|tohohle|všeho)\\p{L}+|analytic\\p{L}*|lidi\\s+(?:říkají|čekají|si myslí|tvrdí|věří)'
  + `|všichni\\s+(?:čekají|říkají|si myslí|předpokládají)|se předpokládá|řekl jim|řekli jim|slíbil\\p{L}?)${E}`, 'giu');

/** The host asking: a second-person verb before the call. */
const QUESTION = new RegExp(`${B}(?:myslíš|myslíte|čekáš|čekáte|věříš|věříte|očekáváš|očekáváte|tipuješ|tipujete|vidíš|vidíte`
  + `|řekl bys|řekla bys|řekli byste|podle tebe|podle vás|jak to vidíš|jak to vidíte|ty si myslíš|vy si myslíte|co ty na to|co vy na to)${E}`, 'giu');

/** A pronoun or "the price" standing for an instrument named before. */
const ANAPHOR = new RegExp(`${B}(?:to|ono|on|ona|cena|ta cena|ten trh)${E}`, 'iu');

/** "skupina bude růst" is the group's size, not its price. */
const NOT_PRICE = new RegExp(`${B}(?:skupina|skupiny|počet|množství|objem|zájem|poptávka|nabídka|efektivita|efektivit\\p{L}*|výnos|výnosy|yield\\p{L}*|sazb\\p{L}*|inflace|nezaměstnanost|dominan\\p{L}{1,4}|asset\\p{L}*|aktiv\\p{L}*|coin\\p{L}*|minc\\p{L}*|token\\p{L}*|projekt\\p{L}*)${E}`, 'iu');

const HORIZONS = [
  /do\s+konce\s+(?:roku|letošního roku|měsíce|týdne|cyklu)/iu,
  /(?<![\p{L}])(?:letos|příští\s+rok|příštím\s+roce|tento\s+rok|tenhle\s+rok)(?![\p{L}])/iu,
  /v\s+příštích\s+(?:dnech|týdnech|tejdnech|měsících|letech)/iu,
  /(?<![\p{L}])(?:příští|tento|tenhle)\s+(?:týden|tejden|měsíc)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:krátkodobě|střednědobě|dlouhodobě|dlouhodobý|krátkodobý)(?![\p{L}])/iu,
  /do\s+(?:roku\s+)?20\d\d/iu,
  /(?<![\p{L}])(?:do\s+vánoc|na\s+jaře|v\s+létě|na\s+podzim|v\s+zimě)(?![\p{L}])/iu,
];

const LEVEL = /(?<![\p{L}\p{N}])(\d{1,3}(?:[  .]\d{3})+|\d+(?:[.,]\d+)?\s?(?:tis(?:i|í)c\p{L}*|k|milion\p{L}*)|\d{3,6})(?![\p{L}\p{N}])/gu;

/** How far the subject may sit from the verb, in characters. */
const WINDOW_BEFORE = 100;
const WINDOW_AFTER = 70;
/** How far back an anaphor may reach for its instrument, in the same turn. */
const ANAPHORA_REACH = 200;

/**
 * The end of the sentence before `index` and the start of the one after
 * `end`, where the text has sentence ends at all.
 *
 * @param {string} text
 * @param {number} index
 * @param {number} end
 * @returns {{left: number, right: number}}
 */
function sentenceBounds(text, index, end) {
  let left = 0;
  const before = text.slice(0, index);
  const m = before.match(/[.!?](?=\s)(?!.*[.!?](?=\s))/su);
  if (m) left = before.lastIndexOf(m[0]) + 1;
  const after = text.slice(end);
  const n = after.search(/[.!?](?:\s|$)/u);
  const right = n === -1 ? text.length : end + n + 1;
  return { left, right };
}

/**
 * Every direction match in a text, overlaps resolved (higher priority,
 * then longer, wins).
 *
 * @param {string} text
 * @returns {Array<object>}
 */
function findDirections(text) {
  const hits = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      hits.push({ rule, index: m.index, end: m.index + m[0].length, word: m[0] });
      if (m.index === rule.re.lastIndex) rule.re.lastIndex += 1;
    }
  }
  hits.sort((a, b) => a.index - b.index);
  const kept = [];
  for (const hit of hits) {
    const clash = kept.findIndex((k) => hit.index < k.end && k.index < hit.end);
    if (clash === -1) { kept.push(hit); continue; }
    const other = kept[clash];
    const better = hit.rule.priority > other.rule.priority
      || (hit.rule.priority === other.rule.priority && (hit.end - hit.index) > (other.end - other.index));
    if (better) kept[clash] = hit;
  }
  return kept.sort((a, b) => a.index - b.index);
}

/**
 * The last match of a global pattern inside [from, to).
 *
 * @param {RegExp} re
 * @param {string} text
 * @param {number} from
 * @param {number} to
 * @returns {{index: number, end: number, word: string}|null}
 */
function lastMatchIn(re, text, from, to) {
  re.lastIndex = 0;
  const slice = text.slice(from, to);
  let last = null;
  let m;
  while ((m = re.exec(slice)) !== null) {
    last = { index: from + m.index, end: from + m.index + m[0].length, word: m[0] };
    if (m.index === re.lastIndex) re.lastIndex += 1;
  }
  return last;
}

/**
 * Is the verb inside an IF clause, or in its consequence?
 *
 * @returns {'condition'|'if'|''}
 */
function conditionalRole(text, hit, left) {
  const opener = lastMatchIn(CONDITION_OPENER, text, Math.max(left, hit.index - 70), hit.index);
  if (!opener) return '';
  // "tak" is a common word and ends the IF clause only when it follows the
  // opener closely: "pokud Bitcoin klesne, tak …" is a consequence, while
  // "tak" 60 characters later is a new sentence.
  const consequence = lastMatchIn(CONSEQUENCE_OPENER, text, opener.end, Math.min(hit.index, opener.end + 45));
  return consequence ? 'if' : 'condition';
}

/**
 * The instrument a direction match is about.
 *
 * @returns {{subject: object, index: number, form: string, from: string}|null}
 */
function attachSubject(text, hit, subjects, bounds) {
  const lo = Math.max(bounds.left, hit.index - WINDOW_BEFORE);
  const hi = Math.min(bounds.right, hit.end + WINDOW_AFTER);
  let best = null;
  for (const s of subjects) {
    if (s.end <= lo || s.index >= hi) continue;
    // Inside the match itself ("půjde Bitcoin nahoru") counts as adjacent.
    let distance;
    if (s.end <= hit.index) distance = hit.index - s.end;
    else if (s.index >= hit.end) distance = s.index - hit.end;
    else distance = 0;
    const before = s.end <= hit.index;
    const penalty = hit.rule.objectFirst ? (before ? 1.5 : 1) : (before ? 1 : 1.5);
    const score = distance * penalty;
    if (!best || score < best.score) best = { ...s, score };
  }
  if (best) return { subject: best.subject, index: best.index, form: best.form, from: 'window' };

  // No instrument in the window: an anaphor ("to půjde nahoru") reaches back
  // to the last instrument named in the same turn, and only for a verb that
  // takes no object of its own. A stance word ("je to bullish") has "to" as
  // its subject and that "to" is a scenario, not the last coin named.
  if (hit.rule.kind !== 'forward' || hit.rule.name === 'stance') return null;
  const near = text.slice(Math.max(0, hit.index - 30), hit.end + 10);
  if (!ANAPHOR.test(near)) return null;
  const earlier = subjects.filter((s) => s.end <= hit.index && hit.index - s.end <= ANAPHORA_REACH);
  const last = earlier[earlier.length - 1];
  return last ? { subject: last.subject, index: last.index, form: last.form, from: 'anaphora' } : null;
}

/**
 * The level ONE claim carries.
 *
 * TWO RULES, and both were wrong.
 *
 * THE LEVEL BELONGS TO THIS CLAIM. The level was the nearest number to
 * the verb in a window that reached 60 characters past it, so in "Když
 * Bitcoin klesne, tak Ethereum poroste na 4000" the BITCOIN claim
 * carried ETHEREUM's target. A claim's level is the number in its own
 * clause: from the verb up to the next instrument named after it.
 *
 * A PERCENTAGE IS NOT A LEVEL. "poroste o 100 %" is a magnitude, and the
 * number is followed by the percent sign.
 *
 * @param {string} text
 * @param {{index:number, end:number}} hit - the direction word
 * @param {{left:number, right:number}} bounds - the sentence
 * @param {Array<{index:number}>} subjects - every instrument named in the text
 * @returns {string}
 */
function levelOf(text, hit, bounds, subjects) {
  const next = (subjects || []).find((s) => s.index > hit.end);
  const from = Math.max(bounds.left, hit.index - 40);
  const to = Math.min(bounds.right, next ? next.index : hit.end + 60);
  if (to <= from) return '';
  LEVEL.lastIndex = 0;
  const slice = text.slice(from, to);
  let best = null;
  let m;
  while ((m = LEVEL.exec(slice)) !== null) {
    const at = from + m.index;
    const after = slice.slice(m.index + m[0].length, m.index + m[0].length + 14);
    // A percentage is not a price level.
    if (/^\s*(?:%|procent)/iu.test(after)) continue;
    // A BARE FOUR-DIGIT NUMBER IN 1900-2099 IS NOT A LEVEL.
    //
    // The corpus says what it is: "v květnu 2021", "v prosinci 2021",
    // "v roce 2021 a 2022", "na podzim 2021", "za poslední 2000 let".
    // A number with a unit ("2 tisíc", "1 milion") is a level and is not
    // refused. Measured over the corpus: 12 such levels, 11 of them dates
    // and one a real price -- and a wrong level is worse than a missing
    // one.
    if (/^(?:19|20)\d{2}$/.test(m[0].trim())) continue;
    // A target usually FOLLOWS the verb ("půjde na 120 tisíc").
    const distance = at >= hit.end ? at - hit.end : (hit.end - at) * 2;
    if (!best || distance < best.distance) best = { value: m[1], distance };
  }
  return best ? best.value : '';
}

/**
 * Trim a window to whole words.
 *
 * @returns {string}
 */
function wordWindow(text, from, to) {
  let a = Math.max(0, from);
  let b = Math.min(text.length, to);
  while (a > 0 && /\S/u.test(text[a - 1])) a -= 1;
  while (b < text.length && /\S/u.test(text[b])) b += 1;
  return text.slice(a, b).replace(/\s+/gu, ' ').trim();
}

/**
 * Read the claims out of one turn's text.
 *
 * @param {string} text - the turn's text
 * @param {object} [context]
 * @param {number} [context.turnIndex]
 * @returns {Array<object>}
 */
function readClaims(text, context = {}) {
  const source = String(text || '');
  if (!source.trim()) return [];
  const subjects = findSubjects(source);
  if (!subjects.length) return [];
  const claims = [];
  const seen = new Set();

  for (const hit of findDirections(source)) {
    const bounds = sentenceBounds(source, hit.index, hit.end);
    const attached = attachSubject(source, hit, subjects, bounds);
    if (!attached) continue;

    let kind = hit.rule.kind;
    let modality = hit.rule.modality;
    const left = Math.max(bounds.left, hit.index - 90);

    // A verb about a quantity, a yield or a rate is not about the price.
    // The window starts at the verb and reaches back far enough to cover the
    // noun it belongs to ("desítky tisíc assetů ... neporostou").
    if (['forward', 'position'].includes(kind) && NOT_PRICE.test(source.slice(Math.max(bounds.left, hit.index - 90), hit.index))) continue;

    if (kind === 'forward' || kind === 'position') {
      const role = conditionalRole(source, hit, bounds.left);
      if (role === 'condition') kind = 'condition';
      else if (role === 'if') modality = 'if';
    }
    if (['forward', 'position'].includes(kind)) {
      const sentenceEnd = source.slice(hit.end, bounds.right);
      if (lastMatchIn(QUESTION, source, Math.max(bounds.left, hit.index - 90), hit.index) || /\?\s*$/u.test(sentenceEnd)) {
        kind = 'question';
      } else if (lastMatchIn(REPORTED, source, left, hit.index)) {
        kind = 'reported';
      }
    }

    const key = `${attached.subject.subject}|${hit.rule.stance}|${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const from = Math.max(bounds.left, Math.min(hit.index, attached.index) - 60);
    const to = Math.min(bounds.right, Math.max(hit.end, attached.index) + 80);
    const evidence = wordWindow(source, from, to);
    const horizon = HORIZONS.map((re) => re.exec(evidence)).find(Boolean);

    claims.push({
      turn_index: context.turnIndex ?? 0,
      char_index: hit.index,
      subject: attached.subject.subject,
      subject_form: attached.form,
      subject_from: attached.from,
      proxy_ticker: attached.subject.proxy,
      scope: attached.subject.scope,
      stance: hit.rule.stance,
      claim_kind: kind,
      modality,
      negated: hit.rule.negated ? 1 : 0,
      rule: hit.rule.name,
      direction_word: hit.word.replace(/\s+/gu, ' '),
      horizon_text: horizon ? horizon[0] : '',
      level_text: levelOf(source, hit, bounds, subjects),
      certainty: readCertainty(evidence).level,
      evidence_text: evidence,
    });
  }
  return claims;
}

/**
 * The claim kinds the outcome stage scores.
 *
 * `position` is deliberately NOT here. The hand-labelled sample measured it
 * at 60 % (3 of 5 decided rows), and a wrong holding is worse than a missing
 * one, so a position is recorded and shown but never scored as a call. The
 * forward claims were measured at 79 %.
 */
const SCORED_KINDS = new Set(['forward']);

/**
 * This source's own words for the ledger's shared vocabulary.
 *
 * `reported` here means somebody ELSE's view ("JP Morgan tvrdí, že Bitcoin
 * poroste") -- NOT the host's own call -- so it maps to `attributed`, which
 * the ledger does not score. It is NOT the same word as Telegram's
 * `reported`, which is the channel reporting its own action.
 *
 * `position` and `present` are the speaker's own position, and `condition`
 * is a claim inside an "if" clause: this module's own `SCORED_KINDS` says
 * only `forward` is scored, and the ledger now agrees.
 *
 * @type {Record<string, string>}
 */
const CLAIM_KIND_MAP = {
  forward: 'forward',
  position: 'present',
  present: 'present',
  condition: 'condition',
  reported: 'attributed',
  question: 'question',
  retrospective: 'retrospective',
};

module.exports = {
  CLAIM_KIND_MAP,
  PARSER_VERSION,
  RULES,
  SCORED_KINDS,
  findDirections,
  readClaims,
  sentenceBounds,
};
