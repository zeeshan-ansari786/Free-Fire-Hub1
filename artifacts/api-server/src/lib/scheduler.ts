import { pool } from "@workspace/db";
import { logger } from "./logger";
import { config } from "./config";

const POLL_INTERVAL_MS = 30_000;

/**
 * Tournament status transitions. Guarded by a Postgres advisory lock so
 * only one API instance runs a tick at a time. Completion happens after
 * TOURNAMENT_AUTO_COMPLETE_MINUTES (default 180, not the old 20) so results
 * and disputes are not cut off mid-match; admins can complete earlier.
 */
export async function runStatusUpdates(): Promise<{ ongoing: number; completed: number; locked: boolean }> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      "SELECT pg_try_advisory_lock(hashtext('frearena_scheduler')) AS locked");
    if (!rows[0]?.locked) return { ongoing: 0, completed: 0, locked: false };
    try {
      const now = new Date();
      const cutoff = new Date(now.getTime() - config.tournamentAutoCompleteMinutes * 60_000);
      // All updates run on the advisory-lock client itself. This is safe at
      // DB_POOL_MAX=1 (Vercel) and idempotent across concurrent instances.
      const ongoing = await client.query(
        "UPDATE tournaments SET status='ongoing', updated_at=$1 WHERE status='upcoming' AND start_date_time <= $1 AND deleted_at IS NULL RETURNING id", [now]);
      const completed = await client.query(
        "UPDATE tournaments SET status='completed', updated_at=$1 WHERE status='ongoing' AND start_date_time <= $2 AND deleted_at IS NULL RETURNING id", [now, cutoff]);
      for (const t of ongoing.rows) logger.info({ tournamentId: t.id }, "Tournament upcoming -> ongoing");
      for (const t of completed.rows) logger.info({ tournamentId: t.id }, "Tournament ongoing -> completed");
      return { ongoing: ongoing.rowCount ?? 0, completed: completed.rowCount ?? 0, locked: true };
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext('frearena_scheduler'))");
    }
  } catch (err) {
    logger.error({ errCode: (err as { code?: string }).code }, "Tournament scheduler tick failed");
    return { ongoing: 0, completed: 0, locked: false };
  } finally {
    client.release();
  }
}

export function startTournamentScheduler(): NodeJS.Timeout | null {
  if (!config.schedulerEnabled) {
    logger.info("Tournament scheduler disabled via SCHEDULER_ENABLED");
    return null;
  }
  logger.info({ intervalMs: POLL_INTERVAL_MS }, "Tournament scheduler started");
  void runStatusUpdates();
  const timer = setInterval(() => void runStatusUpdates(), POLL_INTERVAL_MS);
  timer.unref();
  return timer;
}
