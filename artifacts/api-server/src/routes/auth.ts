import { Router, type IRouter, type Request, type Response } from "express";
import { db, usersTable, emailOtpTable, registrationsTable, transactionsTable, type Tx } from "@workspace/db";
import { eq, and, sql, desc } from "drizzle-orm";
import {
  z, registerBodySchema, loginBodySchema, otpBodySchema, emailSchema,
  passwordSchema, usernameSchema, whatsappSchema,
} from "@workspace/api-zod";
import {
  hashPassword, verifyPassword, verifyPasswordTimingSafe, isLegacyPasswordHash,
  generateOtp, hashOtp, verifyOtpHash, encryptPending, decryptPending,
} from "../lib/auth";
import { sendOtpEmail } from "../lib/mailer";
import { config } from "../lib/config";
import { ApiError, parseBody, badRequest, conflict, unauthorized } from "../lib/errors";
import { authRateLimit, otpRateLimit, issueCsrfToken } from "../lib/security";
import { requireAuth } from "../middlewares/requireAuth";
import { selfUser } from "../lib/serialize";
import { logAuditSafe } from "../lib/audit";
import { logger } from "../lib/logger";

const router: IRouter = Router();
type OtpPurpose = "register" | "verify" | "password_reset";

interface PendingRegistration {
  username: string;
  passwordHash: string;
  freeFireUid: string;
  inGameName: string;
  whatsappNumber: string;
}

/**
 * Create/replace the OTP for email+purpose inside a transaction.
 * Enforces resend cooldown and a resend cap that cannot be reset by
 * re-registering (the counter lives on the unique email+purpose row and
 * only resets after it expires unused for a full window).
 * Returns the plaintext OTP for emailing; it is never stored or logged.
 */
async function issueOtp(
  email: string, purpose: OtpPurpose, pendingData: string | null,
): Promise<string> {
  const otp = generateOtp();
  const now = new Date();
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(emailOtpTable)
      .where(and(eq(emailOtpTable.email, email), eq(emailOtpTable.purpose, purpose)))
      .for("update");
    let resendCount = 0;
    if (existing) {
      const sinceLast = now.getTime() - existing.lastSentAt.getTime();
      const windowExpired = existing.expiresAt.getTime() + config.otpTtlMs < now.getTime();
      if (!windowExpired) {
        if (sinceLast < config.otpResendCooldownMs) {
          throw new ApiError(429, "Please wait before requesting another OTP", "OTP_COOLDOWN",
            { retryAfterSeconds: Math.ceil((config.otpResendCooldownMs - sinceLast) / 1000) });
        }
        resendCount = existing.resendCount + 1;
        if (resendCount > config.otpMaxResends) {
          throw new ApiError(429, "Too many OTP requests. Please try again later.", "OTP_RATE_LIMITED");
        }
      }
    }
    await tx.insert(emailOtpTable).values({
      email, purpose,
      otpHash: hashOtp(otp, email, purpose),
      expiresAt: new Date(now.getTime() + config.otpTtlMs),
      resendCount, attempts: 0, lastSentAt: now, consumedAt: null,
      pendingData,
    }).onConflictDoUpdate({
      target: [emailOtpTable.email, emailOtpTable.purpose],
      set: {
        otpHash: hashOtp(otp, email, purpose),
        expiresAt: new Date(now.getTime() + config.otpTtlMs),
        resendCount, attempts: 0, lastSentAt: now, consumedAt: null,
        pendingData,
      },
    });
  });
  await sendOtpEmail(email, otp, purpose);
  return otp;
}

/**
 * Verify an OTP inside the caller's transaction. Failed attempts are
 * counted and the code is burned after OTP_MAX_ATTEMPTS. Because a thrown
 * error would roll back the attempt increment, failures return a marker
 * and the caller commits before responding.
 */
