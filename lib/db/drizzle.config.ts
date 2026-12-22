import { defineConfig } from "drizzle-kit";
import path from "path";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

// Migrations are version-controlled SQL in ./migrations, applied by
// scripts/migrate.mjs (`pnpm --filter @workspace/db migrate`).
// `drizzle-kit generate` may be used to draft new SQL from schema changes;
// review it, renumber it into ./migrations, and never use `push` in prod.
export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  out: path.join(__dirname, "./migrations"),
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
