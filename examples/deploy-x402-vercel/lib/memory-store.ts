import type { X402GuardStore } from "nirium";

/**
 * Remembers used payments and request counts in this process only.
 *
 * Vercel may run several copies of your function, and each has its own memory. A
 * payment used in one copy is unknown to the others, so this is for trying the
 * template. For real use, set up Upstash: see the README.
 */
export function createMemoryStore(): X402GuardStore {
  const claims = new Map<string, number>();
  const hits = new Map<string, number[]>();

  return {
    async claimOnce(key, ttlMs) {
      const now = Date.now();
      for (const [used, expires] of claims) if (expires <= now) claims.delete(used);
      if (claims.has(key)) return false;
      claims.set(key, now + ttlMs);
      return true;
    },
    async release(key) {
      claims.delete(key);
    },
    async slidingWindowHit(key, windowMs) {
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter((time) => time > now - windowMs);
      recent.push(now);
      hits.set(key, recent);
      return recent.length;
    },
  };
}