async function checkOtp(
  tx: Tx, email: string, purpose: OtpPurpose, otp: string,
): Promise<{ ok: true; pendingData: string | null } | { ok: false; status: number; error: string; code: string }> {
  const [record] = await tx.select().from(emailOtpTable)
    .where(and(eq(emailOtpTable.email, email), eq(emailOtpTable.purpose, purpose)))
    .for("update");
  if (!record || record.consumedAt || record.expiresAt <= new Date()) {
    return { ok: false, status: 400, error: "OTP has expired. Please request a new one.", code: "OTP_EXPIRED" };
  }
  if (record.attempts >= config.otpMaxAttempts) {
    return { ok: false, status: 429, error: "Too many incorrect attempts. Please request a new OTP.", code: "OTP_LOCKED" };
  }
  if (!verifyOtpHash(otp, email, purpose, record.otpHash)) {
    const attempts = record.attempts + 1;
    await tx.update(emailOtpTable)
      .set({ attempts, consumedAt: attempts >= config.otpMaxAttempts ? new Date() : null })
      .where(eq(emailOtpTable.id, record.id));
    return { ok: false, status: 400, error: "Invalid OTP. Please check and try again.", code: "OTP_INVALID" };
  }
  await tx.update(emailOtpTable).set({ consumedAt: new Date() }).where(eq(emailOtpTable.id, record.id));
  return { ok: true, pendingData: record.pendingData };
}

function establishSession(req: Request, userId: number, sessionVersion: number): Promise<void> {
  return new Promise((resolve, reject) => {
    // Regenerate the session id on privilege change (fixation defence).
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.sessionVersion = sessionVersion;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie("connect.sid", {
    httpOnly: true, secure: config.cookieSecure,
    sameSite: config.cookieSameSite, path: "/",
  });
}

async function findUserByEmail(email: string) {
  const [user] = await db.select().from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${email}`);
  return user ?? null;
}

// ── Register: pending registration + OTP (user created on verify) ──────────
router.post("/auth/register", authRateLimit, otpRateLimit, async (req, res) => {
  const body = parseBody(registerBodySchema, req.body);
  const [emailTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${body.email} AND ${usersTable.deletedAt} IS NULL`);
  if (emailTaken) throw conflict("An account with this email already exists", "EMAIL_TAKEN");
  const [uidTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(and(eq(usersTable.freeFireUid, body.freeFireUid), sql`${usersTable.deletedAt} IS NULL`));
  if (uidTaken) throw conflict("This Free Fire UID is already registered", "UID_TAKEN");
  const [nameTaken] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(sql`lower(${usersTable.username}) = ${body.username.toLowerCase()} AND ${usersTable.deletedAt} IS NULL`);
  if (nameTaken) throw conflict("This username is already taken", "USERNAME_TAKEN");

  const pending: PendingRegistration = {
    username: body.username,
    passwordHash: await hashPassword(body.password),
    freeFireUid: body.freeFireUid,
    inGameName: body.inGameName,
    whatsappNumber: body.whatsappNumber,
  };
  const otp = await issueOtp(body.email, "register", encryptPending(JSON.stringify(pending)));
  res.json({
    message: "OTP sent to your email. Enter it to complete registration.",
    requiresVerification: true,
    email: body.email,
    ...(config.exposeOtpInResponse ? { devOtp: otp } : {}),
  });
});

// ── Verify OTP (registration or email verification) ────────────────────────
router.post("/auth/verify-otp", authRateLimit, otpRateLimit, async (req, res) => {
  const body = parseBody(otpBodySchema, req.body);
  const purpose: OtpPurpose = body.purpose === "password_reset" ? "register" : (body.purpose ?? "register");

  const outcome = await db.transaction(async (tx) => {
    // Try the requested purpose first, then the other verification purpose,
    // so older clients that don't send `purpose` keep working.
    let check = await checkOtp(tx, body.email, purpose, body.otp);
    if (!check.ok && check.code === "OTP_EXPIRED") {
      const other: OtpPurpose = purpose === "register" ? "verify" : "register";
      const retry = await checkOtp(tx, body.email, other, body.otp);
      if (retry.ok) check = retry;
    }
    if (!check.ok) return check;

    let user;
    if (check.pendingData) {
      const pending = JSON.parse(decryptPending(check.pendingData)) as PendingRegistration;
      // Re-check uniqueness at creation time (races since OTP issue).
      const [dupe] = await tx.select({ id: usersTable.id, email: usersTable.email }).from(usersTable)
        .where(sql`(${usersTable.deletedAt} IS NULL) AND (lower(${usersTable.email}) = ${body.email}
          OR lower(${usersTable.username}) = ${pending.username.toLowerCase()}
          OR ${usersTable.freeFireUid} = ${pending.freeFireUid})`);
      if (dupe && dupe.email.toLowerCase() !== body.email) {
        return { ok: false as const, status: 409, error: "Username or Free Fire UID is already registered", code: "DUPLICATE" };
      }
      if (dupe) {
        // Email owner proved control via OTP: refresh the unverified row's
        // credentials/profile from this registration instead of logging into
        // whatever password a pre-created row happened to have.
        const [existing] = await tx.select().from(usersTable).where(eq(usersTable.id, dupe.id)).for("update");
        if (existing.isBanned) {
          return { ok: false as const, status: 403, error: "Your account has been banned. Contact support.", code: "BANNED" };
        }
        [user] = await tx.update(usersTable).set({
          username: pending.username, passwordHash: pending.passwordHash,
          freeFireUid: pending.freeFireUid, inGameName: pending.inGameName,
          whatsappNumber: pending.whatsappNumber, isVerified: true,
          sessionVersion: existing.sessionVersion + 1, updatedAt: new Date(),
        }).where(eq(usersTable.id, dupe.id)).returning();
      } else {
        [user] = await tx.insert(usersTable).values({
          username: pending.username, email: body.email,
          passwordHash: pending.passwordHash, freeFireUid: pending.freeFireUid,
          inGameName: pending.inGameName, whatsappNumber: pending.whatsappNumber,
          isVerified: true,
        }).returning();
      }
    } else {
      const [existing] = await tx.select().from(usersTable)
        .where(sql`lower(${usersTable.email}) = ${body.email}`).for("update");
      if (!existing || existing.deletedAt) {
        return { ok: false as const, status: 404, error: "Account not found. Please register again.", code: "NOT_FOUND" };
      }
      if (existing.isBanned) {
        return { ok: false as const, status: 403, error: "Your account has been banned. Contact support.", code: "BANNED" };
      }
      [user] = await tx.update(usersTable)
        .set({ isVerified: true, updatedAt: new Date() })
        .where(eq(usersTable.id, existing.id)).returning();
    }
    return { ok: true as const, user };
  });

  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, requestId: req.requestId });
    return;
  }
  await establishSession(req, outcome.user.id, outcome.user.sessionVersion);
  logger.info({ userId: outcome.user.id }, "User verified and logged in");
  res.json({ user: selfUser(outcome.user), message: "Email verified successfully! Welcome to the arena." });
});

