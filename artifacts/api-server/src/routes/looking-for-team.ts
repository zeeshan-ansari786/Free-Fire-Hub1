import { Router, type IRouter } from "express";
import { db, lookingForTeamTable, usersTable } from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, conflict, notFound, idempotencyKey } from "../lib/errors";
import { withIdempotency } from "../lib/ledger";
import { publicUser } from "../lib/serialize";

const router: IRouter = Router();

function postView(post: typeof lookingForTeamTable.$inferSelect, user: typeof usersTable.$inferSelect | null) {
  const pub = user ? publicUser(user) : null;
  return {
    ...post,
    user: pub,
    username: pub?.username ?? null,
    inGameName: pub?.inGameName ?? null,
    freeFireUid: pub?.freeFireUid ?? null,
    // Contact details (WhatsApp) are never exposed publicly.
    contact: null,
  };
}

router.get("/looking-for-team", async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    mode: z.enum(["solo", "duo", "squad"]).optional(),
    tournamentId: z.coerce.number().int().positive().optional(),
    search: z.string().trim().max(100).optional(),
  }).strict(), req.query);
  const conditions = [
    eq(lookingForTeamTable.status, "open"),
    sql`${lookingForTeamTable.expiresAt} > now()`,
  ];
  if (q.mode) conditions.push(eq(lookingForTeamTable.mode, q.mode));
  if (q.tournamentId) conditions.push(eq(lookingForTeamTable.tournamentId, q.tournamentId));
  if (q.search) conditions.push(sql`${lookingForTeamTable.message} ILIKE ${"%" + q.search + "%"}`);
  const where = and(...conditions);
  const [posts, [countRow]] = await Promise.all([
    db.select().from(lookingForTeamTable).where(where)
      .orderBy(desc(lookingForTeamTable.createdAt))
      .limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(lookingForTeamTable).where(where),
  ]);
  const items = await Promise.all(posts.map(async (post) => {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, post.userId));
    return postView(post, user ?? null);
  }));
  res.json({ posts: items, items, total: Number(countRow.count), page: q.page, limit: q.limit });
});

router.post("/looking-for-team", requireAuth, async (req, res) => {
  const body = parseBody(z.object({
    mode: z.enum(["duo", "squad"]).default("squad"),
    role: z.string().trim().max(60).optional(),
    rank: z.string().trim().max(60).optional(),
    availability: z.string().trim().max(120).optional(),
    message: z.string().trim().max(500).default(""),
    tournamentId: z.coerce.number().int().positive().nullish(),
    expiresInHours: z.coerce.number().int().min(1).max(24 * 14).default(72),
  }).strict(), req.body);
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `lft:${req.user!.id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const [openCount] = await tx.select({ count: sql<number>`count(*)::int` })
        .from(lookingForTeamTable)
        .where(and(
          eq(lookingForTeamTable.userId, req.user!.id),
          eq(lookingForTeamTable.status, "open"),
          sql`${lookingForTeamTable.expiresAt} > now()`,
        ));
      if (Number(openCount.count) >= 3) {
        throw conflict("You already have 3 open looking-for-team posts", "POST_LIMIT");
      }
      const [post] = await tx.insert(lookingForTeamTable).values({
        userId: req.user!.id,
        tournamentId: body.tournamentId ?? null,
        mode: body.mode, role: body.role ?? null, rank: body.rank ?? null,
        availability: body.availability ?? null, message: body.message,
        expiresAt: new Date(Date.now() + body.expiresInHours * 60 * 60_000),
      }).returning();
      return {
        status: 201,
        body: postView(post, req.user!) as unknown as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

router.delete("/looking-for-team/:id", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "post ID");
  const [post] = await db.select().from(lookingForTeamTable)
    .where(eq(lookingForTeamTable.id, id));
  if (!post || (post.userId !== req.user!.id && !req.user!.isAdmin)) {
    throw notFound("Post not found");
  }
  await db.update(lookingForTeamTable)
    .set({ status: "closed", updatedAt: new Date() })
    .where(eq(lookingForTeamTable.id, id));
  res.json({ message: "Post closed" });
});

export default router;
