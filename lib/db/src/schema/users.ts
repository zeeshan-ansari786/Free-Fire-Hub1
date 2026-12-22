import { pgTable, text, serial, timestamp, boolean, integer, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  freeFireUid: text("free_fire_uid").notNull(),
  inGameName: text("in_game_name").notNull(),
  whatsappNumber: text("whatsapp_number").notNull(),
  isAdmin: boolean("is_admin").notNull().default(false),
  isBanned: boolean("is_banned").notNull().default(false),
  isVerified: boolean("is_verified").notNull().default(false),
  walletBalance: integer("wallet_balance").notNull().default(0),
  totalEarnings: integer("total_earnings").notNull().default(0),
  globalRank: integer("global_rank").notNull().default(0),
  matchesPlayed: integer("matches_played").notNull().default(0),
  role: text("role").notNull().default("player"),
  banReason: text("ban_reason"),
  bannedUntil: timestamp("banned_until", { withTimezone: true }),
  sessionVersion: integer("session_version").notNull().default(0),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("users_email_lower_unique").on(sql`lower(${t.email})`),
  uniqueIndex("users_username_lower_unique").on(sql`lower(${t.username})`),
  uniqueIndex("users_ff_uid_live_unique").on(t.freeFireUid).where(sql`${t.deletedAt} IS NULL`),
  index("users_global_rank_idx").on(t.globalRank),
  index("users_created_at_idx").on(t.createdAt),
  check("users_wallet_nonneg", sql`${t.walletBalance} >= 0`),
  check("users_earnings_nonneg", sql`${t.totalEarnings} >= 0`),
  check("users_matches_nonneg", sql`${t.matchesPlayed} >= 0`),
  check("users_role_valid", sql`${t.role} IN ('player','organizer','admin','moderator','support','finance')`),
]);

export const emailOtpTable = pgTable("email_otp", {
  id: serial("id").primaryKey(),
  email: text("email").notNull(),
  otpHash: text("otp_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  resendCount: integer("resend_count").notNull().default(0),
  pendingData: text("pending_data"),
  purpose: text("purpose").notNull().default("register"),
  attempts: integer("attempts").notNull().default(0),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull().defaultNow(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("email_otp_email_purpose_unique").on(t.email, t.purpose),
  index("email_otp_expires_idx").on(t.expiresAt),
  check("email_otp_attempts_nonneg", sql`${t.attempts} >= 0`),
]);

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true, updatedAt: true, isAdmin: true, isBanned: true, walletBalance: true, totalEarnings: true, globalRank: true, matchesPlayed: true, sessionVersion: true, deletedAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
export type EmailOtp = typeof emailOtpTable.$inferSelect;