// ── Resend OTP ──────────────────────────────────────────────────────────────
router.post("/auth/resend-otp", otpRateLimit, async (req, res) => {
  const { email } = parseBody(z.object({ email: emailSchema }).strict(), req.body);
  const [record] = await db.select().from(emailOtpTable)
    .where(and(eq(emailOtpTable.email, email), eq(emailOtpTable.purpose, "register")));
  const user = await findUserByEmail(email);
  if (!record && (!user || user.isVerified || user.deletedAt)) {
    // Generic response: do not reveal whether the account exists.
    res.json({ message: "If a pending registration exists for this email, a new OTP has been sent." });
    return;
  }
  const otp = await issueOtp(email, record ? "register" : "verify", record?.pendingData ?? null);
  res.json({
    message: "A new OTP has been sent to your email.",
    ...(config.exposeOtpInResponse ? { devOtp: otp } : {}),
  });
});

// ── Login ───────────────────────────────────────────────────────────────────
router.post("/auth/login", authRateLimit, async (req, res) => {
  const body = parseBody(loginBodySchema, req.body);
  const user = await findUserByEmail(body.email);
  const passwordOk = await verifyPasswordTimingSafe(body.password, user && !user.deletedAt ? user.passwordHash : null);
  if (!user || user.deletedAt || !passwordOk) throw unauthorized("Invalid email or password");
  if (user.isBanned && (!user.bannedUntil || user.bannedUntil > new Date())) {
    throw new ApiError(403, "Your account has been banned. Contact support.", "BANNED");
  }
  if (!user.isVerified) {
    let devOtp: string | undefined;
    try { devOtp = await issueOtp(body.email, "verify", null); } catch { /* cooldown: previous OTP still valid */ }
    res.status(403).json({
      error: "Please verify your email first. A new OTP has been sent.",
      code: "UNVERIFIED", requiresVerification: true, email: body.email,
      ...(config.exposeOtpInResponse && devOtp ? { devOtp } : {}),
      requestId: req.requestId,
    });
    return;
  }
  const updates: Partial<typeof usersTable.$inferInsert> = { lastLoginAt: new Date(), updatedAt: new Date() };
  if (isLegacyPasswordHash(user.passwordHash)) updates.passwordHash = await hashPassword(body.password);
  const [fresh] = await db.update(usersTable).set(updates).where(eq(usersTable.id, user.id)).returning();
  await establishSession(req, fresh.id, fresh.sessionVersion);
  res.json({ user: selfUser(fresh), message: "Login successful" });
});

