import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Content, GenerateContentResponse } from '@google/genai';
import { FallbackAIProvider } from '../src/ai/compositeProvider.js';
import {
  GeminiProvider,
  type GeminiClientLike,
  isRpdLimit,
  isTpmLimit,
  stripLargestHistoryPart,
} from '../src/ai/geminiProvider.js';
import { GroqProvider } from '../src/ai/groqProvider.js';
import { KeyPool } from '../src/ai/keyPool.js';
import type { AIProvider } from '../src/ai/provider.js';
import { UserCooldownTracker } from '../src/pipeline/userCooldown.js';

function makeResponse(parts: Array<Record<string, unknown>>, text?: string): GenerateContentResponse {
  return {
    candidates: [
      {
        content: {
          role: 'model',
          parts,
        },
      },
    ],
    text,
  } as unknown as GenerateContentResponse;
}

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poolchan-gemini-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test('GeminiProvider defaults to thinkingLevel=LOW, includeThoughts=false and escalates via tool call', async () => {
  const calls: Array<{
    model: string;
    thinkingConfig?: Record<string, unknown>;
    contents: Content[];
  }> = [];

  const pool = new KeyPool(['key_a'], {
    defaultModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-3.1-flash-lite'],
  });

  let callCount = 0;
  const provider = new GeminiProvider(pool, {
    defaultModel: 'gemini-3.5-flash-lite',
    defaultThinkingLevel: 'low',
    includeThought: false,
    retryBaseDelayMs: 0,
    clientFactory: (): GeminiClientLike => ({
      models: {
        async generateContent(params) {
          callCount += 1;
          calls.push({
            model: params.model,
            thinkingConfig: params.config?.thinkingConfig as Record<string, unknown> | undefined,
            contents: params.contents,
          });
          if (callCount === 1) {
            return makeResponse([
              { thought: true, text: 'Internal thought should not leak' },
              {
                functionCall: {
                  name: 'escalate_thinking',
                  args: { level: 'high', reason: 'Hard math proof' },
                },
                thoughtSignature: 'sig_123',
              },
            ]);
          }
          return makeResponse([
            { thought: true, text: 'Hidden high-level reasoning' },
            { text: 'Đáp án cuối cùng là 42.' },
          ]);
        },
      },
    }),
  });

  const result = await provider.generate({
    systemPrompt: 'System',
    history: [],
    currentParts: [{ text: 'Chứng minh bài toán khó' }],
    onToolCall: async (name, args) => JSON.stringify({ ok: true, name, args }),
  });

  assert.equal(result.error, undefined);
  assert.equal(result.text, 'Đáp án cuối cùng là 42.');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0]?.thinkingConfig, { thinkingLevel: 'LOW', includeThoughts: false });
  assert.deepEqual(calls[1]?.thinkingConfig, { thinkingLevel: 'HIGH', includeThoughts: false });
});

test('GeminiProvider omits thinkingConfig for Gemma fallback models', async () => {
  const pool = new KeyPool(['key_a'], {
    defaultModel: 'gemma-4-31b-it',
    fallbackModels: [],
  });

  let receivedThinkingConfig: unknown = 'UNSET';
  const provider = new GeminiProvider(pool, {
    defaultModel: 'gemma-4-31b-it',
    retryBaseDelayMs: 0,
    clientFactory: (): GeminiClientLike => ({
      models: {
        async generateContent(params) {
          receivedThinkingConfig = params.config?.thinkingConfig;
          return makeResponse([{ text: 'Gemma ok!' }]);
        },
      },
    }),
  });

  const res = await provider.generate({
    systemPrompt: 'System',
    history: [],
    currentParts: [{ text: 'Xin chào' }],
  });

  assert.equal(res.error, undefined);
  assert.equal(res.text, 'Gemma ok!');
  assert.equal(receivedThinkingConfig, undefined);
});

test('isTpmLimit vs isRpdLimit distinguishes token-per-minute from RPD/RPM quota errors', () => {
  const tpmErr = new Error(
    '429 RESOURCE_EXHAUSTED: Quota exceeded for quota metric "Input token count per minute (TPM)" (InputTokensPerMinute)',
  );
  const rpdErr = new Error(
    '429 RESOURCE_EXHAUSTED: Quota exceeded for quota metric "GenerateRequestsPerDayPerProjectPerModel-FreeTier" (RequestsPerDay)',
  );
  const rpmErr = new Error(
    '429 RESOURCE_EXHAUSTED: Quota exceeded for quota metric "Requests per minute" (RequestsPerMinute)',
  );

  assert.equal(isTpmLimit(tpmErr), true);
  assert.equal(isRpdLimit(tpmErr), false);

  assert.equal(isTpmLimit(rpdErr), false);
  assert.equal(isRpdLimit(rpdErr), true);

  assert.equal(isTpmLimit(rpmErr), false);
  assert.equal(isRpdLimit(rpmErr), false);
});

