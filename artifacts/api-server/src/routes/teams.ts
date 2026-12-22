import { Router, type IRouter } from "express";
import crypto from "crypto";
import { db, teamsTable, teamMembersTable } from "@workspace/db";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, conflict, forbidden, notFound } from "../lib/errors";
import { logAuditSafe } from "../lib/audit";

const router: IRouter = Router();
const memberSchema = z.object({
  freeFireUid: z.string().trim().regex(/^\d{5,20}$/),
  inGameName: z.string().trim().min(2).max(60),
  role: z.enum(["captain", "member", "substitute"]).default("member"),
}).strict();

async function teamView(team: typeof teamsTable.$inferSelect) {
  const members = await db.select().from(teamMembersTable)
    .where(and(eq(teamMembersTable.teamId, team.id), eq(teamMembersTable.status, "active")));
  return { ...team, members: members.map(({ inviteTokenHash: _hash, ...m }) => m) };
}

router.get("/teams/mine", requireAuth, async (req, res) => {
  const memberships = await db.select().from(teamMembersTable)
    .where(and(eq(teamMembersTable.userId, req.user!.id), eq(teamMembersTable.status, "active")));
  const ids = [...new Set([req.user!.id, ...memberships.map(m => m.teamId)])];
  const teams = await db.select().from(teamsTable)
    .where(and(isNull(teamsTable.deletedAt), inArray(teamsTable.id, ids.length ? ids : [0])))
    .orderBy(desc(teamsTable.updatedAt));
  const owned = await db.select().from(teamsTable)
    .where(and(eq(teamsTable.captainUserId, req.user!.id), isNull(teamsTable.deletedAt)));
  const byId = new Map([...teams, ...owned].map(t => [t.id, t]));
  res.json({ teams: await Promise.all([...byId.values()].map(teamView)) });
});

router.post("/teams", requireAuth, async (req, res) => {
  const body = parseBody(z.object({
    name: z.string().trim().min(2).max(60),
    tag: z.string().trim().max(8).optional(),
    members: z.array(memberSchema).max(5).default([]),
  }).strict(), req.body);
  const uids = [req.user!.freeFireUid, ...body.members.map(m => m.freeFireUid)];
  if (new Set(uids).size !== uids.length) throw conflict("Every team member must use a different Free Fire UID", "DUPLICATE_UID");
  const team = await db.transaction(async (tx) => {
    const [created] = await tx.insert(teamsTable).values({
      name: body.name, tag: body.tag ?? null, captainUserId: req.user!.id,
    }).returning();
    await tx.insert(teamMembersTable).values([
      { teamId: created.id, userId: req.user!.id, freeFireUid: req.user!.freeFireUid, inGameName: req.user!.inGameName, role: "captain", status: "active" },
      ...body.members.map(m => ({ teamId: created.id, freeFireUid: m.freeFireUid, inGameName: m.inGameName, role: m.role, status: "invited" })),
    ]);
    return created;
  });
  await logAuditSafe(req, { action: "team.create", entityType: "team", entityId: team.id });
  res.status(201).json(await teamView(team));
});

router.post("/teams/:id/invites", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "team ID");
  const body = parseBody(memberSchema, req.body);
  const [team] = await db.select().from(teamsTable).where(and(eq(teamsTable.id, id), isNull(teamsTable.deletedAt)));
  if (!team) throw notFound("Team not found");
  if (team.captainUserId !== req.user!.id) throw forbidden("Only the captain can invite players");
  const token = crypto.randomBytes(24).toString("base64url");
  const [member] = await db.insert(teamMembersTable).values({
    teamId: id, freeFireUid: body.freeFireUid, inGameName: body.inGameName, role: body.role,
    status: "invited", inviteTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    inviteExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000),
  }).returning();
  await logAuditSafe(req, { action: "team.invite", entityType: "team", entityId: id });
  res.status(201).json({ memberId: member.id, inviteToken: token, expiresAt: member.inviteExpiresAt });
});

router.post("/teams/invites/accept", requireAuth, async (req, res) => {
  const body = parseBody(z.object({ token: z.string().trim().min(10).max(200) }).strict(), req.body);
  const hash = crypto.createHash("sha256").update(body.token).digest("hex");
  const [member] = await db.select().from(teamMembersTable).where(eq(teamMembersTable.inviteTokenHash, hash));
  if (!member || member.status !== "invited" || !member.inviteExpiresAt || member.inviteExpiresAt < new Date()) {
    throw notFound("Invite is invalid or expired");
  }
  if (member.freeFireUid !== req.user!.freeFireUid) throw forbidden("This invite belongs to a different Free Fire UID");
  const [updated] = await db.update(teamMembersTable).set({
    userId: req.user!.id, status: "active", inviteTokenHash: null, inviteExpiresAt: null, updatedAt: new Date(),
  }).where(eq(teamMembersTable.id, member.id)).returning();
  res.json({ message: "Team invite accepted", member: updated });
});

router.delete("/teams/:id/members/:memberId", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "team ID");
  const memberId = parseId(req.params.memberId, "member ID");
  const [team] = await db.select().from(teamsTable).where(eq(teamsTable.id, id));
  if (!team) throw notFound("Team not found");
  if (team.captainUserId !== req.user!.id) throw forbidden("Only the captain can remove players");
  await db.update(teamMembersTable).set({ status: "removed", updatedAt: new Date() })
    .where(and(eq(teamMembersTable.id, memberId), eq(teamMembersTable.teamId, id)));
  await logAuditSafe(req, { action: "team.member_remove", entityType: "team", entityId: id });
  res.json({ message: "Player removed" });
});

export default router;
