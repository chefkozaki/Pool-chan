import { KEY_COOLDOWN_MS } from '../config/constants.js';

export interface KeyCandidate {
  key: string;
  source: 'byok' | 'global';
}

export class KeyPool {
  private readonly cooldownUntil = new Map<string, number>();
  private globalIndex = 0;

  constructor(private readonly globalKeys: string[]) {}

  markUnhealthy(key: string, cooldownMs = KEY_COOLDOWN_MS): void {
    this.cooldownUntil.set(key, Date.now() + cooldownMs);
  }

  isHealthy(key: string, now = Date.now()): boolean {
    const until = this.cooldownUntil.get(key);
    if (!until) return true;
    if (now >= until) {
      this.cooldownUntil.delete(key);
      return true;
    }
    return false;
  }

  getOrderedCandidates(userKeys: string[] = []): KeyCandidate[] {
    const now = Date.now();
    const candidates: KeyCandidate[] = [];
    const seen = new Set<string>();

    const pushCandidate = (key: string, source: 'byok' | 'global') => {
      if (!key || seen.has(key)) return;
      seen.add(key);
      candidates.push({ key, source });
    };

    // Prefer user's BYOK keys first, healthy ones first
    const healthyUser = userKeys.filter((k) => this.isHealthy(k, now));
    const cooledUser = userKeys.filter((k) => !this.isHealthy(k, now));
    for (const k of healthyUser) pushCandidate(k, 'byok');

    // Rotate global keys for load balancing
    if (this.globalKeys.length > 0) {
      const len = this.globalKeys.length;
      const start = this.globalIndex % len;
      this.globalIndex = (this.globalIndex + 1) % len;

      const rotated: string[] = [];
      for (let i = 0; i < len; i += 1) {
        const k = this.globalKeys[(start + i) % len];
        if (k) rotated.push(k);
      }

      for (const k of rotated.filter((x) => this.isHealthy(x, now))) {
        pushCandidate(k, 'global');
      }
      for (const k of cooledUser) pushCandidate(k, 'byok');
      for (const k of rotated.filter((x) => !this.isHealthy(x, now))) {
        pushCandidate(k, 'global');
      }
    } else {
      for (const k of cooledUser) pushCandidate(k, 'byok');
    }

    return candidates;
  }
}
