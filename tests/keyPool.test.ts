import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { KeyPool, getPacificDateKey } from '../src/ai/keyPool.js';
import { loadConfig } from '../src/config/env.js';

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poolchan-keypool-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test('loadConfig applies fast multi-model Gemini defaults, soft cooldown, and optional Groq fallback', () => {
  const defaults = loadConfig({});
  assert.equal(defaults.defaultModel, 'gemini-3.5-flash-lite');
  assert.deepEqual(defaults.fallbackModels, [
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemma-4-31b-it',
    'gemma-4-26b-a4b-it',
  ]);
  assert.equal(defaults.stateFile, 'data/gemini_state.json');
  assert.equal(defaults.thinkingLevel, 'low');
  assert.equal(defaults.includeThought, false);
  assert.equal(defaults.defaultModel503Retries, 3);
  assert.equal(defaults.unstickOn503, true);
  assert.equal(defaults.maxFunctionTurns, 5);
  assert.equal(defaults.userCooldownMs, 4000);
  assert.equal(defaults.historyLimit, 15);
  assert.deepEqual(defaults.groqApiKeys, []);
  assert.deepEqual(defaults.groqFallbackModels, [
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
  ]);

  const custom = loadConfig({
    GEMINI_API_KEY: '["AIzaKey1", "AIzaKey2"]',
    GROQ_API_KEYS: 'gsk_1,gsk_2',
    GROQ_FALLBACK_MODEL: 'openai/gpt-oss-120b',
    USER_COOLDOWN_MS: '3500',
    MAX_FUNCTION_TURNS: '4',
  });
  assert.deepEqual(custom.geminiApiKeys, ['AIzaKey1', 'AIzaKey2']);
  assert.deepEqual(custom.groqApiKeys, ['gsk_1', 'gsk_2']);
  assert.deepEqual(custom.groqFallbackModels, ['openai/gpt-oss-120b']);
  assert.equal(custom.userCooldownMs, 3500);
  assert.equal(custom.maxFunctionTurns, 4);
});

test('KeyPool round-robins across alive keys to balance RPM and skips RPD-exhausted keys persisted in STATE_FILE', async () => {
  await withTempDir((dir) => {
    const stateFile = path.join(dir, 'gemini_state.json');
    const fixedNow = new Date('2026-12-03T18:00:00Z'); // Same Pacific day

    const pool1 = new KeyPool(['k0', 'k1', 'k2', 'k3'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite', 'gemma-4-31b-it'],
      stateFile,
      now: () => fixedNow,
    });

    // Successive requests rotate primary key across k0 -> k1 -> k2 -> k3
    assert.equal(pool1.getOrderedCandidates('gemini-3.5-flash-lite')[0]?.key, 'k0');
    assert.equal(pool1.getOrderedCandidates('gemini-3.5-flash-lite')[0]?.key, 'k1');
    assert.equal(pool1.getOrderedCandidates('gemini-3.5-flash-lite')[0]?.key, 'k2');
    assert.equal(pool1.getOrderedCandidates('gemini-3.5-flash-lite')[0]?.key, 'k3');

    // Mark k1 and k3 exhausted RPD on defaultModel -> persisted to disk
    pool1.markDailyExhausted('k1', 'gemini-3.5-flash-lite', 1);
    pool1.markDailyExhausted('k3', 'gemini-3.5-flash-lite', 3);
    pool1.recordSuccess(0, 'gemini-3.5-flash-lite');

    // New pool restored from STATE_FILE skips k1 and k3 on defaultModel, but still uses all 4 on fallback model
    const pool2 = new KeyPool(['k0', 'k1', 'k2', 'k3'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite', 'gemma-4-31b-it'],
      stateFile,
      now: () => fixedNow,
    });

    assert.deepEqual(pool2.getRpdExhaustedIndices('gemini-3.5-flash-lite'), [1, 3]);
    assert.deepEqual(
      pool2.getOrderedCandidates('gemini-3.5-flash-lite').map((c) => c.key),
      ['k2', 'k0'],
    );
    assert.deepEqual(
      pool2.getOrderedCandidates('gemini-3.5-flash-lite').map((c) => c.key),
      ['k0', 'k2'],
    );
    assert.deepEqual(
      pool2.getOrderedCandidates('gemini-3.1-flash-lite').map((c) => c.key),
      ['k1', 'k2', 'k3', 'k0'],
    );
  });
});

test('KeyPool advances activeModel when all keys exhaust RPD and returns empty modelsToTry when every model is exhausted', async () => {
  await withTempDir((dir) => {
    const stateFile = path.join(dir, 'gemini_state.json');
    const fixedNow = new Date('2026-12-03T18:00:00Z');

    const pool = new KeyPool(['k0', 'k1'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite'],
      stateFile,
      now: () => fixedNow,
    });

    pool.markDailyExhausted('k0', 'gemini-3.5-flash-lite', 0);
    assert.equal(pool.getActiveModel(), 'gemini-3.5-flash-lite');

    pool.markDailyExhausted('k1', 'gemini-3.5-flash-lite', 1);
    assert.equal(pool.getActiveModel(), 'gemini-3.1-flash-lite');
    assert.deepEqual(pool.getModelsToTry(), ['gemini-3.1-flash-lite']);

    // Exhaust fallback model too -> getModelsToTry() becomes empty so Groq fallback triggers immediately
    pool.markDailyExhausted('k0', 'gemini-3.1-flash-lite', 0);
    pool.markDailyExhausted('k1', 'gemini-3.1-flash-lite', 1);
    assert.deepEqual(pool.getModelsToTry(), []);
  });
});

test('KeyPool checkMidnightReset clears rpdExhaustedByModel, resets rrIndex and activeModel at 00:00 Pacific', async () => {
  await withTempDir((dir) => {
    const stateFile = path.join(dir, 'gemini_state.json');
    let currentTime = new Date('2026-12-04T07:59:00Z'); // 23:59 PST

    const pool = new KeyPool(['k0', 'k1', 'k2'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite'],
      stateFile,
      now: () => currentTime,
    });

    assert.equal(getPacificDateKey(currentTime), '2026-12-03');
    pool.markDailyExhausted('k0', 'gemini-3.5-flash-lite', 0);
    pool.markDailyExhausted('k1', 'gemini-3.5-flash-lite', 1);
    pool.markDailyExhausted('k2', 'gemini-3.5-flash-lite', 2);
    pool.recordSuccess(2, 'gemini-3.1-flash-lite');

    currentTime = new Date('2026-12-04T08:01:00Z'); // 00:01 PST
    assert.equal(getPacificDateKey(currentTime), '2026-12-04');

    const didReset = pool.checkMidnightReset();
    assert.equal(didReset, true);

    const state = pool.getGlobalState();
    assert.equal(state.date, '2026-12-04');
    assert.equal(state.rrIndex, 0);
    assert.equal(state.activeModel, 'gemini-3.5-flash-lite');
    assert.deepEqual(state.rpdExhaustedByModel, {});
    assert.deepEqual(pool.getModelsToTry(), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    assert.equal(pool.isHealthy('k0', 'gemini-3.5-flash-lite'), true);
  });
});