// ── Logout / logout everywhere ──────────────────────────────────────────────
router.post("/auth/logout", async (req, res) => {
  req.session.destroy(() => {
    clearSessionCookie(res);
    res.json({ message: "Logged out successfully" });
  });
});

router.post("/auth/logout-all", requireAuth, async (req, res) => {
  await db.update(usersTable)
    .set({ sessionVersion: req.user!.sessionVersion + 1, updatedAt: new Date() })
    .where(eq(usersTable.id, req.user!.id));
  await logAuditSafe(req, { action: "auth.logout_all", entityType: "user", entityId: req.user!.id });
  req.session.destroy(() => {
    clearSessionCookie(res);
    res.json({ message: "Logged out from all devices" });
  });
});

// ── Password recovery ───────────────────────────────────────────────────────
router.post("/auth/forgot-password", authRateLimit, otpRateLimit, async (req, res) => {
  const { email } = parseBody(z.object({ email: emailSchema }).strict(), req.body);
  const user = await findUserByEmail(email);
  let devOtp: string | undefined;
  if (user && !user.deletedAt && !user.isBanned) {
    try { devOtp = await issueOtp(email, "password_reset", null); } catch { /* cooldown/limit: stay generic */ }
  }
  res.json({
    message: "If an account exists for this email, a password reset OTP has been sent.",
    ...(config.exposeOtpInResponse && devOtp ? { devOtp } : {}),
  });
});

