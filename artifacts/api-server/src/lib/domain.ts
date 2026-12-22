import { config } from "./config";

/** Pure business rules — unit-tested in test/domain.test.ts. */

export function teamSizeForMode(mode: string | null | undefined): number {
  if (mode === "duo") return 2;
  if (mode === "squad") return 4;
  return 1;
}

/** Placement points: 1st=12, 2nd=8, 3rd=6, 4-6=4, 7-10=2, 11-15=1, else 0. */
export function placementPoints(placement: number): number {
  if (!Number.isInteger(placement) || placement < 1) return 0;
  if (placement === 1) return 12;
  if (placement === 2) return 8;
  if (placement === 3) return 6;
  if (placement <= 6) return 4;
  if (placement <= 10) return 2;
  if (placement <= 15) return 1;
  return 0;
}

export const KILL_POINTS = 1;

export interface RoomRevealInput {
  startDateTime: Date;
  status: string;
  requiresCheckIn: boolean;
  isAdmin: boolean;
  registrationStatus: string | null; // confirmed | waitlisted | cancelled | ...
  paymentStatus: string | null; // verified | free | pending | ...
  checkedInAt: Date | null;
  now?: Date;
}

/**
 * THE single room-credential reveal policy, used by tournament detail,
 * My Matches, and every other surface:
 * - Admins may always see room credentials (operations need).
 * - A player sees them only when ALL hold: registration is confirmed,
 *   payment is verified/free, checked in (when the tournament requires
 *   check-in), tournament not cancelled, and now is inside the window
 *   [start - ROOM_OPEN_MINUTES_BEFORE, start + ROOM_CLOSE_MINUTES_AFTER].
 * Everyone else receives roomId/roomPassword = null.
 */
export function canRevealRoom(input: RoomRevealInput): boolean {
  if (input.isAdmin) return true;
  if (input.status === "cancelled" || input.status === "draft") return false;
  if (input.registrationStatus !== "confirmed") return false;
  if (input.paymentStatus !== "verified" && input.paymentStatus !== "free") return false;
  if (input.requiresCheckIn && !input.checkedInAt) return false;
  const now = (input.now ?? new Date()).getTime();
  const start = input.startDateTime.getTime();
  return now >= start - config.roomOpenMinutesBefore * 60_000
    && now <= start + config.roomCloseMinutesAfter * 60_000;
}

export function roomWindow(startDateTime: Date) {
  const start = startDateTime.getTime();
  return {
    opensAt: new Date(start - config.roomOpenMinutesBefore * 60_000),
    closesAt: new Date(start + config.roomCloseMinutesAfter * 60_000),
  };
}

/** Cancellation refund: full amountPaid if early enough or organizer-cancelled, else 0. */
export function cancellationRefund(opts: {
  amountPaid: number;
  alreadyRefunded: number;
  startDateTime: Date;
  tournamentCancelled: boolean;
  now?: Date;
}): number {
  const remaining = Math.max(0, opts.amountPaid - opts.alreadyRefunded);
  if (remaining === 0) return 0;
  if (opts.tournamentCancelled) return remaining;
  const minutesBefore = (opts.startDateTime.getTime() - (opts.now ?? new Date()).getTime()) / 60_000;
  return minutesBefore >= config.cancelFullRefundMinutesBefore ? remaining : 0;
}

export interface OrganizerTrustInput {
  tournamentsHosted: number;
  tournamentsCompleted: number;
  tournamentsCancelled: number;
  totalPrizePool: number;
  totalPrizePaid: number;
  resultsVerified: number;
  reportsUpheld: number;
}

/**
 * Transparent organizer reliability / prize-trust score (0-100).
 * Computed only from verifiable platform records; the breakdown is returned
 * alongside the score so players can see exactly how it was derived.
 */
export function organizerTrust(input: OrganizerTrustInput) {
  const completionRate = input.tournamentsHosted > 0
    ? input.tournamentsCompleted / input.tournamentsHosted : null;
  const cancellationRate = input.tournamentsHosted > 0
    ? input.tournamentsCancelled / input.tournamentsHosted : null;
  const prizePayoutRate = input.totalPrizePool > 0
    ? Math.min(1, input.totalPrizePaid / input.totalPrizePool) : null;
  const verifiedResultsRate = input.tournamentsCompleted > 0
    ? Math.min(1, input.resultsVerified / input.tournamentsCompleted) : null;

  // Weighted blend of available signals; new organizers start neutral (50)
  // with an explicit "insufficient history" flag instead of a fake score.
  const parts: Array<[number, number]> = [];
  if (completionRate !== null) parts.push([completionRate, 0.35]);
  if (prizePayoutRate !== null) parts.push([prizePayoutRate, 0.35]);
  if (verifiedResultsRate !== null) parts.push([verifiedResultsRate, 0.2]);
  if (cancellationRate !== null) parts.push([1 - cancellationRate, 0.1]);
  const weight = parts.reduce((s, [, w]) => s + w, 0);
  let score = weight > 0 ? Math.round(100 * parts.reduce((s, [v, w]) => s + v * w, 0) / weight) : 50;
  score = Math.max(0, Math.min(100, score - Math.min(30, input.reportsUpheld * 10)));

  return {
    score,
    insufficientHistory: input.tournamentsHosted < 3,
    breakdown: {
      tournamentsHosted: input.tournamentsHosted,
      tournamentsCompleted: input.tournamentsCompleted,
      tournamentsCancelled: input.tournamentsCancelled,
      completionRate, cancellationRate,
      totalPrizePool: input.totalPrizePool,
      totalPrizePaid: input.totalPrizePaid,
      prizePayoutRate, verifiedResultsRate,
      reportsUpheld: input.reportsUpheld,
    },
  };
}
