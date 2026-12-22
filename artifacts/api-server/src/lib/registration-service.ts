import { and, asc, eq, sql } from "drizzle-orm";
import {
  tournamentsTable, registrationsTable, usersTable,
  type Tx, type Tournament, type Registration, type User,
} from "@workspace/db";
import { ApiError, conflict, notFound } from "./errors";
import { config, realMoneyDisabledError } from "./config";
import { teamSizeForMode, cancellationRefund } from "./domain";
import { applyLedger, lockUser } from "./ledger";
import { logAudit, notifyUser } from "./audit";
import type { Request } from "express";

/**
 * Registration state machine. All transitions run inside a transaction with
 * the tournament row locked first, then user rows — a consistent lock order
 * prevents deadlocks and makes slot + wallet updates atomic.
 *
 * paymentStatus:      pending | verified | free | rejected | refunded
 * registrationStatus: confirmed | waitlisted | cancelled | rejected | kicked
 * filledSlots counts confirmed registrations only.
 */

export async function lockTournament(tx: Tx, tournamentId: number): Promise<Tournament> {
  const [t] = await tx.select().from(tournamentsTable)
    .where(eq(tournamentsTable.id, tournamentId)).for("update");
  if (!t || t.deletedAt) throw notFound("Tournament not found");
  return t;
}

