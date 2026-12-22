import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import {
  hashPassword, verifyPassword, isLegacyPasswordHash,
  generateOtp, hashOtp, verifyOtpHash, encryptPending, decryptPending,
} from "../src/lib/auth";

test("password hashing: scrypt v2 round-trip, wrong password rejected", async () => {
  const hash = await hashPassword("CorrectHorse123");
  assert.ok(hash.startsWith("scrypt$"));
  assert.equal(isLegacyPasswordHash(hash), false);
  assert.equal(await verifyPassword("CorrectHorse123", hash), true);
  assert.equal(await verifyPassword("WrongHorse123", hash), false);
  const hash2 = await hashPassword("CorrectHorse123");
  assert.notEqual(hash, hash2); // random salt
});

test("legacy salt:hash passwords still verify (and are flagged for upgrade)", async () => {
  const salt = crypto.randomBytes(16).toString("hex");
  const legacy = `${salt}:${crypto.scryptSync("OldPassword1", salt, 64).toString("hex")}`;
  assert.equal(isLegacyPasswordHash(legacy), true);
  assert.equal(await verifyPassword("OldPassword1", legacy), true);
  assert.equal(await verifyPassword("nope", legacy), false);
});

test("OTP: 6 digits, HMAC bound to email and purpose", () => {
  for (let i = 0; i < 50; i++) assert.match(generateOtp(), /^\d{6}$/);
  const stored = hashOtp("012345", "a@example.com", "register");
  assert.equal(verifyOtpHash("012345", "a@example.com", "register", stored), true);
  assert.equal(verifyOtpHash("012345", "b@example.com", "register", stored), false);
  assert.equal(verifyOtpHash("012345", "a@example.com", "password_reset", stored), false);
  assert.equal(verifyOtpHash("123456", "a@example.com", "register", stored), false);
  assert.ok(!stored.includes("012345"));
});

test("pending registration payload is encrypted at rest", () => {
  const plain = JSON.stringify({ username: "p1", passwordHash: "scrypt$..." });
  const encrypted = encryptPending(plain);
  assert.ok(encrypted.startsWith("enc1:"));
  assert.ok(!encrypted.includes("passwordHash"));
  assert.equal(decryptPending(encrypted), plain);
  assert.equal(decryptPending(plain), plain); // legacy rows still readable
});
