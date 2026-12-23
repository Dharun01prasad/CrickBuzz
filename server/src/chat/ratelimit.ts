import type { Redis } from 'ioredis';

export interface RateResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface RateLimiter {
  hit(key: string): Promise<RateResult>;
}

/** Sliding window: at most `limit` events in any `windowMs`. Denied attempts are not recorded. */
export class MemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limit: number,
    private windowMs: number,
  ) {
    setInterval(() => this.sweep(), 60_000).unref();
  }

  async hit(key: string): Promise<RateResult> {
    const now = Date.now();
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(key, arr);
      return { allowed: false, remaining: 0, retryAfterMs: this.windowMs - (now - arr[0]) };
    }
    arr.push(now);
    this.hits.set(key, arr);
    return { allowed: true, remaining: this.limit - arr.length, retryAfterMs: 0 };
  }

  private sweep() {
    const now = Date.now();
    for (const [k, arr] of this.hits) if (!arr.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

// Atomic sliding window in Redis, shared by every instance.
const LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, 0, (tonumber(oldest[2]) + window) - now}
end
redis.call('ZADD', key, now, now .. '-' .. math.random(1000000))
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, 0}
`;

export class RedisRateLimiter implements RateLimiter {
  constructor(
    private redis: Redis,
    private limit: number,
    private windowMs: number,
  ) {}

  async hit(key: string): Promise<RateResult> {
    const [ok, remaining, retry] = (await this.redis.eval(LUA, 1, `krik:rl:${key}`, Date.now(), this.windowMs, this.limit)) as number[];
    return { allowed: ok === 1, remaining, retryAfterMs: Math.max(0, retry) };
  }
}
