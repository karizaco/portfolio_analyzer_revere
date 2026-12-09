'use strict';

/**
 * Read Telegram's public channel preview into post records.
 *
 * WHAT THE PREVIEW IS
 *
 * `https://t.me/s/<handle>` serves a channel's recent messages as HTML.
 * It needs no login and no token, and it pages backwards with `?before=<id>`.
 * The markup it serves was MEASURED on 2026-12-08 against four channels:
 *
 *   <div class="tgme_widget_message_wrap js-widget_message_wrap">
 *     <div class="tgme_widget_message ... js-widget_message"
 *          data-post="Crypto_Trading_Club/7267" data-view="...">
 *       <div class="tgme_widget_message_author accent_color">
 *         <a class="tgme_widget_message_owner_name" href="...">
 *           <span dir="auto">NAME</span></a></div>
 *       <div class="tgme_widget_message_text js-message_text" dir="auto">...</div>
 *       <a class="tgme_widget_message_date" href="...">
 *         <time datetime="2026-11-25T11:26:13+00:00"></time></a>
 *       <span class="tgme_widget_message_views">54</span>
 *
 * The older channel (PetrPlechac...) serves the views and the date; the
 * newer one does not serve them on every post. So EVERY element here is
 * OPTIONAL: a missing one is an empty string, never a zero that would read
 * as a measurement.
 *
 * THE PAGINATION CURSOR IS IN THE MARKUP
 *
 * The preview carries its own back-cursor:
 *
 *   <a href="/s/Crypto_Trading_Club?before=7267"
 *      class="tme_messages_more js-messages_more" data-before="7267"></a>
 *
 * so the reader does not have to guess the cursor from the ids it saw, and
 * a channel that has no older page simply has no such link.
 */

const ENTITIES = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
  '&#039;': "'", '&apos;': "'", '&nbsp;': ' ', '&laquo;': '"', '&raquo;': '"',
};

/**
 * Decode the entities Telegram's preview emits.
 *
 * @param {string} value
 * @returns {string}
 */
function decodeEntities(value) {
  return String(value || '')
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|laquo|raquo);/g, (m) => ENTITIES[m] || m)
    .replace(/&#(\d+);/g, (m, digits) => String.fromCodePoint(Number(digits)))
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

/**
 * HTML to text: `<br>` is a line break, everything else is dropped.
 *
 * @param {string} html
 * @returns {string}
 */
function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s+|\s+$/g, '');
}

/**
 * The text of the element that carries a class, with its inner HTML.
 *
 * The text div can contain links and emphasis, and it can contain a nested
 * div, so the end is found by COUNTING divs rather than by looking for the
 * first `</div>`.
 *
 * @param {string} html - the message block
 * @param {string} className - the class to find
 * @returns {string} the inner HTML, or '' when the element is not there
 */
function innerHtmlByClass(html, className) {
  const marker = new RegExp(`class="[^"]*\\b${className}\\b[^"]*"[^>]*>`, 'i');
  const at = String(html || '').search(marker);
  if (at < 0) return '';
  const open = String(html).indexOf('>', at);
  if (open < 0) return '';

  const tail = String(html).slice(open + 1);
  let depth = 1;
  let index = 0;
  while (index < tail.length) {
    const nextOpen = tail.indexOf('<div', index);
    const nextClose = tail.indexOf('</div>', index);
    if (nextClose < 0) return '';
    if (nextOpen >= 0 && nextOpen < nextClose) {
      depth += 1;
      index = nextOpen + 4;
      continue;
    }
    depth -= 1;
    if (depth === 0) return tail.slice(0, nextClose);
    index = nextClose + 6;
  }
  return '';
}

/**
 * The text of the first `<span>` inside the element that carries a class.
 *
 * @param {string} html
 * @param {string} className
 * @returns {string}
 */
