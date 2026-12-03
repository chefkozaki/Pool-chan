import {
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  type Part,
  type ThinkingConfig,
  ThinkingLevel,
} from '@google/genai';
import {
  DEFAULT_MODEL_503_RETRIES,
  MAX_FUNCTION_TURNS,
  MAX_TPM_STRIPS,
  TPM_TRIM_FUNCTION_RESPONSE_CHARS,
  TPM_TRIM_TEXT_EDGE_CHARS,
  UNSTICK_503_THRESHOLD,
} from '../config/constants.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { KeyPool } from './keyPool.js';
import type {
  AIGenerateOptions,
  AIGenerateResult,
  AIMessage,
  AIPart,
  AIProvider,
  AIToolDeclaration,
  GeminiThinkingLevel,
} from './provider.js';

const SAFETY_SETTINGS = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
];

const THINKING_LEVEL_ORDER: GeminiThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];
const TRIMMED_FN_SUFFIX = '... [trimmed]';
const TRIMMED_TEXT_MARKER = '\n... [đã rút gọn] ...\n';
const STRIPPED_MEDIA_PLACEHOLDER = '[Media cũ trong lịch sử đã được lược bỏ để giảm token]';

export interface GeminiModelsClient {
  generateContent(params: {
    model: string;
    contents: Content[];
    config?: Record<string, unknown>;
  }): Promise<GenerateContentResponse>;
}

export interface GeminiClientLike {
  models: GeminiModelsClient;
}

export interface GeminiProviderOptions {
  defaultModel?: string;
  defaultThinkingLevel?: GeminiThinkingLevel;
  includeThought?: boolean;
  defaultModel503Retries?: number;
  unstickOn503?: boolean;
  maxFunctionTurns?: number;
  retryBaseDelayMs?: number;
  clientFactory?: (apiKey: string) => GeminiClientLike;
}

export interface StripHistoryResult {
  stripped: boolean;
  tier?: 'functionResponse' | 'inlineData' | 'text';
  savedChars?: number;
}

function toSdkThinkingLevel(level: GeminiThinkingLevel): ThinkingLevel {
  switch (level) {
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
  }
}

export function nextEscalatedThinkingLevel(
  current: GeminiThinkingLevel,
  requested: string,
): GeminiThinkingLevel {
  const normalized = requested.trim().toLowerCase() as GeminiThinkingLevel;
  const currentIdx = THINKING_LEVEL_ORDER.indexOf(current);
  const requestedIdx = THINKING_LEVEL_ORDER.indexOf(normalized);
  if (requestedIdx > currentIdx) {
    return normalized;
  }
  if (requestedIdx === -1 && currentIdx < THINKING_LEVEL_ORDER.length - 1) {
    return THINKING_LEVEL_ORDER[currentIdx + 1]!;
  }
  return current;
}

function toGeminiParts(parts: AIPart[]): Part[] {
  return parts.map((p) => {
    const out: Part = {};
    if (p.text !== undefined) out.text = p.text;
    if (p.inlineData) out.inlineData = { ...p.inlineData };
    if (p.functionCall) out.functionCall = { ...p.functionCall };
    if (p.functionResponse) out.functionResponse = { ...p.functionResponse };
    if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
    return out;
  });
}

function cloneContents(contents: Content[]): Content[] {
  return contents.map((turn) => ({
    role: turn.role,
    parts: (turn.parts ?? []).map((p) => ({
      ...p,
      inlineData: p.inlineData ? { ...p.inlineData } : undefined,
      functionCall: p.functionCall ? { ...p.functionCall } : undefined,
      functionResponse: p.functionResponse
        ? {
            ...p.functionResponse,
            response: p.functionResponse.response ? { ...p.functionResponse.response } : undefined,
          }
        : undefined,
    })),
  }));
}

