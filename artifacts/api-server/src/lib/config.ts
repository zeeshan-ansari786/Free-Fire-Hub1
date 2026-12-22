import crypto from "crypto";

/**
 * Central environment configuration.
 *
 * Security rules enforced here:
 * - No hardcoded secrets or fallback credentials anywhere.
 * - Production refuses to boot without a strong SESSION_SECRET (>= 32 chars).
 * - Outside production, a missing secret becomes a random per-process secret
 *   (sessions simply do not survive a restart) — never a known literal.
 * - Real-money movement is OFF unless REAL_MONEY_ENABLED=true is set
 *   explicitly. Free/synthetic flows keep working either way.
 */

export const isProduction = process.env.NODE_ENV === "production";
export const isTest = process.env.NODE_ENV === "test";

function boolEnv(name: string, fallback = false): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
}

function intEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

function resolveSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (secret) {
    if (isProduction && secret.length < 32) {
      throw new Error("SESSION_SECRET must be at least 32 characters in production");
    }
    return secret;
  }
  if (isProduction) {
    throw new Error("SESSION_SECRET must be set in production (no fallback secret exists)");
  }
  // Dev/test only: random per-process secret. Explicit and safe — it is not
  // guessable and never shared between processes or deployments.
  return crypto.randomBytes(32).toString("hex");
}

export const config = {
  port: intEnv("PORT", 8080),
  sessionSecret: resolveSessionSecret(),
  sessionMaxAgeMs: intEnv("SESSION_MAX_AGE_MS", 7 * 24 * 60 * 60 * 1000),
  /** Comma-separated exact origins allowed for credentialed CORS. Empty = same-origin only. */
  corsOrigins: (process.env.CORS_ORIGINS ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean),
  cookieSameSite: (process.env.COOKIE_SAME_SITE ?? "lax").toLowerCase() as "lax" | "strict" | "none",
  cookieSecure: boolEnv("COOKIE_SECURE", isProduction),
  /** When true, mutating cookie requests must also send X-CSRF-Token (see security.ts). */
  csrfTokenRequired: boolEnv("CSRF_TOKEN_REQUIRED", false),
  realMoneyEnabled: boolEnv("REAL_MONEY_ENABLED", false),
  minDeposit: intEnv("MIN_DEPOSIT", 30),
  maxDeposit: intEnv("MAX_DEPOSIT", 50_000),
  minWithdrawal: intEnv("MIN_WITHDRAWAL", 100),
  maxWithdrawal: intEnv("MAX_WITHDRAWAL", 50_000),
  otpTtlMs: intEnv("OTP_TTL_MS", 5 * 60 * 1000),
  otpMaxAttempts: intEnv("OTP_MAX_ATTEMPTS", 5),
  otpResendCooldownMs: intEnv("OTP_RESEND_COOLDOWN_MS", 60_000),
  otpMaxResends: intEnv("OTP_MAX_RESENDS", 5),
  /** Dev/test only: include the OTP in the API response. Hard-disabled in production. */
  exposeOtpInResponse: !isProduction && boolEnv("EXPOSE_OTP_IN_RESPONSE", false),
  roomOpenMinutesBefore: intEnv("ROOM_OPEN_MINUTES_BEFORE", 15),
  roomCloseMinutesAfter: intEnv("ROOM_CLOSE_MINUTES_AFTER", 30),
  checkInOpenMinutesBefore: intEnv("CHECKIN_OPEN_MINUTES_BEFORE", 60),
  /** Full entry-fee refund when cancelling at least this many minutes before start. */
  cancelFullRefundMinutesBefore: intEnv("CANCEL_FULL_REFUND_MINUTES_BEFORE", 120),
  tournamentAutoCompleteMinutes: intEnv("TOURNAMENT_AUTO_COMPLETE_MINUTES", 180),
  schedulerEnabled: boolEnv("SCHEDULER_ENABLED", true),
  cronSecret: process.env.CRON_SECRET || null,
  rateLimitEnabled: boolEnv("RATE_LIMIT_ENABLED", !isTest),
  trustProxy: boolEnv("TRUST_PROXY", isProduction),
  uploadsDir: process.env.UPLOADS_DIR,
  webDistDir: process.env.WEB_DIST_DIR,
  privateUploadsDir: process.env.PRIVATE_UPLOADS_DIR,
  whatsappNotifyPhone: process.env.WHATSAPP_NOTIFY_PHONE?.replace(/\D/g, "") || null,
  whatsappApiKey: process.env.WHATSAPP_API_KEY || null,
};

if (config.cookieSameSite === "none" && !config.cookieSecure) {
  throw new Error("COOKIE_SAME_SITE=none requires COOKIE_SECURE=true");
}

export function realMoneyDisabledError() {
  return {
    error: "Real-money operations are currently disabled on this platform. Free tournaments remain open.",
    code: "REAL_MONEY_DISABLED",
    realMoneyEnabled: false,
  };
}
