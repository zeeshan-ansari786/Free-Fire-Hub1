import { Router, type IRouter } from "express";
import {
  db, usersTable, tournamentsTable, registrationsTable, reportsTable,
  transactionsTable, auditLogsTable,
} from "@workspace/db";
import { eq, sql, desc, asc, and, isNull, inArray } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/requireAuth";
import { parseBody, parseId, ApiError, conflict, notFound, idempotencyKey } from "../lib/errors";
import { adminUser, registrationView, tournamentForViewer, transactionView } from "../lib/serialize";
import { applyLedger, lockUser, withIdempotency } from "../lib/ledger";
import { logAudit, notifyUser } from "../lib/audit";
import { anonymizeUser } from "./auth";
import { config } from "../lib/config";

const router: IRouter = Router();

router.get("/admin/stats", requireAdmin, async (_req, res) => {
  const [
    [{ totalPlayers }], [{ totalTournaments }], [{ activeTournaments }],
    [{ totalPrize }], [{ pendingPayments }], [{ pendingReports }],
    [{ recentRegistrations }], [{ pendingDeposits }], [{ pendingWithdrawals }],
    upcomingTournaments,
  ] = await Promise.all([
    db.select({ totalPlayers: sql<number>`count(*)::int` }).from(usersTable).where(isNull(usersTable.deletedAt)),
    db.select({ totalTournaments: sql<number>`count(*)::int` }).from(tournamentsTable).where(isNull(tournamentsTable.deletedAt)),
    db.select({ activeTournaments: sql<number>`count(*)::int` }).from(tournamentsTable).where(eq(tournamentsTable.status, "ongoing")),
    db.select({ totalPrize: sql<number>`coalesce(sum(total_earnings),0)::int` }).from(usersTable),
    db.select({ pendingPayments: sql<number>`count(*)::int` }).from(registrationsTable).where(eq(registrationsTable.paymentStatus, "pending")),
    db.select({ pendingReports: sql<number>`count(*)::int` }).from(reportsTable).where(eq(reportsTable.status, "pending")),
    db.select({ recentRegistrations: sql<number>`count(*)::int` }).from(registrationsTable)
      .where(sql`${registrationsTable.registeredAt} > now() - interval '7 days'`),
    db.select({ pendingDeposits: sql<number>`count(*)::int` }).from(transactionsTable)
      .where(and(eq(transactionsTable.type, "deposit"), eq(transactionsTable.status, "pending"))),
    db.select({ pendingWithdrawals: sql<number>`count(*)::int` }).from(transactionsTable)
      .where(and(eq(transactionsTable.type, "withdrawal"), eq(transactionsTable.status, "pending"))),
    db.select().from(tournamentsTable).where(eq(tournamentsTable.status, "upcoming"))
      .orderBy(asc(tournamentsTable.startDateTime)).limit(5),
  ]);
  res.json({
    totalPlayers: Number(totalPlayers),
    totalTournaments: Number(totalTournaments),
    activeTournaments: Number(activeTournaments),
    totalPrizeDistributed: Number(totalPrize),
    pendingPayments: Number(pendingPayments),
    pendingReports: Number(pendingReports),
    pendingDeposits: Number(pendingDeposits),
    pendingWithdrawals: Number(pendingWithdrawals),
    recentRegistrations: Number(recentRegistrations),
    realMoneyEnabled: config.realMoneyEnabled,
    upcomingTournaments: upcomingTournaments.map((t) =>
      tournamentForViewer(t, { isAdmin: true, registration: null })),
  });
});

router.get("/admin/pending-registrations", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({}).strict(), req.query);
  const regs = await db.select().from(registrationsTable)
    .where(eq(registrationsTable.paymentStatus, "pending"))
    .orderBy(desc(registrationsTable.registeredAt))
    .limit(q.limit).offset((q.page - 1) * q.limit);
  const userIds = [...new Set(regs.map(r => r.userId))];
  const tournamentIds = [...new Set(regs.map(r => r.tournamentId))];
  const [users, tournaments] = await Promise.all([
    userIds.length ? db.select().from(usersTable).where(inArray(usersTable.id, userIds)) : [],
    tournamentIds.length ? db.select().from(tournamentsTable).where(inArray(tournamentsTable.id, tournamentIds)) : [],
  ]);
  const userById = new Map(users.map(u => [u.id, u]));
  const tournamentById = new Map(tournaments.map(t => [t.id, t]));
  const results = regs.map(reg => {
    const user = userById.get(reg.userId); const tournament = tournamentById.get(reg.tournamentId);
    return { ...registrationView(reg), user: user ? adminUser(user) : null,
      tournament: tournament ? tournamentForViewer(tournament, { isAdmin: true, registration: null }) : null };
  });
  res.json(results);
});

