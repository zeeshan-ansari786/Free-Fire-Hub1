#!/usr/bin/env node
/**
 * Version-controlled migration runner.
 * Applies lib/db/migrations/*.sql in filename order, each in its own
 * transaction, recording applied files in schema_migrations.
 * Usage: DATABASE_URL=postgres://... node scripts/migrate.mjs [--status]
 * Never prints the connection string.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, "..", "migrations");

export async function runMigrations(connectionString) {
  const client = new pg.Client({
    connectionString,
    ...(process.env.DATABASE_SSL === "true"
      ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false" } }
      : {}),
  });
  await client.connect();
  try {
    // Serialize concurrent deploy-time migrators.
    await client.query("SELECT pg_advisory_lock(hashtext('frearena_migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((r) => r.name));
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    const done = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        done.push(file);
        console.log(`applied ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`migration ${file} failed: ${err.message}`);
      }
    }
    if (done.length === 0) console.log("migrations up to date");
    return done;
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('frearena_migrations'))").catch(() => {});
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL must be set");
    process.exit(1);
  }
  runMigrations(process.env.DATABASE_URL).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
