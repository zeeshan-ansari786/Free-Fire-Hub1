import { Router, type IRouter } from "express";
import { db, adminConfigTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { z, upiIdSchema } from "@workspace/api-zod";
import { requireAdmin } from "../middlewares/requireAuth";
import { parseBody } from "../lib/errors";
import { config } from "../lib/config";
import { imageUpload, savePublicImage, deletePublicImageByUrl } from "../lib/uploads";
import { logAudit } from "../lib/audit";

const router: IRouter = Router();
const upload = imageUpload(2 * 1024 * 1024);

async function getConfig(key: string): Promise<string | null> {
  const [row] = await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, key));
  return row?.value ?? null;
}

async function setConfig(
  executor: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
  key: string, value: string, updatedBy: number,
): Promise<void> {
  await executor.insert(adminConfigTable)
    .values({ key, value, updatedBy, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: adminConfigTable.key,
      set: { value, updatedBy, updatedAt: new Date() },
    });
}

/**
 * Public payment config. When unconfigured this returns nulls and
 * configured=false — never a hardcoded fallback UPI/contact. The frontend
 * must disable deposits unless configured && realMoneyEnabled.
 */
router.get("/payment-config", async (_req, res) => {
  const [upiId, qrCodeUrl, upiName, supportInstagram, supportWhatsapp, organizerName] =
    await Promise.all([
      getConfig("upi_id"), getConfig("qr_code_url"), getConfig("upi_name"),
      getConfig("support_instagram"), getConfig("support_whatsapp"),
      getConfig("organizer_name"),
    ]);
  const configured = Boolean(upiId && upiName);
  res.json({
    upiId: upiId ?? null,
    upiName: upiName ?? null,
    qrCodeUrl: qrCodeUrl ?? null,
    configured,
    realMoneyEnabled: config.realMoneyEnabled,
    depositsEnabled: config.realMoneyEnabled && configured,
    withdrawalsEnabled: config.realMoneyEnabled,
    minDeposit: config.minDeposit,
    maxDeposit: config.maxDeposit,
    minWithdrawal: config.minWithdrawal,
    maxWithdrawal: config.maxWithdrawal,
    supportInstagram: supportInstagram ?? null,
    supportWhatsapp: supportWhatsapp ?? null,
    organizerName: organizerName ?? null,
    organizerVerified: Boolean(organizerName),
  });
});

router.get("/support-config", async (_req, res) => {
  const [instagram, whatsapp] = await Promise.all([
    getConfig("support_instagram"), getConfig("support_whatsapp"),
  ]);
  res.json({
    instagram: instagram ?? null,
    whatsapp: whatsapp ?? null,
    configured: Boolean(instagram || whatsapp),
  });
});

router.get("/admin/config", requireAdmin, async (_req, res) => {
  const keys = ["upi_id", "qr_code_url", "upi_name", "whatsapp_api_key",
    "whatsapp_notify_phone", "support_instagram", "support_whatsapp", "organizer_name"];
  const rows = await db.select().from(adminConfigTable)
    .where(sql`${adminConfigTable.key} IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  res.json({
    upiId: map.get("upi_id") ?? null,
    upiName: map.get("upi_name") ?? null,
    qrCodeUrl: map.get("qr_code_url") ?? null,
    // Secrets are write-only: masked on read, never returned.
    whatsappApiKey: map.get("whatsapp_api_key") ? "••••••••" : null,
    whatsappConfigured: Boolean(map.get("whatsapp_api_key") || config.whatsappApiKey),
    whatsappNotifyPhone: map.get("whatsapp_notify_phone") ?? null,
    supportInstagram: map.get("support_instagram") ?? null,
    supportWhatsapp: map.get("support_whatsapp") ?? null,
    organizerName: map.get("organizer_name") ?? null,
    realMoneyEnabled: config.realMoneyEnabled,
  });
});

const configUpdateSchema = z.object({
  upiId: upiIdSchema.optional(),
  upiName: z.string().trim().min(2).max(80).optional(),
  whatsappApiKey: z.string().trim().min(4).max(200).optional(),
  whatsappNotifyPhone: z.string().trim().transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().regex(/^\d{10,15}$/, "Invalid phone number")).optional(),
  supportInstagram: z.string().trim().transform((v) => v.replace(/^@/, ""))
    .pipe(z.string().regex(/^[A-Za-z0-9._]{1,30}$/, "Invalid Instagram username")).optional(),
  supportWhatsapp: z.string().trim().transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().regex(/^\d{10,15}$/, "Invalid WhatsApp number")).optional(),
  organizerName: z.string().trim().min(2).max(80).optional(),
}).strict();

router.put("/admin/config", requireAdmin, async (req, res) => {
  const body = parseBody(configUpdateSchema, req.body);
  const mapping: Record<string, string | undefined> = {
    upi_id: body.upiId, upi_name: body.upiName,
    whatsapp_api_key: body.whatsappApiKey,
    whatsapp_notify_phone: body.whatsappNotifyPhone,
    support_instagram: body.supportInstagram,
    support_whatsapp: body.supportWhatsapp,
    organizer_name: body.organizerName,
  };
  const changed = Object.entries(mapping).filter(([, v]) => v !== undefined);
  if (changed.length === 0) {
    res.json({ message: "Nothing to update" });
    return;
  }
  await db.transaction(async (tx) => {
    for (const [key, value] of changed) {
      await setConfig(tx, key, value!, req.user!.id);
    }
    await logAudit(tx, req, {
      action: "admin.config_update", entityType: "admin_config",
      // Key names only — values (payment destination, API key) stay out of logs.
      after: { keys: changed.map(([k]) => k) },
    });
  });
  res.json({ message: "Config updated", updatedKeys: changed.map(([k]) => k) });
});

router.post("/admin/config/qr-code", requireAdmin, upload.single("qrCode"), async (req, res) => {
  const publicUrl = savePublicImage(req.file, "qr-code");
  const oldUrl = await getConfig("qr_code_url");
  await db.transaction(async (tx) => {
    await setConfig(tx, "qr_code_url", publicUrl, req.user!.id);
    await logAudit(tx, req, { action: "admin.qr_upload", entityType: "admin_config", entityId: "qr_code_url" });
  });
  if (oldUrl && oldUrl !== publicUrl) deletePublicImageByUrl(oldUrl);
  res.json({ qrCodeUrl: publicUrl, message: "QR code updated successfully" });
});

router.post("/admin/upload/image", requireAdmin, upload.single("image"), async (req, res) => {
  const publicUrl = savePublicImage(req.file, "image");
  res.json({ url: publicUrl, message: "Image uploaded successfully" });
});

export default router;
