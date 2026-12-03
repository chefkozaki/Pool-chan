import fs from 'node:fs';
import path from 'node:path';
import { KEY_COOLDOWN_MS } from '../config/constants.js';
import { logger } from '../utils/logger.js';

export interface KeyCandidate {
  key: string;
  index: number;
}

export interface PoolPersistedState {
  date: string;
  rrIndex: number;
  activeModel: string;
  rpdExhaustedByModel: Record<string, number[]>;
  updatedAt: number;
}

export interface KeyPoolOptions {
  defaultModel?: string;
  fallbackModels?: string[];
  stateFile?: string | null;
  now?: () => Date;
}

const DEFAULT_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
];

export function getPacificDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function getMsUntilNextPacificMidnight(now = new Date()): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const secondsIntoDay = (get('hour') % 24) * 3600 + get('minute') * 60 + get('second');
  const remainingSec = Math.max(60, 86400 - secondsIntoDay);
  return remainingSec * 1000;
}

export class KeyPool {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly modelCooldownUntil = new Map<string, number>();

  private readonly defaultModel: string;
  private readonly allowedModels: Set<string>;
  private readonly orderedModels: string[];
  private readonly stateFile: string | null;
  private readonly now: () => Date;

  private state: PoolPersistedState;
  private lastSavedSignature = '';

  constructor(
    private readonly globalKeys: string[],
    options: KeyPoolOptions = {},
  ) {
    this.defaultModel = options.defaultModel?.trim() || 'gemini-3.5-flash-lite';
    const fallbacks = (options.fallbackModels ?? DEFAULT_FALLBACK_MODELS)
      .map((m) => m.trim())
      .filter(Boolean);
    this.orderedModels = Array.from(new Set([this.defaultModel, ...fallbacks]));
    this.allowedModels = new Set(this.orderedModels);
    this.stateFile = options.stateFile === undefined ? null : options.stateFile;
    this.now = options.now ?? (() => new Date());

    const today = getPacificDateKey(this.now());
    this.state = {
      date: today,
      rrIndex: 0,
      activeModel: this.defaultModel,
      rpdExhaustedByModel: {},
      updatedAt: this.now().getTime(),
    };

    this.loadStateFromDisk();
    this.checkMidnightReset();
  }

  private modelKey(key: string, model: string): string {
    return `${key}::${model}`;
  }

  private stateSignature(state: PoolPersistedState): string {
    const rpdPairs = Object.keys(state.rpdExhaustedByModel)
      .sort()
      .map((m) => `${m}:${(state.rpdExhaustedByModel[m] ?? []).join(',')}`)
      .join(';');
    return `${state.date}|${state.rrIndex}|${state.activeModel}|${rpdPairs}`;
  }