router.get("/admin/users", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    search: z.string().trim().max(100).optional(),
    includeDeleted: z.coerce.boolean().optional(),
  }).strict(), req.query);
  const conditions = [];
  if (!q.includeDeleted) conditions.push(isNull(usersTable.deletedAt));
  if (q.search) {
    const like = `%${q.search}%`;
    conditions.push(sql`(${usersTable.username} ILIKE ${like} OR ${usersTable.email} ILIKE ${like}
      OR ${usersTable.inGameName} ILIKE ${like} OR ${usersTable.freeFireUid} LIKE ${q.search + "%"})`);
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const [users, [countRow]] = await Promise.all([
    db.select().from(usersTable).where(where)
      .orderBy(desc(usersTable.createdAt))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(usersTable).where(where),
  ]);
  // Historical shape: bare array. Pagination metadata in headers.
  res.setHeader("X-Total-Count", String(countRow.count));
  res.json(users.map(adminUser));
});

/** Explicit ban/unban with reason; legacy toggle kept when no body is sent. */
router.post("/admin/users/:id/ban", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "user ID");
  const body = parseBody(z.object({
    banned: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
    durationDays: z.coerce.number().int().min(1).max(3650).optional(),
  }).strict(), req.body ?? {});
  const result = await db.transaction(async (tx) => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, id)).for("update");
    if (!user || user.deletedAt) throw notFound("User not found");
    if (user.isAdmin) throw new ApiError(403, "Cannot ban admin users", "FORBIDDEN");
    const banned = body.banned ?? !user.isBanned;
    const [row] = await tx.update(usersTable).set({
      isBanned: banned,
      banReason: banned ? (body.reason ?? null) : null,
      bannedUntil: banned && body.durationDays
        ? new Date(Date.now() + body.durationDays * 24 * 60 * 60_000) : null,
      // Revoke live sessions on ban.
      sessionVersion: banned ? user.sessionVersion + 1 : user.sessionVersion,
      updatedAt: new Date(),
    }).where(eq(usersTable.id, id)).returning();
    await logAudit(tx, req, {
      action: banned ? "user.ban" : "user.unban", entityType: "user", entityId: id,
      reason: body.reason ?? null, before: { isBanned: user.isBanned }, after: { isBanned: banned },
    });
    return row;
  });
  res.json({
    isBanned: result.isBanned,
    message: result.isBanned ? "User banned" : "User unbanned",
    user: adminUser(result),
  });
});

/**
 * Delete a user = soft-delete + anonymize. Registrations, results and the
 * financial ledger are preserved; personal identifiers are scrubbed.
 */
router.delete("/admin/users/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "user ID");
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!user || user.deletedAt) throw notFound("User not found");
  if (user.isAdmin) throw new ApiError(403, "Cannot delete admin accounts", "FORBIDDEN");
  await anonymizeUser(id);
  const { logAuditSafe } = await import("../lib/audit");
  await logAuditSafe(req, { action: "user.delete", entityType: "user", entityId: id });
  res.json({ message: "User deleted (soft-delete; financial history preserved)" });
});

