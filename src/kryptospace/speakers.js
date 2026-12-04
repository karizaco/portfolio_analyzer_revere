'use strict';

// Name the voices of a KryptoSpace episode -- turn by turn.
//
// Every score in this source is PER PERSON, so a call is scored only when
// the turn it was said in is attributed to someone, and only on evidence
// the transcript itself carries. A turn that cannot be attributed is KEPT
// and left unattributed: a call scored to the wrong person is worse than a
// call scored to no one.
//
// THE EVIDENCE (measured on the pilot captions, 2026-12-03)
//
//   self_intro      "Mé jméno je Petr Lukáč a vítám vás ..."     -> this turn IS him
//   addressed       "Tak čau Davide. Vítám tě u 22. pivotu."     -> this turn is NOT David,
//                                                                    and the NEXT turn is David
//   host intro      "Dneska ... s Adamem Kracíkem"               -> learns the guest's first
//                                                                    name (and so its vocative)
//
// HOW THE EVIDENCE BECOMES AN ATTRIBUTION
//
//   diarized (Deepgram)  The evidence is voted onto the VOICE label, so one
//                        self-introduction names every turn of that voice.
//   captions, 2 people   Consecutive turns are different voices, and with two
//                        people that means they ALTERNATE: every anchor fixes
//                        a run of turns. Where two anchors disagree, YouTube
//                        missed a ">>" somewhere between them, and the turns
//                        between are left unattributed rather than guessed.
//   captions, 1 person   A solo episode (the news digest) is the host's.
//   captions, 3+ people  Only a turn with direct evidence of its own is
//                        attributed; alternation cannot hold with a panel.

const { HOST, ROSTER, fold, nameForms, vocativeOf } = require('./people');

const PARSER_VERSION = 'kryptospace-speakers-1';

/** The HOPIUM panel, as 25 of its 39 episodes' notes name it (2026-12-03). */
const HOPIUM_PANEL = ['Andy Kalvoda', 'Pavel Přecechtěl', 'Ondra Surka'];

const SELF_INTRO = /(?:m[eé]\s+jm[eé]no\s+je|moje\s+jm[eé]no\s+je|jmenuj[ui]\s+se|j[aá]\s+jsem)\s+/i;

