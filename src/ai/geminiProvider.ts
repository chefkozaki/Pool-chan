import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  type Part,
  type ThinkingConfig,
  ThinkingLevel,
} from '@google/genai';
import { MAX_FUNCTION_TURNS } from '../config/constants.js';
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
} from './provider.js';

const SAFETY_SETTINGS = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
];

function toGeminiParts(parts: AIPart[]): Part[] {
  return parts.map((p) => {
    const out: Part = {};
    if (p.text !== undefined) out.text = p.text;
    if (p.inlineData) out.inlineData = p.inlineData;
    if (p.functionCall) out.functionCall = p.functionCall;
    if (p.functionResponse) out.functionResponse = p.functionResponse;
    if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
    return out;
  });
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

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.code === 'number') return anyErr.code;
  const msg = typeof anyErr.message === 'string' ? anyErr.message : '';
  const m = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return m ? Number(m[1]) : null;
}

// Per-model cache of working thinkingConfig overrides discovered at runtime
const modelThinkingOverride = new Map<string, ThinkingConfig | null>();

function getFastThinkingConfig(modelName: string): ThinkingConfig | undefined {
  if (modelThinkingOverride.has(modelName)) {
    return modelThinkingOverride.get(modelName) ?? undefined;
  }
  const lower = modelName.toLowerCase();
  if (lower.startsWith('gemini-2.5')) {
    return { thinkingBudget: 0 };
  }
  if (lower.startsWith('gemini-4')) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  if (lower.startsWith('gemma-4') || lower.startsWith('gemini-3')) {
    return { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  return undefined;
}

function isUnsupportedThinkingError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /thinking[_ ]?(level|budget).*not supported/i.test(msg);
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message)))
  );
}

export class GeminiProvider implements AIProvider {
  constructor(private readonly keyPool: KeyPool) {}

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    const primaryModel = options.model ?? env.defaultModel;
    const modelsToTry = Array.from(
      new Set([primaryModel, ...env.fallbackModels].filter(Boolean)),
    );

    const historyContents: Content[] = options.history.map((msg: AIMessage) => ({
      role: msg.role,
      parts: toGeminiParts(msg.parts),
    }));

    const contents = mergeConsecutiveRoleTurns([
      ...historyContents,
      { role: 'user', parts: toGeminiParts(options.currentParts) },
    ]);

