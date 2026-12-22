import { Router, type IRouter } from "express";
import { db, notificationsTable, notificationReadsTable } from "@workspace/db";
import { eq, desc, and, or, isNull, sql } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { requireAdmin, requireAuth, optionalAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, notFound } from "../lib/errors";
import { logAuditSafe } from "../lib/audit";

const router: IRouter = Router();

/**
 * Notifications: guests see broadcasts; signed-in users also see targeted
 * notifications with per-user read state and an unread count.
 */
router.get("/notifications", optionalAuth, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    unreadOnly: z.coerce.boolean().optional(),
    type: z.string().trim().max(40).optional(),
  }).strict(), { page: req.query.page, limit: req.query.limit ?? 20, unreadOnly: req.query.unreadOnly, type: req.query.type });

  const visibility = req.user
    ? or(isNull(notificationsTable.userId), eq(notificationsTable.userId, req.user.id))
    : isNull(notificationsTable.userId);
  const conditions = [
    visibility!,
    or(isNull(notificationsTable.expiresAt), sql`${notificationsTable.expiresAt} > now()`)!,
  ];
  if (q.type) conditions.push(eq(notificationsTable.type, q.type));
  const where = and(...conditions);

  const rows = await db.select().from(notificationsTable).where(where)
    .orderBy(desc(notificationsTable.createdAt), desc(notificationsTable.id))
    .limit(q.limit).offset((q.page - 1) * q.limit);

  let readIds = new Set<number>();
  if (req.user && rows.length > 0) {
    const reads = await db.select({ notificationId: notificationReadsTable.notificationId })
      .from(notificationReadsTable)
      .where(eq(notificationReadsTable.userId, req.user.id));
    readIds = new Set(reads.map((r) => r.notificationId));
  }
  const isRead = (n: typeof rows[number]) =>
    Boolean(n.readAt) || readIds.has(n.id);
  const items = rows
    .map((n) => ({ ...n, isRead: req.user ? isRead(n) : false, readAt: n.readAt ?? (readIds.has(n.id) ? n.createdAt : null) }))
    .filter((n) => !q.unreadOnly || !n.isRead);

  let unreadCount = 0;
  if (req.user) {
    const [row] = await db.select({ count: sql<number>`count(*)::int` })
      .from(notificationsTable)
      .leftJoin(notificationReadsTable, and(
        eq(notificationReadsTable.notificationId, notificationsTable.id),
        eq(notificationReadsTable.userId, req.user.id),
      ))
      .where(and(
        or(isNull(notificationsTable.userId), eq(notificationsTable.userId, req.user.id)),
        or(isNull(notificationsTable.expiresAt), sql`${notificationsTable.expiresAt} > now()`),
        isNull(notificationReadsTable.id),
        sql`(${notificationsTable.userId} IS NULL OR ${notificationsTable.readAt} IS NULL)`,
      ));
    unreadCount = Number(row.count);
  }
  res.json({ notifications: items, unreadCount, page: q.page, limit: q.limit });
});

router.post("/notifications/:id/read", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "notification ID");
  const [notification] = await db.select().from(notificationsTable)
    .where(eq(notificationsTable.id, id));
  if (!notification || (notification.userId !== null && notification.userId !== req.user!.id)) {
    throw notFound("Notification not found");
  }
  await db.insert(notificationReadsTable)
    .values({ notificationId: id, userId: req.user!.id })
    .onConflictDoNothing();
  if (notification.userId === req.user!.id && !notification.readAt) {
    await db.update(notificationsTable).set({ readAt: new Date() })
      .where(eq(notificationsTable.id, id));
  }
  res.json({ message: "Marked as read" });
});

router.post("/notifications/read-all", requireAuth, async (req, res) => {
  const visible = await db.select({ id: notificationsTable.id }).from(notificationsTable)
    .where(or(isNull(notificationsTable.userId), eq(notificationsTable.userId, req.user!.id)));
  if (visible.length > 0) {
    await db.insert(notificationReadsTable)
      .values(visible.map((n) => ({ notificationId: n.id, userId: req.user!.id })))
      .onConflictDoNothing();
    await db.update(notificationsTable).set({ readAt: new Date() })
      .where(and(eq(notificationsTable.userId, req.user!.id), isNull(notificationsTable.readAt)));
  }
  res.json({ message: "All notifications marked as read", count: visible.length });
});

/** Admin broadcast (or targeted when userId is given). */
router.post("/notifications", requireAdmin, async (req, res) => {
  const body = parseBody(z.object({
    type: z.string().trim().min(1).max(40).default("system"),
    title: z.string().trim().min(1).max(160),
    message: z.string().trim().min(1).max(2000),
    tournamentId: z.coerce.number().int().positive().nullish(),
    userId: z.coerce.number().int().positive().nullish(),
    actionUrl: z.string().trim().max(500).regex(/^\//, "actionUrl must be an in-app path").nullish(),
  }).strict(), req.body);
  const [notification] = await db.insert(notificationsTable).values({
    type: body.type, title: body.title, message: body.message,
    tournamentId: body.tournamentId ?? null,
    userId: body.userId ?? null,
    actionUrl: body.actionUrl ?? null,
  }).returning();
  await logAuditSafe(req, {
    action: "notification.create", entityType: "notification", entityId: notification.id,
    after: { type: body.type, targeted: Boolean(body.userId) },
  });
  res.status(201).json(notification);
});

export default router;