function spanTextByClass(html, className) {
  const inner = innerHtmlByClass(html, className);
  if (!inner) return '';
  const match = inner.match(/<span[^>]*>([\s\S]*?)<\/span>/i);
  return match ? htmlToText(match[1]) : htmlToText(inner);
}

/**
 * The channel's own metadata, as the preview serves it.
 *
 * @param {string} html
 * @returns {{title: string, description: string, username: string, subscribers: number|null}}
 */
function parseChannelMeta(html) {
  const text = String(html || '');
  const title = (text.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  const description = (text.match(/<meta property="og:description" content="([^"]*)"/i) || [])[1] || '';
  const username = (text.match(/<meta property="og:url" content="https:\/\/t\.me\/([^"]*)"/i) || [])[1] || '';
  const subscribersRaw = text.match(/([\d.,\s]+)\s*subscribers/i);
  const subscribers = subscribersRaw
    ? Number(String(subscribersRaw[1]).replace(/[^\d]/g, '')) || null
    : null;
  return {
    title: decodeEntities(title).replace(/\s*[-–—]\s*Telegram\s*$/i, '').trim(),
    description: decodeEntities(description).trim(),
    username,
    subscribers,
  };
}

/**
 * The back-cursor the preview offers, or '' when it has no older page.
 *
 * @param {string} html
 * @returns {string}
 */
function parseBeforeCursor(html) {
  const match = String(html || '').match(/class="[^"]*\bjs-messages_more\b[^"]*"[^>]*\bdata-before="(\d+)"/i);
  return match ? match[1] : '';
}

/**
 * Read the posts out of a preview page.
 *
 * @param {string} html
 * @param {object} [options]
 * @param {string} [options.handle] - the channel the page is for
 * @returns {{channel: object, posts: object[], before: string}}
 */
function parsePreview(html, options = {}) {
  const text = String(html || '');
  const handle = String(options.handle || '').replace(/^@/, '');

  // A message block starts at the tag that carries data-post. The tag's
  // attribute order is not guaranteed, so the two are matched together.
  const starts = [...text.matchAll(/<div class="[^"]*\bjs-widget_message\b[^"]*"[^>]*\bdata-post="([^"]+)"/gi)];
  const posts = [];

  for (let index = 0; index < starts.length; index += 1) {
    const at = starts[index].index;
    const to = index + 1 < starts.length ? starts[index + 1].index : text.length;
    const block = text.slice(at, to);
    const dataPost = starts[index][1];
    const [blockHandle, idRaw] = dataPost.split('/');
    const messageId = Number(idRaw);
    if (!Number.isInteger(messageId)) continue;

    const published = (block.match(/<time[^>]*datetime="([^"]+)"/i) || [])[1] || '';
    const viewsRaw = (block.match(/tgme_widget_message_views[^>]*>([^<]*)</i) || [])[1] || '';
    const views = viewsRaw ? Number(viewsRaw.replace(/[^\d]/g, '')) : null;
    const author = spanTextByClass(block, 'tgme_widget_message_owner_name')
      || spanTextByClass(block, 'tgme_widget_message_from_name');
    const body = htmlToText(innerHtmlByClass(block, 'tgme_widget_message_text'));
    const forwarded = /tgme_widget_message_forwarded_from/.test(block);

    posts.push({
      handle: blockHandle || handle,
      message_id: messageId,
      published_at: published,
      published_date: published ? published.slice(0, 10) : '',
      author_name: author,
      text: body,
      views: Number.isFinite(views) ? views : null,
      forwarded,
      post_url: `https://t.me/${blockHandle || handle}/${messageId}`,
      evidence_text: body,
    });
  }

  return {
    channel: parseChannelMeta(text),
    posts,
    before: parseBeforeCursor(text),
  };
}

module.exports = {
  decodeEntities,
  htmlToText,
  innerHtmlByClass,
  parseBeforeCursor,
  parseChannelMeta,
  parsePreview,
  spanTextByClass,
};
