'use strict';

// The Deepgram key pool: several accounts, taken in order, and an account
// that refuses (401/402/403) is skipped while the SAME request moves on.
// No network: the transcriber is a fake that answers per key.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { deepgramKeyPool, transcribeWithKeyPool } = require('../src/transcript/deepgramKeys');

test('the pool reads the keys in order, from every place a key may be, without duplicates', () => {
  const pool = deepgramKeyPool({
    DEEPGRAM_API_KEY: 'k1',
    DEEPGRAM_API_KEY_2: 'k2',
    DEEPGRAM_API_KEY_3: ' ',
    DEEPGRAM_API_KEYS: 'k3, k1 ,k4',
  });
  assert.deepEqual(pool.map((k) => k.name), ['DEEPGRAM_API_KEY', 'DEEPGRAM_API_KEY_2', 'DEEPGRAM_API_KEYS[0]', 'DEEPGRAM_API_KEYS[2]']);
  assert.deepEqual(pool.map((k) => k.key), ['k1', 'k2', 'k3', 'k4']);
  assert.deepEqual(deepgramKeyPool({}), []);
});

test('an account out of credit (402) is skipped and the same request succeeds on the next one', async () => {
  const pool = [{ name: 'A', key: 'a' }, { name: 'B', key: 'b' }];
  const calls = [];
  const lines = [];
  const state = { exhausted: new Set(), log: (l) => lines.push(l) };
  const attempt = async (key) => {
    calls.push(key);
    return key === 'a' ? { ok: false, status: 402, error: 'no credit' } : { ok: true, payload: {} };
  };
  const first = await transcribeWithKeyPool(attempt, pool, state);
  assert.equal(first.ok, true);
  assert.equal(first.keyName, 'B');
  // The empty account is remembered: the next request goes straight to B.
  const second = await transcribeWithKeyPool(attempt, pool, state);
  assert.equal(second.keyName, 'B');
  assert.deepEqual(calls, ['a', 'b', 'b']);
  assert.match(lines[0], /^A refused \(HTTP 402\)/);
  assert.ok(!lines.join(' ').includes('a,'), 'a key value is never logged');
});

test('a failure of the REQUEST (5xx) is not an exhausted account, and is not retried on the next key', async () => {
  const pool = [{ name: 'A', key: 'a' }, { name: 'B', key: 'b' }];
  const state = { exhausted: new Set() };
  const calls = [];
  const result = await transcribeWithKeyPool(async (key) => { calls.push(key); return { ok: false, status: 503, error: 'busy' }; }, pool, state);
  assert.equal(result.ok, false);
  assert.ok(!result.allExhausted);
  assert.deepEqual(calls, ['a']);
  assert.equal(state.exhausted.size, 0);
});

test('when every account refuses, the pool says so -- that is when a run stops', async () => {
  const pool = [{ name: 'A', key: 'a' }, { name: 'B', key: 'b' }];
  const result = await transcribeWithKeyPool(async () => ({ ok: false, status: 401, error: 'bad key' }), pool, { exhausted: new Set() });
  assert.equal(result.ok, false);
  assert.equal(result.allExhausted, true);
  assert.equal(result.status, 401);
  const empty = await transcribeWithKeyPool(async () => ({ ok: true }), [], { exhausted: new Set() });
  assert.equal(empty.allExhausted, true);
});
