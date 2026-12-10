'use strict';

/**
 * HTML body → plain text for Seeking Alpha articles.
 */

/**
 * @param {string} html
 * @returns {string}
 */
function htmlToText(html) {
  let text = String(html || '');
  text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/p>/gi, '\n\n');
  text = text.replace(/<\/h[1-6]>/gi, '\n\n');
  text = text.replace(/<\/li>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (entity, code) => {
    const lower = String(code).toLowerCase();
    if (lower === '#39') return "'";

    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(code.slice(2), 16);
      if (!Number.isInteger(cp) || cp <= 0 || cp > 0x10FFFF
        || (cp >= 0xD800 && cp <= 0xDFFF)) {
        return entity;
      }
      return String.fromCodePoint(cp);
    }

    if (lower.startsWith('#')) {
      const cp = Number.parseInt(code.slice(1), 10);
      if (!Number.isInteger(cp) || cp <= 0 || cp > 0x10FFFF
        || (cp >= 0xD800 && cp <= 0xDFFF)) {
        return entity;
      }
      return String.fromCodePoint(cp);
    }

    const named = {
      nbsp: ' ',
      amp: '&',
      lt: '<',
      gt: '>',
      quot: '"',
      apos: "'",
      rsquo: '’',
      lsquo: '‘',
      rdquo: '”',
      ldquo: '“',
      ndash: '–',
      mdash: '—',
      hellip: '…',
      copy: '©',
      reg: '®',
      trade: '™',
      euro: '€',
      pound: '£',
      bull: '•',
      middot: '·',
      laquo: '«',
      raquo: '»',
    };
    return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : entity;
  });
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.replace(/[ \t]{2,}/g, ' ').trim();
}

module.exports = { htmlToText };
