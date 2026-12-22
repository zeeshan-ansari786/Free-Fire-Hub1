import type { User } from "@workspace/db";

declare module "express-session" {
  interface SessionData {
    userId: number;
    sessionVersion: number;
    csrfToken: string;
  }
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      /** Authenticated user row, attached by requireAuth/requireAdmin/optionalAuth. */
      user?: User;
    }
  }
}

export {};
