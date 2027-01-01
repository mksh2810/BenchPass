import type { NextFunction, Request, Response } from "express";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Rejects state-changing requests whose Origin header is not in the allowlist.
 */
export function createOriginCheck(
  allowedOrigins: readonly string[],
): (req: Request, res: Response, next: NextFunction) => void {
  const allowedSet = new Set(allowedOrigins);

  return (req, res, next) => {
    if (!STATE_CHANGING_METHODS.has(req.method)) {
      next();
      return;
    }

    const origin = req.headers.origin;
    if (typeof origin === "string" && !allowedSet.has(origin)) {
      res.status(403).json({ error: "forbidden_origin" });
      return;
    }

    next();
  };
}

export interface RateLimitOptions {
  readonly windowMs: number;
  readonly max: number;
  readonly now: () => number;
}

/**
 * In-memory sliding-window rate limiter keyed by client IP.
 */
export function createRateLimiter(
  options: RateLimitOptions,
): (req: Request, res: Response, next: NextFunction) => void {
  const hitsByKey = new Map<string, number[]>();

  return (req, res, next) => {
    const currentTime = options.now();
    const windowStart = currentTime - options.windowMs;
    const key = req.ip ?? "local";

    const existing = hitsByKey.get(key) ?? [];
    const recent = existing.filter((timestamp) => timestamp > windowStart);

    if (recent.length >= options.max) {
      hitsByKey.set(key, recent);
      const oldest = recent[0] ?? currentTime;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - currentTime) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({ error: "rate_limited" });
      return;
    }

    recent.push(currentTime);
    hitsByKey.set(key, recent);
    next();
  };
}
