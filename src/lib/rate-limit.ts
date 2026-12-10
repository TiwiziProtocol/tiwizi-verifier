// Fixed-window limiter and concurrency gate protecting the server-side verifier token from abuse.
// In-memory by design: one instance per process, no shared state, nothing persisted.
export class FixedWindowLimiter {
  private windowStart = 0;
  private readonly counts = new Map<string, number>();
  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 4096,
  ) {}

  consume(
    key: string,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.counts.clear();
    }
    // Bound memory: an attacker rotating keys falls into one shared overflow bucket.
    const bucket =
      this.counts.has(key) || this.counts.size < this.maxKeys
        ? key
        : "*overflow*";
    const used = (this.counts.get(bucket) ?? 0) + 1;
    this.counts.set(bucket, used);
    return {
      allowed: used <= this.limit,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((this.windowStart + this.windowMs - now) / 1000),
      ),
    };
  }
}

export class ConcurrencyGate {
  private active = 0;
  constructor(private readonly max: number) {}
  tryEnter(): (() => void) | null {
    if (this.active >= this.max) return null;
    this.active++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active--;
      }
    };
  }
}
