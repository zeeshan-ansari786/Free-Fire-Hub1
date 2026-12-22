import { db, adminConfigTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { config } from "../lib/config";
import { logger } from "../lib/logger";

/**
 * Optional admin WhatsApp alerts via CallMeBot. Phone and API key come from
 * the environment (WHATSAPP_NOTIFY_PHONE / WHATSAPP_API_KEY) or admin config
 * — never hardcoded. Messages carry only amounts and transaction ids: no
 * player names, UPI ids, or payment references leave the platform.
 * Note: CallMeBot requires the key as a query parameter; prefer a provider
 * with header auth before enabling this in production.
 */
async function getConfigValue(key: string): Promise<string | null> {
  const [row] = await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, key));
  return row?.value ?? null;
}

export async function sendWhatsAppNotification(message: string): Promise<void> {
  const phone = config.whatsappNotifyPhone ?? (await getConfigValue("whatsapp_notify_phone"))?.replace(/\D/g, "");
  const apiKey = config.whatsappApiKey ?? (await getConfigValue("whatsapp_api_key"));
  if (!phone || !apiKey) return;
  const url = `https://api.callmebot.com/whatsapp.php?phone=${phone}&text=${encodeURIComponent(message)}&apikey=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) logger.warn({ status: res.status }, "WhatsApp notification failed");
  } catch {
    logger.warn("WhatsApp notification error");
  }
}

export async function notifyDeposit(opts: { amount: number; transactionId: number }): Promise<void> {
  await sendWhatsAppNotification(
    `FREARENA — New deposit request\nAmount: Rs ${opts.amount}\nTransaction: #${opts.transactionId}\nAwaiting admin approval.`);
}

export async function notifyWithdrawal(opts: { amount: number; transactionId: number }): Promise<void> {
  await sendWhatsAppNotification(
    `FREARENA — Withdrawal request\nAmount: Rs ${opts.amount}\nTransaction: #${opts.transactionId}\nPlease process within 24 hours.`);
}
