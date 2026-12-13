'use strict';

/**
 * One flag reader for the whole corpus.
 *
 * WHY IT IS HERE
 *
 * There were NINETY local `readFlag` functions, in four conventions:
 * one returned `null` when the flag was absent, one returned `''`, one
 * took a fallback, and one (the correct one) also skipped a value that is
 * ITSELF A FLAG.
 *
 * The last one matters: with the others, `--from --to` reads `--to` as
 * the VALUE of `--from`, and a tool silently parses another flag's name
 * as its argument.
 *
 * @param {string[]} argv
 * @param {string} name - the flag, e.g. '--limit'
 * @param {string} [fallback] - what to return when the flag is not given
 * @returns {string}
 */
function readFlag(argv, name, fallback = '') {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  const next = argv[index + 1];
  // A flag whose value is ANOTHER flag has no value.
  if (!next || next.startsWith('--')) return fallback;
  return next;
}

module.exports = {
  readFlag,
};