export function mergeConsecutiveRoleTurns(contents: Content[]): Content[] {
  const merged: Content[] = [];
  for (const turn of contents) {
    const parts = turn.parts ?? [];
    if (parts.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts = [...(prev.parts ?? []), ...parts];
    } else {
      merged.push({ role: turn.role, parts: [...parts] });
    }
  }
  return merged;
}

function toGeminiDeclarations(decls: AIToolDeclaration[]): FunctionDeclaration[] {
  return decls.map((d) => ({
    name: d.name,
    description: d.description,
    parametersJsonSchema: d.parameters,
  }));
}

function stringifyErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) {
    const extra: string[] = [err.message];
    const anyErr = err as unknown as Record<string, unknown>;
    for (const key of ['details', 'errorDetails', 'cause', 'response', 'error']) {
      if (anyErr[key] !== undefined) {
        try {
          extra.push(JSON.stringify(anyErr[key]));
        } catch {
          extra.push(String(anyErr[key]));
        }
      }
    }
    return extra.join(' ');
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.statusCode === 'number') return anyErr.statusCode;
  if (typeof anyErr.code === 'number') return anyErr.code;
  if (anyErr.error && typeof anyErr.error === 'object') {
    const nested = anyErr.error as Record<string, unknown>;
    if (typeof nested.code === 'number') return nested.code;
    if (typeof nested.status === 'number') return nested.status;
  }
  const msg = stringifyErrorText(err);
  const m = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return m ? Number(m[1]) : null;
}

export function isTpmLimit(err: unknown): boolean {
  const full = stringifyErrorText(err);
  if (!full) return false;
  if (
    /tokens?\s*per\s*min|tpm|input[_ ]?token[_ ]?count|inputtokensperminute|tokenspermodelperminute|tokensperminute|tokens_per_minute/i.test(
      full,
    )
  ) {
    return true;
  }
  return false;
}

export function isRpdLimit(err: unknown): boolean {
  const full = stringifyErrorText(err);
  if (!full) return false;
  return /requestsperday|generaterequestsperday|requests?\s*per\s*day|\bRPD\b|daily\s*(limit|quota)/i.test(
    full,
  );
}

export function parseRetryDelayMs(err: unknown, fallbackMs = 60_000): number {
  const full = stringifyErrorText(err);
  const match =
    full.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ??
    full.match(/retry\s*(?:in|after)\s+(\d+(?:\.\d+)?)s/i);
  if (match && match[1]) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(2_000, Math.min(120_000, Math.ceil(sec * 1000)));
    }
  }
  return fallbackMs;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message)))
  );
}

function isUnsupportedThinkingError(err: unknown): boolean {
  const msg = stringifyErrorText(err);
  return /thinking[_ ]?(level|budget|config).*not supported|thinking is not supported|unknown field.*thinking|invalid.*thinking/i.test(
    msg,
  );
}

function isInvalidApiKeyError(err: unknown, status: number | null): boolean {
  if (status === 401 || status === 403) return true;
  const msg = stringifyErrorText(err);
  return /API_KEY_INVALID|API key not valid|invalid api key/i.test(msg);
}

function isHistoryIndex(
  turnIdx: number,
  partIdx: number,
  protectedTurnIndex: number,
  protectedPartIndex: number,
): boolean {
  return (
    turnIdx < protectedTurnIndex ||
    (turnIdx === protectedTurnIndex && partIdx < protectedPartIndex)
  );
}

/**
 * Trim the single largest oldest history payload when hitting consecutive TPM 429 limits:
 * 1) Truncate old functionResponse output to 300 chars;
 * 2) Drop old inlineData (images/files in history);
 * 3) Shorten old text keeping first 150 + last 150 chars.
 * Never strips parts belonging to the current incoming user turn.
 */
