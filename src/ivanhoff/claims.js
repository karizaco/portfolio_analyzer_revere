'use strict';

// The workbook is a record of the author's own trades. Its entries can be
// treated as reported actions when they have a resolved entry date; the
// result is retained in the source table but never determines the call.
const CLAIM_KIND_MAP = {
  reported_trade: 'reported',
};

module.exports = { CLAIM_KIND_MAP };
