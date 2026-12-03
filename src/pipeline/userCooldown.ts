export class UserCooldownTracker {
  private readonly nextAllowedAt = new Map<string, number>();

  constructor(
    private readonly cooldownMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  getWaitMs(userId: string): number {
    if (this.cooldownMs <= 0) return 0;
    const until = this.nextAllowedAt.get(userId);
    if (!until) return 0;
    const wait = until - this.now();
    if (wait <= 0) {
      this.nextAllowedAt.delete(userId);
      return 0;
    }
    return wait;
  }

  markUsed(userId: string): void {
    if (this.cooldownMs <= 0) return;
    const current = this.now();
    if (this.nextAllowedAt.size > 500) {
      for (const [id, until] of this.nextAllowedAt.entries()) {
        if (until <= current) {
          this.nextAllowedAt.delete(id);
        }
      }
    }
    this.nextAllowedAt.set(userId, current + this.cooldownMs);
  }

  reset(userId?: string): void {
    if (userId) {
      this.nextAllowedAt.delete(userId);
    } else {
      this.nextAllowedAt.clear();
    }
  }
}
