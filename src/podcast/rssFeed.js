'use strict';

// Read a podcast RSS feed into plain episode records.
//
// WHY A SMALL READER AND NOT AN XML LIBRARY
//
// The project carries no XML dependency, and a podcast feed is a narrow,
// machine-generated format: a <channel> with <item> children, each item a
// flat list of elements (no item nests another item). What has to be right
// is small and testable:
//
//   * CDATA sections are unwrapped (show notes live in them);
//   * XML entities are decoded (&amp; &lt; &#269; ...);
//   * `<title>` is not `<itunes:title>` -- the tag name has to match
//     exactly, prefix included;
//   * an <enclosure> is a self-closing element whose data is ATTRIBUTES;
//   * the date is RFC 822 with an offset, and the offset matters (see
//     `parsePubDate`).
//
// It is pinned against a trimmed copy of a real feed in
// test/fixtures/kryptospace/feed_sample.xml.
//
// WHAT IS SHOW-SPECIFIC AND THEREFORE NOT HERE
//
// Episode ids, series, people, sponsors: those belong to the show's own
// module (src/kryptospace/). This file knows RSS and nothing else.

const XML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

/**
 * Decode XML character and entity references.
 *
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const named = XML_ENTITIES[ref.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

/**
 * An element's text: CDATA unwrapped, entities decoded, trimmed.
 *
 * CDATA content is NOT entity-decoded by XML, so the two are handled
 * separately: the CDATA body is taken verbatim, and only the text outside
 * CDATA is decoded.
 *
 * @param {string} inner
 * @returns {string}
 */
function elementText(inner) {
  const raw = String(inner || '');
  let out = '';
  let rest = raw;
  for (;;) {
    const open = rest.indexOf('<![CDATA[');
    if (open === -1) {
      out += decodeEntities(rest);
      break;
    }
    out += decodeEntities(rest.slice(0, open));
    const close = rest.indexOf(']]>', open + 9);
    if (close === -1) {
      out += rest.slice(open + 9);
      break;
    }
    out += rest.slice(open + 9, close);
    rest = rest.slice(close + 3);
  }
  return out.trim();
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The text of the FIRST element with exactly this tag name.
 *
 * @param {string} block
 * @param {string} tag - e.g. "title", "itunes:duration"
 * @returns {string}
 */
function firstElement(block, tag) {
  const name = escapeRegExp(tag);
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const match = re.exec(block);
  return match ? elementText(match[1]) : '';
}

/**
 * The attributes of every element with exactly this tag name (self-closing
 * or not).
 *
 * @param {string} block
 * @param {string} tag
 * @returns {Array<Record<string,string>>}
 */
function elementAttributes(block, tag) {
  const name = escapeRegExp(tag);
  const re = new RegExp(`<${name}(\\s[^>]*?)?\\s*/?>`, 'gi');
  const out = [];
  let match;
  while ((match = re.exec(block)) !== null) {
    out.push(parseAttributes(match[1] || ''));
  }
  return out;
}

/**
 * Parse `key="value" key2='value2'` into an object.
 *
 * @param {string} text
 * @returns {Record<string,string>}
 */
function parseAttributes(text) {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    attrs[match[1]] = decodeEntities(match[3] !== undefined ? match[3] : match[4]);
  }
  return attrs;
}

/**
 * `itunes:duration` in seconds. It is written as seconds ("1813"), as
 * mm:ss or as hh:mm:ss -- all three occur in the wild.
 *
 * @param {string} raw
 * @returns {number|null}
 */
function parseDuration(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text));
  const parts = text.split(':').map((part) => Number(part));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  return Math.round(parts.reduce((total, part) => total * 60 + part, 0));
}

/**
 * Parse an RFC 822 date, keeping the date AS THE PUBLISHER WROTE IT.
 *
 * "Thu, 03 Dec 2026 05:45:00 +0100" is 04:45 UTC on 3 December. Both the
 * instant and the local calendar date are kept, because they answer
 * different questions: the instant orders the episodes, and the local date
 * is the day the publisher says it published -- which, for a show
 * published at 00:30 local time, is NOT the UTC date.
 *
 * @param {string} raw
 * @returns {{iso: string, localDate: string, offsetMinutes: number|null}}
 */
