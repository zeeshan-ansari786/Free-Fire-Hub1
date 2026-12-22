import { db, usersTable, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { hashPassword } from "./auth";
import { logger } from "./logger";

/**
 * Startup initialization. Deliberately non-destructive:
 * - No users are deleted, ever (the old startup deleted unverified users).
 * - No hardcoded admin exists and no existing account is auto-promoted.
 * - An admin is created only when SEED_ADMIN_EMAIL + SEED_ADMIN_PASSWORD
 *   are explicitly provided via the environment, and only if that email
 *   does not already exist. Promotion of an existing account additionally
 *   requires SEED_PROMOTE_EXISTING=true.
 * Schema changes belong in lib/db/migrations, applied with the migrate
 * script before deploy — not in ad-hoc startup DDL.
 */
export async function ensureSessionTable(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "session" (
      "sid" varchar NOT NULL PRIMARY KEY,
      "sess" json NOT NULL,
      "expire" timestamp(6) NOT NULL
    )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire")`);
}

export async function seedAdminFromEnv(): Promise<void> {
  const email = (process.env.SEED_ADMIN_EMAIL ?? process.env.ADMIN_SEED_EMAIL)?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? process.env.ADMIN_SEED_PASSWORD;
  if (!email && !password) return;
  if (!email || !password || password.length < 10) {
    logger.error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (>=10 chars) must both be set; skipping admin seed");
    return;
  }
  const [existing] = await db.select({ id: usersTable.id, isAdmin: usersTable.isAdmin })
    .from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (existing) {
    if (!existing.isAdmin && (process.env.SEED_PROMOTE_EXISTING ?? process.env.ADMIN_SEED_PROMOTE) === "true") {
      await db.update(usersTable)
        .set({ isAdmin: true, isVerified: true, role: "admin", updatedAt: new Date() })
        .where(sql`${usersTable.id} = ${existing.id}`);
      logger.info({ userId: existing.id }, "Existing account promoted to admin via explicit seed promotion flag");
    } else {
      logger.info("Admin seed email already exists; left unchanged");
    }
    return;
  }
  const [created] = await db.insert(usersTable).values({
    username: (process.env.SEED_ADMIN_USERNAME ?? process.env.ADMIN_SEED_USERNAME)?.trim() || "admin",
    email,
    passwordHash: await hashPassword(password),
    freeFireUid: (process.env.SEED_ADMIN_UID ?? process.env.ADMIN_SEED_UID)?.trim() || "900000001",
    inGameName: (process.env.SEED_ADMIN_IGN ?? process.env.ADMIN_SEED_IGN)?.trim() || "ADMIN",
    whatsappNumber: (process.env.SEED_ADMIN_WHATSAPP ?? process.env.ADMIN_SEED_WHATSAPP)?.trim() || "+910000000000",
    isAdmin: true,
    isVerified: true,
    role: "admin",
  }).returning({ id: usersTable.id });
  logger.info({ userId: created.id }, "Admin account created from environment seed");
}

export async function initDatabase(): Promise<void> {
  await ensureSessionTable();
  await seedAdminFromEnv();
}

export { pool };
