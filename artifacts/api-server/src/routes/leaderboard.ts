import { Router, type IRouter } from "express";
import { db, leaderboardTable, usersTable, tournamentsTable, registrationsTable } from "@workspace/db";
import { eq, desc, asc, sql, and, isNull } from "drizzle-orm";
import { z, resultsBodySchema, paginationSchema } from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/requireAuth";
import { parseBody, parseId, idempotencyKey, ApiError, conflict, notFound } from "../lib/errors";
import { publicUser, adminUser } from "../lib/serialize";
import { placementPoints, KILL_POINTS } from "../lib/domain";
import { applyLedger, lockUser, withIdempotency } from "../lib/ledger";
import { lockTournament } from "../lib/registration-service";
import { logAudit, notifyUser } from "../lib/audit";
import { config } from "../lib/config";

const router: IRouter = Router();

function entryView(entry: typeof leaderboardTable.$inferSelect, user: typeof usersTable.$inferSelect | null, admin = false) {
  return {
    ...entry,
    // Transparent points breakdown for every result row.
    pointsBreakdown: {
      placementPoints: entry.placementPoints,
      killPoints: entry.killPoints,
      totalPoints: entry.totalPoints,
      formula: "placement points (12/8/6/4/2/1) + 1 per kill",
    },
    user: user ? (admin ? adminUser(user) : publicUser(user)) : null,
  };
}

router.get("/tournaments/:id/leaderboard", async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const entries = await db.select().from(leaderboardTable)
    .where(eq(leaderboardTable.tournamentId, id))
    .orderBy(asc(leaderboardTable.rank));
  const results = await Promise.all(entries.map(async (entry) => {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, entry.userId));
    return entryView(entry, user ?? null);
  }));
  res.json(results);
});

/**
 * Submit or correct tournament results.
 * - Validated fully BEFORE any write (participants, duplicates, placements,
 *   prize pool cap); an invalid submission never erases prior results.
 * - Settlement is delta-based: matches/earnings/wallet are adjusted by the
 *   difference from the previous settlement, so corrections never
 *   double-count and prize money moves through the ledger exactly once
 *   per net change. Idempotency-Key retries replay.
 */
