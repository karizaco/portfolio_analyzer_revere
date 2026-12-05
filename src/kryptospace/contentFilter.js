'use strict';

// What a KryptoSpace episode IS: its series, who is on it, and who paid.
//
// NOTHING IS QUARANTINED. The user's rule (2026-12-03) is that every
// episode is processed and scored -- founder and partner interviews
// included. So this module CLASSIFIES and never drops: an interview with a
// company's founder is tagged `interview`, a sponsored series is tagged with
// its sponsor, and the report splits by those tags instead of hiding rows.
// A founder talking about his own company is talking his book, and a
// Bybit country manager is the sponsor's employee; that is a property of
// the claim to SHOW, not a reason to lose it.
//
// THE SERIES, measured over all 369 titles (2026-12-03):
//
//   tyden_v_kryptu  110  "TÝDEN V KRYPTU #16" / "TVK#06"   weekly news, 2023-02 .. 2025-10
//   hopium           39  "HOPIUM#39"                         live market panel (Kalvoda, Přecechtěl, Surka)
//   pivot            22  "PIVOT#18"                          market series with Bybit's David Zábranský; all 22 link Bybit
//   partner           1  "TREZOR: ..."                       a partner-branded episode
//   intro             1  episode #1
//   (the rest)          interviews ("..., říká X"), Adam Kracík's market
//                       episodes, and host-led topic episodes

const { HOST, ROSTER, nameForms, rosterPeopleIn } = require('./people');

