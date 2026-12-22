import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";
const level = ["fatal", "error", "warn", "info", "debug", "trace", "silent"]
  .includes(process.env.LOG_LEVEL ?? "") ? process.env.LOG_LEVEL! : "info";

/**
 * Structured JSON logs. Redaction covers credentials and PII-bearing fields;
 * callers must still never log emails, OTPs, tokens, UPI ids, or room
 * credentials — log ids and counts instead.
 */
export const logger = pino({
  level,
  redact: {
    paths: [
      "req.headers.authorization", "req.headers.cookie", "req.headers['x-csrf-token']",
      "res.headers['set-cookie']",
      "*.password", "*.passwordHash", "*.otp", "*.token", "*.secret",
      "*.email", "*.whatsappNumber", "*.upiId", "*.roomPassword", "*.apiKey",
    ],
    censor: "[redacted]",
  },
  ...(isProduction || process.env.NODE_ENV === "test"
    ? {}
    : { transport: { target: "pino-pretty", options: { colorize: true } } }),
});
