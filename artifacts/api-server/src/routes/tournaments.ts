import { Router, type IRouter } from "express";
import { db, tournamentsTable, registrationsTable, usersTable, leaderboardTable } from "@workspace/db";
import { eq, and, asc, desc, sql, ilike, or, gte, lte, isNull, inArray } from "drizzle-orm";
import { z, tournamentBodySchema, tournamentUpdateSchema, tournamentListQuerySchema } from "@workspace/api-zod";
import { requireAdmin, optionalAuth } from "../middlewares/requireAuth";
import { parseBody, parseQuery, parseId, ApiError, conflict, notFound, idempotencyKey } from "../lib/errors";
import { publicTournament, tournamentForViewer, adminUser, registrationView } from "../lib/serialize";
import { config } from "../lib/config";
import { logAudit, logAuditSafe, notifyUser } from "../lib/audit";
import { lockTournament, kickRegistration, refundRegistration, recountFilledSlots } from "../lib/registration-service";
import { organizerTrust } from "../lib/domain";

const router: IRouter = Router();

/**
 * Tournament discovery: search / filter / sort / pagination.
 * Room credentials are never included in list payloads.
 */
router.get("/tournaments", optionalAuth, async (req, res) => {
  const q = parseQuery(tournamentListQuerySchema, req.query);
  const conditions = [isNull(tournamentsTable.deletedAt)];
  const isAdmin = req.user?.isAdmin ?? false;
  if (q.status && q.status !== "all") {
    if (q.status === "draft" && !isAdmin) {
      res.json({ tournaments: [], total: 0, page: q.page, limit: q.limit });
      return;
    }
    conditions.push(eq(tournamentsTable.status, q.status));
  } else if (!isAdmin) {
    conditions.push(sql`${tournamentsTable.status} <> 'draft'`);
  }
  if (q.search) {
    conditions.push(or(
      ilike(tournamentsTable.title, `%${q.search}%`),
      ilike(tournamentsTable.mapName, `%${q.search}%`),
      ilike(tournamentsTable.description, `%${q.search}%`),
    )!);
  }
  const mode = q.gameMode ?? q.mode;
  if (mode) conditions.push(eq(tournamentsTable.gameMode, mode));
  const map = q.mapName ?? q.map;
  if (map) conditions.push(ilike(tournamentsTable.mapName, map));
  if (q.fee === "free") conditions.push(eq(tournamentsTable.entryFee, 0));
  if (q.fee === "paid") conditions.push(sql`${tournamentsTable.entryFee} > 0`);
  if (q.availability === "open") conditions.push(sql`${tournamentsTable.filledSlots} < ${tournamentsTable.maxSlots}`);
  if (q.availability === "full") conditions.push(sql`${tournamentsTable.filledSlots} >= ${tournamentsTable.maxSlots}`);
  if (q.organizerId) conditions.push(eq(tournamentsTable.organizerId, q.organizerId));
  if (q.from) conditions.push(gte(tournamentsTable.startDateTime, q.from));
  if (q.to) conditions.push(lte(tournamentsTable.startDateTime, q.to));

  const orderBy = {
    "starting-soon": asc(tournamentsTable.startDateTime),
    "starting-late": desc(tournamentsTable.startDateTime),
    "prize-high": desc(tournamentsTable.prizePool),
    "prize-low": asc(tournamentsTable.prizePool),
    "fee-low": asc(tournamentsTable.entryFee),
    "fee-high": desc(tournamentsTable.entryFee),
    "slots-open": desc(sql`${tournamentsTable.maxSlots} - ${tournamentsTable.filledSlots}`),
  }[q.sort];

  const where = and(...conditions);
  const [rows, [countRow]] = await Promise.all([
    db.select().from(tournamentsTable).where(where)
      .orderBy(orderBy, asc(tournamentsTable.id))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(tournamentsTable).where(where),
  ]);
  res.json({
    tournaments: rows.map((t) => isAdmin
      ? tournamentForViewer(t, { isAdmin: true, registration: null })
      : publicTournament(t)),
    total: Number(countRow.count), page: q.page, limit: q.limit,
  });
});