/** Series recognised from the title, in order. */
const SERIES_RULES = [
  { series: 'tyden_v_kryptu', re: /^(?:KryptoSpace:\s*)?(?:T[ÝY]DEN V KRYPTU|TVK)\s*#?\s*(\d+)?/i },
  { series: 'hopium', re: /^HOPIUM\s*#?\s*(\d+)?/i },
  { series: 'pivot', re: /^PIVOT\s*#?\s*(\d+)?/i },
  { series: 'partner', re: /^TREZOR\s*:/i },
  { series: 'intro', re: /^Intro\s*:/i },
];

/**
 * Companies and products that appear where a guest's NAME is expected
 * ("říká šéf Trezoru"). A capitalised word there is not always a person.
 */
const NOT_A_PERSON = /^(trezor\w*|tatum|bybit|ackee|anycoin\w*|coinmate|invity|firefish|satoshilabs|braiins|altlift\w*|blockspace|ivbf|polkadotters|rightclick\w*|crypviz\w*|simpletax|jednadvac\w*|vexl\w*|coin|bureau|softvision|schuman|financial|štosuj.*|bitcoinov\w*|kanálu|accountable|binance|solan\w*|blockchain|foundation)$/i;

const UPPER = 'A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ';
const NAME_TOKEN = new RegExp(`^[${UPPER}][\\p{Ll}]+$`, 'u');

/**
 * The instrumental case back to the nominative ("s Adamem Kracíkem").
 *
 * @param {string} word
 * @returns {string}
 */
function fromInstrumental(word) {
  if (/ým$/.test(word)) return `${word.slice(0, -2)}ý`;
  if (/ím$/.test(word)) return `${word.slice(0, -2)}í`; // Jiřím -> Jiří
  if (/ym$/.test(word)) return word.slice(0, -1); // Gorrdym -> Gorrdy
  if (/ou$/.test(word)) return `${word.slice(0, -2)}a`;
  if (/em$/.test(word)) return word.slice(0, -2);
  return word;
}

/** Series whose titles name NEWS subjects ("Elon se spojil s Polymarketem"), never a guest. */
const NEWS_SERIES = new Set(['tyden_v_kryptu', 'hopium', 'pivot']);

/**
 * Words that open a title with a colon and are a TOPIC, not a person
 * ("Airdropy: nejbezpečnější cesta k penězům...").
 */
const LEADING_TOPIC_WORDS = /^(airdrop\w*|bitcoin\w*|ethere?u?m\w*|solan\w*|superchain|defi|nft\w*|web|trezor|intro|hopium|pivot|kryptospace|stablecoin\w*|memecoin\w*|altcoin\w*|regulace|mica|etf\w*|ai)$/i;

/**
 * The guest names an episode's TITLE states.
 *
 * The shapes, all measured on the 369 titles (2026-12-03):
 *
 *   "..., říká Gattermayer z Ackee"          the guest is the subject of "says"
 *   "Jedlinský: Vrchol tohoto bull-runu..."  a name opening the title with a colon
 *   "... s Tomášem Fantou z Rockaway X"      "with <name>", anywhere in the title
 *   "... s Johnnym z Kryptoplebs"            "with <first name> from <company>"
 *
 * A role word ("šéf", "právník") or a company is not a name, and in the news
 * series a "s <Name>" is a news subject ("s Vitalikem", "s Tronem"), never a
 * guest -- so only the "říká" shape is read there.
 *
 * @param {string} title
 * @param {string} [series]
 * @returns {string[]}
 */
function guestNamesFromTitle(title, series = '') {
  const out = [];
  const text = String(title || '');

  const says = /(?:říká|tvrdí|vysvětluje|říkají)\s+(.+)$/i.exec(text);
  if (says) {
    const head = says[1].split(/\s+(?:z|ze)\s+/)[0];
    const tokens = head.split(/\s+/).filter((t) => NAME_TOKEN.test(t) && !NOT_A_PERSON.test(t));
    if (tokens.length) out.push(tokens.slice(-2).join(' '));
  }
  if (NEWS_SERIES.has(series)) return out;

  // A name opening the title with a colon.
  const lead = new RegExp(`^([${UPPER}][\\p{Ll}]+)(?:\\s+([${UPPER}][\\p{Ll}]+))?:\\s`, 'u').exec(text);
  if (lead) {
    const words = [lead[1], lead[2]].filter(Boolean);
    const isTopic = words.length === 1 && (LEADING_TOPIC_WORDS.test(words[0]) || /[yie]$/.test(words[0]) && !/[ýí]$/.test(words[0]));
    if (!isTopic && !words.some((w) => NOT_A_PERSON.test(w) || LEADING_TOPIC_WORDS.test(w))) out.push(words.join(' '));
  }

  // "s <Name> <Surname>" (or "s A.Kracíkem") anywhere, ending the title or followed by
  // a colon, a comma, or "z / ze / a / o / na <...>".
  const after = '(?=\\s*(?:$|[:,.?!]|\\s+(?:z|ze|a|o|na|v)\\s))';
  const full = new RegExp(`(?:^|\\s)s\\s+((?:[${UPPER}]\\.\\s*|[${UPPER}][\\p{Ll}]+\\s+)[${UPPER}][\\p{Ll}]+)${after}`, 'gu');
  for (const match of text.matchAll(full)) {
    const parts = match[1].replace(/\.(?=\S)/g, '. ').split(/\s+/).map(fromInstrumental);
    if (!parts.some((p) => NOT_A_PERSON.test(p))) out.push(parts.join(' '));
  }
  // "s <First name> z|ze <company>": a guest known only by the first name.
  const firstOnly = new RegExp(`(?:^|\\s)s\\s+([${UPPER}][\\p{Ll}]+)\\s+(?:z|ze)\\s`, 'gu');
  for (const match of text.matchAll(firstOnly)) {
    const name = fromInstrumental(match[1]);
    if (!NOT_A_PERSON.test(name) && !out.some((n) => n.split(/\s+/)[0] === name)) out.push(name);
  }
  // "s Name Surname" at the very end, the original shape (kept for "s A.Kracíkem").
  const tail = new RegExp(`\\bs\\s+((?:[${UPPER}]\\.\\s*|[${UPPER}][\\p{Ll}]+\\s+)?[${UPPER}][\\p{Ll}]+)\\s*$`, 'u').exec(text);
  if (tail) {
    const parts = tail[1].replace(/\.(?=\S)/g, '. ').split(/\s+/).map(fromInstrumental);
    const name = parts.join(' ');
    if (!parts.some((p) => NOT_A_PERSON.test(p)) && !out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * The guest names the SHOW NOTES state ("mluví Miroslav Procházka, šéf ...").
 *
 * @param {string} notes
 * @returns {string[]}
 */
function guestNamesFromNotes(notes) {
  const out = [];
  const re = new RegExp(`(?:mluví|hostem je|hostem byl|pozvání přijal[a]?|rozhovor s|rozhovoru s|s hostem)\\s+((?:[${UPPER}][\\p{Ll}]+\\s+){0,1}[${UPPER}][\\p{Ll}]+)`, 'gu');
  for (const match of String(notes || '').matchAll(re)) {
    const parts = match[1].split(/\s+/).map(fromInstrumental);
    if (!parts.some((p) => NOT_A_PERSON.test(p))) out.push(parts.join(' '));
  }
  return out;
}

/**
 * URL-decode, without throwing on a malformed escape.
 *
 * @param {string} url
 * @returns {string}
 */
function safeDecode(url) {
  try {
    return decodeURIComponent(String(url || ''));
  } catch {
    return String(url || '');
  }
}

/**
 * Classify one episode.
 *
 * @param {{title: string, notes_text?: string, notes_links?: string[], episode_number?: number|null}} episode
 * @returns {{
 *   series: string, series_number: number|null, kind: string,
 *   participants: string[], host_expected: boolean,
 *   guests: Array<{name: string, source: string, in_roster: boolean}>,
 *   affiliations: string[], sponsor_links: string[]
 * }}
 */
function classifyEpisode(episode) {
  const title = String(episode.title || '').trim();
  const notes = String(episode.notes_text || '');
  const links = Array.isArray(episode.notes_links) ? episode.notes_links : [];

  let series = '';
  let seriesNumber = null;
  for (const rule of SERIES_RULES) {
    const match = rule.re.exec(title);
    if (match) {
      series = rule.series;
      seriesNumber = match[1] ? Number(match[1]) : null;
      break;
    }
  }
  if (!series && Number(episode.episode_number) === 1) series = 'intro';

  // The roster people the title and notes name.
  const roster = rosterPeopleIn(`${title}\n${notes}`).map((p) => p.name);

  // The guests the title and notes name, minus anyone already in the roster.
  const guests = [];
  const seen = new Set(roster.map((n) => n.toLowerCase()));
  const addGuest = (name, source) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const surname = clean.split(/[\s.]+/).filter(Boolean).pop().toLowerCase();
    const known = ROSTER.find((p) => p.forms.some((f) => f.toLowerCase() === clean.toLowerCase()
      || f.toLowerCase() === surname));
    if (known) {
      if (!seen.has(known.name.toLowerCase())) { roster.push(known.name); seen.add(known.name.toLowerCase()); }
      return;
    }
    if ([...seen].some((s) => s.endsWith(surname))) return;
    seen.add(clean.toLowerCase());
    guests.push({ name: clean, source, in_roster: false, forms: nameForms(clean).forms });
  };
  guestNamesFromTitle(title, series).forEach((n) => addGuest(n, 'title'));
  guestNamesFromNotes(notes).forEach((n) => addGuest(n, 'notes'));

  // The host is on every episode except the HOPIUM panel, whose notes name
  // its own three hosts. Whether he is there anyway is for the transcript
  // to say; `host_expected` is a prior, not a fact.
  const hostExpected = series !== 'hopium';
  const participants = [...new Set([...(hostExpected ? [HOST.name] : []), ...roster])];

  // Who paid. A referral or partner link in the notes, or the sponsor's
  // own employee on the panel.
  const sponsorLinks = links.filter((url) => /partner\.|[?&]ref=|\/b\/(kryptospace|biggerisgood)|affiliate/i.test(url));
  const affiliations = new Set();
  // A Bybit link can arrive wrapped in a YouTube redirect (those notes were
  // pasted from the video's description), so the WHOLE url is searched.
  const mentionsBybit = (url) => /bybit/i.test(safeDecode(url));
  if (links.some(mentionsBybit) || roster.includes('David Zábranský') || /bybit/i.test(notes)) {
    affiliations.add('bybit');
  }
  if (series === 'partner') affiliations.add('trezor_partner');
  for (const url of sponsorLinks) {
    if (mentionsBybit(url)) continue;
    const host = (/^https?:\/\/([^/?#]+)/i.exec(url) || [])[1] || '';
    if (host && !/bybit/i.test(host)) affiliations.add(`referral:${host.replace(/^www\./, '').toLowerCase()}`);
  }

  let kind = 'topic';
  if (series === 'intro') kind = 'intro';
  else if (series === 'tyden_v_kryptu') kind = 'news';
  else if (series === 'hopium' || series === 'pivot') kind = 'market';
  else if (series === 'partner') kind = 'partner';
  else if (roster.includes('Adam Kracík')) kind = 'market';
  else if (guests.length || roster.length) kind = 'interview';

  return {
    series: series || 'episode',
    series_number: seriesNumber,
    kind,
    participants,
    host_expected: hostExpected,
    guests,
    affiliations: [...affiliations],
    sponsor_links: sponsorLinks,
  };
}

module.exports = {
  NOT_A_PERSON,
  SERIES_RULES,
  classifyEpisode,
  guestNamesFromNotes,
  guestNamesFromTitle,
};
