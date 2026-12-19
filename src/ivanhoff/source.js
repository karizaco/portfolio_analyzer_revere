'use strict';

/**
 * Ivanhoff Trades is one public, published Google workbook. The year tabs
 * are parts of one voice, not independent sources.
 */

const SOURCE_ID = 'web:ivanhoff';
const SOURCE_FAMILY = 'ivanhoff';
const LABEL = 'Ivanhoff Trades';
const PERSON = 'ivanhoff';
const PUBLISHED_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vS3tqDdPa7BCotZLrEKaPuNBKHVLGfFLsICRUIr4EPIKBi2qc9pMvjbZeqd4WW2hdcA0JtaJlu4k0Oy/pubhtml';
const PUBLISHED_BASE_URL = PUBLISHED_URL.replace(/\/pubhtml\/?$/, '');
const PARSER_VERSION = 'ivanhoff-trade-log-1';

module.exports = {
  LABEL,
  PARSER_VERSION,
  PERSON,
  PUBLISHED_BASE_URL,
  PUBLISHED_URL,
  SOURCE_FAMILY,
  SOURCE_ID,
};
