import crypto from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";
import type { Response } from "express";
import { config } from "./config";
import { ApiError } from "./errors";

/**
 * Upload handling. Files are received in memory, validated by magic bytes
 * (never by client-supplied MIME type or filename extension), given random
 * names with an extension derived from the detected type, and only then
 * written to disk. Public images (QR/banner) and private proofs (payment /
 * dispute evidence) live in separate directories; proofs are served only
 * through authenticated endpoints, never as static files.
 */

const serverlessTmpBase = process.env.VERCEL ? "/tmp/frearena" : null;
export const uploadsDir = config.uploadsDir
  ? path.resolve(config.uploadsDir)
  : serverlessTmpBase
    ? path.join(serverlessTmpBase, "uploads")
    : path.join(process.cwd(), "public", "uploads");
export const privateUploadsDir = config.privateUploadsDir
  ? path.resolve(config.privateUploadsDir)
  : serverlessTmpBase
    ? path.join(serverlessTmpBase, "private-uploads")
    : path.join(process.cwd(), "private-uploads");

for (const dir of [uploadsDir, privateUploadsDir]) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // Serverless filesystems are read-only outside /tmp. The Vercel entry
    // points uploads at /tmp; if a custom path is not writable, request
    // handlers will fail that upload instead of crashing the whole app.
  }
}

export function imageUpload(maxBytes = 2 * 1024 * 1024) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 10 },
  });
}

type ImageKind = { ext: string; mime: string };
export function detectImage(buf: Buffer): ImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: ".png", mime: "image/png" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF"
    && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: ".webp", mime: "image/webp" };
  }
  return null;
}

function saveValidatedImage(file: Express.Multer.File | undefined, dir: string, prefix: string): string {
  if (!file) throw new ApiError(400, "No image file uploaded. Supported: JPEG, PNG, WebP", "VALIDATION_ERROR");
  const kind = detectImage(file.buffer);
  if (!kind) {
    throw new ApiError(400, "File is not a valid JPEG, PNG, or WebP image", "VALIDATION_ERROR");
  }
  const name = `${prefix}-${crypto.randomBytes(16).toString("hex")}${kind.ext}`;
  fs.writeFileSync(path.join(dir, name), file.buffer, { flag: "wx" });
  return name;
}

/** Save a public image; returns its /api/uploads URL. */
export function savePublicImage(file: Express.Multer.File | undefined, prefix: string): string {
  return `/api/uploads/${saveValidatedImage(file, uploadsDir, prefix)}`;
}

/** Save a private proof; returns the stored filename (not a URL). */
export function savePrivateProof(file: Express.Multer.File | undefined, prefix: string): string {
  return saveValidatedImage(file, privateUploadsDir, prefix);
}

export function deletePublicImageByUrl(url: string | null | undefined): void {
  if (!url?.startsWith("/api/uploads/")) return;
  const name = path.basename(url);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return;
  fs.rm(path.join(uploadsDir, name), { force: true }, () => {});
}

/** Stream a private proof to an already-authorized response. */
export function sendPrivateProof(res: Response, storedName: string | null): void {
  if (!storedName || !/^[A-Za-z0-9._-]+$/.test(storedName)) {
    throw new ApiError(404, "Proof not found", "NOT_FOUND");
  }
  const filePath = path.join(privateUploadsDir, storedName);
  if (!fs.existsSync(filePath)) throw new ApiError(404, "Proof not found", "NOT_FOUND");
  const kind = detectImage(fs.readFileSync(filePath).subarray(0, 16));
  res.setHeader("Content-Type", kind?.mime ?? "application/octet-stream");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(filePath);
}
