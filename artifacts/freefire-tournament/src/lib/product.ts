// Pure, testable product logic shared across pages. No React, no network.
export const ROOM_OPEN_MINUTES_BEFORE = 15;
export const ROOM_CLOSE_MINUTES_AFTER = 30;

export function formatMoney(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function safeReturnUrl(raw: string | null | undefined, fallback = "/"): string {
  if (!raw) return fallback;
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { return fallback; }
  // Only same-origin absolute paths; reject protocol-relative and backslash tricks.
  if (!decoded.startsWith("/") || decoded.startsWith("//") || decoded.includes("\\")) return fallback;
  if (/^\/(login|register|forgot-password|reset-password)(\?|$)/.test(decoded)) return fallback;
  return decoded;
}

export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (!err) return fallback;
  const e = err as { data?: unknown; message?: unknown; status?: unknown };
  const data = e.data as Record<string, unknown> | string | null | undefined;
  if (data && typeof data === "object") {
    for (const k of ["error", "message", "detail", "title"]) {
      const v = data[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  if (typeof data === "string" && data.trim() && !data.trim().startsWith("<")) return data.trim().slice(0, 300);
  if (typeof e.message === "string" && e.message.trim()) {
    // Strip "HTTP 500 Internal Server Error: " prefix noise for users.
    return e.message.replace(/^HTTP \d+[^:]*:\s*/, "").trim() || fallback;
  }
  return fallback;
}

export function errorStatus(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : null;
}
export const isNotFound = (err: unknown) => errorStatus(err) === 404;
export const isUnauthorized = (err: unknown) => [401, 403].includes(errorStatus(err) ?? 0);

const UPI_RE = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9._-]{1,}$/;
export const isValidUpiId = (v: string | null | undefined): boolean => !!v && UPI_RE.test(v.trim());

export interface PaymentConfigLike {
  upiId?: string | null; upiName?: string | null; qrCodeUrl?: string | null;
  realMoneyEnabled?: boolean | null; depositsEnabled?: boolean | null; withdrawalsEnabled?: boolean | null;
  minDeposit?: number | null; maxDeposit?: number | null; minWithdrawal?: number | null; maxWithdrawal?: number | null;
}
/** Deposit is only allowed with an authoritative, valid config. Never fall back. */
export function depositAvailability(cfg: PaymentConfigLike | null | undefined, opts: { isError?: boolean; isLoading?: boolean } = {}): { enabled: boolean; reason: string } {
  if (opts.isLoading) return { enabled: false, reason: "Loading payment configuration…" };
  if (opts.isError || !cfg) return { enabled: false, reason: "Payment configuration could not be loaded, so deposits are disabled. Please retry or contact support." };
  if (cfg.realMoneyEnabled === false || cfg.depositsEnabled === false) return { enabled: false, reason: "Real-money deposits are currently disabled by the platform." };
  if (!isValidUpiId(cfg.upiId) || !cfg.upiName?.trim()) return { enabled: false, reason: "Payment destination is not configured yet, so deposits are disabled. No payment should be sent." };
  return { enabled: true, reason: "" };
}
export function withdrawalAvailability(cfg: PaymentConfigLike | null | undefined, opts: { isError?: boolean; isLoading?: boolean } = {}): { enabled: boolean; reason: string } {
  if (opts.isLoading) return { enabled: false, reason: "Loading payment configuration…" };
  if (opts.isError || !cfg) return { enabled: false, reason: "Payment configuration could not be loaded, so withdrawals are disabled. Please retry." };
  if (cfg.realMoneyEnabled === false || cfg.withdrawalsEnabled === false) return { enabled: false, reason: "Real-money withdrawals are currently disabled by the platform." };
  return { enabled: true, reason: "" };
}

export function validateAmount(raw: string, opts: { min?: number; max?: number; balance?: number | null; label?: string } = {}): { value: number | null; error: string | null } {
  const label = opts.label ?? "Amount";
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, error: `${label} is required.` };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return { value: null, error: `${label} must be a number (up to 2 decimal places).` };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return { value: null, error: `${label} must be greater than zero.` };
  if (opts.min != null && value < opts.min) return { value: null, error: `${label} must be at least ${formatMoney(opts.min)}.` };
  if (opts.max != null && value > opts.max) return { value: null, error: `${label} must be at most ${formatMoney(opts.max)}.` };
  if (opts.balance != null && value > opts.balance) return { value: null, error: `${label} exceeds your wallet balance of ${formatMoney(opts.balance)}.` };
  return { value, error: null };
}

export const isValidUid = (v: string) => /^\d{5,20}$/.test(v.trim());
export function findDuplicateUids(uids: string[]): string[] {
  const seen = new Map<string, number>();
  for (const u of uids) { const k = u.trim(); if (k) seen.set(k, (seen.get(k) ?? 0) + 1); }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
}
export function validateTeamMembers(members: Array<{ uid: string; name: string }>, expected: number): string | null {
  if (members.length !== expected) return `This mode needs exactly ${expected} player${expected === 1 ? "" : "s"} (including you).`;
  for (const [i, m] of members.entries()) {
    if (!isValidUid(m.uid)) return `Player ${i + 1}: enter a valid numeric Free Fire UID (5–20 digits).`;
    if (m.name.trim().length < 2) return `Player ${i + 1}: enter the in-game name.`;
  }
  const dup = findDuplicateUids(members.map((m) => m.uid));
  if (dup.length) return `Duplicate UID ${dup.join(", ")} — every player must use a different UID.`;
  return null;
}
export const teamSizeForMode = (mode: string | null | undefined): number => mode === "duo" ? 2 : mode === "squad" ? 4 : 1;

export type RoomState = "no-credentials" | "too-early" | "open" | "closed";
/** Single room-credential policy used by detail + my-matches. */
export function roomWindow(startIso: string, now: Date = new Date()): { state: Exclude<RoomState, "no-credentials">; opensAt: Date; closesAt: Date } {
  const start = new Date(startIso).getTime();
  const opensAt = new Date(start - ROOM_OPEN_MINUTES_BEFORE * 60_000);
  const closesAt = new Date(start + ROOM_CLOSE_MINUTES_AFTER * 60_000);
  const t = now.getTime();
  return { state: t < opensAt.getTime() ? "too-early" : t > closesAt.getTime() ? "closed" : "open", opensAt, closesAt };
}
export function shouldShowRoomCredentials(startIso: string, roomId?: string | null, roomPassword?: string | null, now: Date = new Date()): boolean {
  if (!roomId?.trim() || !roomPassword?.trim()) return false;
  return roomWindow(startIso, now).state === "open";
}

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
export interface ResultRow { userId: number; kills: number; placement: number; prize: number }
export function validateResults(rows: ResultRow[], prizePool: number): { errors: string[]; totalPrize: number; totalKills: number } {
  const errors: string[] = [];
  const placements = new Map<number, number>(); const users = new Set<number>();
  let totalPrize = 0, totalKills = 0;
  for (const r of rows) {
    if (users.has(r.userId)) errors.push(`Player #${r.userId} appears more than once.`);
    users.add(r.userId);
    if (!Number.isInteger(r.placement) || r.placement < 1) errors.push(`Player #${r.userId}: placement must be a whole number of 1 or more.`);
    else placements.set(r.placement, (placements.get(r.placement) ?? 0) + 1);
    if (!Number.isInteger(r.kills) || r.kills < 0 || r.kills > 100) errors.push(`Player #${r.userId}: kills must be between 0 and 100.`);
    if (!Number.isFinite(r.prize) || r.prize < 0) errors.push(`Player #${r.userId}: prize cannot be negative.`);
    totalPrize += Number.isFinite(r.prize) ? r.prize : 0;
    totalKills += Number.isInteger(r.kills) ? r.kills : 0;
  }
  for (const [p, n] of placements) if (n > 1) errors.push(`Placement ${p} is assigned to ${n} players — placements must be unique.`);
  if (prizePool >= 0 && totalPrize > prizePool) errors.push(`Total prize ${formatMoney(totalPrize)} exceeds the prize pool ${formatMoney(prizePool)}.`);
  return { errors, totalPrize, totalKills };
}

export interface TournamentLike { id: number; title: string; mapName?: string | null; gameMode?: string | null; status?: string | null; startDateTime: string; entryFee: number; prizePool: number; maxSlots: number; filledSlots: number }
export type TournamentSort = "starting-soon" | "prize-high" | "fee-low" | "slots-open";
export function filterTournaments<T extends TournamentLike>(list: T[], f: { search?: string; mode?: string; map?: string; fee?: string; availability?: string; sort?: TournamentSort }): T[] {
  const q = (f.search ?? "").trim().toLowerCase();
  const out = list.filter((t) => {
    if (q && !`${t.title} ${t.mapName ?? ""} ${t.gameMode ?? ""}`.toLowerCase().includes(q)) return false;
    if (f.mode && f.mode !== "all" && t.gameMode !== f.mode) return false;
    if (f.map && f.map !== "all" && t.mapName !== f.map) return false;
    if (f.fee === "free" && t.entryFee > 0) return false;
    if (f.fee === "paid" && t.entryFee <= 0) return false;
    if (f.availability === "open" && t.filledSlots >= t.maxSlots) return false;
    if (f.availability === "full" && t.filledSlots < t.maxSlots) return false;
    return true;
  });
  const by: Record<TournamentSort, (a: T, b: T) => number> = {
    "starting-soon": (a, b) => +new Date(a.startDateTime) - +new Date(b.startDateTime),
    "prize-high": (a, b) => b.prizePool - a.prizePool,
    "fee-low": (a, b) => a.entryFee - b.entryFee,
    "slots-open": (a, b) => (b.maxSlots - b.filledSlots) - (a.maxSlots - a.filledSlots),
  };
  return out.sort(by[f.sort ?? "starting-soon"]);
}
export function paginate<T>(list: T[], page: number, pageSize: number): { items: T[]; page: number; totalPages: number; total: number } {
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const p = Math.min(Math.max(1, page), totalPages);
  return { items: list.slice((p - 1) * pageSize, p * pageSize), page: p, totalPages, total };
}

export function newIdempotencyKey(prefix = "req"): string {
  const c = globalThis.crypto as Crypto | undefined;
  const rand = c?.randomUUID ? c.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}
export const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const isValidWhatsapp = (v: string) => /^\d{10,15}$/.test(v.replace(/[\s+-]/g, ""));
export function passwordIssues(pw: string): string[] {
  const issues: string[] = [];
  if (pw.length < 8) issues.push("at least 8 characters");
  if (!/[A-Za-z]/.test(pw)) issues.push("a letter");
  if (!/\d/.test(pw)) issues.push("a number");
  return issues;
}

/** Normalize notification API envelopes and legacy arrays without crashing the page. */
export function normalizeNotifications<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { notifications?: unknown }).notifications)) {
    return (data as { notifications: T[] }).notifications;
  }
  return [];
}
