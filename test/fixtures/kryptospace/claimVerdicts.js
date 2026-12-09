'use strict';

/**
 * The measured precision of the KryptoSpace claim reader.
 *
 * The sample is drawn by tools/drawKryptospaceClaimSample.js -- one scored
 * claim per (episode, turn, subject), stratified over the rules, so a rare
 * rule is judged on its own rows and not drowned by the common ones. Each
 * row was read against its evidence and judged:
 *
 *   correct     the claim is what the speaker said, about that instrument
 *   wrong       the claim exists, but the subject or the direction is wrong
 *   not_a_call  the words are not a call at all
 *
 * The verdicts below are the reading of 2026-12-04. A row whose evidence is
 * too short to decide is `not_a_call` -- the honest answer when the text
 * does not show the call.
 */

const VERDICTS = {
  // --- future verbs ----------------------------------------------------------
  '13|forward|future_verb|window|bitcoin': 'correct',       // "musel by se Bitcoin prodavat za 11 000 ... ze spadne"
  '114|forward|future_verb|window|altcoiny': 'correct',
  '171|forward|future_verb|window|solana': 'not_a_call',    // "ocekavame, ze tam budou dalsi, ktery vystreli" -- about OTHER coins
  '238|forward|future_verb|window|solana': 'wrong',          // "cokoliv, co poroste" -- Solana is one item in a list, not the subject
  '291|forward|future_verb|window|trh': 'correct',
  '323|forward|future_verb|window|trh': 'correct',

  '64|forward|future_go|window|ethereum': 'correct',
  '87|forward|future_go|window|bitcoin': 'correct',
  '205|forward|future_go|window|solana': 'not_a_call',      // the host asking Pavel; a question with no "?"
  '253|forward|future_go|window|bitcoin': 'correct',
  '307|forward|future_go|window|zlato': 'correct',
  '309|forward|future_go|window|krypto': 'wrong',           // "dolar pujde nahoru"; krypto is listed as already down

  '222|forward|future_be|window|ethereum': 'correct',
  '227|forward|future_be|window|krypto': 'correct',
  '286|forward|future_be|window|strategy': 'correct',
  '361|forward|future_be|window|bitcoin': 'wrong',          // "ropa bude rust"; bitcoin is only context

  '249|forward|future_ath|window|ethereum': 'correct',
  '280|forward|future_ath|window|bitcoin': 'correct',

  '138|forward|future_negated|window|ethereum': 'wrong',    // "nikdo nebude kupovat" is about the new ETFs, and reported
  '175|forward|future_negated|window|bitcoin': 'wrong',     // "neporostou" is about the tens of thousands of other assets
  '259|forward|future_negated|window|bitcoin': 'correct',
  '341|forward|future_negated|window|bitcoin': 'correct',

  '354|forward|future_look|window|altcoiny': 'correct',

  // --- modals ----------------------------------------------------------------
  '40|forward|modal|window|krypto': 'correct',
  '87|forward|modal|window|krypto': 'correct',
  '238|forward|modal|window|circle': 'wrong',              // "mel rust 400 %" is what the price DID, a statistic
  '297|forward|modal|window|krypto': 'correct',
  '305|forward|modal|window|krypto': 'correct',
  '343|forward|modal|window|ethereum': 'correct',

  // --- stance ----------------------------------------------------------------
  '2|forward|stance|window|krypto': 'correct',
  '95|forward|stance|window|krypto': 'correct',
  '233|forward|stance|window|ethereum': 'correct',
  '269|forward|stance|window|trh': 'correct',
  '305|forward|stance|window|trh': 'correct',
  '323|forward|stance|window|hyperliquid': 'wrong',        // "byl jsem vzdycky bearish na circle"; hyperliquid is a different clause

  // --- expectations ----------------------------------------------------------
  '45|forward|expect|window|trh': 'not_a_call',            // "kdy prijde bullrun" is the question they failed to answer
  '269|forward|expect|window|bitcoin': 'correct',
  '307|forward|expect|window|krypto': 'correct',

  // --- anaphora --------------------------------------------------------------
  '261|forward|future_verb|anaphora|krypto': 'not_a_call',  // "co to prekona" -- a question about a technology
  '273|forward|future_verb|anaphora|bitcoin': 'correct',    // "bojime se, ze to spadne" and the last name is bitcoin
  '286|forward|future_verb|anaphora|krypto': 'not_a_call',  // "to pumpne" names no instrument
  '190|forward|future_go|anaphora|trh': 'not_a_call',
  '5|forward|future_be|anaphora|ethereum': 'not_a_call',
  '217|forward|future_be|anaphora|ethereum': 'not_a_call',
  '120|forward|future_negated|anaphora|trh': 'not_a_call',  // a thank-you; the verb is not about price
  '350|forward|future_negated|anaphora|trh': 'correct',
  '245|forward|modal|anaphora|strategy': 'correct',         // "ta cena by musela jit dolu" and the price is Strategy's

  // --- the speaker's own position --------------------------------------------
  '9|position|position|window|trh': 'wrong',             // "prodal jsem penize ve hre" -- a story about an online game
  '97|position|position|window|trh': 'wrong',             // "nabral" is "booked a guest", and the market is not there
  '200|position|position|window|bitcoin': 'not_a_call',  // "vsechno prodavame" is the OTHER side of a scale he describes
  '265|position|position|window|bitcoin': 'correct',       // sold alts, bought bitcoin
  '283|position|position|window|ethereum': 'correct',
  '309|position|position|window|bitcoin': 'correct',
};

/**
 * The precision of one part of the sample.
 *
 * @param {string[]} keys
 * @returns {{rows: number, correct: number, wrong: number, not_a_call: number}}
 */
function precisionOf(keys) {
  const out = { rows: 0, correct: 0, wrong: 0, not_a_call: 0 };
  for (const key of keys) {
    const verdict = VERDICTS[key];
    if (!verdict) throw new Error(`no verdict for ${key}`);
    out.rows += 1;
    out[verdict] += 1;
  }
  return out;
}

module.exports = {
  VERDICTS,
  precisionOf,
};