  private loadStateFromDisk(): void {
    if (!this.stateFile) return;
    try {
      if (!fs.existsSync(this.stateFile)) return;
      const raw = fs.readFileSync(this.stateFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PoolPersistedState> & { keyIndex?: number };
      if (!parsed || typeof parsed !== 'object') return;

      const today = getPacificDateKey(this.now());
      const loadedDate = typeof parsed.date === 'string' && parsed.date ? parsed.date : today;
      const maxIndex = Math.max(0, this.globalKeys.length - 1);
      const rawIdx = typeof parsed.rrIndex === 'number' ? parsed.rrIndex : parsed.keyIndex;
      const loadedIndex =
        typeof rawIdx === 'number' &&
        Number.isInteger(rawIdx) &&
        rawIdx >= 0 &&
        rawIdx <= maxIndex
          ? rawIdx
          : 0;
      const loadedModel =
        typeof parsed.activeModel === 'string' && this.allowedModels.has(parsed.activeModel)
          ? parsed.activeModel
          : this.defaultModel;

      const rpdMap: Record<string, number[]> = {};
      if (parsed.rpdExhaustedByModel && typeof parsed.rpdExhaustedByModel === 'object') {
        for (const [modelName, indices] of Object.entries(parsed.rpdExhaustedByModel)) {
          if (!Array.isArray(indices) || !modelName) continue;
          const clean = Array.from(
            new Set(
              indices.filter(
                (i): i is number =>
                  typeof i === 'number' &&
                  Number.isInteger(i) &&
                  i >= 0 &&
                  i < this.globalKeys.length,
              ),
            ),
          ).sort((a, b) => a - b);
          if (clean.length > 0) {
            rpdMap[modelName] = clean;
          }
        }
      }

      this.state = {
        date: loadedDate,
        rrIndex: loadedIndex,
        activeModel: loadedModel,
        rpdExhaustedByModel: rpdMap,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : this.now().getTime(),
      };
      this.lastSavedSignature = this.stateSignature(this.state);
    } catch (err) {
      logger.warn({ err, stateFile: this.stateFile }, 'Failed to load Gemini key pool state file');
    }
  }

  private persistState(force = false): void {
    if (!this.stateFile) return;
    const sig = this.stateSignature(this.state);
    if (!force && sig === this.lastSavedSignature) return;

    try {
      const dir = path.dirname(this.stateFile);
      if (dir && dir !== '.') {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.stateFile}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
      fs.renameSync(tmpPath, this.stateFile);
      this.lastSavedSignature = sig;
    } catch (err) {
      logger.warn({ err, stateFile: this.stateFile }, 'Failed to persist Gemini key pool state');
    }
  }

  /**
   * Reset round-robin cursor, active model, RPD-exhausted lists, and cooldowns at 00:00 Pacific Time.
   */
  checkMidnightReset(): boolean {
    const today = getPacificDateKey(this.now());
    if (this.state.date === today) return false;

    const prevDate = this.state.date;
    this.state = {
      date: today,
      rrIndex: 0,
      activeModel: this.defaultModel,
      rpdExhaustedByModel: {},
      updatedAt: this.now().getTime(),
    };
    this.cooldownUntil.clear();
    this.modelCooldownUntil.clear();
    this.persistState(true);
    logger.info(
      { prevDate, today, defaultModel: this.defaultModel },
      'Reset Gemini key pool state for new Pacific day',
    );
    return true;
  }

  getRpdExhaustedIndices(model: string): number[] {
    this.checkMidnightReset();
    return [...(this.state.rpdExhaustedByModel[model] ?? [])];
  }

  private isRpdExhausted(index: number, model?: string): boolean {
    if (!model) return false;
    const list = this.state.rpdExhaustedByModel[model];
    return Boolean(list && list.includes(index));
  }

  private areAllKeysRpdExhausted(model: string): boolean {
    const validIndices: number[] = [];
    for (let i = 0; i < this.globalKeys.length; i += 1) {
      if (this.globalKeys[i]) validIndices.push(i);
    }
    if (validIndices.length === 0) return true;
    const exhausted = new Set(this.state.rpdExhaustedByModel[model] ?? []);
    return validIndices.every((idx) => exhausted.has(idx));
  }

  /**
   * Build cyclic round-robin key order starting from `startIndex`.
   * Keys already marked RPD-exhausted for `model` are skipped until Pacific midnight.
   */
  buildKeyOrder(
    startIndex: number,
    model?: string,
    includeCooled = false,
  ): KeyCandidate[] {
    if (this.globalKeys.length === 0) return [];

    const nowMs = this.now().getTime();
    const len = this.globalKeys.length;
    const safeStart = ((startIndex % len) + len) % len;

    const healthy: KeyCandidate[] = [];
    const cooled: KeyCandidate[] = [];
    const seen = new Set<string>();

    for (let offset = 0; offset < len; offset += 1) {
      const idx = (safeStart + offset) % len;
      const key = this.globalKeys[idx];
      if (!key || seen.has(key)) continue;
      seen.add(key);

      if (this.isRpdExhausted(idx, model)) {
        continue;
      }

      const candidate: KeyCandidate = { key, index: idx };
      if (this.isHealthy(key, model, nowMs)) {
        healthy.push(candidate);
      } else if (includeCooled) {
        cooled.push(candidate);
      }
    }

    return includeCooled ? [...healthy, ...cooled] : healthy;
  }

  markUnhealthy(key: string, cooldownMs = KEY_COOLDOWN_MS, model?: string): void {
    const until = this.now().getTime() + cooldownMs;
    if (model) {
      this.modelCooldownUntil.set(this.modelKey(key, model), until);
    } else {
      this.cooldownUntil.set(key, until);
    }
  }

  markDailyExhausted(key: string, model: string, keyIndex?: number): void {
    this.checkMidnightReset();
    const idx = keyIndex !== undefined ? keyIndex : this.globalKeys.indexOf(key);
    if (idx >= 0 && idx < this.globalKeys.length) {
      const prev = this.state.rpdExhaustedByModel[model] ?? [];
      if (!prev.includes(idx)) {
        this.state.rpdExhaustedByModel[model] = [...prev, idx].sort((a, b) => a - b);
      }
    }

    const msUntilReset = getMsUntilNextPacificMidnight(this.now());
    this.markUnhealthy(key, msUntilReset, model);

    if (this.state.activeModel === model && this.areAllKeysRpdExhausted(model)) {
      const currentIdx = this.orderedModels.indexOf(model);
      for (let i = currentIdx + 1; i < this.orderedModels.length; i += 1) {
        const nextModel = this.orderedModels[i]!;
        if (!this.areAllKeysRpdExhausted(nextModel)) {
          this.state.activeModel = nextModel;
          break;
        }
      }
    }

    this.state.updatedAt = this.now().getTime();
    this.persistState();
  }

  clearModelCooldowns(model: string): void {
    const suffix = `::${model}`;
    for (const k of this.modelCooldownUntil.keys()) {
      if (k.endsWith(suffix)) {
        this.modelCooldownUntil.delete(k);
      }
    }
  }

  isHealthy(key: string, model?: string, nowMs = this.now().getTime()): boolean {
    const idx = this.globalKeys.indexOf(key);
    if (idx >= 0 && this.isRpdExhausted(idx, model)) {
      return false;
    }

    const globalUntil = this.cooldownUntil.get(key);
    if (globalUntil) {
      if (nowMs < globalUntil) return false;
      this.cooldownUntil.delete(key);
    }

    if (model) {
      const mk = this.modelKey(key, model);
      const modelUntil = this.modelCooldownUntil.get(mk);
      if (modelUntil) {
        if (nowMs < modelUntil) return false;
        this.modelCooldownUntil.delete(mk);
      }
    }

    return true;
  }

  hasAnyKeys(): boolean {
    return this.globalKeys.some(Boolean);
  }

  getActiveModel(): string {
    this.checkMidnightReset();
    return this.state.activeModel;
  }

  getModelsToTry(primaryModel?: string): string[] {
    this.checkMidnightReset();
    const baseList = primaryModel
      ? Array.from(new Set([primaryModel, ...this.orderedModels].filter(Boolean)))
      : (() => {
          const activeIdx = this.orderedModels.indexOf(this.state.activeModel);
          return activeIdx >= 0 ? this.orderedModels.slice(activeIdx) : [...this.orderedModels];
        })();

    return baseList.filter((model) => !this.areAllKeysRpdExhausted(model));
  }

  getOrderedCandidates(model?: string, includeCooled = false): KeyCandidate[] {
    this.checkMidnightReset();
    const candidates = this.buildKeyOrder(this.state.rrIndex, model, includeCooled);
    if (candidates.length > 0 && this.globalKeys.length > 0) {
      this.state.rrIndex = (candidates[0]!.index + 1) % this.globalKeys.length;
    }
    return candidates;
  }

  recordSuccess(
    index: number,
    model: string,
    options: { persistModel?: boolean } = {},
  ): void {
    this.checkMidnightReset();
    if (this.globalKeys.length > 0) {
      const safeIdx = ((index % this.globalKeys.length) + this.globalKeys.length) % this.globalKeys.length;
      this.state.rrIndex = (safeIdx + 1) % this.globalKeys.length;
    }
    if (options.persistModel !== false) {
      this.state.activeModel = model;
    }
    this.state.updatedAt = this.now().getTime();
    this.persistState();
  }

  getGlobalState(): Readonly<PoolPersistedState> {
    this.checkMidnightReset();
    return {
      ...this.state,
      rpdExhaustedByModel: Object.fromEntries(
        Object.entries(this.state.rpdExhaustedByModel).map(([k, v]) => [k, [...v]]),
      ),
    };
  }
}
