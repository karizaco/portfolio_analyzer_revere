'use strict';

/**
 * Human-like browser crawl pacing.
 *
 * WHY
 *
 * The default browser route is already slower than a raw scrape, but it still
 * drains X's search allowance (~50 pages / 15 min) several times faster than a
 * person reading a timeline, and it defaults to headless. That combination is
 * what produces challenges / "prove you're human" stops.
 *
 * `--human` is an explicit opt-in profile: one tab, headed by default, longer
 * jittered pauses, smaller scrolls, longer cool-downs, and a fatter rate
 * reserve so the crawl yields the allowance back to the account before X has
 * to challenge it.
 *
 * Pure: no browser, no network. The crawler applies the numbers.
 */

/** Default (existing) numbers, kept here so the two profiles are comparable. */
const DEFAULT_PROFILE = Object.freeze({
  name: 'default',
  concurrency: 1,
  headless: true, // CLI still flips this with --headed
  pauseMs: [1500, 3500],
  cooldownMs: [20000, 45000],
  staggerMs: [10000, 25000],
  scrollDeltaPx: [1200, 1800],
  rateReserve: 10,
  maxRateWaitMs: 16 * 60 * 1000,
  waitOnChallengeMs: 5 * 60 * 1000,
  // Extra idle inserted every N scrolls (0 = never).
  readingEveryScrolls: 0,
  readingPauseMs: [0, 0],
  // Tiny mouse wiggle before a scroll (human micro-movement).
  mouseWiggle: false,
  mouseWigglePx: [0, 0],
  // Cap how aggressive a single window can be.
  noNewLimit: 6,
  maxScrolls: 400,
});

/**
 * Measured intent: look like one person with one search tab open, pausing
 * between scrolls the way a reader does, and never racing the 50/15m budget.
 */
const HUMAN_PROFILE = Object.freeze({
  name: 'human',
  concurrency: 1,
  // Headed is the safer default for this profile: a real window + real UA.
  // Callers can still force headless with --headless after --human if they must.
  headless: false,
  // 5–14 s between scrolls (was 1.5–3.5 s).
  pauseMs: [5000, 14000],
  // 2–5 min between windows (was 20–45 s).
  cooldownMs: [120000, 300000],
  staggerMs: [15000, 40000],
  // Smaller wheel steps so GraphQL pages arrive less in bursts.
  scrollDeltaPx: [600, 1100],
  // Keep ~half the 50-page allowance free for the human session.
  rateReserve: 25,
  // Willing to wait out a full 15m window rather than stop early.
  maxRateWaitMs: 18 * 60 * 1000,
  waitOnChallengeMs: 10 * 60 * 1000,
  // Every 4–7 scrolls, pause as if reading a post.
  readingEveryScrolls: 5,
  readingPauseMs: [8000, 25000],
  mouseWiggle: true,
  mouseWigglePx: [40, 180],
  // Slightly more patient before declaring a window exhausted.
  noNewLimit: 8,
  maxScrolls: 250,
});

/**
 * Resolve the crawl pacing options from CLI-ish flags.
 *
 * Explicit numeric overrides (pauseMs, cooldownMs, …) always win over the
 * profile defaults. `--human` only fills what the caller left unset.
 *
 * @param {object} [args]
 * @returns {object}
 */
function resolveBrowserPacing(args = {}) {
  const human = Boolean(args.human);
  const base = human ? HUMAN_PROFILE : DEFAULT_PROFILE;
  const out = {
    profile: base.name,
    human,
    concurrency: args.concurrency !== undefined ? Number(args.concurrency) : base.concurrency,
    // headed flag historically meant "show the window" (headless: !headed).
    // human defaults to headed; --headless forces headless; --headed forces headed.
    headless: args.headless !== undefined
      ? Boolean(args.headless)
      : (args.headed !== undefined ? !Boolean(args.headed) : base.headless),
    pauseMs: args.pauseMs || pair(args['pause-ms']) || base.pauseMs.slice(),
    cooldownMs: args.cooldownMs || pair(args['cooldown-ms']) || base.cooldownMs.slice(),
    staggerMs: args.staggerMs || pair(args['stagger-ms']) || base.staggerMs.slice(),
    scrollDeltaPx: args.scrollDeltaPx || pair(args['scroll-delta']) || base.scrollDeltaPx.slice(),
    rateReserve: num(args.rateReserve ?? args['rate-reserve'], base.rateReserve),
    maxRateWaitMs: num(args.maxRateWaitMs ?? args['max-rate-wait-ms'], base.maxRateWaitMs),
    waitOnChallengeMs: num(args.waitOnChallengeMs ?? args['wait-challenge-ms'], base.waitOnChallengeMs),
    readingEveryScrolls: num(args.readingEveryScrolls ?? args['reading-every'], base.readingEveryScrolls),
    readingPauseMs: args.readingPauseMs || pair(args['reading-pause-ms']) || base.readingPauseMs.slice(),
    mouseWiggle: args.mouseWiggle !== undefined ? Boolean(args.mouseWiggle) : base.mouseWiggle,
    mouseWigglePx: args.mouseWigglePx || pair(args['mouse-wiggle-px']) || base.mouseWigglePx.slice(),
    noNewLimit: num(args.noNewLimit ?? args['no-new-limit'], base.noNewLimit),
    maxScrolls: num(args.maxScrolls ?? args['max-scrolls'], base.maxScrolls),
  };

  // Human profile never fans out to two tabs — that is the opposite of natural.
  if (human) out.concurrency = 1;

  return out;
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parse "min,max" or "min-max" into [min, max] ms/px.
 * @param {*} raw
 * @returns {number[]|null}
 */
function pair(raw) {
  if (Array.isArray(raw) && raw.length >= 2) {
    const a = Number(raw[0]);
    const b = Number(raw[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a) return [a, b];
    return null;
  }
  if (raw === undefined || raw === null || raw === true || raw === false) return null;
  const text = String(raw).trim();
  const m = text.match(/^(\d+(?:\.\d+)?)\s*[,:-]\s*(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!(b >= a)) return null;
  return [a, b];
}

module.exports = {
  DEFAULT_PROFILE,
  HUMAN_PROFILE,
  resolveBrowserPacing,
  pair,
};
