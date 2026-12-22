import { test } from "node:test";
import assert from "node:assert/strict";
import {
  placementPoints, teamSizeForMode, canRevealRoom, cancellationRefund, organizerTrust,
} from "../src/lib/domain";
import { detectImage } from "../src/lib/uploads";
import { publicUser, publicTournament } from "../src/lib/serialize";

test("placement points table, invalid placements score 0", () => {
  assert.equal(placementPoints(1), 12);
  assert.equal(placementPoints(2), 8);
  assert.equal(placementPoints(3), 6);
  assert.equal(placementPoints(6), 4);
  assert.equal(placementPoints(10), 2);
  assert.equal(placementPoints(15), 1);
  assert.equal(placementPoints(16), 0);
  assert.equal(placementPoints(0), 0);
  assert.equal(placementPoints(-3), 0);
  assert.equal(teamSizeForMode("duo"), 2);
  assert.equal(teamSizeForMode("squad"), 4);
  assert.equal(teamSizeForMode("solo"), 1);
});

const start = new Date("2030-01-01T12:00:00Z");
const base = {
  startDateTime: start, status: "upcoming", requiresCheckIn: false,
  isAdmin: false, registrationStatus: "confirmed", paymentStatus: "verified",
  checkedInAt: null,
};

test("room reveal policy: only confirmed+verified inside the window, or admin", () => {
  assert.equal(canRevealRoom({ ...base, now: new Date(start.getTime() - 10 * 60_000) }), true);
  assert.equal(canRevealRoom({ ...base, now: new Date(start.getTime() - 16 * 60_000) }), false);
  assert.equal(canRevealRoom({ ...base, now: new Date(start.getTime() + 31 * 60_000) }), false);
  assert.equal(canRevealRoom({ ...base, registrationStatus: "waitlisted", now: start }), false);
  assert.equal(canRevealRoom({ ...base, paymentStatus: "pending", now: start }), false);
  assert.equal(canRevealRoom({ ...base, registrationStatus: null, paymentStatus: null, now: start }), false);
  assert.equal(canRevealRoom({ ...base, requiresCheckIn: true, now: start }), false);
  assert.equal(canRevealRoom({ ...base, requiresCheckIn: true, checkedInAt: start, now: start }), true);
  assert.equal(canRevealRoom({ ...base, isAdmin: true, registrationStatus: null, paymentStatus: null, now: new Date(0) }), true);
  assert.equal(canRevealRoom({ ...base, status: "cancelled", now: start }), false);
});

test("cancellation refund policy", () => {
  const early = new Date(start.getTime() - 3 * 60 * 60_000);
  const late = new Date(start.getTime() - 30 * 60_000);
  assert.equal(cancellationRefund({ amountPaid: 400, alreadyRefunded: 0, startDateTime: start, tournamentCancelled: false, now: early }), 400);
  assert.equal(cancellationRefund({ amountPaid: 400, alreadyRefunded: 0, startDateTime: start, tournamentCancelled: false, now: late }), 0);
  assert.equal(cancellationRefund({ amountPaid: 400, alreadyRefunded: 100, startDateTime: start, tournamentCancelled: true, now: late }), 300);
  assert.equal(cancellationRefund({ amountPaid: 0, alreadyRefunded: 0, startDateTime: start, tournamentCancelled: true, now: late }), 0);
});

test("organizer trust is transparent and flags thin history", () => {
  const fresh = organizerTrust({
    tournamentsHosted: 0, tournamentsCompleted: 0, tournamentsCancelled: 0,
    totalPrizePool: 0, totalPrizePaid: 0, resultsVerified: 0, reportsUpheld: 0,
  });
  assert.equal(fresh.insufficientHistory, true);
  const good = organizerTrust({
    tournamentsHosted: 10, tournamentsCompleted: 10, tournamentsCancelled: 0,
    totalPrizePool: 10000, totalPrizePaid: 10000, resultsVerified: 10, reportsUpheld: 0,
  });
  assert.equal(good.score, 100);
  const bad = organizerTrust({
    tournamentsHosted: 10, tournamentsCompleted: 2, tournamentsCancelled: 8,
    totalPrizePool: 10000, totalPrizePaid: 0, resultsVerified: 0, reportsUpheld: 2,
  });
  assert.ok(bad.score < 30);
});

test("image detection uses magic bytes, not filenames", () => {
  assert.equal(detectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext, ".jpg");
  assert.equal(detectImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext, ".png");
  assert.equal(detectImage(Buffer.from("<html><script>alert(1)</script>")), null);
  assert.equal(detectImage(Buffer.from("GIF89a")), null);
});

test("public serializers strip PII, wallet and room credentials", () => {
  const user = {
    id: 1, username: "p1", email: "p1@example.com", passwordHash: "x",
    freeFireUid: "123456", inGameName: "P1", whatsappNumber: "+919999999999",
    isAdmin: true, isBanned: false, isVerified: true, walletBalance: 5000,
    totalEarnings: 100, globalRank: 1, matchesPlayed: 3, role: "admin",
    banReason: null, bannedUntil: null, sessionVersion: 0, lastLoginAt: null,
    deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
  } as never;
  const pub = publicUser(user) as Record<string, unknown>;
  for (const key of ["email", "whatsappNumber", "walletBalance", "isAdmin", "isBanned", "passwordHash"]) {
    assert.equal(key in pub, false, key);
  }
  const tournament = {
    id: 1, title: "T", description: null, rules: null, prizePool: 0, entryFee: 0,
    startDateTime: new Date(), registrationDeadline: null, maxSlots: 10, filledSlots: 0,
    status: "upcoming", roomId: "ROOM1", roomPassword: "secret", mapName: "Bermuda",
    gameMode: "solo", bannerUrl: null, perKillPrize: 0, organizerId: 1,
    requiresCheckIn: false, resultsVerifiedAt: null, cancelledAt: null, deletedAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  } as never;
  const pubT = publicTournament(tournament);
  assert.equal(pubT.roomId, null);
  assert.equal(pubT.roomPassword, null);
});

import { rateLimit } from "../src/lib/security";

test("rate limiter blocks after the limit with 429", () => {
  const limiter = rateLimit({ name: "unit-test", limit: 2, windowMs: 60_000 });
  const mk = () => {
    const state: { status?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
    const res = {
      setHeader: (k: string, v: string) => { state.headers[k] = v; },
      status: (code: number) => { state.status = code; return res; },
      json: (body: unknown) => { state.body = body; return res; },
    };
    return { state, res };
  };
  let nextCalls = 0;
  const req = { ip: "127.0.0.1", requestId: "test" } as never;
  for (let i = 0; i < 2; i++) {
    const { res } = mk();
    limiter(req, res as never, () => { nextCalls += 1; });
  }
  assert.equal(nextCalls, 2);
  const { state, res } = mk();
  limiter(req, res as never, () => { nextCalls += 1; });
  assert.equal(nextCalls, 2);
  assert.equal(state.status, 429);
});