router.post("/auth/reset-password", authRateLimit, otpRateLimit, async (req, res) => {
  const body = parseBody(z.object({
    email: emailSchema.optional(),
    otp: z.string().trim().regex(/^\d{6}$/).optional(),
    // Alternative client shape: token = "email|otp" or a bare 6-digit OTP with email.
    token: z.string().trim().max(300).optional(),
    password: passwordSchema.optional(),
    newPassword: passwordSchema.optional(),
  }).strict(), req.body);
  const password = body.password ?? body.newPassword;
  let email = body.email;
  let otp = body.otp;
  if (body.token?.includes("|")) {
    const [tokenEmail, tokenOtp] = body.token.split("|");
    email = email ?? tokenEmail?.trim().toLowerCase();
    otp = otp ?? tokenOtp?.trim();
  } else if (body.token && /^\d{6}$/.test(body.token)) {
    otp = otp ?? body.token;
  }
  if (!email || !otp || !password) throw badRequest("email, otp and new password are required");

  const outcome = await db.transaction(async (tx) => {
    const check = await checkOtp(tx, email!, "password_reset", otp!);
    if (!check.ok) return check;
    const [user] = await tx.select().from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${email}`).for("update");
    if (!user || user.deletedAt) {
      return { ok: false as const, status: 404, error: "Account not found", code: "NOT_FOUND" };
    }
    await tx.update(usersTable).set({
      passwordHash: await hashPassword(password!),
      isVerified: true,
      sessionVersion: user.sessionVersion + 1, // revoke every existing session
      updatedAt: new Date(),
    }).where(eq(usersTable.id, user.id));
    return { ok: true as const, userId: user.id };
  });
  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code, requestId: req.requestId });
    return;
  }
  await logAuditSafe(req, { action: "auth.password_reset", entityType: "user", entityId: outcome.userId, actorUserId: outcome.userId });
  req.session.destroy(() => {
    clearSessionCookie(res);
    res.json({ message: "Password reset successfully. Please login with your new password." });
  });
});

router.post("/auth/change-password", requireAuth, authRateLimit, async (req, res) => {
  const body = parseBody(z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
  }).strict(), req.body);
  if (!(await verifyPassword(body.currentPassword, req.user!.passwordHash))) {
    throw unauthorized("Current password is incorrect");
  }
  const sessionVersion = req.user!.sessionVersion + 1;
  await db.update(usersTable).set({
    passwordHash: await hashPassword(body.newPassword),
    sessionVersion, updatedAt: new Date(),
  }).where(eq(usersTable.id, req.user!.id));
  await logAuditSafe(req, { action: "auth.password_change", entityType: "user", entityId: req.user!.id });
  // Keep this device logged in under the new session version; others die.
  await establishSession(req, req.user!.id, sessionVersion);
  res.json({ message: "Password changed successfully" });
});

// ── Current user / profile ──────────────────────────────────────────────────
router.get("/auth/me", requireAuth, async (req, res) => {
  res.json(selfUser(req.user!));
});

router.get("/auth/csrf-token", async (req, res) => {
  res.json({ csrfToken: issueCsrfToken(req, res) });
});

const profileSchema = z.object({
  username: usernameSchema.optional(),
  inGameName: z.string().trim().min(2).max(40).optional(),
  whatsappNumber: whatsappSchema.optional(),
}).strict();

async function updateProfile(req: Request, res: Response): Promise<void> {
  const body = parseBody(profileSchema, req.body);
  if (Object.keys(body).length === 0) throw badRequest("Nothing to update");
  if (body.username && body.username.toLowerCase() !== req.user!.username.toLowerCase()) {
    const [taken] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(sql`lower(${usersTable.username}) = ${body.username.toLowerCase()} AND ${usersTable.deletedAt} IS NULL`);
    if (taken) throw conflict("This username is already taken", "USERNAME_TAKEN");
  }
  const [updated] = await db.update(usersTable)
    .set({ ...body, updatedAt: new Date() })
    .where(eq(usersTable.id, req.user!.id)).returning();
  res.json({ user: selfUser(updated), message: "Profile updated" });
}
router.patch("/auth/me", requireAuth, updateProfile);
router.patch("/auth/profile", requireAuth, updateProfile);

/** Data export for the signed-in user (no password hash, no other users' PII). */
router.get("/auth/me/export", requireAuth, async (req, res) => {
  const [registrations, transactions] = await Promise.all([
    db.select().from(registrationsTable).where(eq(registrationsTable.userId, req.user!.id))
      .orderBy(desc(registrationsTable.registeredAt)).limit(500),
    db.select().from(transactionsTable).where(eq(transactionsTable.userId, req.user!.id))
      .orderBy(desc(transactionsTable.createdAt)).limit(1000),
  ]);
  res.json({
    exportedAt: new Date(),
    user: selfUser(req.user!),
    registrations: registrations.map(({ paymentProofPath: _p, ...r }) => r),
    transactions: transactions.map(({ proofPath: _p, ...t }) => t),
  });
});

/**
 * Self-service account deletion: soft-delete + anonymize. Financial and
 * tournament history rows are preserved (ledger integrity), personal
 * identifiers are scrubbed, sessions revoked, wallet must be empty of
 * pending money movement.
 */
router.delete("/auth/me", requireAuth, async (req, res) => {
  const body = parseBody(z.object({ password: z.string().min(1).max(128) }).strict(), req.body);
  if (!(await verifyPassword(body.password, req.user!.passwordHash))) {
    throw unauthorized("Password is incorrect");
  }
  const [pending] = await db.select({ id: transactionsTable.id }).from(transactionsTable)
    .where(and(eq(transactionsTable.userId, req.user!.id), eq(transactionsTable.status, "pending"))).limit(1);
  if (pending) throw conflict("Resolve pending deposit/withdrawal requests before deleting your account", "PENDING_TRANSACTIONS");
  await anonymizeUser(req.user!.id);
  await logAuditSafe(req, { action: "auth.account_delete", entityType: "user", entityId: req.user!.id });
  req.session.destroy(() => {
    clearSessionCookie(res);
    res.json({ message: "Account deleted" });
  });
});

export async function anonymizeUser(userId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user || user.deletedAt) return;
    await tx.update(usersTable).set({
      username: `deleted-${userId}`,
      email: `deleted-${userId}@deleted.invalid`,
      passwordHash: await hashPassword(`deleted-${userId}-${Date.now()}`),
      freeFireUid: `deleted-${userId}`,
      inGameName: "Deleted Player",
      whatsappNumber: "+910000000000",
      isAdmin: false, role: "player",
      sessionVersion: user.sessionVersion + 1,
      deletedAt: new Date(), updatedAt: new Date(),
    }).where(eq(usersTable.id, userId));
    await tx.delete(emailOtpTable).where(eq(emailOtpTable.email, user.email.toLowerCase()));
  });
}

export default router;