test('stripLargestHistoryPart trims functionResponse -> inlineData -> old text and protects current turn', () => {
  const contents: Content[] = [
    {
      role: 'user',
      parts: [
        { text: `HEAD_START_${'A'.repeat(400)}_TAIL_END` },
        { inlineData: { mimeType: 'image/png', data: 'B'.repeat(2000) } },
      ],
    },
    {
      role: 'model',
      parts: [{ functionCall: { name: 'fetch_url', args: { url: 'https://example.com' } } }],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'fetch_url',
            response: { result: 'R'.repeat(800) },
          },
        },
        { inlineData: { mimeType: 'image/png', data: 'CURRENT_IMAGE_KEEP' } },
        { text: `CURRENT_${'Z'.repeat(500)}_KEEP` },
      ],
    },
  ];

  const pass1 = stripLargestHistoryPart(contents, 2, 1);
  assert.equal(pass1.stripped, true);
  assert.equal(pass1.tier, 'functionResponse');
  const fnResult = (contents[2]?.parts?.[0]?.functionResponse?.response as { result: string }).result;
  assert.ok(fnResult.startsWith('R'.repeat(300)));
  assert.ok(fnResult.endsWith('... [trimmed]'));

  const pass2 = stripLargestHistoryPart(contents, 2, 1);
  assert.equal(pass2.stripped, true);
  assert.equal(pass2.tier, 'inlineData');
  assert.equal(contents[0]?.parts?.[1]?.inlineData, undefined);
  assert.ok(contents[0]?.parts?.[1]?.text?.includes('lược bỏ'));

  const pass3 = stripLargestHistoryPart(contents, 2, 1);
  assert.equal(pass3.stripped, true);
  assert.equal(pass3.tier, 'text');
  const trimmedText = contents[0]?.parts?.[0]?.text ?? '';
  assert.ok(trimmedText.startsWith('HEAD_START_'));
  assert.ok(trimmedText.endsWith('_TAIL_END'));
  assert.ok(trimmedText.includes('[đã rút gọn]'));

  const pass4 = stripLargestHistoryPart(contents, 2, 1);
  assert.equal(pass4.stripped, false);
  assert.equal(contents[2]?.parts?.[1]?.inlineData?.data, 'CURRENT_IMAGE_KEEP');
  assert.equal(contents[2]?.parts?.[2]?.text, `CURRENT_${'Z'.repeat(500)}_KEEP`);
});

test('GeminiProvider trims history and retries automatically after 2 consecutive TPM 429s', async () => {
  const pool = new KeyPool(['key_1', 'key_2'], {
    defaultModel: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-3.1-flash-lite'],
  });

  const attemptedKeys: string[] = [];
  let attempt = 0;

  const provider = new GeminiProvider(pool, {
    defaultModel: 'gemini-3.5-flash-lite',
    retryBaseDelayMs: 0,
    clientFactory: (apiKey): GeminiClientLike => ({
      models: {
        async generateContent(params) {
          attempt += 1;
          attemptedKeys.push(apiKey);
          const firstHistoryText = params.contents[0]?.parts?.[0]?.text ?? '';
          if (attempt <= 2) {
            const err = new Error('429 RESOURCE_EXHAUSTED: InputTokensPerMinute (TPM) exceeded') as Error & {
              status: number;
            };
            err.status = 429;
            throw err;
          }
          assert.ok(firstHistoryText.includes('[đã rút gọn]'));
          return makeResponse([{ text: 'Đã xử lý xong sau khi cắt ngữ cảnh!' }]);
        },
      },
    }),
  });

  const result = await provider.generate({
    systemPrompt: 'System',
    history: [{ role: 'user', parts: [{ text: 'X'.repeat(1000) }] }],
    currentParts: [{ text: 'Tin nhắn hiện tại' }],
  });

  assert.equal(result.error, undefined);
  assert.equal(result.text, 'Đã xử lý xong sau khi cắt ngữ cảnh!');
  assert.equal(attempt, 3);
  assert.deepEqual(attemptedKeys.slice(0, 2), ['key_1', 'key_2']);
});

