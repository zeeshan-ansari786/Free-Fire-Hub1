import type { Request, Response, NextFunction } from "express";
import { z, idParamSchema, paginationSchema } from "@workspace/api-zod";
import { logger } from "./logger";

/** Error with an HTTP status and a stable machine-readable code. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "ERROR",
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, code = "VALIDATION_ERROR") => new ApiError(400, msg, code);
export const unauthorized = (msg = "Authentication required") => new ApiError(401, msg, "UNAUTHORIZED");
export const forbidden = (msg: string, code = "FORBIDDEN") => new ApiError(403, msg, code);
export const notFound = (msg = "Not found") => new ApiError(404, msg, "NOT_FOUND");
export const conflict = (msg: string, code = "CONFLICT", extra: Record<string, unknown> = {}) =>
  new ApiError(409, msg, code, extra);

/** Parse a positive integer path param; rejects "1abc", "-3", "1.5". */
export function parseId(raw: string | string[] | undefined, label = "ID"): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = idParamSchema.safeParse(value);
  if (!parsed.success) throw badRequest(`Invalid ${label}`);
  return parsed.data;
}

export function parsePagination(query: Record<string, unknown>, defaultLimit = 20) {
  const parsed = paginationSchema.safeParse({ page: query.page, limit: query.limit ?? defaultLimit });
  if (!parsed.success) throw badRequest("Invalid pagination parameters");
  const { page, limit } = parsed.data;
  return { page, limit, offset: (page - 1) * limit };
}

/** Validate a request body with zod; unknown fields are rejected by .strict() schemas. */
export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".");
    throw new ApiError(400, path ? `${path}: ${first.message}` : first?.message ?? "Invalid request body",
      "VALIDATION_ERROR", { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  }
  return parsed.data as z.infer<S>;
}

export function parseQuery<S extends z.ZodTypeAny>(schema: S, query: unknown): z.infer<S> {
  return parseBody(schema, query);
}

export function idempotencyKey(req: Request): string | null {
  const raw = req.header("idempotency-key")?.trim();
  if (!raw) return null;
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(raw)) throw badRequest("Invalid Idempotency-Key header");
  return raw;
}

/** 404 for unknown API routes (JSON, never Express HTML). */
export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: "Route not found", code: "NOT_FOUND", requestId: req.requestId });
}

/**
 * Central error handler. Maps known error shapes to safe JSON; unexpected
 * errors are logged with the request id and returned as a generic 500 —
 * stack traces, SQL, and secret-bearing messages never reach the client.
 */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;
  const requestId = req.requestId;

  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.extra, requestId });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request", code: "VALIDATION_ERROR", requestId });
    return;
  }
  const raw = err as { code?: string; type?: string; name?: string; status?: number; message?: string; cause?: { code?: string } };
  // Drizzle wraps driver errors; the PostgreSQL code lives on `cause`.
  const e = { ...raw, code: raw.code ?? raw.cause?.code };
  if (e?.type === "entity.too.large") {
    res.status(413).json({ error: "Request body too large", code: "PAYLOAD_TOO_LARGE", requestId });
    return;
  }
  if (err instanceof SyntaxError) {
    res.status(400).json({ error: "Malformed JSON body", code: "VALIDATION_ERROR", requestId });
    return;
  }
  if (e?.name === "MulterError") {
    const tooLarge = e.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? "Uploaded file is too large" : "Invalid file upload",
      code: tooLarge ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR", requestId,
    });
    return;
  }
  // PostgreSQL constraint violations -> safe, specific statuses.
  if (e?.code === "23505") {
    res.status(409).json({ error: "This record already exists (duplicate value)", code: "DUPLICATE", requestId });
    return;
  }
  if (e?.code === "23503" || e?.code === "23514" || e?.code === "22P02") {
    res.status(400).json({ error: "Invalid reference or value for this operation", code: "VALIDATION_ERROR", requestId });
    return;
  }
  logger.error({ requestId, errName: e?.name, errCode: e?.code, path: req.path, method: req.method },
    "Unhandled API error");
  res.status(500).json({ error: "Something went wrong. Please try again.", code: "INTERNAL_ERROR", requestId });
}
