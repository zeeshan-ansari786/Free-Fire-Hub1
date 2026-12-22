import { pgTable, text, serial, timestamp, integer, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";

export const reportsTable = pgTable("reports", {
  id: serial("id").primaryKey(),
  reporterUserId: integer("reporter_user_id").notNull().references(() => usersTable.id),
  reportedUserId: integer("reported_user_id").notNull().references(() => usersTable.id),
  tournamentId: integer("tournament_id").references(() => tournamentsTable.id),
  reason: text("reason").notNull(),
  description: text("description").notNull(),
  // pending | under_review | resolved | dismissed
  status: text("status").notNull().default("pending"),
  evidenceUrl: text("evidence_url"),
  resolution: text("resolution"),
  resolvedBy: integer("resolved_by").references(() => usersTable.id),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("reports_status_created_idx").on(t.status, t.createdAt),
  index("reports_reported_idx").on(t.reportedUserId),
  index("reports_reporter_idx").on(t.reporterUserId),
  check("reports_not_self", sql`${t.reporterUserId} <> ${t.reportedUserId}`),
  check("reports_status_valid", sql`${t.status} IN ('pending','under_review','resolved','dismissed')`),
]);

export const insertReportSchema = createInsertSchema(reportsTable).omit({ id: true, createdAt: true, updatedAt: true, status: true, resolution: true, resolvedBy: true, resolvedAt: true });
export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reportsTable.$inferSelect;