test('GeminiProvider retries DEFAULT_MODEL 3 times on 503 before fallback without persisting fallback on transient 503', async () => {
  await withTempDir(async (dir) => {
    const stateFile = path.join(dir, 'gemini_state.json');
    const pool = new KeyPool(['key_1'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite'],
      stateFile,
    });

    const calledModels: string[] = [];
    const provider = new GeminiProvider(pool, {
      defaultModel: 'gemini-3.5-flash-lite',
      defaultModel503Retries: 3,
      unstickOn503: true,
      retryBaseDelayMs: 0,
      clientFactory: (): GeminiClientLike => ({
        models: {
          async generateContent(params) {
            calledModels.push(params.model);
            if (params.model === 'gemini-3.5-flash-lite') {
              const err = new Error('503 Service Unavailable') as Error & { status: number };
              err.status = 503;
              throw err;
            }
            return makeResponse([{ text: 'Fallback ok!' }]);
          },
        },
      }),
    });

    const res = await provider.generate({
      systemPrompt: 'System',
      history: [],
      currentParts: [{ text: 'Hello' }],
    });

    assert.equal(res.error, undefined);
    assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
    assert.deepEqual(calledModels, [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
    ]);
    assert.equal(pool.getGlobalState().activeModel, 'gemini-3.5-flash-lite');
  });
});

test('GeminiProvider fires primer request and busts prompt cache after 6 consecutive 503s', async () => {
  const pool = new KeyPool(['key_1'], {
    defaultModel: 'gemini-3.5-flash-lite',
    fallbackModels: [],
  });

  const observed: Array<{ text: string; systemInstruction: string }> = [];
  let callIndex = 0;

  const provider = new GeminiProvider(pool, {
    defaultModel: 'gemini-3.5-flash-lite',
    defaultModel503Retries: 6,
    unstickOn503: true,
    retryBaseDelayMs: 0,
    clientFactory: (): GeminiClientLike => ({
      models: {
        async generateContent(params) {
          callIndex += 1;
          const firstText = params.contents[0]?.parts?.[0]?.text ?? '';
          const sys = String(params.config?.systemInstruction ?? '');
          observed.push({ text: firstText, systemInstruction: sys });

          if (firstText === 'ping') {
            return makeResponse([{ text: 'pong' }]);
          }
          if (callIndex <= 6) {
            const err = new Error('503 UNAVAILABLE') as Error & { status: number };
            err.status = 503;
            throw err;
          }
          return makeResponse([{ text: 'Unstuck!' }]);
        },
      },
    }),
  });

  const res = await provider.generate({
    systemPrompt: 'Base system',
    history: [],
    currentParts: [{ text: 'Real question' }],
  });

  assert.equal(res.error, undefined);
  assert.equal(res.text, 'Unstuck!');

  const primerCall = observed.find((c) => c.text === 'ping');
  assert.ok(primerCall, 'Expected primer request after 6 consecutive 503 errors');

  const finalRealCall = observed[observed.length - 1]!;
  assert.equal(finalRealCall.text, 'Real question');
  assert.match(finalRealCall.systemInstruction, /<!-- cache-bust:\d+-\d+ -->/);
});

test('GeminiProvider persists rpdExhaustedByModel and activeModel to STATE_FILE on RPD 429', async () => {
  await withTempDir(async (dir) => {
    const stateFile = path.join(dir, 'gemini_state.json');
    const fixedNow = new Date('2026-12-03T18:00:00Z');

    const pool = new KeyPool(['key_a', 'key_b'], {
      defaultModel: 'gemini-3.5-flash-lite',
      fallbackModels: ['gemini-3.1-flash-lite'],
      stateFile,
      now: () => fixedNow,
    });

    const provider = new GeminiProvider(pool, {
      defaultModel: 'gemini-3.5-flash-lite',
      retryBaseDelayMs: 0,
      clientFactory: (): GeminiClientLike => ({
        models: {
          async generateContent(params) {
            if (params.model === 'gemini-3.5-flash-lite') {
              const err = new Error('429 RESOURCE_EXHAUSTED: RequestsPerDay quota exceeded') as Error & {
                status: number;
              };
              err.status = 429;
              throw err;
            }
            return makeResponse([{ text: 'Served by fallback!' }]);
          },
        },
      }),
    });

    const res = await provider.generate({
      systemPrompt: 'System',
      history: [],
      currentParts: [{ text: 'Hi' }],
    });

    assert.equal(res.error, undefined);
    assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
    assert.equal(pool.getGlobalState().activeModel, 'gemini-3.1-flash-lite');
    assert.deepEqual(pool.getRpdExhaustedIndices('gemini-3.5-flash-lite'), [0, 1]);

    const disk = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
      activeModel: string;
      rpdExhaustedByModel: Record<string, number[]>;
    };
    assert.equal(disk.activeModel, 'gemini-3.1-flash-lite');
    assert.deepEqual(disk.rpdExhaustedByModel['gemini-3.5-flash-lite'], [0, 1]);
  });
});