router.post("/tournaments", requireAdmin, async (req, res) => {
  const body = parseBody(tournamentBodySchema, req.body);
  if (body.startDateTime <= new Date()) {
    throw new ApiError(400, "startDateTime must be in the future", "VALIDATION_ERROR");
  }
  if (body.entryFee > 0 && !config.realMoneyEnabled) {
    // Creating a paid tournament is allowed for planning, but registrations
    // stay gated until REAL_MONEY_ENABLED=true. Flag it in the response.
  }
  const [tournament] = await db.insert(tournamentsTable).values({
    ...body,
    description: body.description ?? null,
    rules: body.rules ?? null,
    registrationDeadline: body.registrationDeadline ?? null,
    bannerUrl: body.bannerUrl ?? null,
    organizerId: body.organizerId ?? req.user!.id,
    status: body.status ?? "upcoming",
  }).returning();
  await logAuditSafe(req, {
    action: "tournament.create", entityType: "tournament", entityId: tournament.id,
    after: { title: tournament.title, entryFee: tournament.entryFee, prizePool: tournament.prizePool },
  });
  res.status(201).json({
    ...tournamentForViewer(tournament, { isAdmin: true, registration: null }),
    realMoneyEnabled: config.realMoneyEnabled,
  });
});

router.get("/tournaments/:id", optionalAuth, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const [tournament] = await db.select().from(tournamentsTable).where(eq(tournamentsTable.id, id));
  if (!tournament || tournament.deletedAt
    || (tournament.status === "draft" && !req.user?.isAdmin)) {
    throw notFound("Tournament not found");
  }
  let registration = null;
  if (req.user) {
    const [reg] = await db.select().from(registrationsTable).where(and(
      eq(registrationsTable.tournamentId, id),
      eq(registrationsTable.userId, req.user.id),
      sql`${registrationsTable.registrationStatus} IN ('confirmed','waitlisted')`,
    ));
    registration = reg ?? null;
  }
  const [waitlistRow] = await db.select({ count: sql<number>`count(*)::int` })
    .from(registrationsTable)
    .where(and(eq(registrationsTable.tournamentId, id), eq(registrationsTable.registrationStatus, "waitlisted")));
  const organizer = tournament.organizerId
    ? await organizerSummary(tournament.organizerId) : null;
  res.json({
    ...tournamentForViewer(tournament, { isAdmin: req.user?.isAdmin ?? false, registration }),
    isRegistered: Boolean(registration && registration.registrationStatus === "confirmed"),
    isWaitlisted: Boolean(registration && registration.registrationStatus === "waitlisted"),
    registrationStatus: registration?.paymentStatus ?? null,
    registrationState: registration?.registrationStatus ?? null,
    checkedInAt: registration?.checkedInAt ?? null,
    waitlistCount: Number(waitlistRow.count),
    organizer,
    realMoneyEnabled: config.realMoneyEnabled,
  });
});

const STATUS_TRANSITIONS: Record<string, string[]> = {
  draft: ["upcoming", "cancelled"],
  upcoming: ["ongoing", "cancelled", "draft"],
  ongoing: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};


/** Cancel a tournament: refund every active registration in full, notify, preserve history. */
export async function cancelTournament(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  req: import("express").Request,
  tournament: typeof tournamentsTable.$inferSelect,
  reason: string | undefined,
  softDelete: boolean,
) {
  const active = await tx.select().from(registrationsTable).where(and(
    eq(registrationsTable.tournamentId, tournament.id),
    sql`${registrationsTable.registrationStatus} IN ('confirmed','waitlisted')`,
  )).for("update");
  let refundedTotal = 0;
  for (const reg of active) {
    const refund = Math.max(0, reg.amountPaid - reg.refundedAmount);
    await tx.update(registrationsTable).set({
      registrationStatus: "cancelled", cancelledAt: new Date(),
      paymentStatus: refund > 0 ? "refunded" : reg.paymentStatus,
      adminNote: reason ?? "Tournament cancelled by organizer",
      waitlistPosition: null, updatedAt: new Date(),
    }).where(eq(registrationsTable.id, reg.id));
    if (refund > 0) {
      await refundRegistration(tx, reg, tournament, refund, req.user!.id, "tournament cancelled");
      refundedTotal += refund;
    }
    await notifyUser(tx, {
      userId: reg.userId, type: "tournament_cancelled", tournamentId: tournament.id,
      title: "Tournament cancelled",
      message: `${tournament.title} was cancelled.${refund > 0 ? ` Rs ${refund} was refunded to your wallet.` : ""}`,
      dedupeKey: `tournament-cancelled:${tournament.id}:${reg.id}`,
    });
  }
  await tx.update(tournamentsTable).set({
    status: "cancelled", cancelledAt: new Date(),
    ...(softDelete ? { deletedAt: new Date() } : {}),
    filledSlots: 0, roomId: null, roomPassword: null, updatedAt: new Date(),
  }).where(eq(tournamentsTable.id, tournament.id));
  return { refundedTotal, registrationsCancelled: active.length };
}