router.get("/admin/financial", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({}).strict(), {
    page: req.query.page, limit: req.query.limit ?? 50,
  });
  const [deposits, withdrawals, entryFees, refunds, prizes, pendingWithdrawals, pendingDeposits] =
    await Promise.all([
      db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, count: sql<number>`count(*)::int` })
        .from(transactionsTable).where(and(eq(transactionsTable.type, "deposit"), eq(transactionsTable.status, "completed"))),
      db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, count: sql<number>`count(*)::int` })
        .from(transactionsTable).where(and(eq(transactionsTable.type, "withdrawal"), eq(transactionsTable.status, "completed"))),
      db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, count: sql<number>`count(*)::int` })
        .from(transactionsTable).where(and(eq(transactionsTable.type, "entry_fee"), eq(transactionsTable.status, "completed"))),
      db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, count: sql<number>`count(*)::int` })
        .from(transactionsTable).where(and(eq(transactionsTable.type, "refund"), eq(transactionsTable.status, "completed"))),
      db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, count: sql<number>`count(*)::int` })
        .from(transactionsTable).where(and(eq(transactionsTable.type, "prize"), eq(transactionsTable.status, "completed"))),
      db.select().from(transactionsTable)
        .where(and(eq(transactionsTable.type, "withdrawal"), eq(transactionsTable.status, "pending")))
        .orderBy(desc(transactionsTable.createdAt)).limit(q.limit),
      db.select().from(transactionsTable)
        .where(and(eq(transactionsTable.type, "deposit"), eq(transactionsTable.status, "pending")))
        .orderBy(desc(transactionsTable.createdAt)).limit(q.limit),
    ]);
  const pendingUserIds = [...new Set([...pendingWithdrawals, ...pendingDeposits].map(t => t.userId))];
  const pendingUsers = pendingUserIds.length ? await db.select().from(usersTable).where(inArray(usersTable.id, pendingUserIds)) : [];
  const pendingUserById = new Map(pendingUsers.map(u => [u.id, u]));
  const withUsers = (txns: typeof pendingWithdrawals) => txns.map(t => {
    const user = pendingUserById.get(t.userId);
    return { ...transactionView(t), user: user ? adminUser(user) : null };
  });
  res.json({
    totalDeposits: Number(deposits[0].total), depositCount: Number(deposits[0].count),
    totalWithdrawals: Number(withdrawals[0].total), withdrawalCount: Number(withdrawals[0].count),
    totalEntryFees: Number(entryFees[0].total), entryFeeCount: Number(entryFees[0].count),
    totalRefunds: Number(refunds[0].total), refundCount: Number(refunds[0].count),
    totalPrizes: Number(prizes[0].total), prizeCount: Number(prizes[0].count),
    realMoneyEnabled: config.realMoneyEnabled,
    pendingWithdrawals: withUsers(pendingWithdrawals),
    pendingDeposits: withUsers(pendingDeposits),
  });
});

/**
 * Approve/reject a pending deposit or withdrawal exactly once, inside a
 * transaction with both rows locked. Deposit approval credits; withdrawal
 * rejection refunds; the other two combinations only change status.
 */
