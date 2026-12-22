import type { Request } from "express";
import { db, auditLogsTable, notificationsTable, type Tx } from "@workspace/db";
import { logger } from "./logger";

type Executor = typeof db | Tx;

/** Strip secret/PII keys before anything is written to the audit log. */
function sanitize(value: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  const blocked = /password|otp|secret|token|whatsapp|email|upi|room_?password|api_?key/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!blocked.test(k)) out[k] = v;
  }
  return out;
}

/**
 * Record an admin/money/account action. Pass the transaction handle when the
 * action itself is transactional so the audit row commits or rolls back with
 * it. Audit failures inside a transaction abort it (fail closed for money);
 * standalone audit failures are logged, not silently swallowed.
 */
export async function logAudit(
  executor: Executor,
  req: Request | null,
  entry: {
    action: string;
    entityType: string;
    entityId?: string | number | null;
    actorUserId?: number | null;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    reason?: string | null;
  },
): Promise<void> {
  await executor.insert(auditLogsTable).values({
    actorUserId: entry.actorUserId ?? req?.user?.id ?? req?.session?.userId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId != null ? String(entry.entityId) : null,
    before: sanitize(entry.before),
    after: sanitize(entry.after),
    reason: entry.reason ?? null,
    ip: req?.ip ?? null,
    requestId: req?.requestId ?? null,
  });
}

export async function logAuditSafe(req: Request | null, entry: Parameters<typeof logAudit>[2]): Promise<void> {
  try {
    await logAudit(db, req, entry);
  } catch (err) {
    logger.error({ action: entry.action, errCode: (err as { code?: string }).code }, "Audit log write failed");
  }
}

/** Targeted in-app notification (dedupeKey makes retries safe). */
export async function notifyUser(
  executor: Executor,
  opts: { userId: number; type: string; title: string; message: string; tournamentId?: number | null; actionUrl?: string | null; dedupeKey?: string },
): Promise<void> {
  await executor.insert(notificationsTable).values({
    userId: opts.userId,
    type: opts.type,
    title: opts.title,
    message: opts.message,
    tournamentId: opts.tournamentId ?? null,
    actionUrl: opts.actionUrl ?? null,
    dedupeKey: opts.dedupeKey ?? null,
  }).onConflictDoNothing();
}
