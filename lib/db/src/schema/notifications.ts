import { pgTable, text, serial, timestamp, integer, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";

export const notificationsTable = pgTable("notifications", {
  id: serial("id").primaryKey(),
  type: text("type").notNull().default("system"),
  title: text("title").notNull(),
  message: text("message").notNull(),
  tournamentId: integer("tournament_id").references(() => tournamentsTable.id),
  // null = broadcast to everyone; set = targeted to one user
  userId: integer("user_id").references(() => usersTable.id),
  actionUrl: text("action_url"),
  readAt: timestamp("read_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  dedupeKey: text("dedupe_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("notifications_dedupe_unique").on(t.dedupeKey).where(sql`${t.dedupeKey} IS NOT NULL`),
  index("notifications_user_created_idx").on(t.userId, t.createdAt),
  index("notifications_created_idx").on(t.createdAt),
  index("notifications_tournament_idx").on(t.tournamentId),
]);

/** Per-user read state for broadcast notifications (user_id null rows). */
export const notificationReadsTable = pgTable("notification_reads", {
  id: serial("id").primaryKey(),
  notificationId: integer("notification_id").notNull().references(() => notificationsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("notification_reads_unique").on(t.notificationId, t.userId),
  index("notification_reads_user_idx").on(t.userId),
]);

export const insertNotificationSchema = createInsertSchema(notificationsTable).omit({ id: true, createdAt: true, readAt: true });
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type Notification = typeof notificationsTable.$inferSelect;
