'use strict';

/**
 * The Lance Breitstein tables. They are declared in
 * `data/db/schema_derived.sql`; this module only makes sure a connection
 * has the derived file attached (which runs that schema) before a writer
 * touches them.
 */

const { attachDerived } = require('../db/derivedStore');

const LANCEB_TABLES = Object.freeze([
  'lanceb_documents',
  'lanceb_videos',
  'lanceb_report_cards',
  'lanceb_card_sections',
  'lanceb_card_segments',
  'lanceb_card_trades',
  'lanceb_doc_items',
  'lanceb_card_mentions',
]);

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} [options] - passed to `attachDerived` (`derivedPath`
 *   points a test at an isolated file)
 */
function ensureLancebSchema(db, options = {}) {
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db, options);
}

module.exports = { LANCEB_TABLES, ensureLancebSchema };