router.put("/tournaments/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(tournamentUpdateSchema, req.body);
  const updated = await db.transaction(async (tx) => {
    const tournament = await lockTournament(tx, id);
    if (body.status && body.status !== tournament.status
      && !STATUS_TRANSITIONS[tournament.status]?.includes(body.status)) {
      throw conflict(`Cannot move a ${tournament.status} tournament to ${body.status}`, "INVALID_STATE");
    }
    if (body.maxSlots !== undefined && body.maxSlots < tournament.filledSlots) {
      throw conflict("maxSlots cannot be below the number of filled slots", "VALIDATION_ERROR");
    }
    const hasPaidRegistrations = tournament.filledSlots > 0;
    if (hasPaidRegistrations && (
      (body.entryFee !== undefined && body.entryFee !== tournament.entryFee)
      || (body.prizePool !== undefined && body.prizePool < tournament.prizePool)
    )) {
      throw conflict(
        "Entry fee cannot change and prize pool cannot shrink after registrations exist; cancel with refunds instead",
        "INVALID_STATE");
    }
    if (body.status === "cancelled" && tournament.status !== "cancelled") {
      await cancelTournament(tx, req, tournament, undefined, false);
    }
    const [row] = await tx.update(tournamentsTable).set({
      ...body,
      ...(body.status === "cancelled"
        ? { filledSlots: 0, roomId: null, roomPassword: null }
        : {}),
      cancelledAt: body.status === "cancelled" ? new Date() : tournament.cancelledAt,
      updatedAt: new Date(),
    }).where(eq(tournamentsTable.id, id)).returning();
    await logAudit(tx, req, {
      action: "tournament.update", entityType: "tournament", entityId: id,
      before: { status: tournament.status, entryFee: tournament.entryFee, prizePool: tournament.prizePool },
      after: { status: row.status, entryFee: row.entryFee, prizePool: row.prizePool },
    });
    return row;
  });
  res.json(tournamentForViewer(updated, { isAdmin: true, registration: null }));
});

/**
 * Delete = cancel + full refunds + soft-delete. Registrations, results and
 * ledger history are preserved; nothing is hard-deleted.
 */
router.delete("/tournaments/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(z.object({ reason: z.string().trim().max(500).optional() }).strict(), req.body ?? {});
  const result = await db.transaction(async (tx) => {
    const tournament = await lockTournament(tx, id);
    const outcome = await cancelTournament(tx, req, tournament, body.reason, true);
    await logAudit(tx, req, {
      action: "tournament.delete", entityType: "tournament", entityId: id,
      reason: body.reason ?? null, after: outcome,
    });
    return { ...outcome, title: tournament.title };
  });
  res.json({
    success: true,
    message: `Tournament "${result.title}" cancelled; ${result.registrationsCancelled} registration(s) refunded Rs ${result.refundedTotal} in total`,
    ...result,
  });
});

