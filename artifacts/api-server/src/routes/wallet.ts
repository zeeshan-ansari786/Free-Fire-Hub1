import { Router, type IRouter } from "express";
import { db, usersTable, transactionsTable } from "@workspace/db";
import { eq, and, desc, sql } from "drizzle-orm";
import { z, upiIdSchema, paginationSchema } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, idempotencyKey, ApiError, conflict } from "../lib/errors";
import { config, realMoneyDisabledError } from "../lib/config";
import { applyLedger, lockUser, withIdempotency } from "../lib/ledger";
import { transactionView } from "../lib/serialize";
import { moneyRateLimit } from "../lib/security";
import { imageUpload, savePrivateProof, sendPrivateProof } from "../lib/uploads";
import { notifyDeposit, notifyWithdrawal } from "../services/whatsapp";
import { logAudit } from "../lib/audit";

const router: IRouter = Router();
const proofUpload = imageUpload(5 * 1024 * 1024);

function assertRealMoneyEnabled(): void {
  if (!config.realMoneyEnabled) {
    throw new ApiError(403, realMoneyDisabledError().error, "REAL_MONEY_DISABLED",
      { realMoneyEnabled: false });
  }
}

router.get("/wallet", requireAuth, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    type: z.enum(["deposit", "withdrawal", "entry_fee", "refund", "prize", "admin_credit", "admin_debit"]).optional(),
    status: z.enum(["pending", "completed", "rejected", "reversed"]).optional(),
  }).strict(), req.query);
  const conditions = [eq(transactionsTable.userId, req.user!.id)];
  if (q.type) conditions.push(eq(transactionsTable.type, q.type));
  if (q.status) conditions.push(eq(transactionsTable.status, q.status));
  const where = and(...conditions);
  const [transactions, [countRow], [user]] = await Promise.all([
    db.select().from(transactionsTable).where(where)
      .orderBy(desc(transactionsTable.createdAt), desc(transactionsTable.id))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(transactionsTable).where(where),
    db.select({ walletBalance: usersTable.walletBalance }).from(usersTable).where(eq(usersTable.id, req.user!.id)),
  ]);
  res.json({
    walletBalance: user.walletBalance,
    realMoneyEnabled: config.realMoneyEnabled,
    transactions: transactions.map(transactionView),
    total: Number(countRow.count), page: q.page, limit: q.limit,
  });
});

/**
 * Manual deposit claim. Creates a PENDING ledger row; balance moves only on
 * admin approval. The UTR/reference is unique across the platform, an
 * optional proof image is stored privately, and Idempotency-Key retries
 * replay instead of duplicating the claim.
 */
