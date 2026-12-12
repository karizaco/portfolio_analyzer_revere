'use strict';

/**
 * Where the re-downloaded videos live.
 *
 * The media is ~237 GB, so it does NOT live inside the git working tree — a
 * `git sparse-checkout` or `git clean` must never be able to reach it. It
 * also does not live on C:, which is at 99% capacity: on 2026-11-26 it was
 * moved to D:, which has 1.4 TB free.
 *
 * Every tool that touches the media resolves its directories through this
 * module so that a future move is a one-line change here, not an edit in nine
 * files.
 *
 * TWO COMPUTERS, TWO LAYOUTS. The computer that did the 2026-11 restore keeps
 * the media under DEFAULT_MEDIA_ROOT, split into `downloads_1080p/` and
 * `downloads_720p/`. The other computer keeps a flat 1080p library configured
 * in its own (git-ignored) `data/video_pipeline/media_roots.json`, read by
 * `src/video/mediaRoots.js`. A hard-coded default that exists on one machine
 * only made every tool look in an empty directory on the other one, so the
 * default is used ONLY when it exists.
 *
 * Resolution order (`mediaDirs()`):
 *   1. an explicit `--media-root` / `--dl-dir` flag     -> root layout
 *   2. the MEDIA_ROOT environment variable              -> root layout
 *   3. DEFAULT_MEDIA_ROOT, when it exists on disk       -> root layout
 *   4. the machine's media_roots.json / PORTFOLIO_* env -> configured layout
 *   5. DEFAULT_MEDIA_ROOT anyway                        -> root layout
 *
 * Step 5 keeps new downloads OUT of the git tree on a machine that has
 * neither the default directory nor a configuration.
 */

const fs = require('node:fs');
const path = require('node:path');
const { getMediaRoots, uniqueResolvedDirs } = require('../src/video/mediaRoots');

/** The canonical media root. Outside the git tree, on a drive with room. */
const DEFAULT_MEDIA_ROOT = 'D:/projects/portfolio_analyzer_revere_media';

const REPO_ROOT = path.resolve(__dirname, '..');

const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** True when `p` is `dir` itself or a path inside it. */
function isInside(p, dir) {
  const a = norm(p);
  const b = norm(dir);
  return Boolean(a && b) && (a === b || a.startsWith(b + '/'));
}

/** True when `p` lies inside any of `dirs`. */
function isInDirs(p, dirs) {
  return (dirs || []).some((d) => isInside(p, d));
}

function chosenRoot(flagValue, env, exists) {
  if (flagValue) return { root: path.resolve(flagValue), source: 'flag' };
  if (env.MEDIA_ROOT) return { root: path.resolve(env.MEDIA_ROOT), source: 'env' };
  const fallback = path.resolve(DEFAULT_MEDIA_ROOT);
  if (exists(fallback)) return { root: fallback, source: 'default' };
  return null;
}

/**
 * Resolve the media directories for this machine.
 *
 * @param {string} [flagValue] the value of a --media-root / --dl-dir flag
 * @param {object} [options]   injection points for tests: env, exists, roots
 * @returns {{
 *   source: 'flag'|'env'|'default'|'config'|'default_absent',
 *   root: string|null,       // the media root, or null for a configured layout
 *   dir1080: string,         // where a new 1080p download lands
 *   dir720: string,          // where a new 720p download lands
 *   dirs1080: string[],      // every directory that may hold a 1080p copy
 *   dirs720: string[],       // every directory that may hold a 720p copy
 *   searchDirs: string[],    // every media directory, 1080p ones first
 *   outOfTreeDirs: string[], // the media directories outside the git tree
 * }}
 */
function mediaDirs(flagValue, options = {}) {
  const env = options.env || process.env;
  const exists = options.exists || fs.existsSync;
  const roots = options.roots || getMediaRoots();
  const configured = !roots.usingDefaults;

  // Directories the machine's own configuration names. They are always
  // SEARCHED (a union never loses a file), even when a root wins for writing.
  const cfg1080 = [roots.downloads_1080p, ...(roots.extra_dirs || [])];
  const cfg720 = [roots.downloads_hires];
  const cfgLegacy = [roots.downloads];

  let picked = chosenRoot(flagValue, env, exists);
  let source = picked ? picked.source : null;
  if (!picked && !configured) {
    picked = { root: path.resolve(DEFAULT_MEDIA_ROOT) };
    source = 'default_absent';
  }

  let dir1080;
  let dir720;
  if (picked) {
    dir1080 = path.join(picked.root, 'downloads_1080p');
    dir720 = path.join(picked.root, 'downloads_720p');
  } else {
    source = 'config';
    dir1080 = roots.downloads_1080p;
    dir720 = roots.downloads_hires;
  }

  const dirs1080 = uniqueResolvedDirs([dir1080, ...cfg1080]);
  const dirs720 = uniqueResolvedDirs([dir720, ...cfg720]);
  const searchDirs = uniqueResolvedDirs([...dirs1080, ...dirs720, ...cfgLegacy]);
  const outOfTreeDirs = picked
    ? [picked.root]
    : searchDirs.filter((d) => !isInside(d, REPO_ROOT));

  return {
    source,
    root: picked ? picked.root : null,
    dir1080,
    dir720,
    dirs1080,
    dirs720,
    searchDirs,
    outOfTreeDirs,
  };
}

/**
 * The media root, for callers that only need one directory to name.
 * Prefer mediaDirs(): on a configured machine there is no single root, and
 * this returns the directory new 1080p downloads land in instead.
 *
 * @param {string} [flagValue] the value of a --media-root / --dl-dir flag
 * @returns {string} an absolute directory
 */
function mediaRoot(flagValue) {
  const dirs = mediaDirs(flagValue);
  return dirs.root || dirs.dir1080;
}

module.exports = { DEFAULT_MEDIA_ROOT, isInDirs, isInside, mediaDirs, mediaRoot };
