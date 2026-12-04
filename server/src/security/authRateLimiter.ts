/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Authentication Endpoint Brute-Force & Abuse Rate Limiter
 * Enforces sliding-window per-IP and per-account/invite limits with `Retry-After` guidance.
 */

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export class SlidingWindowAuthRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxBuckets = 5000;

  constructor(private readonly nowMsProvider: () => number = () => Date.now()) {}

  private pruneExpired(timestamps: number[], windowStartMs: number): number[] {
    let firstValidIdx = 0;
    while (firstValidIdx < timestamps.length && timestamps[firstValidIdx] <= windowStartMs) {
      firstValidIdx++;
    }
    return firstValidIdx > 0 ? timestamps.slice(firstValidIdx) : timestamps;
  }

  private sweepIfOversized(nowMs: number, maxWindowMs: number): void {
    if (this.buckets.size <= this.maxBuckets) return;
    const cutoff = nowMs - maxWindowMs;
    for (const [key, list] of this.buckets.entries()) {
      const pruned = this.pruneExpired(list, cutoff);
      if (pruned.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, pruned);
      }
      if (this.buckets.size <= this.maxBuckets) break;
    }
  }

  checkOnly(bucketKey: string, maxAttempts: number, windowMs: number): RateLimitCheckResult {
    const nowMs = this.nowMsProvider();
    const windowStart = nowMs - windowMs;
    const existing = this.buckets.get(bucketKey);
    if (!existing || existing.length === 0) {
      return { allowed: true, retryAfterSec: 0, remaining: maxAttempts };
    }
    const active = this.pruneExpired(existing, windowStart);
    if (active.length === 0) {
      this.buckets.delete(bucketKey);
      return { allowed: true, retryAfterSec: 0, remaining: maxAttempts };
    }
    this.buckets.set(bucketKey, active);

    if (active.length >= maxAttempts) {
      const oldestMs = active[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldestMs + windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }
    return { allowed: true, retryAfterSec: 0, remaining: maxAttempts - active.length };
  }

  recordAttempt(bucketKey: string, windowMs: number): void {
    const nowMs = this.nowMsProvider();
    this.sweepIfOversized(nowMs, windowMs);
    const windowStart = nowMs - windowMs;
    const active = this.pruneExpired(this.buckets.get(bucketKey) ?? [], windowStart);
    active.push(nowMs);
    this.buckets.set(bucketKey, active);
  }

  checkAndConsume(bucketKey: string, maxAttempts: number, windowMs: number): RateLimitCheckResult {
    const status = this.checkOnly(bucketKey, maxAttempts, windowMs);
    if (!status.allowed) {
      return status;
    }
    this.recordAttempt(bucketKey, windowMs);
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, status.remaining - 1),
    };
  }

  reset(bucketKey: string): void {
    this.buckets.delete(bucketKey);
  }
}

export const AUTH_RATE_LIMITS = {
  WINDOW_MS: 15 * 60 * 1000,
  LOGIN_MAX_PER_IP: 25,
  LOGIN_MAX_FAILED_PER_EMAIL: 8,
  REGISTER_INVITE_MAX_PER_IP: 15,
  REGISTER_INVITE_MAX_PER_INVITE: 10,
  CHANGE_PASSWORD_MAX_PER_IP: 20,
  CHANGE_PASSWORD_MAX_PER_UID: 8,
} as const;

export function extractNormalizedClientIp(req: {
  clientIp?: string;
  headers?: Record<string, string | undefined>;
}): string {
  if (typeof req.clientIp === 'string' && req.clientIp.trim()) {
    return req.clientIp.trim().slice(0, 128);
  }
  const xff = req.headers?.['x-forwarded-for'] ?? req.headers?.['X-Forwarded-For'];
  if (typeof xff === 'string' && xff.trim()) {
    const firstHop = xff.split(',')[0]?.trim();
    if (firstHop) return firstHop.slice(0, 128);
  }
  return 'unknown';
}
