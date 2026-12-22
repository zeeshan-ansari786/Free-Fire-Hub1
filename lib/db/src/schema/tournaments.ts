import { pgTable, text, serial, timestamp, integer, boolean, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const tournamentsTable = pgTable("tournaments", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  rules: text("rules"),
  prizePool: integer("prize_pool").notNull().default(0),
  entryFee: integer("entry_fee").notNull().default(0),
  startDateTime: timestamp("start_date_time", { withTimezone: true }).notNull(),
  registrationDeadline: timestamp("registration_deadline", { withTimezone: true }),
  maxSlots: integer("max_slots").notNull(),
  filledSlots: integer("filled_slots").notNull().default(0),
  status: text("status").notNull().default("upcoming"),
  roomId: text("room_id"),
  roomPassword: text("room_password"),
  mapName: text("map_name").notNull().default("Bermuda"),
  gameMode: text("game_mode").notNull().default("squad"),
  bannerUrl: text("banner_url"),
  perKillPrize: integer("per_kill_prize").notNull().default(0),
  organizerId: integer("organizer_id").references(() => usersTable.id),
  requiresCheckIn: boolean("requires_check_in").notNull().default(false),
  resultsVerifiedAt: timestamp("results_verified_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("tournaments_status_start_idx").on(t.status, t.startDateTime),
  index("tournaments_organizer_idx").on(t.organizerId),
  index("tournaments_mode_map_idx").on(t.gameMode, t.mapName),
  check("tournaments_money_nonneg", sql`${t.prizePool} >= 0 AND ${t.entryFee} >= 0 AND ${t.perKillPrize} >= 0`),
  check("tournaments_slots_valid", sql`${t.maxSlots} > 0 AND ${t.filledSlots} >= 0 AND ${t.filledSlots} <= ${t.maxSlots}`),
  check("tournaments_status_valid", sql`${t.status} IN ('draft','upcoming','ongoing','completed','cancelled')`),
  check("tournaments_mode_valid", sql`${t.gameMode} IN ('solo','duo','squad')`),
]);

export const insertTournamentSchema = createInsertSchema(tournamentsTable).omit({ id: true, filledSlots: true, createdAt: true, updatedAt: true, status: true, roomId: true, roomPassword: true, cancelledAt: true, deletedAt: true });
export type InsertTournament = z.infer<typeof insertTournamentSchema>;
export type Tournament = typeof tournamentsTable.$inferSelect;
