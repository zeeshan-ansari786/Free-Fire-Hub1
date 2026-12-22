import { customFetch } from "@workspace/api-client-react";
import { newIdempotencyKey, type PaymentConfigLike } from "@/lib/product";

/**
 * Defensive wrappers for endpoints that are outside the generated client or
 * being added by the backend slice. Every caller must handle 404/501 (feature
 * not deployed yet) gracefully — see isFeatureUnavailable.
 */
export function isFeatureUnavailable(err: unknown): boolean {
  const s = (err as { status?: unknown } | null)?.status;
  return s === 404 || s === 501;
}

const json = (body: unknown, key?: string) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
  body: JSON.stringify(body ?? {}),
});

export interface PlatformConfig extends PaymentConfigLike {
  supportInstagram?: string | null; supportWhatsapp?: string | null;
  organizerName?: string | null; organizerVerified?: boolean | null;
}
export const fetchPaymentConfig = () => customFetch<PlatformConfig>("/api/payment-config", { method: "GET" });
export const fetchSupportConfig = () => customFetch<{ instagram?: string | null; whatsapp?: string | null }>("/api/support-config", { method: "GET" });

export const forgotPassword = (email: string) =>
  customFetch<{ message: string }>("/api/auth/forgot-password", json({ email }));
export const resetPassword = (email: string, otp: string, password: string) =>
  customFetch<{ message: string }>("/api/auth/reset-password", json({ email, otp, password }));
export const changePassword = (currentPassword: string, newPassword: string) =>
  customFetch<{ message: string }>("/api/auth/change-password", json({ currentPassword, newPassword }));
export const updateProfile = (data: Record<string, unknown>) =>
  customFetch<{ message?: string; user?: unknown }>("/api/auth/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

export const cancelRegistration = (tournamentId: number) =>
  customFetch<{ message: string; refunded?: number; waitlisted?: boolean }>(`/api/tournaments/${tournamentId}/cancel-registration`, json({}, newIdempotencyKey("cancel")));
export const checkIn = (tournamentId: number) =>
  customFetch<{ message: string; checkedInAt?: string }>(`/api/tournaments/${tournamentId}/check-in`, json({}, newIdempotencyKey("checkin")));
export const joinWaitlist = (tournamentId: number, teamMembers?: Array<{ uid: string; name: string; self?: boolean }>) =>
  customFetch<{ message: string; position?: number }>(`/api/tournaments/${tournamentId}/waitlist`, json({ teamMembers }, newIdempotencyKey("waitlist")));

export interface LookingForTeamPost {
  id: number; userId?: number; inGameName?: string; username?: string; freeFireUid?: string;
  mode?: string; role?: string; rank?: string; availability?: string; message?: string;
  contact?: string; createdAt?: string; expiresAt?: string;
}
export async function fetchLookingForTeam(): Promise<LookingForTeamPost[]> {
  const data = await customFetch<LookingForTeamPost[] | { posts?: LookingForTeamPost[]; items?: LookingForTeamPost[] }>("/api/looking-for-team?limit=50", { method: "GET" });
  if (Array.isArray(data)) return data;
  return data?.posts ?? data?.items ?? [];
}
export const createLookingForTeam = (data: Record<string, unknown>) =>
  customFetch<LookingForTeamPost>("/api/looking-for-team", json(data, newIdempotencyKey("lft")));
export const deleteLookingForTeam = (id: number) =>
  customFetch<{ message: string }>(`/api/looking-for-team/${id}`, { method: "DELETE" });

export const markNotificationRead = (id: number) =>
  customFetch<{ message: string }>(`/api/notifications/${id}/read`, json({}));
export const markAllNotificationsRead = () =>
  customFetch<{ message: string }>("/api/notifications/read-all", json({}));

export const reportPlayer = (data: { reportedUserId: number; tournamentId?: number; reason: string; description: string }) =>
  customFetch<{ message: string }>("/api/reports", json(data, newIdempotencyKey("report")));
export const createSupportTicket = (data: { subject: string; category: string; message: string; tournamentId?: number }) =>
  customFetch<{ message: string; ticketId?: number }>("/api/support/tickets", json(data, newIdempotencyKey("ticket")));

export const disputeResult = (tournamentId: number, reason: string) =>
  customFetch<{ message: string; ticketId?: number }>(`/api/tournaments/${tournamentId}/leaderboard/dispute`, json({ reason }, newIdempotencyKey("dispute")));

export interface SavedTeam { id: number; name: string; tag?: string | null; captainUserId: number; members: Array<{ id: number; freeFireUid: string; inGameName: string; role: string; status: string }> }
export const fetchMyTeams = () => customFetch<{ teams: SavedTeam[] }>("/api/teams/mine", { method: "GET" });
export const createTeam = (data: { name: string; tag?: string }) => customFetch<SavedTeam>("/api/teams", json(data));
