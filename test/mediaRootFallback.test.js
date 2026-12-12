'use strict';

// tools/mediaRoot.js resolves where the videos live on THIS machine.
//
// The 2026-12-09 merge made nine tools join a hard-coded
// D:/projects/portfolio_analyzer_revere_media with downloads_1080p/ and
// downloads_720p/. That directory exists on the computer that did the
// restore and NOT on the other one, whose 1080p library is configured in its
// own media_roots.json -- so on that machine the OCR target list was empty
// and new downloads would have gone to a directory nothing else reads.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { DEFAULT_MEDIA_ROOT, isInDirs, isInside, mediaDirs } = require('../tools/mediaRoot.js');

const REPO = path.resolve(__dirname, '..');
const LIBRARY = path.resolve('D:/data/portfolio_analyzer_revere/videos');
const IN_TREE_HIRES = path.join(REPO, 'data', 'video_pipeline', 'downloads_hires');

const nothingExists = () => false;
const onlyDefaultExists = (p) => path.resolve(p) === path.resolve(DEFAULT_MEDIA_ROOT);

function rootsConfigured() {
  return {
    usingDefaults: false,
    downloads_1080p: LIBRARY,
    downloads_hires: IN_TREE_HIRES,
    downloads: path.join(REPO, 'data', 'video_pipeline', 'downloads'),
    extra_dirs: [LIBRARY],
  };
}

function rootsUnconfigured() {
  return {
    usingDefaults: true,
    downloads_1080p: path.join(REPO, 'data', 'video_pipeline', 'downloads_1080p'),
    downloads_hires: IN_TREE_HIRES,
    downloads: path.join(REPO, 'data', 'video_pipeline', 'downloads'),
    extra_dirs: [],
  };
}

test('a configured machine without the default directory uses its own configuration', () => {
  const m = mediaDirs(undefined, { env: {}, exists: nothingExists, roots: rootsConfigured() });
  assert.equal(m.source, 'config');
  assert.equal(m.root, null);
  assert.equal(m.dir1080, LIBRARY);
  assert.equal(m.dir720, IN_TREE_HIRES);
  assert.deepEqual(m.dirs1080, [LIBRARY]);
  assert.equal(m.searchDirs[0], LIBRARY, 'the 1080p library is searched first');
  assert.ok(m.searchDirs.includes(IN_TREE_HIRES));
  assert.deepEqual(m.outOfTreeDirs, [LIBRARY], 'the in-tree 720p dir is not "out of tree"');
});

test('the default directory wins when it exists, and the configured dirs are still searched', () => {
  const m = mediaDirs(undefined, { env: {}, exists: onlyDefaultExists, roots: rootsConfigured() });
  assert.equal(m.source, 'default');
  assert.equal(m.dir1080, path.join(path.resolve(DEFAULT_MEDIA_ROOT), 'downloads_1080p'));
  assert.equal(m.dir720, path.join(path.resolve(DEFAULT_MEDIA_ROOT), 'downloads_720p'));
  assert.ok(m.searchDirs.includes(LIBRARY), 'a union never loses a file');
  assert.deepEqual(m.outOfTreeDirs, [path.resolve(DEFAULT_MEDIA_ROOT)]);
});

test('an explicit flag beats MEDIA_ROOT, and MEDIA_ROOT beats the default', () => {
  const flag = path.resolve('E:/media_flag');
  const envRoot = path.resolve('E:/media_env');
  const opts = { env: { MEDIA_ROOT: envRoot }, exists: onlyDefaultExists, roots: rootsConfigured() };
  assert.equal(mediaDirs(flag, opts).root, flag);
  assert.equal(mediaDirs(flag, opts).source, 'flag');
  assert.equal(mediaDirs(undefined, opts).root, envRoot);
  assert.equal(mediaDirs(undefined, opts).source, 'env');
});

test('a machine with neither the default nor a configuration never downloads into the git tree', () => {
  const m = mediaDirs(undefined, { env: {}, exists: nothingExists, roots: rootsUnconfigured() });
  assert.equal(m.source, 'default_absent');
  assert.equal(m.root, path.resolve(DEFAULT_MEDIA_ROOT));
  assert.ok(!isInside(m.dir1080, REPO), m.dir1080);
  assert.ok(!isInside(m.dir720, REPO), m.dir720);
});

test('isInDirs matches whole path segments, case- and slash-insensitively', () => {
  assert.ok(isInDirs('d:\\data\\portfolio_analyzer_revere\\videos\\20220218_x.mp4', [LIBRARY]));
  assert.ok(!isInDirs('D:/data/portfolio_analyzer_revere/videos2/20220218_x.mp4', [LIBRARY]));
  assert.ok(!isInDirs('', [LIBRARY]));
  assert.ok(!isInDirs('data/video_pipeline/downloads_1080p/x.mp4', [LIBRARY]));
});
