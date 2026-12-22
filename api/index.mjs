// Vercel Function entry. Environment defaults must be set before importing
// the Express app because database, session and upload modules read env at
// module initialization. No scheduler, migration or seed runs per request.
process.env.NODE_ENV ??= "production";
process.env.REAL_MONEY_ENABLED ??= "false";
process.env.DB_POOL_MAX ??= "1";
process.env.TRUST_PROXY ??= "true";
process.env.COOKIE_SECURE ??= "true";
process.env.SCHEDULER_ENABLED ??= "false";
process.env.UPLOADS_DIR ??= "/tmp/frearena/uploads";
process.env.PRIVATE_UPLOADS_DIR ??= "/tmp/frearena/private-uploads";
if (!process.env.DATABASE_SSL && /neon\.tech|sslmode=require/i.test(process.env.DATABASE_URL ?? "")) {
  process.env.DATABASE_SSL = "true";
}

const { default: app } = await import("../artifacts/api-server/dist/vercel.mjs");

export default function handler(req, res) {
  return app(req, res);
}