router.post("/wallet/deposit", requireAuth, moneyRateLimit, proofUpload.single("proof"), async (req, res) => {
  assertRealMoneyEnabled();
  const body = parseBody(z.object({
    amount: z.coerce.number().int().min(config.minDeposit).max(config.maxDeposit),
    transactionRef: z.string().trim().min(6).max(64).regex(/^[A-Za-z0-9._-]+$/, "Invalid transaction reference"),
    paymentMethod: z.enum(["upi", "qr"]).optional(),
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const proofPath = req.file ? savePrivateProof(req.file, "deposit-proof") : null;

  const result = await withIdempotency(
    { scope: `deposit:${req.user!.id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const lockedUser = await lockUser(tx, req.user!.id);
      const [pendingCount] = await tx.select({ count: sql<number>`count(*)::int` })
        .from(transactionsTable)
        .where(and(
          eq(transactionsTable.userId, req.user!.id),
          eq(transactionsTable.type, "deposit"),
          eq(transactionsTable.status, "pending"),
        ));
      if (Number(pendingCount.count) >= 5) {
        throw conflict("Too many pending deposit requests; wait for approval first", "PENDING_LIMIT");
      }
      const { transaction, balanceAfter } = await applyLedger(tx, lockedUser, {
        userId: req.user!.id, type: "deposit", amount: body.amount, direction: "credit",
        status: "pending", moveBalance: false,
        description: `Deposit via ${body.paymentMethod === "qr" ? "QR Code" : "UPI"}`,
        reference: body.transactionRef,
        idempotencyKey: key ? `deposit:${key}` : null,
        actorUserId: req.user!.id, proofPath,
      });
      return {
        status: 201,
        body: {
          walletBalance: balanceAfter,
          transaction: transactionView(transaction),
          message: `Deposit request of Rs ${body.amount} submitted. It will be credited after admin approval.`,
        } as Record<string, unknown>,
      };
    },
  );
  const txn = (result.body as { transaction?: { id: number } }).transaction;
  if (!result.replayed && txn) {
    notifyDeposit({ amount: body.amount, transactionId: txn.id }).catch(() => {});
  }
  res.status(result.status).json(result.body);
});

/**
 * Withdrawal request: balance is debited atomically into a pending payout;
 * admin approval completes it, rejection refunds it (see admin financial).
 */
router.post("/wallet/withdraw", requireAuth, moneyRateLimit, async (req, res) => {
  assertRealMoneyEnabled();
  const body = parseBody(z.object({
    amount: z.coerce.number().int().min(config.minWithdrawal).max(config.maxWithdrawal),
    upiId: upiIdSchema,
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `withdraw:${req.user!.id}`, key, userId: req.user!.id, payload: { amount: body.amount } },
    async (tx) => {
      const lockedUser = await lockUser(tx, req.user!.id);
      const [pendingCount] = await tx.select({ count: sql<number>`count(*)::int` })
        .from(transactionsTable)
        .where(and(
          eq(transactionsTable.userId, req.user!.id),
          eq(transactionsTable.type, "withdrawal"),
          eq(transactionsTable.status, "pending"),
        ));
      if (Number(pendingCount.count) >= 3) {
        throw conflict("Too many pending withdrawal requests", "PENDING_LIMIT");
      }
      const { transaction, balanceAfter } = await applyLedger(tx, lockedUser, {
        userId: req.user!.id, type: "withdrawal", amount: body.amount, direction: "debit",
        status: "pending",
        description: "Withdrawal to UPI",
        idempotencyKey: key ? `withdraw:${key}` : null,
        actorUserId: req.user!.id,
        // Payout destination is needed by finance; kept in metadata, never
        // in descriptions/logs/notifications.
        metadata: { upiId: body.upiId },
      });
      return {
        status: 201,
        body: {
          walletBalance: balanceAfter,
          transaction: transactionView(transaction),
          message: `Rs ${body.amount} withdrawal requested. Admin will process within 24 hours.`,
        } as Record<string, unknown>,
      };
    },
  );
  const txn = (result.body as { transaction?: { id: number } }).transaction;
  if (!result.replayed && txn) {
    notifyWithdrawal({ amount: body.amount, transactionId: txn.id }).catch(() => {});
  }
  res.status(result.status).json(result.body);
});

/** Cancel a pending deposit claim (withdrawals already debited need admin). */
router.post("/wallet/transactions/:id/cancel", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "transaction ID");
  const updated = await db.transaction(async (tx) => {
    const [txn] = await tx.select().from(transactionsTable)
      .where(and(eq(transactionsTable.id, id), eq(transactionsTable.userId, req.user!.id)))
      .for("update");
    if (!txn) throw new ApiError(404, "Transaction not found", "NOT_FOUND");
    if (txn.type !== "deposit" || txn.status !== "pending") {
      throw conflict("Only pending deposit requests can be cancelled", "INVALID_STATE");
    }
    const [row] = await tx.update(transactionsTable)
      .set({ status: "rejected", processedAt: new Date(), processedBy: req.user!.id, updatedAt: new Date() })
      .where(eq(transactionsTable.id, id)).returning();
    await logAudit(tx, req, { action: "wallet.deposit_cancel", entityType: "transaction", entityId: id });
    return row;
  });
  res.json({ message: "Deposit request cancelled", transaction: transactionView(updated) });
});

/** Private proof download: transaction owner or admin only. */
router.get("/wallet/transactions/:id/proof", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "transaction ID");
  const [txn] = await db.select().from(transactionsTable).where(eq(transactionsTable.id, id));
  if (!txn || (txn.userId !== req.user!.id && !req.user!.isAdmin)) {
    throw new ApiError(404, "Proof not found", "NOT_FOUND");
  }
  sendPrivateProof(res, txn.proofPath);
});

export default router;
