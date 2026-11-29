import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGroqMessages, isVisionCapableGroqModel } from '../src/ai/groqProvider.js';
import { KeyPool } from '../src/ai/keyPool.js';

test('KeyPool isolates 429 cooldown per (key, model) and skips cooled candidates', () => {
  const pool = new KeyPool(['gsk_key_a']);

  pool.markUnhealthy('gsk_key_a', 60_000, 'meta-llama/llama-4-scout-17b-16e-instruct');

  assert.equal(pool.isHealthy('gsk_key_a', 'meta-llama/llama-4-scout-17b-16e-instruct'), false);
  assert.equal(pool.isHealthy('gsk_key_a', 'llama-3.3-70b-versatile'), true);

  assert.deepEqual(
    pool.getOrderedCandidates([], 'meta-llama/llama-4-scout-17b-16e-instruct', false),
    [],
  );
  assert.equal(pool.getOrderedCandidates([], 'llama-3.3-70b-versatile', false).length, 1);
});

test('KeyPool global cooldown blocks key across all models', () => {
  const pool = new KeyPool(['gsk_key_a', 'gsk_key_b']);

  pool.markUnhealthy('gsk_key_a', 60_000);

  assert.equal(pool.isHealthy('gsk_key_a', 'meta-llama/llama-4-scout-17b-16e-instruct'), false);
  assert.equal(pool.isHealthy('gsk_key_a', 'llama-3.3-70b-versatile'), false);

  const healthy = pool.getOrderedCandidates([], 'llama-3.3-70b-versatile', false);
  assert.deepEqual(
    healthy.map((c) => c.key),
    ['gsk_key_b'],
  );
});

test('buildGroqMessages formats vision images for Llama 4 and strips them for text-only models', () => {
  assert.equal(isVisionCapableGroqModel('meta-llama/llama-4-scout-17b-16e-instruct'), true);
  assert.equal(isVisionCapableGroqModel('llama-3.3-70b-versatile'), false);

  const imgPart = { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } };
  const visionMsgs = buildGroqMessages(
    'You are Pool-chan',
    [],
    [{ text: 'Ảnh gì đây?' }, imgPart],
    { allowVision: true },
  );
  assert.equal(visionMsgs.length, 2);
  assert.equal(visionMsgs[0]?.role, 'system');
  assert.ok(Array.isArray(visionMsgs[1]?.content));

  const textOnlyMsgs = buildGroqMessages(
    'You are Pool-chan',
    [],
    [{ text: 'Ảnh gì đây?' }, imgPart],
    { allowVision: false },
  );
  assert.equal(typeof textOnlyMsgs[1]?.content, 'string');
  assert.match(String(textOnlyMsgs[1]?.content), /không hỗ trợ xem ảnh/);
});
