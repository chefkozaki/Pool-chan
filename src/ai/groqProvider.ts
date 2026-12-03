import { MAX_FUNCTION_TURNS } from '../config/constants.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import type {
  AIGenerateOptions,
  AIGenerateResult,
  AIMessage,
  AIPart,
  AIProvider,
  AIToolDeclaration,
} from './provider.js';

const MAX_GROQ_IMAGES = 5;
const MAX_GROQ_IMAGE_BASE64_BYTES = 4 * 1024 * 1024;
const WHISPER_MODEL = 'whisper-large-v3-turbo';

type GroqContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface GroqToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface GroqMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | GroqContentPart[] | null;
  tool_calls?: GroqToolCall[];
  tool_call_id?: string;
}

interface GroqToolDeclaration {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface GroqChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: GroqToolCall[];
    };
  }>;
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

class GroqHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'GroqHttpError';
  }
}

export interface GroqProviderOptions {
  baseUrl?: string;
  models?: string[];
  maxFunctionTurns?: number;
  fetchFn?: typeof fetch;
}

export function isVisionCapableGroqModel(modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return (
    lower.includes('qwen3.8') ||
    lower.includes('qwen-3.8') ||
    lower.includes('llama-4') ||
    lower.includes('vision') ||
    lower.includes('maverick') ||
    lower.includes('scout')
  );
}

function stripReasoningTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function toGroqTools(decls: AIToolDeclaration[]): GroqToolDeclaration[] {
  return decls.map((d) => ({
    type: 'function',
    function: {
      name: d.name,
      description: d.description,
      parameters: d.parameters as unknown as Record<string, unknown>,
    },
  }));
}