router.post("/tournaments/:id/leaderboard", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(resultsBodySchema, req.body);
  const key = idempotencyKey(req);

  const result = await withIdempotency(
    { scope: `results:${id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const tournament = await lockTournament(tx, id);
      if (tournament.status === "draft" || tournament.status === "cancelled") {
        throw conflict(`Cannot post results for a ${tournament.status} tournament`, "INVALID_STATE");
      }
      const userIds = body.entries.map((e) => e.userId);
      if (new Set(userIds).size !== userIds.length) {
        throw new ApiError(400, "Duplicate player in results", "VALIDATION_ERROR");
      }
      const placements = body.entries.map((e) => e.placement);
      if (new Set(placements).size !== placements.length) {
        throw new ApiError(400, "Placements must be unique", "VALIDATION_ERROR");
      }
      const totalPrize = body.entries.reduce((s, e) => s + (e.prize ?? 0), 0);
      if (totalPrize > tournament.prizePool) {
        throw new ApiError(400,
          `Total prize Rs ${totalPrize} exceeds the prize pool Rs ${tournament.prizePool}`,
          "PRIZE_POOL_EXCEEDED");
      }
      if (totalPrize > 0 && !config.realMoneyEnabled) {
        throw new ApiError(403,
          "Prize payouts are real-money operations and are currently disabled. Submit results with prize 0, or enable REAL_MONEY_ENABLED.",
          "REAL_MONEY_DISABLED");
      }
      // Every entry must be a confirmed participant of this tournament.
      const participants = await tx.select({ userId: registrationsTable.userId })
        .from(registrationsTable)
        .where(and(
          eq(registrationsTable.tournamentId, id),
          eq(registrationsTable.registrationStatus, "confirmed"),
        ));
      const participantIds = new Set(participants.map((p) => p.userId));
      const outsider = userIds.find((u) => !participantIds.has(u));
      if (outsider) {
        throw new ApiError(400, `Player ${outsider} is not a confirmed participant of this tournament`, "VALIDATION_ERROR");
      }

      const previous = await tx.select().from(leaderboardTable)
        .where(eq(leaderboardTable.tournamentId, id)).for("update");
      const prevByUser = new Map(previous.map((p) => [p.userId, p]));

      const scored = body.entries.map((entry) => {
        const pp = placementPoints(entry.placement);
        const kp = entry.kills * KILL_POINTS;
        return { ...entry, prize: entry.prize ?? 0, placementPoints: pp, killPoints: kp, totalPoints: pp + kp };
      }).sort((a, b) =>
        b.totalPoints - a.totalPoints || b.kills - a.kills || a.placement - b.placement);

      const settledAt = new Date();
      const output = [];
      const seen = new Set<number>();
      for (let i = 0; i < scored.length; i++) {
        const entry = scored[i];
        seen.add(entry.userId);
        const prev = prevByUser.get(entry.userId);
        const lockedUser = await lockUser(tx, entry.userId);
        const prizeDelta = entry.prize - (prev?.prize ?? 0);
        const matchesDelta = prev ? 0 : 1;
        if (prizeDelta !== 0) {
          await applyLedger(tx, lockedUser, {
            userId: entry.userId,
            type: prizeDelta > 0 ? "prize" : "admin_debit",
            amount: Math.abs(prizeDelta),
            direction: prizeDelta > 0 ? "credit" : "debit",
            description: prizeDelta > 0
              ? `Prize for ${tournament.title} (placement ${entry.placement})`
              : `Prize correction for ${tournament.title}`,
            relatedTournamentId: id, actorUserId: req.user!.id,
            metadata: { placement: entry.placement, kills: entry.kills },
          });
        }
        await tx.update(usersTable).set({
          matchesPlayed: sql`${usersTable.matchesPlayed} + ${matchesDelta}`,
          totalEarnings: sql`GREATEST(0, ${usersTable.totalEarnings} + ${prizeDelta})`,
          updatedAt: settledAt,
        }).where(eq(usersTable.id, entry.userId));

        const values = {
          tournamentId: id, userId: entry.userId, rank: i + 1,
          kills: entry.kills, placement: entry.placement,
          placementPoints: entry.placementPoints, killPoints: entry.killPoints,
          totalPoints: entry.totalPoints, prize: entry.prize,
          verificationStatus: body.verificationStatus ?? prev?.verificationStatus ?? "unverified",
          evidenceUrl: body.evidenceUrl ?? prev?.evidenceUrl ?? null,
          settledAt, version: (prev?.version ?? 0) + 1, updatedAt: settledAt,
        };
        const [row] = prev
          ? await tx.update(leaderboardTable).set(values)
              .where(eq(leaderboardTable.id, prev.id)).returning()
          : await tx.insert(leaderboardTable).values(values).returning();
        if (!prev || prizeDelta !== 0) {
          await notifyUser(tx, {
            userId: entry.userId, type: "result", tournamentId: id,
            title: "Result posted",
            message: `You placed #${entry.placement} in ${tournament.title} with ${entry.totalPoints} points.${entry.prize > 0 ? ` Prize: Rs ${entry.prize}.` : ""}`,
            actionUrl: `/tournaments/${id}`,
            dedupeKey: `result:${id}:${entry.userId}:v${values.version}`,
          });
        }
        output.push(entryView(row, lockedUser));
      }

      // Players removed by a correction: reverse their prize and match count.
      for (const prev of previous) {
        if (seen.has(prev.userId)) continue;
        const lockedUser = await lockUser(tx, prev.userId);
        if (prev.prize > 0) {
          await applyLedger(tx, lockedUser, {
            userId: prev.userId, type: "admin_debit", amount: prev.prize, direction: "debit",
            description: `Prize reversal for ${tournament.title} (result correction)`,
            relatedTournamentId: id, actorUserId: req.user!.id,
          });
        }
        await tx.update(usersTable).set({
          matchesPlayed: sql`GREATEST(0, ${usersTable.matchesPlayed} - 1)`,
          totalEarnings: sql`GREATEST(0, ${usersTable.totalEarnings} - ${prev.prize})`,
          updatedAt: settledAt,
        }).where(eq(usersTable.id, prev.userId));
        await tx.delete(leaderboardTable).where(eq(leaderboardTable.id, prev.id));
      }

      await tx.update(tournamentsTable).set({
        status: tournament.status === "ongoing" ? "completed" : tournament.status,
        resultsVerifiedAt: body.verificationStatus === "verified" ? settledAt : tournament.resultsVerifiedAt,
        updatedAt: settledAt,
      }).where(eq(tournamentsTable.id, id));

      await recalculateGlobalRanks(tx);
      await logAudit(tx, req, {
        action: "results.settle", entityType: "tournament", entityId: id,
        before: { entries: previous.length },
        after: { entries: output.length, totalPrize, correction: previous.length > 0 },
      });
      return { status: 200, body: { results: output, entries: output } as Record<string, unknown> };
    },
  );
  // Preserve the historical array response shape for existing clients.
  const bodyOut = result.body as { results?: unknown };
  res.status(result.status).json(bodyOut.results ?? result.body);
});

