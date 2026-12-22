import { pgTable, text, serial, timestamp, integer, jsonb, index, uniqueIndex, check, type AnyPgColumn } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";
import { registrationsTable } from "./registrations";

/**
 * Append-only wallet ledger. Rows are never deleted; corrections are new
 * reversal rows linked via reversal_of_id. amount is whole rupees (>= 0);
 * direction is implied by type:
 *   credit: deposit, prize, refund, admin_credit
 *   debit:  withdrawal, entry_fee, admin_debit
 */
export const transactionsTable = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  type: text("type").notNull(),
  amount: integer("amount").notNull(),
  status: text("status").notNull().default("completed"),
  description: text("description").notNull().default(""),
  currency: text("currency").notNull().default("INR"),
  reference: text("reference"),
  idempotencyKey: text("idempotency_key"),
  balanceAfter: integer("balance_after"),
  relatedTournamentId: integer("related_tournament_id").references(() => tournamentsTable.id),
  relatedRegistrationId: integer("related_registration_id").references(() => registrationsTable.id),
  actorUserId: integer("actor_user_id").references(() => usersTable.id),
  reversalOfId: integer("reversal_of_id").references((): AnyPgColumn => transactionsTable.id),
  proofPath: text("proof_path"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  processedBy: integer("processed_by").references(() => usersTable.id),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("transactions_reference_unique").on(t.reference).where(sql`${t.reference} IS NOT NULL`),
  uniqueIndex("transactions_idempotency_unique").on(t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  index("transactions_user_created_idx").on(t.userId, t.createdAt),
  index("transactions_type_status_idx").on(t.type, t.status),
  index("transactions_tournament_idx").on(t.relatedTournamentId),
  check("transactions_amount_nonneg", sql`${t.amount} >= 0`),
  check("transactions_status_valid", sql`${t.status} IN ('pending','completed','rejected','reversed')`),
  check("transactions_type_valid", sql`${t.type} IN ('deposit','withdrawal','entry_fee','refund','prize','admin_credit','admin_debit')`),
]);

export type Transaction = typeof transactionsTable.$inferSelect;
