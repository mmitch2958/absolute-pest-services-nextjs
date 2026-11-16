/**
 * Small in-memory throttle for portal sign-in attempts (STE-540 P6).
 *
 * This is a per-process guard, not a distributed rate limiter: it stops a
 * single client from hammering one account on this instance. A shared limiter
 * belongs to the platform layer and is listed as a remaining gap in the PR.
 */

export interface LoginAttemptTrackerOptions {
  maxAttempts?: number;
  windowMs?: number;
  now?: () => number;
}

export interface LoginAttemptTracker {
  isBlocked(key: string): boolean;
  retryAfterSeconds(key: string): number;
  recordFailure(key: string): void;
  clear(key: string): void;
  size(): number;
}

export function createLoginAttemptTracker(
  options: LoginAttemptTrackerOptions = {},
): LoginAttemptTracker {
  const maxAttempts = options.maxAttempts ?? 5;
  const windowMs = options.windowMs ?? 15 * 60 * 1000;
  const now = options.now ?? Date.now;
  const attempts = new Map<string, number[]>();

  function recent(key: string): number[] {
    const cutoff = now() - windowMs;
    const list = (attempts.get(key) ?? []).filter((at) => at > cutoff);
    if (list.length > 0) {
      attempts.set(key, list);
    } else {
      attempts.delete(key);
    }
    return list;
  }

  function prune(): void {
    if (attempts.size < 1000) return;
    const cutoff = now() - windowMs;
    for (const [key, list] of attempts) {
      if (list.every((at) => at <= cutoff)) attempts.delete(key);
    }
  }

  return {
    isBlocked(key) {
      return recent(key).length >= maxAttempts;
    },
    retryAfterSeconds(key) {
      const list = recent(key);
      if (list.length < maxAttempts) return 0;
      const oldest = list[0];
      return Math.max(1, Math.ceil((oldest + windowMs - now()) / 1000));
    },
    recordFailure(key) {
      prune();
      const list = recent(key);
      list.push(now());
      attempts.set(key, list);
    },
    clear(key) {
      attempts.delete(key);
    },
    size() {
      return attempts.size;
    },
  };
}

export function loginAttemptKey(ip: string, email: string): string {
  return `${ip}|${email}`;
}

export function requestIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return headers.get('x-real-ip')?.trim() || 'unknown';
}