async function recountFilledSlots(tx: Tx, tournamentId: number): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` })
    .from(registrationsTable)
    .where(and(
      eq(registrationsTable.tournamentId, tournamentId),
      eq(registrationsTable.registrationStatus, "confirmed"),
    ));
  const filled = Number(row.count);
  await tx.update(tournamentsTable)
    .set({ filledSlots: filled, updatedAt: new Date() })
    .where(eq(tournamentsTable.id, tournamentId));
  return filled;
}

export interface TeamMemberInput { uid: string; name: string; self?: boolean }

export function validateTeam(
  tournament: Tournament, user: User, teamMembers: TeamMemberInput[] | undefined,
): TeamMemberInput[] {
  const size = teamSizeForMode(tournament.gameMode);
  const members = teamMembers && teamMembers.length > 0
    ? teamMembers
    : [{ uid: user.freeFireUid, name: user.inGameName, self: true }];
  if (members.length !== size) {
    throw new ApiError(400,
      `${tournament.gameMode} mode needs exactly ${size} player(s) including you`, "TEAM_SIZE_INVALID");
  }
  const uids = members.map((m) => m.uid.trim());
  if (new Set(uids).size !== uids.length) {
    throw new ApiError(400, "Duplicate Free Fire UID in team", "DUPLICATE_UID");
  }
  if (!uids.includes(user.freeFireUid)) {
    throw new ApiError(400, "Your own Free Fire UID must be part of the team", "TEAM_SELF_MISSING");
  }
  return members;
}

async function assertNoDuplicateUids(
  tx: Tx, tournamentId: number, members: TeamMemberInput[], excludeRegistrationId?: number,
): Promise<void> {
  const active = await tx.select().from(registrationsTable).where(and(
    eq(registrationsTable.tournamentId, tournamentId),
    sql`${registrationsTable.registrationStatus} IN ('confirmed','waitlisted')`,
  ));
  const taken = new Set<string>();
  for (const reg of active) {
    if (excludeRegistrationId && reg.id === excludeRegistrationId) continue;
    for (const m of reg.teamMembers ?? []) taken.add(m.uid);
  }
  const clash = members.find((m) => taken.has(m.uid));
  if (clash) {
    throw conflict(`Free Fire UID ${clash.uid} is already registered in this tournament`, "DUPLICATE_UID");
  }
}

/** Overlapping confirmed registrations (matches assumed to run ~2 hours). */
async function assertNoScheduleConflict(tx: Tx, userId: number, tournament: Tournament): Promise<void> {
  const rows = await tx.select({
    id: tournamentsTable.id, title: tournamentsTable.title, startDateTime: tournamentsTable.startDateTime,
  }).from(registrationsTable)
    .innerJoin(tournamentsTable, eq(registrationsTable.tournamentId, tournamentsTable.id))
    .where(and(
      eq(registrationsTable.userId, userId),
      eq(registrationsTable.registrationStatus, "confirmed"),
      sql`${tournamentsTable.status} IN ('upcoming','ongoing')`,
    ));
  const start = tournament.startDateTime.getTime();
  const clash = rows.find((r) => r.id !== tournament.id
    && Math.abs(r.startDateTime.getTime() - start) < 2 * 60 * 60_000);
  if (clash) {
    throw conflict(
      `Schedule conflict with "${clash.title}" starting at ${clash.startDateTime.toISOString()}`,
      "SCHEDULE_CONFLICT", { conflictingTournamentId: clash.id });
  }
}

export interface RegisterInput {
  tournamentId: number;
  user: User;
  teamMembers?: TeamMemberInput[];
  teamName?: string;
  waitlist?: boolean;
  idempotencyKey: string | null;
  req: Request;
}

export async function registerForTournament(
  tx: Tx, input: RegisterInput,
): Promise<{ registration: Registration; tournament: Tournament; charged: number; waitlisted: boolean }> {
  const tournament = await lockTournament(tx, input.tournamentId);
  const now = new Date();
  if (tournament.status !== "upcoming") {
    throw conflict("Registration is closed for this tournament", "REGISTRATION_CLOSED");
  }
  if (tournament.startDateTime <= now) {
    throw conflict("Registration is closed: the tournament has started", "REGISTRATION_CLOSED");
  }
  if (tournament.registrationDeadline && tournament.registrationDeadline <= now) {
    throw conflict("Registration deadline has passed", "REGISTRATION_CLOSED");
  }

  const [existing] = await tx.select().from(registrationsTable).where(and(
    eq(registrationsTable.tournamentId, tournament.id),
    eq(registrationsTable.userId, input.user.id),
    sql`${registrationsTable.registrationStatus} IN ('confirmed','waitlisted')`,
  ));
  if (existing) {
    throw conflict(
      existing.registrationStatus === "waitlisted"
        ? "You are already on the waitlist for this tournament"
        : "Already registered for this tournament",
      "ALREADY_REGISTERED", { registrationId: existing.id });
  }

  const members = validateTeam(tournament, input.user, input.teamMembers);
  await assertNoDuplicateUids(tx, tournament.id, members);
  await assertNoScheduleConflict(tx, input.user.id, tournament);

  const charge = tournament.entryFee * teamSizeForMode(tournament.gameMode);
  const filled = await recountFilledSlots(tx, tournament.id);
  const isFull = filled >= tournament.maxSlots;

  if (isFull && !input.waitlist) {
    throw conflict("Tournament is full", "TOURNAMENT_FULL", { waitlistAvailable: true });
  }

  if (isFull) {
    const [waitCount] = await tx.select({ count: sql<number>`count(*)::int` })
      .from(registrationsTable)
      .where(and(
        eq(registrationsTable.tournamentId, tournament.id),
        eq(registrationsTable.registrationStatus, "waitlisted"),
      ));
    const [registration] = await tx.insert(registrationsTable).values({
      tournamentId: tournament.id, userId: input.user.id,
      paymentStatus: charge > 0 ? "pending" : "free",
      registrationStatus: "waitlisted",
      teamMembers: members, teamName: input.teamName ?? null,
      amountPaid: 0, idempotencyKey: input.idempotencyKey,
      waitlistPosition: Number(waitCount.count) + 1,
    }).returning();
    return { registration, tournament, charged: 0, waitlisted: true };
  }

  if (charge > 0 && !config.realMoneyEnabled) {
    throw new ApiError(403, realMoneyDisabledError().error, "REAL_MONEY_DISABLED");
  }

  const lockedUser = await lockUser(tx, input.user.id);
  const [registration] = await tx.insert(registrationsTable).values({
    tournamentId: tournament.id, userId: input.user.id,
    paymentStatus: charge > 0 ? "verified" : "free",
    registrationStatus: "confirmed",
    teamMembers: members, teamName: input.teamName ?? null,
    amountPaid: charge, idempotencyKey: input.idempotencyKey,
  }).returning();

  if (charge > 0) {
    await applyLedger(tx, lockedUser, {
      userId: input.user.id, type: "entry_fee", amount: charge, direction: "debit",
      description: `Entry fee for ${tournament.title} (${tournament.gameMode})`,
      idempotencyKey: input.idempotencyKey ? `entry:${input.idempotencyKey}` : null,
      relatedTournamentId: tournament.id, relatedRegistrationId: registration.id,
      actorUserId: input.user.id,
    });
  }
  await recountFilledSlots(tx, tournament.id);
  await notifyUser(tx, {
    userId: input.user.id, type: "registration", tournamentId: tournament.id,
    title: "Registration confirmed",
    message: `You are registered for ${tournament.title}.`,
    actionUrl: `/tournaments/${tournament.id}`,
    dedupeKey: `reg-confirmed:${registration.id}`,
  });
  const [fresh] = await tx.select().from(tournamentsTable).where(eq(tournamentsTable.id, tournament.id));
  return { registration, tournament: fresh, charged: charge, waitlisted: false };
}

/**
 * Promote waitlisted registrations while slots are open. Paid promotions
 * charge the wallet atomically; a player who cannot pay is skipped (and
 * notified) rather than blocking the queue. Tournament row must be locked.
 */
export async function promoteWaitlist(tx: Tx, tournament: Tournament): Promise<number> {
  let promoted = 0;
  for (;;) {
    const filled = await recountFilledSlots(tx, tournament.id);
    if (filled >= tournament.maxSlots) break;
    const waitlisted = await tx.select().from(registrationsTable)
      .where(and(
        eq(registrationsTable.tournamentId, tournament.id),
        eq(registrationsTable.registrationStatus, "waitlisted"),
      ))
      .orderBy(asc(registrationsTable.waitlistPosition), asc(registrationsTable.registeredAt))
      .for("update");
    if (waitlisted.length === 0) break;
    let progressed = false;
    for (const candidate of waitlisted) {
      const charge = tournament.entryFee * teamSizeForMode(tournament.gameMode);
      if (charge > 0) {
        if (!config.realMoneyEnabled) return promoted;
        const candidateUser = await lockUser(tx, candidate.userId);
        if (candidateUser.walletBalance < charge) {
          await notifyUser(tx, {
            userId: candidate.userId, type: "waitlist", tournamentId: tournament.id,
            title: "Waitlist spot needs payment",
            message: `A slot opened in ${tournament.title} but your wallet balance is below the entry fee.`,
            dedupeKey: `waitlist-pay:${candidate.id}:${filled}`,
          });
          continue;
        }
        await applyLedger(tx, candidateUser, {
          userId: candidate.userId, type: "entry_fee", amount: charge, direction: "debit",
          description: `Entry fee for ${tournament.title} (${tournament.gameMode}, waitlist promotion)`,
          relatedTournamentId: tournament.id, relatedRegistrationId: candidate.id,
          actorUserId: candidate.userId,
        });
        await tx.update(registrationsTable).set({
          registrationStatus: "confirmed", paymentStatus: "verified",
          amountPaid: charge, waitlistPosition: null, updatedAt: new Date(),
        }).where(eq(registrationsTable.id, candidate.id));
      } else {
        await tx.update(registrationsTable).set({
          registrationStatus: "confirmed", paymentStatus: "free",
          waitlistPosition: null, updatedAt: new Date(),
        }).where(eq(registrationsTable.id, candidate.id));
      }
      await notifyUser(tx, {
        userId: candidate.userId, type: "waitlist", tournamentId: tournament.id,
        title: "You are in!",
        message: `You were promoted from the waitlist for ${tournament.title}.`,
        actionUrl: `/tournaments/${tournament.id}`,
        dedupeKey: `waitlist-promoted:${candidate.id}`,
      });
      promoted += 1;
      progressed = true;
      break; // recount slots before promoting the next
    }
    if (!progressed) break;
  }
  await recountFilledSlots(tx, tournament.id);
  return promoted;
}

async function refundRegistration(
  tx: Tx, registration: Registration, tournament: Tournament,
  amount: number, actorUserId: number, reason: string,
): Promise<void> {
  if (amount <= 0) return;
  const lockedUser = await lockUser(tx, registration.userId);
  await applyLedger(tx, lockedUser, {
    userId: registration.userId, type: "refund", amount, direction: "credit",
    description: `Refund for ${tournament.title}: ${reason}`,
    relatedTournamentId: tournament.id, relatedRegistrationId: registration.id,
    actorUserId,
  });
  await tx.update(registrationsTable).set({
    refundedAmount: registration.refundedAmount + amount,
    paymentStatus: registration.refundedAmount + amount >= registration.amountPaid && registration.amountPaid > 0
      ? "refunded" : registration.paymentStatus,
    updatedAt: new Date(),
  }).where(eq(registrationsTable.id, registration.id));
}

/** Cancel own registration; refund per policy; promote the waitlist. */
export async function cancelRegistration(
  tx: Tx, req: Request, tournamentId: number, userId: number,
): Promise<{ refunded: number; promoted: number; wasWaitlisted: boolean }> {
  const tournament = await lockTournament(tx, tournamentId);
  const [registration] = await tx.select().from(registrationsTable).where(and(
    eq(registrationsTable.tournamentId, tournamentId),
    eq(registrationsTable.userId, userId),
    sql`${registrationsTable.registrationStatus} IN ('confirmed','waitlisted')`,
  )).for("update");
  if (!registration) throw notFound("No active registration found for this tournament");
  if (tournament.status === "ongoing" || tournament.status === "completed") {
    throw conflict("Cannot cancel after the tournament has started", "REGISTRATION_CLOSED");
  }
  const wasWaitlisted = registration.registrationStatus === "waitlisted";
  const refunded = wasWaitlisted ? 0 : cancellationRefund({
    amountPaid: registration.amountPaid,
    alreadyRefunded: registration.refundedAmount,
    startDateTime: tournament.startDateTime,
    tournamentCancelled: tournament.status === "cancelled",
  });
  await tx.update(registrationsTable).set({
    registrationStatus: "cancelled", cancelledAt: new Date(),
    waitlistPosition: null, updatedAt: new Date(),
  }).where(eq(registrationsTable.id, registration.id));
  if (refunded > 0) {
    await refundRegistration(tx, registration, tournament, refunded, userId, "registration cancelled");
  }
  await logAudit(tx, req, {
    action: "registration.cancel", entityType: "registration", entityId: registration.id,
    actorUserId: userId, after: { refunded, wasWaitlisted },
  });
  const promoted = wasWaitlisted ? 0 : await promoteWaitlist(tx, tournament);
  return { refunded, promoted, wasWaitlisted };
}

/** Admin kick/disqualify: full refund of amount actually paid, slot freed. */
export async function kickRegistration(
  tx: Tx, req: Request, tournamentId: number, registrationId: number, reason: string,
): Promise<{ refunded: number }> {
  const tournament = await lockTournament(tx, tournamentId);
  const [registration] = await tx.select().from(registrationsTable).where(and(
    eq(registrationsTable.id, registrationId),
    eq(registrationsTable.tournamentId, tournamentId),
  )).for("update");
  if (!registration) throw notFound("Registration not found");
  if (registration.registrationStatus === "kicked") {
    return { refunded: 0 }; // idempotent repeat
  }
  if (!["confirmed", "waitlisted"].includes(registration.registrationStatus)) {
    throw conflict(`Registration is already ${registration.registrationStatus}`, "INVALID_STATE");
  }
  const refunded = Math.max(0, registration.amountPaid - registration.refundedAmount);
  await tx.update(registrationsTable).set({
    registrationStatus: "kicked", paymentStatus: refunded > 0 ? "refunded" : "rejected",
    adminNote: reason, waitlistPosition: null, updatedAt: new Date(),
  }).where(eq(registrationsTable.id, registration.id));
  if (refunded > 0) {
    await refundRegistration(tx, { ...registration, paymentStatus: "refunded" }, tournament, refunded, req.user!.id, "disqualified by admin");
  }
  await logAudit(tx, req, {
    action: "registration.kick", entityType: "registration", entityId: registration.id,
    reason, after: { refunded, userId: registration.userId },
  });
  await notifyUser(tx, {
    userId: registration.userId, type: "registration", tournamentId,
    title: "Removed from tournament",
    message: `You were removed from ${tournament.title}. ${refunded > 0 ? `Rs ${refunded} was refunded to your wallet.` : ""}`,
    dedupeKey: `kicked:${registration.id}`,
  });
  await promoteWaitlist(tx, tournament);
  return { refunded };
}

/**
 * Admin verify/reject a pending (manual-payment) registration. Capacity and
 * slot counts are enforced transactionally; rejecting a paid registration
 * refunds it; repeating the same decision is a no-op.
 */
export async function verifyRegistration(
  tx: Tx, req: Request, registrationId: number,
  status: "verified" | "rejected", adminNote: string | null,
): Promise<Registration> {
  const [probe] = await tx.select().from(registrationsTable)
    .where(eq(registrationsTable.id, registrationId));
  if (!probe) throw notFound("Registration not found");
  const tournament = await lockTournament(tx, probe.tournamentId);
  const [registration] = await tx.select().from(registrationsTable)
    .where(eq(registrationsTable.id, registrationId)).for("update");
  if (registration.paymentStatus === status
    && ((status === "verified" && registration.registrationStatus === "confirmed")
      || (status === "rejected" && registration.registrationStatus === "rejected"))) {
    return registration; // idempotent repeat
  }
  if (status === "verified") {
    const filled = await recountFilledSlots(tx, tournament.id);
    if (registration.registrationStatus !== "confirmed" && filled >= tournament.maxSlots) {
      throw conflict("Tournament is full; cannot verify another registration", "TOURNAMENT_FULL");
    }
    const [updated] = await tx.update(registrationsTable).set({
      paymentStatus: "verified", registrationStatus: "confirmed",
      adminNote, waitlistPosition: null, updatedAt: new Date(),
    }).where(eq(registrationsTable.id, registrationId)).returning();
    await recountFilledSlots(tx, tournament.id);
    await logAudit(tx, req, {
      action: "registration.verify", entityType: "registration", entityId: registrationId,
      before: { paymentStatus: registration.paymentStatus }, after: { paymentStatus: "verified" },
    });
    return updated;
  }
  const refunded = Math.max(0, registration.amountPaid - registration.refundedAmount);
  const [updated] = await tx.update(registrationsTable).set({
    paymentStatus: refunded > 0 ? "refunded" : "rejected",
    registrationStatus: "rejected", adminNote, waitlistPosition: null, updatedAt: new Date(),
  }).where(eq(registrationsTable.id, registrationId)).returning();
  if (refunded > 0) {
    await refundRegistration(tx, registration, tournament, refunded, req.user!.id, "registration rejected");
  }
  await logAudit(tx, req, {
    action: "registration.reject", entityType: "registration", entityId: registrationId,
    before: { paymentStatus: registration.paymentStatus }, after: { paymentStatus: updated.paymentStatus, refunded },
  });
  await promoteWaitlist(tx, tournament);
  const [fresh] = await tx.select().from(registrationsTable).where(eq(registrationsTable.id, registrationId));
  return fresh;
}

export { recountFilledSlots, refundRegistration };
export type { User };
export { usersTable };
