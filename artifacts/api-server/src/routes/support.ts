import { Router, type IRouter } from "express";
import { db, supportTicketsTable, supportMessagesTable, usersTable } from "@workspace/db";
import { eq, desc, asc, and, sql } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { requireAdmin, requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, conflict, notFound, idempotencyKey } from "../lib/errors";
import { withIdempotency } from "../lib/ledger";
import { logAudit, notifyUser } from "../lib/audit";
import { adminUser, publicUser } from "../lib/serialize";

const router: IRouter = Router();

router.post("/support/tickets", requireAuth, async (req, res) => {
  const body = parseBody(z.object({
    subject: z.string().trim().min(3).max(160),
    category: z.enum(["general", "payment", "tournament", "account", "report", "dispute"]).default("general"),
    message: z.string().trim().min(5).max(4000),
    tournamentId: z.coerce.number().int().positive().nullish(),
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `support:${req.user!.id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const [ticket] = await tx.insert(supportTicketsTable).values({
        userId: req.user!.id, subject: body.subject, category: body.category,
        tournamentId: body.tournamentId ?? null,
      }).returning();
      await tx.insert(supportMessagesTable).values({
        ticketId: ticket.id, authorUserId: req.user!.id, body: body.message,
      });
      return {
        status: 201,
        body: { ticket, ticketId: ticket.id, message: "Support ticket created" } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

router.get("/support/tickets", requireAuth, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    status: z.enum(["open", "in_progress", "waiting_user", "resolved", "closed"]).optional(),
  }).strict(), req.query);
  const conditions = [eq(supportTicketsTable.userId, req.user!.id)];
  if (q.status) conditions.push(eq(supportTicketsTable.status, q.status));
  const tickets = await db.select().from(supportTicketsTable)
    .where(and(...conditions))
    .orderBy(desc(supportTicketsTable.updatedAt))
    .limit(q.limit).offset((q.page - 1) * q.limit);
  res.json({ tickets, page: q.page, limit: q.limit });
});

async function loadTicket(req: { user?: { id: number; isAdmin: boolean } }, id: number) {
  const [ticket] = await db.select().from(supportTicketsTable)
    .where(eq(supportTicketsTable.id, id));
  if (!ticket || (ticket.userId !== req.user!.id && !req.user!.isAdmin)) {
    throw notFound("Ticket not found");
  }
  return ticket;
}

router.get("/support/tickets/:id", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "ticket ID");
  const ticket = await loadTicket(req, id);
  const messages = await db.select().from(supportMessagesTable)
    .where(eq(supportMessagesTable.ticketId, id))
    .orderBy(asc(supportMessagesTable.createdAt));
  const withAuthors = await Promise.all(messages.map(async (m) => {
    const [author] = await db.select().from(usersTable).where(eq(usersTable.id, m.authorUserId));
    return { ...m, author: author ? publicUser(author) : null, fromAdmin: author?.isAdmin ?? false };
  }));
  res.json({ ticket, messages: withAuthors });
});

router.post("/support/tickets/:id/messages", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "ticket ID");
  const body = parseBody(z.object({
    message: z.string().trim().min(1).max(4000),
  }).strict(), req.body);
  const ticket = await loadTicket(req, id);
  if (ticket.status === "closed") throw conflict("This ticket is closed", "INVALID_STATE");
  const [message] = await db.transaction(async (tx) => {
    const [row] = await tx.insert(supportMessagesTable).values({
      ticketId: id, authorUserId: req.user!.id, body: body.message,
    }).returning();
    await tx.update(supportTicketsTable).set({
      status: req.user!.isAdmin ? "waiting_user" : "in_progress",
      updatedAt: new Date(),
    }).where(eq(supportTicketsTable.id, id));
    if (req.user!.isAdmin && ticket.userId !== req.user!.id) {
      await notifyUser(tx, {
        userId: ticket.userId, type: "support",
        title: "Support reply",
        message: `Support replied to "${ticket.subject}".`,
        actionUrl: "/support",
        dedupeKey: `support-reply:${row.id}`,
      });
    }
    return [row];
  });
  res.status(201).json({ message });
});

// ── Admin queue ─────────────────────────────────────────────────────────────
router.get("/admin/support/tickets", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    status: z.enum(["open", "in_progress", "waiting_user", "resolved", "closed"]).optional(),
    category: z.string().trim().max(40).optional(),
  }).strict(), req.query);
  const conditions = [];
  if (q.status) conditions.push(eq(supportTicketsTable.status, q.status));
  if (q.category) conditions.push(eq(supportTicketsTable.category, q.category));
  const where = conditions.length ? and(...conditions) : undefined;
  const [tickets, [countRow]] = await Promise.all([
    db.select().from(supportTicketsTable).where(where)
      .orderBy(desc(supportTicketsTable.updatedAt))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(supportTicketsTable).where(where),
  ]);
  const withUsers = await Promise.all(tickets.map(async (t) => {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, t.userId));
    return { ...t, user: user ? adminUser(user) : null };
  }));
  res.json({ tickets: withUsers, total: Number(countRow.count), page: q.page, limit: q.limit });
});

router.patch("/admin/support/tickets/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "ticket ID");
  const body = parseBody(z.object({
    status: z.enum(["open", "in_progress", "waiting_user", "resolved", "closed"]).optional(),
    assignedTo: z.coerce.number().int().positive().nullish(),
  }).strict(), req.body);
  const updated = await db.transaction(async (tx) => {
    const [ticket] = await tx.select().from(supportTicketsTable)
      .where(eq(supportTicketsTable.id, id)).for("update");
    if (!ticket) throw notFound("Ticket not found");
    const [row] = await tx.update(supportTicketsTable).set({
      ...(body.status ? { status: body.status } : {}),
      ...(body.assignedTo !== undefined ? { assignedTo: body.assignedTo } : {}),
      updatedAt: new Date(),
    }).where(eq(supportTicketsTable.id, id)).returning();
    await logAudit(tx, req, {
      action: "support.ticket_update", entityType: "support_ticket", entityId: id,
      before: { status: ticket.status }, after: { status: row.status },
    });
    return row;
  });
  res.json({ ticket: updated });
});

export default router;
