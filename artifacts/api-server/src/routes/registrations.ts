import { Router, type IRouter } from "express";
import { db, tournamentsTable, registrationsTable, usersTable } from "@workspace/db";
import { eq, and, asc, sql } from "drizzle-orm";
import { z, registerTournamentBodySchema } from "@workspace/api-zod";
import { requireAdmin, requireAuth } from "../middlewares/requireAuth";
import { parseBody, parseId, idempotencyKey, ApiError, conflict, notFound } from "../lib/errors";
import { withIdempotency } from "../lib/ledger";
import {
  registerForTournament, cancelRegistration, verifyRegistration, lockTournament,
} from "../lib/registration-service";
import { tournamentForViewer, registrationView, adminUser, selfUser } from "../lib/serialize";
import { config } from "../lib/config";
import { moneyRateLimit } from "../lib/security";

const router: IRouter = Router();

/**
 * Register (free, paid, or waitlist). Slot reservation + wallet debit +
 * ledger + notification commit atomically; Idempotency-Key retries replay
 * the original response instead of double-charging.
 */
router.post("/tournaments/:id/register", requireAuth, moneyRateLimit, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(registerTournamentBodySchema, req.body ?? {});
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `register:${id}:${req.user!.id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const { registration, tournament, charged, waitlisted } = await registerForTournament(tx, {
        tournamentId: id, user: req.user!,
        teamMembers: body.teamMembers, teamName: body.teamName,
        waitlist: body.waitlist, idempotencyKey: key, req,
      });
      return {
        status: 201,
        body: {
          ...registrationView(registration),
          user: selfUser(req.user!),
          // Room credentials are never returned here; they unlock via the
          // detail/My Matches policy inside the reveal window.
          tournament: tournamentForViewer(tournament, { isAdmin: false, registration: null }),
          charged, waitlisted,
          message: waitlisted
            ? "Added to the waitlist. You will be notified if a slot opens."
            : "Registration confirmed",
        } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

/** Join the waitlist explicitly (same transaction path as register). */
router.post("/tournaments/:id/waitlist", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const body = parseBody(registerTournamentBodySchema, req.body ?? {});
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `waitlist:${id}:${req.user!.id}`, key, userId: req.user!.id, payload: body },
    async (tx) => {
      const { registration, waitlisted } = await registerForTournament(tx, {
        tournamentId: id, user: req.user!,
        teamMembers: body.teamMembers, teamName: body.teamName,
        waitlist: true, idempotencyKey: key, req,
      });
      return {
        status: 201,
        body: {
          message: waitlisted ? "Added to the waitlist" : "Registration confirmed",
          position: registration.waitlistPosition,
          waitlisted,
          registration: registrationView(registration),
        } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

/** Cancel own registration; refund policy + waitlist promotion included. */
router.post("/tournaments/:id/cancel-registration", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const key = idempotencyKey(req);
  const result = await withIdempotency(
    { scope: `cancel:${id}:${req.user!.id}`, key, userId: req.user!.id, payload: {} },
    async (tx) => {
      const { refunded, promoted, wasWaitlisted } = await cancelRegistration(tx, req, id, req.user!.id);
      return {
        status: 200,
        body: {
          message: wasWaitlisted ? "Removed from the waitlist" : "Registration cancelled",
          refunded, promotedFromWaitlist: promoted, waitlisted: wasWaitlisted,
        } as Record<string, unknown>,
      };
    },
  );
  res.status(result.status).json(result.body);
});

router.delete("/registrations/:id", requireAuth, async (req, res) => {
  const regId = parseId(req.params.id, "registration ID");
  const [reg] = await db.select().from(registrationsTable).where(eq(registrationsTable.id, regId));
  if (!reg || reg.userId !== req.user!.id) throw notFound("Registration not found");
  const { refunded, promoted } = await db.transaction((tx) =>
    cancelRegistration(tx, req, reg.tournamentId, req.user!.id));
  res.json({ message: "Registration cancelled", refunded, promotedFromWaitlist: promoted });
});

/** Check in for a confirmed registration inside the check-in window. */
router.post("/tournaments/:id/check-in", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  void idempotencyKey(req);
  const checkedInAt = await db.transaction(async (tx) => {
    const tournament = await lockTournament(tx, id);
    const now = new Date();
    const opensAt = new Date(tournament.startDateTime.getTime() - config.checkInOpenMinutesBefore * 60_000);
    const closesAt = new Date(tournament.startDateTime.getTime() + 15 * 60_000);
    if (now < opensAt) {
      throw conflict(`Check-in opens at ${opensAt.toISOString()}`, "CHECKIN_NOT_OPEN", { opensAt });
    }
    if (now > closesAt) throw conflict("Check-in has closed", "CHECKIN_CLOSED");
    const [reg] = await tx.select().from(registrationsTable).where(and(
      eq(registrationsTable.tournamentId, id),
      eq(registrationsTable.userId, req.user!.id),
      eq(registrationsTable.registrationStatus, "confirmed"),
    )).for("update");
    if (!reg) throw conflict("Only confirmed registrations can check in", "NOT_REGISTERED");
    if (reg.checkedInAt) return reg.checkedInAt; // idempotent
    const [updated] = await tx.update(registrationsTable)
      .set({ checkedInAt: now, updatedAt: now })
      .where(eq(registrationsTable.id, reg.id)).returning();
    return updated.checkedInAt!;
  });
  res.json({ message: "Checked in", checkedInAt });
});

router.get("/tournaments/:id/registrations", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "tournament ID");
  const [tournament] = await db.select().from(tournamentsTable).where(eq(tournamentsTable.id, id));
  if (!tournament) throw notFound("Tournament not found");
  const regs = await db.select().from(registrationsTable)
    .where(eq(registrationsTable.tournamentId, id))
    .orderBy(asc(registrationsTable.registeredAt));
  const results = await Promise.all(regs.map(async (reg) => {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, reg.userId));
    return {
      ...registrationView(reg),
      user: user ? adminUser(user) : null,
      tournament: tournamentForViewer(tournament, { isAdmin: true, registration: null }),
    };
  }));
  res.json(results);
});

router.patch("/registrations/:id/verify", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "registration ID");
  const body = parseBody(z.object({
    status: z.enum(["verified", "rejected"]),
    adminNote: z.string().trim().max(500).nullish(),
  }).strict(), req.body);
  const registration = await db.transaction((tx) =>
    verifyRegistration(tx, req, id, body.status, body.adminNote ?? null));
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, registration.userId));
  const [tournament] = await db.select().from(tournamentsTable).where(eq(tournamentsTable.id, registration.tournamentId));
  res.json({
    ...registrationView(registration),
    user: user ? adminUser(user) : null,
    tournament: tournament ? tournamentForViewer(tournament, { isAdmin: true, registration: null }) : null,
  });
});

/** Upload a private payment proof for own registration. */
router.post("/registrations/:id/proof", requireAuth, async (req, res, next) => {
  const { imageUpload } = await import("../lib/uploads");
  imageUpload(5 * 1024 * 1024).single("proof")(req, res, next);
}, async (req, res) => {
  const id = parseId(req.params.id, "registration ID");
  const [reg] = await db.select().from(registrationsTable).where(eq(registrationsTable.id, id));
  if (!reg || reg.userId !== req.user!.id) throw notFound("Registration not found");
  const { savePrivateProof } = await import("../lib/uploads");
  const proofPath = savePrivateProof(req.file, "registration-proof");
  await db.update(registrationsTable)
    .set({ paymentProofPath: proofPath, updatedAt: new Date() })
    .where(eq(registrationsTable.id, id));
  res.json({ message: "Payment proof uploaded", hasPaymentProof: true });
});

/** Private payment-proof download: owner or admin only. */
router.get("/registrations/:id/proof", requireAuth, async (req, res) => {
  const id = parseId(req.params.id, "registration ID");
  const [reg] = await db.select().from(registrationsTable).where(eq(registrationsTable.id, id));
  if (!reg || (reg.userId !== req.user!.id && !req.user!.isAdmin)) {
    throw notFound("Proof not found");
  }
  const { sendPrivateProof } = await import("../lib/uploads");
  sendPrivateProof(res, reg.paymentProofPath);
});

export { sql, ApiError };
export default router;