    const candidates = this.keyPool.getOrderedCandidates(options.userKeys);
    if (candidates.length === 0) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'invalid_keys',
        errorMessage: 'Không có Gemini API key khả dụng.',
      };
    }

    let lastStatus: number | null = null;
    let lastErrorMsg = '';

    for (const modelName of modelsToTry) {
      let model503Retries = 0;
      const max503Retries = 2;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const candidate = candidates[idx]!;
        if (options.signal?.aborted) {
          return { text: '', modelUsed: modelName, error: 'aborted' };
        }

        try {
          const text = await this.runTurnLoop(
            candidate.key,
            modelName,
            contents,
            options,
          );
          return { text, modelUsed: modelName };
        } catch (err) {
          if (options.signal?.aborted || isAbortError(err)) {
            return { text: '', modelUsed: modelName, error: 'aborted' };
          }
          const status = extractHttpStatus(err);
          lastStatus = status;
          lastErrorMsg = err instanceof Error ? err.message : String(err);
          const isInvalidKey =
            status === 401 ||
            status === 403 ||
            (status === 400 && /API_KEY_INVALID|API key not valid/i.test(lastErrorMsg));

          if (status === 503) {
            logger.warn(
              { status, model: modelName, retry: model503Retries + 1 },
              'Gemini model overloaded (503)',
            );
            if (model503Retries < max503Retries) {
              model503Retries += 1;
              await new Promise((r) => setTimeout(r, 800 * model503Retries));
              idx -= 1; // retry same key/model after short backoff
              continue;
            }
            break; // move to next fallback model
          }

          if (status === 429 || isInvalidKey) {
            this.keyPool.markUnhealthy(candidate.key, isInvalidKey ? 300_000 : 60_000);
            logger.warn(
              { status, model: modelName, keySource: candidate.source, isInvalidKey },
              'Gemini key failed, rotating to next candidate',
            );
            continue;
          }

          if (status === 404) {
            logger.warn({ model: modelName }, 'Model not found, trying fallback model');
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

    if (lastStatus === 429) {
      return { text: '', modelUsed: primaryModel, error: 'rate_limit', errorMessage: lastErrorMsg };
    }
    if (lastStatus === 503) {
      return { text: '', modelUsed: primaryModel, error: 'overloaded', errorMessage: lastErrorMsg };
    }
    if (
      lastStatus === 401 ||
      lastStatus === 403 ||
      (lastStatus === 400 && /API_KEY_INVALID|API key not valid/i.test(lastErrorMsg))
    ) {
      return { text: '', modelUsed: primaryModel, error: 'invalid_keys', errorMessage: lastErrorMsg };
    }
    return { text: '', modelUsed: primaryModel, error: 'unknown', errorMessage: lastErrorMsg };
  }

  private async runTurnLoop(
    apiKey: string,
    modelName: string,
    initialContents: Content[],
    options: AIGenerateOptions,
  ): Promise<string> {
    const ai = new GoogleGenAI({ apiKey });
    const workingContents: Content[] = initialContents.map((c) => ({
      role: c.role,
      parts: [...(c.parts ?? [])],
    }));

    for (let turn = 0; turn < MAX_FUNCTION_TURNS; turn += 1) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const decls = options.getTools ? options.getTools() : [];
      let thinkingConfig = getFastThinkingConfig(modelName);
      let response;
      try {
        response = await ai.models.generateContent({
          model: modelName,
          contents: workingContents,
          config: {
            systemInstruction: options.systemPrompt,
            temperature: options.temperature ?? 1.0,
            safetySettings: SAFETY_SETTINGS,
            thinkingConfig,
            abortSignal: options.signal,
            tools: decls.length > 0 ? [{ functionDeclarations: toGeminiDeclarations(decls) }] : undefined,
          },
        });
      } catch (err) {
        if (!isUnsupportedThinkingError(err)) throw err;
        // Fallback: MINIMAL -> LOW -> omit thinkingConfig, and remember per model
        const nextConfig: ThinkingConfig | null =
          thinkingConfig?.thinkingLevel === ThinkingLevel.MINIMAL
            ? { thinkingLevel: ThinkingLevel.LOW }
            : null;
        modelThinkingOverride.set(modelName, nextConfig);
        thinkingConfig = nextConfig ?? undefined;
        logger.warn(
          { model: modelName, nextThinking: nextConfig ?? 'default' },
          'Model rejected thinkingConfig, retrying with compatible setting',
        );
        response = await ai.models.generateContent({
          model: modelName,
          contents: workingContents,
          config: {
            systemInstruction: options.systemPrompt,
            temperature: options.temperature ?? 1.0,
            safetySettings: SAFETY_SETTINGS,
            thinkingConfig,
            abortSignal: options.signal,
            tools: decls.length > 0 ? [{ functionDeclarations: toGeminiDeclarations(decls) }] : undefined,
          },
        });
      }

      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      const functionCalls = candidateParts.filter((p) => p.functionCall);

      if (functionCalls.length > 0 && options.onToolCall) {
        // Keep full model parts (including thoughtSignature) in conversation state
        workingContents.push({
          role: 'model',
          parts: candidateParts.filter((p) => !p.thought || Boolean(p.thoughtSignature) || Boolean(p.functionCall)),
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
      return joined || (response.text ?? '').trim();
    }

    return 'Hmph... mình suy nghĩ hơi lâu quá số lượt rồi, cậu hỏi gọn lại một chút được không?';
  }
}