router.post("/admin/financial/:id/approve", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "transaction ID");
  const body = parseBody(z.object({
    action: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(500).optional(),
    payoutReference: z.string().trim().max(64).optional(),
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `financial:${id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const [txn] = await tx.select().from(transactionsTable)
        .where(eq(transactionsTable.id, id)).for("update");
      if (!txn) throw notFound("Transaction not found");
      if (!["deposit", "withdrawal"].includes(txn.type)) {
        throw conflict("Only deposit/withdrawal requests can be approved or rejected", "INVALID_STATE");
      }
      if (txn.status !== "pending") {
        throw conflict(`Transaction already ${txn.status}. It cannot be processed again.`, "ALREADY_PROCESSED");
      }
      const lockedUser = await lockUser(tx, txn.userId);
      let balanceAfter = lockedUser.walletBalance;
      if (body.action === "approve" && txn.type === "deposit") {
        // The pending claim row itself becomes the completed ledger entry:
        // move the balance once, under the user row lock, and stamp
        // balance_after on that same row (no duplicate credit row).
        balanceAfter = lockedUser.walletBalance + txn.amount;
        const updatedUser = await tx.update(usersTable)
          .set({ walletBalance: balanceAfter, updatedAt: new Date() })
          .where(sql`${usersTable.id} = ${lockedUser.id} AND ${usersTable.walletBalance} = ${lockedUser.walletBalance}`)
          .returning({ id: usersTable.id });
        if (updatedUser.length === 0) {
          throw conflict("Wallet balance changed concurrently; please retry", "CONCURRENT_UPDATE");
        }
        lockedUser.walletBalance = balanceAfter;
      }
      if (body.action === "reject" && txn.type === "withdrawal") {
        ({ balanceAfter } = await applyLedger(tx, lockedUser, {
          userId: txn.userId, type: "refund", amount: txn.amount, direction: "credit",
          description: "Withdrawal rejected: balance refunded",
          actorUserId: req.user!.id, reversalOfId: txn.id,
        }));
      }
      const [updated] = await tx.update(transactionsTable).set({
        status: body.action === "approve" ? "completed" : "rejected",
        balanceAfter,
        processedBy: req.user!.id, processedAt: new Date(), updatedAt: new Date(),
        metadata: {
          ...(txn.metadata ?? {}),
          ...(body.payoutReference ? { payoutReference: body.payoutReference } : {}),
          ...(body.reason ? { decisionReason: body.reason } : {}),
        },
      }).where(eq(transactionsTable.id, id)).returning();
      await logAudit(tx, req, {
        action: `financial.${body.action}`, entityType: "transaction", entityId: id,
        reason: body.reason ?? null,
        before: { status: "pending", type: txn.type, amount: txn.amount },
        after: { status: updated.status, balanceAfter },
      });
      await notifyUser(tx, {
        userId: txn.userId, type: "wallet",
        title: txn.type === "deposit" ? "Deposit update" : "Withdrawal update",
        message: `Your ${txn.type} of Rs ${txn.amount} was ${body.action === "approve" ? "approved" : "rejected"}.`,
        actionUrl: "/wallet",
        dedupeKey: `financial-${body.action}:${id}`,
      });
      return {
        status: 200,
        body: {
          message: `${txn.type === "deposit" ? "Deposit" : "Withdrawal"} ${body.action === "approve" ? "approved" : "rejected"}`,
          transaction: transactionView(updated),
          walletBalance: balanceAfter,
        } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

/** Manual wallet credit/debit with mandatory reason and audit trail. */
router.post("/admin/users/:id/wallet", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "user ID");
  const body = parseBody(z.object({
    amount: z.coerce.number().int().min(1).max(1_000_000),
    type: z.enum(["credit", "debit"]),
    reason: z.string().trim().min(3).max(500),
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `admin-wallet:${id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const lockedUser = await lockUser(tx, id);
      if (lockedUser.deletedAt) throw notFound("User not found");
      const { transaction, balanceAfter } = await applyLedger(tx, lockedUser, {
        userId: id,
        type: body.type === "credit" ? "admin_credit" : "admin_debit",
        amount: body.amount,
        direction: body.type === "credit" ? "credit" : "debit",
        description: `[Admin Adjustment] ${body.reason}`,
        idempotencyKey: key ? `admin-wallet:${key}` : null,
        actorUserId: req.user!.id,
      });
      await logAudit(tx, req, {
        action: "wallet.admin_adjust", entityType: "user", entityId: id,
        reason: body.reason, after: { type: body.type, amount: body.amount, balanceAfter },
      });
      return {
        status: 200,
        body: {
          message: `Rs ${body.amount} ${body.type === "credit" ? "credited to" : "deducted from"} wallet`,
          newBalance: balanceAfter,
          transaction: transactionView(transaction),
        } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

router.get("/admin/tournaments/:id/players", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const regs = await db.select().from(registrationsTable)
    .where(eq(registrationsTable.tournamentId, id))
    .orderBy(asc(registrationsTable.registeredAt));
  const results = await Promise.all(regs.map(async (reg) => {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, reg.userId));
    return { ...registrationView(reg), user: user ? adminUser(user) : null };
  }));
  res.json(results);
});

/** Audit log (admin only, paginated, filterable). */
router.get("/admin/audit-logs", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    action: z.string().trim().max(80).optional(),
    entityType: z.string().trim().max(80).optional(),
    actorUserId: z.coerce.number().int().positive().optional(),
  }).strict(), req.query);
  const conditions = [];
  if (q.action) conditions.push(eq(auditLogsTable.action, q.action));
  if (q.entityType) conditions.push(eq(auditLogsTable.entityType, q.entityType));
  if (q.actorUserId) conditions.push(eq(auditLogsTable.actorUserId, q.actorUserId));
  const where = conditions.length ? and(...conditions) : undefined;
  const [logs, [countRow]] = await Promise.all([
    db.select().from(auditLogsTable).where(where)
      .orderBy(desc(auditLogsTable.createdAt))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(auditLogsTable).where(where),
  ]);
  res.json({ logs, total: Number(countRow.count), page: q.page, limit: q.limit });
});

export default router;
