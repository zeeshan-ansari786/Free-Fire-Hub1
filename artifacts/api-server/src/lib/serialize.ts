import type { User, Tournament, Registration, Transaction } from "@workspace/db";
import { canRevealRoom, roomWindow } from "./domain";

/**
 * Response shaping. Public/list/player/leaderboard payloads must never carry
 * email, WhatsApp, wallet balance, ban/admin/verification flags, password
 * hashes, or room credentials. Only self/admin serializers include PII.
 */

export function publicUser(user: User) {
  return {
    id: user.id,
    username: user.deletedAt ? "deleted-player" : user.username,
    inGameName: user.deletedAt ? "Deleted Player" : user.inGameName,
    freeFireUid: user.deletedAt ? null : user.freeFireUid,
    globalRank: user.globalRank,
    matchesPlayed: user.matchesPlayed,
    totalEarnings: user.totalEarnings,
    createdAt: user.createdAt,
  };
}

export function selfUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    freeFireUid: user.freeFireUid,
    inGameName: user.inGameName,
    whatsappNumber: user.whatsappNumber,
    isAdmin: user.isAdmin,
    isBanned: user.isBanned,
    isVerified: user.isVerified,
    role: user.role,
    walletBalance: user.walletBalance,
    totalEarnings: user.totalEarnings,
    globalRank: user.globalRank,
    matchesPlayed: user.matchesPlayed,
    createdAt: user.createdAt,
  };
}

/** Admin views may see contact details, never the password hash. */
export function adminUser(user: User) {
  const { passwordHash: _pw, sessionVersion: _sv, ...rest } = user;
  return rest;
}

export interface TournamentViewer {
  isAdmin: boolean;
  registration: Registration | null;
}

/** Tournament payload with room credentials gated by the single reveal policy. */
export function tournamentForViewer(t: Tournament, viewer: TournamentViewer) {
  const reg = viewer.registration;
  const reveal = canRevealRoom({
    startDateTime: t.startDateTime,
    status: t.status,
    requiresCheckIn: t.requiresCheckIn,
    isAdmin: viewer.isAdmin,
    registrationStatus: reg?.registrationStatus ?? null,
    paymentStatus: reg?.paymentStatus ?? null,
    checkedInAt: reg?.checkedInAt ?? null,
  });
  const window = roomWindow(t.startDateTime);
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    rules: t.rules,
    prizePool: t.prizePool,
    entryFee: t.entryFee,
    perKillPrize: t.perKillPrize,
    startDateTime: t.startDateTime,
    registrationDeadline: t.registrationDeadline,
    maxSlots: t.maxSlots,
    filledSlots: t.filledSlots,
    slotsOpen: Math.max(0, t.maxSlots - t.filledSlots),
    status: t.status,
    mapName: t.mapName,
    gameMode: t.gameMode,
    bannerUrl: t.bannerUrl,
    organizerId: t.organizerId,
    requiresCheckIn: t.requiresCheckIn,
    resultsVerifiedAt: t.resultsVerifiedAt,
    roomId: reveal ? t.roomId : null,
    roomPassword: reveal ? t.roomPassword : null,
    roomAvailable: Boolean(t.roomId && t.roomPassword),
    roomOpensAt: window.opensAt,
    roomClosesAt: window.closesAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function publicTournament(t: Tournament) {
  return tournamentForViewer(t, { isAdmin: false, registration: null });
}

/** Own/admin registration view. Proof paths are never exposed as URLs. */
export function registrationView(reg: Registration) {
  const { paymentProofPath, ...rest } = reg;
  return { ...rest, hasPaymentProof: Boolean(paymentProofPath) };
}

export function transactionView(txn: Transaction) {
  const { proofPath, ...rest } = txn;
  return { ...rest, hasProof: Boolean(proofPath) };
}