/** Admin marks posted results as verified (transparent verification state). */
router.post("/tournaments/:id/leaderboard/verify", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(z.object({
    evidenceUrl: z.string().trim().max(2048).nullish()
      .refine((v) => !v || /^https:\/\//.test(v) || v.startsWith("/api/uploads/"), "evidenceUrl must be https"),
  }).strict(), req.body ?? {});
  const updated = await db.transaction(async (tx) => {
    await lockTournament(tx, id);
    const rows = await tx.update(leaderboardTable).set({
      verificationStatus: "verified",
      ...(body.evidenceUrl !== undefined ? { evidenceUrl: body.evidenceUrl } : {}),
      updatedAt: new Date(),
    }).where(eq(leaderboardTable.tournamentId, id)).returning();
    if (rows.length === 0) throw notFound("No results posted for this tournament");
    await tx.update(tournamentsTable)
      .set({ resultsVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(tournamentsTable.id, id));
    await logAudit(tx, req, { action: "results.verify", entityType: "tournament", entityId: id });
    return rows;
  });
  res.json({ message: "Results verified", verifiedEntries: updated.length });
});

/** Player disputes a result: flags it and opens a support ticket for admins. */
router.post("/tournaments/:id/leaderboard/dispute", async (req, res, next) => {
  const { requireAuth } = await import("../middlewares/requireAuth");
  requireAuth(req, res, next);
}, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(z.object({
    reason: z.string().trim().min(5).max(1000),
  }).strict(), req.body);
  const { supportTicketsTable, supportMessagesTable } = await import("@workspace/db");
  const [entry] = await db.select().from(leaderboardTable).where(and(
    eq(leaderboardTable.tournamentId, id), eq(leaderboardTable.userId, req.user!.id)));
  if (!entry) throw notFound("No result found for you in this tournament");
  const ticketId = await db.transaction(async (tx) => {
    await tx.update(leaderboardTable)
      .set({ verificationStatus: "disputed", updatedAt: new Date() })
      .where(eq(leaderboardTable.id, entry.id));
    const [ticket] = await tx.insert(supportTicketsTable).values({
      userId: req.user!.id, subject: `Result dispute: tournament ${id}`,
      category: "dispute", tournamentId: id,
    }).returning();
    await tx.insert(supportMessagesTable).values({
      ticketId: ticket.id, authorUserId: req.user!.id, body: body.reason,
    });
    await logAudit(tx, req, {
      action: "results.dispute", entityType: "tournament", entityId: id,
      actorUserId: req.user!.id,
    });
    return ticket.id;
  });
  res.status(201).json({ message: "Dispute submitted. An admin will review the result.", ticketId });
});

