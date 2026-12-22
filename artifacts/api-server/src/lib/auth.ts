import crypto from "crypto";
import { promisify } from "util";
import { config } from "./config";

const scrypt = promisify(crypto.scrypt) as (
  password: string, salt: Buffer, keylen: number, options: crypto.ScryptOptions,
) => Promise<Buffer>;

/**
 * Password hashing: async scrypt (never blocks the event loop) with encoded
 * parameters `scrypt$N$r$p$saltHex$hashHex` so costs can be raised later.
 * Legacy `saltHex:hashHex` hashes still verify and are upgraded on login.
 */
const PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, PARAMS.keylen, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function isLegacyPasswordHash(stored: string): boolean {
  return !stored.startsWith("scrypt$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    if (stored.startsWith("scrypt$")) {
      const [, n, r, p, saltHex, hashHex] = stored.split("$");
      const expected = Buffer.from(hashHex, "hex");
      const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length,
        { N: Number(n), r: Number(r), p: Number(p) });
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    }
    const [salt, hashHex] = stored.split(":");
    if (!salt || !hashHex) return false;
    const expected = Buffer.from(hashHex, "hex");
    const actual = await scrypt(password, salt as unknown as Buffer, expected.length, {});
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Precomputed hash so unknown-email logins cost the same as real ones. */
let dummyHash: string | null = null;
export async function verifyPasswordTimingSafe(password: string, stored: string | null): Promise<boolean> {
  if (!dummyHash) dummyHash = await hashPassword(crypto.randomBytes(16).toString("hex"));
  return verifyPassword(password, stored ?? dummyHash);
}

/** Six-digit OTP including leading zeros, from a CSPRNG. */
export function generateOtp(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * OTPs are stored as keyed HMACs bound to email + purpose, so a database
 * leak does not reveal codes and a code for one purpose/email cannot be
 * replayed for another. Comparison is constant-time.
 */
function otpKey(): Buffer {
  return crypto.createHash("sha256")
    .update(process.env.OTP_HMAC_SECRET ?? config.sessionSecret).digest();
}

export function hashOtp(otp: string, email: string, purpose: string): string {
  return crypto.createHmac("sha256", otpKey())
    .update(`${purpose}:${email.toLowerCase()}:${otp}`).digest("hex");
}

export function verifyOtpHash(otp: string, email: string, purpose: string, stored: string): boolean {
  const actual = Buffer.from(hashOtp(otp, email, purpose), "hex");
  const expected = Buffer.from(stored, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Pending-registration payloads (which contain a password hash + PII) are
 * encrypted at rest with AES-256-GCM keyed from the session secret.
 */
function pendingKey(): Buffer {
  return crypto.createHash("sha256").update(`pending:${config.sessionSecret}`).digest();
}

export function encryptPending(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", pendingKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `enc1:${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${body.toString("hex")}`;
}

export function decryptPending(stored: string): string {
  if (!stored.startsWith("enc1:")) return stored; // legacy plaintext row
  const [, ivHex, tagHex, bodyHex] = stored.split(":");
  const decipher = crypto.createDecipheriv("aes-256-gcm", pendingKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(bodyHex, "hex")), decipher.final()]).toString("utf8");
}
