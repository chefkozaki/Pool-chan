export const SIZE_LIMITS = {
  image: 20 * 1024 * 1024,
  pdf: 25 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  video: 25 * 1024 * 1024,
  text: 5 * 1024 * 1024,
} as const;

export const MEDIA_CONCURRENCY = 4;
export const MAX_TEXT_LINES = 1500;
export const MAX_IMAGE_DIM = 2048;
export const DISCORD_CHUNK_SIZE = 1990;
export const FILE_FALLBACK_THRESHOLD = 4000;
export const MAX_FUNCTION_TURNS = 5;
export const TOOL_GROUP_TTL = 5;
export const TTL_MESSAGES = TOOL_GROUP_TTL;
export const DEFAULT_HISTORY_LIMIT = 15;
export const DEFAULT_USER_COOLDOWN_MS = 4000;
export const DEFAULT_MODEL_503_RETRIES = 3;
export const UNSTICK_503_THRESHOLD = 6;
export const TPM_TRIM_FUNCTION_RESPONSE_CHARS = 300;
export const TPM_TRIM_TEXT_EDGE_CHARS = 150;
export const MAX_TPM_STRIPS = 20;
export const HISTORY_MEDIA_MESSAGES_LIMIT = 3;
export const MAX_HISTORY_PER_USER = 1000;
export const KEY_COOLDOWN_MS = 60_000;
export const SCHEDULER_POLL_MS = 10_000;
export const SCHEDULER_MAX_RETRIES = 5;
export const MAX_TRAINING_CONTEXT_CHARS = 12_000;
export const CONTEXT_CACHE_TTL_MS = 5_000;

export const EMOTIONS = [
  'joy',
  'warmth',
  'excitement',
  'sadness',
  'anger',
  'anxiety',
  'surprise',
  'fatigue',
  'curiosity',
] as const;

export type EmotionName = (typeof EMOTIONS)[number];

export const EMO_BASELINE: Record<EmotionName, number> = {
  joy: 0.2,
  warmth: 0.25,
  excitement: 0.1,
  sadness: 0.05,
  anger: 0.08,
  anxiety: 0.06,
  surprise: 0.0,
  fatigue: 0.05,
  curiosity: 0.22,
};

// Half-life in seconds for exponential decay toward baseline
export const EMO_HALFLIFE_SEC: Record<EmotionName, number> = {
  joy: 40 * 60,
  warmth: 90 * 60,
  excitement: 20 * 60,
  sadness: 90 * 60,
  anger: 35 * 60,
  anxiety: 45 * 60,
  surprise: 60,
  fatigue: 120 * 60,
  curiosity: 30 * 60,
};

export const VALENCE_WEIGHTS: Record<EmotionName, number> = {
  joy: 1.0,
  warmth: 0.8,
  excitement: 0.5,
  curiosity: 0.2,
  sadness: -1.0,
  anger: -0.9,
  anxiety: -0.5,
  fatigue: -0.2,
  surprise: 0.0,
};

export interface MoodLevel {
  min: number;
  max: number;
  label: string;
  description: string;
}

export const MOOD_LEVELS: MoodLevel[] = [
  { min: -100, max: -55, label: 'angered', description: 'Đang bực bội thật sự, cộc cằn và hay gắt gỏng.' },
  { min: -55, max: -18, label: 'sad', description: 'Hơi buồn và chùng xuống, dù vẫn cố tỏ ra bình thường.' },
  { min: -18, max: 18, label: 'default', description: 'Trạng thái tsundere thường ngày: sắc bén, thẳng thắn, hơi kiêu.' },
  { min: 18, max: 50, label: 'happy', description: 'Tâm trạng vui vẻ, nhiệt tình ngầm dù ngoài miệng vẫn hay càu nhàu.' },
  { min: 50, max: 80, label: 'motivated', description: 'Tràn đầy năng lượng, lanh lợi và rất hăng hái giúp đỡ.' },
  { min: 80, max: 101, label: 'delighted', description: 'Cực kỳ phấn khích và dễ bị trêu đến đỏ mặt.' },
];

export interface BondRank {
  min: number;
  max: number;
  name: string;
  viName: string;
  expMultiplier: number;
}

export const BOND_RANKS: BondRank[] = [
  { min: 0, max: 10, name: 'Stranger', viName: 'Người lạ', expMultiplier: 1.0 },
  { min: 10, max: 25, name: 'Acquaintance', viName: 'Mới quen', expMultiplier: 0.75 },
  { min: 25, max: 45, name: 'Familiar', viName: 'Quen mặt', expMultiplier: 0.55 },
  { min: 45, max: 60, name: 'Companion', viName: 'Bạn đồng hành', expMultiplier: 0.38 },
  { min: 60, max: 75, name: 'Close Friend', viName: 'Thân thiết', expMultiplier: 0.25 },
  { min: 75, max: 90, name: 'Confidant', viName: 'Tri kỷ', expMultiplier: 0.14 },
  { min: 90, max: 100, name: 'Devoted', viName: 'Gắn bó sâu sắc', expMultiplier: 0.07 },
  { min: 100, max: 101, name: 'Max', viName: 'Không thể tách rời', expMultiplier: 0.0 },
];

export const AFFECTION_LIMITS = {
  tickIntervalMs: 30_000,
  sleepAfterSec: 3600,
  wakeWindowSec: 60,
  bondTagMin: -8,
  bondTagMax: 5,
  bondDailyPositiveCap: 15,
  bondNegativeCooldownSec: 300,
  causeMaxAgeSec: 3 * 3600,
  maxRecentCauses: 5,
} as const;
