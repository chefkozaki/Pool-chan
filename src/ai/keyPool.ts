import { KEY_COOLDOWN_MS } from '../config/constants.js';

export interface KeyCandidate {
  key: string;
  source: 'byok' | 'global';
}

export class KeyPool {
  private readonly globalCooldownUntil = new Map<string, number>();
  private readonly modelCooldownUntil = new Map<string, number>();
  private globalIndex = 0;

  constructor(private readonly globalKeys: string[]) {}

  private modelKey(key: string, model: string): string {
    return `${key}::${model}`;
  }

  /**
   * Mark a key unhealthy globally (e.g. invalid key 401/403) or for a specific model (e.g. 429 rate limit).
   */
  markUnhealthy(key: string, cooldownMs = KEY_COOLDOWN_MS, model?: string): void {
    const until = Date.now() + cooldownMs;
    if (model) {
      this.modelCooldownUntil.set(this.modelKey(key, model), until);
    } else {
      this.globalCooldownUntil.set(key, until);
    }
  }

  isHealthy(key: string, model?: string, now = Date.now()): boolean {
    const globalUntil = this.globalCooldownUntil.get(key);
    if (globalUntil) {
      if (now < globalUntil) return false;
      this.globalCooldownUntil.delete(key);
    }

    if (model) {
      const mk = this.modelKey(key, model);
      const modelUntil = this.modelCooldownUntil.get(mk);
      if (modelUntil) {
        if (now < modelUntil) return false;
        this.modelCooldownUntil.delete(mk);
      }
    }

    return true;
  }

  hasAnyKeys(userKeys: string[] = []): boolean {
    return userKeys.some(Boolean) || this.globalKeys.some(Boolean);
  }

  getOrderedCandidates(userKeys: string[] = [], model?: string, includeCooled = true): KeyCandidate[] {
    const now = Date.now();
    const candidates: KeyCandidate[] = [];
    const seen = new Set<string>();

    const pushCandidate = (key: string, source: 'byok' | 'global') => {
      if (!key || seen.has(key)) return;
      seen.add(key);
      candidates.push({ key, source });
    };

    const healthyUser = userKeys.filter((k) => this.isHealthy(k, model, now));
    const cooledUser = userKeys.filter((k) => !this.isHealthy(k, model, now));
    for (const k of healthyUser) pushCandidate(k, 'byok');

    if (this.globalKeys.length > 0) {
      const len = this.globalKeys.length;
      const start = this.globalIndex % len;
      this.globalIndex = (this.globalIndex + 1) % len;

      const rotated: string[] = [];
      for (let i = 0; i < len; i += 1) {
        const k = this.globalKeys[(start + i) % len];
        if (k) rotated.push(k);
      }

      for (const k of rotated.filter((x) => this.isHealthy(x, model, now))) {
        pushCandidate(k, 'global');
      }
      if (includeCooled) {
        for (const k of cooledUser) pushCandidate(k, 'byok');
        for (const k of rotated.filter((x) => !this.isHealthy(x, model, now))) {
          pushCandidate(k, 'global');
        }
      }
    } else if (includeCooled) {
      for (const k of cooledUser) pushCandidate(k, 'byok');
    }

    return candidates;
  }
}
