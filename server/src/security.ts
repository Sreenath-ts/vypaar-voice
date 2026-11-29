import type { NextFunction, Request, Response } from "express";

// Production hardening without extra dependencies: security headers and a per-IP login limit.

/** Basic browser security headers. The microphone needs HTTPS in production (set up in the proxy). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), geolocation=(), payment=(), microphone=(self)");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "media-src 'self' data: blob:",
      "connect-src 'self' https://cdn.jsdelivr.net",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  next();
}

type Window = { hits: number[] };

/**
 * Allows at most `max` requests per IP in each `windowMs`. In memory, so it resets on restart; fine
 * for a single-server pilot. Login is the target: it is the only place a PIN can be guessed.
 */
export function rateLimit(max: number, windowMs: number) {
  const buckets = new Map<string, Window>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const bucket = buckets.get(key) ?? { hits: [] };
    bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
    if (bucket.hits.length >= max) {
      const retryAfter = Math.ceil((bucket.hits[0]! + windowMs - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ error: "too_many_requests", retryAfterSeconds: retryAfter });
      return;
    }
    bucket.hits.push(now);
    buckets.set(key, bucket);
    next();
  };
}
