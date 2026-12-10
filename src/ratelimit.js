// Simple in-memory rate limiting for sign-in related endpoints (no dependencies).
// Counts attempts per key (e.g. IP + username) within a time window.

class Limiter {
  /** @param {{ max: number, windowMs: number }} opts */
  constructor({ max, windowMs }) {
    this.max = max; this.windowMs = windowMs; this.hits = new Map();
    setInterval(() => { const now = Date.now(); for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k); }, 60000).unref();
  }
  /** Is this key currently blocked? Returns seconds until it may try again (0 = allowed). */
  blockedFor(key, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.resetAt <= now) return 0;
    return h.count >= this.max ? Math.ceil((h.resetAt - now) / 1000) : 0;
  }
  /** Record an attempt. */
  hit(key, now = Date.now()) {
    let h = this.hits.get(key);
    if (!h || h.resetAt <= now) { h = { count: 0, resetAt: now + this.windowMs }; this.hits.set(key, h); }
    h.count++;
  }
  /** Forget a key (e.g. after a successful login). */
  reset(key) { this.hits.delete(key); }
}

const minutes = secs => `${Math.max(1, Math.ceil(secs / 60))} minute${Math.ceil(secs / 60) === 1 ? '' : 's'}`;

module.exports = { Limiter, minutes };