/** Weights: a self-introduction outweighs an address, which outweighs a prior. */
const W_SELF = 3;
const W_ADDRESSED_NEXT = 1.5;
const W_NOT_ME = 1;
const W_HOST_OPENING = 0.75;

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordRegExp(form) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(fold(form))}(?![\\p{L}\\p{N}])`, 'u');
}

function editDistance(a, b) {
  const m = a.length; const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j += 1) d[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[m][n];
}

function stripCase(word) {
  return word.replace(/(em|ou|ým|ovi|ého|ému|a|e|u|y)$/u, '');
}

/**
 * The people who may speak in this episode, with every form that names
 * them and every form that addresses them.
 *
 * Only the episode's OWN participants are candidates: "Davide" addresses
 * David Zábranský on PIVOT and David Tilšer in his interview, and the
 * participant list is what tells the two apart.
 *
 * @param {{participants: string[], guests: Array<{name: string}>}} episode
 * @returns {Array<{name: string, role: string, forms: string[], vocatives: string[]}>}
 */
function candidatesFor(episode) {
  const out = [];
  const seen = new Set();
  for (const name of episode.participants || []) {
    const person = ROSTER.find((p) => p.name === name);
    if (!person || seen.has(person.name)) continue;
    seen.add(person.name);
    out.push({ name: person.name, role: person.role, forms: person.forms.slice(), vocatives: person.vocatives.slice() });
  }
  for (const guest of episode.guests || []) {
    if (!guest || !guest.name || seen.has(guest.name)) continue;
    seen.add(guest.name);
    const generated = nameForms(guest.name);
    out.push({ name: guest.name, role: 'guest', forms: generated.forms, vocatives: generated.vocatives });
  }
  return out;
}

/**
 * Learn a guest's FIRST name from the host's introduction, when the
 * catalog only knew the surname ("..., říká Tilšer"): the host says
 * "dneska s Davidem Tillšerem", and the surname matches within two edits
 * (the captions write "Tillšer" for "Tilšer"). The first name gives the
 * vocative ("Davide"), which is the evidence a conversation carries most.
 *
 * @param {Array<object>} candidates
 * @param {Array<{text: string}>} openingTurns
 */
function learnGuestFirstNames(candidates, openingTurns) {
  const text = openingTurns.map((t) => t.text).join(' ');
  const pairs = [...text.matchAll(/\bs\s+([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][\p{Ll}]+)\s+([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][\p{Ll}]+)/gu)];
  for (const guest of candidates.filter((c) => c.role === 'guest')) {
    const parts = guest.name.split(/[\s.]+/).filter(Boolean);
    if (parts.length > 1 && parts[0].length > 1) continue; // the first name is already known
    const surname = stripCase(fold(parts[parts.length - 1]));
    for (const [, firstRaw, lastRaw] of pairs) {
      if (editDistance(stripCase(fold(lastRaw)), surname) > 2) continue;
      const first = firstRaw.replace(/em$/u, '').replace(/ou$/u, 'a');
      const vocative = vocativeOf(first);
      guest.first_name = first;
      guest.forms.push(`${first} ${parts[parts.length - 1]}`, lastRaw, lastRaw.replace(/em$/u, ''));
      if (vocative && !guest.vocatives.includes(vocative)) guest.vocatives.push(vocative);
      break;
    }
  }
}

/**
 * The evidence one turn carries about who speaks in it and who speaks next.
 *
 * @param {object} turn
 * @param {Array<object>} candidates
 * @returns {Array<{target: 'this'|'next', person: string, sign: number, weight: number, method: string, evidence: string}>}
 */
function evidenceIn(turn, candidates) {
  const out = [];
  const text = fold(turn.text);

  // A self-introduction: "mé jméno je Petr Lukáč".
  const intro = SELF_INTRO.exec(text);
  if (intro) {
    const tail = text.slice(intro.index + intro[0].length, intro.index + intro[0].length + 40);
    for (const c of candidates) {
      if (c.forms.some((form) => form.includes(' ') && tail.startsWith(fold(form)))
        || c.forms.some((form) => !form.includes(' ') && form.length >= 5 && wordRegExp(form).test(tail.slice(0, 25)))) {
        out.push({ target: 'this', person: c.name, sign: 1, weight: W_SELF, method: 'self_intro', evidence: turn.text.slice(0, 120) });
      }
    }
  }

  // An address: the vocative of someone ELSE. The speaker is not that
  // person, and that person is the likely next voice.
  for (const c of candidates) {
    for (const voc of c.vocatives) {
      if (!voc || !wordRegExp(voc).test(text)) continue;
      out.push({ target: 'this', person: c.name, sign: -1, weight: W_NOT_ME, method: 'addresses', evidence: voc });
      out.push({ target: 'next', person: c.name, sign: 1, weight: W_ADDRESSED_NEXT, method: 'addressed', evidence: voc });
      break;
    }
  }
  return out;
}

/**
 * Attribute every turn of an episode.
 *
 * @param {Array<object>} turns - from turns.js
 * @param {'diarized'|'captions'} route
 * @param {{participants: string[], guests: Array<object>, series?: string, host_expected?: boolean}} episode
 * @returns {{
 *   turns: Array<{index: number, person: string, method: string, confidence: number}>,
 *   voices: Array<object>, candidates: string[], route: string, parser_version: string
 * }}
 */
function attributeTurns(turns, route, episode, options = {}) {
  options = { minPosterior: 0.8, ...options };
  // A HOPIUM episode whose notes name nobody (14 of the 39) gets the regular
  // panel as its CANDIDATES. With three or more candidates a turn is only
  // attributed on evidence of its own, so a candidate who is never named is
  // never given a turn -- the prior cannot attribute anything by itself.
  if (episode.series === 'hopium' && !(episode.participants || []).length && !(episode.guests || []).length) {
    episode = { ...episode, participants: HOPIUM_PANEL.slice() };
  }
  const candidates = candidatesFor(episode);
  if (!candidates.length) {
    return {
      turns: turns.map((t) => ({ index: t.index, person: '', method: 'no_candidates', confidence: 0 })),
      voices: [], candidates: [], route, parser_version: PARSER_VERSION,
    };
  }
  learnGuestFirstNames(candidates, turns.slice(0, 4));
  const names = candidates.map((c) => c.name);
  const result = turns.map((t) => ({ index: t.index, person: '', method: 'unattributed', confidence: 0 }));
  const voices = [];

  // Evidence, per turn, resolved to the turn it is ABOUT.
  const anchors = []; // {turn, person, sign, weight, method, evidence}
  turns.forEach((turn, i) => {
    for (const ev of evidenceIn(turn, candidates)) {
      const target = ev.target === 'this' ? i : i + 1;
      if (target >= turns.length) continue;
      anchors.push({ ...ev, turn: target });
    }
  });
  // The host opens a regular episode -- a PRIOR, the weakest vote.
  if (episode.host_expected !== false && names.includes(HOST.name) && turns.length) {
    anchors.push({ turn: 0, person: HOST.name, sign: 1, weight: W_HOST_OPENING, method: 'host_opening', evidence: '' });
  }

  if (route === 'diarized') {
    // Vote onto the VOICE: a turn's evidence names every turn of its label.
    const votes = new Map();
    for (const a of anchors) {
      const label = turns[a.turn].speaker_label;
      if (!votes.has(label)) votes.set(label, new Map());
      const m = votes.get(label);
      m.set(a.person, (m.get(a.person) || 0) + a.sign * a.weight);
    }
    const talk = new Map();
    for (const t of turns) talk.set(t.speaker_label, (talk.get(t.speaker_label) || 0) + (t.end_sec - t.start_sec));
    const labelPerson = new Map();
    for (const [label, m] of votes) {
      const ranked = [...m.entries()].filter(([, s]) => s > 0).sort((x, y) => y[1] - x[1]);
      if (!ranked.length) continue;
      const margin = ranked.length > 1 ? ranked[0][1] - ranked[1][1] : ranked[0][1];
      if (margin >= 1) labelPerson.set(label, { person: ranked[0][0], score: ranked[0][1] });
    }
    // Two people, one voice named: the other substantial voice is the other person.
    const labels = [...talk.keys()];
    if (names.length === 2) {
      const named = [...labelPerson.values()].map((v) => v.person);
      const unnamed = labels.filter((l) => !labelPerson.has(l)).sort((x, y) => talk.get(y) - talk.get(x));
      const missing = names.filter((n) => !named.includes(n));
      if (missing.length === 1 && unnamed.length >= 1) labelPerson.set(unnamed[0], { person: missing[0], score: 0.5, exclusion: true });
    }
    for (const label of labels) {
      const v = labelPerson.get(label);
      voices.push({ speaker_label: label, person: v ? v.person : '', method: v ? (v.exclusion ? 'exclusion' : 'evidence') : 'unattributed',
        confidence: v ? Math.min(1, v.score / 3) : 0, talk_seconds: Math.round(talk.get(label)) });
    }
    turns.forEach((t, i) => {
      const v = labelPerson.get(t.speaker_label);
      if (v) result[i] = { index: i, person: v.person, method: v.exclusion ? 'voice_exclusion' : 'voice_evidence', confidence: Math.min(1, v.score / 3) };
    });
    return { turns: result, voices, candidates: names, route, parser_version: PARSER_VERSION };
  }

  // -- captions ---------------------------------------------------------------

  const all = (person, method, confidence) => {
    turns.forEach((t, i) => { result[i] = { index: i, person, method, confidence }; });
    return { turns: result, voices, candidates: names, route, parser_version: PARSER_VERSION };
  };

  // OLDER CAPTIONS CARRY NO ">>" AT ALL. Measured 2026-12-03: every episode
  // from 2022 to early 2023 has zero markers, the 2026 ones have 90-210. So
  // a one-turn caption transcript says NOTHING about how many voices it
  // holds, and only a format that IS solo may be given to the host whole.
  if (SOLO_SERIES.has(episode.series) && names.includes(HOST.name)) {
    return all(HOST.name, 'solo_format', 0.9);
  }
  if (names.length === 1 && turns.length === 1) {
    // A host-only "topic" episode is solo ONLY if its text reads like a
    // monologue. The test is how often the speech addresses ONE person in
    // the second person singular ("víš", "myslíš", "ty"): a monologue to
    // listeners uses the plural. Measured 2026-12-03 per 1,000 words: the
    // news digest (solo by format) 74 of 80 below 3 and none above 6; known
    // two-person episodes 33 of 36 at 6 or more. Formal address ("vy") is
    // plural too, so a LOW rate does not prove a monologue -- hence the
    // narrow solo band, and the formal-dialogue cues on top of it.
    const rate = dialogueRate(turns[0].text);
    if (rate >= DIALOGUE_RATE) return all('', 'unnamed_voice', 0);
    if (rate >= SOLO_RATE_MAX || secondVoiceEvidence(turns[0].text)) return all('', 'possible_dialogue', 0);
    return all(names[0], 'solo_inferred', 0.7);
  }
  if (turns.length <= 1) {
    // Two or more people and no turn markers: nothing can be attributed from
    // captions. This is the case Deepgram's diarization exists for.
    return all('', 'no_turn_markers', 0);
  }

  // One named person and several voices: the others are an UNNAMED voice,
  // modelled so that their turns are not given to the named one -- and
  // left unattributed.
  const UNNAMED = '\u0000unnamed';
  const modelNames = names.length === 1 ? [names[0], UNNAMED] : names;

  // A hidden-Markov model over the caption turns. See `captionPosteriors`.
  const posteriors = captionPosteriors(turns, anchors, modelNames, options);
  turns.forEach((t, i) => {
    const ranked = modelNames.map((name, k) => [name, posteriors[i][k]]).sort((x, y) => y[1] - x[1]);
    const [person, p] = ranked[0];
    const methods = [...new Set(anchors.filter((a) => a.turn === i).map((a) => a.method))];
    if (person !== UNNAMED && p >= options.minPosterior && !isNonSpeech(t.text)) {
      result[i] = { index: i, person, method: methods.length ? methods.join('+') : 'turn_model', confidence: Number(p.toFixed(3)) };
    } else {
      result[i] = { index: i, person: '', method: person === UNNAMED ? 'unnamed_voice' : 'unattributed', confidence: Number(p.toFixed(3)) };
    }
  });
  return { turns: result, voices, candidates: names, route, parser_version: PARSER_VERSION };
}

/** Formats that ARE one voice: the news digest read by the host, and the intro. */
const SOLO_SERIES = new Set(['tyden_v_kryptu', 'intro']);

/** At or above this many second-person-singular forms per 1,000 words, it is a conversation. */
const DIALOGUE_RATE = 6;
/** Below this, and with no formal-dialogue cue, a host-only episode is taken as a monologue. */
const SOLO_RATE_MAX = 3;

const SECOND_PERSON_SINGULAR = /(?<![\p{L}])(?:ty|tě|tebe|tobě|tvůj|tvoje|tvoji|tvý|jsi|víš|myslíš|vidíš|máš|říkáš|chceš|můžeš|sleduješ|bys|seš|děláš|budeš|řekneš|ses|sis)(?![\p{L}])/giu;

/**
 * Second-person-singular forms per 1,000 words -- how much the speech is
 * addressed to ONE other person.
 *
 * @param {string} text
 * @returns {number}
 */
function dialogueRate(text) {
  const source = String(text || '');
  const words = source.split(/\s+/).filter(Boolean).length;
  if (!words) return 0;
  return ((source.match(SECOND_PERSON_SINGULAR) || []).length / words) * 1000;
}

/**
 * Does a transcript show a second voice by its own words? A guest thanks for
 * the invitation or for the interview, the host welcomes someone, or uses the
 * formal address ("pane Nováku", "paní Petrášová").
 *
 * @param {string} text
 * @returns {boolean}
 */
function secondVoiceEvidence(text) {
  const source = String(text || '');
  // The phrases in any case ("Díky za pozvání" opens a sentence); the formal
  // address only before a capitalised name, or "pane" alone would match the
  // noun in "pane a paní" talk about people.
  return /(?<![\p{L}])(?:díky za pozvání|děkuj[iu] za pozvání|děkuj[iu] moc za pozvání|díky za rozhovor|děkuj[iu] za rozhovor|vítám tě|vítej(?:te)? u nás|dneska tu mám|mým hostem|mým dnešním hostem|s námi je)(?![\p{L}])/iu.test(source)
    || /(?<![\p{L}])(?:pane|paní) [A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][\p{Ll}]+/u.test(source);
}

/** A turn that is only non-speech tags ("[smích]", "[odkašlání]") or a few characters. */
function isNonSpeech(text) {
  const stripped = String(text || '').replace(/\[[^\]]*\]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  return stripped.length < 3;
}

/**
 * The probability of each person speaking each caption turn.
 *
 * WHY A MODEL AND NOT A RULE
 *
 * The first rule was alternation: with two people, consecutive turns
 * alternate, so an anchor fixes every turn after it. It failed in exactly
 * the place it is needed. On PIVOT #369 a cough was given a turn of its
 * own (">> [odkašlání] >>"), which flipped the parity of every later turn;
 * the anchors at turn 3 and turn 31 then disagreed, and the 27 turns
 * between them -- the whole market analysis -- were dropped. 13% of the
 * episode was attributed.
 *
 * So the boundaries are PROBABLE rather than certain. Each ">>" is a change
 * of voice with probability 1 - eps; eps is small for a real turn and 0.5
 * (no information) around a non-speech tag or a fragment, where YouTube's
 * markers are least trustworthy. The evidence enters as likelihoods. The
 * forward-backward pass then gives each turn a posterior per person, and a
 * conflict between two anchors is resolved at the LEAST trustworthy
 * boundary between them instead of discarding everything in between.
 *
 * With three or more people a change of voice says nothing about WHICH
 * voice follows, so a panel's turns are attributed only near evidence --
 * which is the honest outcome.
 *
 * @param {Array<object>} turns
 * @param {Array<object>} anchors
 * @param {string[]} names
 * @returns {number[][]} posteriors[turn][person]
 */
function captionPosteriors(turns, anchors, names, opts = {}) {
  const n = turns.length;
  const k = names.length;
  const idx = new Map(names.map((name, i) => [name, i]));
  if (!n || !k) return [];

  // The anchors, in log space: every piece of evidence is a likelihood ratio.
  const RATIO = { self_intro: 50, addresses: 8, addressed: 5, host_opening: 2 };
  const logA = Array.from({ length: n }, () => new Array(k).fill(0));
  for (const a of anchors) {
    const p = idx.get(a.person);
    if (p === undefined) continue;
    const lr = Math.log(RATIO[a.method] || 2);
    if (a.sign > 0) logA[a.turn][p] += lr;
    else for (let q = 0; q < k; q += 1) if (q !== p) logA[a.turn][q] += lr;
  }

  // The chance a ">>" is NOT a change of voice, per boundary (between i-1 and i).
  const eps = turns.map((t, i) => {
    if (i === 0) return 0;
    if (isNonSpeech(t.text) || isNonSpeech(turns[i - 1].text)) return 0.5;
    return 0.08;
  });
  const logTrans = (i, from, to) => {
    if (from === to) return Math.log(eps[i]);
    return Math.log((1 - eps[i]) / (k - 1));
  };

  // SPEAKING STYLE, learned per episode. On a market show the analyst
  // talks at length and the host asks short questions, but which voice is
  // which is not assumed: the style of each PERSON is fitted (EM) from the
  // turns the anchors already pin, and it only helps where the two styles
  // actually differ. A non-speech turn carries no style.
  const speech = turns.map((t) => !isNonSpeech(t.text));
  const feats = turns.map((t) => ({
    len: Math.log(String(t.text).length + 1),
    question: /\?\s*$/.test(t.text) ? 1 : 0,
    second: /(?<![\p{L}])(?:sleduješ|myslíš|vidíš|bys|jsi|tvůj|tvoje|tobě|máš|říkáš|domníváš|pamatuješ|víš|chceš|můžeš)(?![\p{L}])/iu.test(t.text) ? 1 : 0,
  }));
  const params = names.map(() => ({ mu: 6, sd: 1.2, q: 0.3, s: 0.3 }));
  const styleLog = (i, p) => {
    if (!speech[i] || opts.noStyle) return 0;
    const f = feats[i];
    const pr = params[p];
    const z = (f.len - pr.mu) / pr.sd;
    return -0.5 * z * z - Math.log(pr.sd)
      + Math.log(f.question ? pr.q : 1 - pr.q)
      + Math.log(f.second ? pr.s : 1 - pr.s);
  };

  const logsum = (xs) => {
    const m = Math.max(...xs);
    return m === -Infinity ? m : m + Math.log(xs.reduce((s, x) => s + Math.exp(x - m), 0));
  };

  const posteriorsOnce = () => {
    const logE = logA.map((row, i) => row.map((a, p) => a + styleLog(i, p)));
    const fwd = Array.from({ length: n }, () => new Array(k).fill(-Infinity));
    for (let p = 0; p < k; p += 1) fwd[0][p] = Math.log(1 / k) + logE[0][p];
    for (let i = 1; i < n; i += 1) {
      for (let p = 0; p < k; p += 1) {
        fwd[i][p] = logE[i][p] + logsum(names.map((_, q) => fwd[i - 1][q] + logTrans(i, q, p)));
      }
    }
    const bwd = Array.from({ length: n }, () => new Array(k).fill(0));
    for (let i = n - 2; i >= 0; i -= 1) {
      for (let p = 0; p < k; p += 1) {
        bwd[i][p] = logsum(names.map((_, q) => logTrans(i + 1, p, q) + logE[i + 1][q] + bwd[i + 1][q]));
      }
    }
    return fwd.map((row, i) => {
      const joint = row.map((f, p) => f + bwd[i][p]);
      const z = logsum(joint);
      return joint.map((x) => Math.exp(x - z));
    });
  };

  // EM: the posteriors fit the styles, the styles sharpen the posteriors.
  // The priors (pseudo-counts) keep a person with few turns from being fitted
  // to noise.
  let post = posteriorsOnce();
  const iterations = opts.noStyle ? 0 : 8;
  for (let it = 0; it < iterations; it += 1) {
    for (let p = 0; p < k; p += 1) {
      let w = 2; let sx = 2 * 6; let sxx = 2 * (6 * 6 + 1.44); let sq = 2 * 0.3; let ss = 2 * 0.3;
      for (let i = 0; i < n; i += 1) {
        if (!speech[i]) continue;
        const r = post[i][p];
        w += r; sx += r * feats[i].len; sxx += r * feats[i].len * feats[i].len;
        sq += r * feats[i].question; ss += r * feats[i].second;
      }
      const mu = sx / w;
      params[p] = {
        mu,
        sd: Math.max(0.35, Math.sqrt(Math.max(1e-6, sxx / w - mu * mu))),
        q: Math.min(0.95, Math.max(0.05, sq / w)),
        s: Math.min(0.95, Math.max(0.05, ss / w)),
      };
    }
    post = posteriorsOnce();
  }
  return post;
}

/**
 * How well the caption model attributes turns, MEASURED on the episode's own
 * evidence: each anchored turn is hidden in turn, the model is run without
 * that turn's own evidence, and its answer is compared with the evidence.
 *
 * It is a lower bound on what the evidence is worth and an honest check on
 * the model: an anchor is the most informative turn of its neighbourhood,
 * so hiding it is harder than attributing an ordinary turn.
 *
 * @param {Array<object>} turns
 * @param {'captions'|'diarized'} route
 * @param {object} episode
 * @param {object} [options]
 * @returns {{checked: number, attributed: number, correct: number}}
 */
function leaveOneOutCheck(turns, route, episode, options = {}) {
  const minPosterior = options.minPosterior || 0.8;
  const candidates = candidatesFor(episode);
  learnGuestFirstNames(candidates, turns.slice(0, 4));
  const names = candidates.map((c) => c.name);
  if (names.length < 2 || route !== 'captions') return { checked: 0, attributed: 0, correct: 0 };

  const anchors = [];
  turns.forEach((turn, i) => {
    for (const ev of evidenceIn(turn, candidates)) {
      const target = ev.target === 'this' ? i : i + 1;
      if (target < turns.length) anchors.push({ ...ev, turn: target, source: i });
    }
  });
  // The truth for a turn: its own evidence, when it points one way.
  const truth = new Map();
  for (const a of anchors) {
    let person = a.sign > 0 ? a.person : (names.length === 2 ? names.find((x) => x !== a.person) : '');
    if (!person) continue;
    if (truth.has(a.turn) && truth.get(a.turn) !== person) truth.set(a.turn, null);
    else if (!truth.has(a.turn)) truth.set(a.turn, person);
  }
  let checked = 0; let attributed = 0; let correct = 0;
  for (const [turn, person] of truth) {
    if (!person) continue;
    // Hide every piece of evidence ABOUT this turn, and every piece read FROM it.
    const kept = anchors.filter((a) => a.turn !== turn && a.source !== turn);
    const post = captionPosteriors(turns, kept, names, options);
    const ranked = names.map((name, k) => [name, post[turn][k]]).sort((x, y) => y[1] - x[1]);
    checked += 1;
    if (ranked[0][1] >= minPosterior) {
      attributed += 1;
      if (ranked[0][0] === person) correct += 1;
    }
  }
  return { checked, attributed, correct };
}

module.exports = {
  PARSER_VERSION,
  attributeTurns,
  candidatesFor,
  captionPosteriors,
  evidenceIn,
  isNonSpeech,
  learnGuestFirstNames,
  leaveOneOutCheck,
  secondVoiceEvidence,
  dialogueRate,
  DIALOGUE_RATE,
  SOLO_RATE_MAX,
  SOLO_SERIES,
};