export async function recalculateGlobalRanks(tx: Parameters<Parameters<typeof db.transaction>[0]>[0]): Promise<void> {
  await tx.execute(sql`
    UPDATE users u SET global_rank = ranked.rn
    FROM (
      SELECT id, ROW_NUMBER() OVER (
        ORDER BY total_earnings DESC, matches_played DESC, id ASC) AS rn
      FROM users WHERE deleted_at IS NULL AND is_verified = true AND is_banned = false
    ) ranked
    WHERE u.id = ranked.id`);
}

router.get("/leaderboard/stats", async (_req, res) => {
  const [[{ totalPlayers }], topKillerRow, [{ totalTournaments }], [{ totalPrize }]] = await Promise.all([
    db.select({ totalPlayers: sql<number>`count(*)::int` }).from(usersTable)
      .where(and(isNull(usersTable.deletedAt), eq(usersTable.isVerified, true))),
    db.select({
      userId: leaderboardTable.userId,
      totalKills: sql<number>`coalesce(sum(${leaderboardTable.kills}),0)::int`,
    }).from(leaderboardTable)
      .groupBy(leaderboardTable.userId)
      .orderBy(desc(sql`sum(${leaderboardTable.kills})`))
      .limit(1),
    db.select({ totalTournaments: sql<number>`count(*)::int` }).from(tournamentsTable)
      .where(isNull(tournamentsTable.deletedAt)),
    db.select({ totalPrize: sql<number>`coalesce(sum(${leaderboardTable.prize}),0)::int` }).from(leaderboardTable),
  ]);
  let topKiller = null;
  if (topKillerRow[0]) {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, topKillerRow[0].userId));
    if (user && !user.deletedAt) {
      topKiller = { userId: user.id, totalKills: Number(topKillerRow[0].totalKills), user: publicUser(user) };
    }
  }
  // Real counts only — no artificial minimums.
  res.json({
    totalPlayers: Number(totalPlayers),
    totalTournaments: Number(totalTournaments),
    totalPrizeDistributed: Number(totalPrize),
    topKiller,
  });
});

router.get("/leaderboard/global", async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    search: z.string().trim().max(100).optional(),
  }).strict(), req.query);
  const conditions = [
    isNull(usersTable.deletedAt), eq(usersTable.isVerified, true), eq(usersTable.isBanned, false),
  ];
  if (q.search) {
    conditions.push(sql`(${usersTable.username} ILIKE ${"%" + q.search + "%"}
      OR ${usersTable.inGameName} ILIKE ${"%" + q.search + "%"})`);
  }
  const where = and(...conditions);
  const [players, [countRow]] = await Promise.all([
    db.select().from(usersTable).where(where)
      .orderBy(desc(usersTable.totalEarnings), desc(usersTable.matchesPlayed), asc(usersTable.id))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(usersTable).where(where),
  ]);
  const results = await Promise.all(players.map(async (user, idx) => {
    const [agg] = await db.select({
      totalKills: sql<number>`coalesce(sum(${leaderboardTable.kills}),0)::int`,
      totalPoints: sql<number>`coalesce(sum(${leaderboardTable.totalPoints}),0)::int`,
    }).from(leaderboardTable).where(eq(leaderboardTable.userId, user.id));
    return {
      rank: (q.page - 1) * q.limit + idx + 1,
      user: publicUser(user),
      totalPoints: Number(agg.totalPoints),
      totalKills: Number(agg.totalKills),
      matchesPlayed: user.matchesPlayed,
      totalEarnings: user.totalEarnings,
    };
  }));
  res.json({ players: results, total: Number(countRow.count), page: q.page, limit: q.limit });
});

