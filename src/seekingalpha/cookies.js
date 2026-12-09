'use strict';

/**
 * Load Seeking Alpha Cookie-Editor JSON into request Cookie header values.
 *
 * The file at data/seekingalpha/saCookies.txt is gitignored. It is JSON
 * (Cookie-Editor export), not Netscape — we accept both.
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PATH = path.resolve(__dirname, '../../data/seekingalpha/saCookies.txt');

/**
 * @param {string} [filePath]
 * @returns {{ cookies: object[], header: string, path: string, hasPaid: boolean }}
 */
function loadSaCookies(filePath) {
  const resolved = path.resolve(filePath || process.env.SA_COOKIES || DEFAULT_PATH);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `Seeking Alpha cookies not found at ${resolved}. Export Cookie-Editor JSON while logged into a Premium account.`,
    );
  }
  const raw = fs.readFileSync(resolved, 'utf8').trim();
  let cookies;
  if (raw.startsWith('[') || raw.startsWith('{')) {
    const parsed = JSON.parse(raw);
    cookies = Array.isArray(parsed) ? parsed : (parsed.cookies || []);
  } else {
    // Netscape: name/value from tab lines
    cookies = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const parts = line.split('\t');
      if (parts.length < 7) continue;
      cookies.push({
        domain: parts[0],
        path: parts[2],
        secure: parts[3] === 'TRUE',
        name: parts[5],
        value: parts[6],
      });
    }
  }
  if (!cookies.length) throw new Error(`No cookies parsed from ${resolved}`);
  const header = cookies
    .filter((c) => c && c.name)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const hasPaid = cookies.some(
    (c) => c.name === 'has_paid_subscription' && String(c.value || '') === 'true',
  );
  return { cookies, header, path: resolved, hasPaid };
}

module.exports = { loadSaCookies, DEFAULT_PATH };
