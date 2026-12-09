'use strict';

// Seeking Alpha source identity.
//
// Full-content only (Premium session). RSS is discovery-adjacent at best;
// article bodies come from /api/v3/articles/:id with saCookies.txt.

const SA_SOURCE_ID = 'web:seekingalpha';
const SA_FAMILY = 'seekingalpha';
const SA_COOKIES_DEFAULT = 'data/seekingalpha/saCookies.txt';
const PARSER_VERSION = 'seekingalpha-full-1';

module.exports = {
  SA_SOURCE_ID,
  SA_FAMILY,
  SA_COOKIES_DEFAULT,
  PARSER_VERSION,
};
