import app from "./app";
import { logger } from "./lib/logger";
import { config } from "./lib/config";
import { initDatabase } from "./lib/seed";
import { startTournamentScheduler } from "./lib/scheduler";
import { pool } from "@workspace/db";

async function main(): Promise<void> {
  // Fail fast if the database/session store is unreachable; migrations are
  // applied separately (pnpm --filter @workspace/db migrate) before deploy.
  await initDatabase();

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, realMoneyEnabled: config.realMoneyEnabled }, "Server listening");
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  const scheduler = startTournamentScheduler();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown started");
    if (scheduler) clearInterval(scheduler);
    server.close(async () => {
      try { await pool.end(); } catch { /* already closed */ }
      logger.info("Shutdown complete");
      process.exit(0);
    });
    // Do not hang forever on stuck connections.
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  logger.error({ errCode: (err as { code?: string }).code, message: (err as Error).message }, "Failed to start server");
  process.exit(1);
});
