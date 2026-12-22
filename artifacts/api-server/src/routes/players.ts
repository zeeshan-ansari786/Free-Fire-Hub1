import { Router, type IRouter } from "express";
import { db, usersTable, leaderboardTable, tournamentsTable } from "@workspace/db";
import { eq, sql, desc, and, isNull } from "drizzle-orm";
import { z, paginationSchema } from "@workspace/api-zod";
import { parseBody, parseId, notFound } from "../lib/errors";
import { publicUser } from "../lib/serialize";
import { organizerSummary } from "./tournaments";

const router: IRouter = Router();

/** Public player search (no PII): username / in-game name / UID prefix. */
router.get("/players", async (req, res) => {
  const q = parseBody(paginationSchema.extend({
    search: z.string().trim().min(1).max(100),
  }).strict(), req.query);
  const like = `%${q.search}%`;
  const where = and(
    isNull(usersTable.deletedAt), eq(usersTable.isVerified, true), eq(usersTable.isBanned, false),
    sql`(${usersTable.username} ILIKE ${like} OR ${usersTable.inGameName} ILIKE ${like}
      OR ${usersTable.freeFireUid} LIKE ${q.search + "%"})`,
  );
  const [players, [countRow]] = await Promise.all([
    db.select().from(usersTable).where(where)
      .orderBy(desc(usersTable.totalEarnings)).limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ count: sql<number>`count(*)::int` }).from(usersTable).where(where),
  ]);
  res.json({ players: players.map(publicUser), total: Number(countRow.count), page: q.page, limit: q.limit });
});

router.get("/players/:userId", async (req, res) => {
  const userId = parseId(req.params.userId, "user ID");
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  if (!user || user.deletedAt) throw notFound("Player not found");

  const [agg] = await db.select({
    totalKills: sql<number>`coalesce(sum(${leaderboardTable.kills}),0)::int`,
    totalPoints: sql<number>`coalesce(sum(${leaderboardTable.totalPoints}),0)::int`,
    wins: sql<number>`count(*) FILTER (WHERE ${leaderboardTable.placement} = 1)::int`,
    results: sql<number>`count(*)::int`,
  }).from(leaderboardTable).where(eq(leaderboardTable.userId, userId));

  const recent = await db.select({
    entry: leaderboardTable,
    tournamentTitle: tournamentsTable.title,
    tournamentStart: tournamentsTable.startDateTime,
  }).from(leaderboardTable)
    .innerJoin(tournamentsTable, eq(leaderboardTable.tournamentId, tournamentsTable.id))
    .where(eq(leaderboardTable.userId, userId))
    .orderBy(desc(leaderboardTable.createdAt))
    .limit(10);

  const matchesPlayed = user.matchesPlayed;
  const wins = Number(agg.wins);
  res.json({
    user: publicUser(user),
    matchesPlayed,
    totalKills: Number(agg.totalKills),
    totalPoints: Number(agg.totalPoints),
    totalEarnings: user.totalEarnings,
    globalRank: user.globalRank,
    wins,
    // Win rate over ALL recorded results, not just the recent page.
    winRate: matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 1000) / 10 : 0,
    recentTournaments: recent.map(({ entry, tournamentTitle, tournamentStart }) => ({
      ...entry,
      tournamentTitle,
      tournamentStart,
      pointsBreakdown: {
        placementPoints: entry.placementPoints,
        killPoints: entry.killPoints,
        totalPoints: entry.totalPoints,
      },
      user: publicUser(user),
    })),
    organizer: await organizerSummary(userId),
  });
});

export default router;
