import type { Request, Response, NextFunction } from "express";
import { db, usersTable, type User } from "@workspace/db";
import { eq } from "drizzle-orm";
import "../lib/types";

async function loadSessionUser(req: Request): Promise<User | null> {
  if (!req.session?.userId) return null;
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.session.userId));
  if (!user || user.deletedAt) return null;
  // Session revocation: password change/reset, logout-all, ban and deletion
  // bump session_version; sessions issued before that are dead.
  if ((req.session.sessionVersion ?? 0) !== user.sessionVersion) return null;
  return user;
}

function deny(res: Response, req: Request, status: number, error: string, code: string): void {
  res.status(status).json({ error, code, requestId: req.requestId });
}

/** Authenticated, verified, not banned. Attaches req.user. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const user = await loadSessionUser(req);
  if (!user) {
    if (req.session?.userId) req.session.destroy(() => {});
    deny(res, req, 401, "Authentication required", "UNAUTHORIZED");
    return;
  }
  if (user.isBanned && (!user.bannedUntil || user.bannedUntil > new Date())) {
    req.session.destroy(() => {});
    deny(res, req, 403, "Your account has been banned. Contact support for help.", "BANNED");
    return;
  }
  if (!user.isVerified) {
    deny(res, req, 403, "Please verify your email first.", "UNVERIFIED");
    return;
  }
  req.user = user;
  next();
}

/** Admin only (also enforces banned/unverified/deleted like requireAuth). */
export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const user = await loadSessionUser(req);
  if (!user) {
    if (req.session?.userId) req.session.destroy(() => {});
    deny(res, req, 401, "Authentication required", "UNAUTHORIZED");
    return;
  }
  if (user.isBanned || !user.isVerified || !user.isAdmin) {
    deny(res, req, 403, "Admin access required", "FORBIDDEN");
    return;
  }
  req.user = user;
  next();
}

/** Attach req.user when a valid session exists; never rejects. For public detail pages. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await loadSessionUser(req);
    if (user && !user.isBanned && user.isVerified) req.user = user;
  } catch {
    // Public endpoint: a broken session must not break the page.
  }
  next();
}

export type StaffRole = "admin" | "moderator" | "support" | "finance" | "organizer";
/** Least-privilege staff gate. Full admins retain break-glass access. */
export function requireRole(...roles: StaffRole[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const user = await loadSessionUser(req);
    if (!user) { deny(res, req, 401, "Authentication required", "UNAUTHORIZED"); return; }
    if (user.isBanned || !user.isVerified || !(user.isAdmin || roles.includes(user.role as StaffRole))) {
      deny(res, req, 403, "Staff access required", "FORBIDDEN"); return;
    }
    req.user = user; next();
  };
}
