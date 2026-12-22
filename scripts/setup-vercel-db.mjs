#!/usr/bin/env node
/**
 * One-time Neon database setup for Vercel staging.
 *
 * Uses DATABASE_URL_UNPOOLED when available because migrations and seed
 * advisory locks need a direct/session connection; the deployed app uses the
 * pooled DATABASE_URL. Secrets are passed only through the child environment
 * and are never printed.
 */
import { spawnSync } from "node:child_process";

const databaseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL_UNPOOLED or DATABASE_URL must be set");
  process.exit(1);
}
if ((process.env.REAL_MONEY_ENABLED ?? "false").trim().toLowerCase() === "true") {
  console.error("Refusing Vercel staging DB setup while REAL_MONEY_ENABLED=true");
  process.exit(1);
}

const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  NODE_ENV: process.env.NODE_ENV ?? "production",
  REAL_MONEY_ENABLED: "false",
  SEED_DEMO_DATA: process.env.SEED_DEMO_DATA ?? "true",
  DATABASE_SSL:
    process.env.DATABASE_SSL ??
    (/neon\.tech|sslmode=require/i.test(databaseUrl) ? "true" : undefined),
};

const steps = [
  ["migrations", ["--filter", "@workspace/db", "run", "migrate"]],
  ["admin seed", ["--filter", "@workspace/db", "run", "seed"]],
  ["staging demo seed", ["--filter", "@workspace/db", "run", "seed:staging"]],
];

for (const [label, args] of steps) {
  console.log(`Running ${label}...`);
  const result = spawnSync("pnpm", args, { stdio: "inherit", env });
  if (result.error) {
    console.error(`${label} could not start: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`${label} failed with exit code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

console.log("Vercel staging database setup complete.");
