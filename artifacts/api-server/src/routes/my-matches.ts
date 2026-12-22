import { Router, type IRouter } from "express";
import { db, registrationsTable, tournamentsTable, leaderboardTable } from "@workspace/db";
import { eq, and, desc } from "drizzle-orm";
import { paginationSchema } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { parseBody } from "../lib/errors";
import { tournamentForViewer, registrationView } from "../lib/serialize";

const router: IRouter = Router();

/** Own registrations with room credentials gated by the single reveal policy. */
router.get("/my-matches", requireAuth, async (req, res) => {
  const q = parseBody(paginationSchema.extend({}).strict(), {
    page: req.query.page, limit: req.query.limit ?? 50,
  });
  const regs = await db.select().from(registrationsTable)
    .where(eq(registrationsTable.userId, req.user!.id))
    .orderBy(desc(registrationsTable.registeredAt))
    .limit(q.limit).offset((q.page - 1) * q.limit);

  const results = await Promise.all(regs.map(async (reg) => {
    const [tournament] = await db.select().from(tournamentsTable)
      .where(eq(tournamentsTable.id, reg.tournamentId));
    let leaderboardEntry = null;
    if (tournament?.status === "completed") {
      const [entry] = await db.select().from(leaderboardTable).where(and(
        eq(leaderboardTable.tournamentId, reg.tournamentId),
        eq(leaderboardTable.userId, req.user!.id),
      ));
      leaderboardEntry = entry ?? null;
    }
    const minutesUntilStart = tournament
      ? (tournament.startDateTime.getTime() - Date.now()) / 60_000 : null;
    return {
      ...registrationView(reg),
      tournament: tournament
        ? tournamentForViewer(tournament, { isAdmin: req.user!.isAdmin, registration: reg })
        : null,
      leaderboardEntry,
      minutesUntilStart,
    };
  }));
  res.json({ matches: results, page: q.page, limit: q.limit });
});

export default router;
