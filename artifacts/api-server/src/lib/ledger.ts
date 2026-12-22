import crypto from "crypto";
import { eq, sql } from "drizzle-orm";
import {
  db, usersTable, transactionsTable, idempotencyKeysTable,
  type Tx, type Transaction,
} from "@workspace/db";
import { ApiError, conflict } from "./errors";

/**
 * Money movement primitives. Every balance change happens inside a database
 * transaction with the user row locked (SELECT ... FOR UPDATE) and writes an
 * append-only ledger row carrying balance_after. Callers must use these
 * helpers instead of updating users.wallet_balance directly.
 */

export async function lockUser(tx: Tx, userId: number) {
  const [user] = await tx.select().from(usersTable)
    .where(eq(usersTable.id, userId)).for("update");
  if (!user) throw new ApiError(404, "User not found", "NOT_FOUND");
  return user;
}

export interface LedgerEntry {
  userId: number;
  type: "deposit" | "withdrawal" | "entry_fee" | "refund" | "prize" | "admin_credit" | "admin_debit";
  amount: number; // whole rupees, >= 0
  direction: "credit" | "debit";
  status?: "pending" | "completed" | "rejected" | "reversed";
  description: string;
  reference?: string | null;
  idempotencyKey?: string | null;
  relatedTournamentId?: number | null;
  relatedRegistrationId?: number | null;
  actorUserId?: number | null;
  reversalOfId?: number | null;
  proofPath?: string | null;
  metadata?: Record<string, unknown> | null;
  /** false = record a pending claim without moving the balance (e.g. deposit request). */
  moveBalance?: boolean;
}

/**
 * Apply a ledger entry to a locked user row. Debits that would overdraw are
 * rejected with 402. Returns the inserted transaction and the new balance.
 * The caller must have locked the user row in the same transaction.
 */
export async function applyLedger(
  tx: Tx,
  lockedUser: { id: number; walletBalance: number },
  entry: LedgerEntry,
): Promise<{ transaction: Transaction; balanceAfter: number }> {
  if (!Number.isInteger(entry.amount) || entry.amount < 0) {
    throw new ApiError(400, "Amount must be a non-negative whole number", "VALIDATION_ERROR");
  }
  const move = entry.moveBalance ?? true;
  let balanceAfter = lockedUser.walletBalance;
  if (move && entry.amount > 0) {
    if (entry.direction === "debit") {
      if (lockedUser.walletBalance < entry.amount) {
        throw new ApiError(402, "Insufficient wallet balance", "INSUFFICIENT_BALANCE",
          { required: entry.amount, balance: lockedUser.walletBalance });
      }
      balanceAfter = lockedUser.walletBalance - entry.amount;
    } else {
      balanceAfter = lockedUser.walletBalance + entry.amount;
    }
    // Atomic conditional update as a second line of defence behind the row lock.
    const updated = await tx.update(usersTable)
      .set({ walletBalance: balanceAfter, updatedAt: new Date() })
      .where(sql`${usersTable.id} = ${lockedUser.id} AND ${usersTable.walletBalance} = ${lockedUser.walletBalance}`)
      .returning({ id: usersTable.id });
    if (updated.length === 0) throw conflict("Wallet balance changed concurrently; please retry", "CONCURRENT_UPDATE");
    lockedUser.walletBalance = balanceAfter;
  }
  const [transaction] = await tx.insert(transactionsTable).values({
    userId: entry.userId,
    type: entry.type,
    amount: entry.amount,
    status: entry.status ?? "completed",
    description: entry.description,
    reference: entry.reference ?? null,
    idempotencyKey: entry.idempotencyKey ?? null,
    balanceAfter,
    relatedTournamentId: entry.relatedTournamentId ?? null,
    relatedRegistrationId: entry.relatedRegistrationId ?? null,
    actorUserId: entry.actorUserId ?? null,
    reversalOfId: entry.reversalOfId ?? null,
    proofPath: entry.proofPath ?? null,
    metadata: entry.metadata ?? null,
    processedAt: (entry.status ?? "completed") === "completed" ? new Date() : null,
    processedBy: entry.actorUserId ?? null,
  }).returning();
  return { transaction, balanceAfter };
}

/**
 * Generic idempotency for mutating endpoints. The first request with a given
 * scope+key runs `fn` inside a transaction and stores its JSON response;
 * retries with the same key and same payload replay the stored response;
 * the same key with a different payload is a 409. Without a key, `fn` just
 * runs in a transaction. Concurrent duplicates serialize on the unique index.
 */
export async function withIdempotency<T extends Record<string, unknown>>(
  opts: { scope: string; key: string | null; userId: number | null; payload: unknown },
  fn: (tx: Tx) => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  if (!opts.key) {
    const result = await db.transaction(fn);
    return { ...result, replayed: false };
  }
  const key: string = opts.key;
  const requestHash = crypto.createHash("sha256")
    .update(JSON.stringify(opts.payload ?? {})).digest("hex");
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(idempotencyKeysTable)
        .where(sql`${idempotencyKeysTable.scope} = ${opts.scope} AND ${idempotencyKeysTable.key} = ${key}`)
        .for("update");
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw conflict("Idempotency-Key was already used with a different payload", "IDEMPOTENCY_KEY_REUSE");
        }
        if (existing.responseBody) {
          return { status: existing.responseStatus ?? 200, body: existing.responseBody as T, replayed: true };
        }
        throw conflict("A request with this Idempotency-Key is still in progress", "IDEMPOTENCY_IN_PROGRESS");
      }
      const [claim] = await tx.insert(idempotencyKeysTable).values({
        scope: opts.scope, key, userId: opts.userId, requestHash,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      }).returning();
      const result = await fn(tx);
      await tx.update(idempotencyKeysTable)
        .set({ responseStatus: result.status, responseBody: result.body })
        .where(eq(idempotencyKeysTable.id, claim.id));
      return { ...result, replayed: false };
    });
  } catch (err) {
    // A concurrent twin won the unique index; replay its committed response.
    const pgCode = (err as { code?: string; cause?: { code?: string } }).code
      ?? (err as { cause?: { code?: string } }).cause?.code;
    if (pgCode === "23505") {
      const [existing] = await db.select().from(idempotencyKeysTable)
        .where(sql`${idempotencyKeysTable.scope} = ${opts.scope} AND ${idempotencyKeysTable.key} = ${key}`);
      if (existing?.responseBody && existing.requestHash === requestHash) {
        return { status: existing.responseStatus ?? 200, body: existing.responseBody as T, replayed: true };
      }
      throw conflict("A request with this Idempotency-Key is still in progress", "IDEMPOTENCY_IN_PROGRESS");
    }
    throw err;
  }
}
