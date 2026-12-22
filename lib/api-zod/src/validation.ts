/**
 * Hand-maintained runtime validation schemas shared by the API server.
 * (Generated Orval schemas live in ./generated and are regenerated from
 * lib/api-spec/openapi.yaml; this file is NOT overwritten by codegen.)
 * The API server imports zod through here so it needs no extra dependency.
 */
import { z } from "zod";

export { z };
export type { ZodType, ZodError } from "zod";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const usernameSchema = trimmed(3, 30).regex(/^[A-Za-z0-9_.-]+$/, "Username may only contain letters, numbers, _ . -");
export const passwordSchema = z.string().min(8).max(128)
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/\d/, "Password must contain a number");
export const freeFireUidSchema = z.string().trim().regex(/^\d{5,20}$/, "Free Fire UID must be 5-20 digits");
export const whatsappSchema = z.string().trim().transform((v) => v.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^\+?\d{10,15}$/, "WhatsApp number must be 10-15 digits"));
export const upiIdSchema = z.string().trim().regex(/^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9._-]{1,}$/, "Invalid UPI ID");
export const idParamSchema = z.coerce.number().int().positive().max(2_147_483_647);
export const moneySchema = z.coerce.number().int().min(0).max(10_000_000);
export const idempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const registerBodySchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
  freeFireUid: freeFireUidSchema,
  inGameName: trimmed(2, 40),
  whatsappNumber: whatsappSchema,
}).strict();

export const loginBodySchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
}).strict();

export const otpBodySchema = z.object({
  email: emailSchema,
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
  purpose: z.enum(["register", "verify", "password_reset"]).optional(),
}).strict();

export const teamMemberSchema = z.object({
  uid: freeFireUidSchema,
  name: trimmed(2, 40),
  self: z.boolean().optional(),
}).strict();

export const tournamentBodySchema = z.object({
  title: trimmed(3, 120),
  description: z.string().trim().max(5000).nullish(),
  rules: z.string().trim().max(10000).nullish(),
  prizePool: moneySchema.default(0),
  entryFee: moneySchema.default(0),
  perKillPrize: moneySchema.default(0),
  startDateTime: z.coerce.date(),
  registrationDeadline: z.coerce.date().nullish(),
  maxSlots: z.coerce.number().int().min(2).max(1000),
  mapName: trimmed(2, 40).default("Bermuda"),
  gameMode: z.enum(["solo", "duo", "squad"]).default("squad"),
  bannerUrl: z.string().trim().max(2048).nullish()
    .refine((v) => !v || v.startsWith("/api/uploads/") || /^https:\/\//.test(v), "bannerUrl must be an https URL or uploaded image"),
  organizerId: idParamSchema.nullish(),
  requiresCheckIn: z.boolean().optional(),
  status: z.enum(["draft", "upcoming"]).optional(),
}).strict();

export const tournamentUpdateSchema = tournamentBodySchema.partial().extend({
  status: z.enum(["draft", "upcoming", "ongoing", "completed", "cancelled"]).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  rules: z.string().trim().max(10000).nullable().optional(),
  bannerUrl: z.string().trim().max(2048).nullable().optional()
    .refine((v) => !v || v.startsWith("/api/uploads/") || /^https:\/\//.test(v), "bannerUrl must be an https URL or uploaded image"),
}).strict();

export const tournamentListQuerySchema = paginationSchema.extend({
  status: z.enum(["draft", "upcoming", "ongoing", "completed", "cancelled", "all"]).optional(),
  search: z.string().trim().max(100).optional(),
  gameMode: z.enum(["solo", "duo", "squad"]).optional(),
  mode: z.enum(["solo", "duo", "squad"]).optional(),
  mapName: z.string().trim().max(40).optional(),
  map: z.string().trim().max(40).optional(),
  fee: z.enum(["free", "paid"]).optional(),
  availability: z.enum(["open", "full"]).optional(),
  organizerId: idParamSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  sort: z.enum(["starting-soon", "starting-late", "prize-high", "prize-low", "fee-low", "fee-high", "slots-open"]).default("starting-soon"),
}).strict();

export const registerTournamentBodySchema = z.object({
  teamMembers: z.array(teamMemberSchema).max(4).optional(),
  teamName: trimmed(2, 60).optional(),
  waitlist: z.boolean().optional(),
  paymentScreenshotUrl: z.string().trim().max(2048).optional(),
  transactionId: z.string().trim().max(64).optional(),
}).strict();

export const resultEntrySchema = z.object({
  userId: idParamSchema,
  kills: z.coerce.number().int().min(0).max(100),
  placement: z.coerce.number().int().min(1).max(1000),
  prize: moneySchema.optional().default(0),
}).strict();

export const resultsBodySchema = z.object({
  entries: z.array(resultEntrySchema).min(1).max(1000),
  verificationStatus: z.enum(["unverified", "verified"]).optional(),
  evidenceUrl: z.string().trim().max(2048).nullish()
    .refine((v) => !v || /^https:\/\//.test(v) || v.startsWith("/api/uploads/"), "evidenceUrl must be https"),
}).strict();