export function stripLargestHistoryPart(
  contents: Content[],
  protectedTurnIndex: number,
  protectedPartIndex = 0,
): StripHistoryResult {
  // Tier 1: functionResponse > 300 chars (prefer largest, tie-break oldest)
  let bestFn: { turnIdx: number; partIdx: number; raw: string; len: number } | null = null;
  for (let turnIdx = 0; turnIdx < contents.length; turnIdx += 1) {
    const parts = contents[turnIdx]?.parts ?? [];
    for (let partIdx = 0; partIdx < parts.length; partIdx += 1) {
      const part = parts[partIdx];
      if (!part?.functionResponse) continue;
      const respObj = part.functionResponse.response ?? {};
      const raw =
        typeof respObj.result === 'string' ? respObj.result : JSON.stringify(respObj);
      if (raw.endsWith(TRIMMED_FN_SUFFIX)) continue;
      if (raw.length <= TPM_TRIM_FUNCTION_RESPONSE_CHARS) continue;
      if (!bestFn || raw.length > bestFn.len) {
        bestFn = { turnIdx, partIdx, raw, len: raw.length };
      }
    }
  }
  if (bestFn) {
    const target = contents[bestFn.turnIdx]!.parts![bestFn.partIdx]!;
    const truncated = `${bestFn.raw.slice(0, TPM_TRIM_FUNCTION_RESPONSE_CHARS)}${TRIMMED_FN_SUFFIX}`;
    target.functionResponse = {
      ...target.functionResponse!,
      response: { result: truncated },
    };
    return {
      stripped: true,
      tier: 'functionResponse',
      savedChars: Math.max(0, bestFn.len - truncated.length),
    };
  }

  // Tier 2: inlineData in history turns (prefer largest base64 payload, tie-break oldest)
  let bestMedia: { turnIdx: number; partIdx: number; len: number } | null = null;
  for (let turnIdx = 0; turnIdx <= Math.min(protectedTurnIndex, contents.length - 1); turnIdx += 1) {
    const parts = contents[turnIdx]?.parts ?? [];
    for (let partIdx = 0; partIdx < parts.length; partIdx += 1) {
      if (!isHistoryIndex(turnIdx, partIdx, protectedTurnIndex, protectedPartIndex)) continue;
      const part = parts[partIdx];
      if (!part?.inlineData?.data) continue;
      const len = part.inlineData.data.length;
      if (!bestMedia || len > bestMedia.len) {
        bestMedia = { turnIdx, partIdx, len };
      }
    }
  }
  if (bestMedia) {
    contents[bestMedia.turnIdx]!.parts![bestMedia.partIdx] = {
      text: STRIPPED_MEDIA_PLACEHOLDER,
    };
    return {
      stripped: true,
      tier: 'inlineData',
      savedChars: Math.max(0, bestMedia.len - STRIPPED_MEDIA_PLACEHOLDER.length),
    };
  }

  // Tier 3: long text in history turns (keep 150 head + 150 tail)
  const minCompressibleLen = TPM_TRIM_TEXT_EDGE_CHARS * 2 + TRIMMED_TEXT_MARKER.length + 10;
  let bestText: { turnIdx: number; partIdx: number; text: string; len: number } | null = null;
  for (let turnIdx = 0; turnIdx <= Math.min(protectedTurnIndex, contents.length - 1); turnIdx += 1) {
    const parts = contents[turnIdx]?.parts ?? [];
    for (let partIdx = 0; partIdx < parts.length; partIdx += 1) {
      if (!isHistoryIndex(turnIdx, partIdx, protectedTurnIndex, protectedPartIndex)) continue;
      const part = parts[partIdx];
      if (typeof part?.text !== 'string') continue;
      if (part.text.includes(TRIMMED_TEXT_MARKER)) continue;
      if (part.text.length <= minCompressibleLen) continue;
      if (!bestText || part.text.length > bestText.len) {
        bestText = { turnIdx, partIdx, text: part.text, len: part.text.length };
      }
    }
  }
  if (bestText) {
    const shortened = `${bestText.text.slice(0, TPM_TRIM_TEXT_EDGE_CHARS)}${TRIMMED_TEXT_MARKER}${bestText.text.slice(-TPM_TRIM_TEXT_EDGE_CHARS)}`;
    contents[bestText.turnIdx]!.parts![bestText.partIdx] = { text: shortened };
    return {
      stripped: true,
      tier: 'text',
      savedChars: Math.max(0, bestText.len - shortened.length),
    };
  }

  return { stripped: false };
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Per-model cache of working thinkingConfig overrides discovered at runtime
const modelThinkingOverride = new Map<string, ThinkingConfig | null>();

export class GeminiProvider implements AIProvider {
  private readonly defaultModel: string;
  private readonly defaultThinkingLevel: GeminiThinkingLevel;
  private readonly includeThought: boolean;
  private readonly defaultModel503Retries: number;
  private readonly unstickOn503: boolean;
  private readonly maxFunctionTurns: number;
  private readonly retryBaseDelayMs: number;
  private readonly clientFactory: (apiKey: string) => GeminiClientLike;

  private consecutive503Count = 0;
  private cacheBustNonce = 0;

  constructor(
    private readonly keyPool: KeyPool,
    options: GeminiProviderOptions = {},
  ) {
    this.defaultModel = options.defaultModel ?? env.defaultModel;
    this.defaultThinkingLevel = options.defaultThinkingLevel ?? env.thinkingLevel;
    this.includeThought = options.includeThought ?? env.includeThought;
    this.defaultModel503Retries =
      options.defaultModel503Retries ?? env.defaultModel503Retries ?? DEFAULT_MODEL_503_RETRIES;
    this.unstickOn503 = options.unstickOn503 ?? env.unstickOn503;
    this.maxFunctionTurns = options.maxFunctionTurns ?? env.maxFunctionTurns ?? MAX_FUNCTION_TURNS;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 1000;
    this.clientFactory =
      options.clientFactory ?? ((apiKey: string) => new GoogleGenAI({ apiKey }));
  }

  private buildThinkingConfig(
    modelName: string,
    level: GeminiThinkingLevel,
  ): ThinkingConfig | undefined {
    const lower = modelName.toLowerCase();
    if (lower.startsWith('gemma-')) {
      return undefined;
    }
    if (modelThinkingOverride.has(modelName)) {
      const override = modelThinkingOverride.get(modelName);
      if (override === null) return undefined;
      return {
        ...override,
        thinkingLevel: toSdkThinkingLevel(level),
        includeThoughts: this.includeThought,
      };
    }

    if (lower.startsWith('gemini-2.5')) {
      return { thinkingBudget: 0, includeThoughts: this.includeThought };
    }
    return {
      thinkingLevel: toSdkThinkingLevel(level),
      includeThoughts: this.includeThought,
    };
  }

  private async bustPromptCache(
    apiKey: string,
    modelName: string,
    systemPrompt: string,
    signal?: AbortSignal,
  ): Promise<string> {
    this.consecutive503Count = 0;
    this.cacheBustNonce += 1;
    const bustedPrompt = `${systemPrompt}\n<!-- cache-bust:${Date.now()}-${this.cacheBustNonce} -->`;

    logger.warn(
      { model: modelName, nonce: this.cacheBustNonce },
      'Consecutive 503 threshold reached; firing primer request and busting prompt cache',
    );

    try {
      const ai = this.clientFactory(apiKey);
      await ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        config: {
          maxOutputTokens: 4,
          abortSignal: signal,
        },
      });
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        throw err;
      }
      logger.debug({ err, model: modelName }, 'Primer request during 503 cache bust failed (ignored)');
    }

    return bustedPrompt;
  }

  private async callModelOnce(
    ai: GeminiClientLike,
    modelName: string,
    contents: Content[],
    systemPrompt: string,
    thinkingLevel: GeminiThinkingLevel,
    temperature: number,
    decls: AIToolDeclaration[],
    signal?: AbortSignal,
  ): Promise<GenerateContentResponse> {
    let thinkingConfig = this.buildThinkingConfig(modelName, thinkingLevel);
    const buildConfig = (tc: ThinkingConfig | undefined): Record<string, unknown> => ({
      systemInstruction: systemPrompt,
      temperature,
      safetySettings: SAFETY_SETTINGS,
      ...(tc ? { thinkingConfig: tc } : {}),
      ...(signal ? { abortSignal: signal } : {}),
      ...(decls.length > 0 ? { tools: [{ functionDeclarations: toGeminiDeclarations(decls) }] } : {}),
    });

    try {
      return await ai.models.generateContent({
        model: modelName,
        contents,
        config: buildConfig(thinkingConfig),
      });
    } catch (err) {
      if (thinkingConfig && isUnsupportedThinkingError(err)) {
        modelThinkingOverride.set(modelName, null);
        thinkingConfig = undefined;
        logger.debug({ model: modelName }, 'Model rejected thinkingConfig; retrying without it');
        return await ai.models.generateContent({
          model: modelName,
          contents,
          config: buildConfig(undefined),
        });
      }
      throw err;
    }
  }

  private async runTurnLoop(
    apiKey: string,
    modelName: string,
    workingContents: Content[],
    systemPrompt: string,
    options: AIGenerateOptions,
    turnState: {
      turn: number;
      thinkingLevel: GeminiThinkingLevel;
      escalationCount: number;
    },
  ): Promise<string> {
    const ai = this.clientFactory(apiKey);
    const temperature = options.temperature ?? 1.0;

    for (; turnState.turn < this.maxFunctionTurns; turnState.turn += 1) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const decls = options.getTools ? options.getTools() : [];
      const response = await this.callModelOnce(
        ai,
        modelName,
        workingContents,
        systemPrompt,
        turnState.thinkingLevel,
        temperature,
        decls,
        options.signal,
      );

      this.consecutive503Count = 0;

      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      const functionCalls = candidateParts.filter((p) => p.functionCall);

      if (functionCalls.length > 0 && options.onToolCall) {
        workingContents.push({
          role: 'model',
          parts: candidateParts.filter(
            (p) => !p.thought || Boolean(p.thoughtSignature) || Boolean(p.functionCall),
          ),
        });

        const responseParts: Part[] = [];
        for (const part of functionCalls) {
          const fc = part.functionCall!;
          const toolName = fc.name ?? 'unknown';
          const toolArgs = (fc.args ?? {}) as Record<string, unknown>;

          let resultText: string;
          try {
            resultText = await options.onToolCall(toolName, toolArgs);
          } catch (err) {
            resultText = JSON.stringify({
              error: err instanceof Error ? err.message : 'Tool execution error',
            });
          }

          if (toolName === 'escalate_thinking' && turnState.escalationCount < 2) {
            const requested = typeof toolArgs.level === 'string' ? toolArgs.level : 'high';
            const upgraded = nextEscalatedThinkingLevel(turnState.thinkingLevel, requested);
            if (upgraded !== turnState.thinkingLevel) {
              logger.debug(
                { from: turnState.thinkingLevel, to: upgraded, reason: toolArgs.reason },
                'Escalating Gemini thinking level',
              );
              turnState.thinkingLevel = upgraded;
              turnState.escalationCount += 1;
            }
          }

          responseParts.push({
            functionResponse: {
              name: toolName,
              response: { result: resultText },
            },
          });
        }

        workingContents.push({
          role: 'user',
          parts: responseParts,
        });
        continue;
      }

      const textChunks = candidateParts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text!);
      const joined = textChunks.join('').trim();
      if (joined) return joined;

      const fallbackText =
        candidateParts.some((p) => p.thought) ? '' : (response.text ?? '').trim();
      return fallbackText;
    }

    return 'Hmph... mình suy nghĩ hơi lâu quá số lượt rồi, cậu hỏi gọn lại một chút được không?';
  }

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    if (!this.keyPool.hasAnyKeys()) {
      return {
        text: '',
        modelUsed: options.model ?? this.defaultModel,
        error: 'invalid_keys',
        errorMessage: 'Không có Gemini API key khả dụng.',
      };
    }

    const modelsToTry = this.keyPool.getModelsToTry(options.model);
    const primaryModel = modelsToTry[0] ?? options.model ?? this.defaultModel;
    if (modelsToTry.length === 0) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'rate_limit',
        errorMessage: 'Toàn bộ model/key Gemini đã chạm giới hạn RPD trong ngày.',
      };
    }

    // Merge history separately so we know the exact boundary protecting the current incoming turn
    const mergedHistory = mergeConsecutiveRoleTurns(
      options.history.map((msg: AIMessage) => ({
        role: msg.role,
        parts: toGeminiParts(msg.parts),
      })),
    );
    const currentUserParts = toGeminiParts(options.currentParts);

    let protectedTurnIndex: number;
    let protectedPartIndex = 0;
    const initialContents: Content[] = cloneContents(mergedHistory);
    if (
      initialContents.length > 0 &&
      initialContents[initialContents.length - 1]!.role === 'user' &&
      currentUserParts.length > 0
    ) {
      const lastTurn = initialContents[initialContents.length - 1]!;
      protectedTurnIndex = initialContents.length - 1;
      protectedPartIndex = lastTurn.parts?.length ?? 0;
      lastTurn.parts = [...(lastTurn.parts ?? []), ...currentUserParts];
    } else {
      protectedTurnIndex = initialContents.length;
      if (currentUserParts.length > 0) {
        initialContents.push({ role: 'user', parts: currentUserParts });
      }
    }

    const initialLen = initialContents.length;
    let workingContents = cloneContents(initialContents);
    let currentSystemPrompt = options.systemPrompt;

    let lastStatus: number | null = null;
    let lastErrorMsg = '';
    let skippedDueToCooldown = false;
    let fellBackOnlyDueTo503 = false;

    for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx += 1) {
      const modelName = modelsToTry[modelIdx]!;
      if (modelIdx > 0 && workingContents.length > initialLen) {
        workingContents = workingContents.slice(0, initialLen);
      }

      const turnState = {
        turn: 0,
        thinkingLevel: options.thinkingLevel ?? this.defaultThinkingLevel,
        escalationCount: 0,
      };

      let model503Retries = 0;
      const max503Retries = modelName === this.defaultModel || modelIdx === 0
        ? this.defaultModel503Retries
        : 1;
      let modelExitReason: '503' | 'quota' | 'other' | null = null;

      let consecutiveTpmErrors = 0;
      let tpmStripCount = 0;
      let restartModelCandidates = true;

      while (restartModelCandidates) {
        restartModelCandidates = false;
        const candidates = this.keyPool.getOrderedCandidates(modelName, false);

        if (candidates.length === 0) {
          skippedDueToCooldown = true;
          modelExitReason = 'quota';
          logger.debug({ model: modelName }, 'Skipping Gemini model while all keys are in cooldown');
          break;
        }

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const candidate = candidates[idx]!;
          if (options.signal?.aborted) {
            return { text: '', modelUsed: modelName, error: 'aborted' };
          }

          try {
            const text = await this.runTurnLoop(
              candidate.key,
              modelName,
              workingContents,
              currentSystemPrompt,
              options,
              turnState,
            );
            this.keyPool.recordSuccess(candidate.index, modelName, {
              persistModel: !fellBackOnlyDueTo503,
            });
            return { text, modelUsed: modelName };
          } catch (err) {
            if (options.signal?.aborted || isAbortError(err)) {
              return { text: '', modelUsed: modelName, error: 'aborted' };
            }

            const status = extractHttpStatus(err);
            lastStatus = status;
            lastErrorMsg = err instanceof Error ? err.message : String(err);

            if (status === 503 || status === 502 || status === 500) {
              consecutiveTpmErrors = 0;
              if (status === 503) {
                this.consecutive503Count += 1;
                if (this.unstickOn503 && this.consecutive503Count >= UNSTICK_503_THRESHOLD) {
                  currentSystemPrompt = await this.bustPromptCache(
                    candidate.key,
                    modelName,
                    currentSystemPrompt,
                    options.signal,
                  );
                }
              }

              logger.warn(
                {
                  status,
                  model: modelName,
                  retry: model503Retries + 1,
                  max503Retries,
                  consecutive503Count: this.consecutive503Count,
                },
                'Gemini model temporarily unavailable (5xx)',
              );

              if (model503Retries < max503Retries) {
                model503Retries += 1;
                await sleepWithAbort(this.retryBaseDelayMs * model503Retries, options.signal);
                idx -= 1;
                continue;
              }
              modelExitReason = '503';
              break;
            }

            if (isInvalidApiKeyError(err, status)) {
              consecutiveTpmErrors = 0;
              this.keyPool.markUnhealthy(candidate.key, 300_000);
              logger.warn(
                { status, model: modelName, keyIndex: candidate.index },
                'Gemini API key rejected, cooling down globally',
              );
              continue;
            }

            if (status === 429) {
              if (isTpmLimit(err)) {
                this.keyPool.markUnhealthy(candidate.key, 15_000, modelName);
                consecutiveTpmErrors += 1;
                logger.warn(
                  { model: modelName, keyIndex: candidate.index, consecutiveTpmErrors },
                  'Gemini TPM 429 encountered',
                );

                if (consecutiveTpmErrors >= 2 && tpmStripCount < MAX_TPM_STRIPS) {
                  const stripRes = stripLargestHistoryPart(
                    workingContents,
                    protectedTurnIndex,
                    protectedPartIndex,
                  );
                  if (stripRes.stripped) {
                    tpmStripCount += 1;
                    consecutiveTpmErrors = 0;
                    this.keyPool.clearModelCooldowns(modelName);
                    logger.info(
                      {
                        model: modelName,
                        tier: stripRes.tier,
                        savedChars: stripRes.savedChars,
                        tpmStripCount,
                      },
                      'Trimmed largest history payload after consecutive TPM 429s; retrying',
                    );
                    restartModelCandidates = true;
                    break;
                  }
                }
                continue;
              }

              consecutiveTpmErrors = 0;
              modelExitReason = 'quota';
              if (isRpdLimit(err)) {
                this.keyPool.markDailyExhausted(candidate.key, modelName, candidate.index);
                logger.warn(
                  { model: modelName, keyIndex: candidate.index },
                  'Gemini RPD quota exhausted until Pacific midnight',
                );
              } else {
                const cooldownMs = parseRetryDelayMs(err, 60_000);
                this.keyPool.markUnhealthy(candidate.key, cooldownMs, modelName);
                logger.warn(
                  { model: modelName, keyIndex: candidate.index, cooldownMs },
                  'Gemini RPM rate-limited (429), cooling down for this model',
                );
              }
              continue;
            }

            if (status === 404) {
              logger.warn({ model: modelName }, 'Gemini model not found (404), trying fallback');
              modelExitReason = 'other';
              break;
            }

            logger.error({ err, status, model: modelName }, 'Gemini request failed');
            return {
              text: '',
              modelUsed: modelName,
              error: 'unknown',
              errorMessage: lastErrorMsg,
            };
          }
        }
      }

      if (modelIdx === 0) {
        fellBackOnlyDueTo503 = modelExitReason === '503';
      } else if (modelExitReason !== '503') {
        fellBackOnlyDueTo503 = false;
      }
    }

    if (lastStatus === 429 || (lastStatus === null && skippedDueToCooldown)) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'rate_limit',
        errorMessage: lastErrorMsg || 'All Gemini API keys are temporarily in rate-limit cooldown.',
      };
    }
    if (lastStatus === 503 || lastStatus === 502 || lastStatus === 500) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'overloaded',
        errorMessage: lastErrorMsg,
      };
    }
    if (lastStatus === 401 || lastStatus === 403) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'invalid_keys',
        errorMessage: lastErrorMsg,
      };
    }
    return {
      text: '',
      modelUsed: primaryModel,
      error: 'unknown',
      errorMessage: lastErrorMsg,
    };
  }
}