router.post("/tournaments/:id/room", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(z.object({
    roomId: z.string().trim().min(1).max(64),
    roomPassword: z.string().trim().min(1).max(64),
    perKillPrize: z.coerce.number().int().min(0).max(1_000_000).optional(),
  }).strict(), req.body);
  const [tournament] = await db.update(tournamentsTable).set({
    roomId: body.roomId, roomPassword: body.roomPassword,
    ...(body.perKillPrize !== undefined ? { perKillPrize: body.perKillPrize } : {}),
    updatedAt: new Date(),
  }).where(and(eq(tournamentsTable.id, id), isNull(tournamentsTable.deletedAt))).returning();
  if (!tournament) throw notFound("Tournament not found");
  // Audit the action, never the credentials themselves.
  await logAuditSafe(req, { action: "tournament.room_set", entityType: "tournament", entityId: id });
  res.json(tournamentForViewer(tournament, { isAdmin: true, registration: null }));
});

router.post("/tournaments/:id/players/:regId/kick", requireAdmin, async (req, res) => {
  const tournamentId = parseId(req.params.id, "tournament ID");
  const regId = parseId(req.params.regId, "registration ID");
  const body = parseBody(z.object({ reason: z.string().trim().max(500).optional() }).strict(), req.body ?? {});
  void idempotencyKey(req);
  const { refunded } = await db.transaction((tx) =>
    kickRegistration(tx, req, tournamentId, regId, body.reason ?? "Disqualified by admin"));
  res.json({ message: "Player disqualified", refunded });
});

router.get("/tournaments/:id/players", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const regs = await db.select().from(registrationsTable)
    .where(eq(registrationsTable.tournamentId, id))
    .orderBy(asc(registrationsTable.registeredAt));
  const userIds = [...new Set(regs.map(r => r.userId))];
  const users = userIds.length ? await db.select().from(usersTable).where(inArray(usersTable.id, userIds)) : [];
  const userById = new Map(users.map(u => [u.id, u]));
  const results = regs.map(reg => { const user = userById.get(reg.userId);
    return { ...registrationView(reg), user: user ? adminUser(user) : null }; });
  res.json(results);
});

// ── Organizer reliability / prize trust ─────────────────────────────────────
export async function organizerSummary(organizerId: number) {
  const [organizer] = await db.select().from(usersTable).where(eq(usersTable.id, organizerId));
  if (!organizer || organizer.deletedAt) return null;
  const [stats] = await db.select({
    hosted: sql<number>`count(*)::int`,
    completed: sql<number>`count(*) FILTER (WHERE ${tournamentsTable.status} = 'completed')::int`,
    cancelled: sql<number>`count(*) FILTER (WHERE ${tournamentsTable.status} = 'cancelled')::int`,
    prizePool: sql<number>`coalesce(sum(${tournamentsTable.prizePool}),0)::int`,
    verified: sql<number>`count(*) FILTER (WHERE ${tournamentsTable.resultsVerifiedAt} IS NOT NULL)::int`,
  }).from(tournamentsTable)
    .where(and(eq(tournamentsTable.organizerId, organizerId), isNull(tournamentsTable.deletedAt)));
  const [paid] = await db.select({
    total: sql<number>`coalesce(sum(${leaderboardTable.prize}),0)::int`,
  }).from(leaderboardTable)
    .innerJoin(tournamentsTable, eq(leaderboardTable.tournamentId, tournamentsTable.id))
    .where(eq(tournamentsTable.organizerId, organizerId));
  const trust = organizerTrust({
    tournamentsHosted: Number(stats.hosted),
    tournamentsCompleted: Number(stats.completed),
    tournamentsCancelled: Number(stats.cancelled),
    totalPrizePool: Number(stats.prizePool),
    totalPrizePaid: Number(paid.total),
    resultsVerified: Number(stats.verified),
    reportsUpheld: 0,
  });
  return {
    id: organizer.id,
    username: organizer.username,
    inGameName: organizer.inGameName,
    verified: organizer.isVerified,
    trustScore: trust.score,
    insufficientHistory: trust.insufficientHistory,
    breakdown: trust.breakdown,
  };
}

router.get("/organizers/:id", async (req, res) => {
  const id = parseId(req.params.id, "organizer ID");
  const summary = await organizerSummary(id);
  if (!summary) throw notFound("Organizer not found");
  res.json(summary);
});

export { recountFilledSlots };
export default router;
