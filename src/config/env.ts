import 'dotenv/config';
import { z } from 'zod';
import {
  DEFAULT_HISTORY_LIMIT,
  DEFAULT_MODEL_503_RETRIES,
  DEFAULT_USER_COOLDOWN_MS,
  MAX_FUNCTION_TURNS,
} from './constants.js';

function parseStringList(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((v) => String(v).trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
    } catch {
      // Fallback to comma-separated parsing below
    }
  }
  return trimmed
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function parseOptionalBool(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return undefined;
}

const DEFAULT_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_FALLBACK_CHAIN =
  'gemini-3.1-flash-lite,gemini-4-hydrogen,gemma-4-31b-it,gemma-4-26b-a4b-it';
const DEFAULT_GROQ_FALLBACK_CHAIN = 'qwen/qwen3.8-27b,openai/gpt-oss-120b,openai/gpt-oss-20b';

const rawEnvSchema = z.object({
  DISCORD_TOKEN: z.string().default(''),
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_GUILD_IDS: z.string().optional(),
  DISCORD_GUILD_ID: z.string().optional(),
  COMMAND_DEPLOY_SCOPE: z.enum(['guild', 'global']).default('guild'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_API_KEYS: z.string().optional(),
  DEFAULT_MODEL: z.string().default(DEFAULT_PRIMARY_MODEL),
  FALLBACK_MODEL: z.string().default(DEFAULT_FALLBACK_CHAIN),
  STATE_FILE: z.string().default('data/gemini_state.json'),
  THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high']).default('low'),
  INCLUDE_THOUGHT: z.string().optional(),
  DEFAULT_MODEL_503_RETRIES: z.coerce.number().int().min(0).max(10).default(DEFAULT_MODEL_503_RETRIES),
  UNSTICK_ON_503: z.string().optional(),
  MAX_FUNCTION_TURNS: z.coerce.number().int().min(1).max(12).default(MAX_FUNCTION_TURNS),
  GROQ_API_KEY: z.string().optional(),
  GROQ_API_KEYS: z.string().optional(),
  GROQ_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  GROQ_FALLBACK_MODEL: z.string().default(DEFAULT_GROQ_FALLBACK_CHAIN),
  ADMIN_IDS: z.string().optional(),
  USER_COOLDOWN_MS: z.coerce.number().int().min(0).default(DEFAULT_USER_COOLDOWN_MS),
  INFLIGHT_DELAY_MS: z.coerce.number().int().min(0).default(4000),
  HISTORY_LIMIT: z.coerce.number().int().min(1).max(50).default(DEFAULT_HISTORY_LIMIT),
  TIMEZONE: z.string().default('Asia/Ho_Chi_Minh'),
  TENOR_API_KEY: z.string().default(''),
  GIPHY_API_KEY: z.string().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_PATH: z.string().default('data/poolchan.db'),
  CONTEXT_FILE_PATH: z.string().default('context.md'),
  GITHUB_SYNC_ENABLED: z.string().optional(),
  GITHUB_TOKEN: z.string().default(''),
  GITHUB_REPO: z.string().default(''),
  GITHUB_BRANCH: z.string().default('main'),
  GITHUB_SYNC_MODE: z.enum(['auto', 'git', 'api']).default('auto'),
  GITHUB_GIT_AUTHOR_NAME: z.string().default('Pool-chan Bot'),
  GITHUB_GIT_AUTHOR_EMAIL: z.string().default('pool-chan-bot@users.noreply.github.com'),
});

export interface AppConfig {
  discordToken: string;
  discordClientId: string;
  discordGuildIds: string[];
  commandDeployScope: 'guild' | 'global';
  geminiApiKeys: string[];
  defaultModel: string;
  fallbackModel: string;
  fallbackModels: string[];
  stateFile: string;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  includeThought: boolean;
  defaultModel503Retries: number;
  unstickOn503: boolean;
  maxFunctionTurns: number;
  groqApiKeys: string[];
  groqBaseUrl: string;
  groqFallbackModels: string[];
  adminIds: Set<string>;
  userCooldownMs: number;
  inflightDelayMs: number;
  historyLimit: number;
  timezone: string;
  tenorApiKey: string;
  giphyApiKey: string;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  databasePath: string;
  contextFilePath: string;
  githubSyncEnabled: boolean;
  githubToken: string;
  githubRepo: string;
  githubBranch: string;
  githubSyncMode: 'auto' | 'git' | 'api';
  githubGitAuthorName: string;
  githubGitAuthorEmail: string;
}

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = rawEnvSchema.parse(source);
  const fromPrimary = parseStringList(parsed.GEMINI_API_KEY);
  const geminiKeys = fromPrimary.length > 0 ? fromPrimary : parseStringList(parsed.GEMINI_API_KEYS);
  const fromGroqKeys = parseStringList(parsed.GROQ_API_KEYS);
  const groqKeys = fromGroqKeys.length > 0 ? fromGroqKeys : parseStringList(parsed.GROQ_API_KEY);
  const adminIds = new Set(parseStringList(parsed.ADMIN_IDS));

  const fallbackModels = parseStringList(parsed.FALLBACK_MODEL);
  const defaultFallback = fallbackModels[0] ?? 'gemini-3.1-flash-lite';
  const groqFallbackModels = parseStringList(parsed.GROQ_FALLBACK_MODEL);
  const fromGuildIds = parseStringList(parsed.DISCORD_GUILD_IDS);
  const discordGuildIds =
    fromGuildIds.length > 0 ? fromGuildIds : parseStringList(parsed.DISCORD_GUILD_ID);
  const githubToken = parsed.GITHUB_TOKEN.trim();
  const explicitSync = parseOptionalBool(parsed.GITHUB_SYNC_ENABLED);
  const githubSyncEnabled = explicitSync ?? githubToken.length > 0;
  const includeThought = parseOptionalBool(parsed.INCLUDE_THOUGHT) ?? false;
  const unstickOn503 = parseOptionalBool(parsed.UNSTICK_ON_503) ?? true;

  return {
    discordToken: parsed.DISCORD_TOKEN.trim(),
    discordClientId: parsed.DISCORD_CLIENT_ID.trim(),
    discordGuildIds,
    commandDeployScope: parsed.COMMAND_DEPLOY_SCOPE,
    geminiApiKeys: geminiKeys,
    defaultModel: parsed.DEFAULT_MODEL.trim() || DEFAULT_PRIMARY_MODEL,
    fallbackModel: defaultFallback,
    fallbackModels: fallbackModels.length > 0 ? fallbackModels : parseStringList(DEFAULT_FALLBACK_CHAIN),
    stateFile: parsed.STATE_FILE.trim() || 'data/gemini_state.json',
    thinkingLevel: parsed.THINKING_LEVEL,
    includeThought,
    defaultModel503Retries: parsed.DEFAULT_MODEL_503_RETRIES,
    unstickOn503,
    maxFunctionTurns: parsed.MAX_FUNCTION_TURNS,
    groqApiKeys: groqKeys,
    groqBaseUrl: parsed.GROQ_BASE_URL.trim() || 'https://api.groq.com/openai/v1',
    groqFallbackModels:
      groqFallbackModels.length > 0 ? groqFallbackModels : parseStringList(DEFAULT_GROQ_FALLBACK_CHAIN),
    adminIds,
    userCooldownMs: parsed.USER_COOLDOWN_MS,
    inflightDelayMs: parsed.INFLIGHT_DELAY_MS,
    historyLimit: parsed.HISTORY_LIMIT,
    timezone: parsed.TIMEZONE.trim() || 'Asia/Ho_Chi_Minh',
    tenorApiKey: parsed.TENOR_API_KEY.trim(),
    giphyApiKey: parsed.GIPHY_API_KEY.trim(),
    logLevel: parsed.LOG_LEVEL,
    databasePath: parsed.DATABASE_PATH.trim() || 'data/poolchan.db',
    contextFilePath: parsed.CONTEXT_FILE_PATH.trim() || 'context.md',
    githubSyncEnabled,
    githubToken,
    githubRepo: parsed.GITHUB_REPO.trim(),
    githubBranch: parsed.GITHUB_BRANCH.trim() || 'main',
    githubSyncMode: parsed.GITHUB_SYNC_MODE,
    githubGitAuthorName: parsed.GITHUB_GIT_AUTHOR_NAME.trim() || 'Pool-chan Bot',
    githubGitAuthorEmail:
      parsed.GITHUB_GIT_AUTHOR_EMAIL.trim() || 'pool-chan-bot@users.noreply.github.com',
  };
}

export function assertBotCredentials(cfg: AppConfig): void {
  if (!cfg.discordToken) {
    throw new Error('Missing DISCORD_TOKEN in environment.');
  }
  if (!cfg.discordClientId) {
    throw new Error('Missing DISCORD_CLIENT_ID in environment.');
  }
  if (cfg.geminiApiKeys.length === 0 && cfg.groqApiKeys.length === 0) {
    throw new Error('Missing GEMINI_API_KEY (or GROQ_API_KEYS) in environment.');
  }
}

export const env = loadConfig();
