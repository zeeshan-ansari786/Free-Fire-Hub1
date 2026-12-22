import { Router, type IRouter } from "express";
import { db, reportsTable, usersTable, tournamentsTable } from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { requireAdmin, requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, ApiError, conflict, notFound, idempotencyKey } from "../lib/errors";
import { publicUser, adminUser } from "../lib/serialize";
import { logAudit } from "../lib/audit";
import { notifyUser } from "../lib/audit";

const router: IRouter = Router();

async function buildReport(report: typeof reportsTable.$inferSelect, admin: boolean) {
  const [reporter] = await db.select().from(usersTable).where(eq(usersTable.id, report.reporterUserId));
  const [reported] = await db.select().from(usersTable).where(eq(usersTable.id, report.reportedUserId));
  const shape = admin ? adminUser : publicUser;
  return {
    ...report,
    reporter: reporter ? shape(reporter) : null,
    reported: reported ? shape(reported) : null,
  };
}

router.post("/reports", requireAuth, async (req, res) => {
  const body = parseBody(z.object({
    reportedUserId: z.coerce.number().int().positive(),
    tournamentId: z.coerce.number().int().positive().nullish(),
    reason: z.string().trim().min(3).max(80),
    description: z.string().trim().min(5).max(2000),
    evidenceUrl: z.string().trim().max(2048).nullish()
      .refine((v) => !v || /^https:\/\//.test(v), "evidenceUrl must be https"),
  }).strict(), req.body);
  void idempotencyKey(req);
  if (body.reportedUserId === req.user!.id) {
    throw new ApiError(400, "You cannot report yourself", "VALIDATION_ERROR");
  }
  const [reported] = await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.id, body.reportedUserId));
  if (!reported) throw notFound("Reported player not found");
  if (body.tournamentId) {
    const [t] = await db.select({ id: tournamentsTable.id }).from(tournamentsTable)
      .where(eq(tournamentsTable.id, body.tournamentId));
    if (!t) throw notFound("Tournament not found");
  }
  // One open report per reporter+reported+tournament to stop spam piles.
  const [open] = await db.select({ id: reportsTable.id }).from(reportsTable).where(and(
    eq(reportsTable.reporterUserId, req.user!.id),
    eq(reportsTable.reportedUserId, body.reportedUserId),
    sql`${reportsTable.status} IN ('pending','under_review')`,
    body.tournamentId
      ? eq(reportsTable.tournamentId, body.tournamentId)
      : sql`${reportsTable.tournamentId} IS NULL`,
  ));
  if (open) throw conflict("You already have an open report for this player", "DUPLICATE_REPORT", { reportId: open.id });

  const [report] = await db.insert(reportsTable).values({
    reporterUserId: req.user!.id,
    reportedUserId: body.reportedUserId,
    tournamentId: body.tournamentId ?? null,
    reason: body.reason,
    description: body.description,
    evidenceUrl: body.evidenceUrl ?? null,
  }).returning();
  res.status(201).json({ ...(await buildReport(report, false)), message: "Report submitted" });
});

/** Own reports with status tracking. */
router.get("/reports/mine", requireAuth, async (req, res) => {
  const q = parseBody(paginationSchema.extend({}).strict(), req.query);
  const reports = await db.select().from(reportsTable)
    .where(eq(reportsTable.reporterUserId, req.user!.id))
    .orderBy(desc(reportsTable.createdAt))
    .limit(q.limit).offset((q.page - 1) * q.limit);
  res.json({
    reports: await Promise.all(reports.map((r) => buildReport(r, false))),
    page: q.page, limit: q.limit,
  });
});

router.get("/reports", requireAdmin, async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    status: z.enum(["pending", "under_review", "resolved", "dismissed"]).optional(),
  }).strict(), req.query);
  const where = q.status ? eq(reportsTable.status, q.status) : undefined;
  const [reports, [countRow]] = await Promise.all([
    db.select().from(reportsTable).where(where)
      .orderBy(desc(reportsTable.createdAt))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(reportsTable).where(where),
  ]);
  res.json({
    reports: await Promise.all(reports.map((r) => buildReport(r, true))),
    total: Number(countRow.count), page: q.page, limit: q.limit,
  });
});

/** Admin review: under_review / resolved / dismissed with a resolution note. */
router.patch("/reports/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "report ID");
  const body = parseBody(z.object({
    status: z.enum(["under_review", "resolved", "dismissed"]),
    resolution: z.string().trim().max(1000).optional(),
  }).strict(), req.body);
  const updated = await db.transaction(async (tx) => {
    const [report] = await tx.select().from(reportsTable)
      .where(eq(reportsTable.id, id)).for("update");
    if (!report) throw notFound("Report not found");
    const [row] = await tx.update(reportsTable).set({
      status: body.status,
      resolution: body.resolution ?? report.resolution,
      resolvedBy: body.status === "under_review" ? report.resolvedBy : req.user!.id,
      resolvedAt: body.status === "under_review" ? report.resolvedAt : new Date(),
      updatedAt: new Date(),
    }).where(eq(reportsTable.id, id)).returning();
    await logAudit(tx, req, {
      action: "report.review", entityType: "report", entityId: id,
      before: { status: report.status }, after: { status: body.status },
      reason: body.resolution ?? null,
    });
    if (body.status !== "under_review") {
      await notifyUser(tx, {
        userId: report.reporterUserId, type: "report",
        title: "Report update",
        message: `Your report was ${body.status}.${body.resolution ? ` ${body.resolution}` : ""}`,
        dedupeKey: `report-${body.status}:${id}`,
      });
    }
    return row;
  });
  res.json(await buildReport(updated, true));
});

export default router;
