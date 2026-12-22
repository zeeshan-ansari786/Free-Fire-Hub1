import { pgTable, text, serial, timestamp, integer, jsonb, varchar, json, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { tournamentsTable } from "./tournaments";

/** Immutable record of admin / money / account actions. Never updated/deleted by app code. */
export const auditLogsTable = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actor_user_id").references(() => usersTable.id),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  before: jsonb("before").$type<Record<string, unknown>>(),
  after: jsonb("after").$type<Record<string, unknown>>(),
  reason: text("reason"),
  ip: text("ip"),
  requestId: text("request_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("audit_logs_actor_created_idx").on(t.actorUserId, t.createdAt),
  index("audit_logs_entity_idx").on(t.entityType, t.entityId),
  index("audit_logs_action_created_idx").on(t.action, t.createdAt),
]);

/** Generic idempotency store for mutating endpoints (scope + client key). */
export const idempotencyKeysTable = pgTable("idempotency_keys", {
  id: serial("id").primaryKey(),
  scope: text("scope").notNull(),
  key: text("key").notNull(),
  userId: integer("user_id").references(() => usersTable.id),
  requestHash: text("request_hash").notNull(),
  responseStatus: integer("response_status"),
  responseBody: jsonb("response_body").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [
  uniqueIndex("idempotency_scope_key_unique").on(t.scope, t.key),
  index("idempotency_expires_idx").on(t.expiresAt),
]);

export const supportTicketsTable = pgTable("support_tickets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  subject: text("subject").notNull(),
  category: text("category").notNull().default("general"),
  // open | in_progress | waiting_user | resolved | closed
  status: text("status").notNull().default("open"),
  tournamentId: integer("tournament_id").references(() => tournamentsTable.id),
  assignedTo: integer("assigned_to").references(() => usersTable.id),
  slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
  evidencePath: text("evidence_path"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("support_tickets_user_idx").on(t.userId, t.createdAt),
  index("support_tickets_status_idx").on(t.status, t.createdAt),
  check("support_tickets_status_valid", sql`${t.status} IN ('open','in_progress','waiting_user','resolved','closed')`),
]);

export const supportMessagesTable = pgTable("support_messages", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull().references(() => supportTicketsTable.id),
  authorUserId: integer("author_user_id").notNull().references(() => usersTable.id),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("support_messages_ticket_idx").on(t.ticketId, t.createdAt),
]);

export const lookingForTeamTable = pgTable("looking_for_team", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  tournamentId: integer("tournament_id").references(() => tournamentsTable.id),
  mode: text("mode").notNull().default("squad"),
  role: text("role"),
  rank: text("rank"),
  availability: text("availability"),
  message: text("message").notNull().default(""),
  // open | closed
  status: text("status").notNull().default("open"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lft_status_expires_idx").on(t.status, t.expiresAt),
  index("lft_user_idx").on(t.userId),
  index("lft_tournament_idx").on(t.tournamentId),
  check("lft_mode_valid", sql`${t.mode} IN ('solo','duo','squad')`),
  check("lft_status_valid", sql`${t.status} IN ('open','closed')`),
]);

/** express-session store table (connect-pg-simple shape), migration-managed. */
export const sessionTable = pgTable("session", {
  sid: varchar("sid").primaryKey(),
  sess: json("sess").notNull(),
  expire: timestamp("expire").notNull(),
}, (t) => [
  index("IDX_session_expire").on(t.expire),
]);

export type AuditLog = typeof auditLogsTable.$inferSelect;
export type SupportTicket = typeof supportTicketsTable.$inferSelect;
export type LookingForTeamPost = typeof lookingForTeamTable.$inferSelect;

export const teamsTable = pgTable("teams", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  tag: text("tag"),
  captainUserId: integer("captain_user_id").notNull().references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [index("teams_captain_idx").on(t.captainUserId)]);

export const teamMembersTable = pgTable("team_members", {
  id: serial("id").primaryKey(),
  teamId: integer("team_id").notNull().references(() => teamsTable.id),
  userId: integer("user_id").references(() => usersTable.id),
  freeFireUid: text("free_fire_uid").notNull(),
  inGameName: text("in_game_name").notNull(),
  role: text("role").notNull().default("member"),
  status: text("status").notNull().default("active"),
  inviteTokenHash: text("invite_token_hash"),
  inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("team_members_team_uid_unique").on(t.teamId, t.freeFireUid),
  index("team_members_user_idx").on(t.userId, t.status),
]);
export type Team = typeof teamsTable.$inferSelect;
export type TeamMember = typeof teamMembersTable.$inferSelect;
