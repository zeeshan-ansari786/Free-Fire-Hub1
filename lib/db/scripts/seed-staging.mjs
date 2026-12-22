#!/usr/bin/env node
/**
 * Idempotent staging demo seed. Runs only when SEED_DEMO_DATA=true and
 * real-money mode is disabled. Creates one demo player (from env) and three
 * free demo tournaments; existing rows are refreshed, never duplicated.
 * No default passwords exist in this repository.
 */
import crypto from "node:crypto";
import pg from "pg";

const enabled = ["1", "true", "yes", "on"].includes((process.env.SEED_DEMO_DATA ?? "").trim().toLowerCase());
const realMoney = ["1", "true", "yes", "on"].includes((process.env.REAL_MONEY_ENABLED ?? "").trim().toLowerCase());
if (!enabled) { console.log("SEED_DEMO_DATA is not true; skipping staging demo seed"); process.exit(0); }
if (realMoney) { console.error("Refusing staging demo seed while REAL_MONEY_ENABLED=true"); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL must be set"); process.exit(1); }

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ...(process.env.DATABASE_SSL === "true"
    ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false" } }
    : {}),
});
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(hashtext('frearena_staging_seed'))");
  const playerEmail = (process.env.SEED_DEMO_PLAYER_EMAIL ?? "player1@test.local").trim().toLowerCase();
  const playerPassword = process.env.SEED_DEMO_PLAYER_PASSWORD;
  if (!playerPassword || playerPassword.length < 10) {
    throw new Error("SEED_DEMO_PLAYER_PASSWORD (>=10 chars) is required when SEED_DEMO_DATA=true");
  }
  const existingPlayer = await client.query("SELECT id FROM users WHERE lower(email)=lower($1)", [playerEmail]);
  if (!existingPlayer.rows[0]) {
    await client.query(
      `INSERT INTO users (username,email,password_hash,free_fire_uid,in_game_name,whatsapp_number,is_admin,is_verified,role,wallet_balance)
       VALUES ($1,$2,$3,'800000001','DEMO PLAYER','+910000000000',false,true,'player',0)`,
      [process.env.SEED_DEMO_PLAYER_USERNAME ?? "demoplayer", playerEmail, hashPassword(playerPassword)],
    );
    console.log(`created demo player ${playerEmail}`);
  } else {
    console.log(`demo player exists, left unchanged: ${playerEmail}`);
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  let organizerId = null;
  if (adminEmail) {
    const admin = await client.query("SELECT id FROM users WHERE lower(email)=lower($1)", [adminEmail]);
    organizerId = admin.rows[0]?.id ?? null;
  }
  const demos = [
    ["Free Solo Clash", "Free staging demo solo tournament.", "solo", "Bermuda", 48, 2],
    ["Squad Scrims Night", "Free staging demo squad scrims.", "squad", "Purgatory", 16, 3],
    ["Duo Points Cup", "Free staging demo duo points tournament.", "duo", "Kalahari", 24, 4],
  ];
  for (const [title, description, mode, map, slots, days] of demos) {
    const start = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const deadline = new Date(start.getTime() - 60 * 60 * 1000);
    const found = await client.query(
      "SELECT id FROM tournaments WHERE title=$1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [title]);
    if (found.rows[0]) {
      await client.query(
        `UPDATE tournaments SET description=$2, rules='Free staging demo. No entry fee and no cash prize.',
           prize_pool=0, entry_fee=0, per_kill_prize=0, start_date_time=$3,
           registration_deadline=$4, max_slots=$5, status='upcoming', map_name=$6,
           game_mode=$7, organizer_id=COALESCE($8, organizer_id), updated_at=now()
         WHERE id=$1`,
        [found.rows[0].id, description, start, deadline, slots, map, mode, organizerId]);
      console.log(`refreshed demo tournament: ${title}`);
    } else {
      await client.query(
        `INSERT INTO tournaments (title,description,rules,prize_pool,entry_fee,start_date_time,
           registration_deadline,max_slots,filled_slots,status,map_name,game_mode,per_kill_prize,organizer_id)
         VALUES ($1,$2,'Free staging demo. No entry fee and no cash prize.',0,0,$3,$4,$5,0,'upcoming',$6,$7,0,$8)`,
        [title, description, start, deadline, slots, map, mode, organizerId]);
      console.log(`created demo tournament: ${title}`);
    }
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(hashtext('frearena_staging_seed'))").catch(() => {});
  await client.end();
}
