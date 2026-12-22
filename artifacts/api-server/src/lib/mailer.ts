import nodemailer from "nodemailer";
import { logger } from "./logger";
import { config, isProduction } from "./config";

export { generateOtp, hashOtp, verifyOtpHash } from "./auth";

const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const smtpPort = Number(process.env.SMTP_PORT ?? 587);

const transporter = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: smtpPort,
      secure: smtpPort === 465,
      requireTLS: smtpPort !== 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
  : null;

export function mailerConfigured(): boolean {
  return smtpConfigured;
}

const PURPOSE_COPY: Record<string, { subject: string; heading: string }> = {
  register: { subject: "FREARENA — Email Verification OTP", heading: "Email Verification" },
  verify: { subject: "FREARENA — Email Verification OTP", heading: "Email Verification" },
  password_reset: { subject: "FREARENA — Password Reset OTP", heading: "Password Reset" },
};

/**
 * Send an OTP email. In production SMTP must be configured or this throws
 * (registration must not silently accept codes nobody received). Outside
 * production without SMTP, the code is only usable via the explicit
 * EXPOSE_OTP_IN_RESPONSE dev flag — it is never written to logs.
 */
export async function sendOtpEmail(email: string, otp: string, purpose = "register"): Promise<void> {
  const copy = PURPOSE_COPY[purpose] ?? PURPOSE_COPY.register;
  if (!transporter) {
    if (isProduction) throw new Error("SMTP is not configured");
    if (!config.exposeOtpInResponse) {
      logger.warn("SMTP not configured; OTP email not sent (set EXPOSE_OTP_IN_RESPONSE=true for local dev)");
    }
    return;
  }
  const from = process.env.SMTP_FROM ?? process.env.SMTP_USER!;
  const minutes = Math.round(config.otpTtlMs / 60_000);
  await transporter.sendMail({
    from,
    to: email,
    subject: copy.subject,
    text: `Your FREARENA ${copy.heading.toLowerCase()} OTP is: ${otp}\n\nThis OTP expires in ${minutes} minutes. Do not share it with anyone.`,
    html: `<div style="font-family:monospace;background:#0A0A0F;color:#e0e0e0;padding:32px">
      <h1 style="color:#00F5FF;letter-spacing:4px">FREARENA</h1>
      <p>${copy.heading}: use the OTP below. It expires in ${minutes} minutes.</p>
      <div style="font-size:40px;letter-spacing:12px;color:#39FF14">${otp}</div>
      <p style="color:#888">Do not share this OTP with anyone. If you did not request it, ignore this email.</p>
    </div>`,
  });
  logger.info({ purpose }, "OTP email sent");
}