test('FallbackAIProvider falls back to GroqProvider when Gemini pool is exhausted, and skips Groq on abort/success', async () => {
  const groqProvider = new GroqProvider(['gsk_test_1'], {
    models: ['qwen/qwen3.8-27b'],
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Groq fallback reply!' } }],
        }),
        { status: 200 },
      ),
  });

  // 1. Gemini rate_limit -> falls back to Groq
  const pool = new KeyPool(['gem_k1'], {
    defaultModel: 'gemini-3.5-flash-lite',
    fallbackModels: [],
  });
  const failingGemini = new GeminiProvider(pool, {
    defaultModel: 'gemini-3.5-flash-lite',
    retryBaseDelayMs: 0,
    clientFactory: (): GeminiClientLike => ({
      models: {
        async generateContent() {
          const err = new Error('429 RESOURCE_EXHAUSTED: RequestsPerDay') as Error & { status: number };
          err.status = 429;
          throw err;
        },
      },
    }),
  });

  const composite = new FallbackAIProvider(failingGemini, groqProvider);
  const fallbackRes = await composite.generate({
    systemPrompt: 'System',
    history: [],
    currentParts: [{ text: 'Hello' }],
  });
  assert.equal(fallbackRes.error, undefined);
  assert.equal(fallbackRes.modelUsed, 'qwen/qwen3.8-27b');
  assert.equal(fallbackRes.text, 'Groq fallback reply!');

  // 2. Gemini aborted -> does NOT call Groq
  let groqCalled = false;
  const spyGroq: AIProvider = {
    async generate() {
      groqCalled = true;
      return { text: 'should not run', modelUsed: 'groq' };
    },
  };
  const abortedPrimary: AIProvider = {
    async generate() {
      return { text: '', modelUsed: 'gemini-3.5-flash-lite', error: 'aborted' };
    },
  };
  const compositeAbort = new FallbackAIProvider(abortedPrimary, spyGroq);
  const abortRes = await compositeAbort.generate({
    systemPrompt: 'System',
    history: [],
    currentParts: [{ text: 'Hello' }],
  });
  assert.equal(abortRes.error, 'aborted');
  assert.equal(groqCalled, false);

  // 3. Gemini succeeds -> does NOT call Groq
  const okPrimary: AIProvider = {
    async generate() {
      return { text: 'Gemini ok', modelUsed: 'gemini-3.5-flash-lite' };
    },
  };
  const compositeOk = new FallbackAIProvider(okPrimary, spyGroq);
  const okRes = await compositeOk.generate({
    systemPrompt: 'System',
    history: [],
    currentParts: [{ text: 'Hello' }],
  });
  assert.equal(okRes.text, 'Gemini ok');
  assert.equal(groqCalled, false);
});

test('UserCooldownTracker enforces soft per-user cooldown and disables when cooldownMs is 0', () => {
  let now = 10_000;
  const tracker = new UserCooldownTracker(4000, () => now);

  assert.equal(tracker.getWaitMs('u1'), 0);
  tracker.markUsed('u1');
  assert.equal(tracker.getWaitMs('u1'), 4000);
  assert.equal(tracker.getWaitMs('u2'), 0);

  now += 1500;
  assert.equal(tracker.getWaitMs('u1'), 2500);

  now += 2500;
  assert.equal(tracker.getWaitMs('u1'), 0);

  const disabled = new UserCooldownTracker(0, () => now);
  disabled.markUsed('u1');
  assert.equal(disabled.getWaitMs('u1'), 0);
});
