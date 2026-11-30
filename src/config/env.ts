import 'dotenv/config';
import { z } from 'zod';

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

const rawEnvSchema = z.object({
  DISCORD_TOKEN: z.string().default(''),
  DISCORD_CLIENT_ID: z.string().default(''),
  DISCORD_GUILD_IDS: z.string().optional(),
  DISCORD_GUILD_ID: z.string().optional(),
  COMMAND_DEPLOY_SCOPE: z.enum(['guild', 'global']).default('guild'),
  GROQ_API_KEYS: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  DEFAULT_MODEL: z.string().default('qwen/qwen3.8-27b'),
  FALLBACK_MODEL: z.string().default('openai/gpt-oss-120b,openai/gpt-oss-20b'),
  ADMIN_IDS: z.string().optional(),
  APIKEY_ENCRYPT_SECRET: z.string().default(''),
  FREE_TIER_DAILY_LIMIT: z.coerce.number().int().min(0).default(0),
  INFLIGHT_DELAY_MS: z.coerce.number().int().min(0).default(4000),
  HISTORY_LIMIT: z.coerce.number().int().min(1).max(50).default(12),
  TIMEZONE: z.string().default('Asia/Ho_Chi_Minh'),
  TENOR_API_KEY: z.string().default(''),
  GIPHY_API_KEY: z.string().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_PATH: z.string().default('data/poolchan.db'),
  CONTEXT_FILE_PATH: z.string().default('context.md'),
});

export interface AppConfig {
  discordToken: string;
  discordClientId: string;
  discordGuildIds: string[];
  commandDeployScope: 'guild' | 'global';
  groqApiKeys: string[];
  groqBaseUrl: string;
  defaultModel: string;
  fallbackModel: string;
  fallbackModels: string[];
  adminIds: Set<string>;
  apiKeyEncryptSecret: string;
  freeTierDailyLimit: number;
  inflightDelayMs: number;
  historyLimit: number;
  timezone: string;
  tenorApiKey: string;
  giphyApiKey: string;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  databasePath: string;
  contextFilePath: string;
}

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = rawEnvSchema.parse(source);
  const fromKeys = parseStringList(parsed.GROQ_API_KEYS);
  const groqKeys = fromKeys.length > 0 ? fromKeys : parseStringList(parsed.GROQ_API_KEY);
  const adminIds = new Set(parseStringList(parsed.ADMIN_IDS));

  const fallbackModels = parseStringList(parsed.FALLBACK_MODEL);
  const defaultFallback = fallbackModels[0] ?? 'openai/gpt-oss-120b';
  const fromGuildIds = parseStringList(parsed.DISCORD_GUILD_IDS);
  const discordGuildIds =
    fromGuildIds.length > 0 ? fromGuildIds : parseStringList(parsed.DISCORD_GUILD_ID);

  return {
    discordToken: parsed.DISCORD_TOKEN.trim(),
    discordClientId: parsed.DISCORD_CLIENT_ID.trim(),
    discordGuildIds,
    commandDeployScope: parsed.COMMAND_DEPLOY_SCOPE,
    groqApiKeys: groqKeys,
    groqBaseUrl: parsed.GROQ_BASE_URL.trim() || 'https://api.groq.com/openai/v1',
    defaultModel: parsed.DEFAULT_MODEL.trim() || 'qwen/qwen3.8-27b',
    fallbackModel: defaultFallback,
    fallbackModels: fallbackModels.length > 0 ? fallbackModels : [defaultFallback],
    adminIds,
    apiKeyEncryptSecret: parsed.APIKEY_ENCRYPT_SECRET.trim(),
    freeTierDailyLimit: parsed.FREE_TIER_DAILY_LIMIT,
    inflightDelayMs: parsed.INFLIGHT_DELAY_MS,
    historyLimit: parsed.HISTORY_LIMIT,
    timezone: parsed.TIMEZONE.trim() || 'Asia/Ho_Chi_Minh',
    tenorApiKey: parsed.TENOR_API_KEY.trim(),
    giphyApiKey: parsed.GIPHY_API_KEY.trim(),
    logLevel: parsed.LOG_LEVEL,
    databasePath: parsed.DATABASE_PATH.trim() || 'data/poolchan.db',
    contextFilePath: parsed.CONTEXT_FILE_PATH.trim() || 'context.md',
  };
}

export function assertBotCredentials(cfg: AppConfig): void {
  if (!cfg.discordToken) {
    throw new Error('Missing DISCORD_TOKEN in environment.');
  }
  if (!cfg.discordClientId) {
    throw new Error('Missing DISCORD_CLIENT_ID in environment.');
  }
  if (cfg.groqApiKeys.length === 0) {
    throw new Error('Missing GROQ_API_KEYS (or GROQ_API_KEY) in environment.');
  }
}

export const env = loadConfig();
