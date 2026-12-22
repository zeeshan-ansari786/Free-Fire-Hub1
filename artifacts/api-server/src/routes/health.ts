import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { config } from "../lib/config";
import { runStatusUpdates } from "../lib/scheduler";
import crypto from "crypto";

const router: IRouter = Router();

/** Liveness: process is up. Does not touch the database. */
router.get("/healthz", (_req, res) => {
  res.json({ status: "ok" });
});

/** Readiness: database reachable and migrations applied. */
router.get("/readyz", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS applied FROM schema_migrations");
    res.json({
      status: "ready",
      database: "ok",
      migrationsApplied: rows[0]?.applied ?? 0,
      realMoneyEnabled: config.realMoneyEnabled,
    });
  } catch {
    res.status(503).json({ status: "not_ready", database: "unavailable", code: "NOT_READY" });
  }
});

export default router;

/** Vercel Cron reconciliation (Hobby: daily). Bearer CRON_SECRET required. */
router.get("/cron/tournament-status", async (req, res) => {
  const expected = config.cronSecret;
  const supplied = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const ok = !!expected && supplied.length === expected.length && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  if (!ok) { res.status(401).json({ error: "Unauthorized", code: "UNAUTHORIZED", requestId: req.requestId }); return; }
  const result = await runStatusUpdates();
  res.json({ status: "ok", ...result, realMoneyEnabled: config.realMoneyEnabled });
});
