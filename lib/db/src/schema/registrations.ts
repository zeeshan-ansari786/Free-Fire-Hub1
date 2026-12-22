import { pgTable, text, serial, timestamp, integer, json, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";

export const registrationsTable = pgTable("registrations", {
  id: serial("id").primaryKey(),
  tournamentId: integer("tournament_id").notNull().references(() => tournamentsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  paymentStatus: text("payment_status").notNull().default("pending"),
  registrationStatus: text("registration_status").notNull().default("confirmed"),
  paymentScreenshotUrl: text("payment_screenshot_url"),
  paymentProofPath: text("payment_proof_path"),
  transactionId: text("transaction_id"),
  adminNote: text("admin_note"),
  teamName: text("team_name"),
  teamMembers: json("team_members").$type<Array<{ uid: string; name: string; self?: boolean }>>(),
  amountPaid: integer("amount_paid").notNull().default(0),
  refundedAmount: integer("refunded_amount").notNull().default(0),
  idempotencyKey: text("idempotency_key"),
  waitlistPosition: integer("waitlist_position"),
  checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("registrations_active_unique").on(t.tournamentId, t.userId)
    .where(sql`${t.registrationStatus} IN ('confirmed','waitlisted')`),
  uniqueIndex("registrations_idempotency_unique").on(t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  index("registrations_tournament_status_idx").on(t.tournamentId, t.registrationStatus),
  index("registrations_user_idx").on(t.userId, t.registeredAt),
  index("registrations_payment_status_idx").on(t.paymentStatus),
  check("registrations_amounts_nonneg", sql`${t.amountPaid} >= 0 AND ${t.refundedAmount} >= 0 AND ${t.refundedAmount} <= ${t.amountPaid}`),
  check("registrations_status_valid", sql`${t.registrationStatus} IN ('confirmed','waitlisted','cancelled','rejected','kicked')`),
  check("registrations_payment_valid", sql`${t.paymentStatus} IN ('pending','verified','free','rejected','refunded')`),
]);

export const insertRegistrationSchema = createInsertSchema(registrationsTable).omit({ id: true, registeredAt: true, updatedAt: true, paymentStatus: true, adminNote: true });
export type InsertRegistration = z.infer<typeof insertRegistrationSchema>;
export type Registration = typeof registrationsTable.$inferSelect;
