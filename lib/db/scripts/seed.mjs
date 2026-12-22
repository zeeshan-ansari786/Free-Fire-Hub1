#!/usr/bin/env node
/**
 * Safe, env-driven seed. Creates accounts ONLY from environment variables;
 * there are no default credentials anywhere in this repository.
 *
 *   DATABASE_URL=... \
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='...' \
 *   SEED_ADMIN_USERNAME=admin SEED_ADMIN_UID=123456789 \
 *   node scripts/seed.mjs
 *
 * Optional test players: SEED_TEST_PLAYERS=3 SEED_TEST_PASSWORD='...'
 * creates player1..N@test.local (refused when NODE_ENV=production).
 * Existing accounts are never promoted or password-reset by this script
 * unless SEED_PROMOTE_EXISTING=true is set explicitly for the admin email.
 */
import crypto from "node:crypto";
import pg from "pg";

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function upsertUser(client, u, { promote = false } = {}) {
  const { rows } = await client.query("SELECT id, is_admin FROM users WHERE lower(email) = lower($1)", [u.email]);
  if (rows[0]) {
    if (promote && u.isAdmin && !rows[0].is_admin) {
      await client.query("UPDATE users SET is_admin = true, is_verified = true, role = 'admin', updated_at = now() WHERE id = $1", [rows[0].id]);
      console.log(`promoted existing account ${u.email} to admin (SEED_PROMOTE_EXISTING)`);
    } else {
      console.log(`exists, left unchanged: ${u.email}`);
    }
    return rows[0].id;
  }
  const { rows: ins } = await client.query(
    `INSERT INTO users (username, email, password_hash, free_fire_uid, in_game_name,
       whatsapp_number, is_admin, is_verified, role, wallet_balance)
     VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9) RETURNING id`,
    [u.username, u.email.toLowerCase(), hashPassword(u.password), u.uid, u.ign,
     u.whatsapp ?? "+910000000000", !!u.isAdmin, u.isAdmin ? "admin" : "player", u.wallet ?? 0],
  );
  console.log(`created ${u.isAdmin ? "admin" : "player"} ${u.email} (id ${ins[0].id})`);
  return ins[0].id;
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL must be set"); process.exit(1); }
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ...(process.env.DATABASE_SSL === "true"
      ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false" } }
      : {}),
  });
  await client.connect();
  try {
    const adminEmail = process.env.SEED_ADMIN_EMAIL;
    const adminPassword = process.env.SEED_ADMIN_PASSWORD;
    if (adminEmail || adminPassword) {
      if (!adminEmail || !adminPassword || adminPassword.length < 10) {
        console.error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (>=10 chars) are both required");
        process.exit(1);
      }
      await upsertUser(client, {
        email: adminEmail, password: adminPassword,
        username: process.env.SEED_ADMIN_USERNAME ?? "admin",
        uid: process.env.SEED_ADMIN_UID ?? "900000001",
        ign: process.env.SEED_ADMIN_IGN ?? "ADMIN",
        whatsapp: process.env.SEED_ADMIN_WHATSAPP,
        isAdmin: true,
      }, { promote: process.env.SEED_PROMOTE_EXISTING === "true" });
    }
    const testCount = Number(process.env.SEED_TEST_PLAYERS ?? 0);
    if (testCount > 0) {
      if (process.env.NODE_ENV === "production") {
        console.error("Refusing to seed test players in production");
        process.exit(1);
      }
      const pw = process.env.SEED_TEST_PASSWORD;
      if (!pw || pw.length < 8) { console.error("SEED_TEST_PASSWORD (>=8 chars) required"); process.exit(1); }
      for (let i = 1; i <= testCount; i++) {
        await upsertUser(client, {
          email: `player${i}@test.local`, password: pw,
          username: `testplayer${i}`, uid: String(800000000 + i),
          ign: `TEST${i}`, wallet: Number(process.env.SEED_TEST_WALLET ?? 0),
        });
      }
    }
    if (!adminEmail && testCount === 0) {
      console.log("Nothing to seed. Set SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD and/or SEED_TEST_PLAYERS.");
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
