import { pgTable, text, serial, timestamp, integer, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";

export const leaderboardTable = pgTable("leaderboard", {
  id: serial("id").primaryKey(),
  tournamentId: integer("tournament_id").notNull().references(() => tournamentsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  rank: integer("rank").notNull().default(0),
  kills: integer("kills").notNull().default(0),
  placement: integer("placement").notNull().default(0),
  placementPoints: integer("placement_points").notNull().default(0),
  killPoints: integer("kill_points").notNull().default(0),
  totalPoints: integer("total_points").notNull().default(0),
  prize: integer("prize").notNull().default(0),
  // unverified | verified | disputed — transparent result verification state
  verificationStatus: text("verification_status").notNull().default("unverified"),
  evidenceUrl: text("evidence_url"),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("leaderboard_tournament_user_unique").on(t.tournamentId, t.userId),
  index("leaderboard_tournament_rank_idx").on(t.tournamentId, t.rank),
  index("leaderboard_user_idx").on(t.userId, t.createdAt),
  check("leaderboard_values_nonneg", sql`${t.rank} >= 0 AND ${t.kills} >= 0 AND ${t.kills} <= 100 AND ${t.placement} >= 0 AND ${t.totalPoints} >= 0 AND ${t.prize} >= 0`),
  check("leaderboard_verification_valid", sql`${t.verificationStatus} IN ('unverified','verified','disputed')`),
]);

export const insertLeaderboardSchema = createInsertSchema(leaderboardTable).omit({ id: true, createdAt: true, updatedAt: true, rank: true, totalPoints: true });
export type InsertLeaderboard = z.infer<typeof insertLeaderboardSchema>;
export type Leaderboard = typeof leaderboardTable.$inferSelect;
