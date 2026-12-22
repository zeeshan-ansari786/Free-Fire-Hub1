import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { config } from "./config";

/** Assign/propagate a request id for logs and error responses. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-request-id");
  req.requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming)
    ? incoming : crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
}

/** Baseline security headers on every API response (no helmet dependency). */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  const isApi = req.path.startsWith("/api/");
  res.setHeader("Content-Security-Policy", isApi
    ? "default-src 'none'; frame-ancestors 'none'; sandbox"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (config.cookieSecure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

/**
 * Credentialed CORS allowlist. Only exact origins from CORS_ORIGINS are
 * reflected; same-origin requests need no CORS at all. Arbitrary origins
 * are never reflected (the previous `origin: true` behaviour is gone).
 */
export function corsOrigin(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void): void {
  if (!origin) return callback(null, true); // non-browser / same-origin
  callback(null, config.corsOrigins.includes(origin));
}

function originAllowed(req: Request): boolean {
  const origin = req.header("origin");
  const referer = req.header("referer");
  const host = req.header("host");
  const candidate = origin ?? referer;
  if (!candidate) return true; // non-browser client; SameSite cookie still applies
  try {
    const url = new URL(candidate);
    if (host && url.host === host) return true; // same-origin
    return config.corsOrigins.includes(url.origin);
  } catch {
    return false;
  }
}

/**
 * CSRF defence for cookie-authenticated writes, layered:
 * 1. Session cookie is SameSite=Lax by default (Strict/None configurable),
 *    so cross-site POSTs do not carry it in modern browsers.
 * 2. Origin/Referer must be same-origin or in the CORS allowlist.
 * 3. Optional double-submit token: GET /api/auth/csrf-token issues a token
 *    (session + readable cookie); set CSRF_TOKEN_REQUIRED=true to require
 *    the X-CSRF-Token header on every mutating request. The frontend must
 *    fetch and send it before enabling that flag.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!originAllowed(req)) {
    res.status(403).json({ error: "Cross-site request blocked", code: "CSRF_BLOCKED", requestId: req.requestId });
    return;
  }
  if (config.csrfTokenRequired) {
    const header = req.header("x-csrf-token") ?? "";
    const expected = req.session?.csrfToken ?? "";
    const ok = expected.length > 0 && header.length === expected.length
      && crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
    if (!ok) {
      res.status(403).json({ error: "Missing or invalid CSRF token", code: "CSRF_BLOCKED", requestId: req.requestId });
      return;
    }
  }
  next();
}

export function issueCsrfToken(req: Request, res: Response): string {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  res.cookie("csrf_token", req.session.csrfToken, {
    httpOnly: false, // double-submit: frontend JS reads and echoes it
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    maxAge: config.sessionMaxAgeMs,
    path: "/",
  });
  return req.session.csrfToken;
}

interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();

/**
 * Fixed-window in-memory rate limiter (per process; put a shared limiter at
 * the edge when running multiple instances). Keyed by IP + bucket name, or
 * by a caller-supplied key (e.g. email) for auth endpoints.
 */
export function rateLimit(opts: { name: string; limit: number; windowMs: number; keyFn?: (req: Request) => string }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!config.rateLimitEnabled) return next();
    const now = Date.now();
    const key = `${opts.name}:${opts.keyFn ? opts.keyFn(req) : req.ip ?? "unknown"}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
      if (buckets.size > 50_000) { // opportunistic cleanup
        for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
      }
    }
    bucket.count += 1;
    res.setHeader("RateLimit-Limit", String(opts.limit));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, opts.limit - bucket.count)));
    res.setHeader("RateLimit-Reset", String(Math.ceil((bucket.resetAt - now) / 1000)));
    if (bucket.count > opts.limit) {
      res.status(429).json({
        error: "Too many requests. Please wait and try again.",
        code: "RATE_LIMITED",
        retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
        requestId: req.requestId,
      });
      return;
    }
    next();
  };
}

export const authRateLimit = rateLimit({ name: "auth", limit: 20, windowMs: 15 * 60_000 });
export const otpRateLimit = rateLimit({ name: "otp", limit: 10, windowMs: 15 * 60_000 });
export const writeRateLimit = rateLimit({ name: "write", limit: 120, windowMs: 60_000 });
export const moneyRateLimit = rateLimit({ name: "money", limit: 20, windowMs: 60_000 });
