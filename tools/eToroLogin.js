'use strict';

// Sign in to eToro, once, in your own browser.
//
// eToro's portfolio, its performance and its investor directory are all
// behind a login, so reading a copy trader's HOLDINGS needs a session.
// This opens a browser window, waits for YOU to sign in, and stores the
// session OUTSIDE the repository.
//
// The session is a credential: it is written to
// `%LOCALAPPDATA%\etoro-copytrading-session.json`, never into the
// repository, and it is never printed. Delete the file to end the session.
//
// Usage:
//   node tools/eToroLogin.js

const { writeSession } = require('../src/copytrading/etoro');

async function main() {
  // eslint-disable-next-line global-require
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ locale: 'en-US' });
    const page = await context.newPage();
    await page.goto('https://www.etoro.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });

    console.log('A browser window is open. Sign in to eToro there.');
    console.log('The tool waits for the sign-in to finish and then saves the session.');
    console.log('The session is a credential: it is written outside the repository and never printed.');

    await page.waitForFunction(
      () => !/signin|sign-in|login/i.test(location.pathname) && /\/people\//.test(location.pathname),
      { timeout: 300000 },
    ).catch(() => console.log('no sign-in was detected; the current session is stored as it stands'));

    const state = await context.storageState();
    const file = writeSession(state);
    console.log(`session stored at ${file}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