function parsePubDate(raw) {
  const text = String(raw || '').trim();
  const instant = new Date(text);
  if (!text || Number.isNaN(instant.getTime())) return { iso: '', localDate: '', offsetMinutes: null };

  let offsetMinutes = null;
  const numeric = /([+-])(\d{2}):?(\d{2})\s*$/.exec(text);
  if (numeric) {
    offsetMinutes = (numeric[1] === '-' ? -1 : 1) * (Number(numeric[2]) * 60 + Number(numeric[3]));
  } else if (/\b(GMT|UT|UTC|Z)\s*$/i.test(text)) {
    offsetMinutes = 0;
  }
  const local = new Date(instant.getTime() + (offsetMinutes || 0) * 60000);
  const localDate = local.toISOString().slice(0, 10).replace(/-/g, '');
  return { iso: instant.toISOString(), localDate, offsetMinutes };
}

/**
 * Strip HTML to readable text (for show notes).
 *
 * @param {string} html
 * @returns {string}
 */
function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/**
 * Every link (href / bare URL) in a piece of HTML.
 *
 * @param {string} html
 * @returns {string[]}
 */
function linksIn(html) {
  const out = new Set();
  const text = decodeEntities(String(html || ''));
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) out.add(match[0]);
  return [...out];
}

/**
 * Parse a feed.
 *
 * @param {string} xml
 * @returns {{channel: object, items: Array<object>}}
 */
function parseFeed(xml) {
  const text = String(xml || '');
  const channelOpen = text.search(/<channel(?:\s[^>]*)?>/i);
  if (channelOpen === -1) throw new Error('not an RSS feed: no <channel>');
  const firstItem = text.search(/<item(?:\s[^>]*)?>/i);
  const head = text.slice(channelOpen, firstItem === -1 ? undefined : firstItem);

  const channel = {
    title: firstElement(head, 'title'),
    link: firstElement(head, 'link'),
    language: firstElement(head, 'language'),
    author: firstElement(head, 'itunes:author'),
    new_feed_url: firstElement(head, 'itunes:new-feed-url'),
    last_pub_date: firstElement(head, 'pubDate'),
  };

  const items = [];
  const itemRe = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRe.exec(text)) !== null) {
    const block = match[1];
    const guidMatch = /<guid(\s[^>]*)?>([\s\S]*?)<\/guid>/i.exec(block);
    const guidAttrs = guidMatch ? parseAttributes(guidMatch[1] || '') : {};
    const enclosure = elementAttributes(block, 'enclosure')[0] || {};
    const pub = parsePubDate(firstElement(block, 'pubDate'));
    const notesHtml = firstElement(block, 'content:encoded') || firstElement(block, 'description');
    const episode = firstElement(block, 'itunes:episode');
    const season = firstElement(block, 'itunes:season');

    items.push({
      title: firstElement(block, 'title'),
      itunes_title: firstElement(block, 'itunes:title'),
      guid: guidMatch ? elementText(guidMatch[2]) : '',
      guid_is_permalink: guidAttrs.isPermaLink === undefined ? null : guidAttrs.isPermaLink === 'true',
      link: firstElement(block, 'link'),
      published_at: pub.iso,
      publish_date: pub.localDate,
      utc_offset_minutes: pub.offsetMinutes,
      duration_sec: parseDuration(firstElement(block, 'itunes:duration')),
      episode_number: /^\d+$/.test(episode) ? Number(episode) : null,
      season_number: /^\d+$/.test(season) ? Number(season) : null,
      episode_type: firstElement(block, 'itunes:episodeType'),
      enclosure_url: enclosure.url || '',
      enclosure_bytes: Number(enclosure.length) || 0,
      enclosure_type: enclosure.type || '',
      transcripts: elementAttributes(block, 'podcast:transcript'),
      chapters: elementAttributes(block, 'podcast:chapters'),
      notes_html: notesHtml,
      notes_text: htmlToText(notesHtml),
      notes_links: linksIn(notesHtml),
    });
  }

  return { channel, items };
}

module.exports = {
  decodeEntities,
  elementText,
  htmlToText,
  linksIn,
  parseDuration,
  parseFeed,
  parsePubDate,
};