// ── Admin leaderboard management ────────────────────────────────────────────
router.get("/admin/leaderboard", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    search: z.string().trim().max(100).optional(),
  }).strict(), req.query);
  const conditions = [isNull(usersTable.deletedAt)];
  if (q.search) {
    conditions.push(sql`(${usersTable.username} ILIKE ${"%" + q.search + "%"}
      OR ${usersTable.email} ILIKE ${"%" + q.search + "%"})`);
  }
  const users = await db.select().from(usersTable).where(and(...conditions))
    .orderBy(desc(usersTable.totalEarnings), asc(usersTable.id))
    .limit(q.limit).offset((q.page - 1) * q.limit);
  const results = await Promise.all(users.map(async (user) => {
    const [agg] = await db.select({
      totalKills: sql<number>`coalesce(sum(${leaderboardTable.kills}),0)::int`,
      totalPoints: sql<number>`coalesce(sum(${leaderboardTable.totalPoints}),0)::int`,
    }).from(leaderboardTable).where(eq(leaderboardTable.userId, user.id));
    return {
      rank: user.globalRank, user: adminUser(user),
      totalPoints: Number(agg.totalPoints), totalKills: Number(agg.totalKills),
      matchesPlayed: user.matchesPlayed, totalEarnings: user.totalEarnings,
    };
  }));
  res.json(results);
});

router.put("/admin/leaderboard/:userId", requireAdmin, async (req, res) => {
  const userId = parseId(req.params.userId, "user ID");
  const body = parseBody(z.object({
    matchesPlayed: z.coerce.number().int().min(0).max(1_000_000).optional(),
    totalEarnings: z.coerce.number().int().min(0).max(100_000_000).optional(),
    globalRank: z.coerce.number().int().min(0).max(1_000_000).optional(),
    reason: z.string().trim().min(3).max(500),
  }).strict(), req.body);
  const user = await db.transaction(async (tx) => {
    const locked = await lockUser(tx, userId);
    const { reason, ...updates } = body;
    if (Object.keys(updates).length === 0) throw new ApiError(400, "Nothing to update", "VALIDATION_ERROR");
    const [row] = await tx.update(usersTable)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(usersTable.id, userId)).returning();
    await logAudit(tx, req, {
      action: "leaderboard.manual_update", entityType: "user", entityId: userId, reason,
      before: { matchesPlayed: locked.matchesPlayed, totalEarnings: locked.totalEarnings, globalRank: locked.globalRank },
      after: updates,
    });
    if (body.globalRank === undefined) await recalculateGlobalRanks(tx);
    const [fresh] = await tx.select().from(usersTable).where(eq(usersTable.id, userId));
    return fresh ?? row;
  });
  res.json({ message: "Player stats updated", user: adminUser(user) });
});

/**
 * Remove a player's results with full reversal: prizes are debited back
 * through the ledger and counters recomputed — history stays auditable.
 */
router.delete("/admin/leaderboard/:userId", requireAdmin, async (req, res) => {
  const userId = parseId(req.params.userId, "user ID");
  await db.transaction(async (tx) => {
    const locked = await lockUser(tx, userId);
    const entries = await tx.select().from(leaderboardTable)
      .where(eq(leaderboardTable.userId, userId)).for("update");
    const totalPrize = entries.reduce((s, e) => s + e.prize, 0);
    if (totalPrize > 0) {
      await applyLedger(tx, locked, {
        userId, type: "admin_debit", amount: totalPrize, direction: "debit",
        description: "Prize reversal: leaderboard entries removed by admin",
        actorUserId: req.user!.id,
      });
    }
    await tx.delete(leaderboardTable).where(eq(leaderboardTable.userId, userId));
    await tx.update(usersTable).set({
      matchesPlayed: 0, totalEarnings: 0, updatedAt: new Date(),
    }).where(eq(usersTable.id, userId));
    await recalculateGlobalRanks(tx);
    await logAudit(tx, req, {
      action: "leaderboard.remove_player", entityType: "user", entityId: userId,
      after: { entriesRemoved: entries.length, prizeReversed: totalPrize },
    });
  });
  res.json({ message: "Player removed from leaderboard" });
});

export default router;
