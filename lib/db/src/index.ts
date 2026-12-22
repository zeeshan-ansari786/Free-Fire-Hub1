import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set. Did you forget to provision a database?");
}

function intEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: intEnv("DB_POOL_MAX", 10),
  idleTimeoutMillis: intEnv("DB_IDLE_TIMEOUT_MS", 30_000),
  connectionTimeoutMillis: intEnv("DB_CONNECT_TIMEOUT_MS", 5_000),
  statement_timeout: intEnv("DB_STATEMENT_TIMEOUT_MS", 15_000),
  query_timeout: intEnv("DB_QUERY_TIMEOUT_MS", 15_000),
  application_name: process.env.DB_APPLICATION_NAME ?? "frearena-api",
  // TLS only when explicitly requested (managed PG). Local/isolated PG stays plain.
  ...(process.env.DATABASE_SSL === "true"
    ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false" } }
    : {}),
});

// A pool error must never crash the process or leak the connection string.
pool.on("error", (err) => {
  console.error(JSON.stringify({ level: "error", msg: "pg pool error", code: (err as { code?: string }).code ?? "unknown" }));
});

export const db = drizzle(pool, { schema });
export type Db = typeof db;
/** Transaction handle passed to db.transaction callbacks. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export * from "./schema";