function parseRetryAfterMs(headerValue: string | null, bodyText: string, fallbackMs = 60_000): number {
  if (headerValue) {
    const sec = Number(headerValue);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(5_000, Math.min(120_000, Math.ceil(sec * 1000)));
    }
  }
  const m =
    bodyText.match(/try again in\s+(\d+(?:\.\d+)?)s/i) ??
    bodyText.match(/try again in\s+(\d+)m(\d+(?:\.\d+)?)s/i);
  if (m) {
    if (m[2] !== undefined) {
      const totalMs = (Number(m[1]) * 60 + Number(m[2])) * 1000;
      if (Number.isFinite(totalMs)) return Math.max(5_000, Math.min(120_000, Math.ceil(totalMs)));
    } else if (m[1] !== undefined) {
      const totalMs = Number(m[1]) * 1000;
      if (Number.isFinite(totalMs)) return Math.max(5_000, Math.min(120_000, Math.ceil(totalMs)));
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

function extFromAudioMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  return 'mp3';
}

function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function buildGroqMessages(
  systemPrompt: string,
  history: AIMessage[],
  currentParts: AIPart[],
  options: { allowVision: boolean; audioTranscripts?: Map<string, string> },
): GroqMessage[] {
  const messages: GroqMessage[] = [];
  if (systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt });
  }

  const rawTurns: Array<{ role: 'user' | 'assistant'; parts: AIPart[] }> = [
    ...history.map((m) => ({
      role: (m.role === 'model' ? 'assistant' : 'user') as 'user' | 'assistant',
      parts: m.parts,
    })),
    { role: 'user', parts: currentParts },
  ];

  const allowedImages = new Set<AIPart>();
  if (options.allowVision) {
    let remaining = MAX_GROQ_IMAGES;
    for (let i = rawTurns.length - 1; i >= 0 && remaining > 0; i -= 1) {
      const turn = rawTurns[i]!;
      if (turn.role !== 'user') continue;
      for (let j = turn.parts.length - 1; j >= 0 && remaining > 0; j -= 1) {
        const p = turn.parts[j]!;
        if (p.inlineData?.mimeType.startsWith('image/')) {
          if (p.inlineData.data.length <= MAX_GROQ_IMAGE_BASE64_BYTES) {
            allowedImages.add(p);
            remaining -= 1;
          }
        }
      }
    }
  }

  for (const turn of rawTurns) {
    const contentParts: GroqContentPart[] = [];

    for (const part of turn.parts) {
      if (part.text) {
        contentParts.push({ type: 'text', text: part.text });
      }
      if (part.inlineData) {
        const { mimeType, data } = part.inlineData;
        if (mimeType.startsWith('image/')) {
          if (turn.role === 'user' && allowedImages.has(part)) {
            contentParts.push({
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${data}` },
            });
          } else if (!options.allowVision) {
            contentParts.push({
              type: 'text',
              text: '[Hình ảnh đính kèm — model hiện tại không hỗ trợ xem ảnh]',
            });
          } else {
            contentParts.push({
              type: 'text',
              text: '[Hình ảnh đính kèm bị bỏ qua do vượt giới hạn kích thước/số lượng ảnh của Groq]',
            });
          }
        } else if (mimeType.startsWith('audio/')) {
          const transcript = options.audioTranscripts?.get(data.slice(0, 64));
          contentParts.push({
            type: 'text',
            text: transcript
              ? `[Nội dung ghi âm / audio]: ${transcript}`
              : '[Tệp âm thanh đính kèm nhưng không thể chuyển thành văn bản]',
          });
        } else {
          contentParts.push({
            type: 'text',
            text: `[Tệp đính kèm định dạng ${mimeType} chưa được Groq hỗ trợ đọc trực tiếp]`,
          });
        }
      }
    }

    if (contentParts.length === 0) continue;

    const hasImage = contentParts.some((c) => c.type === 'image_url');
    const normalizedContent: string | GroqContentPart[] = hasImage
      ? contentParts
      : contentParts.map((c) => (c.type === 'text' ? c.text : '')).join('\n');

    const prev = messages[messages.length - 1];
    if (prev && prev.role === turn.role) {
      if (typeof prev.content === 'string' && typeof normalizedContent === 'string') {
        prev.content = `${prev.content}\n${normalizedContent}`;
      } else {
        const prevArr: GroqContentPart[] =
          typeof prev.content === 'string'
            ? [{ type: 'text', text: prev.content }]
            : (prev.content ?? []);
        const nextArr: GroqContentPart[] =
          typeof normalizedContent === 'string'
            ? [{ type: 'text', text: normalizedContent }]
            : normalizedContent;
        prev.content = [...prevArr, ...nextArr];
      }
    } else {
      messages.push({ role: turn.role, content: normalizedContent });
    }
  }

  return messages;
}

export class GroqProvider implements AIProvider {
  private readonly keys: string[];
  private readonly baseUrl: string;
  private readonly models: string[];
  private readonly maxFunctionTurns: number;
  private readonly fetchFn: typeof fetch;

  private readonly globalCooldownUntil = new Map<string, number>();
  private readonly modelCooldownUntil = new Map<string, number>();
  private rrIndex = 0;

  constructor(apiKeys: string[], options: GroqProviderOptions = {}) {
    this.keys = apiKeys.map((k) => k.trim()).filter(Boolean);
    this.baseUrl = (options.baseUrl ?? env.groqBaseUrl).replace(/\/+$/, '');
    this.models = options.models?.filter(Boolean) ?? env.groqFallbackModels;
    this.maxFunctionTurns = options.maxFunctionTurns ?? env.maxFunctionTurns ?? MAX_FUNCTION_TURNS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private isKeyHealthy(key: string, model: string, now = Date.now()): boolean {
    const gUntil = this.globalCooldownUntil.get(key);
    if (gUntil) {
      if (now < gUntil) return false;
      this.globalCooldownUntil.delete(key);
    }
    const mk = `${key}::${model}`;
    const mUntil = this.modelCooldownUntil.get(mk);
    if (mUntil) {
      if (now < mUntil) return false;
      this.modelCooldownUntil.delete(mk);
    }
    return true;
  }

  private getHealthyKeys(model: string): string[] {
    if (this.keys.length === 0) return [];
    const len = this.keys.length;
    const start = this.rrIndex % len;
    this.rrIndex = (this.rrIndex + 1) % len;
    const now = Date.now();
    const out: string[] = [];
    for (let i = 0; i < len; i += 1) {
      const k = this.keys[(start + i) % len]!;
      if (this.isKeyHealthy(k, model, now)) {
        out.push(k);
      }
    }
    return out;
  }

  private async transcribeAudio(
    apiKey: string,
    mimeType: string,
    base64Data: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    try {
      const buffer = Buffer.from(base64Data, 'base64');
      const ext = extFromAudioMime(mimeType);
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType }), `audio.${ext}`);
      form.append('model', WHISPER_MODEL);
      form.append('response_format', 'json');

      const resp = await this.fetchFn(`${this.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal,
      });
      if (!resp.ok) {
        logger.warn({ status: resp.status }, 'Groq Whisper transcription failed');
        return null;
      }
      const data = (await resp.json()) as { text?: string };
      return data.text?.trim() || null;
    } catch (err) {
      if (isAbortError(err)) throw err;
      logger.warn({ err }, 'Groq Whisper transcription error');
      return null;
    }
  }

  private async prepareAudioTranscripts(
    apiKey: string,
    history: AIMessage[],
    currentParts: AIPart[],
    signal?: AbortSignal,
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const allParts: AIPart[] = [
      ...history.flatMap((m) => m.parts),
      ...currentParts,
    ];
    for (const part of allParts) {
      if (part.inlineData?.mimeType.startsWith('audio/')) {
        const key = part.inlineData.data.slice(0, 64);
        if (map.has(key)) continue;
        const text = await this.transcribeAudio(
          apiKey,
          part.inlineData.mimeType,
          part.inlineData.data,
          signal,
        );
        if (text) {
          map.set(key, text);
        }
      }
    }
    return map;
  }

  private async callChatCompletions(
    apiKey: string,
    modelName: string,
    messages: GroqMessage[],
    tools: GroqToolDeclaration[],
    temperature: number,
    signal?: AbortSignal,
  ): Promise<GroqChatResponse> {
    const body: Record<string, unknown> = {
      model: modelName,
      messages,
      temperature,
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }

    const resp = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });

    const text = await resp.text();
    let parsed: GroqChatResponse = {};
    try {
      parsed = JSON.parse(text) as GroqChatResponse;
    } catch {
      // Non-JSON error response
    }

    if (!resp.ok) {
      const errMsg = parsed.error?.message ?? text.slice(0, 300) ?? `HTTP ${resp.status}`;
      const retryAfterMs =
        resp.status === 429
          ? parseRetryAfterMs(resp.headers.get('retry-after'), errMsg, 60_000)
          : undefined;
      throw new GroqHttpError(resp.status, errMsg, parsed.error?.code, retryAfterMs);
    }

    return parsed;
  }

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    const modelsToTry = this.models.length > 0 ? this.models : ['qwen/qwen3.8-27b'];
    const primaryModel = modelsToTry[0]!;

    if (this.keys.length === 0) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'invalid_keys',
        errorMessage: 'Không có Groq API key khả dụng.',
      };
    }

    let lastStatus: number | null = null;
    let lastErrorMsg = '';
    let skippedDueToCooldown = false;
    let audioTranscripts: Map<string, string> | undefined;

    for (const modelName of modelsToTry) {
      const candidates = this.getHealthyKeys(modelName);
      if (candidates.length === 0) {
        skippedDueToCooldown = true;
        continue;
      }

      let model503Retries = 0;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const apiKey = candidates[idx]!;
        if (options.signal?.aborted) {
          return { text: '', modelUsed: modelName, error: 'aborted' };
        }

        try {
          if (!audioTranscripts) {
            audioTranscripts = await this.prepareAudioTranscripts(
              apiKey,
              options.history,
              options.currentParts,
              options.signal,
            );
          }

          const text = await this.runTurnLoop(apiKey, modelName, options, audioTranscripts);
          return { text, modelUsed: modelName };
        } catch (err) {
          if (options.signal?.aborted || isAbortError(err)) {
            return { text: '', modelUsed: modelName, error: 'aborted' };
          }

          const status = err instanceof GroqHttpError ? err.status : null;
          const code = err instanceof GroqHttpError ? err.code : undefined;
          lastStatus = status;
          lastErrorMsg = err instanceof Error ? err.message : String(err);

          if (status === 503 || status === 502 || status === 500) {
            if (model503Retries < 2) {
              model503Retries += 1;
              await new Promise((r) => setTimeout(r, 500 * model503Retries));
              idx -= 1;
              continue;
            }
            break;
          }

          if (status === 401 || status === 403 || code === 'invalid_api_key') {
            this.globalCooldownUntil.set(apiKey, Date.now() + 300_000);
            continue;
          }

          if (status === 429) {
            const cooldownMs =
              err instanceof GroqHttpError && err.retryAfterMs ? err.retryAfterMs : 60_000;
            this.modelCooldownUntil.set(`${apiKey}::${modelName}`, Date.now() + cooldownMs);
            continue;
          }

          if (
            status === 404 ||
            code === 'model_not_found' ||
            code === 'model_decommissioned' ||
            (status === 400 && code === 'tool_use_failed')
          ) {
            break;
          }

          logger.error({ err, status, code, model: modelName }, 'Groq fallback request failed');
          return {
            text: '',
            modelUsed: modelName,
            error: 'unknown',
            errorMessage: lastErrorMsg,
          };
        }
      }
    }

    if (lastStatus === 429 || (lastStatus === null && skippedDueToCooldown)) {
      return {
        text: '',
        modelUsed: primaryModel,
        error: 'rate_limit',
        errorMessage: lastErrorMsg || 'All Groq fallback models are temporarily in rate-limit cooldown.',
      };
    }
    if (lastStatus === 503 || lastStatus === 502 || lastStatus === 500) {
      return { text: '', modelUsed: primaryModel, error: 'overloaded', errorMessage: lastErrorMsg };
    }
    if (lastStatus === 401 || lastStatus === 403) {
      return { text: '', modelUsed: primaryModel, error: 'invalid_keys', errorMessage: lastErrorMsg };
    }
    return { text: '', modelUsed: primaryModel, error: 'unknown', errorMessage: lastErrorMsg };
  }

  private async runTurnLoop(
    apiKey: string,
    modelName: string,
    options: AIGenerateOptions,
    audioTranscripts: Map<string, string>,
  ): Promise<string> {
    const allowVision = isVisionCapableGroqModel(modelName);
    const workingMessages = buildGroqMessages(
      options.systemPrompt,
      options.history,
      options.currentParts,
      { allowVision, audioTranscripts },
    );

    const temperature = options.temperature ?? 0.9;

    for (let turn = 0; turn < this.maxFunctionTurns; turn += 1) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const decls = options.getTools ? options.getTools() : [];
      const groqTools = toGroqTools(decls);

      let response: GroqChatResponse;
      try {
        response = await this.callChatCompletions(
          apiKey,
          modelName,
          workingMessages,
          groqTools,
          temperature,
          options.signal,
        );
      } catch (err) {
        if (err instanceof GroqHttpError && err.status === 400 && err.code === 'tool_use_failed' && groqTools.length > 0) {
          logger.warn({ model: modelName }, 'Groq tool_use_failed — retrying turn without tools');
          response = await this.callChatCompletions(
            apiKey,
            modelName,
            workingMessages,
            [],
            temperature,
            options.signal,
          );
        } else {
          throw err;
        }
      }

      const msg = response.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls ?? [];

      if (toolCalls.length > 0 && options.onToolCall) {
        workingMessages.push({
          role: 'assistant',
          content: msg?.content ?? null,
          tool_calls: toolCalls,
        });

        for (const tc of toolCalls) {
          const toolName = tc.function?.name ?? 'unknown';
          const toolArgs = parseToolArgs(tc.function?.arguments ?? '{}');
          let resultText: string;
          try {
            resultText = await options.onToolCall(toolName, toolArgs);
          } catch (err) {
            resultText = JSON.stringify({
              error: err instanceof Error ? err.message : 'Tool execution error',
            });
          }

          workingMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: resultText,
          });
        }
        continue;
      }

      return stripReasoningTags(msg?.content ?? '');
    }

    return 'Hmph... mình suy nghĩ hơi lâu quá số lượt rồi, cậu hỏi gọn lại một chút được không?';
  }
}
